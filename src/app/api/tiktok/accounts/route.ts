import { z } from 'zod';
import { route } from '@/core/http/route';
import { saveTiktokAccounts, tiktokAccounts } from '@/modules/tiktok/tiktok-accounts';

/** The TikTok accounts withdrawals are made on: the tellers see the active ones, who keeps them sees all. */
export const GET = route({
  anyPermission: ['exchange.remittance.use', 'treasury.supervise', 'settings.manage'],
  handler: async ({ actor }) => {
    const all = await tiktokAccounts();
    const keeps = actor.permissions.includes('treasury.supervise') || actor.permissions.includes('settings.manage');
    return keeps ? all : all.filter((entry) => entry.active);
  },
});

const bodySchema = z.object({
  accounts: z
    .array(
      z.object({
        id: z.string().max(40).nullish(),
        label: z.string().max(60).default(''),
        number: z.string().max(60),
        note: z.string().max(120).nullish(),
        active: z.boolean().default(true),
      }),
    )
    .max(50),
});

/** The list as the tellers' supervisor or the manager left it. */
export const PUT = route<z.infer<typeof bodySchema>>({
  anyPermission: ['treasury.supervise', 'settings.manage'],
  bodySchema,
  handler: async ({ body, actor }) => saveTiktokAccounts(body.accounts, actor),
});
