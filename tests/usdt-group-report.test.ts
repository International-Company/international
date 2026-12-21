import test from 'node:test';
import assert from 'node:assert/strict';
import { addressParts } from '../src/lib/address-parts.ts';
import {
  coinFigure,
  DEFAULT_GROUP_REPORT,
  lastPeriod,
  nextReport,
  officeMoment,
  openPeriod,
  parseGroupReport,
  keepAmountsWhole,
  plainText,
  reportText,
  retotal,
} from '../src/modules/usdt/group-report.ts';

const E8 = 100_000_000n;

test('an address is never shown with digits it does not have', () => {
  for (const address of ['196274128', '123456', '123456789012', '1234567890123', 'TXmz8Q4bAAAAAAAAAAAAAAAAAAAAoNya7s']) {
    const { head, middle, tail } = addressParts(address);
    assert.equal(head + middle + tail, address);
  }
});

test('a day runs from one report to the next, winter and summer', () => {
  // Winter is two hours ahead of UTC, summer three.
  assert.equal(officeMoment('2026-12-20', '00:00').toISOString(), '2026-12-19T22:00:00.000Z');
  assert.equal(officeMoment('2026-07-01', '22:30').toISOString(), '2026-07-01T19:30:00.000Z');

  const now = new Date('2026-12-20T10:00:00Z');
  const midnight = lastPeriod(now, '00:00');
  assert.equal(midnight.day, '2026-12-19');
  assert.equal(midnight.from.toISOString(), '2026-12-18T22:00:00.000Z');
  assert.equal(midnight.to.toISOString(), '2026-12-19T22:00:00.000Z');

  const open = openPeriod(now, '00:00');
  assert.equal(open.day, '2026-12-20');
  assert.deepEqual(open.from, midnight.to);
  assert.equal(nextReport(now, '00:00').toISOString(), '2026-12-20T22:00:00.000Z');

  const evening = lastPeriod(now, '22:00');
  assert.equal(evening.day, '2026-12-19');
  assert.equal(evening.to.toISOString(), '2026-12-19T20:00:00.000Z');
  // After the evening's time, that same day is the one that ended.
  assert.equal(lastPeriod(new Date('2026-12-20T20:00:00Z'), '22:00').day, '2026-12-20');
});

test('every day follows the last with no gap, across the clock changes too', () => {
  for (const time of ['00:00', '22:00']) {
    let last = lastPeriod(new Date('2026-01-01T12:00:00Z'), time);
    for (let at = Date.parse('2026-01-02T12:00:00Z'); at < Date.parse('2027-01-01T00:00:00Z'); at += 86_400_000) {
      const period = lastPeriod(new Date(at), time);
      assert.deepEqual(period.from, last.to);
      assert.notEqual(period.day, last.day);
      last = period;
    }
  }
});

test('figures are never rounded', () => {
  assert.equal(coinFigure(1250n * E8), '1,250');
  assert.equal(coinFigure(1_250_000n), '0.0125');
});

const period = lastPeriod(new Date('2026-12-20T10:00:00Z'), '00:00');
const addresses = [
  { label: 'أبو حسن', network: 'TRON', count: 2, coins: [{ coin: 'USDT', amount: 1500n * E8 }] },
  { label: 'باينانس', network: 'BINANCE', count: 2, coins: [{ coin: 'USDT', amount: 250n * E8 }, { coin: 'BNB', amount: E8 / 2n }] },
  { label: 'مكتب البلد', network: 'TRON', count: 0, coins: [] },
];

/** The words alone, without the marks that only set their direction. */
const words = (text: string) => text.replace(/[\u2066\u2069\u200e]/g, '');

test('a long figure stays one left-to-right piece, its digits parted', () => {
  const text = reportText(period, [{ ...addresses[0]!, coins: [{ coin: 'USDT', amount: 147_666_898_900n }] }], DEFAULT_GROUP_REPORT);
  assert.match(text, /\n\u20661,476\.\u200e668989 USDT\u2069\n/);
  assert.match(text, /\*الإجمالي: \u20661,476\.\u200e668989 USDT\u2069\*/);
});

