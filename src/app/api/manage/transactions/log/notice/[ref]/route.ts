import { z } from 'zod';
import { route } from '@/core/http/route';
import { errors } from '@/core/errors/app-error';
import { noticeImage } from '@/modules/exchange/deal-log.service';

const paramsSchema = z.object({ ref: z.string().min(3).max(120).regex(/^[ptxcu]_[A-Za-z0-9_-]+$/) });

/** One notice in the movements log's file, to whoever sees every teller's work. */
export const GET = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['exchange.transaction.viewAll'],
  paramsSchema,
  handler: async ({ params }) => {
    const image = await noticeImage(params.ref);
    if (!image) throw errors.notFound('Notice', params.ref);
    return new Response(new Uint8Array(image.data), {
      headers: {
        'content-type': image.mimeType,
        'cache-control': 'private, max-age=3600',
        'x-content-type-options': 'nosniff',
      },
    });
  },
});
