import { z } from 'zod';
import { route } from '@/core/http/route';
import { answer, answerVoice, changeMine, reactMine, readChat } from '@/modules/whatsapp/teller-whatsapp.service';

const paramsSchema = z.object({ id: z.string().min(1) });

/** Read ahead of being opened — the mouse over it — and so not yet read. */
const querySchema = z.object({ peek: z.literal('1').optional() });

export const GET = route<unknown, z.infer<typeof querySchema>, z.infer<typeof paramsSchema>>({
  permissions: ['customers.whatsapp'],
  paramsSchema,
  querySchema,
  handler: async ({ params, query, actor }) => readChat(actor.id, params.id, { watching: Boolean(query.peek) }),
});

// Words, a photo the screen has already shrunk (base64), or both.
const bodySchema = z
  .object({
    text: z.string().trim().max(2000).default(''),
    image: z.string().min(1).max(6_000_000).optional(),
    /** A message of the conversation the answer quotes. */
    quoteId: z.string().min(1).max(40).optional(),
    /** A voice note recorded on the screen (base64), in whatever the browser recorded. */
    voice: z.string().min(1).max(4_500_000).optional(),
  })
  .refine((body) => body.text || body.image || body.voice, { message: 'Write the answer or add a photo' });

export const POST = route<z.infer<typeof bodySchema>, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['customers.whatsapp'],
  paramsSchema,
  bodySchema,
  handler: async ({ params, body, actor }) =>
    body.voice
      ? answerVoice(actor.id, params.id, Buffer.from(body.voice, 'base64'), body.quoteId)
      : answer(actor.id, params.id, body.text, body.image, body.quoteId),
});

/** A message the teller sent, edited or deleted for the customer too. */
const changeSchema = z.union([
  z.object({ messageId: z.string().min(1).max(40), text: z.string().trim().min(1).max(2000) }),
  z.object({ messageId: z.string().min(1).max(40), delete: z.literal(true) }),
  /** A reaction put on, or taken off with an empty one. */
  z.object({ messageId: z.string().min(1).max(40), react: z.string().max(16) }),
]);

export const PATCH = route<z.infer<typeof changeSchema>, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['customers.whatsapp'],
  paramsSchema,
  bodySchema: changeSchema,
  handler: async ({ params, body, actor }) =>
    'react' in body
      ? reactMine(actor.id, params.id, body.messageId, body.react)
      : changeMine(actor.id, params.id, body.messageId, 'text' in body ? { text: body.text } : { delete: true }),
});
