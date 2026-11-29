// Must precede the module import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { asksAfterTransfer } from '../src/modules/whatsapp/transfer-status.ts';

/**
 * «وين حوالتي؟» is answered by the bot on its own, so what counts as asking
 * after a transfer is pinned: a question about one is; a customer saying they
 * paid, or talking of something else, is not.
 */
describe('a customer asking after their transfer', () => {
  it('is heard in the ways it is asked', () => {
    for (const text of [
      'وين حوالتي',
      'وين الحوالة؟',
      'شو صار بالحوالة',
      'متى توصل الحوالة',
      'لسا ما وصلت الفلوس',
      'وصلت الحوالة؟',
      'تم التحويل؟',
      'ما نزلت المصاري لهلا',
      'امتى بتحولو المبلغ',
    ]) {
      assert.equal(asksAfterTransfer(text), true, text);
    }
  });

  it('is not heard in what only looks like it', () => {
    for (const text of [
      'تم التحويل',
      'حولت المبلغ',
      'مرحبا',
      'كم سعر الدولار؟',
      'شكرا وصلت',
      'وين مكانكم؟',
      '',
    ]) {
      assert.equal(asksAfterTransfer(text), false, text);
    }
  });
});
