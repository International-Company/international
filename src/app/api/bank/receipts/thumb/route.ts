import { z } from 'zod';
import { route } from '@/core/http/route';
import { errors } from '@/core/errors/app-error';
import { prisma } from '@/core/db/prisma';
import { media } from '@/modules/bank/group-feed.service';

const querySchema = z.object({ src: z.string().min(5).max(140), v: z.string().max(4).optional() });

/** The last few hundred small pictures, kept in memory: a receipt never changes. */
const kept = new Map<string, { bytes: Buffer; type: string }>();
const KEEP = 400;

/**
 * A receipt's small picture for the list of bank receipts: a few kilobytes
 * instead of the whole photo, so a page of them opens at once.
 */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  anyPermission: ['bank.execute', 'exchange.transfer.confirm'],
  querySchema,
  handler: async ({ query, actor }) => {
    let small = kept.get(query.src);
    if (!small) {
      const [kind, first, second] = query.src.split(':');
      let file: { data: Uint8Array; mimeType: string } | null = null;
      if (kind === 'proof' && first && second) {
        file = await prisma.transactionProof.findFirst({
          where: { id: second, transactionId: first, kind: 'TRANSFER' },
          select: { data: true, mimeType: true },
        });
      } else if (kind === 'media' && first) {
        // The desk's own files only, as the full picture is.
        file = await media(first, actor);
      }
      if (!file || !file.mimeType.startsWith('image/')) throw errors.notFound('Receipt', query.src);
      const whole = Buffer.from(file.data);
      try {
        const { default: sharp } = await import('sharp');
        small = {
          bytes: await sharp(whole)
            .rotate()
            // Cut to what matters in it — the sum and the words — rather than the phone's edge at the top.
            .resize({ width: 360, height: 360, fit: 'cover', position: sharp.strategy.attention, withoutEnlargement: true })
            .webp({ quality: 68 })
            .toBuffer(),
          type: 'image/webp',
        };
      } catch {
        // No image tool on this server: the whole photo, as before — slower, never broken.
        small = { bytes: whole, type: file.mimeType };
      }
      kept.set(query.src, small);
      if (kept.size > KEEP) kept.delete(kept.keys().next().value!);
    }
    return new Response(new Uint8Array(small.bytes), {
      headers: {
        'content-type': small.type,
        'cache-control': 'private, max-age=604800, immutable',
        'x-content-type-options': 'nosniff',
      },
    });
  },
});
