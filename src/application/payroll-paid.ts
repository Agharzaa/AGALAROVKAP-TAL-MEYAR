/**
 * P2 (QERARLAR 2026-12-19): which money paid to an employee belongs to which payroll document.
 *
 * Nothing in the books ties a payment to a payroll: both meet on 533 by employee. Money settles the
 * payrolls in date order. When a paid line is lowered or its employee is removed, the money it had
 * stays with that document as an overpayment until the employee gives it back; it is never taken
 * for the payment of another month. The journal alone is read, in the order it was written, so
 * corrections made before this rule are seen too.
 */
import type { Minor } from '../domain/money.js';
import { kindOf533 } from '../domain/payroll.js';
import type { Db } from '../infrastructure/sqlite/db.js';

const PAYROLL = 'payroll';

/** What a document has of an employee's money. */
export interface PaidPart {
  /** Money of this document, the overpayment included. */
  paid: Minor;
  /** Payable by the document's current version; 0 for an employee no longer in it. */
  net: Minor;
  /** Paid beyond what the document gives now. */
  excess: Minor;
  /** Numbers of the employee's payment documents, the latest first (at most 3). */
  payers: string[];
}

interface Claim {
  date: string;
  net: Minor;
  /** Money the document had when its line was lowered below it; 0 when it was not. */
  kept: Minor;
}
interface Fact {
  type: string;
  id: string;
  number: string;
  version: number;
  storno: boolean;
  date: string;
  kind: ReturnType<typeof kindOf533>;
  /** Signed: what the company owes the employee grows (+) or falls (−). */
  amount: Minor;
}

const size = (c: Claim) => (c.net > c.kept ? c.net : c.kept);

class Ledger533 {
  private claims = new Map<string, Claim>();
  private manual: { date: string; amount: Minor }[] = [];
  private money = 0n;

  private part(id: string): Minor {
    const c = this.claims.get(id);
    if (!c) return 0n;
    let before = 0n;
    for (const [other, x] of this.claims) if (other !== id && x.date < c.date) before += size(x);
    for (const x of this.manual) if (x.date < c.date) before += x.amount;
    const left = this.money - (before > 0n ? before : 0n);
    return left <= 0n ? 0n : left < size(c) ? left : size(c);
  }

  /** The document now gives the employee `net`: money it had beyond that stays with it. */
  set(id: string, date: string, net: Minor) {
    const had = this.part(id);
    this.claims.set(id, { date, net, kept: had > net ? had : 0n });
  }
  /** A cancelled document has no money: what was paid is free for the others. */
  drop(id: string) {
    this.claims.delete(id);
  }
  pay(amount: Minor) {
    this.money += amount;
  }
  /** Money given back closes the overpayments first, the oldest first. */
  giveBack(amount: Minor) {
    this.money -= amount;
    let left = amount;
    for (const c of [...this.claims.values()].sort((a, b) => (a.date < b.date ? -1 : 1))) {
      const over = c.kept - c.net;
      if (left <= 0n || over <= 0n) continue;
      const take = over < left ? over : left;
      c.kept -= take;
      left -= take;
    }
  }
  /** Accrued (+) or withheld (−) outside the payrolls. */
  adjust(date: string, amount: Minor) {
    this.manual.push({ date, amount });
  }
  result(id: string, payers: string[]): PaidPart | null {
    const c = this.claims.get(id);
    if (!c) return null;
    const paid = this.part(id);
    return { paid, net: c.net, excess: paid > c.net ? paid - c.net : 0n, payers };
  }
}

