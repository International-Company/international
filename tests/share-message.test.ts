// Must precede the service import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { intakeNote, pendingTransfers, shareable } from '../src/modules/exchange/share.service.ts';
import { invalidateSettingsCache } from '../src/modules/settings/settings.service.ts';

/**
 * The WhatsApp message, in the office's own order:
 *
 *     الرقم
 *     الاسم
 *     اسم المحفظة أو البنك
 *     المبلغ
 *
 * Pinned because it is read by the person who moves the money, line by line,
 * and a line in the wrong place is a transfer to the wrong place.
 */

const UNIT = 100_000_000n;

type Row = {
  id: string;
  reference: string;
  type: string;
  fromCurrency?: string;
  fromAmount?: bigint;
  intakeBrokerAmount?: bigint;
  deliveredAmount?: bigint | null;
  deliveredUnit?: string | null;
  rate?: bigint;
  intakeBankChannel?: string | null;
  status: string;
  toCurrency: string;
  toAmount: bigint;
  payoutBankAmount: bigint;
  payoutBankChannel: string | null;
  payoutAccount: string | null;
  payoutAddress: string | null;
  counterpartyName: string | null;
  counterpartyPhone: string | null;
  notes?: string | null;
  recipientName?: string | null;
  recipientPhone?: string | null;
  customer: { fullNameAr: string; fullNameEn: string; phone: string | null } | null;
  payoutWallet: { network: string } | null;
  branch?: { nameAr: string; nameEn: string } | null;
  createdBy?: { fullNameAr: string; fullNameEn: string } | null;
  createdAt?: Date;
};

const row = (patch: Partial<Row> = {}): Row => ({
  id: 't1',
  reference: 'TXN-20261022-00001',
  type: 'USDT_RECEIVE',
  fromAmount: 5050n * (UNIT / 100n),
  status: 'PENDING_TRANSFER',
  toCurrency: 'ILS',
  toAmount: 320n * UNIT,
  payoutBankAmount: 320n * UNIT,
  payoutBankChannel: 'بال باي',
  payoutAccount: '0592946938',
  payoutAddress: null,
  counterpartyName: 'احمد عمر',
  counterpartyPhone: '0599000000',
  customer: null,
  payoutWallet: null,
  ...patch,
});

function fakeDb(rows: Row[], settingRows: { key: string; value: string }[] = []) {
  // Each fake has its own settings: none read by an earlier one are kept.
  invalidateSettingsCache();
  const asked: { where: Record<string, unknown> }[] = [];
  return {
    asked,
    db: {
      transaction: {
        findUnique: async () => rows[0] ?? null,
        findMany: async (args: { where: Record<string, unknown> }) => {
          asked.push(args);
          return rows;
        },
      },
      currency: {
        findMany: async () => [
          { code: 'ILS', nameAr: 'شيكل إسرائيلي', nameEn: 'Israeli Shekel' },
          { code: 'USD', nameAr: 'دولار أمريكي', nameEn: 'US Dollar' },
        ],
      },
      systemSetting: { findMany: async () => settingRows },
    } as never,
  };
}

const lines = (text: string) => text.split('\n').filter((line) => line.trim());

