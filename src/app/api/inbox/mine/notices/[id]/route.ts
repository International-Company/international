import { z } from 'zod';
import { route } from '@/core/http/route';
import { parseMoney } from '@/core/money/money';
import { errors } from '@/core/errors/app-error';
import { toJsonSafe } from '@/core/http/json';
import { INQUIRY_REMITTANCES } from '@/core/security/inquiry';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';
import { assertNoticeSeen } from '@/modules/whatsapp/hidden-chats';
import { logNotice } from '@/modules/whatsapp/inbox-log';
import {
  decideNotice,
  noticeDetail,
  passToCustomer,
  remitOutNotice,
  quoteRemit,
  remitNotice,
  remitOptions,
  reopenNotice,
  sendForCheck,
  updateNotice,
} from '@/modules/whatsapp/remittance-notice.service';

const paramsSchema = z.object({ id: z.string().min(1) });

/** One notice, with what its agent has said so far. */
export const GET = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['customers.whatsapp'],
  inbox: 'notices',
  notForInquiry: INQUIRY_REMITTANCES,
  paramsSchema,
  handler: async ({ params, actor }) => {
    await assertNoticeSeen(actor, params.id);
    return noticeDetail(OFFICE_OWNER, params.id);
  },
});

const patchSchema = z.object({
  network: z.string().trim().min(1).max(40).optional(),
  amount: z.string().max(30).nullish(),
  currency: z.string().max(8).nullish(),
  note: z.string().max(500).nullish(),
  beneficiaryName: z.string().max(120).nullish(),
  beneficiaryPhone: z.string().max(40).nullish(),
  beneficiaryAccount: z.string().max(80).nullish(),
  destination: z.string().max(120).nullish(),
  country: z.string().max(80).nullish(),
  deliverAmount: z.string().max(30).nullish(),
  deliverCurrency: z.string().max(8).nullish(),
  intakeMethod: z.enum(['CASH', 'BANK', 'SPLIT']).nullish(),
  intakeChannel: z.string().max(80).nullish(),
  photoMessageId: z.string().max(40).nullish(),
});

/** What the teller read off the notice. */
export const PATCH = route<z.infer<typeof patchSchema>, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['customers.whatsapp'],
  inbox: 'notices',
  notForInquiry: INQUIRY_REMITTANCES,
  paramsSchema,
  bodySchema: patchSchema,
  handler: async ({ params, body, actor }) => {
    await assertNoticeSeen(actor, params.id);
    return updateNotice(OFFICE_OWNER, params.id, {
      network: body.network,
      amount:
        body.amount === undefined ? undefined : body.amount?.trim() ? parseMoney(body.amount) : null,
      currency: body.currency,
      note: body.note,
      beneficiaryName: body.beneficiaryName,
      beneficiaryPhone: body.beneficiaryPhone,
      beneficiaryAccount: body.beneficiaryAccount,
      destination: body.destination,
      country: body.country,
      deliverAmount:
        body.deliverAmount === undefined
          ? undefined
          : body.deliverAmount?.trim()
            ? parseMoney(body.deliverAmount)
            : null,
      deliverCurrency: body.deliverCurrency,
      intakeMethod: body.intakeMethod,
      intakeChannel: body.intakeChannel,
      photoMessageId: body.photoMessageId,
    });
  },
});

const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('send'), agentChat: z.string().min(5).max(120) }),
  z.object({ action: z.literal('decide'), decision: z.enum(['CONFIRMED', 'REJECTED']) }),
  z.object({ action: z.literal('reopen') }),
  /** A photo the agent answered with, passed to the customer. */
  z.object({ action: z.literal('pass'), replyId: z.string().min(1).max(40) }),
  /** Sent out and carried out: the outgoing remittance recorded. */
  z.object({
    action: z.literal('remitOut'),
    destination: z.string().max(120).default(''),
    currency: z.string().min(2).max(8),
    collected: z.string().max(30),
    cost: z.string().max(30).nullish(),
    intakeChannel: z.string().max(80).nullish(),
    intakeTransfer: z.string().max(30).nullish(),
  }),
  /** What the payout form offers. */
  z.object({ action: z.literal('options') }),
  /** A sum in the money it is paid out in, at the board. */
  z.object({
    action: z.literal('quote'),
    amount: z.string().max(30),
    from: z.string().min(2).max(8),
    to: z.string().min(2).max(8),
  }),
  /** Paid out: the incoming remittance made. */
  z.object({
    action: z.literal('remit'),
    destination: z.string().max(120).default(''),
    currency: z.string().min(2).max(8),
    credited: z.string().max(30),
    payCurrency: z.string().min(2).max(8),
    paid: z.string().max(30),
    payoutChannel: z.string().max(80).nullish(),
    payoutAccount: z.string().max(80).nullish(),
    /** Both ways: this much to the account, the rest in notes. */
    payoutBank: z.string().max(30).nullish(),
    recipientName: z.string().max(200).nullish(),
    recipientIdNumber: z.string().max(40).nullish(),
    recipientPhone: z.string().max(30).nullish(),
    /** Paid in a second currency too. */
    second: z
      .object({
        credited: z.string().max(30),
        payCurrency: z.string().min(2).max(8),
        paid: z.string().max(30),
        payoutChannel: z.string().max(80).nullish(),
        payoutAccount: z.string().max(80).nullish(),
        payoutBank: z.string().max(30).nullish(),
      })
      .nullish(),
  }),
]);

