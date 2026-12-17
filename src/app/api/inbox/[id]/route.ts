import { z } from 'zod';
import { route } from '@/core/http/route';
import { inboxMay } from '@/core/security/inbox-access';
import { errors } from '@/core/errors/app-error';
import { markSeen, readConversation } from '@/modules/whatsapp/bot-store';
import { answerCustomer, changeAnswer, MAX_ANSWER_LENGTH, reactAnswer } from '@/modules/whatsapp/inbox.service';

const paramsSchema = z.object({ id: z.string().min(1) });
/** Read ahead of being opened — the mouse over it — and so not yet read. */
const querySchema = z.object({ peek: z.literal('1').optional() });

export const GET = route<unknown, z.infer<typeof querySchema>, z.infer<typeof paramsSchema>>({
  // The same customers as the company's number, hidden ones among them: the manager's alone.
  permissions: ['customers.whatsapp.monitor'],
  paramsSchema,
  querySchema,
  // Opening it is reading it: what came in is no longer unread.
  handler: async ({ params, query }) => {
    const thread = await readConversation(params.id);
    if (!query.peek) await markSeen(params.id);
    return thread;
  },
});

// Words, a photo the screen has already shrunk (base64), or both.
const bodySchema = z
  .object({
    text: z.string().trim().max(MAX_ANSWER_LENGTH).default(''),
    image: z.string().min(1).max(6_000_000).optional(),
    /** A message of the conversation the answer quotes. */
    quoteId: z.string().min(1).max(40).optional(),
  })
  .refine((body) => body.text || body.image, { message: 'Write the answer or add a photo' });

export const POST = route<z.infer<typeof bodySchema>, unknown, z.infer<typeof paramsSchema>>({
  // The same customers as the company's number, hidden ones among them: the manager's alone.
  permissions: ['customers.whatsapp.monitor'],
  inbox: 'reply',
  paramsSchema,
  bodySchema,
  handler: async ({ params, body, actor }) => {
    if (body.image && !inboxMay(actor.permissions, 'media')) throw errors.forbidden('inbox.media');
    return answerCustomer(params.id, body.text, actor, body.image, body.quoteId);
  },
});

/** A message the office sent, edited or deleted for the customer too. */
const changeSchema = z.union([
  z.object({ messageId: z.string().min(1).max(40), text: z.string().trim().min(1).max(MAX_ANSWER_LENGTH) }),
  z.object({ messageId: z.string().min(1).max(40), delete: z.literal(true) }),
  /** A reaction put on, or taken off with an empty one. */
  z.object({ messageId: z.string().min(1).max(40), react: z.string().max(16) }),
]);

export const PATCH = route<z.infer<typeof changeSchema>, unknown, z.infer<typeof paramsSchema>>({
  // The same customers as the company's number, hidden ones among them: the manager's alone.
  permissions: ['customers.whatsapp.monitor'],
  inbox: 'reply',
  paramsSchema,
  bodySchema: changeSchema,
  handler: async ({ params, body, actor }) => {
    if ('react' in body) return reactAnswer(params.id, body.messageId, body.react);
    if (!inboxMay(actor.permissions, 'edit')) throw errors.forbidden('inbox.edit');
    return changeAnswer(params.id, body.messageId, 'text' in body ? { text: body.text } : { delete: true }, actor);
  },
});
