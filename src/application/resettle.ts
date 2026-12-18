/**
 * U3 (stage 2 audit, 19.12.2026): payments settle invoices by date, not by the order they were
 * entered, changed or cancelled in. A bank or cash document takes the invoices as they stood on its
 * own date (openInvoices). After a money document of a partner and contract is posted, changed or
 * cancelled, its later money documents are posted again in date order when they no longer match
 * the dates:
 * - one of the invoices is now paid beyond its amount (its excess belongs to an advance), or
 * - the later document still holds an open advance while an invoice of its date or earlier is owed
 *   (an earlier payment was cancelled or lowered).
 */
import type { Posting } from '../domain/posting.js';
import type { Tx } from './tx.js';

type Resave = (tx: Tx, companyId: string, id: string) => void;
const resavers = new Map<string, Resave>();

/** bank.ts and cash.ts register how to post one of their documents again (no import cycle). */
export function registerResave(type: string, resave: Resave): void {
  resavers.set(type, resave);
}

const families = /^(211|531|243|543)(\.|$)/;
const fam = (column: string) =>
  `(${column} IN ('211','531','243','543') OR substr(${column},1,4) IN ('211.','531.','243.','543.'))`;

export function resettleLater(
  tx: Tx,
  companyId: string,
  self: { type: string; id: string },
  date: string,
  postings: readonly Posting[],
): string | undefined {
  const pairs = new Map<string, { partner: string; contract: string }>();
  for (const p of postings)
    for (const side of [p.dt, p.kt])
      if (families.test(side.account) && side.sk[0] && side.sk[1])
        pairs.set(`${side.sk[0]}|${side.sk[1]}`, { partner: side.sk[0], contract: side.sk[1] });
  const done: string[] = [];
  for (const { partner, contract } of pairs.values()) {
    // Invoice balances on 211 (debit owed) and 531 (credit owed) of this partner and contract.
    const invoiceBalances = `SELECT s, SUM(a) AS a FROM (
        SELECT dt_s3 AS s, CASE WHEN substr(dt_account,1,3)='211' THEN amount ELSE -amount END AS a
          FROM postings WHERE company_id=?1 AND dt_s1=?2 AND dt_s2=?3 AND dt_s3 LIKE 'invoice:%'
            AND substr(dt_account,1,3) IN ('211','531')
        UNION ALL
        SELECT kt_s3, CASE WHEN substr(kt_account,1,3)='211' THEN -amount ELSE amount END
          FROM postings WHERE company_id=?1 AND kt_s1=?2 AND kt_s2=?3 AND kt_s3 LIKE 'invoice:%'
            AND substr(kt_account,1,3) IN ('211','531')
      ) GROUP BY s`;
    const overpaid = () =>
      !!tx.db.get(
        `SELECT 1 AS x FROM (${invoiceBalances}) WHERE a<0 LIMIT 1`,
        companyId,
        partner,
        contract,
      );
    const owedBy = (until: string) =>
      !!tx.db.get(
        `SELECT 1 AS x FROM (${invoiceBalances}) b JOIN invoices i ON 'invoice:'||i.id=b.s
         WHERE b.a>0 AND i.company_id=?1 AND i.date<=?4 LIMIT 1`,
        companyId,
        partner,
        contract,
        until,
      );
    const openAdvance = (document: string) =>
      !!tx.db.get(
        `SELECT 1 AS x FROM (
           SELECT amount AS a FROM postings WHERE company_id=?1 AND dt_s1=?2 AND dt_s2=?3 AND dt_s3=?4
             AND substr(dt_account,1,3) IN ('243','543')
           UNION ALL
           SELECT -amount FROM postings WHERE company_id=?1 AND kt_s1=?2 AND kt_s2=?3 AND kt_s3=?4
             AND substr(kt_account,1,3) IN ('243','543')
         ) GROUP BY 1=1 HAVING SUM(a)<>0`,
        companyId,
        partner,
        contract,
        document,
      );
    const later = tx.db.all(
      `SELECT e.source_type AS type, e.source_id AS id, e.source_number AS number,
         MIN(p.date) AS date, MIN(e.rowid) AS seq
       FROM postings p JOIN entries e ON e.id=p.entry_id
       WHERE p.company_id=?1 AND p.date>?2 AND e.source_type IN ('bank','cash')
         AND NOT (e.source_type=?3 AND e.source_id=?4)
         AND ((p.dt_s1=?5 AND p.dt_s2=?6 AND ${fam('p.dt_account')})
           OR (p.kt_s1=?5 AND p.kt_s2=?6 AND ${fam('p.kt_account')}))
       GROUP BY e.source_type, e.source_id ORDER BY date, seq`,
      companyId,
      date,
      self.type,
      self.id,
      partner,
      contract,
    );
    for (const doc of later) {
      const table = doc.type === 'bank' ? 'bank_documents' : 'cash_documents';
      const row = tx.db.get(
        `SELECT status, date FROM ${table} WHERE company_id=? AND id=?`,
        companyId,
        String(doc.id),
      );
      if (row?.status !== 'posted') continue;
      const needs =
        overpaid() ||
        (openAdvance(`${String(doc.type)}:${String(doc.id)}`) && owedBy(String(row.date)));
      if (!needs) continue;
      resavers.get(String(doc.type))?.(tx, companyId, String(doc.id));
      done.push(String(doc.number));
    }
  }
  return done.length
    ? `Tarix sırasına görə sonrakı ${[...new Set(done)].join(', ')} yenidən keçirildi: qaimələrin ödənişi və avans ödəniş tarixlərinə uyğunlaşdırıldı.`
    : undefined;
}
