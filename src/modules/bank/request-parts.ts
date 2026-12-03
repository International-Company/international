/**
 * Several transfers asked in one group message — «…2100 شيكل / ارسال» then
 * «…1260 شيكل / ارسال» — each kept as a request of its own.
 *
 * A request is known by its group and its message, and one message cannot be
 * two requests by that key. So the first part keeps the message's own id and
 * each further one carries it with «~2», «~3»… — never touching the table's
 * key. Whatever speaks to WhatsApp about the message (a reply quoting it, a
 * mark on it) takes the message's own id back off it.
 *
 * Pure, safe anywhere.
 */

const PART = /~(\d+)$/;

/** The id kept for a part: the message's own for the first, marked for the rest. */
export function partWaId(waId: string, part: number): string {
  return part <= 1 ? waId : `${waId}~${part}`;
}

/** The WhatsApp message a request was asked in, whichever part of it it is. */
export function messageIdOf(waId: string): string {
  return waId.replace(PART, '');
}

/** Which part of its message a request is: 1 for the first, or the only one. */
export function partOf(waId: string): number {
  return Number(PART.exec(waId)?.[1] ?? 1);
}

/** Every id the parts of a message may be kept under, as a database filter. */
export function partsWhere(chat: string, waId: string) {
  const message = messageIdOf(waId);
  return { chat, OR: [{ waId: message }, { waId: { startsWith: `${message}~` } }] };
}
