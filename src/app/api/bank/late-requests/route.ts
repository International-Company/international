import { z } from 'zod';
import { route } from '@/core/http/route';
import { decideLate, lateRequests } from '@/modules/bank/bank-request.service';

const DESK = ['bank.execute', 'exchange.transfer.confirm'];

/** Transfers asked in the groups while WhatsApp was down, waiting for the desk. */
export const GET = route({
  anyPermission: DESK,
  handler: async ({ actor }) => lateRequests(actor),
});

const bodySchema = z.object({ id: z.string().min(1).max(40), action: z.enum(['ADD', 'DISMISS']) });

/** One added to the list, or put aside. */
export const POST = route<z.infer<typeof bodySchema>>({
  anyPermission: DESK,
  bodySchema,
  handler: async ({ body, actor }) => decideLate(body.id, body.action, actor),
});
