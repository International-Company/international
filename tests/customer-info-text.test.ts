import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountsInfoText, countryInfoText, usdtInfoText } from '../src/modules/whatsapp/customer-info-text';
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
