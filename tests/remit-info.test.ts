import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMoney } from '@/core/money/money';
import {
  blankMethod,
  cleanMethods,
  cleanRates,
  convert,
  emptyRates,
  inverseOf,
  quote,
  quoteText,
  upsideDown,
  type Rates,
} from '@/modules/remit-info/remit-info';
import { foldSearch, matchesSearch, worldCountry, WORLD } from '@/modules/remit-info/world';

const m = (v: string) => parseMoney(v);

function egypt(): Rates {
  const rates = emptyRates();
  rates.ILS = { send: '13', receive: '13.5' };
  rates.USD = { send: '48', receive: '49' };
  return rates;
}

test('sending, typed in shekels: the beneficiary gets it at the send rate, fee on top', () => {
  const method = { ...blankMethod('WESTERN'), fee: '10', feeCurrency: 'ILS' };
  const q = quote({ rates: egypt(), method, direction: 'SEND', base: 'ILS', amount: m('100'), side: 'BASE' })!;
  assert.equal(q.localAmount, m('1300'));
  assert.equal(q.fee, m('10'));
  assert.equal(q.total, m('110'));
});

test('sending, typed in the country currency: the shekels are rounded up so the beneficiary is not short', () => {
  const q = quote({ rates: egypt(), method: null, direction: 'SEND', base: 'ILS', amount: m('1000'), side: 'LOCAL' })!;
  // 1000 / 13 = 76.923… → 76.93
  assert.equal(q.baseAmount, m('76.93'));
  assert.equal(q.total, m('76.93'));
});

test('receiving: the notice is worth its sum at the receive rate, rounded down, less the fee', () => {
  const method = { ...blankMethod('MONEYGRAM'), feeKind: 'PERCENT' as const, fee: '2' };
  const q = quote({ rates: egypt(), method, direction: 'RECEIVE', base: 'ILS', amount: m('1000'), side: 'LOCAL' })!;
  // 1000 / 13.5 = 74.074… → 74.07; 2% = 1.4814 → 1.49
  assert.equal(q.baseAmount, m('74.07'));
  assert.equal(q.fee, m('1.49'));
  assert.equal(q.total, m('72.58'));
});

test('a flat fee in dollars reads in shekels through the country currency', () => {
  // 5 USD × 48 = 240 EGP; 240 / 13 = 18.46…
  const fee = convert(m('5'), 'USD', 'ILS', egypt(), 'SEND')!;
  assert.equal(fee / 1_000_000n, m('18.46') / 1_000_000n);
  const method = { ...blankMethod('RIA'), fee: '5', feeCurrency: 'USD' };
  const q = quote({ rates: egypt(), method, direction: 'SEND', base: 'ILS', amount: m('100'), side: 'BASE' })!;
  assert.equal(q.fee, m('18.47'));
});

test('a fee in a currency not priced is not charged, and says so', () => {
  const method = { ...blankMethod('RIA'), fee: '5', feeCurrency: 'EUR' };
  const q = quote({ rates: egypt(), method, direction: 'SEND', base: 'ILS', amount: m('100'), side: 'BASE' })!;
  assert.equal(q.fee, 0n);
  assert.ok(q.warnings.some((w) => w.includes('غير مسعّرة')));
});

test('limits are checked in their own currency', () => {
  const method = { ...blankMethod('WESTERN'), min: '500', max: '2000', limitCurrency: 'LOCAL' };
  const low = quote({ rates: egypt(), method, direction: 'SEND', base: 'ILS', amount: m('10'), side: 'BASE' })!;
  assert.ok(low.warnings.some((w) => w.includes('الأدنى')));
  const high = quote({ rates: egypt(), method, direction: 'SEND', base: 'ILS', amount: m('1000'), side: 'BASE' })!;
  assert.ok(high.warnings.some((w) => w.includes('الأعلى')));
  const fine = quote({ rates: egypt(), method, direction: 'SEND', base: 'ILS', amount: m('100'), side: 'BASE' })!;
  assert.equal(fine.warnings.length, 0);
});

test('no quote without a rate that way round', () => {
  assert.equal(quote({ rates: egypt(), method: null, direction: 'SEND', base: 'JOD', amount: m('100'), side: 'BASE' }), null);
});

test('rates are kept as typed with digits made plain; junk dropped', () => {
  const rates = cleanRates({ ILS: { send: '١٣٫٥', receive: 'abc' }, XXX: { send: '1' } });
  assert.deepEqual(rates.ILS, { send: '13.5', receive: '' });
  assert.equal('XXX' in rates, false);
});

test('methods: unnamed custom ones dropped, absurd percent cleared, duplicate ids renewed', () => {
  const methods = cleanMethods([
    { id: 'a', kind: 'WESTERN', feeKind: 'PERCENT', fee: '150' },
    { id: 'a', kind: 'OTHER', name: '' },
    { id: 'a', kind: 'OTHER', name: 'هوالة' },
  ]);
  assert.equal(methods.length, 2);
  assert.equal(methods[0]!.fee, '');
  assert.notEqual(methods[0]!.id, methods[1]!.id);
});

