import { z } from 'zod';
import { route } from '@/core/http/route';
import { decide } from '@/modules/internal-audit/blind-count.service';
import { SUPERVISE } from '@/modules/internal-audit/review.service';

const bodySchema = z.object({ action: z.enum(['ACCEPT', 'CANCEL']), note: z.string().max(1000).nullish() });

/** The supervisor accepts a count in, or calls off one not yet done. */
export const POST = route<z.infer<typeof bodySchema>, unknown, { id: string }>({
  anyPermission: SUPERVISE,
  bodySchema,
  handler: async ({ body, params, actor }) => decide(params.id, body.action, body.note ?? null, actor),
});
