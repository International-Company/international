import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CANCEL,
  CASH,
  cardCaption,
  methodMenu,
  missingOf,
  nextStep,
  notAnAnswer,
  parseBotRemittance,
  readAccount,
  readMethod,
  readName,
} from '../src/modules/whatsapp/bot-remittance.ts';

/**
 * The private number's bot taking a remittance in. Pinned: off until set, the
 * questions in their order and only those owed, the answers read, and the card.
 */

const WAYS = ['بال باي', 'جوال باي', 'بنك فلسطين'];
const empty = { name: null, country: null, method: null, account: null };

describe('the bot taking a remittance in', () => {
  it('is off until the office turns it on', () => {
    const set = parseBotRemittance({});
    assert.equal(set.enabled, false);
    assert.equal(set.autoSend, false);
    assert.equal(set.group, null);
    assert.equal(parseBotRemittance({ enabled: 'yes' }).enabled, false);
  });

  it('asks only what is owed, in order', () => {
    assert.equal(nextStep(empty), 'NAME');
    assert.equal(nextStep({ ...empty, name: 'أحمد علي' }), 'COUNTRY');
    // The photo showed the country: it is not asked.
    assert.equal(nextStep({ ...empty, name: 'أحمد علي', country: 'تركيا' }), 'METHOD');
    assert.equal(nextStep({ ...empty, name: 'أحمد علي', country: 'تركيا', method: 'بال باي' }), 'ACCOUNT');
    // In notes: no account to ask for.
    assert.equal(nextStep({ ...empty, name: 'أحمد علي', country: 'تركيا', method: CASH }), 'DONE');
    assert.equal(nextStep({ name: 'أحمد علي', country: 'تركيا', method: 'بال باي', account: '0599123456' }), 'DONE');
  });

  it('numbers the ways to be paid, notes first', () => {
    const menu = methodMenu(WAYS);
    assert.ok(menu.includes('1) نقداً من المكتب'));
    assert.ok(menu.includes('2) بال باي'));
    assert.ok(menu.includes('4) بنك فلسطين'));
  });

  it('reads the way chosen by its number or its name', () => {
    assert.equal(readMethod('1', WAYS), CASH);
    assert.equal(readMethod('١', WAYS), CASH);
    assert.equal(readMethod('2', WAYS), 'بال باي');
    assert.equal(readMethod('٣', WAYS), 'جوال باي');
    assert.equal(readMethod('9', WAYS), null);
    assert.equal(readMethod('كاش', WAYS), CASH);
    assert.equal(readMethod('بالباي', WAYS), null);
    assert.equal(readMethod('بال باي', WAYS), 'بال باي');
    assert.equal(readMethod('على بنك فلسطين', WAYS), 'بنك فلسطين');
    // Two ways named: neither is guessed.
    assert.equal(readMethod('باي', WAYS), null);
  });

  it('reads a full name, an account, and a word to stop', () => {
    assert.equal(readName('أحمد محمد علي'), 'أحمد محمد علي');
    assert.equal(readName('أحمد'), null);
    assert.equal(readName('123'), null);
    assert.equal(readAccount('0599-123-456'), '0599-123-456');
    assert.equal(readAccount('نعم'), null);
    assert.ok(CANCEL.test('الغاء'));
    assert.ok(!CANCEL.test('الغاء الحوالة رجاء'));
  });

  it('says what the customer left unsaid', () => {
    assert.deepEqual(missingOf(empty), ['NAME', 'COUNTRY', 'METHOD']);
    assert.deepEqual(missingOf({ ...empty, name: 'أ ب', country: 'مصر', method: 'بال باي' }), ['ACCOUNT']);
    assert.deepEqual(missingOf({ ...empty, name: 'أ ب', country: 'مصر', method: CASH }), []);
  });

  it('writes the card for the requests group', () => {
    const card = cardCaption({
      number: '#R-ABCDE',
      country: 'تركيا',
      network: 'ويسترن',
      amount: '500 USD',
      reference: '1234567890',
      name: 'أحمد محمد علي',
      phone: '970599123456',
      method: 'بال باي',
      account: '0599123456',
      missing: [],
    });
    assert.ok(card.startsWith('📥 حوالة واردة #R-ABCDE'));
    assert.ok(card.includes('🌍 تركيا · ويسترن · 500 USD'));
    assert.ok(card.includes('💳 الاستلام: بال باي — 0599123456'));
    assert.ok(!card.includes('⚠️'));
    const short = cardCaption({ number: '#R-1', country: null, network: null, amount: null, reference: null, name: null, phone: null, method: CASH, account: null, missing: ['الاسم'] });
    assert.ok(short.includes('💳 الاستلام: نقداً من المكتب'));
    assert.ok(short.includes('⚠️ لم يُكمل الزبون: الاسم'));
  });

  it('leaves a question or a thanks to the bot, and never takes it for a name', () => {
    assert.equal(notAnAnswer('كم سعر الدولار؟'), true);
    assert.equal(notAnAnswer('كم سعر الدولار'), true);
    assert.equal(notAnAnswer('تمام شكرا'), true);
    assert.equal(notAnAnswer('السلام عليكم'), true);
    assert.equal(notAnAnswer('أحمد محمد علي'), false);
    assert.equal(notAnAnswer('تركيا'), false);
    assert.equal(notAnAnswer('2'), false);
    assert.equal(readName('تمام شكرا'), null);
    assert.equal(readName('شكرا جزيلا'), null);
    assert.equal(readName('سامي عودة'), 'سامي عودة');
  });
});
