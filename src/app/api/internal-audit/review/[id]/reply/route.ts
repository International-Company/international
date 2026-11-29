import { z } from 'zod';
import { route } from '@/core/http/route';
import { reply } from '@/modules/internal-audit/review.service';

const bodySchema = z.object({ text: z.string().min(1).max(2000) });

/** The teller answers a note on one of their deals. */
export const POST = route<z.infer<typeof bodySchema>, unknown, { id: string }>({
  bodySchema,
  handler: async ({ body, params, actor }) => reply(params.id, body.text, actor),
});