describe('one transfer, as the office writes it', () => {
  it('is number, name, wallet or bank, amount — in that order', async () => {
    const { db } = fakeDb([row()]);
    const { text } = await shareable('t1', 'ar', db);
    assert.deepEqual(lines(text), ['0592946938', 'احمد عمر', 'بال باي', '320 شيكل']);
  });

  it('puts a blank line between each, the way they are typed', async () => {
    const { db } = fakeDb([row()]);
    const { text } = await shareable('t1', 'ar', db);
    assert.equal(text, '0592946938\n\nاحمد عمر\n\nبال باي\n\n320 شيكل');
  });

  it('uses the phone when no account was recorded', async () => {
    const { db } = fakeDb([row({ payoutAccount: null })]);
    assert.equal(lines((await shareable('t1', 'ar', db)).text)[0], '0599000000');
  });

  it('takes a registered customer’s name and phone over anything typed', async () => {
    const { db } = fakeDb([
      row({
        payoutAccount: null,
        customer: { fullNameAr: 'سامي', fullNameEn: 'Sami', phone: '0597111111' },
      }),
    ]);
    const text = (await shareable('t1', 'ar', db)).text;
    assert.deepEqual(lines(text).slice(0, 2), ['0597111111', 'سامي']);
  });

  it('pays what goes by transfer, and says it was split, when part was paid in cash', async () => {
    const { db } = fakeDb([row({ toAmount: 500n * UNIT, payoutBankAmount: 200n * UNIT })]);
    assert.deepEqual(lines((await shareable('t1', 'ar', db)).text).slice(-2), [
      '200 شيكل',
      'مزدوج: بنكي 200 + نقدي 300',
    ]);
  });

  it('copies only the transfer, without the cash part, for the transfers group', async () => {
    const { db } = fakeDb([
      row({
        status: 'POSTED',
        fromCurrency: 'USDT',
        rate: 350_000_000n,
        toAmount: 980n * UNIT,
        payoutBankAmount: 880n * UNIT,
        createdAt: new Date('2026-11-14T13:43:00Z'),
        branch: { nameAr: 'المركز الرئيسي', nameEn: 'Main' },
        createdBy: { fullNameAr: 'موظف الواجهة', fullNameEn: 'Teller' },
      }),
    ]);
    const { text, copyText, detailText } = await shareable('t1', 'ar', db);
    assert.match(text, /مزدوج: بنكي 880 \+ نقدي 100/);
    assert.equal(copyText, '0592946938\n\nاحمد عمر\n\nبال باي\n\n880 شيكل');
    assert.equal(
      detailText,
      [
        'شركة انترنشونال للخدمات المالية والمجوهرات',
        '',
        'استلام USDT',
        'الرقم المرجعي: TXN-20261022-00001',
        'مرحّلة',
        '',
        'المستلم: USDT 50.50',
        'السعر: 1 USDT = 3.5000 ILS',
        'المسلّم: ILS 980.00',
        'بنكي: ILS 880.00',
        'نقدي: ILS 100.00',
        '',
        'التاريخ: 14 نوفمبر 2026، 15:43',
        'الفرع: المركز الرئيسي',
        'العميل: احمد عمر',
        'الموظف: موظف الواجهة',
        '',
        'البنك / المحفظة: بال باي',
        'رقم الحساب: 0592946938',
      ].join('\n'),
    );
  });

  it('says a deal paid wholly in notes went in cash, with no bank lines', async () => {
    const { db } = fakeDb([
      row({ status: 'POSTED', type: 'EXCHANGE', payoutBankAmount: 0n, payoutBankChannel: null }),
    ]);
    const lines = (await shareable('t1', 'ar', db)).detailText!.split('\n');
    assert.ok(lines.includes('تصريف عملة'));
    assert.ok(lines.includes('التسليم: نقدي'));
    assert.ok(lines.includes('المسلّم: ILS 320.00'));
    assert.ok(!lines.some((line) => line.startsWith('البنك / المحفظة')));
  });

  it('sends no details when the office turned them off', async () => {
    const { db } = fakeDb(
      [row({ status: 'POSTED' })],
      [{ key: 'whatsapp.dealDetailed', value: 'false' }],
    );
    assert.equal((await shareable('t1', 'ar', db)).detailText, null);
  });

  it('copies nothing of a trade paid wholly in cash', async () => {
    const { db } = fakeDb([row({ status: 'POSTED', payoutBankAmount: 0n })]);
    assert.equal((await shareable('t1', 'ar', db)).copyText, null);
  });

  it('leaves out the channel of a cash trade rather than a blank line', async () => {
    const { db } = fakeDb([
      row({ status: 'POSTED', payoutBankAmount: 0n, payoutBankChannel: null, payoutAccount: null }),
    ]);
    assert.deepEqual(lines((await shareable('t1', 'ar', db)).text), [
      '0599000000',
      'احمد عمر',
      '320 شيكل',
    ]);
  });

  it('rounds a fraction the way the office writes it: up from six, dropped at five', async () => {
    const at = async (scaled: bigint) => {
      const { db } = fakeDb([row({ payoutBankAmount: scaled })]);
      return lines((await shareable('t1', 'ar', db)).text).at(-1);
    };
    assert.equal(await at(32050n * 1_000_000n), '320 شيكل');
    assert.equal(await at(32060n * 1_000_000n), '321 شيكل');
    assert.equal(await at(32040n * 1_000_000n), '320 شيكل');
    assert.equal(await at(32099n * 1_000_000n), '321 شيكل');
  });
});

