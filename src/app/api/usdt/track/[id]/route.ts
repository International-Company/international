import { z } from 'zod';
import { route } from '@/core/http/route';
import { errors } from '@/core/errors/app-error';
import { prisma } from '@/core/db/prisma';
import { originOf, trackingLink } from '@/modules/usdt/tracking.service';

const paramsSchema = z.object({ id: z.string().min(1).max(40) });

/**
 * A USDT deal's tracking link, made the first time it is asked for: by whoever
 * may see the deal — the teller who recorded it, or anyone who sees every deal.
 */
export const POST = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  anyPermission: ['usdt.counter.use', 'usdt.withdrawal.use', 'exchange.transaction.viewAll'],
  paramsSchema,
  handler: async ({ request, params, actor }) => {
    const deal = await prisma.transaction.findUnique({ where: { id: params.id }, select: { createdById: true } });
    if (!deal) throw errors.notFound('Transaction', params.id);
    if (deal.createdById !== actor.id && !actor.permissions.includes('exchange.transaction.viewAll')) {
      throw errors.forbidden('exchange.transaction.viewAll');
    }
    return { url: await trackingLink(params.id, originOf(request)) };
  },
});
