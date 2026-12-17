import 'server-only';
import { prisma, withTransaction } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import {
  INBOX_MANAGER,
  INBOX_RIGHTS,
  INBOX_SETTING,
  noticesRefused,
  inboxMarks,
  readChoices,
  rightsOf,
  type InboxChoice,
  type InboxRight,
  type InboxRights,
} from '@/core/security/inbox-access';
import { inquiryOnly, INQUIRY_REMITTANCES } from '@/core/security/inquiry';
import { forgetRights } from '@/modules/auth/rights-cache';
import * as audit from '@/modules/audit/audit.service';
import * as settings from '@/modules/settings/settings.service';
import { assertOutranks } from '@/modules/users/users.service';

/**
 * Who may do what in the customers' WhatsApp, for the manager choosing it.
 *
 * Opening the inbox is the permission it always was, written as this person's
 * exception to their role, so the permissions page says the same. The rest are
 * the choices kept in one setting. Nobody is signed out: each request reads
 * both again.
 */
export const INBOX_SWITCHES = ['enter', ...INBOX_RIGHTS] as const;
export type InboxSwitch = (typeof INBOX_SWITCHES)[number];

const INBOX = 'customers.whatsapp';

const SAID: Record<InboxSwitch, string> = {
  enter: 'دخول واتساب العملاء',
  numbers: 'رؤية الأرقام',
  reply: 'الرد على العملاء',
  media: 'إرسال الصور والملفات والصوت',
  start: 'بدء محادثة جديدة',
  edit: 'تعديل الرسائل وحذفها',
  forward: 'إعادة توجيه الرسائل',
  groups: 'رؤية المجموعات',
  profile: 'ملف العميل وحركاته',
  notices: 'أخذ الحوالات من المحادثة',
};

async function staff(ids?: readonly string[]) {
  const now = new Date();
  const people = await prisma.user.findMany({
    where: { isSystem: false, status: 'ACTIVE', ...(ids ? { id: { in: [...ids] } } : {}) },
    orderBy: { fullNameAr: 'asc' },
    select: {
      id: true,
      fullNameAr: true,
      fullNameEn: true,
      roles: {
        where: { role: { isActive: true } },
        select: { role: { select: { key: true, nameAr: true, nameEn: true, permissions: { select: { permission: { select: { key: true } } } } } } },
      },
      permissions: { select: { effect: true, expiresAt: true, permission: { select: { key: true } } } },
    },
  });
  return people.map((person) => {
    const own = person.permissions.filter((entry) => !entry.expiresAt || entry.expiresAt > now);
    const fromRole = new Set(person.roles.flatMap(({ role }) => role.permissions.map((entry) => entry.permission.key)));
    const keys = new Set([...fromRole, ...own.filter((entry) => entry.effect !== 'DENY').map((entry) => entry.permission.key)]);
    for (const entry of own) if (entry.effect === 'DENY') keys.delete(entry.permission.key);
    return { ...person, fromRole, keys };
  });
}

/** Everyone active. Those who keep the settings are marked: only the numbers can be hidden from them. */
export async function inboxAccess() {
  const [people, raw] = await Promise.all([staff(), settings.get(INBOX_SETTING)]);
  const choices = readChoices(raw);
  return people
    .map((person) => {
      const choice = choices[person.id];
      const manager = person.keys.has(INBOX_MANAGER);
      const permissions = [...person.keys, ...inboxMarks(choice, manager)];
      return {
        id: person.id,
        nameAr: person.fullNameAr,
        nameEn: person.fullNameEn,
        roleAr: person.roles.map(({ role }) => role.nameAr).join('، '),
        roleEn: person.roles.map(({ role }) => role.nameEn).join(', '),
        manager,
        teller: person.roles.some(({ role }) => role.key === 'TELLER'),
        rights: { enter: person.keys.has(INBOX), ...rightsOf(choice, manager), notices: !noticesRefused(permissions) } as { enter: boolean } & InboxRights,
        changedBy: choice?.by ?? null,
        changedAt: choice?.at ?? null,
      };
    });
}

/** One change after another: each is read, altered and kept whole. */
let line: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = line.then(work, work);
  line = next.catch(() => undefined);
  return next;
}

type Actor = Parameters<typeof assertOutranks>[0];

/** One thing given to these people, or taken from them. */
export const setInboxAccess = (ids: readonly string[], right: InboxSwitch, on: boolean, actor: Actor) =>
  inTurn(async () => {
    const people = await staff(ids);
    if (people.length !== new Set(ids).size) throw errors.notFound('User', 'inbox access');
    for (const person of people) {
      // A manager keeps every right but the sight of the numbers, which any manager may hide or show.
      if (person.keys.has(INBOX_MANAGER)) {
        if (right !== 'numbers' || !actor.permissions.includes(INBOX_MANAGER)) throw errors.forbidden(INBOX_MANAGER);
        continue;
      }
      await assertOutranks(actor, person.id, prisma);
    }
    // Opening the inbox, and the remittances of the inquiries desk, are permissions of their own.
    const keyFor = (person: (typeof people)[number]) =>
      right === 'enter' ? INBOX : right === 'notices' && on && inquiryOnly([...person.keys]) ? INQUIRY_REMITTANCES : null;
    const wanted = people.flatMap((person) => keyFor(person) ?? []);
    const known = wanted.length
      ? new Map((await prisma.permission.findMany({ where: { key: { in: wanted } }, select: { id: true, key: true } })).map((row) => [row.key, row.id]))
      : new Map<string, string>();

    const at = new Date().toISOString();
    const choices = { ...readChoices(await settings.get(INBOX_SETTING)) };
    await withTransaction(async (tx) => {
      for (const person of people) {
        const key = keyFor(person);
        if (key) {
          const permissionId = known.get(key);
          if (!permissionId) throw errors.notFound('Permission', key);
          const where = { userId_permissionId: { userId: person.id, permissionId } };
          // As the role has it, it follows the role; otherwise it is this person's exception.
          if (person.fromRole.has(key) === on) await tx.userPermission.deleteMany({ where: { userId: person.id, permissionId } });
          else {
            const data = { effect: on ? 'ALLOW' : 'DENY', expiresAt: null, assignedBy: actor.id };
            await tx.userPermission.upsert({ where, create: { userId: person.id, permissionId, ...data }, update: data });
          }
        }
        const choice: InboxChoice = { ...choices[person.id], by: actor.name, at };
        if (right !== 'enter') choice[right as InboxRight] = on;
        choices[person.id] = choice;
        await audit.record(
          {
            action: 'PERMISSION_CHANGE',
            module: 'inbox',
            entityType: 'User',
            entityId: person.id,
            summaryAr: `واتساب العملاء: ${on ? 'منح' : 'إيقاف'} «${SAID[right]}» — ${person.fullNameAr}`,
            summaryEn: `Customer WhatsApp: "${right}" ${on ? 'given to' : 'taken from'} ${person.fullNameEn}`,
            actor,
            metadata: { right, on },
          },
          tx,
        );
      }
      await settings.set(INBOX_SETTING, choices, actor, tx);
    });
    settings.invalidateSettingsCache();
    forgetRights();
    return inboxAccess();
  });
