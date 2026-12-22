import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hdOriginalId } from '../src/modules/whatsapp/wa-hd.ts';

const child = (associationType: number) => ({
  associatedChildMessage: {
    message: {
      imageMessage: { caption: 'استلام 1000 شيكل' },
      messageContextInfo: { messageAssociation: { associationType, parentMessageKey: { id: 'FIRST' } } },
    },
  },
});

test('the HD copy of a photo or video is the first message', () => {
  assert.equal(hdOriginalId(child(10)), 'FIRST');
  assert.equal(hdOriginalId(child(5)), 'FIRST');
  assert.equal(hdOriginalId(child(19)), 'FIRST');
  assert.equal(
    hdOriginalId({ messageContextInfo: { messageAssociation: { associationType: 10, parentMessageKey: { id: 'FIRST' } } } }),
    'FIRST',
  );
});

test('an ordinary message, or another kind of tie, is itself', () => {
  assert.equal(hdOriginalId({}), null);
  assert.equal(hdOriginalId(null), null);
  assert.equal(hdOriginalId(child(1)), null); // an album's photos are each their own
  assert.equal(hdOriginalId({ messageContextInfo: { messageAssociation: { associationType: 10 } } }), null);
});
