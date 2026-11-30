import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { matchSpan, typedDigits, wordsMatch } from '../src/lib/arabic-search.ts';

/** Searching as people type: spelt any way, any order, and the match marked where it is. */
describe('searching names and numbers', () => {
  it('finds a name however it is spelt', () => {
    for (const typed of ['احمد', 'أحمد', 'زياده', 'زيادة', 'احمد زيادة', 'زيادة احمد', 'أحم', 'الزيادة']) {
      assert.equal(wordsMatch('أحمد زيادة', typed), true, typed);
    }
    assert.equal(wordsMatch('عبد الرحمن', 'عبدالرحمن'), true);
    assert.equal(wordsMatch('أحمد زيادة', 'محمد'), false);
  });

  it('reads a number typed in either digits', () => {
    assert.equal(typedDigits('٠٥٩٩ ١٢٣'), '0599123');
    assert.equal(typedDigits('0599-123'), '0599123');
    assert.equal(typedDigits('احمد'), '');
  });

  it('marks the match where it is in the original', () => {
    assert.deepEqual(matchSpan('أحمد زيادة', 'احمد'), [0, 4]);
    assert.deepEqual(matchSpan('0480 - 2264951', '2264'), [7, 11]);
    assert.deepEqual(matchSpan('0599-123-456', '9123'), [3, 8]);
    assert.equal(matchSpan('أحمد', 'خالد'), null);
  });
});
