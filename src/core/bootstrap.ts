import 'server-only';
import { registerRemittanceDelivery } from '@/modules/exchange/remittance-delivery.service';
import { prisma } from '@/core/db/prisma';
import { createLogger } from '@/core/logger/logger';
import { registerJob, startWorker } from '@/core/jobs/worker';
import { purgeCompleted } from '@/core/jobs/queue';
import { purgeExpiredSessions } from '@/modules/auth/session.service';
import { registerNotificationSubscribers } from '@/modules/notifications/subscribers';
import { registerWhatsappSubscribers } from '@/modules/whatsapp/announce';
import { registerReportCommand } from '@/modules/whatsapp/report.service';
import { registerPrivateBot } from '@/modules/whatsapp/private-bot.service';
import { registerReconcile } from '@/modules/whatsapp/reconcile.service';
import { registerGroupForward } from '@/modules/whatsapp/group-forward.service';
import { registerGroupFeed } from '@/modules/bank/group-feed.service';
import { registerGroupMarks } from '@/modules/bank/group-marks.service';
import { registerReverseGroup } from '@/modules/bank/reverse-group.service';
import { registerGroupPriceReplies, resumeBroadcasts } from '@/modules/whatsapp/group-broadcast.service';
import { resumeTellerNumbers } from '@/modules/whatsapp/teller-whatsapp.service';
import { resume as resumeWhatsapp } from '@/modules/whatsapp/whatsapp.service';
import * as notifications from '@/modules/notifications/notifications.service';
import * as settings from '@/modules/settings/settings.service';
import * as drawers from '@/modules/drawers/drawer.service';
import * as backup from '@/modules/backup/backup.service';
import { syncAllWallets } from '@/modules/usdt/sync.service';
import { verifyChain } from '@/modules/audit/audit.service';
import { emit } from '@/core/events/bus';

/**
 * Application bootstrap.
 *
 * Registers background job handlers and event subscribers, then starts the
 * worker. Called from the authenticated layout so it runs once the server is
 * actually serving requests — and guarded so Next.js hot reloads and multiple
 * route entry points cannot start a second worker.
 */

const log = createLogger('bootstrap');

const globalForBootstrap = globalThis as unknown as { __ifmsBootstrapped?: boolean };

const SYSTEM_ACTOR = { id: 'system', name: 'System' };

export function bootstrap(): void {
  if (globalForBootstrap.__ifmsBootstrapped) return;
  globalForBootstrap.__ifmsBootstrapped = true;

  registerNotificationSubscribers();
  registerWhatsappSubscribers();
  registerReportCommand();
  registerReconcile();
  registerGroupForward();
  registerGroupFeed();
  registerGroupMarks();
  registerRemittanceDelivery();
  registerReverseGroup();
  registerPrivateBot();
  registerGroupPriceReplies();
  registerJobHandlers();
  startWorker();
  watchForStalls();
  // The linked WhatsApp number, back on after a restart or a deploy.
  void resumeWhatsapp().catch((error) => log.warn('WhatsApp did not resume', { error }));
  // Each teller's own number, linked from the inbox — after the office's own numbers have settled.
  setTimeout(() => {
    void resumeTellerNumbers().catch((error) => log.warn('Teller numbers did not resume', { error }));
  }, 20_000).unref?.();
  // A message to the groups cut short by a restart: taken up where it stopped.
  resumeBroadcasts();

  log.info('Application bootstrapped');
}

/**
 * Says when the server was too busy to answer anyone: everything here runs on
 * one thread, so a long piece of work holds every screen until it is done.
 */
function watchForStalls(): void {
  const EVERY_MS = 1_000;
  let last = Date.now();
  setInterval(() => {
    const now = Date.now();
    const held = now - last - EVERY_MS;
    last = now;
    if (held > 700) log.warn('The server was held up', { ms: held });
  }, EVERY_MS).unref?.();
}

