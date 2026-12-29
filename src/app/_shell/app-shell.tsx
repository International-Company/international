'use client';

import { useCallback, useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { shownPhone } from '@/lib/veiled-phone';
import { PhotoLinks } from './photo-links';
import { usePathname, useRouter } from 'next/navigation';
import {
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  Keyboard,
  Languages,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Search,
  Sun,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { useTheme } from '@/ui/theme/provider';
import { Badge, Button } from '@/ui/primitives';
import { DropdownMenu, MenuItem, MenuLabel, MenuSeparator, useToast } from '@/ui/overlay';
import { cn, initials } from '@/ui/utils';
import { BRAND } from './brand';
import { DayChip } from './day-chip';
import { hiddenFor, isActiveRoute, visibleNavigation, type NavItem } from './navigation';
import { NAV_ICONS } from './icons';
import { CommandPalette } from './command-palette';
import { ShortcutHelp, useShortcuts } from './shortcuts';
import { UpdateChip } from '../update-watcher';
import { MarketBar } from './market-bar';
import { useCountsWaiting } from './counts-waiting';
import { useInboxUnread } from './inbox-unread';
import { UsdtArrivalAlert } from './usdt-arrivals';
import { GroupDoneAlert } from './group-done';
import { AuditPrompt } from './audit-prompt';

/**
 * The application shell.
 *
 * A fixed sidebar and a compact top bar, sized for people who spend all day in
 * one window: the sidebar collapses to icons to reclaim horizontal space for
 * tables, and every destination is also reachable without touching the mouse.
 */

export interface ShellUser {
  id: string;
  fullNameEn: string;
  fullNameAr: string;
  jobTitleEn: string | null;
  jobTitleAr: string | null;
  username: string;
  branchNameEn: string | null;
  branchNameAr: string | null;
  permissions: string[];
  roles: { key: string; nameEn: string; nameAr: string }[];
}

export function AppShell({
  user,
  children,
}: {
  user: ShellUser;
  children: React.ReactNode;
}) {
  const { t, locale, ln, toggleLocale, isRtl } = useLocale();
  const { theme, setTheme, resolvedTheme } = useTheme();
  const pathname = usePathname();
  const router = useRouter();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  /** Put away altogether on a computer, the page given its whole width; a tab at the edge brings it back. */
  const [tucked, setTucked] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const sections = visibleNavigation(user.permissions);
  /** The groups this person folded away, on this device. */
  const [folded, setFolded] = useState<string[]>([]);
  // A handful of pages is read at a glance: headings over them would only be in the way.
  const grouped = sections.reduce((sum, section) => sum + section.items.length, 0) > 6;
  const fold = (id: string) => {
    const next = folded.includes(id) ? folded.filter((entry) => entry !== id) : [...folded, id];
    setFolded(next);
    try {
      localStorage.setItem('ifms.sidebarFolded', JSON.stringify(next));
    } catch {
      // Not remembered: this visit still keeps it.
    }
  };
  // Customers waiting on WhatsApp, beside the inbox on every page.
  const { toast } = useToast();
  const countsWaiting = useCountsWaiting(user.permissions.includes('treasury.handover.manage'));
  const unread = useInboxUnread(user.permissions.includes('customers.whatsapp'), (late) =>
    toast({
      tone: 'warning',
      title: late.length === 1 ? t('inbox.monitor.toast') : t('inbox.monitor.toastMany', { count: late.length }),
      description: late
        .slice(0, 3)
        .map((entry) => entry.name ?? shownPhone(entry.phone) ?? '—')
        .join('، '),
      duration: 12_000,
    }),
  );

  // Restore the sidebar width preference — it is a per-device choice, so it
  // lives in localStorage rather than on the user profile.
  useEffect(() => {
    setCollapsed(localStorage.getItem('ifms.sidebar') === 'collapsed');
    setTucked(localStorage.getItem('ifms.sidebarTucked') === '1');
    try {
      const kept: unknown = JSON.parse(localStorage.getItem('ifms.sidebarFolded') ?? '[]');
      if (Array.isArray(kept)) setFolded(kept.filter((id): id is string => typeof id === 'string'));
    } catch {
      // Unreadable: every group is open.
    }
  }, []);

  const tuck = useCallback((next: boolean) => {
    setTucked(next);
    try {
      localStorage.setItem('ifms.sidebarTucked', next ? '1' : '0');
    } catch {
      // Not remembered: this visit still keeps it.
    }
  }, []);

  /*
   * On a phone the open menu is swiped back to its edge with a finger, as
   * messaging apps let it be: a sideways stroke toward the edge it came from
   * closes it; an up-and-down one is left to scroll.
   */
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (event: React.TouchEvent) => {
    const touch = event.touches[0];
    swipe.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
  };
  const onTouchEnd = (event: React.TouchEvent) => {
    const start = swipe.current;
    const touch = event.changedTouches[0];
    swipe.current = null;
    if (!start || !touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const towardEdge = isRtl ? dx > 0 : dx < 0;
    if (towardEdge && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) setMobileOpen(false);
  };

  const toggleCollapsed = useCallback(() => {
    setCollapsed((current) => {
      const next = !current;
      localStorage.setItem('ifms.sidebar', next ? 'collapsed' : 'expanded');
      return next;
    });
  }, []);

  // Navigating on mobile should always close the drawer behind you.
  useEffect(() => setMobileOpen(false), [pathname]);

  useShortcuts({
    onSearch: () => setPaletteOpen(true),
    onHelp: () => setHelpOpen((current) => !current),
    onToggleTheme: () => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark'),
    onToggleLanguage: toggleLocale,
    onNavigate: (href) => router.push(href),
    permissions: user.permissions,
  });

  const signOut = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  };

  const displayName = locale === 'ar' ? user.fullNameAr : user.fullNameEn;
  const jobTitle = ln(user as unknown as Record<string, unknown>, 'jobTitle');
  const branchName = ln(user as unknown as Record<string, unknown>, 'branchName');

  const CollapseIcon = isRtl
    ? collapsed
      ? ChevronsLeft
      : ChevronsRight
    : collapsed
      ? ChevronsRight
      : ChevronsLeft;

  return (
    <div className="no-copy-shell flex min-h-screen bg-canvas">
      <PhotoLinks />
      {/*
        Above everything, including the sidebar. Its height is fixed at 2rem and
        the three things beneath it are offset by exactly that — the sidebar
        starts below it, the content is padded past it, and the sticky header
        parks under it rather than over it.
      */}
      <MarketBar />

      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-x-0 bottom-0 top-8 z-30 bg-[var(--overlay)] lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden
        />
      )}

      {/* ---------------------------------------------------------------- */}
      {/* Sidebar                                                          */}
      {/* ---------------------------------------------------------------- */}
      <aside
        className={cn(
          'fixed bottom-0 top-8 z-40 flex-col border-e border-border-base bg-surface',
          'transition-[width] duration-200 ease-out',
          collapsed ? 'w-16' : 'w-60',
          'start-0',
          // Closed on a phone means removed, not parked off-screen. A fixed
          // element translated past the edge still counts towards the page's
          // scrollable width — and `overflow: clip` on an ancestor cannot
          // reclaim it, because a fixed element's containing block is the
          // viewport. The result was a page that could be dragged sideways to
          // reveal a menu that was supposed to be shut.
          mobileOpen ? 'flex animate-in' : cn('hidden', !tucked && 'lg:flex'),
        )}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        <div className="flex h-14 items-center gap-2.5 border-b border-border-base px-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- the emblem
              is a fixed-size, hashed asset; the image pipeline would add a
              round trip and a layout shift for no benefit. */}
          <img
            src={BRAND.logoSmall}
            alt=""
            width={32}
            height={32}
            className="size-8 shrink-0 rounded-full"
          />
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-content">{t('app.name')}</p>
            </div>
          )}
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="ms-auto rounded p-1 text-content-tertiary hover:bg-surface-hover lg:hidden"
            aria-label={t('common.close')}
          >
            <X className="size-4" />
          </button>
          {!collapsed && (
            <button
              type="button"
              onClick={() => tuck(true)}
              className="ms-auto hidden size-7 place-items-center rounded-lg text-content-tertiary ring-1 ring-border-subtle transition hover:bg-surface-hover hover:text-content lg:grid"
              aria-label={t('nav.tuck')}
              title={t('nav.tuck')}
            >
              <ChevronsRight className="size-4 rtl:rotate-0 ltr:rotate-180" />
            </button>
          )}
        </div>

        {/*
          Under the brand, where the eye lands first: the counter has to be
          opened before any tool in the building will record anything, and this
          is the only place every person passes on the way to their work.
        */}
        <DayChip collapsed={collapsed} />

        <nav
          className={cn('flex-1 overflow-y-auto overscroll-contain px-2 py-3', grouped && !collapsed ? 'space-y-3' : 'space-y-0.5')}
          aria-label={t('nav.operations')}
        >
          {sections.map((section, index) => {
            const heading = grouped && !collapsed;
            const closed = heading && folded.includes(section.id);
            // Folded, a group still shows the page being looked at.
            const items = closed ? section.items.filter((item) => isActiveRoute(pathname, item)) : section.items;
            const holds = (href: string) => section.items.some((item) => item.href === href);
            const waiting =
              closed && items.length === 0
                ? (holds('/manage/inbox') ? unread : 0) + (holds('/treasury/counts') ? countsWaiting : 0)
                : 0;
            return (
              <div key={section.id} className={cn(collapsed && grouped && index > 0 && 'mt-2 border-t border-border-subtle pt-2')}>
                {heading && (
                  <button
                    type="button"
                    onClick={() => fold(section.id)}
                    aria-expanded={!closed}
                    className="group flex w-full items-center gap-2 rounded-[var(--radius-control)] px-2 py-1.5 text-start text-xs font-semibold text-content-tertiary transition-colors hover:text-content max-lg:min-h-10"
                  >
                    <span className="min-w-0 flex-1 truncate">{t(section.labelKey)}</span>
                    {waiting > 0 && <span className="size-2 shrink-0 rounded-full bg-success" />}
                    <ChevronDown className={cn('size-3.5 shrink-0 transition-transform', closed && 'ltr:-rotate-90 rtl:rotate-90')} />
                  </button>
                )}
                {items.length > 0 && (
                  <ul className="space-y-0.5">
                    {items.map((item) => (
                      <li key={item.href}>
                        <NavLink
                          item={item}
                          active={isActiveRoute(pathname, item)}
                          collapsed={collapsed}
                          label={t(item.labelKey)}
                          count={item.href === '/manage/inbox' ? unread : item.href === '/treasury/counts' ? countsWaiting : 0}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </nav>

        <div className="border-t border-border-base p-2">
          <button
            type="button"
            onClick={toggleCollapsed}
            className={cn(
              'hidden w-full items-center gap-2 rounded-[var(--radius-control)] px-2 py-1.5',
              'text-xs text-content-secondary transition-colors hover:bg-surface-hover hover:text-content lg:flex',
              collapsed && 'justify-center',
            )}
          >
            <CollapseIcon className="size-4 shrink-0" />
            {!collapsed && <span>{t('common.close')}</span>}
          </button>
        </div>
      </aside>

      {/* ---------------------------------------------------------------- */}
      {/* Main column                                                      */}
      {/* ---------------------------------------------------------------- */}
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col pt-8 transition-[padding] duration-200',
          tucked ? 'lg:ps-0' : collapsed ? 'lg:ps-16' : 'lg:ps-60',
        )}
      >
        {tucked && (
          <button
            type="button"
            onClick={() => tuck(false)}
            className="fixed start-0 top-1/2 z-40 hidden h-16 w-5 -translate-y-1/2 place-items-center rounded-e-xl bg-primary text-white shadow-lg transition-[width] hover:w-7 lg:grid"
            aria-label={t('nav.untuck')}
            title={t('nav.untuck')}
          >
            <ChevronsLeft className="size-3.5 rtl:rotate-0 ltr:rotate-180" />
          </button>
        )}
        <header className="sticky top-8 z-20 flex h-14 items-center gap-2 border-b border-border-base bg-surface/95 px-3 backdrop-blur sm:px-4">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="relative rounded p-2 text-content-secondary hover:bg-surface-hover lg:hidden"
            aria-label={t('nav.operations')}
          >
            <Menu className="size-5" />
            {unread + countsWaiting > 0 && (
              <span className="absolute end-1 top-1 size-2.5 rounded-full bg-success ring-2 ring-surface" />
            )}
          </button>

          {/* Global search opens the command palette */}
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className={cn(
              // `min-w-0` is load-bearing: a flex item will not shrink below
              // its content's intrinsic width without it, so on a narrow phone
              // this button kept its natural size and pushed the action buttons
              // beyond the right edge, making the whole page scroll sideways.
              'flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-control)] px-3 sm:max-w-md',
              'border border-border-base bg-surface-sunken text-sm text-content-tertiary',
              'transition-colors hover:bg-surface-hover',
            )}
          >
            <Search className="size-4 shrink-0" />
            <span className="truncate">{t('search.placeholder')}</span>
            <kbd className="ms-auto hidden shrink-0 rounded border border-border-base bg-surface px-1.5 py-0.5 font-mono text-[10px] text-content-tertiary sm:inline">
              Ctrl K
            </kbd>
          </button>

          <div className="ms-auto flex shrink-0 items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleLocale}
              title={t('settings.language')}
              aria-label={t('settings.language')}
            >
              <Languages className="size-4" />
            </Button>

            {/*
              Nothing on the days there is no new build. When there is one, it
              is the only coloured thing in a row of grey icons — noticed
              without standing in front of anything.
            */}
            <UpdateChip />

            <DropdownMenu
              trigger={(props) => (
                <Button variant="ghost" size="icon" title={t('settings.theme')} {...props}>
                  {resolvedTheme === 'dark' ? <Moon className="size-4" /> : <Sun className="size-4" />}
                </Button>
              )}
            >
              {(close) => (
                <>
                  <MenuLabel>{t('settings.theme')}</MenuLabel>
                  <MenuItem
                    icon={<Sun />}
                    onClick={() => {
                      setTheme('light');
                      close();
                    }}
                  >
                    {t('settings.themeLight')}
                    {theme === 'light' && ' ✓'}
                  </MenuItem>
                  <MenuItem
                    icon={<Moon />}
                    onClick={() => {
                      setTheme('dark');
                      close();
                    }}
                  >
                    {t('settings.themeDark')}
                    {theme === 'dark' && ' ✓'}
                  </MenuItem>
                  <MenuItem
                    icon={<Monitor />}
                    onClick={() => {
                      setTheme('system');
                      close();
                    }}
                  >
                    {t('settings.themeSystem')}
                    {theme === 'system' && ' ✓'}
                  </MenuItem>
                </>
              )}
            </DropdownMenu>

            <DropdownMenu
              trigger={(props) => (
                <button
                  type="button"
                  className="ms-1 flex items-center gap-2 rounded-[var(--radius-control)] px-1.5 py-1 transition-colors hover:bg-surface-hover"
                  {...props}
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-[11px] font-semibold text-primary-text">
                    {initials(displayName)}
                  </span>
                  <span className="hidden min-w-0 text-start sm:block">
                    <span className="block truncate text-xs font-medium text-content">
                      {displayName}
                    </span>
                    <span className="block truncate text-[10px] text-content-tertiary">
                      {jobTitle || branchName}
                    </span>
                  </span>
                </button>
              )}
            >
              {(close) => (
                <>
                  <div className="px-3 py-2">
                    <p className="text-sm font-medium text-content">{displayName}</p>
                    <p className="text-xs text-content-tertiary">{user.username}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {user.roles.map((role) => (
                        <Badge key={role.key} tone="primary">
                          {locale === 'ar' ? role.nameAr : role.nameEn}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <MenuSeparator />
                  <MenuItem
                    icon={<UserIcon />}
                    onClick={() => {
                      close();
                      router.push('/profile');
                    }}
                  >
                    {t('nav.profile')}
                  </MenuItem>
                  <MenuItem
                    icon={<Keyboard />}
                    shortcut="?"
                    onClick={() => {
                      close();
                      setHelpOpen(true);
                    }}
                  >
                    {t('shortcuts.title')}
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem icon={<LogOut />} tone="danger" onClick={signOut}>
                    {t('nav.signOut')}
                  </MenuItem>
                </>
              )}
            </DropdownMenu>
          </div>
        </header>

        <main className="flex-1 px-3 py-4 sm:px-5 sm:py-6">
          <div className="mx-auto w-full max-w-[100rem]">
            {/* A page the supervisor hid from this teller: reached by its address, it is still not theirs. */}
            {hiddenFor(pathname, user.permissions) ? (
              <div className="mx-auto mt-16 max-w-md rounded-2xl bg-surface p-8 text-center ring-1 ring-border-subtle">
                <p className="text-lg font-semibold text-content">{t('nav.hiddenTitle')}</p>
                <p className="mt-2 text-sm text-content-secondary">{t('nav.hiddenBody')}</p>
              </div>
            ) : (
              children
            )}
          </div>
        </main>
      </div>

      {/* Only for whoever is given the alerts: the counter's own screen still lists every arrival. */}
      {/* A surprise count over the screen, and review notes waiting for an answer: for whoever works a counter. */}
      <AuditPrompt
        enabled={user.permissions.includes('exchange.machine.use') || user.permissions.includes('exchange.transaction.create')}
      />
      <UsdtArrivalAlert
        enabled={user.permissions.includes('usdt.counter.use') && user.permissions.includes('usdt.arrivals.alert')}
      />
      {/* A transfer passed on to a group and carried out there: told to the bank desk on any page. */}
      <GroupDoneAlert enabled={user.permissions.includes('exchange.transfer.confirm') || user.permissions.includes('bank.execute')} />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        permissions={user.permissions}
      />
      <ShortcutHelp
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        permissions={user.permissions}
      />
    </div>
  );
}

function NavLink({
  item,
  active,
  collapsed,
  label,
  count = 0,
}: {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  label: string;
  /** Something waiting there, shown as a number beside it. */
  count?: number;
}) {
  const Icon = NAV_ICONS[item.icon];

  return (
    <Link
      href={item.href}
      title={collapsed ? label : undefined}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'relative flex min-h-9 items-center gap-3 rounded-[var(--radius-control)] px-2.5 text-sm transition-colors max-lg:min-h-11',
        active
          ? 'bg-primary-subtle font-semibold text-primary-text before:absolute before:inset-y-2 before:start-0 before:w-[3px] before:rounded-full before:bg-primary'
          : 'text-content-secondary hover:bg-surface-hover hover:text-content',
        collapsed && 'justify-center px-0',
      )}
    >
      <span className="relative shrink-0">
        <Icon className="size-[18px]" />
        {collapsed && count > 0 && (
          <span className="absolute -end-1.5 -top-1.5 size-2.5 rounded-full bg-success ring-2 ring-surface" />
        )}
      </span>
      {!collapsed && <span className="min-w-0 flex-1 truncate">{label}</span>}
      {!collapsed && count > 0 && (
        <span className="inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-success px-1.5 text-[11px] font-bold leading-5 text-white tabular-nums">
          {count > 99 ? '99+' : count}
        </span>
      )}
    </Link>
  );
}
