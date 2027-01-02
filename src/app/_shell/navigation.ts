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
  | 'broadcast'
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
  | 'settings'
  | 'menus'
  | 'routes'
  | 'countries'
  | 'count'
  | 'review'
  | 'phoneWallet'
  | 'dailyCount'
  | 'deposits'
  | 'release'
  | 'fund'
  | 'exception'
  | 'broker'
  | 'rating'
  | 'desk'
  | 'difference'
  | 'report'
  | 'access'
  | 'inboxAccess'
  | 'reverse';

/** Whether the supervisor hid the page at this address from this person. */
export function hiddenFor(pathname: string, permissions: string[]): boolean {
  return permissions.some(
    (permission) =>
      permission.startsWith('nav.hidden:') &&
      (pathname === permission.slice(11) || pathname.startsWith(`${permission.slice(11)}/`)),
  );
}

export const NAVIGATION: NavSection[] = [
  // --- The tools used with a customer at the window ---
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
        href: '/counter/machine',
        labelKey: 'nav.machine',
        icon: 'machine',
        permissions: ['exchange.machine.use'],
        shortcut: 'g m',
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
        // Each customer's USDT file: addresses, groups, prices, deals and statement.
        href: '/counter/usdt/customers',
        labelKey: 'nav.usdtCustomers',
        icon: 'customers',
        permissions: ['usdt.counter.use', 'usdt.withdrawal.use'],
        matchPrefix: true,
      },
      {
        href: '/counter/remittance',
        labelKey: 'nav.remittance',
        icon: 'transfer',
        permissions: ['exchange.remittance.use'],
        shortcut: 'g h',
      },
      {
        href: '/counter/tiktok',
        labelKey: 'nav.tiktok',
        icon: 'tiktok',
        permissions: ['exchange.remittance.use'],
      },
      {
        // The teller's own wallet: the transfers handed to it, and its count.
        href: '/counter/my-wallet',
        labelKey: 'nav.myWallet',
        icon: 'phoneWallet',
        permissions: ['ewallet.use'],
        hiddenWith: ['treasury.handover.manage'],
      },
      {
        href: '/treasury/handovers',
        labelKey: 'nav.handovers',
        icon: 'fund',
        permissions: ['treasury.handover.manage', 'treasury.handover.receive'],
        shortcut: 'g s',
      },
    ],
  },

  // --- Customers on WhatsApp, and their remittances ---
  {
    id: 'clients',
    labelKey: 'nav.clients',
    items: [
      {
        // Customers on the private number, answered from the counter or the office.
        href: '/manage/inbox',
        labelKey: 'nav.inbox',
        icon: 'inbox',
        permissions: ['customers.whatsapp'],
      },
      {
        // The remittances taken from WhatsApp, each followed from notice to money paid.
        href: '/manage/remittance-board',
        labelKey: 'nav.remittanceBoard',
        icon: 'track',
        permissions: ['customers.whatsapp'],
        // Taking remittances from WhatsApp, taken away from them by the manager.
        hiddenWith: ['inbox.no:notices'],
        notForInquiry: true,
      },
      {
        // Each customer's own groups on the company number, linked by the staff.
        href: '/manage/customer-groups',
        labelKey: 'nav.customerGroups',
        icon: 'customers',
        permissions: ['customers.whatsapp'],
      },
      {
        // Each country linked to its agent's group: the remittance goes there with a tap.
        href: '/manage/remittance-routes',
        labelKey: 'nav.remittanceRoutes',
        icon: 'routes',
        permissions: ['customers.whatsapp.monitor'],
      },
      {
        // Each country's rates, ways of sending and receiving, and a calculator at the office's prices.
        href: '/counter/remit-info',
        labelKey: 'nav.remitInfo',
        icon: 'countries',
        permissions: ['exchange.remittance.use', 'exchange.rate.view', 'exchange.rate.manage', 'inquiry.desk'],
        matchPrefix: true,
      },
    ],
  },

  // --- The bank, and the wallets money is sent from ---
  {
    id: 'bankDesk',
    labelKey: 'nav.bankDesk',
    items: [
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
        // Each teller's Jawwal Pay wallet: topped up, handed transfers, counted.
        href: '/treasury/ewallets',
        labelKey: 'nav.ewallets',
        icon: 'phoneWallet',
        permissions: ['treasury.handover.manage'],
      },
    ],
  },

  // --- What the USDT window needs from the manager ---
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
        icon: 'deposits',
        permissions: ['usdt.transaction.view'],
      },
      {
        href: '/manage/withdrawals',
        labelKey: 'nav.releases',
        icon: 'release',
        permissions: ['usdt.withdrawal.approve'],
      },
    ],
  },

  // --- Prices, and the drawers behind the machine ---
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
        href: '/manage/rates',
        labelKey: 'nav.rates',
        icon: 'rates',
        permissions: ['exchange.rate.view'],
        shortcut: 'g r',
      },
      {
        href: '/manage/exceptions',
        labelKey: 'nav.exceptions',
        icon: 'exception',
        permissions: ['exchange.priceException.approve'],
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
        icon: 'handover',
        // Not `drawer.view`: a delegate who may move money between two named
        // drawers is given this and nothing else, so the rest of the manager's
        // sidebar stays out of his way.
        permissions: ['exchange.transfer.use'],
      },
      {
        href: '/manage/broker',
        labelKey: 'nav.broker',
        icon: 'broker',
        permissions: ['exchange.drawer.view'],
      },
    ],
  },

  // --- Looking after the tellers ---
  {
    id: 'tellers',
    labelKey: 'nav.tellerDesk',
    items: [
      {
        // The count without a float: each teller against what they traded.
        href: '/treasury/counts',
        labelKey: 'nav.tillCounts',
        icon: 'count',
        permissions: ['treasury.handover.manage'],
      },
      {
        // Internal audit: the daily review, blind counts, each teller's record.
        href: '/treasury/audit',
        labelKey: 'nav.internalAudit',
        icon: 'review',
        permissions: ['treasury.supervise', 'treasury.handover.manage'],
      },
      {
        // The menus the tellers see: the supervisor hides some, and the manager.
        href: '/counter/menus',
        labelKey: 'nav.tellerMenus',
        icon: 'menus',
        permissions: ['treasury.supervise', 'settings.manage'],
      },
      {
        // The prices or a notice to many WhatsApp groups with one press.
        href: '/counter/broadcast',
        labelKey: 'nav.groupBroadcast',
        icon: 'broadcast',
        permissions: ['treasury.supervise', 'settings.manage'],
      },
    ],
  },

  // --- A person's own days, counts and deals ---
  {
    id: 'mine',
    labelKey: 'nav.mine',
    items: [
      {
        // His day sorted by kind — USDT in, USDT out, bought, sold — for
        // counting at the end of it. Always his own.
        href: '/counter/daily-count',
        labelKey: 'nav.dailyCount',
        icon: 'dailyCount',
        permissions: ['exchange.machine.use', 'usdt.counter.use', 'usdt.withdrawal.use'],
      },
      {
        // The machine's days, each its own account, opening to its exchanges.
        href: '/counter/days',
        labelKey: 'nav.workDays',
        icon: 'day',
        permissions: ['exchange.machine.use'],
      },
      {
        // A teller's own counts, once taken. Whoever counts sees them all on
        // the till-count screen instead.
        href: '/counter/my-counts',
        labelKey: 'nav.myCounts',
        icon: 'count',
        permissions: ['exchange.machine.use', 'exchange.transaction.create'],
        hiddenWith: ['treasury.handover.manage'],
      },
      {
        // A teller's notes from the review, to answer.
        href: '/counter/my-reviews',
        labelKey: 'nav.myReviews',
        icon: 'review',
        permissions: ['exchange.machine.use', 'exchange.transaction.create'],
        hiddenWith: ['treasury.supervise', 'treasury.handover.manage'],
      },
      {
        // Each deal of his own, opened to put a name, number or wallet right.
        // The same list a manager has, which shows a teller only his own.
        href: '/manage/transactions',
        labelKey: 'nav.deals',
        icon: 'transactions',
        permissions: ['exchange.transaction.view'],
        // The same page is in the manager's own group, under its fuller name.
        hiddenWith: ['exchange.transaction.viewAll'],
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

  // --- Watching the counter ---
  {
    id: 'oversight',
    labelKey: 'nav.oversight',
    items: [
      {
        href: '/manage/transactions',
        labelKey: 'nav.transactions',
        icon: 'transactions',
        permissions: ['exchange.transaction.viewAll'],
        matchPrefix: true,
        shortcut: 'g t',
      },
      {
        href: '/manage/day',
        labelKey: 'nav.day',
        icon: 'day',
        permissions: ['exchange.day.view'],
      },
      {
        href: '/manage/ledger',
        labelKey: 'nav.ledger',
        icon: 'ledger',
        permissions: ['ledger.view'],
        shortcut: 'g l',
      },
      {
        href: '/manage/reports',
        labelKey: 'nav.reports',
        icon: 'report',
        // Every report carries its own; this is the weakest that can open the
        // screen at all, and the screen then shows only what the person holds.
        permissions: ['ledger.view', 'exchange.transaction.viewAll', 'exchange.drawer.view'],
      },
      {
        href: '/manage/activity',
        labelKey: 'nav.activity',
        icon: 'activity',
        permissions: ['exchange.transaction.viewAll'],
      },
      {
        href: '/manage/tellers',
        labelKey: 'nav.tellers',
        icon: 'rating',
        permissions: ['ledger.view'],
      },
      {
        // What the inquiries desk answered and did, for who watches the conversations.
        href: '/manage/inquiry-log',
        labelKey: 'nav.inquiryLog',
        icon: 'desk',
        permissions: ['customers.whatsapp.monitor'],
        notForInquiry: true,
      },
      {
        href: '/treasury/differences',
        labelKey: 'nav.differences',
        icon: 'difference',
        permissions: ['ledger.view'],
      },
      {
        href: '/manage/audit',
        labelKey: 'nav.audit',
        icon: 'audit',
        permissions: ['audit.view'],
      },
    ],
  },

  // --- People and settings ---
  {
    id: 'admin',
    labelKey: 'nav.administration',
    items: [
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
        icon: 'access',
        permissions: ['users.roles.assign'],
      },
      {
        // What each person sees and does in the customers' WhatsApp.
        href: '/manage/inbox-access',
        labelKey: 'nav.inboxAccess',
        icon: 'inboxAccess',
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
        icon: 'reverse',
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
 * The page a person lands on is the first of these they may open. Kept apart from
 * the menu, so putting the menu in another order moves nobody's first page.
 */
const LANDING = [
  '/inquiry',
  '/counter/menus',
  '/manage/inbox',
  '/bank',
  '/bank-log',
  '/manage/remittance-board',
  '/manage/remittance-routes',
  '/manage/customer-groups',
  '/counter/remittance',
  '/counter/remit-info',
  '/treasury/handovers',
  '/treasury/counts',
  '/treasury/audit',
  '/counter/my-reviews',
  '/treasury/ewallets',
  '/counter/my-wallet',
  '/counter/usdt',
  '/counter/machine',
  '/counter/days',
  '/counter/daily-count',
  '/counter/my-counts',
  '/counter/tiktok',
  '/manage/transactions',
  '/counter/report',
  '/manage/usdt',
  '/manage/binance-deposits',
  '/manage/withdrawals',
  '/manage/machine',
  '/manage/exceptions',
  '/manage/rates',
  '/manage/drawers',
  '/manage/transfers',
  '/manage/broker',
  '/manage/ledger',
  '/manage/tellers',
  '/manage/activity',
  '/manage/inquiry-log',
  '/treasury/differences',
  '/manage/day',
  '/manage/reports',
  '/manage/audit',
  '/manage/staff',
  '/manage/permissions',
  '/manage/inbox-access',
  '/manage/private-bot',
  '/manage/reverse-group',
  '/manage/settings',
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
  const open = new Set(visibleNavigation(permissions).flatMap((section) => section.items.map((item) => item.href)));
  const first = LANDING.find((href) => open.has(href));
  // Everyone can reach their own profile, so it is a landing place that exists
  // even for an account whose role has been emptied.
  return first ?? '/profile';
}

export function isActiveRoute(pathname: string, item: NavItem): boolean {
  if (item.matchPrefix) {
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  }
  return pathname === item.href;
}
