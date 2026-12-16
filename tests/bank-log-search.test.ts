import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { logRowFits, readLogQuery, steadyPart, typedSum, type LogRow } from '../src/lib/bank-log-search.ts';

const sum = (value: number) => BigInt(Math.round(value * 100)) * 1_000_000n;
const row = (over: Partial<LogRow> = {}): LogRow => ({
  names: ['أحمد محمد زيادة', 'بنك فلسطين'],
  accounts: ['+970591234567'],
  reference: 'TXN-20261216-00012',
  amount: sum(2000),
  currency: 'ILS',
  ...over,
});
const fits = (typed: string, over?: Partial<LogRow>) => logRowFits(row(over), readLogQuery(typed));

describe('searching the bank log', () => {
  it('finds a name in any spelling, any order, with the middle one left out', () => {
    for (const typed of ['احمد', 'زياده احمد', 'احمد زيادة', 'أحمد فلسطين', 'الزيادة']) assert.equal(fits(typed), true, typed);
    for (const typed of ['خالد', 'احمد خالد']) assert.equal(fits(typed), false, typed);
  });

  it('finds a phone however it was written', () => {
    for (const typed of ['0591234567', '059 123 4567', '+970591234567', '00970591234567', '٠٥٩١٢٣٤٥٦٧', '4567', '059-123']) {
      assert.equal(fits(typed), true, typed);
    }
    assert.equal(fits('0591234568'), false);
  });

  it('finds an account written with spaces, and typed with or without them', () => {
    const iban = { accounts: ['PS92 PALS 0000 1234'] };
    for (const typed of ['PS92PALS00001234', 'ps92 pals 0000 1234', '00001234']) assert.equal(fits(typed, iban), true, typed);
  });

  it('finds a sum, alone or beside a name or its currency', () => {
    for (const typed of ['2000', '2,000', '٢٠٠٠', '2000.00', 'احمد 2000', '2000 احمد', '2000 شيكل', '2000₪', '2000شيكل']) {
      assert.equal(fits(typed), true, typed);
    }
    for (const typed of ['2500', 'احمد 2500', 'خالد 2000', '2000 دولار']) assert.equal(fits(typed), false, typed);
  });

  it('reads a few digits as a sum or a deal number, not as a piece of an account', () => {
    assert.equal(fits('12'), true);
    assert.equal(fits('500', { amount: sum(500) }), true);
    assert.equal(fits('123'), false);
  });

  it('does not take a sum for a piece of an account that holds it by chance', () => {
    const iban = { accounts: ['PS92PALS000020004321'], amount: sum(1500) };
    assert.equal(fits('2000', iban), false);
    assert.equal(fits('4321', iban), true);
    assert.equal(fits('4321 شيكل', iban), false);
    assert.equal(fits('0591', { amount: sum(1500) }), true);
  });

  it('does not take a phone or an account for a sum: the database cannot be asked for one so large', () => {
    assert.equal(typedSum('970591234567'), null);
    assert.equal(typedSum('059 123 4567'), 591_234_567n * 100_000_000n);
  });

  it('finds a transfer by the number the bank printed on its receipt', () => {
    const codes = ['2923307366772', 'FT25350XK9'];
    for (const typed of ['2923307366772', '٢٩٢٣٣٠٧٣٦٦٧٧٢', '7366772', '6772', 'ft25350xk9', 'FT25350']) {
      assert.equal(fits(typed, { codes }), true, typed);
    }
    assert.equal(fits('2923307366999', { codes }), false);
    // A short number inside it is chance, not this transfer.
    assert.equal(fits('3307', { codes }), false);
    assert.equal(fits('2923307366772', {}), false);
  });

  it('gives the database only letters written one way', () => {
    assert.equal(steadyPart('احمد'), 'حمد');
    assert.equal(steadyPart('الخليلي'), 'خل');
    assert.equal(steadyPart('هاي'), null);
    assert.equal(typedSum('1,740.5'), 174_050_000_000n);
  });
});
