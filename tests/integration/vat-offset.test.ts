/**
 * Purchase VAT offset in the month closing (QERARLAR 2026-10-30, 2026-11-01 §9): the paid share
 * of the invoice's VAT, from the bank or the deposit alike; VAT paid ahead (an advance) is offset once the e-qaimə is
 * confirmed; what was offset is taken back by the closing when the payment goes down or DVX no
 * longer confirms the e-qaimə.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { EqDocumentInputDto } from '../../src/contracts/commands.js';
import type {
  ClosingView,
  DeclarationView,
  StatementLineView,
  VatOffsetView,
} from '../../src/contracts/queries.js';
import { fixture } from './fixture.js';

type F = ReturnType<typeof fixture>;

const view = (f: F, month: string) =>
  f.query<ClosingView>({ type: 'closing', companyId: f.companyId, month });
const close = (f: F, month: string) =>
  f.exec({ type: 'closing.post', companyId: f.companyId, month, acknowledged: true });
const vat = (f: F, month: string) =>
  view(f, month)
    .steps.find((s) => s.key === 'vat')!
    .postings.map((p) => [p.dt, p.kt, p.amount]);
const notes = (f: F, month: string) =>
  view(f, month)
    .steps.find((s) => s.key === 'vat')!
    .notes.join(' ');
/** Debit − credit of 241 for the invoice; and what the closings and ƏƏ- documents offset. */
const left241 = (f: F, id: string) =>
  f.db.get(
    "SELECT COALESCE(SUM(debit-credit),0) AS b FROM registers WHERE account='241' AND s2=?",
    `invoice:${id}`,
  )!.b;
const offsetByClosings = (f: F) =>
  f.db.get(
    `SELECT COALESCE(SUM(p.amount),0) AS a FROM postings p JOIN entries e ON e.id=p.entry_id
     WHERE e.source_type IN ('closing','vatOffset') AND p.dt_account='521.01' AND p.kt_account='241'`,
  )!.a;

let hash = 0;
function dvx(f: F, documents: Partial<EqDocumentInputDto>[]) {
  f.exec({
    type: 'eqaime.import',
    directionConfirmed: true,
    companyId: f.companyId,
    direction: 'purchase',
    report: 'invoices',
    source: 'file',
    fileName: `dvx-${++hash}.xlsx`,
    fileHash: String(hash).padStart(64, '0'),
    documents: documents.map((d, i) => ({
      row: i + 2,
      number: '',
      date: '',
      taxId: '',
      name: 'Kontragent',
      sellerTaxId: '',
      buyerTaxId: '',
      sellerName: '',
      buyerName: '',
      kind: 'Əsas',
      status: 'Təsdiqləndi',
      refNumber: '',
      net: '0.00',
      vat: '0.00',
      total: '',
      base18: '',
      base0: '',
      baseExempt: '',
      baseNontaxable: '',
      excise: '',
      roadTax: '',
      note: '',
      ...d,
    })),
  });
}

function setup(t: Parameters<typeof fixture>[0], kind: 'legal' | 'individual' = 'legal') {
  const f = fixture(t);
  const kapital = f.partner('Kapital Bank ASC', '9900003611');
  const founder = f.partner('Ağarza Ağalarov', '', 'individual');
  const capitalIn = f.item('capitalChange', 'Nizamnamə kapitalına qoyuluş');
  const bankK = f.bankAccount(kapital, 'AZ12AIIB38060019441234567890', '223.01', 'AZN', 'Kapital');
  const deposit = f.bankAccount(kapital, 'AZ77AIIB38060019449999999999', '224.04', 'AZN', 'ƏDV');
  const supplier = f.partner('Təkər Sahibkar', '1700000012', kind);
  const contract = f.contract(supplier, 'P-1', 'purchase');
  const tyre = f.product('Təkər', 'ədəd');
  f.operation('2026-08-31', [
    f.line('223.01', [bankK], '301', [founder, capitalIn], '30000'),
    f.line('224.04', [deposit], '301', [founder, capitalIn], '3000'),
  ]);
  close(f, '2026-08');
  const buy = (date: string, eq: string) =>
    f.invoice(
      'purchase',
      date,
      supplier,
      contract,
      [{ productId: tyre, quantity: '10', price: '500' }],
      {
        eqNumber: eq,
      },
    ); // 5 000 + 900 VAT
  const confirmed = (eq: string, date: string, status = 'Təsdiqləndi') =>
    dvx(f, [{ number: eq, date, taxId: '1700000012', net: '5000.00', vat: '900.00', status }]);
  const pay = (
    date: string,
    from: string,
    amount: string,
    direction: 'in' | 'out' = 'out',
    invoice?: string,
  ) =>
    f.bank(direction, date, from, [
      f.bankLine(
        '531.01',
        [supplier, contract, ...(invoice ? [`invoice:${invoice}`] : [])],
        amount,
      ),
    ]);
  return { f, bankK, deposit, buy, confirmed, pay, supplier, contract };
}

