import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { monthEnd } from '../domain/rates';
import { CalendarDays, ChevronLeft, ChevronRight, ChevronUp, Inbox, Lock, X } from './icons';
import { isNegative, isZero, monthTitle, money, qty, shiftMonth } from './format';

export function Amount({ value, strong = false }: { value: string; strong?: boolean }) {
  const className = `amount${isZero(value) ? ' zero' : ''}${isNegative(value) ? ' negative' : ''}`;
  return strong ? (
    <b className={className}>{money(value)}</b>
  ) : (
    <span className={className}>{money(value)}</span>
  );
}

export function Field({
  label,
  children,
  hint,
  error,
  wide = false,
  className = '',
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  error?: string;
  wide?: boolean;
  className?: string;
}) {
  return (
    <label className={`field${wide ? ' wide' : ''}${error ? ' invalid' : ''} ${className}`}>
      <span className="field-label">{label}</span>
      {children}
      {error ? (
        <small className="field-error-text">{error}</small>
      ) : hint ? (
        <small>{hint}</small>
      ) : null}
    </label>
  );
}

export function Notice({
  kind = 'error',
  children,
  onClose,
}: {
  /** info: neutral explanation; warning: needs the user's attention but blocks nothing. */
  kind?: 'error' | 'success' | 'info' | 'warning';
  children: ReactNode;
  onClose?: () => void;
}) {
  return (
    <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <span>{children}</span>
      {onClose && (
        <button
          type="button"
          className="icon-button"
          aria-label="Bildirişi bağla"
          onClick={onClose}
        >
          <X size={15} />
        </button>
      )}
    </div>
  );
}

/**
 * The open document was changed elsewhere: what is typed stays until the user loads it anew. It is
 * not in the books, so nothing worked out from the newer version may stand beside it.
 */
export function OutdatedNotice({
  version,
  onReload,
}: {
  version: number | undefined;
  onReload: () => void;
}) {
  return (
    <Notice kind="warning">
      Bu sənəd başqa yerdə dəyişdirilib (versiya {version}). Ekrandakı dəyərlər uçotda deyil və
      köhnə versiya üzərindən saxlanmır. Davam etmək üçün yenidən yükləyin: sənədin son halı açılır,
      yazdıqlarınız silinir.{' '}
      <button type="button" className="button secondary" onClick={onReload}>
        Yenidən yüklə
      </button>
    </Notice>
  );
}

export function Status({ status }: { status: 'draft' | 'posted' | 'cancelled' }) {
  const label = { draft: 'Qaralama', posted: 'Uçotda', cancelled: 'Ləğv edilib' }[status];
  return (
    <span className={`status ${status}`}>
      <i aria-hidden="true" />
      {label}
    </span>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon" aria-hidden="true">
        <Inbox size={22} />
      </span>
      <strong>{title}</strong>
      {children}
    </div>
  );
}

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  size = 'medium',
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  size?: 'small' | 'medium' | 'large';
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${size}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header className="modal-heading">
        <div>
          <h2 id={titleId}>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Pəncərəni bağla"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      {children}
    </dialog>
  );
}

export interface Column<T> {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  align?: 'end';
  className?: string;
}
const PAGE_SIZES = [25, 50, 100, 250];

