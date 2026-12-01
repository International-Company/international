import 'server-only';
import { fetchLatestBaileysVersion, fetchLatestWaWebVersion, type WAVersion } from '@whiskeysockets/baileys';
import { createLogger } from '@/core/logger/logger';

/**
 * The WhatsApp Web version every number connects as. WhatsApp refuses a client
 * claiming one too old — "Connection Failure", code 405, before the number is
 * even known — and the version the library ships with falls behind within
 * weeks. So it is read from WhatsApp Web itself; failing that, from the
 * library's own list; failing that, left to the library.
 *
 * Kept half an hour, so a number retrying every few seconds asks once.
 */

const log = createLogger('whatsapp:version');
const KEEP_MS = 30 * 60_000;
let kept: { version: WAVersion; at: number } | null = null;

const within = <T>(promise: Promise<T>, ms: number) =>
  Promise.race([promise, new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms))]);

export async function currentWaVersion(): Promise<WAVersion | undefined> {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.version;
  const web = await within(
    fetchLatestWaWebVersion({})
      .then((latest) => (latest.isLatest ? latest.version : undefined))
      .catch(() => undefined),
    8_000,
  );
  const version =
    web ??
    (await within(
      fetchLatestBaileysVersion()
        .then((latest) => latest.version)
        .catch(() => undefined),
      8_000,
    ));
  if (version) {
    if (!kept || kept.version.join('.') !== version.join('.')) {
      log.info('Connecting as WhatsApp Web', { version: version.join('.'), from: web ? 'web' : 'library' });
    }
    kept = { version, at: Date.now() };
  }
  return version ?? kept?.version;
}
