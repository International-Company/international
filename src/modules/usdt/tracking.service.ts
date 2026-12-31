import 'server-only';
import { randomBytes } from 'node:crypto';
import { prisma, type DbClient } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import * as settings from '@/modules/settings/settings.service';
import { explorerLinks } from './sync.service';

/**
 * A USDT deal followed by its customer, on a page of its own with no sign-in.
 *
 * The link is the only key: a random part long enough that it cannot be found
 * by trying, made the first time a teller asks for it. What the page shows is
 * what the customer already knows — what they sent or paid, what they get, and
 * where it stands — and nothing of the office: no names, no phones, no
 * balances, not even the deal's own reference. Off in the settings, no link
 * opens anything.
 */

export const TRACKED_TYPES = ['USDT_RECEIVE', 'USDT_SEND', 'USDT_SALE'] as const;

/** 24 random bytes as URL-safe letters: 32 characters, far past guessing. */
export function newToken(): string {
  return randomBytes(24).toString('base64url');
}

/** Only what a link could be: anything else is not looked up at all. */
export function tokenShape(token: string): boolean {
  return /^[A-Za-z0-9_-]{32}$/.test(token);
}

export async function trackingOn(db: DbClient = prisma): Promise<boolean> {
  return settings.getBoolean('usdt.trackingLinks', db).catch(() => false);
}

/** The page's address for this deal, its link made the first time it is asked for. */
export async function trackingLink(transactionId: string, origin: string, db: DbClient = prisma): Promise<string> {
  if (!(await trackingOn(db))) {
    throw errors.precondition('Tracking links are switched off', 'errors.trackingOff');
  }
  const deal = await db.transaction.findUnique({
    where: { id: transactionId },
    select: { id: true, type: true, status: true, trackToken: true },
  });
  if (!deal) throw errors.notFound('Transaction', transactionId);
  if (!(TRACKED_TYPES as readonly string[]).includes(deal.type)) {
    throw errors.precondition('Only USDT deals have a tracking link', 'errors.trackingType');
  }
  let token = deal.trackToken;
  if (!token) {
    token = newToken();
    // Only if still without one: two presses at once give the same link, not two.
    const set = await db.transaction.updateMany({ where: { id: deal.id, trackToken: null }, data: { trackToken: token } });
    if (set.count === 0) {
      token = (await db.transaction.findUnique({ where: { id: deal.id }, select: { trackToken: true } }))?.trackToken ?? token;
    }
  }
  return `${origin.replace(/\/+$/, '')}/t/${token}`;
}

/** The link only when it is on: under a receipt sent on its own, never a failure if it cannot be made. */
export async function trackingLinkIfOn(transactionId: string, origin: string | null | undefined): Promise<string | null> {
  if (!origin || !(await trackingOn())) return null;
  return trackingLink(transactionId, origin).catch(() => null);
}

export type StepState = 'done' | 'current' | 'waiting' | 'failed';

export interface TrackStep {
  label: string;
  state: StepState;
  at: Date | null;
  /** A line under it: the account the money goes to, the address the coins went to. */
  detail?: string | null;
}

export interface TrackView {
  office: string;
  kind: 'RECEIVE' | 'SEND' | 'SALE';
  /** The coins in it, and the other money: each as the customer reads it. */
  coins: { amount: bigint; token: string };
  money: { amount: bigint; currency: string };
  network: string | null;
  createdAt: Date;
  reversed: boolean;
  done: boolean;
  steps: TrackStep[];
  explorer: { url: string; name: string | null } | null;
}

/** Kept left to right inside the Arabic line it is shown in. */
const isolated = (text: string | null) => (text ? `\u2066${text}\u2069` : null);

/** Most of an address hidden: enough for the customer to know it is theirs. */
export function shortAddress(address: string | null | undefined): string | null {
  const value = address?.trim();
  if (!value) return null;
  return value.length <= 14 ? value : `${value.slice(0, 6)}…${value.slice(-6)}`;
}

/** Most of an account hidden the same way: its last four. */
export function shortAccount(account: string | null | undefined): string | null {
  const value = account?.replace(/\s+/g, '').trim();
  if (!value) return null;
  return value.length <= 4 ? value : `••••${value.slice(-4)}`;
}

const TRACK_SELECT = {
  id: true,
  type: true,
  status: true,
  createdAt: true,
  fromAmount: true,
  fromCurrency: true,
  toAmount: true,
  toCurrency: true,
  payoutCashAmount: true,
  payoutBankAmount: true,
  payoutBankChannel: true,
  payoutAccount: true,
  payoutAddress: true,
  transferConfirmedAt: true,
  approvalState: true,
  approvalDecidedAt: true,
  trackToken: true,
  chainTransaction: { select: { txHash: true, network: true, createdAt: true } },
  payoutWallet: { select: { network: true } },
} as const;

type TrackedDeal = NonNullable<
  Awaited<ReturnType<typeof prisma.transaction.findUnique<{ where: { id: string }; select: typeof TRACK_SELECT }>>>
>;

