import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  countryFromText,
  DEFAULT_ASK_COUNTRY,
  DEFAULT_RECEIVED,
  parseIntake,
  noteReference,
  referenceKey,
} from '../src/modules/whatsapp/remittance-intake';

const COUNTRIES = ['تركيا', 'مصر', 'السعودية', 'الإمارات', 'ألمانيا', 'الولايات المتحدة'];

test('nothing chosen at first: no number takes notices in by itself', () => {
  const set = parseIntake({});
  assert.deepEqual(set.numbers, []);
  assert.equal(set.received, DEFAULT_RECEIVED);
  assert.equal(set.askCountry, DEFAULT_ASK_COUNTRY);
  assert.deepEqual(parseIntake(null).numbers, []);
});

test('the chosen numbers are kept once each, empty words fall back', () => {
  const set = parseIntake({ numbers: ['a', 'a', 'b', 5, ''], received: '  ', askCountry: 'من وين؟' });
  assert.deepEqual(set.numbers, ['a', 'b']);
  assert.equal(set.received, DEFAULT_RECEIVED);
  assert.equal(set.askCountry, 'من وين؟');
});

test('a country answered alone, with «من», «ال» or another spelling', () => {
  assert.equal(countryFromText('تركيا', COUNTRIES), 'تركيا');
  assert.equal(countryFromText('من تركيا', COUNTRIES), 'تركيا');
  assert.equal(countryFromText('السعوديه', COUNTRIES), 'السعودية');
  assert.equal(countryFromText('سعودية', COUNTRIES), 'السعودية');
  assert.equal(countryFromText('من الامارات 🙏', COUNTRIES), 'الإمارات');
  assert.equal(countryFromText('المانيا', COUNTRIES), 'ألمانيا');
  assert.equal(countryFromText('من الولايات المتحدة', COUNTRIES), 'الولايات المتحدة');
});

test('no country, or two different ones, is not an answer', () => {
  assert.equal(countryFromText('شكرا', COUNTRIES), null);
  assert.equal(countryFromText('تركيا او مصر', COUNTRIES), null);
  assert.equal(countryFromText('', COUNTRIES), null);
  // A word that merely contains a country's letters is not it.
  assert.equal(countryFromText('مصروف', COUNTRIES), null);
});

test('a remittance number compared by its digits alone', () => {
  assert.equal(referenceKey('MTCN: 123-456-7890'), 'MTCN1234567890');
  assert.ok(referenceKey('🤖 استقبال تلقائي · رقم الحوالة: 123 456 7890').includes(referenceKey('1234567890')));
});

test('the remittance number read back out of a note, from the bot and the teller numbers alike', () => {
  assert.equal(noteReference('🤖 البوت #R-AB12C · الاستلام: بال باي 0599 · رقم الحوالة: 123-456-7890'), '123-456-7890');
  assert.equal(noteReference('🤖 استقبال تلقائي · رقم الحوالة: MTCN 99887766'), 'MTCN 99887766');
  assert.equal(noteReference('رقم الحوالة: 111 · ناقص: الاسم'), '111');
  assert.equal(noteReference('ملاحظة عادية'), '');
  assert.equal(noteReference(null), '');
  // Two notices with the same number however it was written are one remittance.
  assert.equal(referenceKey(noteReference('رقم الحوالة: 123-456-7890')), referenceKey('1234567890'));
});
