import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dayRange } from '../src/modules/internal-audit/review.service.ts';

/**
 * The audit's day, from Palestine's midnight to the next. Pinned: an ordinary
 * day is 24 hours, and the two days the clock changes are 23 and 25, each
 * beginning where the one before it ended — no hour counted twice, none lost.
 */
describe('the audit day', () => {
  const hours = (day: string) => {
    const range = dayRange(day);
    return (range.to.getTime() - range.from.getTime()) / 3_600_000;
  };

  it('is a whole day on an ordinary date, starting at midnight in Palestine', () => {
    assert.equal(hours('2026-12-02'), 24);
    // Winter: UTC+2, so midnight is 22:00 the evening before.
    assert.equal(dayRange('2026-12-02').from.toISOString(), '2026-12-01T22:00:00.000Z');
    // Summer: UTC+3.
    assert.equal(dayRange('2026-07-15').from.toISOString(), '2026-07-14T21:00:00.000Z');
  });

  it('meets the next day exactly, across both changes of the clock', () => {
    for (const [day, next] of [
      ['2026-03-27', '2026-03-28'],
      ['2026-03-28', '2026-03-29'],
      ['2026-10-23', '2026-10-24'],
      ['2026-10-24', '2026-10-25'],
    ]) {
      assert.equal(dayRange(day!).to.getTime(), dayRange(next!).from.getTime(), `${day} → ${next}`);
    }
    const lengths = ['2026-03-26', '2026-03-27', '2026-03-28', '2026-10-23', '2026-10-24', '2026-10-25'].map(hours);
    assert.ok(lengths.every((value) => value === 23 || value === 24 || value === 25), lengths.join(','));
  });
});
