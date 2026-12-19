/**
 * P2 — a payroll that was paid (QERARLAR 2026-12-19; open questions: MUHASIB-SUALLARI §37).
 * "P2:" tests hold the approved rule and the ledger's invariants. "P2 hazırkı:" tests only record
 * what the program does today where no rule is decided yet: they are expected to change with it.
 * The `todo` tests are known gaps in the approved rule.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { PayrollFillLine } from '../../src/contracts/queries.js';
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
  const save = (month: string, list: object[], d?: Doc) =>
    run({ type: 'payroll.save', month, lines: list, ...(d ? ref(d) : {}) });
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
  return { f, run, account, a, b, lines, save, cancel, pay, ref, owed, refused };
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

// Known gaps in the approved rule --------------------------------------------------------------

test(
  'P2: removing the paid employee first does not open the cancelling',
  { todo: 'P3: yoxlama yalnız cari versiyanın işçilərinə baxır (MUHASIB-SUALLARI §37)' },
  (t) => {
    const s = setup(t);
    const doc = s.save('2026-09', s.lines('2026-09'));
    s.pay('2026-10-05', [[s.a, '865']]);
    const without = s.save(
      '2026-09',
      s.lines('2026-09').filter((l) => l.employeeId !== s.a),
      doc,
    );
    s.refused(() => s.cancel(without), PAID);
  },
);

test(
  'P2: an accrual written by hand is not money given back',
  { todo: 'P5: Dt 721 / Kt 533 qaytarılan pul sayılır (MUHASIB-SUALLARI §37)' },
  (t) => {
    const s = setup(t);
    const doc = s.save('2026-09', s.lines('2026-09'));
    s.pay('2026-10-05', [[s.a, '100']]);
    const expense = s.f.item('expenseItem', 'Bank xidmətləri');
    s.f.operation('2026-10-06', [s.f.line('721', [expense], '533', [s.a], '100')]);
    s.refused(() => s.cancel(doc), PAID);
  },
);

// Today's behaviour, not a decision -------------------------------------------------------------

test('P2 hazırkı: lowering a paid salary is saved, the excess is taken as the next month’s payment', (t) => {
  const s = setup(t);
  const doc = s.save('2026-09', s.lines('2026-09'));
  s.pay('2026-10-05', [[s.a, '865']]);
  const lowered = s.save('2026-09', s.lines('2026-09', '600'), doc);
  assert.equal(s.owed(s.a), -33_800n);
  s.refused(() => s.cancel(lowered), PAID);
  const october = s.save('2026-10', s.lines('2026-10'));
  assert.equal(s.owed(s.a), 52_700n, '865.00 of October less 338.00');
  s.refused(() => s.cancel(october), /338\.00/);
});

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

test('P2 hazırkı: tax withheld by hand (Dt 533 / Kt 521.03) also counts as paid', (t) => {
  const s = setup(t);
  const doc = s.save('2026-09', s.lines('2026-09'));
  const kind = s.f.item('paymentKind', 'Vergi (haqq)');
  s.f.operation('2026-10-05', [s.f.line('533', [s.a], '521.03', [kind], '100')]);
  s.refused(() => s.cancel(doc), PAID);
});

test('P2 hazırkı: an overpaid 338.00 moved to 244 is withheld from the next payroll', (t) => {
  const s = setup(t);
  const doc = s.save('2026-09', s.lines('2026-09'));
  s.pay('2026-10-05', [[s.a, '865']]);
  s.save('2026-09', s.lines('2026-09', '600'), doc);
  s.f.operation('2026-10-08', [s.f.line('244.01', [s.a], '533', [s.a], '338')]);
  assert.equal(s.owed(s.a), 0n);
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
