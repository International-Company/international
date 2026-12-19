'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { History } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { formatTime } from '@/i18n/format';
import {
  dropDraft,
  latestDraft,
  readDraft,
  sweepDrafts,
  writeDraft,
  type DraftPhotos,
  type DraftStore,
} from '@/lib/drafts';
import { Alert, Button } from './primitives';

const Owner = createContext<string | null>(null);

/** Null where the browser keeps nothing. */
function deviceStore(): DraftStore | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Whose drafts these are. Wraps the application, once somebody is signed in. */
export function DraftOwner({ id, children }: { id: string; children: ReactNode }) {
  useEffect(() => {
    const store = deviceStore();
    if (store) sweepDrafts(store);
  }, []);
  return <Owner.Provider value={id}>{children}</Owner.Provider>;
}

export interface Restored {
  at: number;
  sending: boolean;
  photoMissing: boolean;
}

/**
 * Keeps a form's unrecorded work, and gives it back when the form is opened again.
 *
 * `form` names the draft; null while the form is closed. `empty` is true when
 * nothing worth keeping is typed, and the draft goes with it. `clear` is called
 * once the work is recorded, together with emptying or closing the form.
 */
export function useDraft<V extends object>({
  form,
  values,
  photos = {},
  empty,
  sending = false,
  restore,
}: {
  form: string | null;
  values: V;
  photos?: DraftPhotos;
  empty: boolean;
  sending?: boolean;
  restore: (values: Partial<V>, photos: DraftPhotos) => void;
}): { restored: Restored | null; clear: () => void } {
  const owner = useContext(Owner);
  /** The form whose draft was looked for: nothing is written before that, or the blank form would erase it. */
  const [opened, setOpened] = useState<string | null>(null);
  const [restored, setRestored] = useState<Restored | null>(null);
  const latestRestore = useRef(restore);
  latestRestore.current = restore;
  /** What the device holds. */
  const written = useRef<{ text: string; photos: DraftPhotos } | null>(null);
  /** Just given back: what is on screen is what is held, so its time stays the time it was typed. */
  const justRestored = useRef(false);

  useEffect(() => {
    written.current = null;
    justRestored.current = false;
    setRestored(null);
    setOpened(form);
    const store = deviceStore();
    if (!form || !owner || !store) return;
    const draft = readDraft<Partial<V>>(store, owner, form);
    if (!draft) return;
    justRestored.current = true;
    latestRestore.current(draft.values, draft.photos);
    setRestored({ at: draft.at, sending: draft.sending, photoMissing: draft.photoMissing });
  }, [form, owner]);

  // Every render, and cheap when nothing changed: the words are compared as text, the photos by identity.
  useEffect(() => {
    const store = deviceStore();
    if (!form || opened !== form || !owner || !store) return;
    if (empty) {
      if (written.current || justRestored.current) dropDraft(store, owner, form);
      written.current = null;
      justRestored.current = false;
      if (restored) setRestored(null);
      return;
    }
    const text = JSON.stringify([values, sending]);
    const last = written.current;
    if (justRestored.current) {
      justRestored.current = false;
      written.current = { text, photos };
      return;
    }
    if (last && last.text === text && Object.keys(photos).every((name) => photos[name] === last.photos[name])) {
      return;
    }
    writeDraft(store, owner, form, { values, photos, sending }, last?.photos);
    written.current = { text, photos };
  });

  const clear = useCallback(() => {
    const store = deviceStore();
    if (form && owner && store) dropDraft(store, owner, form);
    written.current = null;
    setRestored(null);
  }, [form, owner]);

  return { restored, clear };
}

/** On a screen of several forms, opens the one left unfinished last. Once, on arrival. */
export function useLatestDraft(forms: string[], onFound: (form: string) => void): void {
  const owner = useContext(Owner);
  const latest = useRef({ forms, onFound });
  latest.current = { forms, onFound };
  useEffect(() => {
    const store = deviceStore();
    if (!owner || !store) return;
    const found = latestDraft(store, owner, latest.current.forms);
    if (found) latest.current.onFound(found);
  }, [owner]);
}

/** Says the form was filled in from before, and offers to start afresh. */
export function DraftNotice({ restored, onClear }: { restored: Restored | null; onClear: () => void }) {
  const { t, locale } = useLocale();
  if (!restored) return null;
  return (
    <Alert
      tone={restored.sending ? 'warning' : 'primary'}
      icon={<History />}
      title={t(restored.sending ? 'draft.sendingTitle' : 'draft.title')}
    >
      <p>
        {t(restored.sending ? 'draft.sendingBody' : 'draft.body', { time: formatTime(restored.at, locale) })}
        {restored.photoMissing && ` ${t('draft.photoMissing')}`}
      </p>
      <Button type="button" size="sm" variant="secondary" className="mt-2" onClick={onClear}>
        {t('draft.clear')}
      </Button>
    </Alert>
  );
}
