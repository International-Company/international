import { z } from 'zod';
import { route } from '@/core/http/route';
import { ROUTE_DIRECTIONS } from '@/modules/whatsapp/remittance-routes.service';
import { applyImport, readRouteFile } from '@/modules/whatsapp/route-import.service';

const bodySchema = z.discriminatedUnion('action', [
  /** The file read into rows, for review: nothing linked yet. */
  z.object({
    action: z.literal('read'),
    name: z.string().max(200),
    mimeType: z.string().max(120),
    /** The file as base64, at most about ten megabytes. */
    data: z.string().min(10).max(14_000_000),
  }),
  /** The rows the person kept, linked. */
  z.object({
    action: z.literal('apply'),
    rows: z
      .array(
        z.object({
          country: z.string().trim().min(1).max(80),
          network: z.string().trim().max(40).nullable(),
          direction: z.enum(ROUTE_DIRECTIONS),
          groupChat: z.string().min(5).max(120),
          groupName: z.string().max(120).nullable(),
        }),
      )
      .min(1)
      .max(300),
  }),
]);

/** Countries linked to groups from a file: read for review, then linked. */
export const POST = route<z.infer<typeof bodySchema>>({
  permissions: ['customers.whatsapp.monitor'],
  bodySchema,
  handler: async ({ body, actor }) =>
    body.action === 'read'
      ? { rows: await readRouteFile({ bytes: Buffer.from(body.data, 'base64'), mimeType: body.mimeType, name: body.name }, actor.id) }
      : applyImport(body.rows, actor.name),
});
