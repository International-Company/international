import type { TranslationKey } from '@/i18n/types';
import { inquiryOnly } from '@/core/security/inquiry';

/**
 * Navigation model.
 *
 * The teller gets one entry per job — taking USDT, exchanging cash, sending and
 * receiving remittances — and nothing else. Everything around those jobs — the
 * receipt, the last few transactions, the customer — lives inside the tool that
 * needs it, rather than as further entries they would have to learn to navigate
 * between with someone waiting.
 *
 * The manager's side is grouped by tool rather than by accounting concept: the
 * question is "what does the USDT window need from me", not "where is the chart
 * of accounts".
 *
 * Declared once and filtered by permission at render time. Labels are
 * translation keys — no navigation string is ever hard-coded.
 */

export interface NavItem {
  href: string;
  labelKey: TranslationKey;
  icon: IconName;
  /** Any one of these grants visibility. */
  permissions?: string[];
  /** Hidden from anyone holding one of these, who has a fuller view elsewhere. */
  hiddenWith?: string[];
  /** Not for the inquiries desk, who handles no money. */
  notForInquiry?: boolean;
  /** Match child routes for the active state. */
  matchPrefix?: boolean;
  shortcut?: string;
}

export interface NavSection {
  id: string;
  labelKey: TranslationKey;
  items: NavItem[];
}

export type IconName =
  | 'bank'
  | 'bot'
  | 'inbox'
  | 'track'
  | 'machine'
  | 'tiktok'
  | 'counter'
  | 'transfer'
  | 'handover'
  | 'rates'
  | 'drawers'
  | 'day'
  | 'wallet'
  | 'ledger'
  | 'transactions'
  | 'customers'
  | 'activity'
  | 'audit'
  | 'staff'
  | 'settings';

/** Whether the supervisor hid the page at this address from this person. */
export function hiddenFor(pathname: string, permissions: string[]): boolean {
  return permissions.some(
    (permission) =>
      permission.startsWith('nav.hidden:') &&
      (pathname === permission.slice(11) || pathname.startsWith(`${permission.slice(11)}/`)),
  );
}

