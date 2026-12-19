/**
 * P2 — a payroll that was paid (QERARLAR 2026-12-19; open questions: MUHASIB-SUALLARI §37).
 * "P2:" tests hold the approved rule and the ledger's invariants. "P2 hazırkı:" tests only record
 * what the program does today where no rule is decided yet: they are expected to change with it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  PayrollDocumentDetail,
  PayrollFillLine,
  PayrollSettlementRow,
  PayslipView,
} from '../../src/contracts/queries.js';
import { fixture } from './fixture.js';

type Doc = { id?: string; version?: number; number?: string };

function setup(t: Parameters<typeof fixture>[0]) {
  const f = fixture(t, ':memory:', '2027-03-31');
  const run = (cmd: object): Doc => f.exec({ companyId: f.companyId, ...cmd } as never);
  const bank = f.partner('Sınaq Bankı', '9900000071');
  const account = f.bankAccount(bank, 'AZ21TEST00000000000000000021', '223.01', 'AZN', 'Cari');
  const founder = f.partner('Təsisçi', '', 'individual');
  const capital = f.item('capitalChange', 'Nizamnamə kapitalına qoyuluş');
  f.operation('2026-08-01', [
    f.line('223.01', [account], '301', [founder, capital], '10000'),
    f.line('221.01', [f.cashbox()], '301', [founder, capital], '5000'),
  ]);
  const employee = (name: string) =>
    run({
      type: 'employee.save',
      name,
      archived: false,
      hired: '2026-01-12',
      salary: '1000',
      expenseAccount: '701',
      expenseSk: [f.item('productGroup', 'Əsas nomenklatura qrupu')],
    }).id!;
  const a = employee('İşçi A');
  const b = employee('İşçi B');
  /** The month's lines, 1 000.00 gross (865.00 net) each unless a salary is given. */
  const lines = (month: string, salaryOfA = '1000') =>
    f.query<PayrollFillLine[]>({ type: 'payrollFill', companyId: f.companyId, month }).map((l) => ({
      employeeId: l.employeeId,
      salary: l.employeeId === a ? salaryOfA : '1000',
    }));
  const ref = (d: Doc) => ({ id: d.id, version: d.version });
  /** `over`: the overpayments confirmed, by employee. */
  const save = (month: string, list: object[], d?: Doc, over?: [string, string][]) =>
    run({
      type: 'payroll.save',
      month,
      lines: list,
      ...(d ? ref(d) : {}),
      ...(over
        ? {
            overpaid: {
              reason: 'Maaş səhv yazılıb',
              lines: over.map(([employeeId, amount]) => ({ employeeId, amount })),
            },
          }
        : {}),
    });
  /** What the document shows as paid for it: [employee, paid, overpaid]. */
  const paidOf = (d: Doc) =>
    f
      .query<PayrollDocumentDetail>({
        type: 'payrollDocument',
        companyId: f.companyId,
        id: d.id!,
      })
      .paid.map((x) => [x.name, x.paid, x.excess]);
  const cancel = (d: Doc) => run({ type: 'payroll.cancel', ...ref(d), reason: 'Sınaq' });
  const pay = (date: string, list: [string, string][]) =>
    f.bank(
      'out',
      date,
      account,
      list.map(([e, amount]) => f.bankLine('533', [e], amount)),
    );
  /** What the company owes the employee (negative: the employee owes it). */
  const owed = (e: string) =>
    -(f.db.get(
      "SELECT COALESCE(SUM(debit-credit),0) AS b FROM registers WHERE account='533' AND s1=?",
      e,
    )!.b as bigint);
  const snapshot = () =>
    JSON.stringify(
      [
        'payroll_documents',
        'payroll_lines',
        'bank_documents',
        'cash_documents',
        'document_history',
        'entries',
        'postings',
        'registers',
        'audit',
      ].map((table) => f.db.all(`SELECT * FROM ${table}`)),
      (_, v: unknown) => (typeof v === 'bigint' ? String(v) : v),
    );
  /** The command is refused and leaves documents, versions, journal, balances and audit as they were. */
  const refused = (command: () => unknown, message: RegExp) => {
    const before = snapshot();
    assert.throws(command, message);
    assert.equal(snapshot(), before, 'a refused command changes nothing');
  };
  return { f, run, account, a, b, lines, save, cancel, pay, paidOf, ref, owed, refused };
}
const PAID = /artıq ödənilib/;
const CLOSED = /Uçot dövrü .* bağlanıb/;

