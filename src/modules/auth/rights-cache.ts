import 'server-only';
import { prisma, type DbClient } from '@/core/db/prisma';

/**
 * A person's roles and permissions as kept, remembered for a few seconds.
 *
 * Every open screen asks something every few seconds, and each asking read the
 * same eight tables to learn who was asking. Whether the session still stands
 * and the account is active is never remembered: that is read each time. This
 * is only what they may do, and it is forgotten the moment anything here
 * changes it — the few seconds are for a change made by some other way.
 */
const KEEP_MS = 15_000;

const read = (userId: string, db: DbClient) =>
  db.user.findUnique({
    where: { id: userId },
    select: {
      branch: { select: { nameEn: true, nameAr: true } },
      roles: {
        select: {
          role: {
            select: {
              key: true,
              nameEn: true,
              nameAr: true,
              level: true,
              isActive: true,
              permissions: { select: { permission: { select: { key: true } } } },
            },
          },
        },
      },
      permissions: { select: { effect: true, expiresAt: true, permission: { select: { key: true } } } },
    },
  });

export type KeptRights = NonNullable<Awaited<ReturnType<typeof read>>>;

const shared = globalThis as unknown as {
  __ifmsRights?: { kept: Map<string, { at: number; rights: Promise<KeptRights | null> }> };
};
const store = (shared.__ifmsRights ??= { kept: new Map() });

/** What this person holds; those asking at once share one reading. */
export async function keptRights(userId: string, db: DbClient = prisma): Promise<KeptRights | null> {
  // Inside a unit of work it is read there, as that work sees it.
  if (db !== prisma) return read(userId, db);
  const known = store.kept.get(userId);
  if (known && Date.now() - known.at < KEEP_MS) return known.rights;
  const entry = { at: Date.now(), rights: read(userId, db) };
  store.kept.set(userId, entry);
  try {
    return await entry.rights;
  } catch (error) {
    // A reading that failed is not an answer to keep.
    if (store.kept.get(userId) === entry) store.kept.delete(userId);
    throw error;
  }
}

/** Something about what people may do has just changed: read afresh from here on. */
export function forgetRights(): void {
  store.kept.clear();
}
