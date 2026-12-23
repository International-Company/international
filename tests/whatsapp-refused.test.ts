import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REFUSED_CODE, refusedWait } from '../src/modules/whatsapp/accounts.ts';

test('a number WhatsApp refused is asked again after 5, 15, then every 30 minutes', () => {
  assert.equal(REFUSED_CODE, 403);
  assert.deepEqual([1, 2, 3, 4, 20].map((tries) => refusedWait(tries) / 60_000), [5, 15, 30, 30, 30]);
  assert.equal(refusedWait(0), 5 * 60_000);
});
