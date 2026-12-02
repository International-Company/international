import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { createLogger } from '@/core/logger/logger';
import * as notifications from '@/modules/notifications/notifications.service';
import * as settings from '@/modules/settings/settings.service';
import { rateDeviationBps, sampled, splitDeals, type ReviewReason } from './review-rules';

const log = createLogger('internal-audit:review');

/**
 * المراجعة اليومية — the supervisor goes over a teller's day: the deals the
 * rules raise, and a random few besides. Each is marked sound, or given a note
 * the teller must answer; the supervisor then closes it. Nothing here changes
 * a deal: it is a record of who looked, what they saw, and what was said.
 */

export interface Actor {
  id: string;
  name: string;
  permissions: string[];
}

export const SUPERVISE = ['treasury.supervise', 'treasury.handover.manage'];

export function isSupervisor(actor: Actor): boolean {
  return SUPERVISE.some((key) => actor.permissions.includes(key));
}

function requireSupervisor(actor: Actor): void {
  if (!isSupervisor(actor)) throw errors.forbidden('treasury.supervise');
}

/** A day as Palestine counts it, from midnight to midnight. */
export function dayRange(day: string): { from: Date; to: Date } {
  const [year = 1970, month = 1, date = 1] = day.split('-').map(Number);
  return { from: new Date(midnightOf(year, month, date)), to: new Date(midnightOf(year, month, date + 1)) };
}

/** Palestine's midnight starting a day, as a moment: its offset read at that very midnight, not at noon. */
function midnightOf(year: number, month: number, date: number): number {
  const wall = Date.UTC(year, month - 1, date);
  const offsetAt = (at: number) => {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Hebron', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(at));
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - at;
  };
  // Twice: the offset at a first guess, then at the moment that guess gives — right across a change of clock.
  const first = wall - offsetAt(wall);
  return wall - offsetAt(first);
}

/** Today, as Palestine counts it: YYYY-MM-DD. */
export function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron' }).format(new Date());
}

export interface ReviewItem {
  id: string;
  reference: string;
  type: string;
  createdAt: string;
  teller: { id: string; name: string };
  customer: string | null;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  toAmount: string;
  rate: string;
  status: string;
  reasons: ReviewReason[];
  /** What each reason saw, for the supervisor to read: the deviation, the count, who deleted it. */
  details: { deviationBps?: number; splitCount?: number; reversedBy?: string; reversedAfterMinutes?: number; reverseReason?: string | null };
  review: {
    id: string;
    status: string;
    note: string | null;
    reviewedBy: string;
    reviewedAt: string;
    reply: string | null;
    repliedAt: string | null;
  } | null;
}

const nameOf = (user: { fullNameAr: string | null; fullNameEn: string | null } | null | undefined) =>
  user?.fullNameAr?.trim() || user?.fullNameEn?.trim() || '—';