test('P2: several employees, bank and cash together — open only after both payments are undone', (t) => {
  const s = setup(t);
  const doc = s.save('2026-09', s.lines('2026-09'));
  const byBank = s.pay('2026-10-05', [
    [s.a, '500'],
    [s.b, '865'],
  ]);
  const byCash = s.f.cash('out', '2026-10-06', s.f.cashbox(), [s.f.bankLine('533', [s.a], '365')]);
  s.refused(() => s.cancel(doc), /İşçi A.*865\.00/);
  s.run({ type: 'bank.cancel', ...s.ref(byBank), reason: 'Sınaq' });
  s.refused(() => s.cancel(doc), /İşçi A.*365\.00.*KXO-/);
  s.run({ type: 'cash.cancel', ...s.ref(byCash), reason: 'Sınaq' });
  s.cancel(doc);
  assert.deepEqual([s.owed(s.a), s.owed(s.b)], [0n, 0n]);
});

test('P2: across the year — December paid in January; January unpaid is free', (t) => {
  const s = setup(t);
  const december = s.save('2026-12', s.lines('2026-12'));
  s.pay('2027-01-05', [[s.a, '865']]);
  const january = s.save('2027-01', s.lines('2027-01'));
  s.refused(() => s.cancel(december), PAID);
  s.cancel(january);
  assert.deepEqual([s.owed(s.a), s.owed(s.b)], [0n, 86_500n]);
});

test('P2: an opening debt is settled first, only what is paid beyond it is this payroll’s', (t) => {
  const s = setup(t);
  s.f.operation('2026-08-01', [s.f.line('343', [], '533', [s.a], '300')]);
  s.pay('2026-09-05', [[s.a, '300']]);
  const first = s.save('2026-09', s.lines('2026-09'));
  s.cancel(first);
  const second = s.save('2026-09', s.lines('2026-09'));
  s.pay('2026-10-05', [[s.a, '100']]);
  s.refused(() => s.cancel(second), /İşçi A.*100\.00/);
});

test('P2: money the employee gave back leaves the payroll unpaid', (t) => {
  const s = setup(t);
  const doc = s.save('2026-09', s.lines('2026-09'));
  s.pay('2026-10-05', [[s.a, '865']]);
  s.f.bank('in', '2026-10-07', s.account, [s.f.bankLine('533', [s.a], '865')]);
  s.cancel(doc);
  assert.equal(s.owed(s.a), 0n);
});

test('P2: a deduction of the payroll itself is not a payment', (t) => {
  const s = setup(t);
  const doc = s.save(
    '2026-09',
    s
      .lines('2026-09')
      .map((l) =>
        l.employeeId === s.a
          ? { ...l, deductions: [{ account: '244.01', sk: [s.a], amount: '50', memo: 'Avans' }] }
          : l,
      ),
  );
  assert.equal(s.owed(s.a), 81_500n);
  s.cancel(doc);
  assert.equal(s.owed(s.a), 0n);
});

test('P2: a closed month refuses every change of its payroll and leaves no trace', (t) => {
  const s = setup(t);
  const september = s.save('2026-09', s.lines('2026-09'));
  const october = s.save('2026-10', s.lines('2026-10'));
  const payment = s.pay('2026-10-05', [[s.a, '865']]);
  s.run({ type: 'period.close', through: '2026-09-30' });
  s.refused(() => s.save('2026-09', s.lines('2026-09', '600'), september), CLOSED);
  s.refused(() => s.save('2026-09', s.lines('2026-09').slice(1), september), CLOSED);
  s.refused(() => s.save('2026-11', s.lines('2026-11'), september), CLOSED);
  s.refused(() => s.save('2026-08', s.lines('2026-08'), october), CLOSED);
  s.refused(() => s.cancel(september), CLOSED);
  // The payment is in the open month; undoing it does not open the closed payroll.
  s.run({ type: 'bank.cancel', ...s.ref(payment), reason: 'Sınaq' });
  s.refused(() => s.cancel(september), CLOSED);
});

