import { z } from 'zod';
import { route } from '@/core/http/route';
import { linkOf, startLink, unlink } from '@/modules/whatsapp/teller-whatsapp.service';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';

/** The company's number: seen by everyone with the inbox, linked and unlinked by the manager alone. */
export const GET = route({
  permissions: ['customers.whatsapp'],
  handler: async () => linkOf(OFFICE_OWNER),
});

const bodySchema = z.object({
  action: z.enum(['start', 'unlink']),
  /** Linking by number rather than QR. */
  phone: z.string().trim().min(8).max(30).optional(),
});

export const POST = route<z.infer<typeof bodySchema>>({
  permissions: ['customers.whatsapp.monitor'],
  bodySchema,
  handler: async ({ body }) =>
    body.action === 'start' ? startLink(OFFICE_OWNER, body.phone) : unlink(OFFICE_OWNER),
});
