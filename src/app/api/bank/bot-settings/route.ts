import { z } from 'zod';
import { route } from '@/core/http/route';
import { RECEIPT_CHOICES } from '@/modules/bank/sent-reply';
import { sentReply, setSentReply } from '@/modules/bank/sent-reply.service';

const DESK = ['bank.execute', 'exchange.transfer.confirm'];

/** How the bot answers in the groups once a transfer is sent. */
export const GET = route({
  anyPermission: DESK,
  handler: async () => sentReply(),
});

const words = z.string().max(1000);
const bodySchema = z.object({
  reply: z.boolean(),
  receipts: z.enum(RECEIPT_CHOICES),
  words,
  marks: z.boolean(),
  partNotice: z.boolean(),
  inquiry: words,
  forward: z.object({ reply: z.boolean(), withReceipt: z.boolean(), words, marks: z.boolean() }),
  /** Groups of their own way, by id. */
  forwardGroups: z
    .record(z.string().max(120), z.object({ reply: z.boolean(), withReceipt: z.boolean(), words, marks: z.boolean() }))
    .default({}),
  /** The marks, the words under a request taken off, and groups of their own: each checked as it is read. */
  markSet: z.record(z.string(), z.unknown()).optional(),
  dismissReply: z.object({ on: z.boolean(), words }).optional(),
  groupWays: z.record(z.string().max(120), z.record(z.string(), z.unknown())).optional(),
});

/** Set from the bank page. */
export const POST = route<z.infer<typeof bodySchema>>({
  anyPermission: DESK,
  bodySchema,
  handler: async ({ body, actor, session }) => setSentReply(body, { ...actor, name: session.user.fullNameAr || actor.name }),
});