test('P2: a correction keeps the first entry, reverses it in red on its own date, then posts anew', (t) => {
  const s = setup(t);
  const entries = () =>
    s.f.db
      .all(
        `SELECT e.source_version AS v, e.storno AS red, e.date, p.dt_account AS dt, p.kt_account AS kt,
           p.dt_s1, p.kt_s1, p.amount
         FROM postings p JOIN entries e ON e.id=p.entry_id WHERE e.source_type='payroll' ORDER BY p.rowid`,
      )
      .map((r) => ({ ...r }));
  const doc = s.save('2026-12', s.lines('2026-12'));
  const first = entries();
  s.save('2027-01', s.lines('2027-01', '600'), doc);
  const all = entries();
  assert.deepEqual(all.slice(0, first.length), first);
  assert.deepEqual(
    all.slice(first.length, 2 * first.length),
    first.map((p) => ({ ...p, red: 1n, amount: -(p.amount as bigint) })),
  );
  const fresh = all.slice(2 * first.length);
  assert.ok(fresh.length && fresh.every((p) => p.date === '2027-01-31' && p.red === 0n));
  assert.deepEqual([s.owed(s.a), s.owed(s.b)], [52_700n, 86_500n]);
});

test('P2: a payment written to the wrong employee is corrected in its line, the money stays', (t) => {
  const s = setup(t);
  s.save('2026-09', s.lines('2026-09'));
  const paid = s.pay('2026-10-05', [[s.a, '865']]);
  const money = () =>
    s.f.db.get("SELECT SUM(debit-credit) AS b FROM registers WHERE account='223.01'")!.b;
  const before = money();
  s.f.bank('out', '2026-10-05', s.account, [s.f.bankLine('533', [s.b], '865')], {
    ...s.ref(paid),
    number: paid.number!,
  });
  assert.equal(money(), before);
  assert.deepEqual([s.owed(s.a), s.owed(s.b)], [86_500n, 0n]);
});

// Lowering a paid salary, removing a paid employee ---------------------------------------------

const OVERPAID = /artıq ödəniş yaradır/;
const without = (list: { employeeId: string }[], employee: string) =>
  list.filter((l) => l.employeeId !== employee);

test('P2: lowering a paid salary needs a reason and the very overpayment it leaves', (t) => {
  const s = setup(t);
  const doc = s.save('2026-09', s.lines('2026-09'));
  const payment = s.pay('2026-10-05', [[s.a, '865']]);
  const low = s.lines('2026-09', '600');
  s.refused(() => s.save('2026-09', low, doc), /İşçi A — ödənilib 865\.00.*527\.00.*338\.00/);
  s.refused(() => s.save('2026-09', low, doc, [[s.a, '300']]), OVERPAID);
  s.refused(() => s.save('2026-09', low, doc, [[s.b, '338']]), OVERPAID);
  s.refused(
    () =>
      s.run({
        type: 'payroll.save',
        month: '2026-09',
        lines: low,
        ...s.ref(doc),
        overpaid: { reason: '  ', lines: [{ employeeId: s.a, amount: '338.00' }] },
      }),
    /səbəb/i,
  );
  const money = () =>
    JSON.stringify(
      s.f.db.all("SELECT * FROM postings WHERE kt_account='223.01' ORDER BY rowid"),
      (_, v: unknown) => (typeof v === 'bigint' ? String(v) : v),
    );
  const before = money();
  const lowered = s.save('2026-09', low, doc, [[s.a, '338.00']]);
  assert.equal(money(), before, 'the payment is as it was');
  assert.equal(s.owed(s.a), -33_800n);
  assert.deepEqual(s.paidOf(lowered), [['İşçi A', '865.00', '338.00']]);
  const audit = s.f.db.all(
    "SELECT detail FROM audit WHERE action LIKE 'Düzəliş%' ORDER BY seq DESC LIMIT 1",
  );
  assert.match(JSON.stringify(audit), /Maaş səhv yazılıb.*338\.00/);
  s.refused(() => s.cancel(lowered), /865\.00.*338\.00 AZN artıq ödənişdir/);
  // Nothing new to confirm: the overpayment does not grow.
  const again = s.save('2026-09', s.lines('2026-09', '700'), lowered);
  assert.equal(s.paidOf(again)[0]![1], '865.00');
  assert.ok(payment.id);
});

