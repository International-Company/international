// Must precede the service import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isOwnDecryptFailure, isParkedContactsSync, isSignalNoise } from '../src/modules/whatsapp/signal-noise.ts';

describe('what is kept out of the log', () => {
  it('takes the encryption library’s own lines, including those that print keys', () => {
    for (const line of [
      'Session error:Error: Bad MAC',
      'Failed to decrypt message with any known session...',
      'Closing session:',
      'Removing old closed session:',
    ]) {
      assert.equal(isSignalNoise(line), true, line);
    }
  });

  it('leaves everything else, and a line that only mentions it', () => {
    assert.equal(isSignalNoise('{"level":"error","message":"Could not announce a deal"}'), false);
    assert.equal(isSignalNoise('A note about Session error: in passing'), false);
    assert.equal(isSignalNoise({ message: 'Session error:' }), false);
  });

  it('hides a failure to read one’s own message, never a customer’s', () => {
    const message = 'failed to decrypt message';
    assert.equal(isOwnDecryptFailure({ key: { fromMe: true } }, message), true);
    assert.equal(isOwnDecryptFailure({ key: { fromMe: false } }, message), false);
    assert.equal(isOwnDecryptFailure({ key: { fromMe: true } }, 'something else'), false);
    assert.equal(isOwnDecryptFailure(null, message), false);
  });

  it('leaves out the parked contacts sync, and only that', () => {
    const line = 'critical_unblock_low blocked on missing key from v19, parking after 2 attempts';
    assert.equal(isParkedContactsSync({ name: 'critical_unblock_low', attempt: 2 }, line), true);
    assert.equal(isParkedContactsSync({ name: 'regular', attempt: 2 }, 'regular blocked on missing key from v11, parking after 2 attempts'), false);
    assert.equal(isParkedContactsSync({ name: 'critical_unblock_low' }, 'Could not forward a message to the group'), false);
  });
});
