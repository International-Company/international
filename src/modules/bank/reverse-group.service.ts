import 'server-only';
import { prisma } from '@/core/db/prisma';
import { createLogger } from '@/core/logger/logger';
import { parseMoney } from '@/core/money/money';
import * as settings from '@/modules/settings/settings.service';
import { transferChannels } from '@/modules/exchange/machine.service';
import { parseRoutes } from '@/modules/whatsapp/group-routes';
import {
  answerInGroup,
  onGroupEdit,
  onGroupReaction,
  onGroupSighting,
  onLateGroupText,
  sentByBot,
  type GroupEdit,
  type GroupReaction,
  type GroupSighting,
  type LateGroupText,
} from '@/modules/whatsapp/whatsapp.service';
import { markOf } from './group-marks';
import { judgeReceiptPhoto, readReceiptPhoto } from './receipt-reader';
import { parseWords, readGroupTransfers, readReverseWord, reverseAnswer, reverseBalance, type ReverseWords } from './reverse-words';

const log = createLogger('bank:reverse-group');

/**
 * The reverse-movements group: money held from the gold section, spent on the
 * office's transfers, counted in the group itself.
 *
 * A member writes «لدي 2000 ش من قسم الذهب» and it is the balance. Each transfer
 * carried out in the group — its receipt put as a reply, a 👍 on it, «تم» under
 * it — is taken off, and the bot answers under it with what is left. Nothing
 * left, the account is closed: what is sent after that is neither counted nor
 * answered, until a new sum from the gold section opens it again.
 *
 * It lives in the one group chosen for it and touches nothing else: no drawer,
 * no ledger, no page. What is kept here is only what the sums are made of.
 */

export const REVERSE_WORDS_SETTING = 'bank.reverseWords';

export interface ReverseDeps {
  group: () => Promise<string>;
  channels: () => Promise<string[]>;
  /** The words the office has the bot understand. */
  words: () => Promise<ReverseWords>;
  answer: (chat: string, quote: { id: string; author: string | null; text: string }, text: string) => Promise<string | null>;
  judge: typeof judgeReceiptPhoto;
  read: typeof readReceiptPhoto;
  fromBot: (waId: string) => boolean;
}

const live: ReverseDeps = {
  group: async () => parseRoutes(await settings.getString('whatsapp.groupRoutes')).REVERSE_MOVES?.id ?? '',
  channels: () => transferChannels(),
  words: async () => parseWords(await settings.get(REVERSE_WORDS_SETTING)),
  answer: async (chat, quote, text) => (await answerInGroup(chat, quote, { text }))?.key?.id ?? null,
  judge: judgeReceiptPhoto,
  read: readReceiptPhoto,
  fromBot: sentByBot,
};

/** On a transfer carried out while the account was closed: never to be taken off a balance. */
const CLOSED = 'الحساب مغلق';

type At = { chat: string; waId: string; fromMe: boolean; author: string | null; name: string | null };
type Entry = { id: string; kind: string; amount: bigint; currency: string };

/** One thing at a time: two receipts at once must not both read the same balance. */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}

const movesOf = (chat: string, currency: string) =>
  prisma.reverseMove.findMany({
    where: { chat, currency, kind: { in: ['IN', 'OUT'] }, undoneAt: null },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { kind: true, amount: true },
  });

async function say(deps: ReverseDeps, at: At, what: Parameters<typeof reverseAnswer>[0], currency: string, entryId?: string) {
  const text = reverseAnswer(what, reverseBalance(await movesOf(at.chat, currency)), currency);
  try {
    const answerWaId = await deps.answer(at.chat, { id: at.waId, author: at.fromMe ? null : at.author, text: '' }, text);
    // Kept so «إلغاء» answering the bot's own line finds the movement.
    if (entryId && answerWaId) await prisma.reverseMove.update({ where: { id: entryId }, data: { answerWaId } });
  } catch (error) {
    log.warn('A movement was counted but its answer could not be sent', { error });
  }
}

/** Written down once, however many times the message is heard; null when it was already. */
async function keep(row: {
  chat: string;
  waId: string;
  refWaId?: string | null;
  kind: 'IN' | 'OUT' | 'TRANSFER';
  amount: bigint;
  currency: string;
  account?: string | null;
  author?: string | null;
  byName?: string | null;
}): Promise<Entry | null> {
  try {
    return await prisma.reverseMove.create({ data: row, select: { id: true, kind: true, amount: true, currency: true } });
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') return null;
    throw error;
  }
}