/** The day's deals that are raised for review, the riskiest first; and the tellers who worked it. */
export async function dayReview(day: string, actor: Actor, tellerId?: string | null) {
  requireSupervisor(actor);
  const { from, to } = dayRange(day);
  const [deviationPct, splitAt, samplePct] = await Promise.all([
    settings.getNumber('audit.rateDeviationPct').catch(() => 1),
    settings.getNumber('audit.splitCount').catch(() => 3),
    settings.getNumber('audit.samplePercent').catch(() => 5),
  ]);

  const deals = await prisma.transaction.findMany({
    where: {
      createdAt: { gte: from, lt: to },
      reversalOfId: null,
      status: { not: 'DRAFT' },
      ...(tellerId ? { createdById: tellerId } : {}),
    },
    orderBy: { createdAt: 'asc' },
    take: 3000,
    select: {
      id: true,
      reference: true,
      type: true,
      status: true,
      createdAt: true,
      customerId: true,
      counterpartyName: true,
      counterpartyPhone: true,
      fromCurrency: true,
      fromAmount: true,
      toCurrency: true,
      toAmount: true,
      rate: true,
      intakeCashAmount: true,
      createdById: true,
      createdBy: { select: { fullNameAr: true, fullNameEn: true } },
      customer: { select: { fullNameAr: true, fullNameEn: true } },
      appliedRate: { select: { buyRate: true, sellRate: true } },
      priceException: { select: { status: true } },
      reversedBy: { select: { createdAt: true, reverseReason: true, createdBy: { select: { fullNameAr: true, fullNameEn: true } } } },
    },
  });

  const split = splitDeals(deals, splitAt);
  const raised: ReviewItem[] = [];
  for (const deal of deals) {
    const reasons: ReviewReason[] = [];
    const details: ReviewItem['details'] = {};
    if (deal.status === 'REVERSED' && deal.intakeCashAmount > 0n && deal.reversedBy) {
      reasons.push('REVERSED_AFTER_CASH');
      details.reversedBy = nameOf(deal.reversedBy.createdBy);
      details.reversedAfterMinutes = Math.max(0, Math.round((deal.reversedBy.createdAt.getTime() - deal.createdAt.getTime()) / 60_000));
      details.reverseReason = deal.reversedBy.reverseReason;
    }
    if (split.has(deal.id)) {
      reasons.push('SPLIT');
      details.splitCount = split.get(deal.id);
    }
    // A price the manager approved is his decision, not the teller's.
    const approved = deal.priceException && ['APPROVED', 'USED'].includes(deal.priceException.status);
    if (deal.appliedRate && !approved && deviationPct > 0) {
      const bps = rateDeviationBps(deal.rate, { buy: deal.appliedRate.buyRate, sell: deal.appliedRate.sellRate });
      if (bps !== null && bps > deviationPct * 100) {
        reasons.push('OFF_RATE');
        details.deviationBps = bps;
      }
    }
    if (reasons.length === 0 && sampled(deal.id, samplePct)) reasons.push('SAMPLE');
    if (reasons.length === 0) continue;
    raised.push({
      id: deal.id,
      reference: deal.reference,
      type: deal.type,
      createdAt: deal.createdAt.toISOString(),
      teller: { id: deal.createdById, name: nameOf(deal.createdBy) },
      customer: deal.customer ? nameOf(deal.customer) : deal.counterpartyName?.trim() || null,
      fromCurrency: deal.fromCurrency,
      fromAmount: deal.fromAmount.toString(),
      toCurrency: deal.toCurrency,
      toAmount: deal.toAmount.toString(),
      rate: deal.rate.toString(),
      status: deal.status,
      reasons,
      details,
      review: null,
    });
  }

  // Each raised deal with the latest word on it.
  const reviews = raised.length
    ? await prisma.auditReview.findMany({
        where: { transactionId: { in: raised.map((item) => item.id) } },
        orderBy: { reviewedAt: 'desc' },
      })
    : [];
  const reviewers = await peopleNamed(reviews.map((review) => review.reviewedById));
  for (const item of raised) {
    const review = reviews.find((row) => row.transactionId === item.id);
    if (!review) continue;
    item.review = {
      id: review.id,
      status: review.status,
      note: review.note,
      reviewedBy: reviewers.get(review.reviewedById) ?? '—',
      reviewedAt: review.reviewedAt.toISOString(),
      reply: review.reply,
      repliedAt: review.repliedAt?.toISOString() ?? null,
    };
  }

  const weight = (item: ReviewItem) =>
    (item.reasons.includes('REVERSED_AFTER_CASH') ? 8 : 0) +
    (item.reasons.includes('OFF_RATE') ? 4 : 0) +
    (item.reasons.includes('SPLIT') ? 2 : 0);
  raised.sort((a, b) => weight(b) - weight(a) || a.createdAt.localeCompare(b.createdAt));

  const tellers = new Map<string, { id: string; name: string; deals: number; raised: number; pending: number }>();
  for (const deal of deals) {
    const row = tellers.get(deal.createdById) ?? { id: deal.createdById, name: nameOf(deal.createdBy), deals: 0, raised: 0, pending: 0 };
    row.deals += 1;
    tellers.set(deal.createdById, row);
  }
  for (const item of raised) {
    const row = tellers.get(item.teller.id);
    if (!row) continue;
    row.raised += 1;
    if (!item.review) row.pending += 1;
  }

  return {
    day,
    rules: { deviationPct, splitAt, samplePct },
    deals: deals.length,
    items: raised,
    tellers: [...tellers.values()].sort((a, b) => b.raised - a.raised || a.name.localeCompare(b.name, 'ar')),
  };
}

