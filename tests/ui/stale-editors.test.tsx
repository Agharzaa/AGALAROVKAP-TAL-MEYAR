/**
 * P9 — the same document changed elsewhere while its window is open. The editor keeps the version
 * its fields came from: neither saving nor cancelling goes through over a newer one, whether the
 * window was told of the change or not; what was typed stays until the user loads it anew.
 */
import './setup';
import React from 'react';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../src/renderer/App';
import { api } from '../../src/renderer/api';
import type { Catalog, TimesheetFill } from '../../src/contracts/queries';
import { harness } from './harness';

afterEach(() => cleanup());

type Json = Record<string, unknown>;
type Run = (command: Json) => { id: string; version?: number; number?: string };
interface Books {
  companyId: string;
  run: Run;
  catalog: () => Catalog;
  query: <T>(query: Json) => T;
  customer: string;
  contract: string;
  bankAccount: string;
  capital: string[];
}
interface Case {
  name: string;
  /** The menu's section and page that list the document. */
  section: string;
  page: string;
  save: string;
  query: string;
  command: string;
  make: (b: Books) => Json;
  /** The other place's correction, and how the document then reads. */
  first: (command: Json) => Json;
  read: (document: Json) => unknown;
  kept: unknown;
  /** What is typed in the window: another field, its text, and how the document then reads. */
  field: string;
  typed: string;
  readTyped: (document: Json) => unknown;
}