/** The transfers a message asks for, kept to be taken off when they are carried out. */
async function keepTransfers(deps: ReverseDeps, at: At, text: string): Promise<boolean> {
  const reads = readGroupTransfers(text, await deps.channels());
  if (reads.length === 0) return false;
  // Several in one message: one sum for each money, the whole message being carried out together.
  const sums = new Map<string, bigint>();
  for (const read of reads) sums.set(read.currency, (sums.get(read.currency) ?? 0n) + read.amount);
  for (const [currency, amount] of sums) {
    await keep({
      chat: at.chat,
      waId: at.waId,
      kind: 'TRANSFER',
      amount,
      currency,
      account: reads.length === 1 ? reads[0]!.account : null,
      author: at.fromMe ? null : at.author,
      byName: at.name,
    });
  }
  return true;
}

/**
 * The transfer a reply is on, read off the words it quotes when it was never
 * written down — sent before the group was followed, or while the link was down.
 */
async function knowQuoted(deps: ReverseDeps, at: At, sighting: GroupSighting) {
  // A quote this long was cut: what is missing of it may be another transfer.
  if (!sighting.quoted || !sighting.quotedText || sighting.quotedText.length >= 300) return;
  const known = await prisma.reverseMove.findFirst({
    where: { chat: at.chat, OR: [{ waId: sighting.quoted }, { refWaId: sighting.quoted }, { answerWaId: sighting.quoted }] },
    select: { id: true },
  });
  if (!known) await keepTransfers(deps, { ...at, waId: sighting.quoted, author: null, name: null }, sighting.quotedText);
}

/** What of a transfer has not been taken off yet. */
async function openOf(chat: string, waId: string) {
  const asked = await prisma.reverseMove.findMany({ where: { chat, waId, kind: 'TRANSFER', undoneAt: null } });
  const paid = await prisma.reverseMove.findMany({
    where: { chat, refWaId: waId, kind: 'OUT', undoneAt: null },
    select: { amount: true, currency: true },
  });
  return asked
    .map((row) => ({
      ...row,
      left: row.amount - paid.filter((entry) => entry.currency === row.currency).reduce((sum, entry) => sum + entry.amount, 0n),
    }))
    .filter((row) => row.left > 0n);
}

/**
 * Taken off the balance, and the group told. Before any balance in that money
 * was written, or once it ran out, there is nothing to take from: the transfer
 * is settled without it, so a later 👍 on it does not touch the next balance.
 */
async function takeOff(deps: ReverseDeps, at: At, key: string, ref: string | null, amount: bigint, currency: string) {
  const held = await prisma.reverseMove.findFirst({ where: { chat: at.chat, currency, kind: 'IN', undoneAt: null }, select: { id: true } });
  if (!held || reverseBalance(await movesOf(at.chat, currency)).left === 0n) {
    if (ref) {
      await prisma.reverseMove.updateMany({
        where: { chat: at.chat, waId: ref, kind: 'TRANSFER', currency, undoneAt: null },
        data: { undoneAt: new Date(), undoneBy: CLOSED },
      });
    }
    return;
  }
  const entry = await keep({ chat: at.chat, waId: key, refWaId: ref, kind: 'OUT', amount, currency, byName: at.name });
  if (entry) await say(deps, at, { kind: 'OUT', amount }, currency, entry.id);
}

/** A transfer carried out, by a 👍 or a word: the whole of what is left of it. */
async function carriedOut(deps: ReverseDeps, at: At, ref: string, key: string) {
  for (const row of await openOf(at.chat, ref)) await takeOff(deps, at, key, ref, row.left, row.currency);
}

async function cancel(deps: ReverseDeps, at: At, quoted: string) {
  const rows = await prisma.reverseMove.findMany({
    where: { chat: at.chat, kind: { in: ['IN', 'OUT'] }, undoneAt: null, OR: [{ waId: quoted }, { refWaId: quoted }, { answerWaId: quoted }] },
  });
  const sums = new Map<string, bigint>();
  for (const row of rows) sums.set(row.currency, (sums.get(row.currency) ?? 0n) + row.amount);
  // Never deleted: marked undone, and by whom.
  await prisma.reverseMove.updateMany({
    where: { id: { in: rows.map((row) => row.id) } },
    data: { undoneAt: new Date(), undoneBy: at.name ?? (at.fromMe ? 'المكتب' : null) },
  });
  for (const [currency, amount] of sums) await say(deps, at, { kind: 'UNDO', amount }, currency);
}

const toAmount = (value: string | null): bigint | null => {
  if (!value) return null;
  try {
    const amount = parseMoney(value);
    return amount > 0n ? amount : null;
  } catch {
    return null;
  }
};
const tail = (value: string | null) => (value ?? '').replace(/\D/g, '').slice(-9);