test('2026-10-31: VAT paid from the current account with the "ƏDV-nin ödənilməsi" item is offset', (t) => {
  const { f, bankK, buy, confirmed, supplier, contract } = setup(t);
  const inv = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  const vatItem = f.item('cashFlowItem', 'ƏDV-nin ödənilməsi (depozitə)');
  // One payment from the current account: 5 000 net and 900 VAT, the VAT line marked.
  const doc = f.bank('out', '2026-09-10', bankK, [
    f.bankLine('531.01', [supplier, contract], '5000'),
    f.bankLine('531.01', [supplier, contract], '900', { cashFlowItem: vatItem }),
  ]);
  const memos = f.db
    .all(
      `SELECT p.memo, p.amount FROM postings p JOIN entries e ON e.id=p.entry_id
       WHERE e.source_id=? AND p.dt_account='531.01' ORDER BY p.amount`,
      doc.id,
    )
    .map((r) => [String(r.memo).startsWith('ƏDV ödənişi · '), r.amount]);
  assert.deepEqual(memos, [
    [true, 90000n],
    [false, 500000n],
  ]);
  assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '900.00']]);
  close(f, '2026-09');
  assert.equal(left241(f, inv.id), 0n);
});

test('2026-11-01 §9: the same payment from the current account without the item is offset too', (t) => {
  const { f, bankK, buy, confirmed, supplier, contract } = setup(t);
  buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  f.bank('out', '2026-09-10', bankK, [
    f.bankLine('531.01', [supplier, contract], '5000'),
    f.bankLine('531.01', [supplier, contract], '900'),
  ]);
  assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '900.00']]);
});

test('2026-11-01 §9: paid in part — the same part of the VAT is offset, the rest when paid', (t) => {
  const { f, bankK, buy, confirmed, pay } = setup(t);
  const inv = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  pay('2026-09-10', bankK, '2950'); // half of 5 900
  assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '450.00']]);
  close(f, '2026-09');
  pay('2026-10-10', bankK, '2950');
  assert.deepEqual(vat(f, '2026-10'), [['521.01', '241', '450.00']]);
  close(f, '2026-10');
  assert.equal(left241(f, inv.id), 0n);
});

test('T1: a non-cash write-off of 531 is not a VAT payment, including beside a real payment', (t) => {
  const { f, bankK, buy, confirmed, pay, supplier, contract } = setup(t);
  const inv = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  f.operation('2026-09-06', [
    f.line(
      '531.01',
      [supplier, contract, `invoice:${inv.id}`],
      '721',
      [f.item('expenseItem', 'Ofis xərcləri')],
      '2950',
    ),
  ]);
  assert.deepEqual(vat(f, '2026-09'), []);
  pay('2026-09-10', bankK, '2950', 'out', inv.id);
  assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '450.00']]);
  close(f, '2026-09');
  assert.equal(left241(f, inv.id), 45000n);
});

test('T1: cash payments qualify and a cancelled payment no longer qualifies', (t) => {
  const { f, bankK, buy, confirmed, pay, supplier, contract } = setup(t);
  const inv = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  const payment = pay('2026-09-10', bankK, '5900', 'out', inv.id);
  assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '900.00']]);
  f.exec({
    type: 'bank.cancel',
    companyId: f.companyId,
    id: payment.id,
    version: payment.version!,
    reason: 'Sınaq: ödəniş ləğv edilir',
  });
  assert.deepEqual(vat(f, '2026-09'), []);
  f.operation('2026-09-11', [f.line('221.01', [f.cashbox()], '223.01', [bankK], '2950')]);
  f.cash('out', '2026-09-12', f.cashbox(), [
    f.bankLine('531.01', [supplier, contract, `invoice:${inv.id}`], '2950'),
  ]);
  assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '450.00']]);
});

function transferSetup(t: Parameters<typeof fixture>[0]) {
  const s = setup(t);
  const a = s.buy('2026-09-05', 'MT2609001');
  const b = s.buy('2026-09-05', 'MT2609002');
  s.confirmed('MT2609001', '2026-09-05');
  s.confirmed('MT2609002', '2026-09-05');
  const key = (id: string) => [s.supplier, s.contract, `invoice:${id}`];
  const transfer = (amount: string, date = '2026-09-12', from = a.id, to = b.id) =>
    s.f.operation(date, [s.f.line('531.01', key(to), '531.01', key(from), amount)]);
  const paid = (month = '2026-09') => {
    const candidates = doc(s.f, month).candidates;
    return [a, b].map((inv) => candidates.find((l) => l.invoiceId === inv.id)?.paid ?? '0.00');
  };
  return { ...s, a, b, key, transfer, paid };
}

test('T1 review: a full transfer moves paid VAT from A to B, including after a closing', (t) => {
  const { f, bankK, pay, a, b, transfer, paid } = transferSetup(t);
  pay('2026-09-10', bankK, '5900', 'out', a.id);
  close(f, '2026-09');
  transfer('5900', '2026-10-02');
  assert.deepEqual(paid('2026-10'), ['0.00', '900.00']);
  const proposals = doc(f, '2026-10').proposal;
  assert.equal(proposals.find((l) => l.invoiceId === a.id)!.amount, '-900.00');
  assert.equal(proposals.find((l) => l.invoiceId === b.id)!.amount, '900.00');
  close(f, '2026-10');
  assert.equal(left241(f, a.id), 90000n);
  assert.equal(left241(f, b.id), 0n);
});

