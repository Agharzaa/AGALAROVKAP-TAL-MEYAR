/**
 * U2 (stage 2 audit, 19.12.2026): an advance settles the same part of a sale invoice as the same
 * money would have settled after the invoice. From a legal person to a current account (AZN):
 * only the base; the VAT waits for the VAT deposit. Cash, individuals, foreign partners and the
 * VAT deposit itself are as before.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.js';

function setup(t: Parameters<typeof fixture>[0], kind: 'legal' | 'individual' = 'legal') {
  const f = fixture(t);
  const bankP = f.partner('Sınaq Bankı', '9900000071');
  const founder = f.partner('Sınaq təsisçi', '', 'individual');
  const capital = f.item('capitalChange', 'Nizamnamə kapitalına qoyuluş');
  const current = f.bankAccount(bankP, 'AZ21TEST00000000000000000021', '223.01', 'AZN', 'Cari');
  const deposit = f.bankAccount(bankP, 'AZ22TEST00000000000000000022', '224.04', 'AZN', 'ƏDV');
  f.operation('2026-08-01', [f.line('221.01', [f.cashbox()], '301', [founder, capital], '10')]);
  const customer = f.partner('Sınaq alıcı', kind === 'legal' ? '1700000772' : '', kind);
  const contract = f.contract(customer, 'S1', 'sale');
  const service = f.product('Sınaq xidməti', 'ədəd', 'service');
  const line = (amount: string) => f.bankLine('211.01', [customer, contract], amount);
  const receipt = (date: string, amount: string, from = current) =>
    f.bank('in', date, from, [line(amount)]);
  const sale = (date = '2026-09-05') =>
    f.invoice('sale', date, customer, contract, [
      { productId: service, quantity: '1', price: '1000' },
    ]);
  const balance = (account: string, document: string) =>
    f.db.get(
      'SELECT COALESCE(SUM(debit-credit),0) AS b FROM registers WHERE account=? AND s3=?',
      account,
      document,
    )!.b as bigint;
  return { f, current, deposit, line, receipt, sale, balance };
}

test('U2: a legal person’s advance to the current account settles only the base of the sale', (t) => {
  const { receipt, sale, balance } = setup(t);
  const p = receipt('2026-09-01', '1180');
  const inv = sale();
  assert.equal(balance('211.01', `invoice:${inv.id}`), 18000n, 'the VAT is still owed');
  assert.equal(balance('543.01', `bank:${p.id}`), -18000n, 'the rest stays an advance');
});

test('U2: the same money after the invoice gives the same balances (control)', (t) => {
  const { receipt, sale, balance } = setup(t);
  const inv = sale();
  const p = receipt('2026-09-10', '1180');
  assert.equal(balance('211.01', `invoice:${inv.id}`), 18000n);
  assert.equal(balance('543.01', `bank:${p.id}`), -18000n);
});

test('U2: an advance on the same day as the invoice settles only the base too', (t) => {
  const { receipt, sale, balance } = setup(t);
  const inv = sale('2026-09-05');
  const p = receipt('2026-09-05', '1180');
  assert.equal(balance('211.01', `invoice:${inv.id}`), 18000n);
  assert.equal(balance('543.01', `bank:${p.id}`), -18000n);
});

test('U2: base from the current account and VAT from the deposit settle the invoice in full', (t) => {
  const { receipt, sale, balance, deposit } = setup(t);
  const base = receipt('2026-09-01', '1000');
  const vat = receipt('2026-09-01', '180', deposit);
  const inv = sale();
  assert.equal(balance('211.01', `invoice:${inv.id}`), 0n);
  assert.equal(balance('543.01', `bank:${base.id}`), 0n);
  assert.equal(balance('543.01', `bank:${vat.id}`), 0n);
});

test('U2: an advance in cash, or from an individual, still settles the whole invoice', (t) => {
  const { f, line, sale, balance } = setup(t);
  const c = f.cash('in', '2026-09-01', f.cashbox(), [line('1180')]);
  const inv = sale();
  assert.equal(balance('211.01', `invoice:${inv.id}`), 0n);
  assert.equal(balance('543.01', `cash:${c.id}`), 0n);
});

test('U2: an individual’s advance to the current account still settles the whole invoice', (t) => {
  const { receipt, sale, balance } = setup(t, 'individual');
  const p = receipt('2026-09-01', '1180');
  const inv = sale();
  assert.equal(balance('211.01', `invoice:${inv.id}`), 0n);
  assert.equal(balance('543.01', `bank:${p.id}`), 0n);
});
