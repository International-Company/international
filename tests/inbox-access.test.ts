import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inboxMarks, inboxMay, noticesRefused, readChoices, rightsOf } from '../src/core/security/inbox-access.ts';
import { unveilNumbers, veilNumbers } from '../src/core/security/phone-veil.ts';
import { isVeiled, searchable, shownPhone } from '../src/lib/veiled-phone.ts';

const PHONE = '970599123476';

describe('rights in the customers’ WhatsApp', () => {
  it('keeps the numbers from everyone until the manager says otherwise, and nothing else', () => {
    assert.deepEqual(inboxMarks(undefined), ['inbox.no:numbers']);
    assert.deepEqual(inboxMarks({ numbers: true }), []);
  });
  it('hides the numbers from a manager only when chosen, and takes nothing else from them', () => {
    assert.deepEqual(inboxMarks(undefined, true), []);
    assert.deepEqual(inboxMarks({ numbers: false, reply: false, notices: false }, true), ['inbox.no:numbers']);
  });
  it('lets nobody write by any way without the right to answer', () => {
    const marks = inboxMarks({ reply: false });
    for (const right of ['reply', 'media', 'start', 'edit', 'forward'] as const) assert.equal(inboxMay(marks, right), false);
    assert.equal(inboxMay(marks, 'groups'), true);
  });
  it('refuses the remittances taken away, and the inquiries desk until it is allowed them', () => {
    assert.equal(noticesRefused(['exchange.remittance.use']), false);
    assert.equal(noticesRefused(['exchange.remittance.use', ...inboxMarks({ notices: false })]), true);
    assert.equal(noticesRefused(['inquiry.desk']), true);
    assert.equal(noticesRefused(['inquiry.desk', 'inquiry.whatsappRemittance']), false);
  });
  it('reads a broken setting as nothing chosen', () => {
    assert.deepEqual(readChoices('{bad'), {});
    assert.deepEqual(readChoices(null), {});
    assert.equal(rightsOf(readChoices('{"a":{"reply":false}}').a).reply, false);
  });
});

describe('numbers kept from the staff', () => {
  const chat = {
    id: 'c1',
    chat: `${PHONE}@s.whatsapp.net`,
    phone: PHONE,
    name: null,
    lastText: 'أهلاً @970599123476',
    createdAt: new Date(0),
    amount: 5n,
    messages: [{ text: 'حوّل إلى 0599123476', authorJid: `${PHONE}@s.whatsapp.net`, authorName: '+970 599 123 476', mentions: [] }],
  };
  it('leave the whole answer without the number, but for what the customer wrote', () => {
    const veiled = veilNumbers(chat);
    assert.equal(veiled.messages[0]!.text, 'حوّل إلى 0599123476');
    const rest = JSON.stringify({ ...veiled, amount: null, messages: [{ ...veiled.messages[0], text: '' }] });
    assert.ok(!rest.includes('599123476') && !rest.includes('599 123'));
    assert.equal(veiled.createdAt, chat.createdAt);
    assert.equal(veiled.amount, 5n);
  });
  it('are shown as the customer and the last two digits', () => {
    const { phone } = veilNumbers({ phone: PHONE });
    assert.ok(isVeiled(phone) && phone.length <= 30);
    assert.match(shownPhone(phone)!, /زبون ••76/);
    assert.equal(searchable(phone), '76');
    assert.equal(shownPhone(PHONE), `+${PHONE}`);
  });
  it('come back whole from the screen, the same each time', () => {
    const one = veilNumbers({ phone: PHONE, jid: `${PHONE}@s.whatsapp.net` });
    assert.deepEqual(one, veilNumbers({ phone: PHONE, jid: `${PHONE}@s.whatsapp.net` }));
    assert.deepEqual(unveilNumbers(one), { phone: PHONE, jid: `${PHONE}@s.whatsapp.net` });
  });
  it('leave a forged one as it is', () => {
    const forged = { phone: '••76~AAAAAAAAAAAAAAAAAAAAAA' };
    assert.deepEqual(unveilNumbers(forged), forged);
  });
  it('tell apart two mentioned people who end alike, in the words too', () => {
    const veiled = veilNumbers({
      text: '@970599123476 و @970598000076',
      mentions: [
        { jid: '970599123476@s.whatsapp.net', name: '970599123476' },
        { jid: '970598000076@s.whatsapp.net', name: '970598000076' },
      ],
    });
    assert.equal(veiled.text, '@زبون ••76 و @زبون ••76 (2)');
    assert.deepEqual(veiled.mentions.map((one) => one.name), ['زبون ••76', 'زبون ••76 (2)']);
  });
  it('keep groups, names and hidden ids as they are', () => {
    const group = { chat: '120363041234567890@g.us', name: 'حوالات 2026', id: '123456789012345@lid' };
    assert.deepEqual(veilNumbers(group), group);
  });
});
