import { z } from 'zod';
import { route } from '@/core/http/route';
import { SUPERVISE, today } from '@/modules/internal-audit/review.service';
import { VERDICTS } from '@/modules/internal-audit/smart-audit-rules';
import { auditTeller, decideFinding, signDay, signedDays, smartAudit, tellerRows, undoFinding } from '@/modules/internal-audit/smart-audit.service';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const querySchema = z.object({ day: day.optional(), days: z.enum(['1']).optional(), tellerId: z.string().min(1).max(100).optional() });

/** A day read by the smart audit — or, with `days=1`, the days already signed. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  anyPermission: SUPERVISE,
  querySchema,
  handler: async ({ query, actor }) =>
    query.days
      ? signedDays(actor)
      : query.tellerId
        ? tellerRows(query.day ?? today(), query.tellerId, actor)
        : smartAudit(query.day ?? today(), actor),
});

const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('decide'), day, key: z.string().min(1).max(400), verdict: z.enum(VERDICTS), note: z.string().max(2000).nullish() }),
  z.object({ action: z.literal('undo'), day, key: z.string().min(1).max(400) }),
  z.object({ action: z.literal('sign'), day }),
  z.object({ action: z.literal('auditTeller'), day, tellerId: z.string().min(1).max(100) }),
]);

/** The supervisor's word on a finding, taken back, or the day signed and handed to management. */
export const POST = route<z.infer<typeof bodySchema>>({
  anyPermission: SUPERVISE,
  bodySchema,
  handler: async ({ body, actor }) =>
    body.action === 'decide'
      ? decideFinding(body, actor)
      : body.action === 'undo'
        ? undoFinding(body, actor)
        : body.action === 'auditTeller'
          ? auditTeller(body.day, body.tellerId, actor)
          : signDay(body.day, actor),
});
