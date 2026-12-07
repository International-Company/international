import 'server-only';
import { prisma } from '@/core/db/prisma';

export type GroupActionKind =
  | 'TEXT'
  | 'IMAGE'
  | 'PASSED'
  | 'PASSED_IMAGE'
  | 'REPLY'
  | 'ANSWER'
  | 'REACT'
  | 'UNREACT'
  | 'EDIT'
  | 'DELETE';

/** The first words of what was written: enough to know it again, never a whole receipt's text. */
const brief = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 160);

/**
 * What the bot did in a group, and whether WhatsApp took it, kept for the
 * activity log. Only groups; never in the way: a record that cannot be kept is
 * dropped, and the action itself goes on as before.
 */
export async function inGroupLogged<T>(jid: string, kind: GroupActionKind, detail: string, act: () => Promise<T>): Promise<T> {
  if (!jid.endsWith('@g.us')) return act();
  try {
    const result = await act();
    void prisma.botGroupAction.create({ data: { chat: jid, kind, detail: brief(detail) } }).catch(() => undefined);
    return result;
  } catch (error) {
    void prisma.botGroupAction
      .create({
        data: {
          chat: jid,
          kind,
          detail: brief(detail),
          ok: false,
          error: (error instanceof Error ? error.message : String(error)).slice(0, 300),
        },
      })
      .catch(() => undefined);
    throw error;
  }
}
