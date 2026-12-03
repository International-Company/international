import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { cleanMethods, cleanRates, readJson, type Method, type Rates } from './remit-info';
import { worldCountry } from './world';

/**
 * The remittance desk's reference sheet, kept: the countries the manager added,
 * each with its rates, its ways of sending and receiving, and its notes.
 */

export interface InfoCountry {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  currency: string;
  currencyAr: string;
  rates: Rates;
  methods: Method[];
  notes: string;
  pinned: boolean;
  active: boolean;
  ratesAt: string | null;
  byName: string | null;
  updatedAt: string;
}

type Row = Awaited<ReturnType<typeof prisma.remitInfoCountry.findFirstOrThrow>>;

function shape(row: Row): InfoCountry {
  return {
    id: row.id,
    code: row.code,
    nameAr: row.nameAr,
    nameEn: worldCountry(row.code)?.nameEn ?? row.code,
    currency: row.currency,
    currencyAr: row.currencyAr,
    rates: readJson(row.rates, cleanRates),
    methods: readJson(row.methods, cleanMethods),
    notes: row.notes,
    pinned: row.pinned,
    active: row.active,
    ratesAt: row.ratesAt?.toISOString() ?? null,
    byName: row.byName,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Every country on the sheet: pinned first, then by name. The tellers see only the active. */
export async function listInfoCountries(withHidden: boolean): Promise<InfoCountry[]> {
  const rows = await prisma.remitInfoCountry.findMany({
    where: withHidden ? {} : { active: true },
    orderBy: [{ pinned: 'desc' }, { nameAr: 'asc' }, { createdAt: 'asc' }],
  });
  // One per country, should a twin ever have been written: the first kept, the one every lookup reads.
  const seen = new Set<string>();
  return rows.filter((row) => !seen.has(row.code) && seen.add(row.code)).map(shape);
}

export async function getInfoCountry(code: string, withHidden: boolean): Promise<InfoCountry> {
  const row = await prisma.remitInfoCountry.findFirst({ where: { code: code.toUpperCase() }, orderBy: { createdAt: 'asc' } });
  if (!row || (!row.active && !withHidden)) throw errors.notFound('Country', code);
  return shape(row);
}

/**
 * Adds one at a time, per country: two taps on «add», or two managers at once,
 * must not write the country twice. The table has no unique key to say so (a
 * rule of this database), and the app runs as one process, so a queue here is
 * the lock.
 */
const adding = new Map<string, Promise<unknown>>();

function oneAtATime<T>(key: string, work: () => Promise<T>): Promise<T> {
  const before = adding.get(key) ?? Promise.resolve();
  const next = before.catch(() => undefined).then(work);
  adding.set(key, next);
  void next.finally(() => {
    if (adding.get(key) === next) adding.delete(key);
  }).catch(() => undefined);
  return next;
}

/** A country added to the sheet from the world's list, with nothing priced yet. */
export async function addInfoCountry(code: string, byName: string): Promise<InfoCountry> {
  const world = worldCountry(code);
  if (!world) throw errors.validation([{ path: 'code', message: 'Choose a country' }]);
  return oneAtATime(world.code, () => addOnce(world, byName));
}

async function addOnce(world: NonNullable<ReturnType<typeof worldCountry>>, byName: string): Promise<InfoCountry> {
  const existing = await prisma.remitInfoCountry.findFirst({ where: { code: world.code }, orderBy: { createdAt: 'asc' } });
  if (existing) return shape(existing);
  const row = await prisma.remitInfoCountry.create({
    data: {
      code: world.code,
      nameAr: world.nameAr,
      currency: world.currency,
      currencyAr: world.currencyAr,
      rates: JSON.stringify(cleanRates(null)),
      methods: '[]',
      byName,
    },
  });
  return shape(row);
}

export interface InfoUpdate {
  nameAr?: string;
  currency?: string;
  currencyAr?: string;
  rates?: unknown;
  methods?: unknown;
  notes?: string;
  pinned?: boolean;
  active?: boolean;
}

/** What the manager changed; the rates' time moves only when the rates do. */
export async function updateInfoCountry(code: string, input: InfoUpdate, byName: string): Promise<InfoCountry> {
  const row = await prisma.remitInfoCountry.findFirst({ where: { code: code.toUpperCase() }, orderBy: { createdAt: 'asc' } });
  if (!row) throw errors.notFound('Country', code);

  const data: Record<string, unknown> = { byName };
  if (input.nameAr !== undefined && input.nameAr.trim()) data.nameAr = input.nameAr.trim().slice(0, 60);
  if (input.currency !== undefined && /^[A-Z]{3}$/.test(input.currency.trim().toUpperCase())) {
    data.currency = input.currency.trim().toUpperCase();
  }
  if (input.currencyAr !== undefined && input.currencyAr.trim()) data.currencyAr = input.currencyAr.trim().slice(0, 40);
  if (input.rates !== undefined) {
    const rates = JSON.stringify(cleanRates(input.rates));
    if (rates !== JSON.stringify(readJson(row.rates, cleanRates))) {
      data.rates = rates;
      data.ratesAt = new Date();
    }
  }
  if (input.methods !== undefined) data.methods = JSON.stringify(cleanMethods(input.methods));
  if (input.notes !== undefined) data.notes = input.notes.slice(0, 4000);
  if (input.pinned !== undefined) data.pinned = input.pinned;
  if (input.active !== undefined) data.active = input.active;

  const updated = await prisma.remitInfoCountry.update({ where: { id: row.id }, data });
  return shape(updated);
}

export async function removeInfoCountry(code: string): Promise<{ removed: boolean }> {
  const { count } = await prisma.remitInfoCountry.deleteMany({ where: { code: code.toUpperCase() } });
  return { removed: count > 0 };
}