test('T1 review: partial transfers move only the paid share and never spend it twice', (t) => {
  const { bankK, pay, a, transfer, paid } = transferSetup(t);
  pay('2026-09-10', bankK, '5900', 'out', a.id);
  transfer('1180');
  assert.deepEqual(paid(), ['720.00', '180.00']);
  transfer('1770', '2026-09-13');
  assert.deepEqual(paid(), ['450.00', '450.00']);
  transfer('5900', '2026-09-14');
  assert.deepEqual(paid(), ['0.00', '900.00']);
});

test('T1 review: unpaid or written-off A cannot fund B; only actual payment can move', (t) => {
  const { f, bankK, pay, a, key, transfer, paid } = transferSetup(t);
  f.operation('2026-09-10', [
    f.line('531.01', key(a.id), '721', [f.item('expenseItem', 'Ofis xərcləri')], '2950'),
  ]);
  transfer('5900');
  assert.deepEqual(paid(), ['0.00', '0.00']);
  // At month-end only 1 180 is actually paid, despite 5 900 being reallocated.
  pay('2026-09-15', bankK, '1180', 'out', a.id);
  assert.deepEqual(paid(), ['0.00', '180.00']);
});

test('T1 review: an entirely unpaid source and future-month payments do not fund this month', (t) => {
  const { bankK, pay, a, transfer, paid } = transferSetup(t);
  transfer('5900');
  assert.deepEqual(paid(), ['0.00', '0.00']);
  pay('2026-10-05', bankK, '2950', 'out', a.id);
  assert.deepEqual(paid(), ['0.00', '0.00']);
  assert.deepEqual(paid('2026-10'), ['0.00', '450.00']);
});

test('T1 review: transfer storno restores A; payment storno also removes the transferred funding', (t) => {
  const { f, bankK, pay, a, transfer, paid } = transferSetup(t);
  const payment = pay('2026-09-10', bankK, '5900', 'out', a.id);
  const moved = transfer('2950');
  assert.deepEqual(paid(), ['450.00', '450.00']);
  f.exec({
    type: 'operation.cancel',
    companyId: f.companyId,
    id: moved.id,
    version: moved.version!,
    reason: 'Sınaq stornosu',
  });
  assert.deepEqual(paid(), ['900.00', '0.00']);
  transfer('5900', '2026-09-13');
  f.exec({
    type: 'bank.cancel',
    companyId: f.companyId,
    id: payment.id,
    version: payment.version!,
    reason: 'Sınaq stornosu',
  });
  assert.deepEqual(paid(), ['0.00', '0.00']);
});

test('T1 review: chained and reverse transfers preserve a single paid amount', (t) => {
  const { f, bankK, buy, confirmed, pay, a, b, transfer, paid } = transferSetup(t);
  const c = buy('2026-09-05', 'MT2609003');
  confirmed('MT2609003', '2026-09-05');
  pay('2026-09-10', bankK, '5900', 'out', a.id);
  transfer('5900');
  transfer('2950', '2026-09-13', b.id, c.id);
  assert.deepEqual(paid(), ['0.00', '450.00']);
  assert.equal(doc(f, '2026-09').candidates.find((l) => l.invoiceId === c.id)!.paid, '450.00');
  transfer('1180', '2026-09-14', b.id, a.id);
  assert.deepEqual(paid(), ['180.00', '270.00']);
  assert.equal(doc(f, '2026-09').proposalTotal, '900.00');
});

for (const account of ['244.01', '501', '401']) {
  test(`T1 review: ${account} pays the supplier; opposite entries and storno reduce payment`, (t) => {
    const { f, buy, confirmed, supplier, contract } = setup(t);
    const inv = buy('2026-09-05', 'MT2609001');
    confirmed('MT2609001', '2026-09-05');
    const invoiceKey = [supplier, contract, `invoice:${inv.id}`];
    let sourceKey: string[];
    if (account === '244.01') {
      sourceKey = [
        f.exec({
          type: 'employee.save',
          companyId: f.companyId,
          name: 'Sınaq əməkdaşı',
          position: '',
          fin: '',
          archived: false,
        } as never).id,
      ];
    } else {
      const bank = f.partner('Sınaq kreditoru', '1000000009');
      sourceKey = [bank, f.contract(bank, 'Sınaq krediti', 'loan')];
    }
    const payment = f.operation('2026-09-10', [
      f.line('531.01', invoiceKey, account, sourceKey, '5900'),
    ]);
    assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '900.00']]);
    const refund = f.operation('2026-09-11', [
      f.line(account, sourceKey, '531.01', invoiceKey, '1180'),
    ]);
    assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '720.00']]);
    f.exec({
      type: 'operation.cancel',
      companyId: f.companyId,
      id: refund.id,
      version: refund.version!,
      reason: 'Sınaq stornosu',
    });
    assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '900.00']]);
    f.exec({
      type: 'operation.cancel',
      companyId: f.companyId,
      id: payment.id,
      version: payment.version!,
      reason: 'Sınaq stornosu',
    });
    assert.deepEqual(vat(f, '2026-09'), []);
  });
}