/** What the page says, from the deal as it stands. Pure: the rules are pinned by tests. */
export function trackSteps(deal: Omit<TrackedDeal, 'id' | 'trackToken'>): Pick<TrackView, 'kind' | 'steps' | 'done'> {
  const steps: TrackStep[] = [];
  if (deal.type === 'USDT_RECEIVE') {
    steps.push({ label: 'وصل تحويلك وتم تأكيده', state: 'done', at: deal.createdAt });
    const bank = deal.payoutBankAmount > 0n;
    const cash = deal.payoutCashAmount > 0n;
    if (cash) steps.push({ label: bank ? 'استلمت جزءاً نقداً' : 'استلمت المبلغ نقداً', state: 'done', at: deal.createdAt });
    if (bank) {
      const sent = Boolean(deal.transferConfirmedAt);
      const where = [deal.payoutBankChannel, isolated(shortAccount(deal.payoutAccount))].filter(Boolean).join(' · ');
      steps.push({
        label: sent ? 'تم التحويل إلى حسابك' : 'جارٍ التحويل إلى حسابك',
        state: sent ? 'done' : 'current',
        at: deal.transferConfirmedAt,
        detail: where || null,
      });
    }
    const done = !bank || Boolean(deal.transferConfirmedAt);
    steps.push({ label: 'اكتملت الحركة', state: done ? 'done' : 'waiting', at: done ? (deal.transferConfirmedAt ?? deal.createdAt) : null });
    return { kind: 'RECEIVE', steps, done };
  }
  if (deal.type === 'USDT_SEND') {
    steps.push({ label: 'استلمنا المبلغ منك', state: 'done', at: deal.createdAt });
    const declined = deal.approvalState === 'DECLINED';
    const waitingApproval = deal.approvalState === 'PENDING';
    if (deal.approvalState) {
      steps.push({
        label: declined ? 'لم تتم الموافقة على الإرسال' : waitingApproval ? 'بانتظار الموافقة على الإرسال' : 'تمت الموافقة على الإرسال',
        state: declined ? 'failed' : waitingApproval ? 'current' : 'done',
        at: waitingApproval ? null : deal.approvalDecidedAt,
      });
    }
    const sent = Boolean(deal.transferConfirmedAt || deal.chainTransaction);
    steps.push({
      label: sent ? 'تم إرسال USDT إلى عنوانك' : 'جارٍ إرسال USDT إلى عنوانك',
      state: sent ? 'done' : declined ? 'waiting' : waitingApproval ? 'waiting' : 'current',
      at: deal.transferConfirmedAt ?? deal.chainTransaction?.createdAt ?? null,
      detail: isolated(shortAddress(deal.payoutAddress)),
    });
    steps.push({ label: 'اكتملت الحركة', state: sent ? 'done' : 'waiting', at: sent ? (deal.transferConfirmedAt ?? null) : null });
    return { kind: 'SEND', steps, done: sent };
  }
  // A sale is recorded once the coins are on their way: it is done as it is written.
  steps.push({ label: 'استلمنا المبلغ منك', state: 'done', at: deal.createdAt });
  steps.push({ label: 'تم إرسال USDT إلى عنوانك', state: 'done', at: deal.createdAt, detail: isolated(shortAddress(deal.payoutAddress)) });
  steps.push({ label: 'اكتملت الحركة', state: 'done', at: deal.createdAt });
  return { kind: 'SALE', steps, done: true };
}

/** The page for a link, or null when there is none to show — off, unknown, or not a USDT deal. */
export async function trackedDeal(token: string, db: DbClient = prisma): Promise<TrackView | null> {
  if (!tokenShape(token) || !(await trackingOn(db))) return null;
  const rows = await db.transaction.findMany({ where: { trackToken: token }, select: TRACK_SELECT, take: 2 });
  // Never two deals behind one link: if it ever happened, neither is shown.
  if (rows.length !== 1) return null;
  const deal = rows[0]!;
  if (!(TRACKED_TYPES as readonly string[]).includes(deal.type)) return null;

  const office = (await settings.getString('company.name.ar', db).catch(() => '')).trim();
  const reversed = deal.status === 'REVERSED';
  const { kind, steps, done } = trackSteps(deal);
  const receive = deal.type === 'USDT_RECEIVE';
  // A transfer typed in by hand has no network worth naming.
  const chain = deal.chainTransaction?.network ?? deal.payoutWallet?.network ?? null;
  const network = chain && chain !== 'MANUAL' ? chain : null;
  const links = deal.chainTransaction ? explorerLinks(deal.chainTransaction.network, deal.chainTransaction.txHash, []) : null;
  return {
    office,
    kind,
    coins: receive ? { amount: deal.fromAmount, token: deal.fromCurrency } : { amount: deal.toAmount, token: deal.toCurrency },
    money: receive ? { amount: deal.toAmount, currency: deal.toCurrency } : { amount: deal.fromAmount, currency: deal.fromCurrency },
    network,
    createdAt: deal.createdAt,
    reversed,
    done: done && !reversed,
    steps: reversed ? [{ label: 'أُلغيت هذه الحركة', state: 'failed', at: null }] : steps,
    explorer: links?.tx ? { url: links.tx, name: links.name } : null,
  };
}

/**
 * The address the app is reached at, as the asker's browser sees it: behind the
 * platform's proxy the request's own URL is an internal one.
 */
export function originOf(request: { url: string; headers: Headers }): string {
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || request.headers.get('host') || new URL(request.url).host;
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || new URL(request.url).protocol.replace(':', '');
  return `${proto}://${host}`;
}
