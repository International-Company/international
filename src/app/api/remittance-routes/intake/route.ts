import { z } from 'zod';
import { route } from '@/core/http/route';
import { intakeNumbers, intakeSettings, setIntakeSettings } from '@/modules/whatsapp/remittance-intake.service';

/** Which numbers take notices in by themselves, what the customer is told, and the numbers to choose from. */
export const GET = route({
  permissions: ['customers.whatsapp.monitor'],
  handler: async () => {
    const [setting, numbers] = await Promise.all([intakeSettings(), intakeNumbers()]);
    return { ...setting, choices: numbers };
  },
});

const bodySchema = z.object({
  numbers: z.array(z.string().min(1).max(64)).max(100),
  received: z.string().max(1000),
  askCountry: z.string().max(1000),
});

export const POST = route<z.infer<typeof bodySchema>>({
  permissions: ['customers.whatsapp.monitor'],
  bodySchema,
  handler: async ({ body, actor }) => setIntakeSettings(body, actor),
});