test('T1 review: offsetting 211 against 531 is not a real payment', (t) => {
  const { f, a, key, transfer, paid } = transferSetup(t);
  const customer = f.partner('Sınaq alıcısı', '1000000019');
  const sale = f.contract(customer, 'Qarşılıqlı silinmə', 'sale');
  f.operation('2026-09-10', [f.line('531.01', key(a.id), '211.01', [customer, sale], '5900')]);
  transfer('5900');
  assert.deepEqual(paid(), ['0.00', '0.00']);
});

test('T1 review: currency transfers move native paid units without counting exchange differences', (t) => {
  const { f, supplier } = setup(t);
  const bank = f.partner('Sınaq valyuta bankı', '1000000029');
  const usd = f.bankAccount(bank, 'AZ12TEST00000000000000000002', '223.02', 'USD');
  const contract = f.contract(supplier, 'USD-köçürmə', 'purchase', 'USD');
  const product = f.product('Sınaq valyuta malı');
  const invoices = ['MT2609011', 'MT2609012'].map((eqNumber) => {
    const inv = f.invoice(
      'purchase',
      '2026-09-05',
      supplier,
      contract,
      [{ productId: product, price: '100' }],
      { rate: '1.7', eqNumber },
    );
    dvx(f, [
      { number: eqNumber, date: '2026-09-05', taxId: '1700000012', net: '170.00', vat: '30.60' },
    ]);
    return inv;
  });
  const key = (i: number) => [supplier, contract, `invoice:${invoices[i]!.id}`];
  const paid = () =>
    invoices.map((inv) => doc(f, '2026-09').candidates.find((l) => l.invoiceId === inv.id)!.paid);
  f.bank('out', '2026-09-10', usd, [f.bankLine('531.02', key(0), '118')], { rate: '1.8' });
  const moved = f.operation('2026-09-11', [
    f.line('531.02', key(1), '531.02', key(0), '106.2', {
      currency: 'USD',
      dtCurAmount: '59',
      ktCurAmount: '59',
    }),
  ]);
  assert.deepEqual(paid(), ['15.30', '15.30']);
  f.bank('in', '2026-09-12', usd, [f.bankLine('531.02', key(1), '11.8')], { rate: '1.9' });
  assert.deepEqual(paid(), ['15.30', '12.24']);
  f.exec({
    type: 'operation.cancel',
    companyId: f.companyId,
    id: moved.id,
    version: moved.version!,
    reason: 'Sınaq stornosu',
  });
  assert.deepEqual(paid(), ['30.60', '0.00']);
});

test('T1: a supplier goods return crediting 241 preserves the remaining VAT offset', (t) => {
  const { f, bankK, buy, confirmed, pay, supplier, contract } = setup(t);
  const inv = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  pay('2026-09-10', bankK, '2950', 'out', inv.id);
  const product = String(f.db.get("SELECT s1 FROM registers WHERE account='205' LIMIT 1")!.s1);
  const rate = String(
    f.db.get("SELECT s3 FROM registers WHERE account='241' AND s2=? LIMIT 1", `invoice:${inv.id}`)!
      .s3,
  );
  const sk = [supplier, contract, `invoice:${inv.id}`];
  // Return half: Dt 531 / Kt 205 = 2 500; Dt 531 / Kt 241 = 450.
  // The other half was paid: only its 450 VAT remains eligible.
  f.operation('2026-09-12', [
    f.line('531.01', sk, '205', [product], '2500', { quantity: '5' }),
    f.line('531.01', sk, '241', [supplier, `invoice:${inv.id}`, rate], '450'),
  ]);
  assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '450.00']]);
  close(f, '2026-09');
  assert.equal(left241(f, inv.id), 0n);
});

test('T1: a foreign-currency invoice uses paid currency, excludes write-offs and reverses refunds', (t) => {
  const { f, supplier } = setup(t);
  const bank = f.partner('Sınaq bankı', '1000000009');
  const usd = f.bankAccount(bank, 'AZ12TEST00000000000000000001', '223.02', 'USD');
  const contract = f.contract(supplier, 'USD-sınaq', 'purchase', 'USD');
  const product = f.product('Sınaq malı');
  const inv = f.invoice(
    'purchase',
    '2026-09-05',
    supplier,
    contract,
    [{ productId: product, quantity: '1', price: '100' }],
    { rate: '1.7', eqNumber: 'MT2609002' },
  ); // USD 118 = AZN 200.60; VAT AZN 30.60
  dvx(f, [
    { number: 'MT2609002', date: '2026-09-05', taxId: '1700000012', net: '170.00', vat: '30.60' },
  ]);
  const sk = [supplier, contract, `invoice:${inv.id}`];
  f.bank('out', '2026-09-10', usd, [f.bankLine('531.02', sk, '59')], { rate: '1.8' });
  assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '15.30']]);
  f.operation('2026-09-11', [
    f.line('531.02', sk, '721', [f.item('expenseItem', 'Ofis xərcləri')], '100.30', {
      dtCurAmount: '59',
      currency: 'USD',
    }),
  ]);
  assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '15.30']]);
  f.bank('in', '2026-09-12', usd, [f.bankLine('531.02', sk, '11.8')], { rate: '1.9' });
  assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '12.24']]);
});