test('P2: a confirmation of an overpayment that is no longer there saves nothing', (t) => {
  const s = setup(t);
  const doc = s.save('2026-09', s.lines('2026-09'));
  const payment = s.pay('2026-10-05', [[s.a, '865']]);
  s.run({ type: 'bank.cancel', ...s.ref(payment), reason: 'Sınaq' });
  const low = s.lines('2026-09', '600');
  s.refused(() => s.save('2026-09', low, doc, [[s.a, '338']]), /Ödəniş dəyişib/);
  s.save('2026-09', low, doc);
});

test('P2: the overpayment is not taken for the next month’s payment and is not withheld', (t) => {
  const s = setup(t);
  const doc = s.save('2026-09', s.lines('2026-09'));
  s.pay('2026-10-05', [[s.a, '865']]);
  const lowered = s.save('2026-09', s.lines('2026-09', '600'), doc, [[s.a, '338']]);
  const october = s.save('2026-10', s.lines('2026-10'));
  assert.equal(s.owed(s.a), 52_700n, '865.00 of October less 338.00, by the balance alone');
  assert.deepEqual(s.paidOf(october), []);
  s.cancel(october);
  const paidOctober = s.save('2026-10', s.lines('2026-10'));
  s.pay('2026-11-05', [[s.a, '865']]);
  s.refused(() => s.cancel(paidOctober), /865\.00/);
  assert.deepEqual(s.paidOf(lowered), [['İşçi A', '865.00', '338.00']]);
});

test('P2 (P3): a paid employee taken out of the payroll still keeps it from being cancelled', (t) => {
  const s = setup(t);
  const doc = s.save('2026-09', s.lines('2026-09'));
  const payment = s.pay('2026-10-05', [[s.a, '865']]);
  const rest = without(s.lines('2026-09'), s.a);
  s.refused(() => s.save('2026-09', rest, doc), /İşçi A.*865\.00/);
  const removed = s.save('2026-09', rest, doc, [[s.a, '865']]);
  assert.equal(s.owed(s.a), -86_500n);
  assert.deepEqual(s.paidOf(removed), [['İşçi A', '865.00', '865.00']]);
  s.refused(() => s.cancel(removed), /İşçi A.*865\.00/);
  // Another correction does not lose sight of them, nor does it ask again.
  const later = s.save('2026-09', without(s.lines('2026-09'), s.a), {
    ...removed,
  });
  s.refused(() => s.cancel(later), /İşçi A.*865\.00/);
  // October's payroll of the same employee is unpaid: nothing holds it.
  s.cancel(s.save('2026-10', s.lines('2026-10')));
  // Put back, the money is the salary's again.
  const back = s.save('2026-09', s.lines('2026-09'), later);
  assert.deepEqual(s.paidOf(back), [['İşçi A', '865.00', '0.00']]);
  s.run({ type: 'bank.cancel', ...s.ref(payment), reason: 'Sınaq' });
  s.cancel(back);
  assert.deepEqual([s.owed(s.a), s.owed(s.b)], [0n, 0n]);
});

test('P2: a removed employee never paid for this document does not hold it', (t) => {
  const s = setup(t);
  const september = s.save('2026-09', s.lines('2026-09'));
  const october = s.save('2026-10', s.lines('2026-10'));
  s.pay('2026-10-05', [[s.a, '865']]);
  // The money is September's: October is corrected and cancelled freely.
  const rest = s.save('2026-10', without(s.lines('2026-10'), s.a), october);
  s.cancel(rest);
  s.refused(() => s.cancel(september), PAID);
});

test('P2: a payment undone or given back closes the overpayment; a later payment is not taken for it', (t) => {
  const s = setup(t);
  const doc = s.save('2026-09', s.lines('2026-09'));
  const payment = s.pay('2026-10-05', [[s.a, '865']]);
  const lowered = s.save('2026-09', s.lines('2026-09', '600'), doc, [[s.a, '338']]);
  // Part of it, then the rest: only money closes it.
  s.f.bank('in', '2026-10-07', s.account, [s.f.bankLine('533', [s.a], '100')]);
  assert.deepEqual(s.paidOf(lowered), [['İşçi A', '765.00', '238.00']]);
  const back = s.f.bank('in', '2026-10-08', s.account, [s.f.bankLine('533', [s.a], '238')]);
  assert.deepEqual(s.paidOf(lowered), [['İşçi A', '527.00', '0.00']]);
  s.run({ type: 'bank.cancel', ...s.ref(back), reason: 'Sınaq' });
  assert.deepEqual(s.paidOf(lowered), [['İşçi A', '765.00', '238.00']]);
  // The payment itself was wrong and is undone: new money pays the months as they stand now.
  s.run({ type: 'bank.cancel', ...s.ref(payment), reason: 'Sınaq' });
  const october = s.save('2026-10', s.lines('2026-10'));
  s.pay('2026-11-05', [[s.a, '1492']]);
  assert.deepEqual(s.paidOf(lowered), [['İşçi A', '527.00', '0.00']]);
  assert.deepEqual(s.paidOf(october), [['İşçi A', '865.00', '0.00']]);
});

