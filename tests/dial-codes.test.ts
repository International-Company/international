import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { countryOfNumber, DIAL_CODES, flagOf, internationalNumber } from '../src/modules/remit-info/dial-codes.ts';
import { WORLD } from '../src/modules/remit-info/world.ts';

/** A number written with its country: the whole of it, international. */

describe('a number with its country', () => {
  it('takes the local zero off and puts the code on', () => {
    assert.equal(internationalNumber('PS', '0599 123 456'), '+970599123456');
    assert.equal(internationalNumber('IL', '052-123-4567'), '+972521234567');
    assert.equal(internationalNumber('JO', '791234567'), '+962791234567');
  });

  it('keeps one written whole as it was written', () => {
    assert.equal(internationalNumber('PS', '+972 52 123 4567'), '+972521234567');
    assert.equal(internationalNumber('PS', '00962791234567'), '+962791234567');
  });

  it('is nothing while nothing is typed', () => {
    assert.equal(internationalNumber('PS', ''), '');
  });
});

describe('the country a whole number belongs to', () => {
  it('is the longest code it starts with', () => {
    assert.equal(countryOfNumber('970599123456'), 'PS');
    assert.equal(countryOfNumber('972521234567'), 'IL');
    assert.equal(countryOfNumber('201001234567'), 'EG');
    assert.equal(countryOfNumber('905321234567'), 'TR');
  });

  it('is the commoner one for a shared code', () => {
    assert.equal(countryOfNumber('12025550123'), 'US');
    assert.equal(countryOfNumber('79161234567'), 'RU');
  });
});

describe('the list of codes', () => {
  it('has a code for every country of the world list', () => {
    assert.deepEqual(WORLD.filter((row) => !DIAL_CODES[row.code]).map((row) => row.code), []);
  });

  it('draws a flag from the two letters', () => {
    assert.equal(flagOf('ps'), '🇵🇸');
  });
});