async function onPhoto(deps: ReverseDeps, at: At, sighting: GroupSighting) {
  await knowQuoted(deps, at, sighting);
  // The gold customer's own payment, put under the balance it made: no transfer of ours.
  const asked = sighting.quoted ? await openOf(at.chat, sighting.quoted) : [];
  if (sighting.quoted && asked.length === 0) return;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const waiting = sighting.quoted
    ? []
    : await prisma.reverseMove.findMany({ where: { chat: at.chat, kind: 'TRANSFER', undoneAt: null, createdAt: { gte: since } }, select: { waId: true }, take: 100 });
  if (!sighting.quoted && waiting.length === 0) return;
  const file = await sighting.download?.().catch(() => null);

  if (sighting.quoted) {
    const first = asked[0]!;
    const { toDecimalString } = await import('@/core/money/money');
    const seen = file
      ? await deps.judge(file, { account: first.account, amount: toDecimalString(first.left, 2), currency: first.currency })
      : null;
    // An error screen, a refusal: the money did not go. A 👍 still takes it off.
    if (seen && (seen.verdict === 'FAILED' || seen.verdict === 'NOT_A_RECEIPT')) {
      log.info('A photo under a transfer was not its receipt', { verdict: seen.verdict });
      return;
    }
    const sum = toAmount(seen?.amount ?? null);
    // Paid in part: that part alone. Any other reading: what was asked.
    const amount = asked.length === 1 && sum && sum < first.left ? sum : null;
    if (amount) await takeOff(deps, at, at.waId, sighting.quoted, amount, first.currency);
    else await carriedOut(deps, at, sighting.quoted, at.waId);
    return;
  }

  // Put without quoting: the waiting transfer with its sum and its account, or the only one with its sum.
  if (!file) return;
  const seen = await deps.read(file);
  const sum = toAmount(seen.amount);
  if (!sum) return;
  const open = (await Promise.all([...new Set(waiting.map((row) => row.waId))].map((waId) => openOf(at.chat, waId))))
    .flat()
    .filter((row) => !seen.currency || seen.currency === row.currency)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const same = open.filter((row) => row.left === sum);
  const toAccount = (row: { account: string | null }) => tail(row.account).length >= 6 && tail(row.account) === tail(seen.account);
  // Asked for twice, the same sum to the same account: the first of them, the balance being the same either way.
  const match = same.find(toAccount) ?? (same.length === 1 ? same[0] : null);
  if (match) return takeOff(deps, at, at.waId, match.waId, match.left, match.currency);
  // Paid in part: the one transfer to that account, the sum on the receipt.
  const part = open.filter((row) => toAccount(row) && sum < row.left);
  if (part.length === 1) await takeOff(deps, at, at.waId, part[0]!.waId, sum, part[0]!.currency);
}

/**
 * A transfer written under a photo: carried out already when the photo is its
 * receipt. Only when it is plainly that — a photo of whoever it is for, or one
 * that could not be read, leaves the transfer waiting as any other.
 */
async function onCaptioned(deps: ReverseDeps, at: At, sighting: GroupSighting) {
  const asked = await openOf(at.chat, at.waId);
  if (asked.length !== 1) return;
  const file = await sighting.download?.().catch(() => null);
  if (!file) return;
  const only = asked[0]!;
  const { toDecimalString } = await import('@/core/money/money');
  const seen = await deps.judge(file, { account: only.account, amount: toDecimalString(only.left, 2), currency: only.currency });
  if (seen.verdict !== 'SUCCESS') return;
  const sum = toAmount(seen.amount);
  await takeOff(deps, at, at.waId, at.waId, sum && sum < only.left ? sum : only.left, only.currency);
}

export async function readSighting(sighting: GroupSighting, deps: ReverseDeps = live): Promise<void> {
  if (!sighting.chat.endsWith('@g.us') || (await deps.group()) !== sighting.chat) return;
  const bot = sighting.fromMe && deps.fromBot(sighting.waId);
  const at: At = { chat: sighting.chat, waId: sighting.waId, fromMe: sighting.fromMe, author: sighting.author ?? null, name: sighting.name?.trim() || null };
  await inTurn(async () => {
    // A transfer the bot passed on here is a transfer all the same; nothing else of its own is read.
    if (await keepTransfers(deps, at, sighting.text)) {
      if (!bot && (sighting.mediaKind === 'image' || sighting.mediaKind === 'document')) await onCaptioned(deps, at, sighting);
      return;
    }
    if (bot) return;
    const word = readReverseWord(sighting.text, await deps.words());
    if (word?.kind === 'IN') {
      const entry = await keep({ chat: at.chat, waId: at.waId, kind: 'IN', amount: word.amount, currency: word.currency, byName: at.name });
      if (entry) await say(deps, at, { kind: 'IN', amount: word.amount }, word.currency, entry.id);
      return;
    }
    if (word?.kind === 'OUT') return takeOff(deps, at, at.waId, null, word.amount, word.currency);
    if (word?.kind === 'ASK_LEFT') {
      const monies = await prisma.reverseMove.groupBy({ by: ['currency'], where: { chat: at.chat, kind: 'IN', undoneAt: null } });
      for (const { currency } of monies) await say(deps, at, null, currency);
      return;
    }
    if (word?.kind === 'CANCEL') {
      if (sighting.quoted) await cancel(deps, at, sighting.quoted);
      return;
    }
    if (sighting.mediaKind === 'image' || sighting.mediaKind === 'document') return onPhoto(deps, at, sighting);
    if (word?.kind === 'DONE' && sighting.quoted) {
      await knowQuoted(deps, at, sighting);
      await carriedOut(deps, at, sighting.quoted, at.waId);
    }
  });
}

