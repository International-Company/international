import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DRAFT_LIFE_MS,
  dropDraft,
  latestDraft,
  readDraft,
  sweepDrafts,
  writeDraft,
  type DraftStore,
} from '../src/lib/drafts.ts';

/** A device with room for values of a given length at most. */
function device(room = Infinity): DraftStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      if (value.length > room) throw new Error('QuotaExceeded');
      map.set(key, value);
    },
    removeItem: (key) => void map.delete(key),
  };
}

const NOW = 1_800_000_000_000;

test('what was typed comes back, to the one who typed it only', () => {
  const store = device();
  writeDraft(store, 'a', 'sale', { values: { amount: '50' }, photos: { slip: 'xx', none: null }, sending: false }, {}, NOW);
  const kept = readDraft<{ amount: string }>(store, 'a', 'sale', NOW + 1000);
  assert.equal(kept?.values.amount, '50');
  assert.deepEqual(kept?.photos, { slip: 'xx' });
  assert.equal(kept?.photoMissing, false);
  assert.equal(readDraft(store, 'b', 'sale', NOW), null);
});

test('recorded work leaves nothing behind, and touches no other form', () => {
  const store = device();
  for (const form of ['sale', 'sale-2']) {
    writeDraft(store, 'a', form, { values: {}, photos: { slip: 'xx' }, sending: false }, {}, NOW);
  }
  dropDraft(store, 'a', 'sale');
  assert.equal(readDraft(store, 'a', 'sale', NOW), null);
  assert.deepEqual(readDraft(store, 'a', 'sale-2', NOW)?.photos, { slip: 'xx' });
});

test('past its time it is neither returned nor kept', () => {
  const store = device();
  writeDraft(store, 'a', 'old', { values: {}, photos: { slip: 'xx' }, sending: false }, {}, NOW - DRAFT_LIFE_MS);
  writeDraft(store, 'b', 'new', { values: {}, photos: { slip: 'yy' }, sending: false }, {}, NOW);
  sweepDrafts(store, NOW);
  assert.equal(store.map.size, 2);
  assert.deepEqual(readDraft(store, 'b', 'new', NOW)?.photos, { slip: 'yy' });
});

test('with no room for a photo the words stay, and an old photo never stands in for it', () => {
  const store = device(200);
  writeDraft(store, 'a', 'sale', { values: { n: 1 }, photos: { slip: 'old' }, sending: false }, {}, NOW);
  writeDraft(store, 'a', 'sale', { values: { n: 2 }, photos: { slip: 'x'.repeat(500) }, sending: false }, { slip: 'old' }, NOW);
  const kept = readDraft<{ n: number }>(store, 'a', 'sale', NOW);
  assert.equal(kept?.values.n, 2);
  assert.equal(kept?.photoMissing, true);
  assert.deepEqual(kept?.photos, {});
});

test('left while being sent is remembered, and the latest form is found', () => {
  const store = device();
  writeDraft(store, 'a', 'one', { values: {}, photos: {}, sending: true }, {}, NOW);
  writeDraft(store, 'a', 'two', { values: {}, photos: {}, sending: false }, {}, NOW + 5);
  assert.equal(readDraft(store, 'a', 'one', NOW)?.sending, true);
  assert.equal(latestDraft(store, 'a', ['one', 'two', 'three'], NOW + 10), 'two');
  assert.equal(latestDraft(store, 'a', ['three'], NOW), null);
});

test('something unreadable on the device is ignored', () => {
  const store = device();
  store.setItem('ifms.draft|a|sale', '{broken');
  assert.equal(readDraft(store, 'a', 'sale', NOW), null);
});
