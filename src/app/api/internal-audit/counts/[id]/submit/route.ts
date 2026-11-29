import { z } from 'zod';
import { route } from '@/core/http/route';
import { submit } from '@/modules/internal-audit/blind-count.service';

const bodySchema = z.object({
  lines: z.array(z.object({ currency: z.string().min(2).max(10), amount: z.string().regex(/^\d+$/) })).max(30),
  note: z.string().max(1000).nullish(),
});

/** The teller's count, in: only now is the difference worked out and shown. */
export const POST = route<z.infer<typeof bodySchema>, unknown, { id: string }>({
  bodySchema,
  handler: async ({ body, params, actor }) => submit(params.id, body.lines, body.note ?? null, actor),
});
