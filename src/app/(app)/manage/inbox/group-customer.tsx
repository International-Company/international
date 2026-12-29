'use client';

import { useEffect, useState } from 'react';
import { Contact, Link2 } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { LinkCustomerDialog, type GroupCustomer } from '../customer-groups/link-dialog';

/**
 * Whose group this is, in the group's own header: the customer's name and code,
 * or a button to link one. Pressed, it opens the link to change or undo it.
 */
export function GroupCustomerChip({ chatId, groupName, canLink }: { chatId: string; groupName: string; canLink: boolean }) {
  const { t, ln } = useLocale();
  const [customer, setCustomer] = useState<GroupCustomer | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    setLoaded(false);
    setCustomer(null);
    api
      .get<{ customer: GroupCustomer | null }>(`/api/customers/groups?chatId=${encodeURIComponent(chatId)}`)
      .then((answer) => {
        if (live) setCustomer(answer.customer);
      })
      .catch(() => undefined)
      .finally(() => {
        if (live) setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, [chatId]);

  if (!loaded || (!customer && !canLink)) return null;

  const words = customer ? `${ln(customer, 'fullName')} · ${customer.code}` : t('customerGroups.link');
  return (
    <>
      <button
        type="button"
        disabled={!canLink}
        onClick={() => setOpen(true)}
        title={words}
        aria-label={words}
        className={
          customer
            ? 'inline-flex h-10 max-w-[13rem] shrink-0 items-center gap-1.5 rounded-lg bg-success-subtle px-2.5 text-xs font-bold text-success-text enabled:hover:opacity-90'
            : 'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold text-content-secondary ring-1 ring-border-subtle hover:bg-surface-sunken hover:text-content'
        }
      >
        {customer ? <Contact className="size-4 shrink-0" /> : <Link2 className="size-4 shrink-0" />}
        <span className="hidden truncate sm:inline">{words}</span>
      </button>
      {canLink && (
        <LinkCustomerDialog
          open={open}
          onClose={() => setOpen(false)}
          chatId={chatId}
          groupName={groupName}
          current={customer}
          onSaved={setCustomer}
        />
      )}
    </>
  );
}