test('upside-down rates and inverses', () => {
  assert.equal(upsideDown({ send: '14', receive: '13' }), true);
  assert.equal(upsideDown({ send: '13', receive: '14' }), false);
  assert.equal(inverseOf('4'), '0.25');
});

test('the customer text has no rate', () => {
  const q = quote({ rates: egypt(), method: null, direction: 'SEND', base: 'ILS', amount: m('100'), side: 'BASE' })!;
  const text = quoteText(q, { nameAr: 'مصر', currencyAr: 'جنيه مصري' }, null);
  assert.ok(text.includes('1,300'));
  assert.ok(!text.includes('13 '));
});

test('search finds a country by any of its names', () => {
  const egyptRow = worldCountry('eg')!;
  assert.ok(matchesSearch('مصر', egyptRow));
  assert.ok(matchesSearch('egy', egyptRow));
  assert.ok(matchesSearch('جنيه', egyptRow));
  assert.ok(matchesSearch('EGP', egyptRow));
  assert.ok(matchesSearch('الامارات', worldCountry('AE')!));
  assert.ok(matchesSearch('امارات', worldCountry('AE')!));
  assert.equal(foldSearch('السعودية'), 'سعوديه');
  assert.equal(new Set(WORLD.map((row) => row.code)).size, WORLD.length);
});

test('search ranks the name itself first, and every listed country has a region', async () => {
  const { searchRank, regionOf, REGIONS } = await import('@/modules/remit-info/world');
  const rank = (q: string, code: string) => searchRank(q, worldCountry(code)!);
  assert.ok(rank('مص', 'EG') > rank('مص', 'BH'));
  assert.ok(rank('مصر', 'EG') > rank('مصر', 'SA'));
  assert.ok(rank('ليرة', 'TR') > 0 && rank('ليرة', 'EG') === 0);
  assert.ok(rank('germ', 'DE') > 0);
  for (const row of WORLD) assert.ok(REGIONS.includes(regionOf(row.code)));
  assert.equal(regionOf('EG'), 'ARAB');
  assert.equal(regionOf('DE'), 'EUROPE');
});

test('a leading «ال» however short still finds the country on the way', () => {
  for (const q of ['ال', 'الا', 'الام', 'امار', 'الإمارات']) assert.ok(matchesSearch(q, worldCountry('AE')!), q);
  assert.ok(matchesSearch('السع', worldCountry('SA')!));
  assert.equal(matchesSearch('مصر', worldCountry('AE')!), false);
});

test('a short fragment does not bring in every country', () => {
  const found = WORLD.filter((row) => matchesSearch('الا', row)).map((row) => row.code);
  assert.ok(found.includes('AE'));
  for (const code of ['US', 'DE', 'EG', 'SA']) assert.ok(!found.includes(code), code);
});

test('a figure too large for money is no figure, never a crash', async () => {
  const { figure } = await import('@/modules/remit-info/remit-info');
  assert.equal(figure('100000000000'), null);
  assert.equal(figure('999999999999'), null);
  assert.equal(figure('99999999999'), null);
  assert.equal(figure('9999999999')!, m('9999999999'));
  assert.deepEqual(cleanRates({ ILS: { send: '999999999999', receive: '5' } }).ILS, { send: '', receive: '5' });
});

test('a comma typed as the decimal point is read as one; before three digits it groups', async () => {
  const { figure } = await import('@/modules/remit-info/remit-info');
  assert.equal(figure('3,75'), m('3.75'));
  assert.equal(figure('0,7'), m('0.7'));
  assert.equal(figure('1,000'), m('1000'));
  assert.equal(figure('12,345,678'), m('12345678'));
  assert.deepEqual(cleanRates({ ILS: { send: '0,71', receive: '' } }).ILS.send, '0.71');
});

test('the country\'s own currency counts one for one for fees and limits', async () => {
  const { ratesFor } = await import('@/modules/remit-info/remit-info');
  const rates = emptyRates();
  rates.ILS = { send: '0.2', receive: '0.21' };
  const jordan = ratesFor(rates, 'JOD');
  const method = { ...blankMethod('WESTERN'), fee: '2', feeCurrency: 'JOD', max: '100', limitCurrency: 'JOD' };
  const q = quote({ rates: jordan, method, direction: 'SEND', base: 'ILS', amount: m('1000'), side: 'BASE' })!;
  // 2 JOD / 0.2 = 10 shekels; 1000 shekels = 200 JOD, over the 100 JOD limit.
  assert.equal(q.fee, m('10'));
  assert.ok(q.warnings.some((w) => w.includes('الأعلى')));
  assert.ok(!q.warnings.some((w) => w.includes('غير مسعّرة')));
});

test('a tiny inverse still shows', () => {
  assert.notEqual(inverseOf('500000'), '0');
  assert.equal(inverseOf('500000'), '0.000002');
});
