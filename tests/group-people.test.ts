import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { keepsGroups } from '../src/modules/whatsapp/group-schemas.ts';
import { SYSTEM_ROLES, resolveRolePermissions } from '../src/core/security/permissions.ts';
import { addTo, makeGroup, plainJid, refusalFrom, refusals, type AddAnswer, type GroupSocket, type Member } from '../src/modules/whatsapp/group-people.ts';

const A = '970599000001@s.whatsapp.net';
const B = '970599000002@s.whatsapp.net';
const C = '111222333@lid';

/** A stand-in for WhatsApp: who it lets into the group, and what it answers for the rest. */
function whatsapp(members: Member[] | Error, answers: AddAnswer[] | Error = []) {
  const asked: string[][] = [];
  const sock: GroupSocket = {
    groupCreate: async () => ({ id: '1@g.us' }),
    groupMetadata: async () => {
      if (members instanceof Error) throw members;
      return { participants: members };
    },
    groupParticipantsUpdate: async (_chat, jids) => {
      asked.push(jids);
      if (answers instanceof Error) throw answers;
      return answers;
    },
  };
  return { sock, asked };
}

describe('WhatsApp’s answer for a person added to a group', () => {
  it('takes one already in it as added', () => {
    assert.equal(refusalFrom('200'), null);
    assert.equal(refusalFrom('409'), null);
  });

  it('tells privacy, one who left, and the rest apart', () => {
    assert.equal(refusalFrom('403'), 'privacy');
    assert.equal(refusalFrom('408'), 'left');
    assert.equal(refusalFrom('401'), 'failed');
  });

  it('is found by the address, whatever the order', () => {
    const refused = refusals([A, B], [{ status: '403', jid: B }, { status: '200', jid: A }]);
    assert.deepEqual([...refused], [[B, 'privacy']]);
  });

  it('is found by the number beside a hidden id, then by its place', () => {
    const beside = refusals([A, B], [
      { status: '403', jid: '5@lid', content: { attrs: { phone_number: B } } },
      { status: '200', jid: A },
    ]);
    assert.deepEqual([...beside], [[B, 'privacy']]);
    const placed = refusals([A, B], [{ status: '200', jid: '4@lid' }, { status: '408', jid: '5@lid' }]);
    assert.deepEqual([...placed], [[B, 'left']]);
  });

  it('never counts a person with no answer as added', () => {
    assert.deepEqual([...refusals([A, B], [{ status: '200', jid: A }])], [[B, 'failed']]);
  });
});

describe('who adds people to groups', () => {
  const of = (key: string) => resolveRolePermissions(SYSTEM_ROLES.find((role) => role.key === key)!);

  it('is the manager, and the teller named supervisor', () => {
    assert.equal(keepsGroups(of('ADMIN')), true);
    assert.equal(keepsGroups([...of('TELLER'), 'treasury.supervise']), true);
  });

  it('is no teller, nor the inquiries desk', () => {
    assert.equal(keepsGroups(of('TELLER')), false);
    assert.equal(keepsGroups(of('INQUIRY')), false);
  });
});

describe('a new group', () => {
  it('asks again for nobody when everyone is in it', async () => {
    const { sock, asked } = whatsapp([{ id: '9@lid', phoneNumber: A }, { id: '970599000002:4@s.whatsapp.net' }, { id: C }]);
    const made = await makeGroup(sock, 'x', [A, B, C]);
    assert.equal(made.chat, '1@g.us');
    assert.equal(made.refused.size, 0);
    assert.equal(asked.length, 0);
  });

  it('asks why for those left out', async () => {
    const { sock, asked } = whatsapp([{ id: A }], [{ status: '403', jid: B }]);
    const made = await makeGroup(sock, 'x', [A, B]);
    assert.deepEqual(asked, [[B]]);
    assert.deepEqual([...made.refused], [[B, 'privacy']]);
  });

  it('is still made when WhatsApp goes quiet after it', async () => {
    const { sock } = whatsapp(new Error('timeout'), new Error('timeout'));
    const made = await makeGroup(sock, 'x', [A]);
    assert.equal(made.chat, '1@g.us');
    assert.deepEqual([...made.refused], [[A, 'failed']]);
  });
});

describe('adding to a group', () => {
  it('asks WhatsApp nothing for nobody', async () => {
    const { sock, asked } = whatsapp([]);
    assert.equal((await addTo(sock, '1@g.us', [])).size, 0);
    assert.equal(asked.length, 0);
  });

  it('reads an address without its device', () => {
    assert.equal(plainJid('970599000001:12@s.whatsapp.net'), A);
    assert.equal(plainJid(undefined), null);
  });
});
