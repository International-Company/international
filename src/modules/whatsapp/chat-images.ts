import 'server-only';
import { createHash } from 'node:crypto';
import { prisma, type DbClient } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { readProofImage } from '@/modules/exchange/proof-image';
import { OFFICE_OWNER } from './accounts';

/**
 * Files in the inbox's conversations — photos, voice notes, videos and
 * documents — sent to customers or by them, kept so the conversation shows them.
 *
 * A photo sent from the screen is shrunk in the browser first and checked by its
 * bytes here: it is sent on to WhatsApp and served back to staff, so it has to
 * actually be a picture. What a customer sends is kept as WhatsApp gave it.
 */

/** Past this a file is left on the phone, and the conversation shows a clip. */
export const MAX_KEPT_MEDIA = 16 * 1024 * 1024;

export type MediaKind = 'image' | 'audio' | 'video' | 'document' | 'sticker';

export function mediaKindOf(mimeType: string): MediaKind {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('audio/')) return 'audio';
  if (mimeType.startsWith('video/')) return 'video';
  return 'document';
}

export interface ReadyImage {
  bytes: Buffer;
  mimeType: string;
}

/** The photo as sent from the screen, or a refusal the screen can show. */
export function readyImage(base64: string): ReadyImage {
  const read = readProofImage(base64);
  if (typeof read === 'string') throw errors.precondition('Not a usable photo', read);
  return read;
}

export interface KeptMedia {
  id: string;
  kind: MediaKind;
}

/** A file's fingerprint: sha256, base64 — the very form WhatsApp gives a file it carries. */
export function fileHash(bytes: Buffer | Uint8Array): string {
  return createHash('sha256').update(bytes).digest('base64');
}

/**
 * Keeps a file. `ownerId` is the teller whose number it came through, or null for the office's.
 *
 * The same file kept again for the same owner is not stored twice: a receipt
 * is seen in its group, then kept as that group's reply, then as the
 * transfer's receipt — three copies of one photo, before. It is now one file
 * that each of them points to; nothing that pointed to it loses it, because a
 * file is only ever deleted when nothing points to it (`deleteUnusedFiles`).
 */
export async function keepMedia(
  media: { bytes: Buffer; mimeType: string; fileName?: string | null },
  ownerId: string | null,
): Promise<KeptMedia | null> {
  if (media.bytes.length === 0 || media.bytes.length > MAX_KEPT_MEDIA) return null;
  const sha256 = fileHash(media.bytes);
  const fileName = media.fileName?.slice(0, 200) ?? null;
  const same = await prisma.chatImage.findFirst({
    where: { sha256, ownerId, size: media.bytes.length, mimeType: media.mimeType, fileName },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (same) return { id: same.id, kind: mediaKindOf(media.mimeType) };
  const row = await prisma.chatImage.create({
    data: {
      ownerId,
      mimeType: media.mimeType,
      fileName,
      size: media.bytes.length,
      data: new Uint8Array(media.bytes),
      sha256,
    },
    select: { id: true },
  });
  return { id: row.id, kind: mediaKindOf(media.mimeType) };
}

/**
 * Every place a kept file is pointed to from. A file is deleted only when
 * none of these names it — a receipt, a conversation's photo, a notice, a
 * wallet's screenshot — so no clean-up can take one still shown anywhere.
 * A new place that keeps a file's id must be added here.
 */
async function filesInUse(ids: string[], db: DbClient): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const inIds = { in: ids };
  const found = await Promise.all([
    db.groupMessage.findMany({ where: { mediaId: inIds }, select: { mediaId: true } }).then((rows) => rows.map((row) => row.mediaId)),
    db.groupReply.findMany({ where: { mediaId: inIds }, select: { mediaId: true } }).then((rows) => rows.map((row) => row.mediaId)),
    db.receiptRejection.findMany({ where: { mediaId: inIds }, select: { mediaId: true } }).then((rows) => rows.map((row) => row.mediaId)),
    db.mediaReading.findMany({ where: { mediaId: inIds }, select: { mediaId: true } }).then((rows) => rows.map((row) => row.mediaId)),
    db.transferReceipt.findMany({ where: { imageId: inIds }, select: { imageId: true } }).then((rows) => rows.map((row) => row.imageId)),
    db.tellerChatMessage.findMany({ where: { imageId: inIds }, select: { imageId: true } }).then((rows) => rows.map((row) => row.imageId)),
    db.botMessage.findMany({ where: { imageId: inIds }, select: { imageId: true } }).then((rows) => rows.map((row) => row.imageId)),
    db.remittanceNotice.findMany({ where: { imageId: inIds }, select: { imageId: true } }).then((rows) => rows.map((row) => row.imageId)),
    db.botRemittanceRequest.findMany({ where: { imageId: inIds }, select: { imageId: true } }).then((rows) => rows.map((row) => row.imageId)),
    db.bankRequest.findMany({ where: { receiptId: inIds }, select: { receiptId: true } }).then((rows) => rows.map((row) => row.receiptId)),
    db.tiktokWithdrawal.findMany({ where: { receiptId: inIds }, select: { receiptId: true } }).then((rows) => rows.map((row) => row.receiptId)),
    db.ewalletCount.findMany({ where: { screenshotId: inIds }, select: { screenshotId: true } }).then((rows) => rows.map((row) => row.screenshotId)),
    db.receiptFingerprint.findMany({ where: { receiptId: inIds }, select: { receiptId: true } }).then((rows) => rows.map((row) => row.receiptId)),
    // A payment read off a receipt names its file as «own:<id>».
    db.transferPayment
      .findMany({ where: { receiptId: { in: ids.flatMap((id) => [id, `own:${id}`]) } }, select: { receiptId: true } })
      .then((rows) => rows.map((row) => row.receiptId.replace(/^own:/, ''))),
  ]);
  return new Set(found.flat().filter((id): id is string => Boolean(id)));
}

/** Deletes those of these files nothing points to any more, and says how many went. */
export async function deleteUnusedFiles(ids: string[], db: DbClient = prisma): Promise<number> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return 0;
  const used = await filesInUse(unique, db);
  const unused = unique.filter((id) => !used.has(id));
  if (unused.length === 0) return 0;
  const { count } = await db.chatImage.deleteMany({ where: { id: { in: unused } } });
  return count;
}

