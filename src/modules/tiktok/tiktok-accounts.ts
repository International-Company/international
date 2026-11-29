import 'server-only';
import { errors } from '@/core/errors/app-error';
import * as settings from '@/modules/settings/settings.service';

/**
 * The office's TikTok accounts withdrawals are made on: a name and a number
 * each, shown on the TikTok screen with a copy button. Kept by the tellers'
 * supervisor and the manager; the tellers read them.
 */

export const TIKTOK_ACCOUNTS_SETTING = 'tiktok.accounts';

export interface TiktokAccount {
  id: string;
  label: string;
  number: string;
  note: string | null;
  active: boolean;
}

/** Every account as kept, the paused ones too. */
export async function tiktokAccounts(): Promise<TiktokAccount[]> {
  const raw = await settings.get<unknown>(TIKTOK_ACCOUNTS_SETTING);
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw || '[]');
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
    .map((entry) => ({
      id: String(entry.id ?? ''),
      label: String(entry.label ?? '').trim(),
      number: String(entry.number ?? '').trim(),
      note: entry.note ? String(entry.note).trim() : null,
      active: entry.active !== false,
    }))
    .filter((entry) => entry.id && entry.number);
}

/** The list replaced as the supervisor left it: each with a number, none twice. */
export async function saveTiktokAccounts(
  input: { id?: string | null; label: string; number: string; note?: string | null; active?: boolean }[],
  actor: { id: string; name: string },
): Promise<TiktokAccount[]> {
  const seen = new Set<string>();
  const list: TiktokAccount[] = [];
  for (const entry of input.slice(0, 50)) {
    const number = entry.number.trim().slice(0, 60);
    if (!number) continue;
    const key = number.replace(/\s+/g, '').toLowerCase();
    if (seen.has(key)) {
      throw errors.validation([{ path: 'number', message: `${number} is listed twice` }]);
    }
    seen.add(key);
    list.push({
      id: entry.id?.trim() || `acc_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      label: entry.label.trim().slice(0, 60),
      number,
      note: entry.note?.trim().slice(0, 120) || null,
      active: entry.active !== false,
    });
  }
  await settings.set(TIKTOK_ACCOUNTS_SETTING, list, actor);
  return list;
}