test('P2: overpayments of several employees are confirmed one by one; a part payment counts as it is', (t) => {
  const s = setup(t);
  const doc = s.save('2026-09', s.lines('2026-09'));
  s.pay('2026-10-05', [
    [s.a, '865'],
    [s.b, '300'],
  ]);
  const low = s.lines('2026-09').map((l) => ({ ...l, salary: '600' }));
  // B was paid 300.00 of 527.00: nothing beyond it.
  const lowered = s.save('2026-09', low, doc, [[s.a, '338']]);
  const lower = low.map((l) => ({ ...l, salary: '200' }));
  s.refused(() => s.save('2026-09', lower, lowered, [[s.a, '683']]), /İşçi B/);
  assert.deepEqual(
    s.paidOf(lowered).map((x) => x.slice(0, 2)),
    [
      ['İşçi A', '865.00'],
      ['İşçi B', '300.00'],
    ],
  );
});

// What is money on 533 and what is not ----------------------------------------------------------

test('P2 (P5): an accrual written by hand is not money given back', (t) => {
  const s = setup(t);
  const doc = s.save('2026-09', s.lines('2026-09'));
  s.pay('2026-10-05', [[s.a, '100']]);
  const expense = s.f.item('expenseItem', 'Bank xidmətləri');
  s.f.operation('2026-10-06', [s.f.line('721', [expense], '533', [s.a], '100')]);
  s.refused(() => s.cancel(doc), /İşçi A.*100\.00/);
});

test('P2: tax withheld by hand (Dt 533 / Kt 521.03) is not a payment', (t) => {
  const s = setup(t);
  const doc = s.save('2026-09', s.lines('2026-09'));
  const kind = s.f.item('paymentKind', 'Vergi (haqq)');
  s.f.operation('2026-10-05', [s.f.line('533', [s.a], '521.03', [kind], '100')]);
  assert.deepEqual(s.paidOf(doc), []);
  s.cancel(doc);
});

test('P2: money is divided once — a withholding by hand closes its month without money', (t) => {
  const s = setup(t);
  const kind = s.f.item('paymentKind', 'Vergi (haqq)');
  const september = s.save('2026-09', s.lines('2026-09'));
  s.f.operation('2026-10-01', [s.f.line('533', [s.a], '521.03', [kind], '100')]);
  s.pay('2026-10-05', [[s.a, '765']]);
  const october = s.save('2026-10', s.lines('2026-10'));
  s.pay('2026-11-05', [[s.a, '865']]);
  assert.equal(s.owed(s.a), 0n);
  // 1 630.00 was paid: 765.00 and 865.00, not 865.00 twice.
  assert.deepEqual(s.paidOf(september), [['İşçi A', '765.00', '0.00']]);
  assert.deepEqual(s.paidOf(october), [['İşçi A', '865.00', '0.00']]);
  s.refused(() => s.cancel(september), /İşçi A üzrə 765\.00/);
  s.refused(() => s.cancel(october), /İşçi A üzrə 865\.00/);
  // The refusal names the money of this very month.
  const numbers = s.f.db
    .all("SELECT number FROM bank_documents WHERE direction='out' ORDER BY date")
    .map((r) => String(r.number));
  s.refused(() => s.cancel(september), new RegExp(`\\(${numbers[0]}\\)`));
  s.refused(() => s.cancel(october), new RegExp(`\\(${numbers[1]}\\)`));
});