describe('a remittance received, as the group reads it', () => {
  const incoming = (patch: Partial<Row> = {}) =>
    row({
      type: 'REMITTANCE_IN',
      status: 'POSTED',
      fromCurrency: 'ILS',
      fromAmount: 149n * UNIT,
      toAmount: 149n * UNIT,
      payoutBankAmount: 0n,
      payoutBankChannel: null,
      payoutAccount: null,
      counterpartyName: 'هدى مشفق زيادة',
      counterpartyPhone: '0597768070',
      deliveredAmount: 2000n * UNIT,
      deliveredUnit: 'جنيه',
      notes: 'مصر — عبر فودافون',
      ...patch,
    });

  it('says who sent it, from where, what they paid there and what is owed here', async () => {
    const { db } = fakeDb([incoming()]);
    assert.deepEqual(lines((await shareable('t1', 'ar', db)).text), [
      '0597768070',
      'هدى مشفق زيادة',
      'من: مصر',
      'المبلغ المرسل: 2000 جنيه',
      'المستحق: 149 شيكل',
      'الدفع: نقدي',
    ]);
  });

  it('names who collects it here, and their number', async () => {
    const { db } = fakeDb([
      incoming({ recipientName: 'أحمد زيادة', recipientPhone: '0599111222' }),
    ]);
    assert.deepEqual(lines((await shareable('t1', 'ar', db)).text).slice(-4), [
      'المستحق: 149 شيكل',
      'المستلم: أحمد زيادة',
      '0599111222',
      'الدفع: نقدي',
    ]);
  });

  it('says it went by transfer, and where', async () => {
    const { db } = fakeDb([
      incoming({
        payoutBankAmount: 149n * UNIT,
        payoutBankChannel: 'بنك فلسطين',
        payoutAccount: '123456',
      }),
    ]);
    assert.equal(
      lines((await shareable('t1', 'ar', db)).text).at(-1),
      'الدفع: تحويل — بنك فلسطين 123456',
    );
  });

  it('copies a transfer to the transfers group as one: to whom, where, how much', async () => {
    const { db } = fakeDb([
      incoming({
        payoutBankAmount: 100n * UNIT,
        payoutBankChannel: 'بنك فلسطين',
        payoutAccount: '123456',
        recipientName: 'أحمد زيادة',
        recipientPhone: '0599111222',
      }),
    ]);
    assert.deepEqual(lines((await shareable('t1', 'ar', db)).copyText ?? ''), [
      '123456',
      'أحمد زيادة',
      'بنك فلسطين',
      '100 شيكل',
    ]);
  });

  it('copies nothing of one paid wholly in cash', async () => {
    const { db } = fakeDb([incoming()]);
    assert.equal((await shareable('t1', 'ar', db)).copyText, null);
  });

  it('says how much of it went each way when it was split', async () => {
    const { db } = fakeDb([
      incoming({
        payoutBankAmount: 100n * UNIT,
        payoutBankChannel: 'جوال باي',
        payoutAccount: null,
      }),
    ]);
    assert.equal(
      lines((await shareable('t1', 'ar', db)).text).at(-1),
      'الدفع: مزدوج: تحويل 100 شيكل + نقدي 49 شيكل — جوال باي',
    );
  });

  it('leaves out what the sender paid when it was not written down', async () => {
    const { db } = fakeDb([incoming({ deliveredAmount: null, deliveredUnit: null })]);
    const text = lines((await shareable('t1', 'ar', db)).text);
    assert.equal(
      text.some((line) => line.startsWith('المبلغ المرسل')),
      false,
    );
    assert.equal(text.at(-2), 'المستحق: 149 شيكل');
  });
});

