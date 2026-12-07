import { z } from 'zod';
import { route } from '@/core/http/route';
import { addInfoCountry, listInfoCountries } from '@/modules/remit-info/remit-info.service';

const VIEW = ['exchange.remittance.use', 'exchange.rate.view', 'exchange.rate.manage', 'inquiry.desk'];
const MANAGE = 'exchange.rate.manage';

/** The countries on the remittance desk's sheet; the manager also sees the hidden ones. */
export const GET = route({
  anyPermission: VIEW,
  handler: async ({ actor }) => listInfoCountries(actor.permissions.includes(MANAGE)),
});

const addSchema = z.object({ code: z.string().trim().length(2) });

/** A country added to the sheet. */
export const POST = route<z.infer<typeof addSchema>>({
  permissions: [MANAGE],
  bodySchema: addSchema,
  handler: async ({ body, actor }) => addInfoCountry(body.code, actor.name),
});
