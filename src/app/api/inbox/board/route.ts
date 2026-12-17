import { z } from 'zod';
import { route } from '@/core/http/route';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';
import { assertNoticeSeen } from '@/modules/whatsapp/hidden-chats';
import { toJsonSafe } from '@/core/http/json';
import { remittanceBoard, remittanceBoardStamp } from '@/modules/whatsapp/remittance-board.service';
import { tellCustomerByHand } from '@/modules/whatsapp/remittance-notice.service';
import { decideFromBoard, dismissFromBoard, sendFromBoard, sendableGroups } from '@/modules/whatsapp/board-actions.service';

/** The days asked for, as the browser's own midnight to midnight; none, today. */
const querySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  /** The manager's choice of one teller. */
  owner: z.string().max(40).optional(),
  /** What the screen last read: unchanged, it is told so, and nothing more is read. */
  stamp: z.string().max(200).optional(),
});

/** The remittances taken from WhatsApp, each followed from notice to money paid. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  permissions: ['customers.whatsapp'],
  inbox: 'notices',
  notForInquiry: true,
  querySchema,
  handler: async ({ actor, query }) => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const viewer = { id: OFFICE_OWNER, all: actor.permissions.includes('customers.whatsapp.monitor'), reader: actor };
    const range = { from: query.from ? new Date(query.from) : today, to: query.to ? new Date(query.to) : new Date() };
    const options = { owner: query.owner ?? null };
    // Taken first: a change while the board is read shows as a new stamp next time.
    const stamp = await remittanceBoardStamp(viewer, range, options);
    if (query.stamp && query.stamp === stamp) return { same: true, stamp };
    return toJsonSafe({ ...(await remittanceBoard(viewer, range, options)), stamp });
  },
});

const id = z.string().min(1).max(40);
const actionSchema = z.discriminatedUnion('action', [
  /** A remittance already sent: the customer told now, with the bank's receipt, on their own WhatsApp. */
  z.object({ action: z.literal('tell'), id }),
  /** To its agent: the group chosen, or its country's route. */
  z.object({ action: z.literal('send'), id, group: z.string().max(120).nullish() }),
  z.object({ action: z.literal('decide'), id, decision: z.enum(['CONFIRMED', 'REJECTED']) }),
  /** Not a remittance, or left: put aside — or brought back. */
  z.object({ action: z.literal('dismiss'), id, back: z.boolean().default(false) }),
  z.object({ action: z.literal('groups') }),
]);

export const POST = route<z.infer<typeof actionSchema>>({
  permissions: ['customers.whatsapp'],
  inbox: 'notices',
  notForInquiry: true,
  bodySchema: actionSchema,
  handler: async ({ actor, body, session }) => {
    const viewer = { id: OFFICE_OWNER, all: actor.permissions.includes('customers.whatsapp.monitor'), reader: actor };
    if ('id' in body) await assertNoticeSeen(actor, body.id);
    switch (body.action) {
      case 'tell':
        return tellCustomerByHand(body.id, viewer);
      case 'send':
        return sendFromBoard(body.id, body.group ?? null, viewer);
      case 'decide':
        return decideFromBoard(body.id, body.decision, viewer, session.user.fullNameAr || actor.name);
      case 'dismiss':
        return dismissFromBoard(body.id, body.back, viewer);
      case 'groups':
        return sendableGroups();
    }
  },
});