test('2026-11-01: VAT paid from the current account to the Treasury VAT deposit is recognised and offset', (t) => {
  const { f, buy, confirmed } = setup(t);
  const inv = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  // The statement: the net to the supplier's account, the VAT to the Treasury's VAT deposit.
  const line = (amount: string, iban: string, row: number) => ({
    row,
    date: '2026-09-10',
    direction: 'out' as const,
    amount,
    reference: `R${row}`,
    counterparty: 'Təkər Sahibkar',
    counterpartyTaxId: '1700000012',
    counterpartyIban: iban,
    purpose: 'Müqavilə və EQ MT2609001 əsasən',
  });
  f.exec({
    type: 'statement.import',
    companyId: f.companyId,
    iban: 'AZ12AIIB38060019441234567890',
    fileName: 'cixaris.xlsx',
    fileHash: 'c'.repeat(64),
    lines: [
      line('5000.00', 'AZ55TEST00000000000000000055', 1),
      line('900.00', 'AZ48CTRE00000000000000014001', 2),
    ],
  });
  const importId = String(f.db.get('SELECT id FROM statement_imports')!.id);
  const rows = f.query<{ lines: StatementLineView[] }>({
    type: 'statement',
    companyId: f.companyId,
    id: importId,
  }).lines;
  const vatItem = f.item('cashFlowItem', 'ƏDV-nin ödənilməsi (depozitə)');
  const vatRow = rows.find((l) => l.amount === '900.00')!;
  assert.equal(vatRow.proposal?.lines?.[0]?.cashFlowItem, vatItem, 'the VAT line is a VAT payment');
  assert.match(vatRow.proposal!.reason, /ƏDV depozit hesabına/);
  // Booked as proposed (as the bank form would fill it).
  for (const l of rows) {
    const p = l.proposal!;
    f.bank(
      'out',
      l.date,
      l.bankAccountId,
      p.lines ?? [{ account: p.account, sk: p.sk, amount: l.amount, cashFlowItem: '', memo: '' }],
      {
        counterpartyName: l.counterparty,
        counterpartyTaxId: l.counterpartyTaxId,
        purpose: l.purpose,
        statementLineId: l.id,
      },
    );
  }
  assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '900.00']]);
  close(f, '2026-09');
  assert.equal(left241(f, inv.id), 0n);
});

test('audit 2026-10-31: VAT paid ahead with the item from the current account counts once offset', (t) => {
  const { f, bankK, buy, confirmed, supplier, contract } = setup(t);
  const vatItem = f.item('cashFlowItem', 'ƏDV-nin ödənilməsi (depozitə)');
  // An advance before the invoice: 5 000 and, marked, 900 VAT — both from the current account.
  f.bank('out', '2026-09-02', bankK, [
    f.bankLine('531.01', [supplier, contract], '5000'),
    f.bankLine('531.01', [supplier, contract], '900', { cashFlowItem: vatItem }),
  ]);
  const inv = buy('2026-09-05', 'MT2609001'); // the invoice offsets the advance
  confirmed('MT2609001', '2026-09-05');
  assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '900.00']]);
  close(f, '2026-09');
  assert.equal(left241(f, inv.id), 0n);
});

test('an individual entrepreneur charging VAT: paid from the current account, offset by the part paid', (t) => {
  const { f, bankK, buy, confirmed, pay } = setup(t, 'individual');
  const inv = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  pay('2026-09-10', bankK, '2950');
  assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '450.00']]);
  assert.match(notes(f, '2026-09'), /1 qaimənin ƏDV-si \(450,00\) hələ ödənilməyib/);
  pay('2026-09-12', bankK, '2950');
  assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '900.00']]);
  close(f, '2026-09');
  assert.equal(left241(f, inv.id), 0n);
});

test('VAT paid ahead through the deposit is offset in the month the e-qaimə is confirmed', (t) => {
  const { f, bankK, deposit, buy, confirmed, pay } = setup(t);
  // September: an advance — 5 000 from the current account, 900 from the deposit; no invoice yet.
  pay('2026-09-10', bankK, '5000');
  pay('2026-09-10', deposit, '900');
  close(f, '2026-09');
  // October: the invoice and its e-qaimə arrive.
  const inv = buy('2026-10-03', 'MT2610001');
  assert.deepEqual(vat(f, '2026-10'), [], 'not offset before DVX confirms it');
  confirmed('MT2610001', '2026-10-03');
  assert.deepEqual(vat(f, '2026-10'), [['521.01', '241', '900.00']]);
  close(f, '2026-10');
  assert.equal(left241(f, inv.id), 0n);
});

test('a refund to the deposit after the offset: the next closing takes the VAT back', (t) => {
  const { f, bankK, deposit, buy, confirmed, pay } = setup(t);
  const inv = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  pay('2026-09-10', bankK, '5000');
  pay('2026-09-10', deposit, '900');
  close(f, '2026-09');
  assert.equal(offsetByClosings(f), 90000n);
  // October: the supplier returns 1 180 against the invoice — a fifth: 180 of the VAT back.
  pay('2026-10-08', deposit, '1180', 'in', inv.id);
  assert.deepEqual(vat(f, '2026-10'), [['521.01', '241', '-180.00']]);
  assert.match(
    notes(f, '2026-10'),
    /əvəzləşdirilmiş ƏDV 180,00 geri alınır — ödənilmiş ƏDV azalıb/,
  );
  close(f, '2026-10');
  assert.equal(left241(f, inv.id), 18000n);
  assert.equal(offsetByClosings(f), 72000n);
  // Paid again in November: offset again; nothing taken back twice.
  pay('2026-11-04', deposit, '1180', 'out', inv.id);
  assert.deepEqual(vat(f, '2026-11'), [['521.01', '241', '180.00']]);
  close(f, '2026-11');
  assert.equal(left241(f, inv.id), 0n);
  assert.deepEqual(vat(f, '2026-12'), []);
});

