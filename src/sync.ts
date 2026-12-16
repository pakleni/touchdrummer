import { useEffect, useState } from 'preact/hooks';
import { accounts, call, SYNC_META } from './account.ts';
import { reviveProgress } from './core/progress.ts';
import { cleanSettings } from './core/settings.ts';
import { canonical, isBlank, type Meta, type Payload, payloadOf, plan } from './core/sync.ts';
import { setlists } from './setlists.ts';
import { songs } from './songs.ts';
import { store } from './store.ts';
import { takes } from './takes.ts';

/** Keeping progress in step with the account. Only runs while signed in; the app works the same without it. */

export interface Summary {
  lessons: number;
  last: number | null;
}
export interface SyncState {
  status: 'idle' | 'syncing' | 'ok' | 'error' | 'conflict';
  /** Both sides have moved on: what each has, for the person to choose. */
  conflict?: { account: Summary; device: Summary };
}

let current: SyncState = { status: 'idle' };
const listeners = new Set<() => void>();
const set = (next: SyncState) => {
  current = next;
  for (const fn of [...listeners]) fn();
};

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (text: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

const readMeta = (account: string): Meta | null => {
  try {
    const m = JSON.parse(localStorage.getItem(SYNC_META) ?? 'null') as (Meta & { account?: string }) | null;
    return m && m.account === account && Number.isInteger(m.version) && typeof m.hash === 'string' ? { version: m.version, hash: m.hash } : null;
  } catch {
    return null;
  }
};
const writeMeta = (account: string, meta: Meta) => {
  try {
    localStorage.setItem(SYNC_META, JSON.stringify({ account, ...meta }));
  } catch {
    // Without storage every start looks like a first one, which only costs a question.
  }
};

const localPayload = (): Payload => payloadOf(store.get().settings as unknown as Record<string, unknown>, store.get().progress, songs.saved(), setlists.list());
const hashOf = (p: Payload) => sha(canonical(p));
const summary = (p: { lessons: number; history: { at: number }[] }): Summary => ({ lessons: p.lessons, last: p.history.at(-1)?.at ?? null });

interface Server {
  version: number;
  data: Payload | null;
}
async function fetchServer(): Promise<Server | null> {
  const res = await call('/api/data');
  if (!res?.ok || typeof res.data.version !== 'number') return null;
  return { version: res.data.version, data: (res.data.data as Payload | null) ?? null };
}

/** Make this device's progress, songs, setlists and shared settings the server's. Returns the new hash, or null if it didn't take. */
async function applyServer(data: Payload): Promise<string> {
  const progress = reviveProgress(data.progress);
  const settings = cleanSettings({ ...store.get().settings, ...data.settings }, store.get().settings);
  store.set({ settings, progress });
  songs.replace(data.songs ?? []);
  setlists.replace(data.setlists ?? []);
  // Recordings of lessons that are no longer in the history have nothing to belong to.
  if (takes.available()) await takes.keepOnly(new Set(progress.history.map((l) => l.at)));
  return hashOf(localPayload());
}

let running: Promise<void> | null = null;
let again = false;

/** One round: look at the server and push, pull, ask or do nothing. Rounds that overlap are folded into one more round. */
export function run(quick = false): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    for (let round = 0; round < 3; round++) {
      again = false;
      await once(quick && round === 0);
      if (!again) break;
    }
  })().finally(() => (running = null));
  return running;
}

async function once(quick: boolean): Promise<void> {
  const account = accounts.get();
  if (account.status !== 'in' || !account.accountId) return;
  const id = account.accountId;
  const local = localPayload();
  const localHash = await hashOf(local);
  const meta = readMeta(id);
  // A change of settings or of a lesson is only worth a trip if it differs from what the server last had.
  if (quick && meta && meta.hash === localHash) return;
  if (current.status !== 'ok') set({ status: 'syncing' });

  const server = await fetchServer();
  if (!server) return set({ status: 'error' });
  const serverHash = server.data ? await hashOf(server.data) : '';
  const action = plan({ hasData: server.data !== null, version: server.version, hash: serverHash }, meta, localHash, isBlank(store.get().progress, songs.saved()));

  if (action === 'nothing') writeMeta(id, { version: server.version, hash: localHash });
  else if (action === 'pull') writeMeta(id, { version: server.version, hash: await applyServer(server.data!) });
  else if (action === 'push') {
    const res = await call('/api/data', 'PUT', { baseVersion: server.version, data: local });
    if (res?.ok) writeMeta(id, { version: Number(res.data.version), hash: localHash });
    else if (res?.status === 409) again = true;
    else return set({ status: 'error' });
  } else {
    return set({ status: 'conflict', conflict: { account: summary(reviveProgress(server.data!.progress)), device: summary(store.get().progress) } });
  }
  if (!again) set({ status: 'ok' });
}

export const sync = {
  get: () => current,
  run,
  /** The person chose the account's progress: this device takes it. */
  async keepAccount(): Promise<void> {
    const server = await fetchServer();
    const id = accounts.get().accountId;
    if (!server?.data || !id) return set({ status: 'error' });
    writeMeta(id, { version: server.version, hash: await applyServer(server.data) });
    set({ status: 'ok' });
  },
  /** The person chose this device's progress: it replaces the account's. */
  async keepDevice(): Promise<void> {
    const server = await fetchServer();
    const id = accounts.get().accountId;
    if (!server || !id) return set({ status: 'error' });
    const local = localPayload();
    const res = await call('/api/data', 'PUT', { baseVersion: server.version, data: local });
    if (!res?.ok) return res?.status === 409 ? void (await run()) : set({ status: 'error' });
    writeMeta(id, { version: Number(res.data.version), hash: await hashOf(local) });
    set({ status: 'ok' });
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};

export function useSync(): SyncState {
  const [, tick] = useState(0);
  useEffect(() => sync.subscribe(() => tick((n) => n + 1)), []);
  return current;
}

const SETTLE_MS = 3000;

/** Wire the triggers: signing in, a change worth saving, coming back to the page, coming back online. */
export function startSync(): void {
  let wasIn = false;
  accounts.subscribe(() => {
    const isIn = accounts.get().status === 'in';
    if (isIn && !wasIn) void run();
    if (!isIn && wasIn) set({ status: 'idle' });
    wasIn = isIn;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    if (accounts.get().status !== 'in' || current.status === 'conflict') return;
    clearTimeout(timer);
    timer = setTimeout(() => void run(true), SETTLE_MS);
  };
  store.subscribe(changed);
  songs.subscribe(changed);
  setlists.subscribe(changed);
  const back = () => accounts.get().status === 'in' && current.status !== 'conflict' && void run();
  document.addEventListener('visibilitychange', () => !document.hidden && back());
  window.addEventListener('online', back);
  void accounts.refresh();
}