/** Sent to the agent for checking, decided, or opened again. */
export const POST = route<z.infer<typeof actionSchema>, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['customers.whatsapp'],
  inbox: 'notices',
  notForInquiry: INQUIRY_REMITTANCES,
  paramsSchema,
  bodySchema: actionSchema,
  handler: async ({ params, body, actor, session }) => {
    await assertNoticeSeen(actor, params.id);
    if (body.action === 'send') {
      const sent = await sendForCheck(OFFICE_OWNER, params.id, body.agentChat);
      await logNotice(actor, params.id, 'CHECKED');
      return sent;
    }
    if (body.action === 'options') return remitOptions(OFFICE_OWNER, params.id);
    if (body.action === 'pass') return toJsonSafe(await passToCustomer(OFFICE_OWNER, params.id, body.replyId));
    if (body.action === 'remitOut') {
      if (!['exchange.remittance.use', 'exchange.transaction.create'].every((name) => actor.permissions.includes(name))) {
        throw errors.forbidden('exchange.remittance.use');
      }
      return toJsonSafe(
        await remitOutNotice(
          OFFICE_OWNER,
          params.id,
          {
            destination: body.destination,
            currency: body.currency,
            collected: parseMoney(body.collected),
            cost: body.cost?.trim() ? parseMoney(body.cost) : null,
            intakeChannel: body.intakeChannel ?? null,
            intakeTransfer: body.intakeTransfer?.trim() ? parseMoney(body.intakeTransfer) : null,
          },
          actor,
        ),
      );
    }
    if (body.action === 'quote') {
      return toJsonSafe(await quoteRemit(OFFICE_OWNER, params.id, parseMoney(body.amount || '0'), body.from, body.to));
    }
    if (body.action === 'remit') {
      // Paying out is the counter's remittance, with the counter's permissions.
      if (!['exchange.remittance.use', 'exchange.transaction.create'].every((name) => actor.permissions.includes(name))) {
        throw errors.forbidden('exchange.remittance.use');
      }
      return toJsonSafe(
        await remitNotice(
          OFFICE_OWNER,
          params.id,
          {
            destination: body.destination,
            currency: body.currency,
            credited: parseMoney(body.credited),
            payCurrency: body.payCurrency,
            paid: parseMoney(body.paid),
            payoutChannel: body.payoutChannel ?? null,
            payoutAccount: body.payoutAccount ?? null,
            payoutBank: body.payoutBank ? parseMoney(body.payoutBank) : null,
            recipientName: body.recipientName ?? null,
            recipientIdNumber: body.recipientIdNumber ?? null,
            recipientPhone: body.recipientPhone ?? null,
            second: body.second
              ? {
                  credited: parseMoney(body.second.credited),
                  payCurrency: body.second.payCurrency,
                  paid: parseMoney(body.second.paid),
                  payoutChannel: body.second.payoutChannel ?? null,
                  payoutAccount: body.second.payoutAccount ?? null,
                  payoutBank: body.second.payoutBank ? parseMoney(body.second.payoutBank) : null,
                }
              : null,
          },
          actor,
        ),
      );
    }
    if (body.action === 'decide') {
      const decided = await decideNotice(OFFICE_OWNER, params.id, body.decision, session.user.fullNameAr || actor.name);
      await logNotice(actor, params.id, body.decision);
      return decided;
    }
    return reopenNotice(OFFICE_OWNER, params.id);
  },
});
