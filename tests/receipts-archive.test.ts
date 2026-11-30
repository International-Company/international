// Must precede the module import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { matches, nameMatches, type ArchivedReceipt } from '../src/modules/bank/receipts-archive.service.ts';

/** Finding a receipt by a name as people type it, and by its digits. */
describe('searching the bank receipts', () => {
  it('finds a name however it is spelt', () => {
    const name = 'عبد الرحمن محمد الخليلي';
    for (const typed of ['عبدالرحمن', 'عبد الرحمن', 'الخليلي', 'خليلي', 'خليل', 'محمد عبدالرحمن', 'عبدالرحمان', 'الرحمن']) {
      assert.equal(nameMatches(name, typed), true, typed);
    }
    assert.equal(nameMatches('فاطمة الزهراء', 'فاطمه'), true);
    assert.equal(nameMatches('أسامة', 'اسامه'), true);
    assert.equal(nameMatches('مصطفى', 'مصطفي'), true);
    assert.equal(nameMatches('Ahmad Ziyada', 'ahmad'), true);
  });

  it('does not find a different name', () => {
    assert.equal(nameMatches('عبد الرحمن محمد', 'خالد'), false);
    assert.equal(nameMatches('سامي', 'سامر محمد'), false);
  });

  const item: ArchivedReceipt = {
    id: 'r',
    kind: 'request',
    category: 'request',
    refId: 'x',
    at: '2026-11-30T10:00:00.000Z',
    url: '',
    thumb: '',
    fromGroup: true,
    sent: true,
    transfer: { reference: 'TXN-20261130-00012', name: 'فاطمة محمد عوض', account: '0446-2285567', amount: '340', currency: 'ILS', bank: 'بنك فلسطين' },
    origin: { type: null, by: 'وسيم ابو الاعور', group: 'تحويلات بنك' },
    read: { amount: '340', account: '0446-2285567', reference: '420069515' },
  };

  it('finds by sum, account, numbers and any name on it', () => {
    for (const typed of ['340', '٣٤٠', '2285567', '5567', '420069515', 'TXN-20261130-00012', 'فاطمه', 'وسيم', 'الاعور', 'بنك فلسطين']) {
      assert.equal(matches(item, typed), true, typed);
    }
    for (const typed of ['341', '9999', 'خالد']) {
      assert.equal(matches(item, typed), false, typed);
    }
  });
});