test('the accountant already took it back by hand: the closing does not take it back again', (t) => {
  const { f, bankK, deposit, buy, confirmed, pay } = setup(t);
  const inv = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  pay('2026-09-10', bankK, '5000');
  pay('2026-09-10', deposit, '900');
  close(f, '2026-09');
  pay('2026-10-08', deposit, '1180', 'in', inv.id);
  const vatTax = f.item('paymentKind', 'Vergi (haqq)');
  const supplier = String(
    f.db.get('SELECT partner_id FROM invoices WHERE id=?', inv.id)!.partner_id,
  );
  const rate = String(
    f.db.get("SELECT s3 FROM registers WHERE account='241' AND s2=? LIMIT 1", `invoice:${inv.id}`)!
      .s3,
  );
  f.operation('2026-10-08', [
    f.line('241', [supplier, `invoice:${inv.id}`, rate], '521.01', [vatTax], '180'),
  ]);
  assert.deepEqual(vat(f, '2026-10'), []);
  close(f, '2026-10');
  assert.equal(left241(f, inv.id), 18000n);
});

test('DVX cancels a confirmed e-qaimə after the offset: the closing takes the VAT back', (t) => {
  const { f, bankK, deposit, buy, confirmed, pay } = setup(t);
  const inv = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  pay('2026-09-10', bankK, '5000');
  pay('2026-09-10', deposit, '900');
  close(f, '2026-09');
  confirmed('MT2609001', '2026-09-05', 'Ləğv edildi');
  assert.deepEqual(vat(f, '2026-10'), [['521.01', '241', '-900.00']]);
  assert.match(notes(f, '2026-10'), /e-qaimə DVX-də artıq təsdiqlənmiş deyil/);
  close(f, '2026-10');
  assert.equal(left241(f, inv.id), 90000n);
  assert.equal(offsetByClosings(f), 0n);
});

// ---------------------------------------------------------------------------------------------
// The ƏƏ- document: "Doldur", lines by hand, the closing takes it as it is

const doc = (f: F, month: string) =>
  f.query<VatOffsetView>({ type: 'vatOffset', companyId: f.companyId, month });
const save = (f: F, month: string, lines: [string, string][], version?: number) =>
  f.exec({
    type: 'vatOffset.save',
    companyId: f.companyId,
    month,
    ...(version !== undefined ? { version } : {}),
    lines: lines.map(([invoiceId, amount]) => ({ invoiceId, amount })),
  });

test('ƏƏ-: Doldur, then lines added, changed and deleted by hand; the closing takes it as it is', (t) => {
  const { f, bankK, deposit, buy, confirmed, pay } = setup(t);
  const paid = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  pay('2026-09-10', bankK, '5000');
  pay('2026-09-10', deposit, '900');
  // A second one: DVX has not confirmed it, nothing paid through the deposit — by hand only.
  const other = buy('2026-09-20', 'MT2609002');
  const v0 = doc(f, '2026-09');
  assert.equal(v0.posted, null);
  assert.equal(v0.number, 'ƏƏ-2026-09');
  assert.deepEqual(
    v0.proposal.map((l) => [l.invoiceId, l.amount, l.paid, l.confirmed]),
    [[paid.id, '900.00', '900.00', true]],
  );
  assert.deepEqual(
    v0.candidates.map((l) => [l.invoiceId, l.open, l.proposal, l.confirmed]),
    [
      [paid.id, '900.00', '900.00', true],
      [other.id, '900.00', '0.00', false],
    ],
  );
  // Filled, one amount changed, one line added by hand.
  const r1 = save(f, '2026-09', [
    [paid.id, '800'],
    [other.id, '450'],
  ]);
  assert.equal(r1.number, 'ƏƏ-2026-09');
  assert.deepEqual([left241(f, paid.id), left241(f, other.id)], [10000n, 45000n]);
  const v1 = doc(f, '2026-09');
  assert.equal(v1.posted!.total, '1250.00');
  assert.equal(v1.posted!.differs, true);
  assert.deepEqual(
    v1.proposal.map((l) => [l.invoiceId, l.amount]),
    [[paid.id, '900.00']],
    'Doldur leaves the document itself out',
  );
  assert.throws(() => save(f, '2026-09', [[paid.id, '900']]), /artıq uçotdadır/);
  // The first line deleted: storno of the previous postings, the rest posted again.
  const r2 = save(f, '2026-09', [[other.id, '450']], r1.version);
  assert.equal(r2.version, 2);
  assert.deepEqual([left241(f, paid.id), left241(f, other.id)], [90000n, 45000n]);
  // The closing takes the document as it is: nothing more offset, a note that Doldur differs.
  const step = view(f, '2026-09').steps.find((s) => s.key === 'vat')!;
  assert.deepEqual(
    step.postings.map((p) => [p.ktSk[1], p.amount]),
    [[`invoice:${other.id}`, '450.00']],
  );
  assert.match(step.summary, /ƏƏ-2026-09 \(uçotdadır\) · 1 qaimə · 450,00/);
  assert.match(step.notes.join(' '), /"Doldur" indi başqa nəticə verir \(1 qaimə · 900,00\)/);
  close(f, '2026-09');
  assert.deepEqual([left241(f, paid.id), left241(f, other.id)], [90000n, 45000n]);
  assert.throws(() => save(f, '2026-09', [], r2.version), /bağlanıb/);
  // October's Doldur goes on from what September's document offset.
  assert.deepEqual(
    doc(f, '2026-10').proposal.map((l) => [l.invoiceId, l.amount, l.offset]),
    [[paid.id, '900.00', '0.00']],
  );
});