export const NAVIGATION: NavSection[] = [
  // --- The counter ---------------------------------------------------------
  {
    id: 'counter',
    labelKey: 'nav.counter',
    items: [
      {
        // The inquiries desk's own page: first, so it is where they land.
        href: '/inquiry',
        labelKey: 'nav.inquiry',
        icon: 'customers',
        permissions: ['inquiry.desk'],
        hiddenWith: ['exchange.remittance.use'],
      },
      {
        // The menus the tellers see: the supervisor hides some, and the manager.
        href: '/counter/menus',
        labelKey: 'nav.tellerMenus',
        icon: 'staff',
        permissions: ['treasury.supervise', 'settings.manage'],
      },
      {
        // Customers on the private number, answered from the counter or the office.
        href: '/manage/inbox',
        labelKey: 'nav.inbox',
        icon: 'inbox',
        permissions: ['customers.whatsapp'],
      },
      {
        // The bank desk: whoever the settings name, and the manager.
        href: '/bank',
        labelKey: 'nav.bank',
        icon: 'bank',
        permissions: ['bank.execute', 'exchange.transfer.confirm'],
      },
      {
        // The transfers carried out, read only: the inquiries desk, once the manager allows it.
        href: '/bank-log',
        labelKey: 'nav.bankLog',
        icon: 'bank',
        permissions: ['inquiry.bankLog'],
        hiddenWith: ['bank.execute', 'exchange.transfer.confirm'],
      },

      {
        // The remittances taken from WhatsApp, each followed from notice to money paid.
        href: '/manage/remittance-board',
        labelKey: 'nav.remittanceBoard',
        icon: 'track',
        permissions: ['customers.whatsapp'],
        notForInquiry: true,
      },
      {
        // Each country linked to its agent's group: the remittance goes there with a tap.
        href: '/manage/remittance-routes',
        labelKey: 'nav.remittanceRoutes',
        icon: 'inbox',
        permissions: ['customers.whatsapp.monitor'],
      },
      {
        href: '/counter/remittance',
        labelKey: 'nav.remittance',
        icon: 'transfer',
        permissions: ['exchange.remittance.use'],
        shortcut: 'g h',
      },
      {
        // Each country's rates, ways of sending and receiving, and a calculator at the office's prices.
        href: '/counter/remit-info',
        labelKey: 'nav.remitInfo',
        icon: 'rates',
        permissions: ['exchange.remittance.use', 'exchange.rate.view', 'exchange.rate.manage', 'inquiry.desk'],
        matchPrefix: true,
      },
      {
        href: '/treasury/handovers',
        labelKey: 'nav.handovers',
        icon: 'handover',
        permissions: ['treasury.handover.manage', 'treasury.handover.receive'],
        shortcut: 'g s',
      },
      {
        // The count without a float: each teller against what they traded.
        href: '/treasury/counts',
        labelKey: 'nav.tillCounts',
        icon: 'ledger',
        permissions: ['treasury.handover.manage'],
      },
      {
        // Internal audit: the daily review, blind counts, each teller's record.
        href: '/treasury/audit',
        labelKey: 'nav.internalAudit',
        icon: 'audit',
        permissions: ['treasury.supervise', 'treasury.handover.manage'],
      },
      {
        // A teller's notes from the review, to answer.
        href: '/counter/my-reviews',
        labelKey: 'nav.myReviews',
        icon: 'audit',
        permissions: ['exchange.machine.use', 'exchange.transaction.create'],
        hiddenWith: ['treasury.supervise', 'treasury.handover.manage'],
      },
      {
        // Each teller's Jawwal Pay wallet: topped up, handed transfers, counted.
        href: '/treasury/ewallets',
        labelKey: 'nav.ewallets',
        icon: 'wallet',
        permissions: ['treasury.handover.manage'],
      },
      {
        // The teller's own wallet: the transfers handed to it, and its count.
        href: '/counter/my-wallet',
        labelKey: 'nav.myWallet',
        icon: 'wallet',
        permissions: ['ewallet.use'],
        hiddenWith: ['treasury.handover.manage'],
      },
      {
        // One counter, two directions. Whoever holds either permission belongs
        // here; the screen offers each of them only the side they hold.
        href: '/counter/usdt',
        labelKey: 'nav.usdtCounter',
        icon: 'counter',
        permissions: ['usdt.counter.use', 'usdt.withdrawal.use'],
        shortcut: 'g u',
      },
      {
        href: '/counter/machine',
        labelKey: 'nav.machine',
        icon: 'machine',
        permissions: ['exchange.machine.use'],
        shortcut: 'g m',
      },
      {
        // The machine's days, each its own account, opening to its exchanges.
        href: '/counter/days',
        labelKey: 'nav.workDays',
        icon: 'day',
        permissions: ['exchange.machine.use'],
      },
      {
        // His day sorted by kind — USDT in, USDT out, bought, sold — for
        // counting at the end of it. Always his own.
        href: '/counter/daily-count',
        labelKey: 'nav.dailyCount',
        icon: 'ledger',
        permissions: ['exchange.machine.use', 'usdt.counter.use', 'usdt.withdrawal.use'],
      },
      {
        // A teller's own counts, once taken. Whoever counts sees them all on
        // the till-count screen instead.
        href: '/counter/my-counts',
        labelKey: 'nav.myCounts',
        icon: 'ledger',
        permissions: ['exchange.machine.use', 'exchange.transaction.create'],
        hiddenWith: ['treasury.handover.manage'],
      },
      {
        href: '/counter/tiktok',
        labelKey: 'nav.tiktok',
        icon: 'tiktok',
        permissions: ['exchange.remittance.use'],
      },
      {
        // Each deal of his own, opened to put a name, number or wallet right.
        // The same list a manager has, which shows a teller only his own.
        href: '/manage/transactions',
        labelKey: 'nav.deals',
        icon: 'transactions',
        permissions: ['exchange.transaction.view'],
      },
      {
        // His own work, beside the tools that did it. Anyone who may see a
        // transaction may see his own, so nothing new is granted for this.
        href: '/counter/report',
        labelKey: 'nav.myReport',
        icon: 'activity',
        permissions: ['exchange.transaction.view'],
      },
    ],
  },

  // --- What the USDT window needs from the manager -------------------------
  {
    id: 'manageUsdt',
    labelKey: 'nav.manageUsdt',
    items: [
      {
        href: '/manage/usdt',
        labelKey: 'nav.counterAddresses',
        icon: 'wallet',
        permissions: ['usdt.wallet.view'],
        matchPrefix: true,
      },
      {
        href: '/manage/binance-deposits',
        labelKey: 'nav.binanceDeposits',
        icon: 'wallet',
        permissions: ['usdt.transaction.view'],
      },
      {
        href: '/manage/withdrawals',
        labelKey: 'nav.releases',
        icon: 'transfer',
        permissions: ['usdt.withdrawal.approve'],
      },
    ],
  },

  // --- What the machine needs from the manager -----------------------------
  {
    id: 'manageMachine',
    labelKey: 'nav.manageMachine',
    items: [
      {
        href: '/manage/machine',
        labelKey: 'nav.machineControl',
        icon: 'machine',
        permissions: ['exchange.rate.view'],
      },
      {
        href: '/manage/exceptions',
        labelKey: 'nav.exceptions',
        icon: 'rates',
        permissions: ['exchange.priceException.approve'],
      },
      {
        href: '/manage/rates',
        labelKey: 'nav.rates',
        icon: 'rates',
        permissions: ['exchange.rate.view'],
        shortcut: 'g r',
      },
      {
        href: '/manage/drawers',
        labelKey: 'nav.drawers',
        icon: 'drawers',
        permissions: ['exchange.drawer.view'],
      },
      {
        href: '/manage/transfers',
        labelKey: 'nav.transfers',
        icon: 'drawers',
        // Not `drawer.view`: a delegate who may move money between two named
        // drawers is given this and nothing else, so the rest of the manager's
        // sidebar stays out of his way.
        permissions: ['exchange.transfer.use'],
      },
      {
        href: '/manage/broker',
        labelKey: 'nav.broker',
        icon: 'drawers',
        permissions: ['exchange.drawer.view'],
      },
    ],
  },

  // --- Watching the counter ------------------------------------------------
  {
    id: 'oversight',
    labelKey: 'nav.oversight',
    items: [
      {
        href: '/manage/ledger',
        labelKey: 'nav.ledger',
        icon: 'ledger',
        permissions: ['ledger.view'],
        shortcut: 'g l',
      },
      {
        href: '/manage/tellers',
        labelKey: 'nav.tellers',
        icon: 'staff',
        permissions: ['ledger.view'],
      },
      {
        href: '/manage/activity',
        labelKey: 'nav.activity',
        icon: 'activity',
        permissions: ['exchange.transaction.viewAll'],
      },
      {
        // What the inquiries desk answered and did, for who watches the conversations.
        href: '/manage/inquiry-log',
        labelKey: 'nav.inquiryLog',
        icon: 'activity',
        permissions: ['customers.whatsapp.monitor'],
        notForInquiry: true,
      },
      {
        href: '/treasury/differences',
        labelKey: 'nav.differences',
        icon: 'handover',
        permissions: ['ledger.view'],
      },
      {
        href: '/manage/day',
        labelKey: 'nav.day',
        icon: 'day',
        permissions: ['exchange.day.view'],
      },
      {
        href: '/manage/transactions',
        labelKey: 'nav.transactions',
        icon: 'transactions',
        permissions: ['exchange.transaction.viewAll'],
        matchPrefix: true,
        shortcut: 'g t',
      },
      {
        href: '/manage/reports',
        labelKey: 'nav.reports',
        icon: 'ledger',
        // Every report carries its own; this is the weakest that can open the
        // screen at all, and the screen then shows only what the person holds.
        permissions: ['ledger.view', 'exchange.transaction.viewAll', 'exchange.drawer.view'],
      },
      {
        href: '/manage/audit',
        labelKey: 'nav.audit',
        icon: 'audit',
        permissions: ['audit.view'],
      },
      {
        href: '/manage/staff',
        labelKey: 'nav.staff',
        icon: 'staff',
        permissions: ['users.view'],
        matchPrefix: true,
      },
      {
        href: '/manage/permissions',
        labelKey: 'nav.access',
        icon: 'staff',
        permissions: ['users.roles.assign'],
      },
      {
        // What the private number tells customers, and whether it is answering.
        href: '/manage/private-bot',
        labelKey: 'nav.privateBot',
        icon: 'bot',
        permissions: ['settings.view'],
      },
      {
        // The group the gold section's balance is counted in, and the words the bot understands there.
        href: '/manage/reverse-group',
        labelKey: 'nav.reverseGroup',
        icon: 'handover',
        permissions: ['settings.view'],
      },
      {
        href: '/manage/settings',
        labelKey: 'nav.settings',
        icon: 'settings',
        permissions: ['settings.view'],
      },
    ],
  },
];

