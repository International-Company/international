import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { visibleNavigation } from '../src/app/_shell/navigation.ts';
import { deskFigures, type LogMessage } from '../src/modules/whatsapp/desk-log.ts';

const at = (clock: string, day = '2026-12-16') => new Date(`${day}T${clock}:00Z`);
const customer = (chatId: string, when: Date): LogMessage => ({ chatId, fromMe: false, mine: false, at: when });
const mine = (chatId: string, when: Date): LogMessage => ({ chatId, fromMe: true, mine: true, at: when });
const other = (chatId: string, when: Date): LogMessage => ({ chatId, fromMe: true, mine: false, at: when });
const read = (messages: LogMessage[], acts: Date[] = [at('08:00')]) =>
  deskFigures({
    messages: [...messages].sort((a, b) => a.at.getTime() - b.at.getTime()),
    acts,
    from: at('00:00'),
    lateAfter: 10 * 60_000,
    dayOf: (when) => when.toISOString().slice(0, 10),
  });

describe('the inquiries work log', () => {
  it('measures from the first unanswered word to the answer', () => {
    const log = read([customer('a', at('09:00')), customer('a', at('09:04')), mine('a', at('09:06')), customer('b', at('10:00')), mine('b', at('10:20'))]);
    assert.deepEqual(log.replies.map((line) => line.waited! / 60_000), [6, 20]);
    assert.equal(log.averageWait, 13 * 60_000);
    assert.equal(log.late, 1);
    assert.equal(log.longestWait?.chatId, 'b');
    assert.equal(log.customers, 2);
  });

  it('counts words one after another as one reply', () => {
    const log = read([customer('a', at('09:00')), mine('a', at('09:01')), mine('a', at('09:02')), mine('a', at('09:40'))]);
    assert.deepEqual(log.replies.map((line) => [line.messages, line.waited]), [[2, 60_000], [1, null]]);
    assert.equal(log.messages, 3);
    assert.equal(log.measured, 1);
  });

  it('gives an answer to whoever wrote it', () => {
    const log = read([customer('a', at('09:00')), other('a', at('09:50')), mine('a', at('09:55'))]);
    assert.equal(log.replies[0]!.waited, null);
    assert.equal(log.late, 0);
  });

  it('does not hold against them what came before their work began', () => {
    const log = read([customer('a', at('22:00', '2026-12-15')), mine('a', at('08:30')), customer('b', at('09:00')), mine('b', at('09:02'))]);
    assert.equal(log.replies[0]!.beforeWork, true);
    assert.equal(log.averageWait, 2 * 60_000);
    assert.equal(log.late, 0);
  });

  it('leaves out what was answered before the period, and tells who was left waiting', () => {
    const log = read([
      mine('a', at('20:00', '2026-12-15')), customer('a', at('09:00')), mine('a', at('09:05')), customer('a', at('09:30')),
      customer('c', at('09:00')), other('c', at('09:01')), customer('c', at('09:02')),
    ]);
    assert.equal(log.messages, 1);
    assert.deepEqual(log.unanswered, ['a']);
  });

  it('finds the longest stretch without a reply in each day', () => {
    const log = read([mine('a', at('09:00')), mine('b', at('09:30')), mine('a', at('12:00')), mine('b', at('09:00', '2026-12-17'))]);
    assert.equal(log.days.length, 2);
    assert.deepEqual(log.days[0]!.gap, { from: at('09:30'), to: at('12:00') });
    assert.equal(log.days[1]!.gap, null);
  });

  it('says nothing for a day without work', () => {
    const log = read([], []);
    assert.deepEqual([log.messages, log.averageWait, log.longestWait, log.days], [0, null, null, []]);
  });
});

describe('who sees the inquiries work log', () => {
  const sees = (permissions: string[]) =>
    visibleNavigation(permissions).some((section) => section.items.some((item) => item.href === '/manage/inquiry-log'));

  it('is the manager, and never the desk itself even when given the watching permission', () => {
    assert.equal(sees(['customers.whatsapp.monitor', 'inquiry.desk', 'exchange.remittance.use']), true);
    assert.equal(sees(['customers.whatsapp.monitor', 'inquiry.desk']), false);
    assert.equal(sees(['customers.whatsapp']), false);
  });
});
