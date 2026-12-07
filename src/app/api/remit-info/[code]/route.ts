import { z } from 'zod';
import { route } from '@/core/http/route';
import { getInfoCountry, removeInfoCountry, updateInfoCountry } from '@/modules/remit-info/remit-info.service';

const VIEW = ['exchange.remittance.use', 'exchange.rate.view', 'exchange.rate.manage', 'inquiry.desk'];
const MANAGE = 'exchange.rate.manage';

const paramsSchema = z.object({ code: z.string().trim().length(2) });

export const GET = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  anyPermission: VIEW,
  paramsSchema,
  handler: async ({ params, actor }) => getInfoCountry(params.code, actor.permissions.includes(MANAGE)),
});

const bodySchema = z.object({
  nameAr: z.string().max(60).optional(),
  currency: z.string().max(3).optional(),
  currencyAr: z.string().max(40).optional(),
  rates: z.record(z.unknown()).optional(),
  methods: z.array(z.unknown()).max(20).optional(),
  notes: z.string().max(4000).optional(),
  pinned: z.boolean().optional(),
  active: z.boolean().optional(),
});

/** What the manager changed on a country. */
export const PATCH = route<z.infer<typeof bodySchema>, unknown, z.infer<typeof paramsSchema>>({
  permissions: [MANAGE],
  paramsSchema,
  bodySchema,
  handler: async ({ params, body, actor }) => updateInfoCountry(params.code, body, actor.name),
});

export const DELETE = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  permissions: [MANAGE],
  paramsSchema,
  handler: async ({ params }) => removeInfoCountry(params.code),
});
