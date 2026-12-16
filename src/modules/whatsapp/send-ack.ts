/**
 * What WhatsApp says of a message after it is handed over. `sendMessage` comes
 * back once the message is on its way, before WhatsApp has taken it; a refusal
 * comes a moment later, and left unread the message stood in the conversation
 * as sent when it never was.
 *
 * Kept in the message's `ack`: 1 on its way, 2 taken, 3 delivered, 4 read,
 * 5 played — and below zero refused, the number being WhatsApp's own code.
 *
 * Pure: usable on the screen as well.
 */

export const ON_ITS_WAY = 1;
export const TAKEN = 2;

export function ackOf(attrs: { error?: string } | undefined): number {
  if (!attrs?.error) return TAKEN;
  const code = Number(attrs.error);
  return Number.isInteger(code) && code > 0 && code < 100_000 ? -code : -1;
}

export const wasRefused = (ack: number | null | undefined): boolean => typeof ack === 'number' && ack < 0;

/** Why, as far as it is known: the conversation is restricted, the link to that phone is stale, or no more than refused. */
export function refusalOf(ack: number): 'restricted' | 'stale' | 'other' {
  if (ack === -463) return 'restricted';
  if (ack === -479) return 'stale';
  return 'other';
}

/** The answers heard lately by message id: one may come before the message itself is written down. */
export class HeardAcks {
  private readonly heard = new Map<string, number>();
  constructor(private readonly most = 500) {}

  put(id: string, ack: number): void {
    this.heard.delete(id);
    this.heard.set(id, ack);
    if (this.heard.size > this.most) this.heard.delete(this.heard.keys().next().value!);
  }

  take(id: string): number | undefined {
    return this.heard.get(id);
  }
}
