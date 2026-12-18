/**
 * U3 (stage 2 audit, 19.12.2026): payments settle invoices by date, not by the order they were
 * entered in. A bank or cash document of an earlier date, entered after one of a later date, takes
 * the invoices as they stood on its own date (openInvoices); the later documents of the same
 * partner and contract that now pay an invoice beyond its amount are posted again in date order,
 * so their excess becomes an advance (543 / 243), as it would have been in date order.
 */
import type { Posting } from '../domain/posting.js';
import type { Tx } from './tx.js';

const BANK = 'bank';
const CASH = 'cash';

type Resave = (tx: Tx, companyId: string, id: string) => void;
const resavers = new Map<string, Resave>();

/** bank.ts and cash.ts register how to post one of their documents again (no import cycle). */
export function registerResave(type: string, resave: Resave): void {
  resavers.set(type, resave);
}

const settles = (account: string) => /^(211|531)(\.|$)/.test(account);

/**
 * After a money document of `date` was posted with `postings`: the later money documents of the
 * same partners and contracts are posted again if one of their invoices is now paid beyond its
 * amount. Returns what was posted again, for the accountant.
 */
export function resettleLater(
  tx: Tx,
  companyId: string,
  self: { type: string; id: string },
  date: string,
  postings: readonly Posting[],
): string | undefined {
  const keys = new Map<string, { account: string; partner: string; contract: string }>();
  for (const p of postings)
    for (const side of [p.dt, p.kt])
      if (settles(side.account) && side.sk[0] && side.sk[1])
        keys.set(`${side.account}|${side.sk[0]}|${side.sk[1]}`, {
          account: side.account,
          partner: side.sk[0],
          contract: side.sk[1],
        });
  const done: string[] = [];
  for (const k of keys.values()) {
    // Receivables (211) are paid beyond their amount on the credit side, payables (531) on the debit.
    const over = k.account.startsWith('211') ? 'kt' : 'dt';
    const overpaid = () =>
      tx.db.get(
        `SELECT 1 AS x FROM (
           SELECT dt_s3 AS s, amount AS a FROM postings
             WHERE company_id=?1 AND dt_account=?2 AND dt_s1=?3 AND dt_s2=?4 AND dt_s3 LIKE 'invoice:%'
           UNION ALL
           SELECT kt_s3, -amount FROM postings
             WHERE company_id=?1 AND kt_account=?2 AND kt_s1=?3 AND kt_s2=?4 AND kt_s3 LIKE 'invoice:%'
         ) GROUP BY s HAVING ${over === 'dt' ? '' : '-'}SUM(a)>0 LIMIT 1`,
        companyId,
        k.account,
        k.partner,
        k.contract,
      );
    if (!overpaid()) continue;
    const later = tx.db.all(
      `SELECT DISTINCT e.source_type AS type, e.source_id AS id, e.source_number AS number,
         MIN(p.date) AS date, MIN(e.rowid) AS seq
       FROM postings p JOIN entries e ON e.id=p.entry_id
       WHERE p.company_id=?1 AND p.date>?2 AND e.source_type IN ('${BANK}','${CASH}')
         AND NOT (e.source_type=?3 AND e.source_id=?4)
         AND p.${over}_account=?5 AND p.${over}_s1=?6 AND p.${over}_s2=?7
         AND p.${over}_s3 LIKE 'invoice:%'
       GROUP BY e.source_type, e.source_id ORDER BY date, seq`,
      companyId,
      date,
      self.type,
      self.id,
      k.account,
      k.partner,
      k.contract,
    );
    for (const doc of later) {
      if (!overpaid()) break;
      const table = doc.type === BANK ? 'bank_documents' : 'cash_documents';
      const row = tx.db.get(
        `SELECT status FROM ${table} WHERE company_id=? AND id=?`,
        companyId,
        String(doc.id),
      );
      if (row?.status !== 'posted') continue;
      resavers.get(String(doc.type))?.(tx, companyId, String(doc.id));
      done.push(String(doc.number));
    }
  }
  return done.length
    ? `Sonrakı tarixli ${done.join(', ')} yenidən keçirildi: əvvəlki tarixli ödənişdən sonra qaimə artıq ödənilmişdi, artıq hissə avansa keçdi.`
    : undefined;
}
