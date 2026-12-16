import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { checkData, MAX_BYTES } from './data.ts';
import { MAX_EVENT_BYTES, parseEvents } from './events.ts';
import { record, removeExpiredSessions } from './record.ts';
import { googleKeys, type KeyFetcher, verifyGoogleToken } from './google.ts';
import { COOKIE, hashToken, newToken, SESSION_MS } from './session.ts';

export type Env = {
  DB: D1Database;
  /** The OAuth client id of the web app (public). Empty means sign-in is not set up. */
  GOOGLE_CLIENT_ID: string;
  /** Origins allowed to change anything, comma separated. */
  ALLOWED_ORIGINS: string;
};

type Deps = { keys: KeyFetcher; now: () => number };
type App = { Bindings: Env; Variables: { userId: number } };

const cookieOptions = { path: '/api', httpOnly: true, secure: true, sameSite: 'Lax' } as const;

export function createApp(deps: Deps = { keys: googleKeys, now: Date.now }) {
  const app = new Hono<App>();
  /** The server's own counts. A failure here must never get in the way of what is being counted. */
  const count = (db: D1Database, event: string, detail: string) => record(db, deps.now(), [{ event, detail, value: 0 }]).catch((e) => console.error(e));

  // Answers whether the Worker is up and can reach its database. It reports nothing else.
  app.get('/api/health', async (c) => {
    try {
      await c.env.DB.prepare('SELECT 1').first();
    } catch {
      return c.json({ ok: false, db: false }, 503);
    }
    return c.json({ ok: true, db: true });
  });

  // Anything that changes data must come from the app itself: with SameSite=Lax this stops other sites from using the cookie.
  app.use('/api/*', async (c, next) => {
    if (c.req.method === 'GET' || c.req.method === 'HEAD') return next();
    const allowed = c.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim());
    if (!allowed.includes(c.req.header('Origin') ?? '')) return c.json({ error: 'forbidden' }, 403);
    return next();
  });

  const userOf = async (c: { env: Env; req: { raw: Request } }, token: string | undefined) => {
    if (!token) return null;
    const row = await c.env.DB.prepare('SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?')
      .bind(await hashToken(token), deps.now())
      .first<{ user_id: number }>();
    return row?.user_id ?? null;
  };

  app.get('/api/me', async (c) => {
    const id = await userOf(c, getCookie(c, COOKIE));
    if (id === null) return c.json({ signedIn: false });
    const row = await c.env.DB.prepare('SELECT google_sub, created_at FROM users WHERE id = ?').bind(id).first<{ google_sub: string; created_at: number }>();
    // The account id is shown to its owner in Settings, so they can quote it when asking for help without signing in.
    return c.json({ signedIn: true, accountId: row?.google_sub ?? null, createdAt: row?.created_at ?? null });
  });

  // The person's synced data: one document and a version, so a device that is behind can't overwrite a newer one.
  app.get('/api/data', async (c) => {
    const id = await userOf(c, getCookie(c, COOKIE));
    if (id === null) return c.json({ error: 'sign in first' }, 401);
    const row = await c.env.DB.prepare('SELECT data, version, updated_at FROM users WHERE id = ?').bind(id).first<{ data: string | null; version: number; updated_at: number }>();
    if (!row) return c.json({ error: 'sign in first' }, 401);
    return c.json({ version: row.version, updatedAt: row.updated_at, data: row.data === null ? null : JSON.parse(row.data) });
  });

  app.put('/api/data', async (c) => {
    const id = await userOf(c, getCookie(c, COOKIE));
    if (id === null) return c.json({ error: 'sign in first' }, 401);
    const text = await c.req.text();
    if (text.length > MAX_BYTES) return c.json({ error: 'too big' }, 413);
    let body: { baseVersion?: unknown; data?: unknown };
    try {
      body = JSON.parse(text);
    } catch {
      return c.json({ error: 'not json' }, 400);
    }
    // What is stored already, so songs that haven't changed aren't read again.
    const before = await c.env.DB.prepare('SELECT data FROM users WHERE id = ?').bind(id).first<{ data: string | null }>();
    const checked = checkData(body.data, before?.data ? JSON.parse(before.data) : null);
    if (!Number.isInteger(body.baseVersion) || (body.baseVersion as number) < 0 || !checked) return c.json({ error: 'not usable data' }, 400);
    const json = JSON.stringify(checked);
    if (json.length > MAX_BYTES) return c.json({ error: 'too big' }, 413);
    // One statement, so two devices writing at once can't both win.
    const done = await c.env.DB.prepare('UPDATE users SET data = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ? RETURNING version')
      .bind(json, deps.now(), id, body.baseVersion)
      .first<{ version: number }>();
    if (done) return c.json({ version: done.version });
    const now = await c.env.DB.prepare('SELECT version FROM users WHERE id = ?').bind(id).first<{ version: number }>();
    return c.json({ error: 'behind', version: now?.version ?? null }, 409);
  });

  // Anonymous totals from the app: no sign-in, no identifier, nothing stored but a count under a fixed name.
  app.post('/api/event', async (c) => {
    const text = await c.req.text();
    if (text.length > MAX_EVENT_BYTES) return c.json({ error: 'too big' }, 413);
    let items: ReturnType<typeof parseEvents>;
    try {
      items = parseEvents(JSON.parse(text));
    } catch {
      items = null;
    }
    if (!items) return c.json({ error: 'not counted' }, 400);
    await record(c.env.DB, deps.now(), items);
    return c.body(null, 204);
  });

  app.post('/api/auth/google', async (c) => {
    if (!c.env.GOOGLE_CLIENT_ID) return c.json({ error: 'sign-in is not set up' }, 503);
    const body = await c.req.json<{ credential?: unknown }>().catch(() => null);
    if (typeof body?.credential !== 'string') return c.json({ error: 'credential needed' }, 400);
    const sub = await verifyGoogleToken(body.credential, c.env.GOOGLE_CLIENT_ID, deps.keys, deps.now());
    if (!sub) return c.json({ error: 'sign-in failed' }, 401);

    const now = deps.now();
    const user = await c.env.DB.prepare(
      'INSERT INTO users (google_sub, created_at, updated_at) VALUES (?, ?, ?) ON CONFLICT(google_sub) DO UPDATE SET updated_at = excluded.updated_at RETURNING id, created_at',
    )
      .bind(sub, now, now)
      .first<{ id: number; created_at: number }>();
    if (!user) throw new Error('user not saved');
    await count(c.env.DB, 'sign_in', user.created_at === now ? 'new' : 'returning');

    // Old sign-ins of this person that have run out can go.
    await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?').bind(user.id, now).run();
    const token = newToken();
    await c.env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .bind(await hashToken(token), user.id, now, now + SESSION_MS)
      .run();
    setCookie(c, COOKIE, token, { ...cookieOptions, maxAge: SESSION_MS / 1000 });
    return c.json({ signedIn: true });
  });

  app.post('/api/auth/logout', async (c) => {
    const token = getCookie(c, COOKIE);
    if (token) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await hashToken(token)).run();
    deleteCookie(c, COOKIE, cookieOptions);
    return c.json({ signedIn: false });
  });

  // Removes the person and, through the foreign key, every sign-in and everything stored for them.
  app.delete('/api/account', async (c) => {
    const id = await userOf(c, getCookie(c, COOKIE));
    if (id === null) return c.json({ error: 'sign in first' }, 401);
    await c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
    await count(c.env.DB, 'account_deleted', '');
    deleteCookie(c, COOKIE, cookieOptions);
    return c.json({ deleted: true });
  });

  app.notFound((c) => c.json({ error: 'not found' }, 404));

  // Never leak internals: log the cause, answer with a plain 500.
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: 'internal error' }, 500);
  });

  return app;
}

const app = createApp();

export default {
  fetch: app.fetch,
  // Once a day (see wrangler.toml): clear out sign-ins that have expired.
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(removeExpiredSessions(env.DB, Date.now()).then((n) => console.log(`removed ${n} expired sessions`)));
  },
};
