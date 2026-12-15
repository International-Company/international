import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountMessages, accountsInfoText, copyableNumbers, countryInfoText, usdtInfoText } from '../src/modules/whatsapp/customer-info-text';
import { blankMethod, emptyRates } from '../src/modules/remit-info/remit-info';

const M = (n: number) => BigInt(Math.round(n * 1e8));

test('a country: its rates each way, its ways, its notes', () => {
  const rates = emptyRates();
  rates.ILS = { send: '13', receive: '13.5' };
  const western = { ...blankMethod('WESTERN'), name: 'ويسترن يونيون', way: 'SEND' as const, fee: '10', feeCurrency: 'ILS', duration: 'فوري', requirements: 'هوية' };
  const text = countryInfoText({ nameAr: 'مصر', currencyAr: 'جنيه', rates, methods: [western], notes: 'لا تحويل يوم الجمعة' }, ['SEND', 'RECEIVE']);
  assert.match(text, /حوالات مصر/);
  assert.match(text, /الإرسال إلى مصر/);
  assert.match(text, /1 شيكل = 13 جنيه/);
  assert.match(text, /الاستقبال من مصر/);
  assert.match(text, /1 شيكل = 13.5 جنيه/);
  assert.match(text, /ويسترن يونيون — العمولة 10 شيكل · المدة فوري/);
  assert.match(text, /المطلوب: هوية/);
  assert.match(text, /لا تحويل يوم الجمعة/);
});

test('USDT: what the office pays and asks', () => {
  const text = usdtInfoText([{ baseCode: 'USDT', quoteCode: 'ILS', quoteName: 'شيكل', channel: 'CASH', buyRate: M(3.7), sellRate: M(3.75) }]);
  assert.match(text, /نشتري منك: 1 USDT = 3.7 شيكل/);
  assert.match(text, /نبيعك: 1 USDT = 3.75 شيكل/);
  assert.match(usdtInfoText([]), /تواصل معنا/);
});

test('accounts: each with its lines, addresses in monospace', () => {
  const text = accountsInfoText(
    [{ id: 'a', title: 'بنك فلسطين', details: 'الاسم: انترنشونال\nرقم الحساب: 123' }],
    [{ id: 'w', label: 'x', network: 'TRC20 (TRON)', address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' }],
  );
  assert.match(text, /\*بنك فلسطين\*\nالاسم: انترنشونال\nرقم الحساب: 123/);
  assert.match(text, /```TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t```/);
  assert.match(text, /نفس الشبكة/);
});

test('accounts one by one: each number alone in its message, after the one that names it', () => {
  const evm = '0x1111111111111111111111111111111111111111';
  const messages = accountMessages(
    [{ id: 'a', title: 'بنك فلسطين', details: 'الاسم: انترنشونال\nرقم الحساب: 1234567' }],
    [
      { id: 'p', label: 'x', network: 'Binance Pay', address: '123456789' },
      { id: 'b', label: 'x', network: 'BEP20 (BSC)', address: evm },
    ],
  );
  assert.deepEqual(messages.filter((message) => message.copy).map((message) => message.text), ['1234567', '123456789', evm]);
  assert.deepEqual(messages.map((message) => message.copy), [false, true, false, true, false, true]);
  assert.match(messages[0]!.text, /حساباتنا للتحويل[\s\S]*اضغط مطوّلاً[\s\S]*\*بنك فلسطين\*/);
  // The network warning is for networks, not for a Binance ID.
  assert.doesNotMatch(messages[2]!.text, /شبكة/);
  assert.match(messages[4]!.text, /شبكة BEP20 \(BSC\) فقط/);
  assert.deepEqual(accountMessages([], []), []);
});

test('numbers worth copying: whole ones only, without their spaces', () => {
  const iban = 'PS92PALS000000000400123456702';
  assert.deepEqual(copyableNumbers('الاسم: شركة انترنشونال\nرقم الحساب: 1234 5678\nIBAN: PS92 PALS 0000 0000 0400 1234 5670 2'), ['12345678', iban]);
  assert.deepEqual(copyableNumbers(`IBAN ${iban} USD`), [iban]);
  assert.deepEqual(copyableNumbers('جوال باي: ٠٥٩٩١٢٣٤٥٦'), ['0599123456']);
  assert.deepEqual(copyableNumbers('0599123456 / 0568123456'), ['0599123456', '0568123456']);
  assert.deepEqual(copyableNumbers('حساب 1234/567890/001.'), ['1234/567890/001']);
  assert.deepEqual(copyableNumbers('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'), ['TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t']);
  // A mistyped IBAN, an email, a short number: nothing is cut out of them.
  assert.deepEqual(copyableNumbers('IBAN: PS92PALS000000000400123456703'), []);
  assert.deepEqual(copyableNumbers('a1234567@x.com'), []);
  assert.deepEqual(copyableNumbers('فرع 12\nالاسم: أحمد'), []);
});
