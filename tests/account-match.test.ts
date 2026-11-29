// Must precede the module import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isMobile, sentToLinkedAccount } from '../src/modules/bank/account-match.ts';

/**
 * A transfer asked to a phone and sent to the account it is linked to (Bank of
 * Palestine shows the account) is the right receipt; to another phone is not.
 */
describe('a receipt to the account a phone is linked to', () => {
  it('knows a mobile number however it is written', () => {
    for (const value of ['0594607585', '972594607585', '970594607585', '059-460-7585', '٠٥٩٤٦٠٧٥٨٥']) {
      assert.equal(isMobile(value), true, value);
    }
    for (const value of ['0446-2285567', '1234567', '', null]) assert.equal(isMobile(value), false, String(value));
  });

  it('is taken when a phone was asked and an account was shown', () => {
    assert.equal(sentToLinkedAccount('0594607585', '0446 - 2285567'), true);
    assert.equal(sentToLinkedAccount('0594607585', 'PS12PALS000000004462285567'), true);
  });

  it('is not taken to another phone, or when an account was asked', () => {
    assert.equal(sentToLinkedAccount('0594607585', '0599111222'), false);
    assert.equal(sentToLinkedAccount('0446-2285567', '0446-9999999'), false);
    assert.equal(sentToLinkedAccount('0594607585', null), false);
  });
});
