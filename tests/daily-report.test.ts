// Must precede the module import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { reportWords } from '../src/modules/bank/daily-report.service.ts';

const E8 = 100_000_000n;

/** The evening's report on WhatsApp: only what each group sent today, and the sum of it. */
describe('the end-of-day report', () => {
  it('gives what each group sent, and the sum', () => {
    const words = reportWords('2026-11-29', [
      { name: 'بنك الخليل', done: 3, sums: [{ currency: 'ILS', amount: (1500n * E8).toString() }], avgMinutes: 75, late: 1, waiting: 1, waitingSums: [{ currency: 'ILS', amount: (200n * E8).toString() }] },
      { name: 'بنك نابلس', done: 2, sums: [{ currency: 'ILS', amount: (500n * E8).toString() }], avgMinutes: 12, late: 0, waiting: 0, waitingSums: [] },
      { name: 'مجموعة فارغة', done: 0, sums: [], avgMinutes: null, late: 0, waiting: 2, waitingSums: [{ currency: 'ILS', amount: (100n * E8).toString() }] },
    ]);
    assert.match(words, /بنك الخليل\*: 1,500 ش/);
    assert.match(words, /بنك نابلس\*: 500 ش/);
    assert.match(words, /المجموع: 2,000 ش/);
    assert.doesNotMatch(words, /مجموعة فارغة|متأخر|معلق|متوسط/);
  });

  it('says so when nothing was sent', () => {
    assert.match(reportWords('2026-11-29', []), /لم يُنفَّذ شيء اليوم/);
  });
});
