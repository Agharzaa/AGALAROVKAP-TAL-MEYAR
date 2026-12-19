/**
 * P2 (QERARLAR 2026-12-19): which money paid to an employee belongs to which payroll document.
 *
 * Nothing in the books ties a payment to a payroll: both meet on 533 by employee. What settles the
 * debt — money, and tax withheld by hand, which is no money but closes the debt too — is laid on
 * what was accrued, both in date order, every qəpik once: the parts of all documents together are
 * never more than what was paid. When a paid line is lowered or its employee is removed, what it had
 * stays with that document until the money is given back; it is never taken for another month. The
 * journal alone is read, in the order it was written, so corrections made before this rule count too.
 */
import type { Minor } from '../domain/money.js';
import { kindOf533, overpaidOf } from '../domain/payroll.js';
import type { Db } from '../infrastructure/sqlite/db.js';

const PAYROLL = 'payroll';

/** What a document has of an employee's money. */
export interface PaidPart {
  /** Money of this document, the overpayment included. */
  paid: Minor;
  /** Withheld by hand outside the payrolls and laid on this document: not a payment. */
  withheld: Minor;
  /** Payable by the document's current version; 0 for an employee no longer in it. */
  net: Minor;
  /** Paid beyond what the document gives now. */
  excess: Minor;
  /** Numbers of the payment documents whose money it is, the latest first (at most 3). */
  payers: string[];
}

/** What settles the debt to the employee. */
interface Source {
  money: boolean;
  date: string;
  number: string;
  amount: Minor;
}
interface Part {
  source: Source;
  amount: Minor;
}
interface Claim {
  date: string;
  net: Minor;
  /** What the document had when its line was lowered below it; empty when it was not. */
  kept: Part[];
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

const byDate = (a: { date: string }, b: { date: string }) =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
const sum = (parts: readonly Part[], money: boolean) =>
  parts.reduce((s, x) => (x.source.money === money ? s + x.amount : s), 0n);
const totals = (parts: readonly Part[]) => ({
  paid: sum(parts, true),
  withheld: sum(parts, false),
});

class Ledger533 {
  private claims = new Map<string, Claim>();
  private sources: Source[] = [];
  private returns: { date: string; amount: Minor }[] = [];
  private accruals = 0;

  /** Lays every source on the claims once. */
  private allocate(): Map<string, Part[]> {
    const free = new Map(this.sources.map((s) => [s, s.amount]));
    const take = (source: Source, wanted: Minor): Minor => {
      const left = free.get(source) ?? 0n;
      const amount = left < wanted ? left : wanted;
      if (amount <= 0n) return 0n;
      free.set(source, left - amount);
      return amount;
    };
    const claims = [...this.claims].sort(([, a], [, b]) => byDate(a, b));
    const out = new Map<string, Part[]>(claims.map(([id]) => [id, []]));
    // What an overpaid document had stays with it.
    for (const [id, c] of claims)
      for (const k of c.kept) {
        const amount = take(k.source, k.amount);
        if (amount) out.get(id)!.push({ source: k.source, amount });
      }
    const sources = [...this.sources].sort(byDate);
    // Other money given back undoes the last payments before it, then any.
    const money = sources.filter((s) => s.money);
    for (const r of this.returns) {
      let left = r.amount;
      const before = money.filter((s) => s.date <= r.date).reverse();
      const after = money.filter((s) => s.date > r.date);
      for (const s of [...before, ...after]) left -= take(s, left);
    }
    // The oldest debt is settled by the earliest source.
    let i = 0;
    for (const [id, c] of claims) {
      let open = c.kept.length ? 0n : c.net;
      while (open > 0n && i < sources.length) {
        const amount = take(sources[i]!, open);
        if (amount) {
          out.get(id)!.push({ source: sources[i]!, amount });
          open -= amount;
        }
        if (open > 0n) i += 1;
      }
    }
    return out;
  }

  /** The document now gives the employee `net`: what it had beyond that stays with it. */
  set(id: string, date: string, net: Minor) {
    const had = this.allocate().get(id) ?? [];
    this.claims.set(id, { date, net, kept: overpaidOf(totals(had), net) > 0n ? had : [] });
  }
  /** A cancelled document has no money: what was paid is free for the others. */
  drop(id: string) {
    this.claims.delete(id);
  }
  settle(money: boolean, date: string, number: string, amount: Minor) {
    this.sources.push({ money, date, number, amount });
  }
  /** Accrued outside the payrolls: a debt like theirs. */
  accrue(date: string, net: Minor) {
    this.claims.set(`accrual:${(this.accruals += 1)}`, { date, net, kept: [] });
  }
  /** Money given back closes the overpayments first, the oldest first. */
  giveBack(date: string, amount: Minor) {
    let left = amount;
    for (const c of [...this.claims.values()].sort(byDate)) {
      let over = overpaidOf(totals(c.kept), c.net);
      for (const k of [...c.kept].reverse()) {
        if (!k.source.money || over <= 0n || left <= 0n) continue;
        const part = [k.amount, over, left].reduce((a, b) => (a < b ? a : b));
        k.amount -= part;
        k.source.amount -= part;
        over -= part;
        left -= part;
      }
      if (overpaidOf(totals(c.kept), c.net) === 0n) c.kept = [];
    }
    if (left > 0n) this.returns.push({ date, amount: left });
  }
  result(id: string): PaidPart | null {
    const c = this.claims.get(id);
    if (!c) return null;
    const parts = this.allocate().get(id)!;
    const had = totals(parts);
    const payers = parts.filter((x) => x.source.money).sort((a, b) => byDate(b.source, a.source));
    return {
      ...had,
      net: c.net,
      excess: overpaidOf(had, c.net),
      payers: [...new Set(payers.map((x) => x.source.number))].slice(0, 3),
    };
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
  type Role = 'money' | 'withheld' | 'accrual';
  const role = (f: Fact): Role =>
    f.kind === 'withheld' || f.kind === 'accrual' ? f.kind : 'money';
  // A version of a payroll is one amount, known at its first line. Any other document counts as it
  // stands in the end (a payment corrected or cancelled later was never that payment). Money in and
  // out are kept apart by their side.
  const nets = new Map<string, Minor>();
  const finals = new Map<string, { role: Role; number: string; date: string; sum: Minor }>();
  const key = (f: Fact) =>
    `${role(f)}:${f.kind === 'return' || f.kind === 'otherCredit' ? 'back' : ''}:${f.type}:${f.id}`;
  for (const f of list) {
    if (f.type === PAYROLL) {
      const k = `${f.id}:${f.version}`;
      if (!f.storno) nets.set(k, (nets.get(k) ?? 0n) + f.amount);
      continue;
    }
    const total = (finals.get(key(f))?.sum ?? 0n) + f.amount;
    finals.set(key(f), { role: role(f), number: f.number, date: f.date, sum: total });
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
    // A red entry turns its side: the sign, not the side, says what the document did.
    const x = finals.get(k)!;
    if (x.sum < 0n) ledger.settle(x.role === 'money', x.date, x.number, -x.sum);
    else if (x.sum > 0n && x.role === 'money') ledger.giveBack(x.date, x.sum);
    else if (x.sum > 0n) ledger.accrue(x.date, x.sum);
  }
  return ledger.result(documentId);
}