const iso = (monthsBack: number, day: string) => {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() - monthsBack, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}${day}`;
};
const date = iso(0, '-01');
const month = iso(1, '');

const lines = (d: Json) => d.lines as Json[];
const firstLine = (patch: Json) => (c: Json) => ({
  ...c,
  lines: lines(c).map((l, i) => (i ? l : { ...l, ...patch })),
});
const capitalLine = (b: Books) => ({ account: '301', sk: b.capital, amount: '100' });
const service = (b: Books) =>
  b.run({ type: 'product.save', name: 'Xidmət', unit: 'xidmət', kind: 'service', archived: false })
    .id;
const employees = (b: Books) => {
  const group = b.catalog().items.find((i) => i.role === 'defaultProductGroup')!.id;
  return ['Birinci İşçi', 'İkinci İşçi'].map(
    (name) =>
      b.run({
        type: 'employee.save',
        name,
        hired: '2024-01-12',
        salary: '1000',
        expenseAccount: '701',
        expenseSk: [group, ''],
        archived: false,
      }).id,
  );
};
const memo = { field: 'Məzmun', typed: 'ikinci pəncərə', readTyped: (d: Json) => d.memo };
const posted = 'Düzəlişi uçota al';

const cases: Case[] = [
  {
    name: 'bank sənədi',
    section: 'Bank və kassa',
    page: 'Bank sənədləri',
    save: posted,
    query: 'bankDocument',
    command: 'bank',
    make: (b) => ({
      direction: 'in',
      date,
      bankAccountId: b.bankAccount,
      purpose: 'köhnə',
      lines: [capitalLine(b)],
    }),
    first: firstLine({ amount: '150' }),
    read: (d) => d.amount,
    kept: '150.00',
    field: 'Ödənişin təyinatı',
    typed: 'ikinci pəncərə',
    readTyped: (d) => d.purpose,
  },
  {
    name: 'kassa orderi',
    section: 'Bank və kassa',
    page: 'Kassa sənədləri',
    save: posted,
    query: 'cashDocument',
    command: 'cash',
    make: (b) => ({
      direction: 'in',
      date,
      cashboxId: b.catalog().cashboxes[0]!.id,
      basis: 'köhnə',
      lines: [capitalLine(b)],
    }),
    first: firstLine({ amount: '150' }),
    read: (d) => d.amount,
    kept: '150.00',
    field: 'Əsas',
    typed: 'ikinci pəncərə',
    readTyped: (d) => d.basis,
  },
  {
    name: 'satış qaiməsi',
    section: 'Satış',
    page: 'Satış qaimələri',
    save: posted,
    query: 'invoice',
    command: 'invoice',
    make: (b) => ({
      direction: 'sale',
      date,
      partnerId: b.customer,
      contractId: b.contract,
      memo: 'köhnə',
      lines: [{ productId: service(b), quantity: '1', price: '100', vatRate: '18' }],
    }),
    first: firstLine({ price: '150' }),
    read: (d) => lines(d)[0]!.price,
    kept: '150',
    ...memo,
  },
  {
    name: 'alış qaiməsi',
    section: 'Alış',
    page: 'Alış qaimələri',
    save: posted,
    query: 'invoice',
    command: 'invoice',
    make: (b) => ({
      direction: 'purchase',
      date,
      partnerId: b.customer,
      contractId: b.run({
        type: 'contract.save',
        partnerId: b.customer,
        number: 'A-1',
        date: '2024-01-01',
        kind: 'purchase',
        currency: 'AZN',
        note: '',
        archived: false,
      }).id,
      memo: 'köhnə',
      lines: [
        {
          productId: service(b),
          quantity: '1',
          price: '100',
          vatRate: '18',
          account: '721',
          expenseItemId: b.catalog().items.find((i) => i.kind === 'expenseItem')!.id,
        },
      ],
    }),
    first: firstLine({ price: '150' }),
    read: (d) => lines(d)[0]!.price,
    kept: '150',
    ...memo,
  },
  {
    name: 'əl ilə əməliyyat',
    section: 'Mühasibat',
    page: 'Əl ilə əməliyyatlar',
    save: posted,
    query: 'operation',
    command: 'operation',
    make: (b) => ({
      date,
      memo: 'köhnə',
      lines: [
        {
          dtAccount: '223.01',
          dtSk: [b.bankAccount],
          ktAccount: '301',
          ktSk: b.capital,
          amount: '100',
        },
      ],
    }),
    first: firstLine({ amount: '150' }),
    read: (d) => (d.postings as Json[])[0]!.amount,
    kept: '150.00',
    ...memo,
  },
  {
    name: 'əsas vəsait sənədi',
    section: 'Əsas vəsaitlər',
    page: 'Başlanğıc qalıqlar',
    save: posted,
    query: 'assetDocument',
    command: 'asset',
    make: (b) => ({
      kind: 'opening',
      date,
      memo: 'köhnə',
      lines: [
        {
          assetId: b.run({
            type: 'fixedAsset.save',
            name: 'Yük maşını',
            group: 'transport',
            archived: false,
          }).id,
          cost: '60000',
          accumulated: '10000',
          lifeMonths: 60,
          remainingMonths: 48,
          expenseAccount: '721',
          expenseSk: [b.catalog().items.find((i) => i.role === 'depreciation')!.id],
          counterAccount: '343',
          counterSk: [],
        },
      ],
    }),
    first: firstLine({ cost: '70000' }),
    read: (d) => lines(d)[0]!.cost,
    kept: '70000.00',
    ...memo,
  },
  {
    name: 'tabel',
    section: 'Əmək haqqı',
    page: 'Tabel',
    save: 'Saxla',
    query: 'timesheet',
    command: 'timesheet',
    make: (b) => {
      employees(b);
      return {
        month,
        rows: b.query<TimesheetFill>({ type: 'timesheetFill', month }).rows.map((r) => ({
          employeeId: r.employeeId,
          cells: r.cells,
          overtime: '',
          night: '',
        })),
      };
    },
    first: (c) => ({
      ...c,
      rows: (c.rows as Json[]).map((r, i) => (i ? r : { ...r, overtime: '5' })),
    }),
    read: (d) => (d.rows as Json[])[0]!.overtime,
    kept: '5',
    field: 'İkinci İşçi: artıq iş saatı',
    typed: '3',
    readTyped: (d) => (d.rows as Json[])[1]!.overtime,
  },
  {
    name: 'məzuniyyət',
    section: 'Əmək haqqı',
    page: 'Məzuniyyətlər',
    save: 'Yenidən hesabla və saxla',
    query: 'absence',
    command: 'absence',
    make: (b) => ({
      kind: 'vacation',
      employeeId: employees(b)[0],
      from: `${month}-06`,
      to: `${month}-12`,
      days: 7,
      manual: '900',
      memo: 'köhnə',
    }),
    first: (c) => ({ ...c, days: 14 }),
    read: (d) => d.days,
    kept: 14,
    ...memo,
  },
  {
    name: 'xəstəlik vərəqəsi',
    section: 'Əmək haqqı',
    page: 'Xəstəlik vərəqələri',
    save: 'Yenidən hesabla və saxla',
    query: 'absence',
    command: 'absence',
    make: (b) => ({
      kind: 'sick',
      employeeId: employees(b)[0],
      from: `${month}-06`,
      to: `${month}-12`,
      sheetNo: 'X-1',
      percent: 100,
      manual: '900',
      memo: 'köhnə',
    }),
    first: (c) => ({ ...c, percent: 60 }),
    read: (d) => d.percent,
    kept: 60,
    ...memo,
  },
];

function open(c: Case) {
  const h = harness();
  const companyId = h.run({
    type: 'company.create',
    name: 'Meyar MMC',
    taxId: '1234567890',
    vatPayer: true,
  }).id;
  const run: Run = (command) => h.run({ companyId, ...command } as never);
  const query = <T,>(q: Json) => h.ledger.query({ companyId, ...q } as never) as T;
  const partner = (name: string, taxId: string, kind = 'legal') =>
    run({ type: 'partner.save', name, taxId, kind, note: '', archived: false }).id;
  const catalog = () => query<Catalog>({ type: 'catalog' });
  const customer = partner('Alıcı MMC', '1700000001');
  const books: Books = {
    companyId,
    run,
    query,
    catalog,
    customer,
    contract: run({
      type: 'contract.save',
      partnerId: customer,
      number: '7',
      date: '2024-01-01',
      kind: 'sale',
      currency: 'AZN',
      note: '',
      archived: false,
    }).id,
    bankAccount: run({
      type: 'bankAccount.save',
      bankId: partner('Sınaq Bankı', '9900000071'),
      iban: 'AZ21TEST00000000000000000021',
      currency: 'AZN',
      account: '223.01',
      name: 'Cari',
      archived: false,
    }).id,
    capital: [
      partner('Təsisçi', '', 'individual'),
      catalog().items.find((i) => i.kind === 'capitalChange')!.id,
    ],
  };
  const content = { type: `${c.command}.save`, ...c.make(books) };
  const made = run(content);
  const document = () => query<Json>({ type: c.query, id: made.id });
  const state = () => {
    const d = document();
    return [d.version, d.status, c.read(d), c.readTyped(d)];
  };
  const user = userEvent.setup();
  const pane = () =>
    within(globalThis.document.querySelector<HTMLElement>('.mdi-window.active:not([hidden])')!);
  const field = () => pane().getByLabelText(c.field) as HTMLInputElement;
  return {
    h,
    user,
    pane,
    field,
    state,
    /** Opens the document from its list. */
    async show() {
      render(<App />);
      const menu = within(await screen.findByRole('navigation', { name: 'Əsas menyu' }));
      await user.click(menu.getByRole('button', { name: c.section }));
      await user.click(screen.getByRole('menuitem', { name: c.page }));
      await user.dblClick((await pane().findAllByText(made.number!))[0]!);
      await waitFor(() => assert.ok(field()));
    },
    async type() {
      await user.clear(field());
      await user.type(field(), c.typed);
    },
    save: () => user.click(pane().getByRole('button', { name: c.save })),
    /** The correction made elsewhere; `told`: the window hears of it, as from another window. */
    async elsewhere(told: boolean) {
      const command = {
        companyId,
        ...c.first(content),
        id: made.id,
        version: made.version,
        number: made.number,
      };
      if (told)
        await act(async () => {
          await api.command(command as never, 'another-window');
        });
      else h.run(command as never);
      const [version, status, value] = state();
      assert.deepEqual([version, status, value], [2, 'posted', c.kept], 'corrected elsewhere');
    },
    /** What the ledger worked out from the saved document: its postings, an absence's amount. */
    savedPart: () =>
      pane().queryByRole('columnheader', { name: 'Debet' }) ??
      pane().queryByRole('region', { name: 'Hesablama' }),
    reloadButton: () => pane().queryByRole('button', { name: 'Yenidən yüklə' }),
  };
}
const STALE = /başqa pəncərədə və ya başqa istifadəçi/;

for (const c of cases)
  for (const told of [true, false]) {
    const how = told ? 'xəbər çatır' : 'xəbər çatmır';

    test(`P9 ${c.name}, ${how}: köhnə sahələr saxlanmır, yazılan ekranda qalır`, async () => {
      const w = open(c);
      try {
        await w.show();
        const shown = !!w.savedPart();
        await w.type();
        const old = w.state()[3];
        await w.elsewhere(told);
        if (told) await waitFor(() => assert.ok(w.reloadButton(), 'the choice is offered'));
        for (let i = 0; i < 2; i += 1) {
          await w.save();
          await w.pane().findByText(STALE);
          await waitFor(() => assert.ok(w.reloadButton()));
          assert.deepEqual(w.state(), [2, 'posted', c.kept, old], 'the first correction stands');
          assert.equal(w.field().value, c.typed, 'what was typed stays');
          await w.pane().findByText(/Ekrandakı dəyərlər uçotda deyil/);
          assert.ok(!w.savedPart(), 'nothing worked out from the new version beside the old form');
        }
        assert.ok(/yazdıqlarınız\s+silinir/.test(globalThis.document.body.textContent ?? ''));
        await w.user.click(w.reloadButton()!);
        await waitFor(() => assert.notEqual(w.field().value, c.typed));
        assert.ok(!w.reloadButton() && !w.pane().queryByText(STALE));
        assert.equal(!!w.savedPart(), shown, 'shown again with the fields of its version');
        // Loaded anew, the correction is made over the first one.
        await w.type();
        await w.save();
        await waitFor(() => assert.deepEqual(w.state(), [3, 'posted', c.kept, c.typed]));
        await waitFor(() => assert.equal(w.field().value, c.typed));
        assert.ok(!w.reloadButton(), 'one’s own saving is no change elsewhere');
      } finally {
        w.h.close();
      }
    });

    test(`P9 ${c.name}, ${how}: köhnə versiyadan ləğv edilmir`, async () => {
      const w = open(c);
      try {
        await w.show();
        const cancel = async () => {
          await w.user.click(w.pane().getByRole('button', { name: 'Ləğv et' }));
          const dialog = within(await screen.findByRole('dialog'));
          await w.user.type(dialog.getByLabelText('Səbəb'), 'Sınaq');
          return dialog;
        };
        let dialog = await cancel();
        await w.elsewhere(told);
        await w.user.click(dialog.getByRole('button', { name: 'Ləğv et' }));
        await dialog.findByText(STALE);
        assert.deepEqual(w.state().slice(0, 3), [2, 'posted', c.kept], 'not cancelled');
        await w.user.click(dialog.getByRole('button', { name: 'Geri' }));
        await waitFor(() => assert.ok(w.reloadButton()));
        await w.user.click(w.reloadButton()!);
        await waitFor(() => assert.ok(!w.reloadButton()));
        // Seen as it is now, it can be cancelled.
        dialog = await cancel();
        await w.user.click(dialog.getByRole('button', { name: 'Ləğv et' }));
        await waitFor(() => assert.equal(w.state()[1], 'cancelled'));
        assert.ok((await w.pane().findAllByText(/ləğv edildi/)).length);
        assert.ok(!w.reloadButton());
      } finally {
        w.h.close();
      }
    });
  }

for (const c of cases)
  test(`P9 ${c.name}: heç nə yazılmayıbsa, pəncərə sənədin son halını özü göstərir`, async () => {
    const w = open(c);
    try {
      await w.show();
      await w.elsewhere(true);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      assert.ok(!w.reloadButton());
      await w.type();
      await w.save();
      await waitFor(() => assert.deepEqual(w.state(), [3, 'posted', c.kept, c.typed]));
    } finally {
      w.h.close();
    }
  });
