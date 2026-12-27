// Must precede the service import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { receiptCaption } from '../src/modules/whatsapp/usdt-receipt.ts';
import { amountInArabic } from '../src/modules/whatsapp/customer-transfer.ts';
import { usdtReceiptSvg } from '../src/modules/whatsapp/usdt-receipt-image.ts';

/** The USDT receipt in the office's own words, from the settings. */

const values = { coins: '100 USDT', total: amountInArabic('350', 'ILS'), customer: 'أحمد' };
const receipt = {
  office: 'انترنشونال',
  customer: 'أحمد',
  coins: '100',
  token: 'USDT',
  network: 'TRC20',
  total: '350',
  currency: 'ILS',
  cash: '350',
  bank: null,
  when: '12/12/2026 · 10:00',
};

describe('the USDT receipt message', () => {
  it('fills in what arrived, what is owed and the name', () => {
    const text = receiptCaption('وصلنا {coins} يا {customer}\nلك {total}', values);
    assert.equal(text, 'وصلنا ⁦100 USDT⁩ يا أحمد\nلك ⁦350⁩ شيكل');
  });

  it('is nothing when the office left it empty', () => {
    assert.equal(receiptCaption('   ', values), '');
  });

  it('leaves out a name it does not have', () => {
    assert.equal(receiptCaption('شكراً {customer}', { ...values, customer: null }), 'شكراً');
  });
});

describe('the USDT receipt image', () => {
  it('carries the office’s heading and foot line', () => {
    const svg = usdtReceiptSvg({ ...receipt, title: 'وصل التحويل', footer: 'نسعد بخدمتك' });
    assert.match(svg, /وصل التحويل/);
    assert.match(svg, /نسعد بخدمتك — انترنشونال/);
  });

  it('keeps the usual words when none are given', () => {
    const svg = usdtReceiptSvg(receipt);
    assert.match(svg, /تم استلام المبلغ بنجاح/);
    assert.match(svg, /شكراً لتعاملك معنا — انترنشونال/);
  });

  it('shows the office name alone when the foot line is emptied', () => {
    const svg = usdtReceiptSvg({ ...receipt, footer: '' });
    assert.doesNotMatch(svg, /شكراً لتعاملك معنا/);
    assert.match(svg, /انترنشونال/);
  });
});
