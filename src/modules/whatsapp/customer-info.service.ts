import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import * as settings from '@/modules/settings/settings.service';
import { listInfoCountries } from '@/modules/remit-info/remit-info.service';
import { listActiveRates } from '@/modules/exchange/rates.service';
import { networkLabel } from '@/lib/network-label';
import type { OfficeAccount } from './customer-info-text';
import { depositCardImage } from './deposit-card-image';

/**
 * What the inbox's «معلومات» button draws on: the remittance sheet's active
 * countries, the published USDT prices, the office's accounts as the manager
 * wrote them, and the USDT addresses the counter hands out. Read fresh each
 * time the button is opened, so a price changed a minute ago is the one sent.
 */

const ACCOUNTS_SETTING = 'inbox.officeAccounts';

interface Actor {
  id: string;
  name: string;
  permissions: string[];
}

function cleanAccounts(raw: unknown): OfficeAccount[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
    .map((entry, index) => ({
      id: typeof entry.id === 'string' && entry.id ? entry.id.slice(0, 40) : `a${index}`,
      title: typeof entry.title === 'string' ? entry.title.trim().slice(0, 80) : '',
      details: typeof entry.details === 'string' ? entry.details.trim().slice(0, 600) : '',
    }))
    .filter((entry) => entry.title && entry.details)
    .slice(0, 30);
}

export async function officeAccounts(): Promise<OfficeAccount[]> {
  return cleanAccounts(await settings.get(ACCOUNTS_SETTING).catch(() => []));
}

/** Whoever manages the office keeps the accounts: what customers are told to pay into. */
export const canEditAccounts = (actor: Actor) =>
  actor.permissions.includes('settings.manage') || actor.permissions.includes('treasury.handover.manage');

export async function saveOfficeAccounts(accounts: OfficeAccount[], actor: Actor): Promise<OfficeAccount[]> {
  if (!canEditAccounts(actor)) throw errors.forbidden('settings.manage');
  const clean = cleanAccounts(accounts);
  await settings.set(ACCOUNTS_SETTING, clean, actor);
  return clean;
}

const GIVEN_NETWORKS = ['TRON', 'ETHEREUM', 'BSC', 'BINANCE'];

/**
 * The picture of one of the addresses the inbox gives out: its QR, network and
 * warning on the office's card. Only an address the list above would offer.
 * JPEG, the form every photo in the reply box takes; PNG where there is no image tool.
 */
export async function addressCard(id: string): Promise<{ data: Buffer; mimeType: string }> {
  const wallet = await prisma.wallet.findFirst({
    where: { id, isActive: true, isCounterAddress: true, network: { in: GIVEN_NETWORKS } },
    select: { network: true, address: true },
  });
  if (!wallet) throw errors.notFound('Address', id);
  const office = (await settings.getString('company.name.ar').catch(() => '')).trim();
  const png = depositCardImage({ office, network: networkLabel(wallet.network), address: wallet.address });
  try {
    const { default: sharp } = await import('sharp');
    return { data: await sharp(png).flatten({ background: '#ffffff' }).jpeg({ quality: 92 }).toBuffer(), mimeType: 'image/jpeg' };
  } catch {
    return { data: png, mimeType: 'image/png' };
  }
}

export async function customerInfo(actor: Actor) {
  const [countries, rates, accounts, wallets, currencies] = await Promise.all([
    listInfoCountries(false),
    listActiveRates(),
    officeAccounts(),
    prisma.wallet.findMany({
      where: { isActive: true, isCounterAddress: true },
      orderBy: { counterSortOrder: 'asc' },
      select: { id: true, labelAr: true, network: true, address: true },
    }),
    prisma.currency.findMany({ select: { code: true, nameAr: true } }),
  ]);
  const nameOf = (code: string) => currencies.find((currency) => currency.code === code)?.nameAr ?? code;
  return {
    countries: countries.filter((country) => country.active),
    usdt: rates
      .filter((rate) => rate.baseCode === 'USDT')
      .map((rate) => ({
        baseCode: rate.baseCode,
        quoteCode: rate.quoteCode,
        quoteName: nameOf(rate.quoteCode),
        channel: rate.channel,
        buyRate: rate.buyRate.toString(),
        sellRate: rate.sellRate.toString(),
      })),
    accounts,
    // Only a network a customer's app can send on: a test or hand-kept entry is not an address to give out.
    addresses: wallets
      .filter((wallet) => GIVEN_NETWORKS.includes(wallet.network))
      .map((wallet) => ({ id: wallet.id, label: wallet.labelAr, network: networkLabel(wallet.network), address: wallet.address })),
    canEditAccounts: canEditAccounts(actor),
  };
}
