import 'server-only';
import { existsSync } from 'node:fs';
import type { Browser } from 'puppeteer-core';
import { createLogger } from '@/core/logger/logger';
import { errors } from '@/core/errors/app-error';

const log = createLogger('reports:page-pdf');

/**
 * One of the app's own print pages, made into a PDF file on the server.
 *
 * The page is opened by a real browser — Chromium, installed in the server's
 * image — as the person who asked, with their own session, so it shows exactly
 * what they may see and nothing more. Arabic is shaped and ordered by the same
 * engine that draws it on their screen, the notices load as on the page, and
 * the file comes out with real, searchable text.
 *
 * A browser is heavy, so there is one, opened on the first file and closed when
 * nobody has asked for a while, and files are made one after another rather than
 * side by side: a second request waits its turn instead of doubling the memory
 * the server needs while tellers are working.
 */

/** Where Chromium is: set by the image, or the usual places on a developer's machine. */
function chromiumPath(): string {
  const candidates = [
    process.env.CHROMIUM_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter((path): path is string => Boolean(path));
  const found = candidates.find((path) => existsSync(path));
  if (!found) throw errors.precondition('No browser on the server to make the file with', 'errors.pdfUnavailable');
  return found;
}

/** Closed after this long with nothing to do, so the memory goes back to the app. */
const IDLE_MS = 3 * 60 * 1000;
/** The longest a page may take to load with all its pictures. */
const LOAD_MS = 150_000;
/** How long a request waits for its turn before it is told to try again. */
const QUEUE_MS = 4 * 60 * 1000;

const shared = globalThis as unknown as {
  __pdfBrowser?: Promise<Browser> | null;
  __pdfIdle?: ReturnType<typeof setTimeout> | null;
  __pdfQueue?: Promise<unknown>;
};

async function browser(): Promise<Browser> {
  if (shared.__pdfIdle) clearTimeout(shared.__pdfIdle);
  if (!shared.__pdfBrowser) {
    const { launch } = await import('puppeteer-core');
    shared.__pdfBrowser = launch({
      executablePath: chromiumPath(),
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--font-render-hinting=none', '--no-first-run'],
    }).catch((error) => {
      shared.__pdfBrowser = null;
      throw error;
    });
    void shared.__pdfBrowser.then((opened) =>
      opened.on('disconnected', () => {
        shared.__pdfBrowser = null;
      }),
    );
  }
  return shared.__pdfBrowser;
}

function closeLater() {
  if (shared.__pdfIdle) clearTimeout(shared.__pdfIdle);
  shared.__pdfIdle = setTimeout(() => {
    const open = shared.__pdfBrowser;
    shared.__pdfBrowser = null;
    void open?.then((opened) => opened.close()).catch(() => undefined);
  }, IDLE_MS);
}

/** One at a time: each waits for the one before it, whatever became of it. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const before = shared.__pdfQueue ?? Promise.resolve();
  let waited: ReturnType<typeof setTimeout> | undefined;
  const turn = Promise.race([
    before.catch(() => undefined),
    new Promise((_, reject) => {
      waited = setTimeout(() => reject(errors.conflict('Another file is being made', 'errors.pdfBusy')), QUEUE_MS);
    }),
  ]).then(() => {
    clearTimeout(waited);
    return work();
  });
  // The next waits for this one and for the one before it: a turn given up does not let two run at once.
  shared.__pdfQueue = Promise.allSettled([before, turn]);
  return turn;
}

export interface PagePdfOptions {
  /** The print page's path and query, e.g. "/print/deals?tab=ALL". */
  path: string;
  /** The asker's cookies, so the page opens as them. */
  cookie: string;
  /** The words at the foot of each page, beside its number. */
  footer: string;
  landscape?: boolean;
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function pagePdf(options: PagePdfOptions): Promise<Buffer> {
  return inTurn(async () => {
    const started = Date.now();
    const page = await (await browser()).newPage();
    try {
      // Its own address, from inside the server: the page and its pictures come straight from the app.
      const origin = `http://127.0.0.1:${process.env.PORT ?? 3000}`;
      await page.setExtraHTTPHeaders({ cookie: options.cookie });
      await page.evaluateOnNewDocument(() => {
        window.print = () => undefined;
      });
      await page.emulateMediaType('print');
      const response = await page.goto(origin + options.path, { waitUntil: 'networkidle0', timeout: LOAD_MS });
      if (!response || !response.ok()) {
        throw errors.precondition(`The page answered ${response?.status() ?? 'nothing'}`, 'errors.pdfFailed');
      }
      // Every picture drawn, and the fonts ready, before the page is printed.
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          [...document.images].map((image) =>
            image.complete ? null : new Promise((done) => ((image.onload = done), (image.onerror = done))),
          ),
        );
      });
      const pdf = await page.pdf({
        format: 'A4',
        landscape: options.landscape ?? false,
        printBackground: true,
        margin: { top: '12mm', bottom: '16mm', left: '10mm', right: '10mm' },
        displayHeaderFooter: true,
        headerTemplate: '<span></span>',
        footerTemplate: `<div dir="rtl" style="width:100%;font-size:8px;color:#555;padding:0 10mm;display:flex;justify-content:space-between;font-family:sans-serif">
          <span>${escapeHtml(options.footer)}</span>
          <span dir="ltr"><span class="pageNumber"></span> / <span class="totalPages"></span></span>
        </div>`,
        timeout: LOAD_MS,
      });
      log.info('A page was made into a PDF', { ms: Date.now() - started, bytes: pdf.length });
      return Buffer.from(pdf);
    } finally {
      await page.close().catch(() => undefined);
      closeLater();
    }
  });
}
