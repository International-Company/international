import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchGroup } from '../src/modules/whatsapp/route-import';

const groups = [
  { chat: 'a@g.us', name: 'وكيل تركيا - أبو محمد' },
  { chat: 'b@g.us', name: 'حوالات الأردن 🇯🇴' },
  { chat: 'c@g.us', name: 'Egypt Agent' },
];

test('a group written as in WhatsApp, in another spelling, or in part is found', () => {
  assert.equal(matchGroup('وكيل تركيا - ابو محمد', groups)?.group.chat, 'a@g.us');
  assert.equal(matchGroup('حوالات الاردن', groups)?.group.chat, 'b@g.us');
  assert.equal(matchGroup('egypt agent', groups)?.group.chat, 'c@g.us');
  assert.equal(matchGroup('تركيا أبو محمد', groups)?.group.chat, 'a@g.us');
});

test('a name like none of them is left for a person to choose', () => {
  assert.equal(matchGroup('مجموعة السودان', groups), null);
  assert.equal(matchGroup('', groups), null);
});
