// Must precede the module import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { spellings } from '../src/core/db/search.ts';

/** A word looked for in the database in each of the spellings people mix up. */
describe('the spellings a word is looked for in', () => {
  it('covers a hamza on the first alif, and ة or ه at the end', () => {
    const forms = spellings('اسامه');
    for (const form of ['اسامه', 'اسامة', 'أسامه', 'أسامة', 'إسامة']) assert.ok(forms.includes(form), form);
  });

  it('covers ى or ي at the end, and keeps what was typed', () => {
    assert.ok(spellings('مصطفي').includes('مصطفى'));
    assert.ok(spellings('أحمد').includes('أحمد'));
    assert.ok(spellings('أحمد').includes('احمد'));
  });

  it('stays a handful, and leaves other words alone', () => {
    assert.ok(spellings('اسامه').length <= 12);
    assert.deepEqual(spellings('2264951'), ['2264951']);
  });
});