describe('how a remittance sent was paid, in one line', () => {
  const sent = (patch: Record<string, unknown> = {}) =>
    ({
      ...row(),
      type: 'REMITTANCE_OUT',
      fromCurrency: 'ILS',
      fromAmount: 500n * UNIT,
      intakeCashAmount: 500n * UNIT,
      intakeBrokerAmount: 0n,
      intakeBankChannel: null,
      ...patch,
    }) as unknown as Row;

  it('says notes, as a cash one opens with', async () => {
    const { db } = fakeDb([sent()]);
    assert.equal(await intakeNote('t1', db), 'استلمت 500 شيكل نقدي');
  });

  it('says a transfer, and into which account', async () => {
    const { db } = fakeDb([
      sent({ intakeCashAmount: 0n, intakeBrokerAmount: 500n * UNIT, intakeBankChannel: 'بنك فلسطين' }),
    ]);
    assert.equal(await intakeNote('t1', db), 'استلمت 500 شيكل تحويل — بنك فلسطين');
  });

  it('says each part of one paid both ways', async () => {
    const { db } = fakeDb([
      sent({ intakeCashAmount: 200n * UNIT, intakeBrokerAmount: 300n * UNIT, intakeBankChannel: 'بال باي' }),
    ]);
    assert.equal(
      await intakeNote('t1', db),
      'استلمت 500 شيكل: تحويل 300 — بال باي + نقدي 200',
    );
  });
});

describe('every pending transfer, as one message', () => {
  const teller = {
    id: 'ahmad',
    name: 'A',
    branchId: 'main',
    permissions: ['exchange.receipt.print'],
  };

  it('is each transfer in the same four lines, divided', async () => {
    const { db } = fakeDb([
      row(),
      row({
        id: 't2',
        payoutAccount: '0597222222',
        counterpartyName: 'سامي',
        toAmount: 100n * UNIT,
        payoutBankAmount: 100n * UNIT,
      }),
    ]);

    const result = await pendingTransfers(teller, 'ar', db);

    assert.equal(result.count, 2);
    const blocks = result.text.split('———').map(lines);
    assert.deepEqual(blocks[0], ['0592946938', 'احمد عمر', 'بال باي', '320 شيكل']);
    assert.deepEqual(blocks[1], ['0597222222', 'سامي', 'بال باي', '100 شيكل']);
  });

  it('asks only for what is still owed by transfer, and for a teller only his own', async () => {
    const { db, asked } = fakeDb([]);
    await pendingTransfers(teller, 'ar', db);
    const where = asked[0]!.where;

    assert.equal(where.status, 'PENDING_TRANSFER');
    assert.deepEqual(where.payoutBankAmount, { gt: 0n });
    assert.equal(where.createdById, 'ahmad');
  });

  it('gives the office’s to someone who sees everybody’s', async () => {
    const { db, asked } = fakeDb([]);
    await pendingTransfers(
      { ...teller, permissions: ['exchange.receipt.print', 'exchange.transaction.viewAll'] },
      'ar',
      db,
    );
    assert.equal(asked[0]!.where.createdById, undefined);
  });

  it('asks only for its own kind — exchange apart from USDT', async () => {
    const { db, asked } = fakeDb([]);
    await pendingTransfers(teller, 'ar', db, 'exchange');
    await pendingTransfers(teller, 'ar', db, 'usdt');
    assert.deepEqual(asked[0]!.where.type, { in: ['EXCHANGE', 'WALLET_CASHOUT', 'WALLET_TOPUP', 'ATM_EXCHANGE'] });
    assert.deepEqual(asked[1]!.where.type, { in: ['USDT_RECEIVE', 'USDT_SEND'] });
  });

  it('says there is nothing rather than sending an empty message', async () => {
    const { db } = fakeDb([]);
    assert.deepEqual(await pendingTransfers(teller, 'ar', db), { count: 0, text: '' });
  });
});