/**
 * Removes items the user cannot access, then drops any section left empty.
 *
 * This is what leaves the teller with their own tools and no empty headings:
 * every manager section disappears whole rather than collapsing into a stub.
 */
export function visibleNavigation(permissions: string[]): NavSection[] {
  const granted = new Set(permissions);
  const inquiry = inquiryOnly(permissions);

  return NAVIGATION.map((section) => ({
    ...section,
    items: section.items.filter(
      (item) =>
        (!item.permissions || item.permissions.some((p) => granted.has(p))) &&
        !item.hiddenWith?.some((p) => granted.has(p)) &&
        !(item.notForInquiry && inquiry) &&
        // Hidden from this teller by their supervisor.
        !granted.has(`nav.hidden:${item.href}`),
    ),
  })).filter((section) => section.items.length > 0);
}

/**
 * Where a person lands after signing in.
 *
 * Derived from the navigation rather than a constant, because there is no
 * longer a dashboard for everyone to share: a teller belongs at the window and
 * a manager at whatever the first thing they are allowed to see is. Taking the
 * first visible entry means this can never point somewhere the user would only
 * be bounced out of.
 */
export function landingFor(permissions: string[]): string {
  const first = visibleNavigation(permissions)[0]?.items[0];
  // Everyone can reach their own profile, so it is a landing place that exists
  // even for an account whose role has been emptied.
  return first?.href ?? '/profile';
}

export function isActiveRoute(pathname: string, item: NavItem): boolean {
  if (item.matchPrefix) {
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  }
  return pathname === item.href;
}
