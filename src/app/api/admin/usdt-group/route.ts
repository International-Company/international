import { z } from 'zod';
import { route } from '@/core/http/route';
import { buildReport, periodFor, saveGroupReport, sendReportNow } from '@/modules/usdt/group-report.service';

const optionsSchema = z.object({
  enabled: z.boolean(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  excluded: z.array(z.string().max(60)).max(200),
  showCount: z.boolean(),
  showNetwork: z.boolean(),
  showEmpty: z.boolean(),
  allowEdit: z.boolean().default(true),
});
const which = z.enum(['LAST', 'NOW']);
const postSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('preview'), which, options: optionsSchema }),
  z.object({ action: z.literal('send'), which, text: z.string().max(6000).optional() }),
]);

export const PUT = route<z.infer<typeof optionsSchema>>({
  permissions: ['settings.manage'],
  bodySchema: optionsSchema,
  handler: ({ body, actor }) => saveGroupReport(body, actor),
});

/** The message as it would be, with the choices on the page; or sent now, with those saved. */
export const POST = route<z.infer<typeof postSchema>>({
  permissions: ['settings.manage'],
  bodySchema: postSchema,
  handler: async ({ body }) =>
    body.action === 'preview'
      ? { text: (await buildReport(periodFor(body.which, body.options.time), body.options)).text }
      : { sentAt: await sendReportNow(body.which, body.text) },
});
