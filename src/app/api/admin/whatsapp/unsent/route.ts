import { z } from 'zod';
import { route } from '@/core/http/route';
import { errors } from '@/core/errors/app-error';
import { isLinked } from '@/modules/whatsapp/whatsapp.service';
import { resendDeal, unsentDeals } from '@/modules/whatsapp/announce';

/** Deals of the last three days whose message never reached their group. */
export const GET = route({
  permissions: ['settings.view'],
  handler: async () => unsentDeals(),
});

const bodySchema = z.union([z.object({ id: z.string().min(1).max(100) }), z.object({ all: z.literal(true) })]);

/** One of them sent now, or all of them, one after another. */
export const POST = route<z.infer<typeof bodySchema>>({
  permissions: ['settings.manage'],
  bodySchema,
  handler: async ({ body }) => {
    if (!isLinked()) throw errors.precondition('WhatsApp is not linked', 'errors.whatsappNotLinked');
    const ids = 'id' in body ? [body.id] : (await unsentDeals()).map((deal) => deal.id);
    const outcome = { sent: 0, failed: 0, skipped: 0 };
    for (const [index, id] of ids.entries()) {
      // A breath between messages, so a group is not flooded at once.
      if (index > 0) await new Promise((resolve) => setTimeout(resolve, 1_500));
      const result = await resendDeal(id);
      if (result === 'SENT') outcome.sent += 1;
      else if (result === 'FAILED') outcome.failed += 1;
      else outcome.skipped += 1;
    }
    return outcome;
  },
});
