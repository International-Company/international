import { z } from 'zod';
import { errors } from '@/core/errors/app-error';
import { route } from '@/core/http/route';
import {
  linkWallet,
  previewStatement,
  replaceStatement,
  sendStatement,
  sentStatements,
  walletLinks,
} from '@/modules/treasury/ewallet-statement.service';

const paramsSchema = z.object({ id: z.string().min(1) });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** The wallet's group, and the statements it was sent. */
export const GET = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['treasury.handover.manage'],
  paramsSchema,
  handler: async ({ params, actor }) => ({
    link: (await walletLinks())[params.id] ?? null,
    sent: await sentStatements(params.id, actor),
  }),
});

const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('link'), chat: z.string().max(120).nullable(), name: z.string().max(120).nullish(), dailyAt: z.string().max(5).nullish() }),
  z.object({ action: z.literal('preview'), from: day, to: day }),
  z.object({ action: z.literal('send'), from: day, to: day }),
  z.object({ action: z.literal('replace'), statementId: z.string().min(1) }),
]);

/** Link the wallet to its group; read its statement for some days; or send it. */
export const POST = route<z.infer<typeof bodySchema>, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['treasury.handover.manage'],
  paramsSchema,
  bodySchema,
  handler: async ({ params, body, actor }) => {
    if (body.action === 'link') return linkWallet(params.id, { chat: body.chat, name: body.name ?? null, dailyAt: body.dailyAt ?? null }, actor);
    if (body.action === 'preview') return previewStatement(params.id, body.from, body.to, actor);
    // WhatsApp refusing the group — the number not in it, or not let to write — said as that.
    const refused = (error: unknown) => {
      if (error instanceof Error && error.message === 'forbidden') {
        throw errors.precondition('The number may not write in that group', 'errors.whatsappGroupForbidden');
      }
      throw error;
    };
    if (body.action === 'replace') return replaceStatement(body.statementId, actor).catch(refused);
    return sendStatement(params.id, body.from, body.to, actor).catch(refused);
  },
});
