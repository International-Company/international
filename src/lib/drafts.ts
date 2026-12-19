/**
 * What somebody typed and has not recorded yet, kept on their own device.
 *
 * Written as it is typed, so closing the app, a phone that puts it away, a
 * reload or signing out loses nothing. Kept under the person's id — two tellers
 * on one computer never see each other's — and only for a working day: figures
 * older than that belong to a customer who has left.
 *
 * Photos are kept apart from the words: they are large, and rewriting them with
 * every key pressed would make typing heavy. When the device has no room for
 * one, the words are kept all the same and the draft says a photo is missing.
 */

const HEAD = 'ifms.draft|';
const PHOTO = 'ifms.draft-photo|';
const VERSION = 1;

/** How long unrecorded work is kept. */
export const DRAFT_LIFE_MS = 12 * 60 * 60 * 1000;

export type DraftPhoto = string | string[] | null;
export type DraftPhotos = Record<string, DraftPhoto>;

/** The part of `localStorage` used, so the rules can be tested without a browser. */
export type DraftStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

export interface Draft<V = Record<string, unknown>> {
  at: number;
  /** It was on its way to the server when the page was left: it may have been recorded. */
  sending: boolean;
  values: V;
  photos: DraftPhotos;
  /** A photo was attached that the device had no room for. */
  photoMissing: boolean;
}

interface Head {
  v: number;
  at: number;
  sending: boolean;
  values: unknown;
  photos: string[];
}

const headKey = (owner: string, form: string) => `${HEAD}${owner}|${form}`;
const photoKey = (owner: string, form: string, name: string) => `${PHOTO}${owner}|${form}|${name}`;

function readHead(store: DraftStore, key: string): Head | null {
  try {
    const head = JSON.parse(store.getItem(key) ?? 'null') as Head | null;
    return head && head.v === VERSION && typeof head.at === 'number' && head.values ? head : null;
  } catch {
    return null;
  }
}

const fresh = (head: Head | null, now: number): head is Head =>
  head !== null && now - head.at < DRAFT_LIFE_MS;

const held = (photo: DraftPhoto | undefined) => (Array.isArray(photo) ? photo.length > 0 : Boolean(photo));

export function readDraft<V>(
  store: DraftStore,
  owner: string,
  form: string,
  now = Date.now(),
): Draft<V> | null {
  const head = readHead(store, headKey(owner, form));
  if (!fresh(head, now)) {
    dropDraft(store, owner, form);
    return null;
  }
  const photos: DraftPhotos = {};
  let photoMissing = false;
  for (const name of head.photos ?? []) {
    try {
      const kept = store.getItem(photoKey(owner, form, name));
      if (kept) photos[name] = JSON.parse(kept) as DraftPhoto;
      else photoMissing = true;
    } catch {
      photoMissing = true;
    }
  }
  return { at: head.at, sending: head.sending === true, values: head.values as V, photos, photoMissing };
}

/**
 * Keeps the draft. `previous` is what was last written of the photos: one that
 * is the very same is left where it is.
 */
export function writeDraft(
  store: DraftStore,
  owner: string,
  form: string,
  draft: { values: unknown; photos: DraftPhotos; sending: boolean },
  previous: DraftPhotos = {},
  now = Date.now(),
): void {
  const head: Head = {
    v: VERSION,
    at: now,
    sending: draft.sending,
    values: draft.values,
    photos: Object.keys(draft.photos).filter((name) => held(draft.photos[name])),
  };
  // The words first: they must not be lost for want of room for a photo.
  try {
    store.setItem(headKey(owner, form), JSON.stringify(head));
  } catch {
    return;
  }
  for (const name of new Set([...Object.keys(previous), ...Object.keys(draft.photos)])) {
    const photo = draft.photos[name];
    if (photo === previous[name]) continue;
    const key = photoKey(owner, form, name);
    try {
      // Never an old photo standing in for a new one there was no room for.
      store.removeItem(key);
      if (held(photo)) store.setItem(key, JSON.stringify(photo));
    } catch {
      // No room: read back as a missing photo.
    }
  }
}

export function dropDraft(store: DraftStore, owner: string, form: string): void {
  const photos = photoKey(owner, form, '');
  for (const key of keysOf(store)) {
    if (key === headKey(owner, form) || key.startsWith(photos)) store.removeItem(key);
  }
}

function keysOf(store: DraftStore): string[] {
  const keys: string[] = [];
  for (let index = 0; index < store.length; index += 1) {
    const key = store.key(index);
    if (key && (key.startsWith(HEAD) || key.startsWith(PHOTO))) keys.push(key);
  }
  return keys;
}

/** Clears everybody's drafts that are past their time, so a customer's details do not stay on the device. */
export function sweepDrafts(store: DraftStore, now = Date.now()): void {
  const keys = keysOf(store);
  const live = new Set(
    keys
      .filter((key) => key.startsWith(HEAD) && fresh(readHead(store, key), now))
      .map((key) => key.slice(HEAD.length)),
  );
  for (const key of keys) {
    const draft = key.startsWith(HEAD) ? key.slice(HEAD.length) : key.slice(PHOTO.length, key.lastIndexOf('|'));
    if (!live.has(draft)) store.removeItem(key);
  }
}

/** Which of these forms was left last, so a screen with several opens on it. */
export function latestDraft(
  store: DraftStore,
  owner: string,
  forms: string[],
  now = Date.now(),
): string | null {
  let best: { form: string; at: number } | null = null;
  for (const form of forms) {
    const head = readHead(store, headKey(owner, form));
    if (fresh(head, now) && (!best || head.at > best.at)) best = { form, at: head.at };
  }
  return best?.form ?? null;
}
