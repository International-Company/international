import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markFor, parseSentReply, renderDismiss, sentEmoji, wayFor } from '../src/modules/bank/sent-reply.ts';

test('the marks, unset, are what the bot always put', () => {
  const reply = parseSentReply({});
  assert.equal(markFor(reply, 'sent'), '✅');
  assert.equal(markFor(reply, 'receipt'), '👍');
  assert.equal(markFor(reply, 'dismissed'), '❌');
  assert.equal(markFor(reply, 'forwarded'), '❤️');
  assert.equal(markFor(reply, 'inquired'), '❓');
  assert.equal(markFor(reply, 'cancelled'), '❌');
  // A reply under a request taken off is new: off until the office turns it on.
  assert.equal(reply.dismissReply.on, false);
});

test('the one switch for marks still stops the request’s own, and only those', () => {
  const reply = parseSentReply({ marks: false });
  assert.equal(markFor(reply, 'sent'), null);
  assert.equal(markFor(reply, 'receipt'), null);
  assert.equal(markFor(reply, 'dismissed'), null);
  assert.equal(markFor(reply, 'forwarded'), '❤️');
  assert.equal(markFor(reply, 'inquired'), '❓');
});

test('a mark is chosen only from its own list; ❤️ and 👍 are never another’s', () => {
  const reply = parseSentReply({ markSet: { sent: { emoji: '👍' }, dismissed: { emoji: '🚫' }, inquired: { emoji: '❤️' } } });
  assert.equal(markFor(reply, 'sent'), '✅');
  assert.equal(markFor(reply, 'dismissed'), '🚫');
  assert.equal(markFor(reply, 'inquired'), '❓');
});

test('👍 turned off leaves the sent mark on a receipt', () => {
  const reply = parseSentReply({ markSet: { receipt: false, sent: { emoji: '☑️' } } });
  assert.equal(markFor(reply, 'receipt'), '☑️');
  const none = parseSentReply({ markSet: { receipt: false, sent: { on: false } } });
  assert.equal(markFor(none, 'receipt'), null);
});

test('a group of its own way, the others as every group', () => {
  const group = '120363000000000009@g.us';
  const reply = parseSentReply({
    groupWays: {
      [group]: { marks: { dismissed: { on: false }, sent: { emoji: '💯' } }, dismissReply: { on: true, words: 'مرفوض' } },
      'not-a-group': { marks: {} },
    },
  });
  assert.equal(markFor(reply, 'dismissed', group), null);
  assert.equal(markFor(reply, 'dismissed', 'other@g.us'), '❌');
  assert.equal(sentEmoji(reply, group), '💯');
  assert.equal(wayFor(reply, group).dismissReply.on, true);
  assert.deepEqual(Object.keys(reply.groupWays), [group]);
});

test('the words under a request taken off: the reason when given, its line dropped when not', () => {
  const words = '❌ لن يتم تنفيذ هذا الطلب\n{الحساب}\nالسبب: {السبب}';
  assert.equal(
    renderDismiss(words, { account: '0599123456', reason: 'الحساب مغلق' }),
    '❌ لن يتم تنفيذ هذا الطلب\n0599123456\nالسبب: الحساب مغلق',
  );
  assert.equal(renderDismiss(words, { account: '0599123456', reason: '  ' }), '❌ لن يتم تنفيذ هذا الطلب\n0599123456');
  assert.equal(renderDismiss('{السبب}', {}), '❌ لن يتم تنفيذ هذا الطلب');
});
