import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, requestKey, type CommandInput } from './api';
import type { CommandResult } from '../contracts/commands';
import type { Query } from '../contracts/queries';

/** A modal dialog is up: the keys of the forms and of the shell behind it wait. */
export const dialogOpen = () => !!document.querySelector('dialog[open]');

export interface Loaded<T> {
  data: T | undefined;
  error: string;
  loading: boolean;
  reload: () => void;
}

/**
 * Runs a read query and keeps it fresh: it reloads when its parameters change and after any
 * change to the same company. Out-of-order responses are discarded.
 */
export function useQuery<T>(query: Query | null): Loaded<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(query !== null);
  const sequence = useRef(0);
  const serialized = query ? JSON.stringify(query) : '';
  const load = useCallback(() => {
    if (!serialized) return;
    const id = ++sequence.current;
    setLoading(true);
    api
      .query<T>(JSON.parse(serialized) as Query)
      .then((value) => {
        if (id !== sequence.current) return;
        setData(value);
        setError('');
      })
      .catch((e: Error) => {
        if (id === sequence.current) setError(e.message);
      })
      .finally(() => {
        if (id === sequence.current) setLoading(false);
      });
  }, [serialized]);
  useEffect(() => {
    load();
  }, [load]);
  const companyId = query && 'companyId' in query ? query.companyId : '';
  useEffect(
    () =>
      api.onChanged((changed) => {
        if (!companyId || changed === companyId) load();
      }),
    [companyId, load],
  );
  return { data, error, loading, reload: load };
}

export interface Mutation {
  busy: boolean;
  error: ApiError | null;
  run: (command: CommandInput) => Promise<CommandResult | null>;
  clear: () => void;
}

/**
 * Executes commands one at a time. A second call while one is in flight is ignored, and a
 * retry after a failure reuses nothing: every deliberate submit gets its own idempotency key.
 */
export function useMutation(): Mutation {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const locked = useRef(false);
  const run = useCallback(async (command: CommandInput) => {
    if (locked.current) return null;
    locked.current = true;
    setBusy(true);
    setError(null);
    try {
      return await api.command(command, requestKey());
    } catch (e) {
      setError(
        e instanceof ApiError
          ? e
          : new ApiError({ message: (e as Error).message, code: 'internal' }),
      );
      return null;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }, []);
  return { busy, error, run, clear: () => setError(null) };
}

/**
 * The version an editor's fields came from (P8, P9). A document corrected elsewhere is fetched anew
 * by itself; its new version number must never be joined with the older fields, or saving would pass
 * the ledger's version check and undo the other correction.
 */
export interface EditedVersion {
  /** What saving and cancelling are sent with. */
  version: number | undefined;
  /** The document has a newer version than the fields on screen. */
  outdated: boolean;
  /** The fields now are those of this version (opened, saved, loaded anew). */
  opened: (version: number | undefined) => void;
  /** Whether the document moved on from the fields. */
  behind: (current: number) => boolean;
}
/** "Versiya 1", or that the fields on screen are of an older version than the books. */
export const versionHint = (edited: Pick<EditedVersion, 'version' | 'outdated'>) =>
  `Versiya ${edited.version}${edited.outdated ? ' · köhnəlib' : ''}`;

export function useEditedVersion(
  current: number | undefined,
  m: Mutation,
  reload: () => void,
): EditedVersion {
  const [base, setBase] = useState<number>();
  const behind = (v: number) => base !== undefined && v > base;
  // Refused without word of the change: the newer version is fetched, the fields stay.
  useEffect(() => {
    if (m.error?.code === 'stale') reload();
  }, [m.error]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    version: base ?? current,
    outdated: current !== undefined && behind(current) && !m.busy,
    opened: (v) => {
      if (v !== undefined) setBase(v);
    },
    behind,
  };
}