async function peopleNamed(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const people = await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, fullNameAr: true, fullNameEn: true } });
  return new Map(people.map((person) => [person.id, nameOf(person)]));
}

/** The supervisor's word on a deal: sound, or a note for the teller to answer. */
export async function decide(
  input: { transactionId: string; verdict: 'OK' | 'FLAGGED'; note?: string | null; reasons: ReviewReason[] },
  actor: Actor,
) {
  requireSupervisor(actor);
  const note = input.note?.trim() || null;
  if (input.verdict === 'FLAGGED' && !note) {
    throw errors.validation([{ path: 'note', message: 'A note is required' }], 'اكتب الملاحظة للتلر');
  }
  const deal = await prisma.transaction.findUnique({
    where: { id: input.transactionId },
    select: { id: true, reference: true, createdById: true },
  });
  if (!deal) throw errors.notFound('Transaction', input.transactionId);
  if (deal.createdById === actor.id) {
    throw errors.conflict('A deal is not reviewed by whoever made it', 'internalAudit.err.ownDeal');
  }
  // One word a deal: a second replaces the first, as long as the teller has not answered.
  const existing = await prisma.auditReview.findFirst({
    where: { transactionId: deal.id },
    orderBy: { reviewedAt: 'desc' },
  });
  if (existing && existing.status === 'ANSWERED') {
    throw errors.conflict('The teller has answered; close it instead', 'internalAudit.err.answered');
  }
  const data = {
    status: input.verdict,
    note,
    reasons: JSON.stringify(input.reasons),
    reviewedById: actor.id,
    reviewedAt: new Date(),
  };
  const review = existing
    ? await prisma.auditReview.update({ where: { id: existing.id }, data })
    : await prisma.auditReview.create({ data: { ...data, transactionId: deal.id, tellerId: deal.createdById } });

  if (input.verdict === 'FLAGGED') {
    await notifications
      .notify(
        {
          severity: 'WARNING',
          eventKey: 'audit.flagged',
          module: 'audit',
          titleEn: 'A note from your supervisor on a deal',
          titleAr: 'ملاحظة تدقيق من المشرف تنتظر ردك',
          bodyEn: `${deal.reference}: ${note}`,
          bodyAr: `${deal.reference}: ${note}`,
          entityType: 'AuditReview',
          entityId: review.id,
          link: '/counter/my-reviews',
        },
        { userIds: [deal.createdById] },
      )
      .catch((error) => log.warn('Could not tell the teller of a note', { error }));
  }
  return { id: review.id, status: review.status };
}