test('P2: a correction counts what was withheld: 765.00 paid and 100.00 withheld of 865.00', (t) => {
  const s = setup(t);
  const kind = s.f.item('paymentKind', 'Vergi (haqq)');
  const september = s.save('2026-09', s.lines('2026-09'));
  const withheld = s.f.operation('2026-10-01', [s.f.line('533', [s.a], '521.03', [kind], '100')]);
  s.pay('2026-10-05', [[s.a, '765']]);
  const october = s.save('2026-10', s.lines('2026-10'));
  const payment = s.pay('2026-11-05', [[s.a, '865']]);
  // 527.00 − 100.00 withheld leaves 427.00 to pay: 338.00 of the 765.00 is too much, as on 533.
  const low = s.lines('2026-09', '600');
  s.refused(
    () => s.save('2026-09', low, september),
    /ödənilib 765\.00, əl ilə tutulub 100\.00.*527\.00.*338\.00/,
  );
  s.refused(() => s.save('2026-09', low, september, [[s.a, '238']]), OVERPAID);
  const lowered = s.save('2026-09', low, september, [[s.a, '338']]);
  assert.equal(s.owed(s.a), -33_800n);
  assert.deepEqual(s.paidOf(lowered), [['İşçi A', '765.00', '338.00']]);
  assert.deepEqual(s.paidOf(october), [['İşçi A', '865.00', '0.00']]);
  // October's payment undone: September still has its own money, October is free.
  s.run({ type: 'bank.cancel', ...s.ref(payment), reason: 'Sınaq' });
  s.refused(() => s.cancel(lowered), /765\.00.*338\.00 AZN artıq ödənişdir/);
  s.cancel(october);
  // The withholding undone: only what is beyond 527.00 is too much.
  s.run({ type: 'operation.cancel', ...s.ref(withheld), reason: 'Sınaq' });
  assert.deepEqual(s.paidOf(lowered), [['İşçi A', '765.00', '238.00']]);
});

test('P2: removing the employee leaves the money with its own month, the withholding is no payment', (t) => {
  const s = setup(t);
  const kind = s.f.item('paymentKind', 'Vergi (haqq)');
  const september = s.save('2026-09', s.lines('2026-09'));
  s.f.operation('2026-10-01', [s.f.line('533', [s.a], '521.03', [kind], '100')]);
  s.pay('2026-10-05', [[s.a, '765']]);
  const october = s.save('2026-10', s.lines('2026-10'));
  const removed = s.save('2026-09', without(s.lines('2026-09'), s.a), september, [[s.a, '765']]);
  assert.deepEqual(s.paidOf(removed), [['İşçi A', '765.00', '765.00']]);
  assert.deepEqual(s.paidOf(october), []);
  s.refused(() => s.cancel(removed), /765\.00/);
  s.cancel(october);
});

test('P2: whatever is written on 533, no qəpik is given to two payrolls', (t) => {
  const s = setup(t);
  const kind = s.f.item('paymentKind', 'Vergi (haqq)');
  const expense = s.f.item('expenseItem', 'Bank xidmətləri');
  const minor = (v: string) => BigInt(v.replace('.', ''));
  // A fixed sequence, the same on every run.
  let seed = 20261219;
  const next = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * n);
  };
  const months = ['2026-09', '2026-10', '2026-11', '2026-12'];
  const docs = months.map((m) => s.save(m, s.lines(m)));
  for (let step = 0; step < 60; step += 1) {
    const date = `${months[next(4)]}-${String(1 + next(28)).padStart(2, '0')}`;
    const amount = String(50 + next(900));
    const what = next(6);
    if (what <= 1) s.pay(date, [[s.a, amount]]);
    else if (what === 2)
      s.f.operation(date, [s.f.line('533', [s.a], '521.03', [kind], String(10 + next(90)))]);
    else if (what === 3)
      s.f.operation(date, [s.f.line('721', [expense], '533', [s.a], String(10 + next(90)))]);
    else if (what === 4)
      s.f.bank('in', date, s.account, [s.f.bankLine('533', [s.a], String(10 + next(200)))]);
    else {
      const i = next(4);
      const list = s.lines(months[i]!, String(400 + next(900)));
      try {
        docs[i] = s.save(months[i]!, list, docs[i]);
      } catch (e) {
        const over = /İşçi A — .*artıq ödəniş ([\d.]+) AZN/.exec((e as Error).message);
        assert.ok(over, String(e));
        docs[i] = s.save(months[i]!, list, docs[i], [[s.a, over[1]!]]);
      }
    }
    const money = s.f.db.get(
      `SELECT COALESCE(SUM(CASE WHEN dt_account='533' THEN amount ELSE -amount END),0) AS b FROM postings
       WHERE (dt_account='533' AND dt_s1=?1 AND kt_account LIKE '22%')
          OR (kt_account='533' AND kt_s1=?1 AND dt_account LIKE '22%')`,
      s.a,
    )!.b as bigint;
    const parts = docs.flatMap((d) => s.paidOf(d));
    const given = parts.reduce((x, p) => x + minor(p[1]!), 0n);
    assert.ok(given <= (money > 0n ? money : 0n), `step ${step}: ${given} of ${money}`);
    assert.ok(parts.every((p) => minor(p[2]!) <= minor(p[1]!)));
  }
});