/**
 * Ledger table: sticky header and totals, local horizontal scroll, keyboard-openable rows and
 * a page-size menu that opens upward from the bottom bar so it never covers the last rows.
 */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onOpen,
  footer,
  empty,
  label,
  rowClass,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  onOpen?: (row: T) => void;
  footer?: ReactNode;
  empty?: ReactNode;
  label: string;
  rowClass?: (row: T) => string;
}) {
  const [size, setSize] = useState(50);
  const [page, setPage] = useState(0);
  const [menu, setMenu] = useState(false);
  const sizeButton = useRef<HTMLButtonElement>(null);
  const closeMenu = () => {
    setMenu(false);
    sizeButton.current?.focus();
  };
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(page, pages - 1);
  const visible = rows.slice(current * size, (current + 1) * size);
  return (
    <div className="data-table">
      <div className="table-scroll">
        <table aria-label={label}>
          <thead>
            <tr>
              {columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={`${c.align === 'end' ? 'num' : ''} ${c.className ?? ''}`}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr
                key={rowKey(row)}
                className={rowClass?.(row)}
                tabIndex={onOpen ? 0 : undefined}
                onDoubleClick={() => onOpen?.(row)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget || !onOpen) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onOpen(row);
                  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    const next =
                      e.key === 'ArrowDown'
                        ? e.currentTarget.nextElementSibling
                        : e.currentTarget.previousElementSibling;
                    (next as HTMLElement | null)?.focus();
                  }
                }}
              >
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={`${c.align === 'end' ? 'num' : ''} ${c.className ?? ''}`}
                  >
                    {c.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {rows.length > 0 && footer && <tfoot>{footer}</tfoot>}
        </table>
        {rows.length === 0 && (empty ?? <Empty title="Məlumat yoxdur" />)}
      </div>
      <div className="table-bottom">
        <span>
          <b>{qty(String(rows.length))}</b> sətir
          {rows.length > size &&
            ` · ${current * size + 1}–${Math.min((current + 1) * size, rows.length)}`}
        </span>
        <div className="pager">
          <div
            className="page-size"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false);
            }}
          >
            <button
              ref={sizeButton}
              type="button"
              className="page-size-button"
              aria-haspopup="listbox"
              aria-expanded={menu}
              aria-label={`Səhifədə ${size} sətir`}
              onClick={() => setMenu((m) => !m)}
            >
              {size} sətir <ChevronUp size={13} />
            </button>
            {menu && (
              <ul className="page-size-menu" role="listbox" aria-label="Səhifədə sətir sayı">
                {PAGE_SIZES.map((n) => (
                  <li key={n} role="option" aria-selected={n === size}>
                    <button
                      type="button"
                      autoFocus={n === size}
                      onClick={() => {
                        setSize(n);
                        setPage(0);
                        closeMenu();
                      }}
                      onKeyDown={(e) => e.key === 'Escape' && closeMenu()}
                    >
                      {n}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Əvvəlki səhifə"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            <ChevronLeft size={15} />
          </button>
          <span className="page-number">
            {current + 1} / {pages}
          </span>
          <button
            type="button"
            className="icon-button"
            aria-label="Növbəti səhifə"
            disabled={current >= pages - 1}
            onClick={() => setPage(current + 1)}
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}

export function Confirm({
  title,
  children,
  confirmLabel,
  destructive = false,
  busy = false,
  disabled = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  /** The confirmed action is running: the button waits, a second click sends nothing. */
  busy?: boolean;
  /** A required field (the reason) is still empty. */
  disabled?: boolean;
  onConfirm: () => unknown;
  onCancel: () => void;
}) {
  const [pending, setPending] = useState(false);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const blocked = pending || busy || disabled;
  async function confirm() {
    if (blocked) return;
    setPending(true);
    try {
      await onConfirm();
    } finally {
      if (alive.current) setPending(false);
    }
  }
  return (
    <Modal title={title} onClose={onCancel} size="small">
      <div className="modal-body">{children}</div>
      <div className="modal-actions">
        <button type="button" className="button secondary" onClick={onCancel} autoFocus>
          Geri
        </button>
        <button
          type="button"
          className={`button ${destructive ? 'destructive' : 'primary'}`}
          disabled={blocked}
          aria-busy={pending || busy || undefined}
          onClick={() => void confirm()}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

const isoToText = (iso: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split('-').reverse().join('.') : '';
function textToIso(text: string): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(text);
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}
/** Progressive dd.mm.yyyy mask: "05102026" becomes "05.10.2026" while typing. */
function mask(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)].filter(Boolean).join('.');
}

/**
 * Date field in the Azerbaijani dd.mm.yyyy form regardless of the Windows locale, with a
 * calendar button. The value stays ISO (YYYY-MM-DD); an impossible date is shown as invalid
 * and never reported as a value.
 */
export function DateInput({
  value,
  onChange,
  required,
  min,
  'aria-label': ariaLabel,
  autoFocus,
}: {
  value: string;
  onChange: (iso: string) => void;
  required?: boolean;
  min?: string;
  'aria-label'?: string;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState(isoToText(value));
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if ((textToIso(text) ?? '') !== value) setText(isoToText(value));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const iso = textToIso(text);
  const invalid = (text.length === 10 && !iso) || (!!iso && !!min && iso < min);
  return (
    <span className={`date-input${invalid ? ' invalid' : ''}`}>
      <input
        inputMode="numeric"
        placeholder="gg.aa.iiii"
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        required={required}
        autoFocus={autoFocus}
        pattern="\d{2}\.\d{2}\.\d{4}"
        maxLength={10}
        value={text}
        onChange={(e) => {
          const next = mask(e.target.value);
          setText(next);
          // Not a date yet (or an impossible one): no value, never the old date behind the text.
          onChange(textToIso(next) ?? '');
        }}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        className="date-picker"
        onClick={() => {
          try {
            picker.current?.showPicker();
          } catch {
            picker.current?.focus();
          }
        }}
      >
        <CalendarDays size={14} />
      </button>
      <input
        ref={picker}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        className="date-native"
        value={iso ?? ''}
        min={min}
        onChange={(e) => {
          setText(isoToText(e.target.value));
          onChange(e.target.value);
        }}
      />
    </span>
  );
}

/** How much of a month the closed period covers: all of it, part of it (up to a day) or none. */
function monthClosure(ym: string, closedThrough: string | undefined): string {
  if (!closedThrough || closedThrough < `${ym}-01`) return '';
  return closedThrough >= monthEnd(ym)
    ? 'dövr bağlıdır'
    : `dövr ${closedThrough.split('-').reverse().join('.')}-dək bağlıdır`;
}

/**
 * Month field in Azerbaijani ("‹ Oktyabr 2026 ›") regardless of the Windows locale — a native
 * month input shows "Ekim". ← / → move a month, ↓ opens the year's list; months of the closed
 * period are marked there and on the field. The value stays "YYYY-MM".
 */
export function MonthInput({
  value,
  onChange,
  closedThrough,
  'aria-label': ariaLabel = 'Ay',
}: {
  value: string;
  onChange: (ym: string) => void;
  closedThrough?: string;
  'aria-label'?: string;
}) {
  const valid = /^\d{4}-\d{2}$/.test(value);
  const current = valid ? value : todayMonth();
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(Number(current.slice(0, 4)));
  const [cursor, setCursor] = useState(current);
  const root = useRef<HTMLSpanElement>(null);
  const shown = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const popupId = useId();
  const closure = valid ? monthClosure(value, closedThrough) : '';
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-month="${cursor}"]`)?.focus();
  }, [open, cursor]);
  const show = () => {
    setYear(Number(current.slice(0, 4)));
    setCursor(current);
    setOpen(true);
  };
  const choose = (ym: string) => {
    setOpen(false);
    shown.current?.focus();
    if (ym !== value) onChange(ym);
  };
  const moveCursor = (delta: number) => {
    const next = shiftMonth(cursor, delta);
    setCursor(next);
    setYear(Number(next.slice(0, 4)));
  };
  return (
    <span
      ref={root}
      role="group"
      aria-label={ariaLabel}
      className={`month-input${closure ? ' closed' : ''}`}
    >
      <button
        type="button"
        tabIndex={-1}
        className="month-step"
        aria-label="Əvvəlki ay"
        title="Əvvəlki ay (←)"
        onClick={() => onChange(shiftMonth(current, -1))}
      >
        <ChevronLeft size={14} />
      </button>
      <button
        ref={shown}
        type="button"
        className="month-current"
        aria-label={`Ay seçimi: ${valid ? monthTitle(value) : 'seçilməyib'}${closure ? `, ${closure}` : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popupId : undefined}
        title={closure ? `${closure[0]!.toUpperCase()}${closure.slice(1)}` : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => {
          if (e.ctrlKey || e.altKey) return;
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            onChange(shiftMonth(current, e.key === 'ArrowLeft' ? -1 : 1));
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            show();
          }
        }}
      >
        {valid ? monthTitle(value) : 'Ayı seçin'}
      </button>
      {closure && <Lock size={13} className="month-lock" aria-hidden="true" />}
      <button
        type="button"
        tabIndex={-1}
        className="month-step"
        aria-label="Növbəti ay"
        title="Növbəti ay (→)"
        onClick={() => onChange(shiftMonth(current, 1))}
      >
        <ChevronRight size={14} />
      </button>
      {open && (
        <div
          ref={list}
          id={popupId}
          role="dialog"
          aria-label="Ay seçimi"
          className="month-popup"
          onKeyDown={(e) => {
            const steps: Record<string, number> = {
              ArrowLeft: -1,
              ArrowRight: 1,
              ArrowUp: -3,
              ArrowDown: 3,
              PageUp: -12,
              PageDown: 12,
            };
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              shown.current?.focus();
            } else if (steps[e.key] && (e.target as HTMLElement).dataset.month) {
              e.preventDefault();
              moveCursor(steps[e.key]!);
            }
          }}
        >
          <div className="month-year">
            <button
              type="button"
              className="month-step"
              aria-label="Əvvəlki il"
              onClick={() => setYear(year - 1)}
            >
              <ChevronLeft size={14} />
            </button>
            <b>{year}</b>
            <button
              type="button"
              className="month-step"
              aria-label="Növbəti il"
              onClick={() => setYear(year + 1)}
            >
              <ChevronRight size={14} />
            </button>
          </div>
          <div className="month-grid">
            {Array.from({ length: 12 }, (_, i) => {
              const ym = `${year}-${String(i + 1).padStart(2, '0')}`;
              const closed = monthClosure(ym, closedThrough);
              const name = monthTitle(ym);
              return (
                <button
                  key={ym}
                  type="button"
                  data-month={ym}
                  tabIndex={ym === cursor ? 0 : -1}
                  className={`month-cell${closed ? ' closed' : ''}${ym === value ? ' selected' : ''}`}
                  aria-label={`${name}${closed ? `, ${closed}` : ''}`}
                  aria-pressed={ym === value}
                  title={closed ? `${closed[0]!.toUpperCase()}${closed.slice(1)}` : undefined}
                  onClick={() => choose(ym)}
                >
                  {closed && <Lock size={12} aria-hidden="true" />}
                  {name.split(' ')[0]}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </span>
  );
}
function todayMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** How a document is posted (Dt / Kt), folded to one line: read once, then out of the way. */
export function PostingRule({
  title = 'Yazılış qaydası',
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  return (
    <details className="doc-rule" aria-label={title}>
      <summary>{title}</summary>
      <p className="doc-hint">{children}</p>
    </details>
  );
}