test('ƏƏ-: a line cannot offset more than is on 241, nor take back more than was offset', (t) => {
  const { f, bankK, deposit, buy, confirmed, pay } = setup(t);
  const inv = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  pay('2026-09-10', bankK, '5000');
  pay('2026-09-10', deposit, '900');
  assert.throws(
    () => save(f, '2026-09', [[inv.id, '900.01']]),
    /900\.00 AZN-dir, 900\.01 əvəzləşdirilə bilməz/,
  );
  assert.throws(
    () => save(f, '2026-09', [[inv.id, '-1']]),
    /0\.00 AZN-dir, 1\.00 geri alına bilməz/,
  );
  assert.throws(() => save(f, '2026-09', [[inv.id, '0']]), /sıfır ola bilməz/);
  assert.throws(
    () =>
      save(f, '2026-09', [
        [inv.id, '100'],
        [inv.id, '200'],
      ]),
    /artıq var/,
  );
  // Saving again: the document's own offset is room again (900 → 900 is allowed).
  const r = save(f, '2026-09', [[inv.id, '900']]);
  save(f, '2026-09', [[inv.id, '900']], r.version);
  assert.equal(left241(f, inv.id), 0n);
  // A month later, taking back no more than was offset.
  close(f, '2026-09');
  assert.throws(() => save(f, '2026-10', [[inv.id, '-900.01']]), /geri alına bilməz/);
  save(f, '2026-10', [[inv.id, '-300']]);
  assert.equal(left241(f, inv.id), 30000n);
});

test('ƏƏ-: the closing fills and posts it when there is none; it stays when the closing is cancelled', (t) => {
  const { f, bankK, deposit, buy, confirmed, pay } = setup(t);
  const inv = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  pay('2026-09-10', bankK, '5000');
  pay('2026-09-10', deposit, '900');
  assert.match(
    view(f, '2026-09').steps.find((s) => s.key === 'vat')!.summary,
    /ƏƏ-2026-09 \(uçota alınacaq\) · 1 qaimə · 900,00/,
  );
  close(f, '2026-09');
  const posted = doc(f, '2026-09').posted!;
  assert.deepEqual(
    posted.lines.map((l) => [l.invoiceId, l.amount]),
    [[inv.id, '900.00']],
  );
  assert.equal(posted.differs, false);
  assert.equal(left241(f, inv.id), 0n);
  assert.equal(
    f.db.get(
      `SELECT COUNT(*) AS n FROM postings p JOIN entries e ON e.id=p.entry_id
       WHERE e.source_type='closing' AND p.kt_account='241'`,
    )!.n,
    0n,
    'the offset is the document’s, not the closing’s',
  );
  const c = view(f, '2026-09').posted!;
  f.exec({
    type: 'closing.cancel',
    companyId: f.companyId,
    id: c.id,
    version: c.version,
    reason: 'yoxlama',
  });
  assert.equal(doc(f, '2026-09').posted!.id, posted.id, 'the document stays');
  assert.equal(left241(f, inv.id), 0n);
  f.exec({
    type: 'vatOffset.cancel',
    companyId: f.companyId,
    id: posted.id,
    version: posted.version,
    reason: 'yenidən',
  });
  assert.equal(doc(f, '2026-09').posted, null);
  assert.equal(left241(f, inv.id), 90000n);
  close(f, '2026-09');
  assert.equal(left241(f, inv.id), 0n);
  assert.notEqual(doc(f, '2026-09').posted!.id, posted.id);
});

test('ƏƏ-: the ƏDV return of an open month counts the posted document once', (t) => {
  const { f, bankK, deposit, buy, confirmed, pay } = setup(t);
  const inv = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  pay('2026-09-10', bankK, '5000');
  pay('2026-09-10', deposit, '900');
  const figure = (key: string) =>
    f
      .query<DeclarationView>({
        type: 'declaration',
        companyId: f.companyId,
        kind: 'vat',
        period: '2026-09',
      })
      .sections.flatMap((s) => s.rows)
      .find((r) => r.key === key)!.values[0];
  assert.equal(figure('v:offset'), '900.00', 'the plan before the document');
  save(f, '2026-09', [[inv.id, '600']]);
  assert.deepEqual(
    ['v:offset', 'v:waiting'].map((k) => figure(k)),
    ['600.00', '300.00'],
  );
});