export async function readReaction(reaction: GroupReaction, deps: ReverseDeps = live): Promise<void> {
  if (markOf(reaction.emoji) !== 'done' || (await deps.group()) !== reaction.chat) return;
  const chat = reaction.chat;
  // Answered under the transfer itself, a reaction being nothing to quote: so by whoever wrote the transfer.
  const transfer = await prisma.reverseMove.findFirst({ where: { chat, waId: reaction.waId, kind: 'TRANSFER' }, select: { author: true } });
  if (!transfer) return;
  const at: At = { chat, waId: reaction.waId, fromMe: !transfer.author, author: transfer.author, name: reaction.name?.trim() || null };
  await inTurn(() => carriedOut(deps, at, reaction.waId, `${reaction.waId}~${Date.now()}`));
}

/** Words changed after they were sent: the sum follows, when nothing was done on it yet or it is the balance itself. */
export async function readEdit(edit: GroupEdit, deps: ReverseDeps = live): Promise<void> {
  if ((await deps.group()) !== edit.chat) return;
  const at: At = { chat: edit.chat, waId: edit.waId, fromMe: edit.fromMe, author: edit.author, name: edit.name?.trim() || null };
  await inTurn(async () => {
    const reads = readGroupTransfers(edit.text, await deps.channels());
    if (reads.length > 0) {
      const paid = await prisma.reverseMove.findFirst({
        where: {
          chat: edit.chat,
          OR: [
            { refWaId: edit.waId, kind: 'OUT', undoneAt: null },
            { waId: edit.waId, kind: 'TRANSFER', undoneBy: CLOSED },
          ],
        },
        select: { id: true },
      });
      if (paid) return;
      await prisma.reverseMove.deleteMany({ where: { chat: edit.chat, waId: edit.waId, kind: 'TRANSFER' } });
      await keepTransfers(deps, at, edit.text);
      return;
    }
    const word = readReverseWord(edit.text, await deps.words());
    if (word?.kind !== 'IN') return;
    const known = await prisma.reverseMove.findFirst({ where: { chat: edit.chat, waId: edit.waId, kind: 'IN' } });
    if (!known) {
      const entry = await keep({ chat: at.chat, waId: at.waId, kind: 'IN', amount: word.amount, currency: word.currency, byName: at.name });
      if (entry) await say(deps, at, { kind: 'IN', amount: word.amount }, word.currency, entry.id);
      return;
    }
    if (known.undoneAt || (known.amount === word.amount && known.currency === word.currency)) return;
    await prisma.reverseMove.update({ where: { id: known.id }, data: { amount: word.amount, currency: word.currency } });
    await say(deps, at, { kind: 'EDIT', amount: word.amount }, word.currency, known.id);
  });
}

/** Written while the link was down: a balance or a transfer is still counted, or every figure after it is wrong. */
export async function readLate(late: LateGroupText, deps: ReverseDeps = live): Promise<void> {
  if ((await deps.group()) !== late.chat) return;
  const word = readReverseWord(late.text, await deps.words());
  if (word && word.kind !== 'IN' && word.kind !== 'OUT') return;
  // Only what came after the group began to be counted.
  const begun = await prisma.reverseMove.findFirst({ where: { chat: late.chat, createdAt: { lt: late.at } }, select: { id: true } });
  if (!begun) return;
  await readSighting({ ...late, fromMe: false, mediaKind: null }, deps);
}

let registered = false;
export function registerReverseGroup(): void {
  if (registered) return;
  registered = true;
  const failed = (error: unknown) => log.warn('Could not read a message of the reverse-movements group', { error });
  onGroupSighting((sighting) => readSighting(sighting).catch(failed));
  onGroupReaction((reaction) => readReaction(reaction).catch(failed));
  onGroupEdit((edit) => readEdit(edit).catch(failed));
  onLateGroupText((late) => readLate(late).catch(failed));
}
