/** What the bank desk's three columns share: one line of the list, and where it stands. */

export interface Origin {
  kind: 'system' | 'external';
  name: string | null;
  phone: string | null;
}

export interface Line {
  id: string;
  /** A deal's transfer, one asked for in the group, or a message of the group that is neither. */
  source?: 'deal' | 'group' | 'message' | 'tiktok';
  reference: string;
  /** PENDING_TRANSFER while it waits; POSTED once sent; REVERSED when cancelled; MESSAGE for a bare message. */
  status: string;
  kind: string;
  at: string;
  channel: string | null;
  account: string | null;
  name: string | null;
  phone: string | null;
  amount: string;
  currency: string;
  notes: string | null;
  by: string | null;
  sentAt: string | null;
  sentBy: string | null;
  /** Sent so far of a transfer paid in parts, while it waits (scaled by 1e8). */
  paid?: string | null;
  /** Its message in the bank group, as the groups' panel kept it. */
  messageId?: string | null;
  /** Recorded in the system, or asked in the group from outside the office — and by whom. */
  origin?: Origin;
  /** Handed to a teller's Jawwal Pay wallet: whose, and whether it was sent from there. */
  wallet?: { status: 'ASSIGNED' | 'DONE'; teller: string; drawerId?: string } | null;
  /** A remittance paid out by bank: the agent's group that checked it, and who confirmed it here. */
  agent?: { name: string; confirmedBy: string | null } | null;
  /** Recorded, but its message has not reached the group yet. */
  unsentMessage?: boolean;
  /** Passed on by a person, or to a group that carries transfers out. */
  forwardedTo?: { group: string; at: string; inquiredAt?: string | null; inquiredBy?: string | null }[];
  /** A bare message: its words, whether it carried a file, and whether the bot reads a transfer in it. */
  text?: string;
  hasMedia?: boolean;
  /** A group's request set down or corrected by hand: its fields, not its words, are what is passed on. */
  edited?: boolean;
  readable?: boolean;
  /** A merged transfer: who merged it, and the transfers it carries. */
  merged?: {
    by: string | null;
    parts: { kind: 'deal' | 'request'; id: string; label: string; name: string | null; account: string | null; amount: string }[];
  } | null;
  /** Taken into a merged transfer: that one's id, which is what is sent. */
  mergedInto?: string | null;
}

export interface Desk {
  /** The bank transfers group the list is drawn from; none set, every transfer. */
  group?: { id: string; name: string } | null;
  waiting: Line[];
  sent: Line[];
  /** Every transfer of the days asked for, sent or not. */
  range?: Line[] | null;
  /** The group's other messages, from outside the office. */
  others?: Line[];
}

export type LineState = 'waiting' | 'forwarded' | 'done' | 'reversed' | 'message';

/** Where a line stands: waiting, handed on to a group to carry out, sent, cancelled — or a bare message. */
export function stateOf(line: Line): LineState {
  if (line.source === 'message') return 'message';
  if (line.status === 'REVERSED') return 'reversed';
  if (line.status !== 'PENDING_TRANSFER' || line.sentAt) return 'done';
  return (line.forwardedTo?.length ?? 0) > 0 ? 'forwarded' : 'waiting';
}

/** The key a line is chosen by: the same id can be a deal's and a request's. */
export function keyOf(line: Pick<Line, 'id' | 'source'>): string {
  return `${line.source ?? 'deal'}:${line.id}`;
}

/** A stored amount (scaled by 1e8) as the bank's app takes it: "320", "12.5". */
export function plainFigure(scaled: string): string {
  const digits = scaled.replace(/^-/, '').padStart(9, '0');
  const whole = digits.slice(0, -8).replace(/^0+(?=\d)/, '');
  const fraction = digits.slice(-8).replace(/0+$/, '').slice(0, 2);
  return fraction ? `${whole}.${fraction}` : whole;
}
