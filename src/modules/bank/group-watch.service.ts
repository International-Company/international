import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { createLogger } from '@/core/logger/logger';
import * as settings from '@/modules/settings/settings.service';
import type { Actor } from '@/modules/exchange/transaction.service';
import { alertManager } from './alerts.service';
import { transferName } from './bank-receipts.service';
import { askForward, executorGroups } from './group-feed.service';
import { resolve } from './group-performance.service';
import { paidSoFar } from './transfer-payments.service';

const log = createLogger('bank:watch');

/**
 * مراقب مجموعات التوجيه — each group transfers are passed on to, watched:
 * what it holds now and for how long, what it was asked, what its receipts
 * said; and, where the office set a time for that group, asked after by the
 * bot when it is slow, and the office told when it is slower still.
 *
 * No time is assumed: a group follows up only once the office gave it one.
 * What the bot writes in a group never names the customer or their number.
 */

export const WATCH_SETTING = 'bank.groupWatch';

import { minutesOrNull, NO_RULE, parseRules, type WatchRule } from './group-watch-rules';
export { NO_RULE, parseRules, REFUSAL_WORDS, type WatchRule } from './group-watch-rules';

export async function watchRules(): Promise<Record<string, WatchRule>> {
  return parseRules(await settings.get(WATCH_SETTING).catch(() => ({})));
}

/** The rule of the group a message is in, or none. */
export async function ruleFor(chat: string): Promise<WatchRule> {
  return (await watchRules())[chat] ?? NO_RULE;
}

function requireDesk(actor: Actor) {
  if (!['bank.execute', 'exchange.transfer.confirm'].some((key) => actor.permissions.includes(key))) {
    throw errors.forbidden('bank.execute');
  }
}

/** A group's rule set from the board. */
export async function setRule(groupId: string, rule: WatchRule, actor: Actor & { name: string }) {
  requireDesk(actor);
  if (!(await executorGroups()).some((group) => group.id === groupId)) {
    throw errors.notFound('Group', groupId);
  }
  const clean: WatchRule = {
    askAfter: minutesOrNull(rule.askAfter),
    alertAfter: minutesOrNull(rule.alertAfter),
    replyInGroup: rule.replyInGroup === true,
    paused: rule.paused === true,
  };
  const all = await watchRules();
  all[groupId] = clean;
  await settings.set(WATCH_SETTING, all, actor);
  return clean;
}

export interface WatchedTransfer {
  key: string;
  name: string;
  amount: string;
  currency: string;
  /** When it was passed on to this group. */
  forwardedAt: string;
  minutes: number;
  askedAt: string | null;
  askedBy: string | null;
  /** What its receipts add up to so far, when any came. */
  paid: string | null;
  /** Photos answering it that were not taken as its receipt, still unlooked at. */
  refused: number;
  /** The group message it came from, to ask after it from here. */
  messageId: string | null;
  state: 'ok' | 'asked' | 'late';
}

export interface WatchedGroup {
  id: string;
  name: string;
  rule: WatchRule;
  waiting: WatchedTransfer[];
  waitingSums: { currency: string; amount: string }[];
  doneToday: number;
  avgMinutesToday: number | null;
  refusedToday: number;
}

/** The start of today, as Palestine counts it. */
function startOfToday(): Date {
  const now = new Date();
  const local = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Hebron' }));
  const offset = local.getTime() - now.getTime();
  local.setHours(0, 0, 0, 0);
  return new Date(local.getTime() - offset);
}

/**
 * The transfers each executing group holds now — the latest group each was
 * passed on to — and what it did today. Read from the forwards of two days.
 */
async function current() {
  const groups = await executorGroups();
  const ids = new Set(groups.map((group) => group.id));
  const since = new Date(Date.now() - 48 * 3_600_000);
  const forwards = await prisma.groupForward.findMany({
    where: { createdAt: { gte: since }, targetChat: { in: [...ids] } },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      sourceChat: true,
      sourceWaId: true,
      targetChat: true,
      targetWaId: true,
      auto: true,
      byUserId: true,
      reactor: true,
      inquiredAt: true,
      inquiredBy: true,
      createdAt: true,
    },
  });
  const transfers = await resolve(forwards.map((entry) => ({ chat: entry.sourceChat, waId: entry.sourceWaId })));
  // The latest group each transfer went to holds it.
  const holder = new Map<string, { forward: (typeof forwards)[number]; transfer: NonNullable<ReturnType<typeof transfers.get>> }>();
  for (const forward of forwards) {
    const transfer = transfers.get(`${forward.sourceChat}|${forward.sourceWaId}`);
    if (transfer) holder.set(transfer.key, { forward, transfer });
  }
  return { groups, held: [...holder.values()] };
}

