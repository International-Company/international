// Must precede the module import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { reportWords } from '../src/modules/bank/daily-report.service.ts';

const E8 = 100_000_000n;

/** The evening's report on WhatsApp: the day's totals, then each group that worked. */
describe('the end-of-day report', () => {
  it('gives the totals and each group that worked', () => {
    const words = reportWords(
      '2026-11-29',
      [
        { name: 'بنك الخليل', done: 3, sums: [{ currency: 'ILS', amount: (1500n * E8).toString() }], avgMinutes: 75, late: 1, waiting: 1, waitingSums: [{ currency: 'ILS', amount: (200n * E8).toString() }] },
        { name: 'بنك نابلس', done: 2, sums: [{ currency: 'ILS', amount: (500n * E8).toString() }], avgMinutes: 12, late: 0, waiting: 0, waitingSums: [] },
        { name: 'مجموعة فارغة', done: 0, sums: [], avgMinutes: null, late: 0, waiting: 0, waitingSums: [] },
      ],
      40,
    );
    assert.match(words, /المنفذة: \*5\* \(2,000 ش\)/);
    assert.match(words, /المتأخرة \(أكثر من 40 د\): \*1\*/);
    assert.match(words, /بانتظار التنفيذ: \*1\*/);
    assert.match(words, /بنك الخليل[\s\S]*متوسط التنفيذ: 1 س 15 د[\s\S]*معلقة: 1 — 200 ش/);
    assert.match(words, /بنك نابلس[\s\S]*متوسط التنفيذ: 12 د/);
    assert.doesNotMatch(words, /مجموعة فارغة/);
  });

  it('says so when nothing was forwarded', () => {
    assert.match(reportWords('2026-11-29', [], 40), /لم تُوجَّه حركات/);
  });
});
