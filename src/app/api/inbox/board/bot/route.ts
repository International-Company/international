import { z } from 'zod';
import { route } from '@/core/http/route';
import { botRemittanceSettings, setBotRemittanceSettings } from '@/modules/whatsapp/bot-remittance.service';
import { intakeNumbers } from '@/modules/whatsapp/remittance-intake.service';

/**
 * The private number's bot taking remittances in: how it is set, and what it
 * can be set to — the groups the office's numbers are in, and the tellers'
 * numbers that can send to the agents.
 */
export const GET = route({
  permissions: ['customers.whatsapp.monitor'],
  handler: async () => {
    const { groups } = await import('@/modules/whatsapp/whatsapp.service');
    const [setting, senders, all] = await Promise.all([
      botRemittanceSettings(),
      intakeNumbers(),
      groups().catch(() => [] as { id: string; name: string; size: number; account: string }[]),
    ]);
    return { ...setting, senders, groups: all.map((group) => ({ id: group.id, name: group.name, account: group.account })) };
  },
});

const words = z.string().max(1000);
const bodySchema = z.object({
  enabled: z.boolean(),
  group: z.string().max(120).nullish(),
  groupName: z.string().max(120).nullish(),
  senderId: z.string().max(64).nullish(),
  autoSend: z.boolean(),
  received: words,
  done: words,
});

export const POST = route<z.infer<typeof bodySchema>>({
  permissions: ['customers.whatsapp.monitor'],
  bodySchema,
  handler: async ({ body, actor }) => setBotRemittanceSettings(body, actor),
});
