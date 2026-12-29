'use client';

import { useEffect, useState } from 'react';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { describeFailure } from '@/lib/failure';
import { Button } from '@/ui/primitives';
import { Dialog, useToast } from '@/ui/overlay';
import { CustomerPicker, type CustomerHit } from '@/ui/customer-picker';

export interface GroupCustomer {
  id: string;
  code: string;
  fullNameAr: string;
  fullNameEn: string;
  phone: string | null;
}

/**
 * Giving a group of the company number to a customer, or taking it back: from
 * the group's conversation and from the page of groups alike.
 */
export function LinkCustomerDialog({
  open,
  onClose,
  chatId,
  groupName,
  current,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  chatId: string;
  groupName: string;
  current: GroupCustomer | null;
  onSaved: (customer: GroupCustomer | null) => void;
}) {
  const { t } = useLocale();
  const toast = useToast();
  const [picked, setPicked] = useState<CustomerHit | null>(current);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setPicked(current);
  }, [open, current]);

  const save = async (customer: CustomerHit | null) => {
    setBusy(true);
    try {
      if (customer) {
        if (current && current.id !== customer.id) {
          await api.delete(`/api/customers/groups?chatId=${encodeURIComponent(chatId)}`);
        }
        const answer = await api.post<{ customer: GroupCustomer }>('/api/customers/groups', { chatId, customerId: customer.id });
        toast.success(t('customerGroups.saved'));
        onSaved(answer.customer);
      } else {
        await api.delete(`/api/customers/groups?chatId=${encodeURIComponent(chatId)}`);
        toast.success(t('customerGroups.removed'));
        onSaved(null);
      }
      onClose();
    } catch (caught) {
      const failure = describeFailure(caught, t as never);
      toast.error(failure.title, failure.body);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('customerGroups.linkTitle')}
      description={groupName}
      footer={
        <div className="flex w-full flex-wrap items-center gap-2">
          {current && (
            <Button type="button" variant="ghost" className="me-auto text-danger" disabled={busy} onClick={() => void save(null)}>
              {t('customerGroups.unlink')}
            </Button>
          )}
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            loading={busy}
            disabled={!picked || picked.id === current?.id}
            onClick={() => void save(picked)}
          >
            {t('customerGroups.save')}
          </Button>
        </div>
      }
    >
      <p className="mb-3 text-sm text-content-secondary">{t('customerGroups.linkHint')}</p>
      <CustomerPicker value={picked} onChange={setPicked} permissions={[]} />
    </Dialog>
  );
}
