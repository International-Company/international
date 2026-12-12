import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterMessage, isChatStatus, snippetAround, waitingSinceOf } from '../src/modules/whatsapp/chat-status';

const at = new Date('2026-12-12T10:00:00Z');
const earlier = new Date('2026-12-12T09:50:00Z');

test('a customer writing starts the wait', () => {
  assert.deepEqual(afterMessage({ status: 'OPEN', waitingSince: null }, { fromMe: false, group: false, at }), { waitingSince: at });
});

test('a second customer message keeps the first wait', () => {
  assert.deepEqual(afterMessage({ status: 'OPEN', waitingSince: earlier }, { fromMe: false, group: false, at }), {});
});

test('a customer writing to a done or pending conversation opens it again', () => {
  assert.deepEqual(afterMessage({ status: 'DONE', waitingSince: null }, { fromMe: false, group: false, at }), {
    status: 'OPEN',
    waitingSince: at,
  });
  assert.equal(afterMessage({ status: 'PENDING', waitingSince: null }, { fromMe: false, group: false, at }).status, 'OPEN');
});

test('an answer from the number ends the wait and keeps the status', () => {
  assert.deepEqual(afterMessage({ status: 'PENDING', waitingSince: earlier }, { fromMe: true, group: false, at }), { waitingSince: null });
  assert.deepEqual(afterMessage({ status: 'OPEN', waitingSince: null }, { fromMe: true, group: false, at }), {});
});

test('a group changes nothing', () => {
  assert.deepEqual(afterMessage({ status: 'DONE', waitingSince: null }, { fromMe: false, group: true, at }), {});
});

test('the wait shown: kept, else the last word, and none once answered', () => {
  assert.equal(waitingSinceOf({ waitingSince: earlier, awaiting: true, lastMessageAt: at }), earlier);
  assert.equal(waitingSinceOf({ waitingSince: null, awaiting: true, lastMessageAt: at }), at);
  assert.equal(waitingSinceOf({ waitingSince: earlier, awaiting: false, lastMessageAt: at }), null);
});

test('only the three statuses are taken', () => {
  assert.ok(isChatStatus('PENDING'));
  assert.ok(!isChatStatus('CLOSED'));
  assert.ok(!isChatStatus(undefined));
});

test('a long message is cut around the word found', () => {
  const text = `${'أ'.repeat(100)} الحوالة 5000 ${'ب'.repeat(100)}`;
  const cut = snippetAround(text, '5000', 10);
  assert.ok(cut.includes('5000'));
  assert.ok(cut.startsWith('…') && cut.endsWith('…'));
  assert.equal(snippetAround('short text', 'text'), 'short text');
  assert.equal(snippetAround('Hello World', 'world'), 'Hello World');
});
