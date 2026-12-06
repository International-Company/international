import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readStatementWord } from '../src/modules/treasury/statement-word';

test('reads a statement asked for', () => {
  assert.equal(readStatementWord('مطابقة'), 'today');
  assert.equal(readStatementWord('المطابقه'), 'today');
  assert.equal(readStatementWord(' *مطابقة* '), 'today');
  assert.equal(readStatementWord('مطابقة اليوم'), 'today');
  assert.equal(readStatementWord('مطابقة امس'), 'yesterday');
  assert.equal(readStatementWord('مطابقة أمس'), 'yesterday');
  assert.equal(readStatementWord('مطابقة اسبوع'), 'week');
  assert.equal(readStatementWord('مطابقة الأسبوع'), 'week');
});

test('leaves a sentence that only mentions one alone', () => {
  for (const text of ['ارسل المطابقة لو سمحت', 'المطابقة غلط', 'مطابقة 500', '', null]) {
    assert.equal(readStatementWord(text), null, String(text));
  }
});
