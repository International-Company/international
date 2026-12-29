import 'server-only';
import { createHash } from 'node:crypto';
import { prisma } from '@/core/db/prisma';
import { createLogger } from '@/core/logger/logger';
import * as settings from '@/modules/settings/settings.service';
import type { GroupSighting } from '@/modules/whatsapp/whatsapp.service';
import { SENT_REMITTANCES } from './transaction-types';

const log = createLogger('exchange:remittance-delivery');

/** Off until the office turns it on. */
export const DELIVERY_SETTING = 'whatsapp.remittanceDeliveryNotices';

/** A delivery notice: what the agent sent back, kept on the remittance as its own kind of proof. */
export const DELIVERY_PROOF = 'DELIVERY';

/** Big enough for any phone's photo, small enough not to fill the database with a video by mistake. */
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * A remittance sent goes out to its group as a message. The agent who paid it
 * answers that message with a photo — the delivery notice — and this keeps that
 * photo on the remittance, where the deal's page and the movements log's file
 * show it. Read only: nothing is written in the group, no mark is put on it.
 *
 * A photo answering an earlier notice is the same remittance's, as an agent
 * often sends a second one under the first. The bot's own photos are left out —
 * they come back as the office's own — and so is the same photo seen twice, as
 * a high-quality photo arrives twice with different ids.
 */
export async function onDeliveryReply(sighting: GroupSighting, sentByBot: (waId: string) => boolean): Promise<void> {
  // Cheapest checks first: most of what is seen is no photo, or answers nothing.
  if (!sighting.quoted || sighting.mediaKind !== 'image' || !sighting.download) return;
  if (sighting.fromMe && sentByBot(sighting.waId)) return;
  if (!(await settings.getBoolean(DELIVERY_SETTING).catch(() => false))) return;

  const deal = await remittanceAnswered(sighting.chat, sighting.quoted);
  if (!deal) return;

  const sourceKey = `${sighting.chat}|${sighting.waId}`;
  const seen = await prisma.transactionProof.findFirst({ where: { transactionId: deal, sourceKey }, select: { id: true } });
  if (seen) return;

  const file = await sighting.download().catch(() => null);
  if (!file || !file.mimeType.startsWith('image/') || file.bytes.length === 0 || file.bytes.length > MAX_BYTES) return;

  const hash = digest(file.bytes);
  const kept = await prisma.transactionProof.findMany({
    where: { transactionId: deal, kind: DELIVERY_PROOF },
    select: { data: true },
  });
  if (kept.some((proof) => digest(Buffer.from(proof.data)) === hash)) return;

  await prisma.transactionProof.create({
    data: {
      transactionId: deal,
      kind: DELIVERY_PROOF,
      mimeType: file.mimeType,
      size: file.bytes.length,
      data: new Uint8Array(file.bytes),
      sourceKey,
    },
  });
  log.info('A delivery notice was kept from the remittance group');
}

/** The remittance sent whose group message this answers — directly, or through a notice kept under it. */
async function remittanceAnswered(chat: string, quoted: string): Promise<string | null> {
  const deal = await prisma.transaction.findFirst({
    where: { announcedChat: chat, announcedMessageId: quoted, type: { in: [...SENT_REMITTANCES] } },
    select: { id: true },
  });
  if (deal) return deal.id;
  const earlier = await prisma.transactionProof.findFirst({
    where: { sourceKey: `${chat}|${quoted}`, kind: DELIVERY_PROOF },
    select: { transactionId: true },
  });
  return earlier?.transactionId ?? null;
}

function digest(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

let registered = false;

export function registerRemittanceDelivery(): void {
  if (registered) return;
  registered = true;
  // Loaded here, not at the top: the rule above is read and tried without the WhatsApp library.
  void import('@/modules/whatsapp/whatsapp.service')
    .then(({ onGroupSighting, sentByBot }) =>
      onGroupSighting((sighting) =>
        onDeliveryReply(sighting, sentByBot).catch((error) => log.warn('Could not keep a delivery notice from a group', { error })),
      ),
    )
    .catch((error) => log.warn('Could not listen for delivery notices', { error }));
}