/** The board: each executing group, what it holds and for how long, and its day. */
export async function watchBoard(actor: Actor): Promise<{ groups: WatchedGroup[] }> {
  requireDesk(actor);
  const [{ groups, held }, rules] = await Promise.all([current(), watchRules()]);
  const now = Date.now();
  const today = startOfToday();

  const waiting = held.filter(({ transfer }) => transfer.waiting);
  const lines = waiting.map(({ transfer }) => {
    const [kind, id] = transfer.key.split(':') as ['deal' | 'request' | 'tiktok', string];
    return { kind, id, currency: transfer.currency };
  });
  const [paid, refusals, sources] = await Promise.all([
    paidSoFar(lines),
    prisma.receiptRejection.findMany({
      where: { status: 'OPEN', createdAt: { gte: new Date(now - 48 * 3_600_000) } },
      select: { kind: true, refId: true, chat: true, createdAt: true },
    }),
    waiting.length
      ? prisma.groupMessage.findMany({
          where: { OR: waiting.map(({ forward }) => ({ chat: forward.sourceChat, waId: forward.sourceWaId })) },
          select: { id: true, chat: true, waId: true },
        })
      : Promise.resolve([]),
  ]);

  const board: WatchedGroup[] = [];
  for (const group of groups) {
    const rule = rules[group.id] ?? NO_RULE;
    const mine = waiting.filter(({ forward }) => forward.targetChat === group.id);
    const list: WatchedTransfer[] = [];
    const sums = new Map<string, bigint>();
    for (const { forward, transfer } of mine) {
      const [kind, id] = transfer.key.split(':') as [string, string];
      const minutes = Math.max(0, Math.floor((now - forward.createdAt.getTime()) / 60_000));
      const late = rule.alertAfter !== null && minutes >= rule.alertAfter;
      sums.set(transfer.currency, (sums.get(transfer.currency) ?? 0n) + transfer.amount);
      list.push({
        key: transfer.key,
        name: await transferName(kind, id),
        amount: transfer.amount.toString(),
        currency: transfer.currency,
        forwardedAt: forward.createdAt.toISOString(),
        minutes,
        askedAt: forward.inquiredAt?.toISOString() ?? null,
        askedBy: forward.inquiredBy,
        paid: paid.get(transfer.key)?.toString() ?? null,
        refused: refusals.filter((row) => `${row.kind}:${row.refId}` === transfer.key).length,
        messageId: sources.find((row) => row.chat === forward.sourceChat && row.waId === forward.sourceWaId)?.id ?? null,
        state: late ? 'late' : forward.inquiredAt ? 'asked' : 'ok',
      });
    }
    list.sort((a, b) => b.minutes - a.minutes);
    const doneToday = held.filter(
      ({ forward, transfer }) => forward.targetChat === group.id && !transfer.waiting && transfer.sentAt && transfer.sentAt >= today,
    );
    const minutes = doneToday
      .map(({ forward, transfer }) => (transfer.sentAt!.getTime() - forward.createdAt.getTime()) / 60_000)
      .filter((value) => value >= 0);
    board.push({
      id: group.id,
      name: group.name,
      rule,
      waiting: list,
      waitingSums: [...sums.entries()].map(([currency, amount]) => ({ currency, amount: amount.toString() })),
      doneToday: doneToday.length,
      avgMinutesToday: minutes.length ? Math.round(minutes.reduce((sum, value) => sum + value, 0) / minutes.length) : null,
      refusedToday: refusals.filter((row) => row.chat === group.id && row.createdAt >= today).length,
    });
  }
  return { groups: board };
}

/** The name the bot signs its own asking with, on the board. */
export const WATCHER_NAME = 'المراقب الآلي';

/**
 * Run each minute: in each group the office gave a time to, a transfer slower
 * than it is asked after once, under its copy; slower than the second time, the
 * desk and the manager are told once. Nothing in a paused group, nor in one
 * without a time.
 */
export async function followUp(): Promise<{ asked: number; told: number }> {
  const rules = await watchRules();
  if (!Object.values(rules).some((rule) => !rule.paused && (rule.askAfter !== null || rule.alertAfter !== null))) {
    return { asked: 0, told: 0 };
  }
  const { isLinked } = await import('@/modules/whatsapp/whatsapp.service');
  const { groups, held } = await current();
  const now = Date.now();
  let asked = 0;
  let told = 0;
  for (const { forward, transfer } of held) {
    if (!transfer.waiting) continue;
    const rule = rules[forward.targetChat];
    if (!rule || rule.paused) continue;
    const minutes = (now - forward.createdAt.getTime()) / 60_000;
    const [kind, id] = transfer.key.split(':') as [string, string];

    if (rule.askAfter !== null && minutes >= rule.askAfter && !forward.inquiredAt && forward.targetWaId && isLinked()) {
      try {
        await askForward(forward, WATCHER_NAME);
        asked += 1;
        // A breath between groups' messages.
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      } catch (error) {
        log.warn('Could not ask after a slow transfer', { error });
        /*
         * Not tried again every minute: a group the bot has left, or a copy
         * deleted, fails the same way each time — a send attempt a minute for as
         * long as the transfer waits. Written down as tried, and said so on the
         * desk; the manager is still told when it runs late.
         */
        await prisma.groupForward
          .update({ where: { id: forward.id }, data: { inquiredAt: new Date(), inquiredBy: `${WATCHER_NAME} — تعذّر الإرسال` } })
          .catch(() => undefined);
      }
    }

    if (rule.alertAfter !== null && minutes >= rule.alertAfter) {
      const group = groups.find((entry) => entry.id === forward.targetChat)?.name ?? 'مجموعة';
      const said = await alertManager({
        key: `watch:${transfer.key}`,
        titleAr: 'حركة موجّهة متأخرة',
        bodyAr: `${await transferName(kind, id)} عند ${group} منذ ${Math.round(minutes)} دقيقة ولم يصل إشعارها${forward.inquiredAt ? '، وسُئل عنها في المجموعة' : ''}.`,
        link: '/bank?tab=monitor',
      }).catch(() => false);
      if (said) told += 1;
    }
  }
  if (asked || told) log.info('Slow transfers followed up', { asked, told });
  return { asked, told };
}
