import type { Prisma } from '@prisma/client';
import { inquiryOnly } from '@/core/security/inquiry';
import { z } from 'zod';
import { route } from '@/core/http/route';
import { prisma } from '@/core/db/prisma';
import { containsInsensitive, wordsIn } from '@/core/db/search';
import { typedSum } from '@/modules/bank/bank.service';

/**
 * Global search behind the command palette — every record a person may open,
 * found however its name is spelt: deals, customers, the bank group's
 * requests, TikTok withdrawals, wallets.
 *
 * Each source is queried only if the caller may see it, so search results can
 * never leak the existence of a record the user has no right to open. Results
 * are deliberately shallow — this is a navigation aid, not a report.
 */

const querySchema = z.object({
  q: z.string().min(2).max(120),
  limit: z.coerce.number().int().min(1).max(20).default(6),
});

interface SearchResult {
  id: string;
  group: 'transactions' | 'customers' | 'requests' | 'tiktok' | 'wallets';
  title: string;
  subtitle?: string;
  href: string;
  icon: string;
  /** What the row shows on its other side: a sum, where it stands, when. */
  meta?: { amount?: string; currency?: string; status?: string; type?: string; at?: string };
}

/** Digits alone, when what was typed is a number: a phone, an account, a reference's tail. */
const digitsOf = (term: string) => (/^[\d\s+\-#٠-٩]+$/.test(term) ? term.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/\D/g, '') : '');

export const GET = route<unknown, z.infer<typeof querySchema>>({
  querySchema,
  rateLimit: { key: 'search', limit: 120, windowSeconds: 60 },
  handler: async ({ query, actor }) => {
    const term = query.q.trim();
    const digits = digitsOf(term);
    // A number typed is looked for as its digits; words in every spelling.
    const text = digits || term;
    const sum = typedSum(digits ? term.replace(/[^\d.]/g, '') : '');
    const can = (permission: string) => actor.permissions.includes(permission);
    const desk = can('bank.execute') || can('exchange.transfer.confirm');
    const results: SearchResult[] = [];

    const jobs: Promise<void>[] = [];

    if (can('exchange.transaction.view')) {
      jobs.push(
        prisma.transaction
          .findMany({
            where: {
              // Without `viewAll` a user searches only their own work.
              ...(can('exchange.transaction.viewAll') ? {} : { createdById: actor.id }),
              reversalOfId: null,
              OR: [
                wordsIn<Prisma.TransactionWhereInput>(text, [
                  (filter) => ({ reference: filter }),
                  (filter) => ({ counterpartyName: filter }),
                  (filter) => ({ counterpartyPhone: filter }),
                  (filter) => ({ recipientName: filter }),
                  (filter) => ({ recipientPhone: filter }),
                  (filter) => ({ payoutAccount: filter }),
                  (filter) => ({ customer: { fullNameAr: filter } }),
                  (filter) => ({ customer: { phone: filter } }),
                ]),
                ...(sum !== null ? [{ fromAmount: sum }, { toAmount: sum }, { payoutBankAmount: sum }] : []),
              ],
            },
            take: query.limit,
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              reference: true,
              type: true,
              status: true,
              toAmount: true,
              toCurrency: true,
              createdAt: true,
              recipientName: true,
              counterpartyName: true,
              payoutAccount: true,
              customer: { select: { fullNameAr: true } },
            },
          })
          .then((rows) => {
            results.push(
              ...rows.map((row) => ({
                id: row.id,
                group: 'transactions' as const,
                title: row.recipientName?.trim() || row.customer?.fullNameAr || row.counterpartyName?.trim() || row.reference,
                subtitle: [row.reference, row.payoutAccount].filter(Boolean).join(' · '),
                href: `/manage/transactions/${row.id}`,
                icon: 'transactions',
                meta: { amount: row.toAmount.toString(), currency: row.toCurrency, status: row.status, type: row.type, at: row.createdAt.toISOString() },
              })),
            );
          }),
      );
    }

    if (can('customers.view')) {
      jobs.push(
        prisma.customer
          .findMany({
            where: wordsIn<Prisma.CustomerWhereInput>(text, [
              (filter) => ({ code: filter }),
              (filter) => ({ fullNameAr: filter }),
              (filter) => ({ fullNameEn: filter }),
              (filter) => ({ phone: filter }),
              (filter) => ({ nationalId: filter }),
            ]),
            take: query.limit,
            orderBy: { createdAt: 'desc' },
            select: { id: true, code: true, fullNameEn: true, fullNameAr: true, phone: true },
          })
          .then((rows) => {
            results.push(
              ...rows.map((row) => ({
                id: row.id,
                group: 'customers' as const,
                title: row.fullNameAr?.trim() || row.fullNameEn,
                subtitle: [row.code, row.phone].filter(Boolean).join(' · '),
                // The inquiries desk opens the customer's file on its own page.
                href: inquiryOnly(actor.permissions) ? `/inquiry?customer=${row.id}` : `/manage/transactions?search=${row.code}`,
                icon: 'customers',
              })),
            );
          }),
      );
    }

    if (desk) {
      // The bank group's requests: opened on the desk, searched for there.
      jobs.push(
        prisma.bankRequest
          .findMany({
            where: {
              status: { not: 'DISMISSED' },
              OR: [
                wordsIn<Prisma.BankRequestWhereInput>(text, [(filter) => ({ name: filter }), (filter) => ({ account: filter }), (filter) => ({ senderName: filter })]),
                ...(sum !== null ? [{ amount: sum }] : []),
              ],
            },
            take: query.limit,
            orderBy: { createdAt: 'desc' },
            select: { id: true, name: true, account: true, channel: true, amount: true, currency: true, status: true, createdAt: true },
          })
          .then((rows) => {
            results.push(
              ...rows.map((row) => ({
                id: row.id,
                group: 'requests' as const,
                title: row.name?.trim() || row.account,
                subtitle: [row.account, row.channel].filter(Boolean).join(' · '),
                href: `/bank?q=${encodeURIComponent(row.account || row.name || '')}`,
                icon: 'bank',
                meta: { amount: row.amount.toString(), currency: row.currency, status: row.status, at: row.createdAt.toISOString() },
              })),
            );
          }),
      );
      jobs.push(
        prisma.tiktokWithdrawal
          .findMany({
            where: {
              deletedAt: null,
              OR: [
                wordsIn<Prisma.TiktokWithdrawalWhereInput>(text, [(filter) => ({ beneficiaryName: filter }), (filter) => ({ account: filter })]),
                ...(sum !== null ? [{ payoutAmount: sum }] : []),
              ],
            },
            take: query.limit,
            orderBy: { createdAt: 'desc' },
            select: { id: true, beneficiaryName: true, account: true, channel: true, payoutAmount: true, sentAt: true, createdAt: true },
          })
          .then((rows) => {
            results.push(
              ...rows.map((row) => ({
                id: row.id,
                group: 'tiktok' as const,
                title: row.beneficiaryName,
                subtitle: [row.account, row.channel].filter(Boolean).join(' · '),
                href: `/bank?q=${encodeURIComponent(row.account || row.beneficiaryName)}`,
                icon: 'tiktok',
                meta: { amount: row.payoutAmount.toString(), currency: 'ILS', status: row.sentAt ? 'SENT' : 'PENDING', at: row.createdAt.toISOString() },
              })),
            );
          }),
      );
    }

    if (can('usdt.wallet.view')) {
      jobs.push(
        prisma.wallet
          .findMany({
            where: {
              OR: [{ label: containsInsensitive(term) }, { labelAr: containsInsensitive(term) }, { address: containsInsensitive(term) }],
            },
            take: query.limit,
            select: { id: true, label: true, labelAr: true, network: true, address: true },
          })
          .then((rows) => {
            results.push(
              ...rows.map((row) => ({
                id: row.id,
                group: 'wallets' as const,
                title: row.labelAr?.trim() || row.label,
                subtitle: `${row.network} · ${row.address.slice(0, 12)}…`,
                href: `/manage/usdt`,
                icon: 'wallet',
              })),
            );
          }),
      );
    }

    await Promise.all(jobs);
    return results;
  },
});
