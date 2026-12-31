/**
 * Open items of the audits, settled with their recommendations (0.9.30, 04.11.2026). Each test
 * failed before its change.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { DeclarationView } from '../../src/contracts/queries.js';
import { fixture } from './fixture.js';

test('stage 9 audit Q4: VM 175 — sales outside VAT with purchase VAT are flagged like exempt ones', (t) => {
  const f = fixture(t);
  const buyer = f.partner('Alıcı MMC', '1700000001');
  const supplier = f.partner('Malsatan MMC', '1700000002');
  const sc = f.contract(buyer, 'S-1', 'sale');
  const pc = f.contract(supplier, 'A-1', 'purchase');
  const service = f.product('Xidmət', 'ay', 'service');
  const item = f.item('expenseItem', 'Rabitə');
  f.invoice('sale', '2026-09-08', buyer, sc, [
    { productId: service, price: '1000', vatRate: '18' },
  ]);
  f.invoice('sale', '2026-09-09', buyer, sc, [
    { productId: service, price: '250', vatRate: 'nontaxable' },
  ]);
  f.invoice('purchase', '2026-09-05', supplier, pc, [
    { productId: service, price: '100', expenseItemId: item },
  ]);
  const v = f.query<DeclarationView>({
    type: 'declaration',
    companyId: f.companyId,
    kind: 'vat',
    period: '2026-09',
  });
  // The taxable share: 1 000 / 1 250.
  assert.ok(
    v.checks.some(
      (c) => /VM 175/.test(c.text) && /cəlb edilməyən/.test(c.text) && /80,00%/.test(c.text),
    ),
    v.checks.map((c) => c.text).join('\n'),
  );
});

test('stage 10 audit Q1, Q3: dividends are 534 / 344 only; a manual exchange difference is the FX effect', (t) => {
  const f = fixture(t, ':memory:', '2027-01-15');
  const bankPartner = f.partner('Kapital Bank', '9900000011');
  const bank = f.bankAccount(bankPartner, 'AZ12TEST00000000001234567890');
  const fxIncome = f.item('incomeType', 'Məzənnə fərqi');
  const B = f.bankLine;
  f.bank('in', '2026-03-01', bank, [B('611', [fxIncome], '5000')]);
  f.bank('out', '2026-04-01', bank, [B('343', [], '500')]);
  f.bank('out', '2026-05-01', bank, [B('534.01', [], '1000')]);
  const v = f.query<DeclarationView>({
    type: 'declaration',
    companyId: f.companyId,
    kind: 'cashFlowStatement',
    period: '2026',
  });
  const k = (key: string) => {
    for (const s of v.sections) {
      const r = s.rows.find((x) => x.key === key);
      if (r) return r.values[0];
    }
    throw new Error(
      `row ${key} not found: ${v.sections.flatMap((s) => s.rows.map((r) => r.key)).join(' ')}`,
    );
  };
  assert.deepEqual(
    [k('f:f:dividends'), k('f:o:otherOut'), k('f:fx')],
    ['-1000.00', '-500.00', '5000.00'],
  );
});

test('account card as 1C: a corrected document shows its current movements only, analytics apart', (t) => {
  const f = fixture(t);
  const supplier = f.partner('NÜMUNƏ MMC', '1700000002');
  const pc = f.contract(supplier, 'Əsas', 'purchase');
  const service = f.product('İcarə', 'ay', 'service');
  const item = f.item('expenseItem', 'Rabitə');
  const inv = f.invoice('purchase', '2026-10-01', supplier, pc, [
    { productId: service, price: '100', expenseItemId: item },
  ]);
  // The invoice is saved again with another price: storno + new entry in the journal.
  f.invoice(
    'purchase',
    '2026-10-01',
    supplier,
    pc,
    [{ productId: service, price: '200', expenseItemId: item }],
    { id: inv.id, version: inv.version, number: inv.number },
  );
  const card = f.card('531.01', '2026-10-01', '2026-10-31');
  // 1C: only what the document posts now — 200 + 36 VAT, no storno pair of the first save.
  assert.deepEqual(
    card.lines.map((l) => [l.storno, l.credit]),
    [
      [false, '200.00'],
      [false, '36.00'],
    ],
  );
  assert.deepEqual([card.turnKt, card.closing], ['236.00', '-236.00']);
  const l = card.lines[0]!;
  assert.equal(l.document, `Alış qaiməsi ${inv.number}`);
  assert.deepEqual([l.dtAccount, l.ktAccount], ['721', '531.01']);
  assert.deepEqual(l.dtAnalytics, ['Rabitə']);
  assert.equal(l.ktAnalytics[0], 'NÜMUNƏ MMC');
  assert.equal(l.ktAnalytics.length, 3);
});

test('account card by levels: partner → contract → invoice → the documents, one row a document', (t) => {
  const f = fixture(t);
  const supplier = f.partner('NÜMUNƏ MMC', '1700000002');
  const pc = f.contract(supplier, 'Əsas', 'purchase');
  const service = f.product('İcarə', 'ay', 'service');
  const item = f.item('expenseItem', 'Rabitə');
  const bankPartner = f.partner('Kapital Bank', '9900000011');
  const bank = f.bankAccount(bankPartner, 'AZ12TEST00000000001234567890');
  f.invoice('purchase', '2026-09-20', supplier, pc, [
    { productId: service, price: '50', expenseItemId: item },
  ]);
  const inv = f.invoice('purchase', '2026-10-01', supplier, pc, [
    { productId: service, price: '100', expenseItemId: item },
  ]);
  f.bank('out', '2026-10-05', bank, [f.bankLine('531.01', [supplier, pc], '100')]);
  const card = f.card('531.01', '2026-10-01', '2026-10-31');
  const row = (pred: (n: (typeof card.tree)[number]) => boolean) => card.tree.find(pred)!;
  const partner = row((n) => n.level === 0);
  // The first level: NÜMUNƏ with its saldo (59 owed before, 118 bought, 100 paid → 77 owed).
  assert.deepEqual(
    [partner.label, partner.opening, partner.debit, partner.credit, partner.closing],
    ['NÜMUNƏ MMC', '-59.00', '100.00', '118.00', '-77.00'],
  );
  assert.equal(row((n) => n.level === 1).parent, partner.key);
  // The invoice of October: one row for the invoice (100 + 18 VAT, no 721 / 241 rows) and the
  // payment's part that reached it (59 went to the older invoice first).
  const doc = row((n) => n.level === 2 && n.label.startsWith(inv.number!));
  const moves = card.tree.filter((n) => n.parent === doc.key);
  assert.deepEqual(
    moves.map((m) => [m.kind, m.credit, m.debit]),
    [
      ['move', '118.00', ''],
      ['move', '', '41.00'],
    ],
  );
});
