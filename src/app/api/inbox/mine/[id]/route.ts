import { z } from 'zod';
import { route } from '@/core/http/route';
import { answer, answerVoice, changeMine, reactMine, readChat } from '@/modules/whatsapp/teller-whatsapp.service';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';
import { logInbox } from '@/modules/whatsapp/inbox-log';
import { assertChatSeen } from '@/modules/whatsapp/hidden-chats';

const paramsSchema = z.object({ id: z.string().min(1) });

/** Read ahead of being opened — the mouse over it — and so not yet read. */
const querySchema = z.object({ peek: z.literal('1').optional() });

export const GET = route<unknown, z.infer<typeof querySchema>, z.infer<typeof paramsSchema>>({
  permissions: ['customers.whatsapp'],
  paramsSchema,
  querySchema,
  handler: async ({ params, query, actor }) => {
    await assertChatSeen(actor, params.id);
    return readChat(OFFICE_OWNER, params.id, { watching: Boolean(query.peek) });
  },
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
  // Who of the staff wrote it is kept with it, for the staff alone.
  handler: async ({ params, body, actor, session }) => {
    await assertChatSeen(actor, params.id);
    const by = { id: actor.id, name: session.user.fullNameAr || actor.name };
    return body.voice
      ? answerVoice(OFFICE_OWNER, params.id, Buffer.from(body.voice, 'base64'), body.quoteId, by)
      : answer(OFFICE_OWNER, params.id, body.text, body.image, body.quoteId, by);
  },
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
  handler: async ({ params, body, actor }) => {
    await assertChatSeen(actor, params.id);
    if ('react' in body) return reactMine(OFFICE_OWNER, params.id, body.messageId, body.react);
    const changed = await changeMine(OFFICE_OWNER, params.id, body.messageId, 'text' in body ? { text: body.text } : { delete: true });
    await logInbox(actor, params.id, 'text' in body ? 'EDITED' : 'DELETED');
    return changed;
  },
});
