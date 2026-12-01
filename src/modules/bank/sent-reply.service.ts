import 'server-only';
import { errors } from '@/core/errors/app-error';
import * as settings from '@/modules/settings/settings.service';
import type { Actor } from '@/modules/exchange/transaction.service';
import { parseSentReply, type SentReply } from './sent-reply';

/** Where the office keeps how the bot answers in the groups once a transfer is sent. */
export const SENT_REPLY_SETTING = 'bank.sentReply';

/** How the bot answers now: what the office set, the rest as it always was. */
export async function sentReply(): Promise<SentReply> {
  return parseSentReply(await settings.get(SENT_REPLY_SETTING).catch(() => ({})));
}

/** Set from the bank page, by whoever works the desk. */
export async function setSentReply(value: unknown, actor: Actor & { name: string }): Promise<SentReply> {
  if (!['bank.execute', 'exchange.transfer.confirm'].some((key) => actor.permissions.includes(key))) {
    throw errors.forbidden('bank.execute');
  }
  const clean = parseSentReply(value);
  await settings.set(SENT_REPLY_SETTING, clean, actor);
  return clean;
}