/**
 * Every file kept before fingerprints were, given theirs: small batches with a
 * pause between, in the background after the server starts, so the database
 * is never held up by it. Once in a process.
 */
export async function fingerprintAllOldFiles(): Promise<number> {
  const flag = globalThis as { __ifmsFingerprinting?: boolean };
  if (flag.__ifmsFingerprinting) return 0;
  flag.__ifmsFingerprinting = true;
  let total = 0;
  try {
    for (;;) {
      const done = await fingerprintOldFiles(50);
      total += done;
      if (done < 50) break;
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  } finally {
    flag.__ifmsFingerprinting = false;
  }
  return total;
}

/** Files kept before fingerprints were: given theirs, a few at a time. */
export async function fingerprintOldFiles(batch = 200): Promise<number> {
  const rows = await prisma.chatImage.findMany({
    where: { sha256: null },
    orderBy: { createdAt: 'desc' },
    select: { id: true, data: true },
    take: batch,
  });
  for (const row of rows) {
    await prisma.chatImage.update({ where: { id: row.id }, data: { sha256: fileHash(row.data) } });
  }
  return rows.length;
}

/** A photo sent from the screen, kept. */
export async function keepImage(image: ReadyImage, ownerId: string | null): Promise<string> {
  const kept = await keepMedia(image, ownerId);
  if (!kept) throw errors.precondition('Not a usable photo', 'errors.proofImageInvalid');
  return kept.id;
}

/**
 * A file, to whoever may read its conversation: a teller's to that teller
 * alone, the private number's to anyone with the inbox. Another teller's is
 * not found, rather than forbidden.
 */
export async function readImage(id: string, actor: { id: string; permissions?: string[] }) {
  const row = await prisma.chatImage.findUnique({ where: { id } });
  // Someone else's, unless the reader watches every number's conversations.
  const watcher = actor.permissions?.includes('customers.whatsapp.monitor') ?? false;
  // The company's number is everyone's with the inbox.
  if (!row || (row.ownerId && row.ownerId !== OFFICE_OWNER && row.ownerId !== actor.id && !watcher)) {
    throw errors.notFound('ChatImage', id);
  }
  // A conversation the manager hid keeps its files too.
  if (!watcher && row.ownerId === OFFICE_OWNER) {
    const { onlyInHidden } = await import('./hidden-chats');
    if (await onlyInHidden(actor, id)) throw errors.notFound('ChatImage', id);
  }
  return row;
}