test('U1: an earlier ƏƏ- cannot be cancelled while a later month’s ƏƏ- is posted', (t) => {
  const { f, bankK, buy, confirmed, pay } = setup(t);
  const inv = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  pay('2026-09-10', bankK, '5900', 'out', inv.id);
  save(f, '2026-09', [[inv.id, '900']]);
  pay('2026-10-05', bankK, '2950', 'in', inv.id); // half of the money comes back
  save(f, '2026-10', [[inv.id, '-450']]);
  const sep = doc(f, '2026-09').posted!;
  assert.throws(
    () =>
      f.exec({
        type: 'vatOffset.cancel',
        companyId: f.companyId,
        id: sep.id,
        version: sep.version,
        reason: 'yoxlama',
      }),
    /ƏƏ-2026-10.*Əvvəlcə ƏƏ-2026-10-i ləğv edin/,
  );
  assert.equal(left241(f, inv.id), 45000n, 'the 241 balance stays as it was');
  const oct = doc(f, '2026-10').posted!;
  f.exec({
    type: 'vatOffset.cancel',
    companyId: f.companyId,
    id: oct.id,
    version: oct.version,
    reason: 'ardıcıl',
  });
  f.exec({
    type: 'vatOffset.cancel',
    companyId: f.companyId,
    id: sep.id,
    version: sep.version,
    reason: 'ardıcıl',
  });
  assert.equal(left241(f, inv.id), 90000n);
});

test('U3: a payment entered later with an earlier date settles by its own date', (t) => {
  const { f, bankK, buy, confirmed, pay, supplier, contract } = setup(t);
  const inv = buy('2026-09-05', 'MT2609001');
  confirmed('MT2609001', '2026-09-05');
  const oct = pay('2026-10-10', bankK, '5900'); // entered first, dated later
  pay('2026-09-10', bankK, '2950'); // entered second, dated earlier
  assert.deepEqual(vat(f, '2026-09'), [['521.01', '241', '450.00']]);
  const bal = (account: string, s3?: string, month = '9999-12') =>
    f.db.get(
      `SELECT COALESCE(SUM(debit-credit),0) AS b FROM registers WHERE account=? AND s1=? AND s2=? AND month<=?${s3 ? ' AND s3=?' : ''}`,
      account,
      supplier,
      contract,
      month,
      ...(s3 ? [s3] : []),
    )!.b;
  assert.equal(bal('531.01', `invoice:${inv.id}`), 0n, 'the invoice is paid exactly');
  assert.equal(
    bal('243.01', `bank:${oct.id}`),
    295000n,
    'the later payment’s excess is an advance',
  );
  assert.equal(
    bal('531.01', `invoice:${inv.id}`, '2026-09'),
    -295000n,
    'half owed at September’s end',
  );
});

test('U3: cancelling or lowering the earlier payment puts the later one back on the invoice', (t) => {
  const { f, bankK, buy, pay, supplier, contract } = setup(t);
  const inv = buy('2026-09-05', 'MT2609001');
  pay('2026-10-10', bankK, '5900');
  const sep = pay('2026-09-10', bankK, '2950');
  const bal = (account: string, s3?: string) =>
    f.db.get(
      `SELECT COALESCE(SUM(debit-credit),0) AS b FROM registers WHERE account=? AND s1=? AND s2=?${s3 ? ' AND s3=?' : ''}`,
      account,
      supplier,
      contract,
      ...(s3 ? [s3] : []),
    )!.b;
  const lowered = f.bank(
    'out',
    '2026-09-10',
    bankK,
    [f.bankLine('531.01', [supplier, contract], '1000')],
    { id: sep.id, version: sep.version, number: sep.number },
  );
  assert.equal(bal('531.01', `invoice:${inv.id}`), 0n, 'lowered: the invoice is paid');
  assert.equal(bal('243.01'), 100000n, 'lowered: the excess is the advance');
  f.exec({
    type: 'bank.cancel',
    companyId: f.companyId,
    id: lowered.id,
    version: lowered.version!,
    reason: 'Sınaq',
  });
  assert.equal(bal('531.01', `invoice:${inv.id}`), 0n, 'cancelled: the invoice is paid');
  assert.equal(bal('243.01'), 0n, 'cancelled: no advance is left');
});

test('U3: moving a payment past another settles both invoices in date order', (t) => {
  const { f, bankK, buy, pay, supplier, contract } = setup(t);
  const a = buy('2026-09-05', 'MT2609001');
  const b = buy('2026-09-06', 'MT2609002');
  const first = pay('2026-09-10', bankK, '5900');
  pay('2026-09-12', bankK, '5900');
  f.bank('out', '2026-09-20', bankK, [f.bankLine('531.01', [supplier, contract], '5900')], {
    id: first.id,
    version: first.version,
    number: first.number,
  });
  const owed = (id: string) =>
    f.db.get(
      "SELECT COALESCE(SUM(debit-credit),0) AS b FROM registers WHERE account='531.01' AND s3=?",
      `invoice:${id}`,
    )!.b;
  assert.equal(owed(a.id), 0n);
  assert.equal(owed(b.id), 0n);
  assert.equal(
    f.db.get("SELECT COALESCE(SUM(debit-credit),0) AS b FROM registers WHERE account='243.01'")!.b,
    0n,
  );
});