/** The teller's answer to a note on one of their deals. */
export async function reply(id: string, text: string, actor: Actor) {
  const words = text.trim();
  if (!words) throw errors.validation([{ path: 'reply', message: 'A reply is required' }], 'اكتب ردك');
  const review = await prisma.auditReview.findUnique({ where: { id } });
  if (!review) throw errors.notFound('AuditReview', id);
  if (review.tellerId !== actor.id) throw errors.forbidden('audit.reply');
  if (review.status !== 'FLAGGED' && review.status !== 'ANSWERED') {
    throw errors.conflict('Nothing to answer here', 'internalAudit.err.nothingToAnswer');
  }
  await prisma.auditReview.update({ where: { id }, data: { reply: words.slice(0, 2000), repliedAt: new Date(), status: 'ANSWERED' } });
  const deal = await prisma.transaction.findUnique({ where: { id: review.transactionId }, select: { reference: true } });
  await notifications
    .notify(
      {
        severity: 'INFO',
        eventKey: 'internalAudit.err.answered',
        module: 'audit',
        titleEn: 'A teller answered a review note',
        titleAr: `ردّ ${actor.name} على ملاحظة التدقيق`,
        bodyEn: `${deal?.reference ?? ''}: ${words}`,
        bodyAr: `${deal?.reference ?? ''}: ${words}`,
        entityType: 'AuditReview',
        entityId: id,
        link: '/treasury/audit',
      },
      { userIds: [review.reviewedById] },
    )
    .catch((error) => log.warn('Could not tell the supervisor of a reply', { error }));
  return { id, status: 'ANSWERED' };
}

/** The supervisor closes a note once the answer satisfies them. */
export async function close(id: string, actor: Actor) {
  requireSupervisor(actor);
  const review = await prisma.auditReview.findUnique({ where: { id } });
  if (!review) throw errors.notFound('AuditReview', id);
  await prisma.auditReview.update({ where: { id }, data: { status: 'CLOSED', closedById: actor.id, closedAt: new Date() } });
  return { id, status: 'CLOSED' };
}

/** The open notes on the supervisor's desk: given and not yet answered, and answered and not yet closed. */
export async function openNotes(actor: Actor) {
  requireSupervisor(actor);
  const rows = await prisma.auditReview.findMany({
    where: { status: { in: ['FLAGGED', 'ANSWERED'] } },
    orderBy: { reviewedAt: 'desc' },
    take: 200,
  });
  return withDeals(rows);
}

/** A teller's own notes: what they must answer, and what they answered lately. */
export async function myNotes(actor: Actor) {
  const rows = await prisma.auditReview.findMany({
    where: { tellerId: actor.id, status: { in: ['FLAGGED', 'ANSWERED', 'CLOSED'] }, note: { not: null } },
    orderBy: { reviewedAt: 'desc' },
    take: 60,
  });
  return withDeals(rows);
}

/** How many notes wait for this teller's answer. */
export async function myWaiting(actor: Actor): Promise<number> {
  return prisma.auditReview.count({ where: { tellerId: actor.id, status: 'FLAGGED' } });
}

async function withDeals(rows: Awaited<ReturnType<typeof prisma.auditReview.findMany>>) {
  const deals = rows.length
    ? await prisma.transaction.findMany({
        where: { id: { in: rows.map((row) => row.transactionId) } },
        select: { id: true, reference: true, type: true, createdAt: true, fromCurrency: true, fromAmount: true, toCurrency: true, toAmount: true },
      })
    : [];
  const people = await peopleNamed(rows.flatMap((row) => [row.reviewedById, row.tellerId]));
  return rows.map((row) => {
    const deal = deals.find((entry) => entry.id === row.transactionId);
    return {
      id: row.id,
      status: row.status,
      note: row.note,
      reply: row.reply,
      reasons: JSON.parse(row.reasons || '[]') as ReviewReason[],
      reviewedBy: people.get(row.reviewedById) ?? '—',
      teller: people.get(row.tellerId) ?? '—',
      reviewedAt: row.reviewedAt.toISOString(),
      repliedAt: row.repliedAt?.toISOString() ?? null,
      deal: deal
        ? {
            id: deal.id,
            reference: deal.reference,
            type: deal.type,
            createdAt: deal.createdAt.toISOString(),
            fromCurrency: deal.fromCurrency,
            fromAmount: deal.fromAmount.toString(),
            toCurrency: deal.toCurrency,
            toAmount: deal.toAmount.toString(),
          }
        : null,
    };
  });
}
