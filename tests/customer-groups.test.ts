// Must precede the service import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameInGroup, nameWords, phoneKey } from '../src/modules/customers/customer-groups.service.ts';

test('a phone is compared by its last nine digits, however it was written', () => {
  assert.equal(phoneKey('0599122744'), '599122744');
  assert.equal(phoneKey('+970 599-122-744'), '599122744');
  assert.equal(phoneKey('972599122744@s.whatsapp.net'.split('@')[0]), '599122744');
  assert.equal(phoneKey('٠٥٩٩١٢٢٧٤٤'), '599122744');
  assert.equal(phoneKey('12345'), null);
  assert.equal(phoneKey(null), null);
});

test("a customer's whole name in the group's name suggests them, hamza and article aside", () => {
  const group = nameWords('مجموعة أحمد الخليلي 💵');
  assert.ok(nameInGroup(group, nameWords('احمد خليلي')));
  assert.ok(nameInGroup(group, nameWords('أحمد الخليلي')));
  assert.ok(!nameInGroup(group, nameWords('أحمد سعيد')));
});

test('one word of a name is never enough to suggest anyone', () => {
  assert.ok(!nameInGroup(nameWords('أحمد'), nameWords('أحمد')));
  assert.ok(!nameInGroup(nameWords('حوالات أحمد'), nameWords('أحمد')));
});
