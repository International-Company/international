import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRules, REFUSAL_WORDS } from '../src/modules/bank/group-watch-rules';

test('each group keeps its own times; empty or nonsense means never by itself', () => {
  const rules = parseRules({
    'a@g.us': { askAfter: 20, alertAfter: 45, replyInGroup: true },
    'b@g.us': { askAfter: '', alertAfter: 0, paused: true },
    'c@g.us': { askAfter: 99999 },
    'not-a-group': { askAfter: 10 },
  });
  assert.deepEqual(rules['a@g.us'], { askAfter: 20, alertAfter: 45, replyInGroup: true, paused: false });
  assert.deepEqual(rules['b@g.us'], { askAfter: null, alertAfter: null, replyInGroup: false, paused: true });
  assert.equal(rules['c@g.us']?.askAfter, null);
  assert.equal(rules['not-a-group'], undefined);
  assert.deepEqual(parseRules(null), {});
  assert.deepEqual(parseRules([]), {});
});

test('what is said in a group about a refused receipt never names an account or a sum', () => {
  for (const words of Object.values(REFUSAL_WORDS)) {
    assert.doesNotMatch(words, /[0-9٠-٩]/);
  }
});
