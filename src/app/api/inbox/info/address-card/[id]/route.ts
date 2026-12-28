import { z } from 'zod';
import { route } from '@/core/http/route';
import { addressCard } from '@/modules/whatsapp/customer-info.service';

const paramsSchema = z.object({ id: z.string().min(1).max(40) });

/** The card that goes with one of the office's USDT addresses: its QR, network and warning. */
export const GET = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['customers.whatsapp'],
  paramsSchema,
  handler: async ({ params }) => {
    const card = await addressCard(params.id);
    return new Response(new Uint8Array(card.data), {
      headers: { 'content-type': card.mimeType, 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff' },
    });
  },
});
