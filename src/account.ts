import { useEffect, useState } from 'preact/hooks';

/** The public id of the Google "Web application" client. It is not a secret. */
export const GOOGLE_CLIENT_ID = '645369340283-9tt0vf3sm9piq38k94ddjoguh50k8chu.apps.googleusercontent.com';

/** Set once this device has signed in, so a device that never did makes no request to the server at all. */
const EVER = 'touchdrummer-account';
/** Where this device last agreed with the server (see sync.ts). It goes with the account. */
export const SYNC_META = 'touchdrummer-sync';

export interface Account {
  /** `unavailable`: the server can't be reached (offline, or a dev server without the API). */
  status: 'out' | 'in' | 'unavailable';
  accountId?: string;
}

let account: Account = { status: 'out' };
const listeners = new Set<() => void>();
const set = (next: Account) => {
  account = next;
  for (const fn of [...listeners]) fn();
};

const ever = () => {
  try {
    return localStorage.getItem(EVER) === '1';
  } catch {
    return false;
  }
};

/** The answer as JSON and the status, or null when the server isn't there (offline, or the app's own page came back instead). */
export async function call(path: string, method = 'GET', body?: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> } | null> {
  try {
    const res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.headers.get('content-type')?.includes('application/json')) return null;
    return { ok: res.ok, status: res.status, data: (await res.json()) as Record<string, unknown> };
  } catch {
    return null;
  }
}

async function refresh(): Promise<void> {
  if (!ever()) return set({ status: 'out' });
  const me = await call('/api/me');
  if (!me?.ok) return set({ status: 'unavailable' });
  set(me.data.signedIn ? { status: 'in', accountId: String(me.data.accountId ?? '') } : { status: 'out' });
}

export const accounts = {
  get: () => account,
  refresh,
  /** Trade the token Google's button gave for a session. Returns whether it worked. */
  async signIn(credential: string): Promise<boolean> {
    const res = await call('/api/auth/google', 'POST', { credential });
    if (!res?.ok) return false;
    try {
      localStorage.setItem(EVER, '1');
    } catch {
      // Without storage the next visit starts signed out of the page, but the cookie still holds.
    }
    await refresh();
    return account.status === 'in';
  },
  async signOut(): Promise<boolean> {
    const res = await call('/api/auth/logout', 'POST');
    if (res?.ok) set({ status: 'out' });
    return !!res?.ok;
  },
  /** Removes the account and everything stored for it on the server. Data in this browser stays. */
  async remove(): Promise<boolean> {
    const res = await call('/api/account', 'DELETE');
    if (!res?.ok) return false;
    try {
      localStorage.removeItem(EVER);
      localStorage.removeItem(SYNC_META);
    } catch {
      // Nothing to clean up.
    }
    set({ status: 'out' });
    return true;
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};

export function useAccount(): Account {
  const [, tick] = useState(0);
  useEffect(() => accounts.subscribe(() => tick((n) => n + 1)), []);
  return account;
}

// ---- Google's sign-in button, fetched only when someone opens the Account section ----

interface GoogleId {
  initialize(options: { client_id: string; callback: (r: { credential: string }) => void }): void;
  renderButton(element: HTMLElement, options: Record<string, unknown>): void;
}
declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } };
  }
}

let loading: Promise<GoogleId> | null = null;
/**
 * Google's script, loaded once. Rejects if it can't be reached, and tries again next time.
 * Its button speaks the language the script was loaded in (the button's own `locale` is ignored, and without
 * one Google goes by where the person is), so the app's language goes with it; a later change of language
 * reaches the button on the next page load.
 */
export function loadGoogle(language: string): Promise<GoogleId> {
  loading ??= new Promise<GoogleId>((resolve, reject) => {
    if (window.google) return resolve(window.google.accounts.id);
    const script = document.createElement('script');
    script.src = `https://accounts.google.com/gsi/client?hl=${encodeURIComponent(language)}`;
    script.async = true;
    script.onload = () => (window.google ? resolve(window.google.accounts.id) : reject(new Error('Google sign-in did not load')));
    script.onerror = () => reject(new Error('Google sign-in did not load'));
    document.head.append(script);
  }).catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}