/** Every employee any version of the payroll document had, with the money it has of them now. */
export function paidParts(db: Db, companyId: string, documentId: string): Map<string, PaidPart> {
  // Every version's posting entry of the payrolls: where a correction leads.
  const posted = new Map<string, string>();
  for (const e of db.all(
    'SELECT source_id, source_version, date FROM entries WHERE company_id=? AND source_type=? AND storno=0',
    companyId,
    PAYROLL,
  ))
    posted.set(`${String(e.source_id)}:${String(e.source_version)}`, String(e.date));

  const facts = new Map<string, Fact[]>();
  const concerned = new Set<string>();
  for (const r of db.all(
    `SELECT e.source_type AS type, e.source_id AS id, e.source_number AS number,
       e.source_version AS version, e.storno AS storno, p.date AS date, p.amount AS amount,
       p.dt_account AS da, p.dt_s1 AS d1, p.kt_account AS ka, p.kt_s1 AS k1
     FROM postings p JOIN entries e ON e.id=p.entry_id
     WHERE p.company_id=? AND (p.dt_account='533' OR p.kt_account='533')
     ORDER BY e.rowid, p.rowid`,
    companyId,
  )) {
    const sides = [
      ['dt', String(r.da), String(r.d1), String(r.ka)],
      ['kt', String(r.ka), String(r.k1), String(r.da)],
    ] as const;
    for (const [side, account, employee, counter] of sides) {
      if (account !== '533') continue;
      const amount = r.amount as bigint;
      const fact: Fact = {
        type: String(r.type),
        id: String(r.id),
        number: String(r.number),
        version: Number(r.version),
        storno: r.storno === 1n,
        date: String(r.date),
        kind: kindOf533(side, counter),
        amount: side === 'kt' ? amount : -amount,
      };
      const list = facts.get(employee) ?? [];
      list.push(fact);
      facts.set(employee, list);
      if (fact.type === PAYROLL && fact.id === documentId) concerned.add(employee);
    }
  }

  const out = new Map<string, PaidPart>();
  for (const employee of concerned) {
    const part = replay(facts.get(employee)!, posted, documentId);
    if (part) out.set(employee, part);
  }
  return out;
}

function replay(list: Fact[], posted: Map<string, string>, documentId: string): PaidPart | null {
  type Role = 'paid' | 'back' | 'other';
  const role = (f: Fact): Role =>
    f.kind === 'payment' || f.kind === 'otherDebit'
      ? 'paid'
      : f.kind === 'return' || f.kind === 'otherCredit'
        ? 'back'
        : 'other';
  // A version of a payroll is one amount, known at its first line. Any other document counts as it
  // stands in the end (a payment corrected or cancelled later was never that payment).
  const nets = new Map<string, Minor>();
  const finals = new Map<string, { role: Role; number: string; date: string; sum: Minor }>();
  const key = (f: Fact) => `${role(f)}:${f.type}:${f.id}`;
  for (const f of list) {
    if (f.type === PAYROLL) {
      const k = `${f.id}:${f.version}`;
      if (!f.storno) nets.set(k, (nets.get(k) ?? 0n) + f.amount);
      continue;
    }
    const sum = (finals.get(key(f))?.sum ?? 0n) + f.amount;
    finals.set(key(f), { role: role(f), number: f.number, date: f.date, sum });
  }
  const ledger = new Ledger533();
  const seen = new Set<string>();
  for (const f of list) {
    // A payroll's storno leads to its next version (the employee may be gone from it) or to none.
    const k = f.type === PAYROLL ? `${f.id}:${f.storno ? f.version + 1 : f.version}` : key(f);
    if (seen.has(k)) continue;
    seen.add(k);
    if (f.type === PAYROLL) {
      const date = posted.get(k);
      if (date === undefined) ledger.drop(f.id);
      else ledger.set(f.id, date, nets.get(k) ?? 0n);
      continue;
    }
    const x = finals.get(k)!;
    if (x.role === 'paid') ledger.pay(-x.sum);
    else if (x.role === 'back') ledger.giveBack(x.sum);
    else ledger.adjust(x.date, x.sum);
  }
  return ledger.result(
    documentId,
    [...finals.values()]
      .filter((x) => x.role === 'paid' && x.sum < 0n)
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, 3)
      .map((x) => x.number),
  );
}