function registerJobHandlers(): void {
  // --- USDT ---------------------------------------------------------------
  registerJob('usdt.syncAll', async () => {
    const results = await syncAllWallets();
    return {
      wallets: results.length,
      created: results.reduce((sum, r) => sum + r.created, 0),
      errors: results.filter((r) => r.status === 'ERROR').length,
    };
  });

  registerJob('usdt.syncWallet', async (payload) => {
    const walletId = String(payload.walletId ?? '');
    if (!walletId) throw new Error('walletId is required');

    const { syncWallet } = await import('@/modules/usdt/sync.service');
    return syncWallet(walletId);
  });

  registerJob('usdt.groupReport', async () => {
    const { sendDueReport } = await import('@/modules/usdt/group-report.service');
    await sendDueReport();
  });

  // --- Drawer integrity ----------------------------------------------------
  registerJob('bank.dailyReport', async () => {
    const { sendDailyReport } = await import('@/modules/bank/daily-report.service');
    await sendDailyReport();
  });

  registerJob('bank.lateCheck', async () => {
    const { checkLateTransfers } = await import('@/modules/bank/late-check.service');
    await checkLateTransfers();
  });

  registerJob('bank.groupWatch', async () => {
    const { followUp } = await import('@/modules/bank/group-watch.service');
    await followUp();
  });

  registerJob('ewallet.dailyStatement', async () => {
    const { sendDailyStatements } = await import('@/modules/treasury/ewallet-statement.service');
    await sendDailyStatements();
  });

  registerJob('remittance.botQuiet', async () => {
    const { postQuietRequests } = await import('@/modules/whatsapp/bot-remittance.service');
    await postQuietRequests();
  });

  registerJob('drawers.verify', async () => {
    const result = await drawers.verifyBalances();

    if (!result.ok) {
      await notifications.notify(
        {
          severity: 'CRITICAL',
          eventKey: 'drawers.discrepancy',
          module: 'system',
          titleEn: 'A drawer balance disagrees with its movements',
          titleAr: 'رصيد صندوق لا يطابق حركاته',
          bodyEn:
            'A drawer holds a different amount from the sum of everything recorded against it. Nothing should be able to cause this.',
          bodyAr: 'رصيد أحد الصناديق يخالف مجموع حركاته المسجّلة. لا يُفترض أن يحدث هذا إطلاقاً.',
          link: '/manage/drawers',
        },
        { permission: 'exchange.drawer.manage' },
      );
    }

    return { ok: result.ok };
  });

  registerJob('audit.verify', async () => {
    const result = await verifyChain();

    if (!result.valid) {
      await notifications.notify(
        {
          severity: 'CRITICAL',
          eventKey: 'audit.chainBroken',
          module: 'audit',
          titleEn: 'Audit chain integrity failure',
          titleAr: 'فشل سلامة سلسلة التدقيق',
          bodyEn: result.reason ?? 'The audit chain could not be verified.',
          bodyAr: 'تعذّر التحقق من سلامة سلسلة التدقيق.',
          link: '/admin/audit',
        },
        { permission: 'audit.view' },
      );
    }

    return { valid: result.valid, checked: result.checked };
  });

  // --- Low drawer warning --------------------------------------------------
  registerJob('drawers.checkBalances', async () => {
    const low = (await drawers.listDrawers()).filter(
      (drawer) => drawer.lowBalanceThreshold > 0n && drawer.balance < drawer.lowBalanceThreshold,
    );

    for (const drawer of low) {
      await emit('drawer.balance.low', {
        currency: drawer.currencyCode,
        balance: drawer.balance.toString(),
        threshold: drawer.lowBalanceThreshold.toString(),
      });
    }

    return { alerts: low.length };
  });

  // --- Backups -------------------------------------------------------------
  registerJob('backup.automatic', async () => {
    if (!(await settings.getBoolean('backup.automatic'))) {
      return { skipped: 'disabled' };
    }

    const result = await backup.createBackup(SYSTEM_ACTOR, { type: 'AUTOMATIC' });
    const keep = await settings.getNumber('backup.retentionCount');
    const pruned = await backup.pruneBackups(keep);

    return { filename: result.filename, pruned };
  });

  // --- Housekeeping --------------------------------------------------------
  registerJob('maintenance.purge', async () => {
    const retentionDays = await settings.getNumber('notifications.retentionDays');

    const [sessions, notificationsPurged, jobs] = await Promise.all([
      purgeExpiredSessions(7),
      notifications.purgeOld(retentionDays),
      purgeCompleted(7),
    ]);

    // Failed sign-in attempts are a security signal, but only recent ones.
    const attempts = await prisma.loginAttempt.deleteMany({
      where: { at: { lt: new Date(Date.now() - 90 * 86_400_000) } },
    });

    return {
      sessions,
      notifications: notificationsPurged,
      jobs,
      loginAttempts: attempts.count,
    };
  });

  log.info('Job handlers registered');
}

/** Re-exported for convenience; the definitions live in a seeder-safe module. */
export { DEFAULT_SCHEDULE } from '@/core/jobs/schedule';