describe('a USDT sale', () => {
  const sale = (patch: Partial<Row> = {}) =>
    row({
      type: 'USDT_SALE',
      status: 'POSTED',
      fromCurrency: 'ILS',
      fromAmount: 1850n * UNIT,
      rate: 27_027_027n,
      toCurrency: 'USDT',
      toAmount: 500n * UNIT,
      payoutBankAmount: 0n,
      payoutBankChannel: null,
      payoutAccount: null,
      counterpartyName: 'خالد',
      intakeBankChannel: null,
      ...patch,
    });

  it('says the coins, the price, what was paid and how', async () => {
    const { db } = fakeDb([sale()]);
    assert.deepEqual(lines((await shareable('t1', 'ar', db)).text), [
      '0599000000',
      'خالد',
      '500 USDT',
      'سعر السحب: 3.7',
      '1850 شيكل',
      'نقدي',
    ]);
  });

  it('says the price agreed, though the coins were rounded', async () => {
    // 10 shekels at 3.7 buy 2.70 coins, which read back as 3.7037.
    const { db } = fakeDb([
      sale({ fromAmount: 10n * UNIT, toAmount: 270_000_000n, rate: 27_027_027n }),
    ]);
    const said = lines((await shareable('t1', 'ar', db)).text);
    assert.ok(said.includes('سعر السحب: 3.7'), said.join(' | '));
    assert.ok(said.includes('2.70 USDT'), said.join(' | '));
  });

  it('names the account when it was paid by transfer', async () => {
    const { db } = fakeDb([sale({ intakeBankChannel: 'بنك فلسطين' })]);
    const said = lines((await shareable('t1', 'ar', db)).text);
    assert.equal(said.at(-1), 'بنك فلسطين');
    assert.doesNotMatch(said.join(' '), /نقدي/);
  });

  it('ends with the address when it came as text', async () => {
    const { db } = fakeDb([sale({ payoutAddress: 'TXabc123' })]);
    assert.equal(lines((await shareable('t1', 'ar', db)).text).at(-1), 'TXabc123');
  });

  it('leaves out a name and number nobody gave', async () => {
    const { db } = fakeDb([sale({ counterpartyName: null, counterpartyPhone: null })]);
    assert.equal(lines((await shareable('t1', 'ar', db)).text)[0], '500 USDT');
  });
});

describe('an outgoing remittance', () => {
  it('says what the customer paid, not what the correspondent charges', async () => {
    const { db } = fakeDb([
      row({
        type: 'REMITTANCE_OUT',
        fromAmount: 102_000_000_000n,
        toCurrency: 'USD',
        toAmount: 101_000_000_000n,
        payoutBankAmount: 0n,
        payoutBankChannel: null,
        payoutAccount: null,
      }),
    ]);
    const message = await shareable('t1', 'ar', db as never);
    assert.match(message.text, /1020/);
    assert.doesNotMatch(message.text, /1010/);
  });

  it('says what was taken when paid in notes, and nothing when paid by transfer', async () => {
    const sent = (intakeBrokerAmount: bigint) =>
      fakeDb([
        row({
          type: 'REMITTANCE_OUT',
          status: 'POSTED',
          fromAmount: 100n * UNIT,
          toAmount: 90n * UNIT,
          intakeBrokerAmount,
          payoutBankAmount: 0n,
          payoutBankChannel: null,
          payoutAccount: null,
        }),
      ]).db;
    const cash = await shareable('t1', 'ar', sent(0n) as never);
    assert.equal(cash.cashNote, 'استلمت 100 شيكل نقدي');
    assert.doesNotMatch(cash.text, /نقدي/, 'the words themselves stay as they were');
    assert.equal((await shareable('t1', 'ar', sent(100n * UNIT) as never)).cashNote, null);
  });

  it('is the number and what reaches them, with no name', async () => {
    const { db } = fakeDb([
      row({
        type: 'REMITTANCE_OUT',
        status: 'POSTED',
        fromAmount: 178n * UNIT,
        toAmount: 170n * UNIT,
        deliveredAmount: 3000n * UNIT,
        deliveredUnit: 'جنيه',
        payoutBankAmount: 0n,
        payoutBankChannel: null,
        payoutAccount: null,
        counterpartyName: 'احمد',
        counterpartyPhone: '01028451622',
      }),
    ]);
    assert.equal((await shareable('t1', 'ar', db as never)).text, '01028451622\n\n3000 جنيه');
  });
});
