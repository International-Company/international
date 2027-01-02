import { z } from 'zod';
import { route } from '@/core/http/route';
import { broadcastImage } from '@/modules/whatsapp/group-broadcast.service';
import { BROADCAST_ACCESS } from '../../access';

const paramsSchema = z.object({ id: z.string().min(1).max(40) });

/** The photo sent with a message. */
export const GET = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  anyPermission: BROADCAST_ACCESS,
  paramsSchema,
  handler: async ({ params }) => {
    const image = await broadcastImage(params.id);
    return new Response(new Uint8Array(image.bytes), {
      headers: {
        'content-type': image.mimeType,
        'cache-control': 'private, max-age=3600',
        'x-content-type-options': 'nosniff',
      },
    });
  },
});
