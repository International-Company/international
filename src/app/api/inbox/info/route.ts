import { z } from 'zod';
import { route } from '@/core/http/route';
import { customerInfo, saveOfficeAccounts } from '@/modules/whatsapp/customer-info.service';

/** What the inbox's «معلومات» button can put in a reply: countries, USDT prices, the office's accounts. */
export const GET = route({
  permissions: ['customers.whatsapp'],
  handler: async ({ actor }) => customerInfo(actor),
});

const bodySchema = z.object({
  accounts: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        title: z.string().trim().min(1).max(80),
        details: z.string().trim().min(1).max(600),
      }),
    )
    .max(30),
});

/** The office's accounts, as the manager keeps them. */
export const PUT = route<z.infer<typeof bodySchema>>({
  permissions: ['customers.whatsapp'],
  bodySchema,
  handler: async ({ body, actor }) => saveOfficeAccounts(body.accounts, actor),
});
