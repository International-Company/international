import { z } from 'zod';
import { route } from '@/core/http/route';
import { noticeImage } from '@/modules/usdt/arrival-notice.service';

const paramsSchema = z.object({ id: z.string().min(1), transferId: z.string().min(1) });

/** The notice of a transfer a deal was paid with, as a picture, to whoever may read the deal. */
export const GET = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  anyPermission: ['exchange.transaction.view', 'bank.execute', 'exchange.transfer.confirm'],
  paramsSchema,
  handler: async ({ params, actor }) =>
    new Response(new Uint8Array(await noticeImage(params.id, params.transferId, actor)), {
      headers: {
        'content-type': 'image/png',
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    }),
});
