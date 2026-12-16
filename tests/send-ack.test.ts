import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ackOf, HeardAcks, refusalOf, wasRefused } from '../src/modules/whatsapp/send-ack.ts';

describe('what WhatsApp says of a message it was handed', () => {
  it('is taken without an error, and refused with one', () => {
    assert.equal(ackOf({}), 2);
    assert.equal(ackOf(undefined), 2);
    assert.equal(ackOf({ error: '463' }), -463);
    assert.equal(ackOf({ error: 'not-a-code' }), -1);
    assert.equal(wasRefused(-463), true);
    for (const ack of [null, undefined, 1, 2, 4]) assert.equal(wasRefused(ack), false);
  });

  it('says why when it is known', () => {
    assert.deepEqual([-463, -479, -500, -1].map(refusalOf), ['restricted', 'stale', 'other', 'other']);
  });

  it('remembers the latest answers and no more', () => {
    const heard = new HeardAcks(2);
    heard.put('a', 2);
    heard.put('b', -463);
    heard.put('c', 2);
    assert.equal(heard.take('a'), undefined);
    assert.equal(heard.take('b'), -463);
    assert.equal(heard.take('c'), 2);
  });
});
