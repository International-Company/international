import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressGroups, checkAddress } from '../src/modules/usdt/address-check';

test('a TRON address is whole, or caught with a letter wrong', () => {
  assert.equal(checkAddress('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t')?.status, 'ok');
  assert.equal(checkAddress('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t')?.network, 'TRON');
  assert.equal(checkAddress('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj7t')?.status, 'bad');
  assert.equal(checkAddress(' TR7NHqjeKQxGTCi8q8\nZY4pL8otSzgjLj6t ')?.address, 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t');
});

test('an EVM address: checksum agreed, broken, or none carried', () => {
  assert.equal(checkAddress('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed')?.status, 'ok');
  assert.equal(checkAddress('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD')?.status, 'bad');
  assert.equal(checkAddress('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed')?.status, 'unchecked');
  assert.equal(checkAddress('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed')?.label, 'BEP20 / ERC20');
});

test('anything else is named for what it looks like', () => {
  assert.equal(checkAddress('hello there')?.network, 'UNKNOWN');
  assert.equal(checkAddress(''), null);
  assert.deepEqual(addressGroups('TR7NHqjeKQ'), ['TR7N', 'Hqje', 'KQ']);
  assert.deepEqual(addressGroups('0x5aAeb6053F'), ['0x5aAe', 'b605', '3F']);
});
