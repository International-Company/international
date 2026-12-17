import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { distinct, fromWhatsapp, mentionName, readMentions, toWhatsapp, typingMention, withMentions, writeMentions } from '../src/modules/whatsapp/mentions.ts';
import { readFile, sendable } from '../src/modules/whatsapp/outgoing-file.ts';

const ahmad = { jid: '970599000001@s.whatsapp.net', name: 'أحمد' };
const khalili = { jid: '111222333@lid', name: 'أحمد الخليلي' };

describe('a mention on its way to WhatsApp', () => {
  it('becomes the digits of the address, the longer name first', () => {
    const out = toWhatsapp('@أحمد الخليلي هل وصلت؟ و@أحمد كمان', [ahmad, khalili]);
    assert.equal(out.text, '@111222333 هل وصلت؟ و@970599000001 كمان');
    assert.deepEqual(out.jids.sort(), [khalili.jid, ahmad.jid].sort());
  });

  it('leaves out whoever was taken out of the words', () => {
    const out = toWhatsapp('هل وصلت؟', [ahmad]);
    assert.deepEqual(out, { text: 'هل وصلت؟', jids: [], kept: [] });
  });

  it('is not found inside a longer word', () => {
    assert.deepEqual(toWhatsapp('@أحمدية', [ahmad]).jids, []);
  });

  it('takes a name with signs in it as it is', () => {
    const odd = { jid: '970599000002@s.whatsapp.net', name: 'Sam (Office)+' };
    assert.equal(toWhatsapp('hi @Sam (Office)+ ok', [odd]).text, 'hi @970599000002 ok');
  });
});

describe('a mention coming from WhatsApp', () => {
  it('is read with the name, and one nobody knows is left', () => {
    assert.equal(fromWhatsapp('@111222333 تم @999888777', [khalili]), '@أحمد الخليلي تم @999888777');
  });

  it('comes back the same when its words are edited', () => {
    const shown = fromWhatsapp('@111222333 تم', [khalili]);
    assert.equal(toWhatsapp(shown, [khalili]).text, '@111222333 تم');
  });

  it('is cut out of the words to be coloured', () => {
    assert.deepEqual(withMentions('يا @أحمد تم', [ahmad]), [{ text: 'يا ' }, { text: '@أحمد', mention: ahmad }, { text: ' تم' }]);
    assert.deepEqual(withMentions('تم', []), [{ text: 'تم' }]);
  });
});

describe('the @ being typed', () => {
  it('is found at the cursor with what follows it', () => {
    assert.deepEqual(typingMention('يا @أح', 6, []), { at: 3, query: 'أح' });
    assert.deepEqual(typingMention('@', 1, []), { at: 0, query: '' });
  });

  it('is not an e-mail, nor one already chosen, nor a lone @', () => {
    assert.equal(typingMention('me@mail', 7, []), null);
    assert.equal(typingMention('@أحمد هل', 8, [ahmad]), null);
    assert.equal(typingMention('@أحمد هل', 3, [ahmad]), null);
    assert.equal(typingMention('@ هل', 4, []), null);
  });
});

describe('who is mentioned', () => {
  it('tells two of one name apart', () => {
    const two = distinct([ahmad, { ...khalili, name: 'أحمد' }]);
    assert.deepEqual(two.map((one) => one.name), ['أحمد 0001', 'أحمد 2333']);
  });

  it('is kept and read back, and what is not a list is nobody', () => {
    assert.deepEqual(readMentions(writeMentions([ahmad])), [ahmad]);
    assert.equal(writeMentions([]), null);
    assert.deepEqual(readMentions('{"a":1}'), []);
    assert.deepEqual(readMentions('x'), []);
  });

  it('has a name on one line, with no @ of its own', () => {
    assert.equal(mentionName(' a@b \n c '), 'a b c');
  });
});

describe('a document sent from the inbox', () => {
  const b64 = (text: string) => Buffer.from(text, 'latin1');

  it('is taken when it is what its name says', () => {
    const file = readFile('كشف حساب.pdf', b64('%PDF-1.7 x'));
    assert.ok(typeof file !== 'string');
    assert.equal(file.mimeType, 'application/pdf');
    assert.equal(file.fileName, 'كشف حساب.pdf');
  });

  it('is refused when it is not, or is not a kind an office sends', () => {
    assert.equal(readFile('a.pdf', b64('MZ....')), 'errors.inboxFileKind');
    assert.equal(readFile('a.exe', b64('MZ....')), 'errors.inboxFileKind');
    assert.equal(readFile('a.html', b64('<script>')), 'errors.inboxFileKind');
    assert.equal(readFile('a.txt', b64('a\0b')), 'errors.inboxFileKind');
    assert.equal(sendable('x.XLSX'), true);
    assert.equal(sendable('x'), false);
  });

  it('keeps no path in its name', () => {
    const file = readFile('../../x.txt', b64('hello'));
    assert.ok(typeof file !== 'string');
    assert.ok(!/[\\/]/.test(file.fileName));
  });
});
