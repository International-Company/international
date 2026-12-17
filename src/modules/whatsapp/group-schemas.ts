import { z } from 'zod';

/**
 * Who puts people in the company number's groups, beyond holding the inbox: the
 * tellers' supervisor, named on the settings page, and the manager. The others
 * read the groups, answer in them and mention their people.
 */
export const GROUP_KEEPERS = ['treasury.supervise', 'settings.manage'];
export const keepsGroups = (permissions: readonly string[]): boolean => GROUP_KEEPERS.some((key) => permissions.includes(key));

/** A person for a group: one of the conversations, or a number typed. */
export const personSchema = z.union([
  z.object({ chatId: z.string().min(1).max(40) }),
  z.object({ phone: z.string().trim().min(5).max(30) }),
]);

/** As many as are added in one go: past this WhatsApp takes a number for a spammer. */
export const MAX_PEOPLE_AT_ONCE = 30;
export const peopleSchema = z.array(personSchema).min(1).max(MAX_PEOPLE_AT_ONCE);

/** As long as WhatsApp lets a group's name be. */
export const MAX_GROUP_NAME = 100;
