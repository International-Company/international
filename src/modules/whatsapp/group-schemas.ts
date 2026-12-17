import { z } from 'zod';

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
