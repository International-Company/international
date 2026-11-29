import { z } from 'zod';
import { route } from '@/core/http/route';
import { REVIEW_REASONS } from '@/modules/internal-audit/review-rules';
import { dayReview, decide, SUPERVISE, today } from '@/modules/internal-audit/review.service';

const querySchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  tellerId: z.string().min(1).optional(),
});

/** A day's deals raised for review, and the tellers who worked it. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  anyPermission: SUPERVISE,
  querySchema,
  handler: async ({ query, actor }) => dayReview(query.day ?? today(), actor, query.tellerId ?? null),
});

const bodySchema = z.object({
  transactionId: z.string().min(1),
  verdict: z.enum(['OK', 'FLAGGED']),
  note: z.string().max(2000).nullish(),
  reasons: z.array(z.enum(REVIEW_REASONS)).default([]),
});

/** The supervisor's word on one deal: sound, or a note for the teller. */
export const POST = route<z.infer<typeof bodySchema>>({
  anyPermission: SUPERVISE,
  bodySchema,
  handler: async ({ body, actor }) => decide(body, actor),
});
