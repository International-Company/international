import { inquiryOnly, INQUIRY_REMITTANCES } from './inquiry';

/**
 * What each person may do in the customers' WhatsApp, chosen by the manager one
 * person at a time.
 *
 * Holding `customers.whatsapp` opens the inbox; these are what is done inside
 * it. Something taken away is carried as a mark among the person's permissions,
 * as a hidden menu is, so every request sees it at once and nobody is signed
 * out for it. Whoever keeps the settings is limited in one thing only, and only when
 * chosen: seeing the customers' numbers.
 *
 * Free of server imports: the screen asks it too.
 */
export const INBOX_RIGHTS = ['numbers', 'reply', 'media', 'start', 'edit', 'forward', 'groups', 'profile', 'notices'] as const;
export type InboxRight = (typeof INBOX_RIGHTS)[number];
export type InboxRights = Record<InboxRight, boolean>;

/** Before the manager chooses: everything as it was, but the customers' numbers. */
export const INBOX_DEFAULTS: InboxRights = {
  numbers: false,
  reply: true,
  media: true,
  start: true,
  edit: true,
  forward: true,
  groups: true,
  profile: true,
  notices: true,
};

/** Each is a way of writing to a customer: nothing without the right to answer. */
export const NEEDS_REPLY: readonly InboxRight[] = ['media', 'start', 'edit', 'forward'];

export const INBOX_SETTING = 'inbox.access';
export const INBOX_MANAGER = 'settings.manage';

/** What was chosen for one person; what is not named stays as it is by default. */
export type InboxChoice = Partial<InboxRights> & { by?: string; at?: string };

const mark = (right: InboxRight) => `inbox.no:${right}`;

/** The kept choices, whatever shape the setting is found in. */
export function readChoices(raw: unknown): Record<string, InboxChoice> {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value || '{}');
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, InboxChoice>) : {};
}

/** A manager holds everything; only the numbers may be hidden from them, and are not until chosen. */
export const rightsOf = (choice: InboxChoice | undefined, manager = false): InboxRights =>
  Object.fromEntries(
    INBOX_RIGHTS.map((right) => {
      if (manager) return [right, right !== 'numbers' || choice?.numbers !== false];
      return [right, typeof choice?.[right] === 'boolean' ? choice[right] : INBOX_DEFAULTS[right]];
    }),
  ) as InboxRights;

/** The marks a person carries for what they may not do. */
export function inboxMarks(choice: InboxChoice | undefined, manager = false): string[] {
  const rights = rightsOf(choice, manager);
  return INBOX_RIGHTS.filter((right) => !rights[right]).map(mark);
}

export function inboxMay(permissions: readonly string[], right: InboxRight): boolean {
  if (permissions.includes(mark(right))) return false;
  return !NEEDS_REPLY.includes(right) || !permissions.includes(mark('reply'));
}

/** Everything the screen asks about, answered once. */
export const inboxRights = (permissions: readonly string[]): InboxRights =>
  Object.fromEntries(INBOX_RIGHTS.map((right) => [right, inboxMay(permissions, right)])) as InboxRights;

/** Whether the remittances taken from WhatsApp are kept from this person. */
export function noticesRefused(permissions: readonly string[]): boolean {
  return !inboxMay(permissions, 'notices') || (inquiryOnly(permissions) && !permissions.includes(INQUIRY_REMITTANCES));
}