test('P2: the payslip and the settlements tell payments, returns, accruals and withholdings apart', (t) => {
  const s = setup(t);
  s.save('2026-09', s.lines('2026-09'));
  const expense = s.f.item('expenseItem', 'Bank xidmətləri');
  const kind = s.f.item('paymentKind', 'Vergi (haqq)');
  s.pay('2026-10-05', [[s.a, '865']]);
  s.f.bank('in', '2026-10-06', s.account, [s.f.bankLine('533', [s.a], '65')]);
  s.f.operation('2026-10-07', [
    s.f.line('721', [expense], '533', [s.a], '100'),
    s.f.line('533', [s.a], '521.03', [kind], '10'),
  ]);
  const slip = s.f.query<PayslipView>({
    type: 'payslip',
    companyId: s.f.companyId,
    employeeId: s.a,
    month: '2026-10',
  });
  assert.deepEqual(
    [slip.accrued, slip.withheld, slip.paid].map((l) => l.map((x) => x.amount)),
    [['100.00'], ['10.00'], ['865.00', '-65.00']],
  );
  assert.deepEqual([slip.opening, slip.closing], ['865.00', '155.00']);
  const row = s.f
    .query<PayrollSettlementRow[]>({
      type: 'payrollSettlements',
      companyId: s.f.companyId,
      from: '2026-10-01',
      to: '2026-10-31',
    })
    .find((x) => x.employeeId === s.a)!;
  assert.deepEqual(
    [row.accrued, row.withheld, row.paid, row.closing],
    ['100.00', '10.00', '800.00', '155.00'],
  );
});

// Today's behaviour, not a decision -------------------------------------------------------------

test('P2 hazırkı: moving a paid payroll past an unpaid month hands its payment to that month', (t) => {
  const s = setup(t);
  const september = s.save('2026-09', s.lines('2026-09'));
  const october = s.save('2026-10', s.lines('2026-10'));
  s.pay('2026-10-05', [[s.a, '865']]);
  s.refused(() => s.save('2026-10', s.lines('2026-10'), september), /ayda bir sənəd/);
  const moved = s.save('2026-11', s.lines('2026-11'), september);
  s.refused(() => s.cancel(october), PAID);
  s.cancel(moved);
  assert.equal(s.owed(s.a), 0n);
});

test('P2 hazırkı: an opening debit and Dt 533 / Kt 244 hold the payroll as paid', (t) => {
  for (const [account, sk] of [
    ['343', (): string[] => []],
    ['244.01', (a: string) => [a]],
  ] as const) {
    const s = setup(t);
    s.f.operation('2026-08-01', [s.f.line('533', [s.a], account, sk(s.a), '100')]);
    const doc = s.save('2026-09', s.lines('2026-09'));
    s.refused(() => s.cancel(doc), /İşçi A.*100\.00/);
  }
});

test('P2 hazırkı: an overpayment moved to 244 by hand leaves 533 and can be withheld by hand', (t) => {
  const s = setup(t);
  const doc = s.save('2026-09', s.lines('2026-09'));
  s.pay('2026-10-05', [[s.a, '865']]);
  const lowered = s.save('2026-09', s.lines('2026-09', '600'), doc, [[s.a, '338']]);
  s.f.operation('2026-10-08', [s.f.line('244.01', [s.a], '533', [s.a], '338')]);
  assert.equal(s.owed(s.a), 0n);
  assert.deepEqual(s.paidOf(lowered), [['İşçi A', '527.00', '0.00']]);
  s.save(
    '2026-10',
    s.lines('2026-10').map((l) =>
      l.employeeId === s.a
        ? {
            ...l,
            deductions: [{ account: '244.01', sk: [s.a], amount: '338', memo: 'Artıq ödəniş' }],
          }
        : l,
    ),
  );
  assert.equal(s.owed(s.a), 52_700n);
});