test('each address by its name, then the total', () => {
  const text = words(reportText(period, addresses, DEFAULT_GROUP_REPORT));
  assert.match(text, /السبت 19\/12\/2026/);
  assert.match(text, /\*أبو حسن\* \(TRC20\)\n1,500 USDT\nعدد الاستلامات: 2/);
  assert.match(text, /\*باينانس\* \(Binance\)\n250 USDT \+ 0\.5 BNB/);
  assert.match(text, /\*مكتب البلد\* \(TRC20\)\n0 USDT/);
  assert.match(text, /\*الإجمالي: 1,750 USDT \+ 0\.5 BNB\*\nعدد الاستلامات: 4/);
});

test('what is switched off is left out', () => {
  const text = words(reportText(period, addresses, { showCount: false, showNetwork: false, showEmpty: false }));
  assert.doesNotMatch(text, /عدد الاستلامات|TRC20|مكتب البلد|المبيعات|المتبقي/);
});

test('what was sold comes out of the total, and what is left is said', () => {
  const text = words(reportText(period, addresses, DEFAULT_GROUP_REPORT, { count: 3, usdt: 1000_5n * E8 / 10n }));
  assert.match(text, /\*المبيعات: 1,000\.5 USDT\*\nعدد عمليات البيع: 3/);
  assert.match(text, /\*المتبقي: 749\.5 USDT \+ 0\.5 BNB\*/);
  const over = words(reportText(period, addresses, DEFAULT_GROUP_REPORT, { count: 1, usdt: 2000n * E8 }));
  assert.match(over, /\*المتبقي: -250 USDT \+ 0\.5 BNB\*/);
});

test('a message edited by hand keeps its amounts whole and its dates as typed', () => {
  const typed = '*الإجمالي: 1,400.5 USDT + 0.5 BNB*\r\nالاثنين 21/12/2026 حتى 13:49\n*المتبقي: -20 USDT*  ';
  assert.equal(
    keepAmountsWhole(typed),
    '*الإجمالي: \u20661,400.\u200e5 USDT + 0.\u200e5 BNB\u2069*\nالاثنين 21/12/2026 حتى 13:49\n*المتبقي: \u2066-20 USDT\u2069*',
  );
  const built = reportText(period, addresses, DEFAULT_GROUP_REPORT);
  assert.equal(keepAmountsWhole(plainText(built)), built.trim());
});

test('an edited address changes the total, its count and what is left', () => {
  const built = reportText(period, addresses, DEFAULT_GROUP_REPORT, { count: 2, usdt: 100n * E8 });
  assert.equal(retotal(built), built);
  const edited = built.replace('1,500 USDT', '1,600.25 USDT').replace('عدد الاستلامات: 2\n\n*باينانس', 'عدد الاستلامات: 3\n\n*باينانس');
  const text = words(retotal(edited));
  assert.match(text, /\*الإجمالي: 1,850\.25 USDT \+ 0\.5 BNB\*\nعدد الاستلامات: 5/);
  assert.match(text, /\*المبيعات: 100 USDT\*/);
  assert.match(text, /\*المتبقي: 1,750\.25 USDT \+ 0\.5 BNB\*/);
  const resold = words(retotal(built.replace('المبيعات: \u2066100 USDT', 'المبيعات: \u20662,000 USDT')));
  assert.match(resold, /\*المتبقي: -250 USDT \+ 0\.5 BNB\*/);
  assert.equal(retotal('رسالة بلا خط'), 'رسالة بلا خط');
});

test('it is off until switched on, and unreadable settings are the defaults', () => {
  assert.equal(parseGroupReport({}).enabled, false);
  assert.deepEqual(parseGroupReport({ time: '25:00', excluded: 'x', showCount: 1 }), DEFAULT_GROUP_REPORT);
});
