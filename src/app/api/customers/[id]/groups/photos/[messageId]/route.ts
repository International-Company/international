import { z } from 'zod';
import { route } from '@/core/http/route';
import { receiptPhoto } from '@/modules/customers/customer-groups.service';

const paramsSchema = z.object({ id: z.string().min(1).max(40), messageId: z.string().min(1).max(40) });

/** A photo posted in one of the customer's groups, shown small on the receiving screen. */
export const GET = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  anyPermission: ['usdt.counter.use', 'usdt.withdrawal.use'],
  paramsSchema,
  handler: async ({ params }) => {
    const image = await receiptPhoto(params.id, params.messageId);
    return new Response(new Uint8Array(image.data), {
      headers: {
        'content-type': image.mimeType,
        'cache-control': 'private, max-age=86400',
        'x-content-type-options': 'nosniff',
      },
    });
  },
});
