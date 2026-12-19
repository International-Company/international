// Must precede the service import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { it, mock } from 'node:test';
import { prisma } from '../src/core/db/prisma.ts';
import { companyNumberDown, linkOf, startLink } from '../src/modules/whatsapp/teller-whatsapp.service.ts';

/** An attempt that never answers is given up on and begun again, not left "connecting" for good. */
it('a company number stuck connecting is tried again by itself', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let asked = 0;
  const stub = {
    // The database never answers: the attempt neither opens nor closes.
    findUnique: () => {
      asked += 1;
      return new Promise(() => undefined);
    },
  };
  Object.defineProperty(prisma, 'whatsappAuth', { value: stub, configurable: true });
  void startLink('office');
  await Promise.resolve();
  assert.equal(asked, 1);
  assert.equal((await linkOf('office')).status, 'CONNECTING');

  mock.timers.tick(89_000);
  assert.equal(asked, 1, 'an attempt is given its time');
  mock.timers.tick(2_000);
  assert.equal(asked, 2, 'then begun again');
  mock.timers.tick(91_000);
  assert.equal(asked, 3, 'and again, while it stays stuck');

  assert.equal(companyNumberDown(10), null);
  mock.timers.tick(10 * 60_000);
  assert.ok((companyNumberDown(10) ?? 0) >= 10, 'and told as down to a watcher');
  mock.timers.reset();
});
