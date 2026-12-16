import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/index.ts';
import { removeExpiredSessions } from '../src/record.ts';
import { MAX_SONG_CHARS, MAX_SONGS_CHARS } from '../../src/core/sync.ts';
import { checkData } from '../src/data.ts';
import { claims, envWith, ORIGIN, signer, testDb } from './helpers.ts';

const NOW = Date.UTC(2026, 11, 12, 12);

/** An app wired to a fresh database and one fake Google key. */
async function setup(over = {}) {
  const { db, sql } = testDb();
  const key = await signer();
  const clock = { now: NOW };
  const app = createApp({ keys: async () => [key.jwk], now: () => clock.now });
  const env = envWith(db, over);
  const call = (path: string, init: RequestInit = {}) => app.request(path, init, env);
  const post = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    call(path, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  /** Signs in and returns the cookie header to send back. */
  const signIn = async (sub = 'google-user-1') => {
    const res = await post('/api/auth/google', { credential: await key.sign(claims({ sub }, NOW)) });
    assert.equal(res.status, 200);
    return (res.headers.get('set-cookie') ?? '').split(';')[0];
  };
  return { app, call, post, signIn, sql, key, clock, db };
}

test('health says ok when the database answers', async () => {
  const { call } = await setup();
  const res = await call('/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, db: true });
});

test('health says 503 when the database does not', async () => {
  const { app } = await setup();
  const broken = { prepare: () => ({ first: async () => { throw new Error('D1 is down'); } }) } as unknown as D1Database;
  const res = await app.request('/api/health', {}, envWith(broken));
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, db: false });
});

test('an unknown route is a JSON 404', async () => {
  const { call } = await setup();
  const res = await call('/api/nope');
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'not found' });
});

test('a valid Google token signs you in with a locked-down cookie and stores only a hash', async () => {
  const { post, signIn, call, sql } = await setup();
  const res = await post('/api/auth/google', { credential: await (await signer()).sign(claims()) });
  assert.equal(res.status, 401, 'a token signed with some other key is refused');

  const cookie = await signIn();
  const user = sql.prepare('SELECT * FROM users').get() as { google_sub: string };
  assert.equal(user.google_sub, 'google-user-1');
  const token = cookie.split('=')[1];
  const stored = sql.prepare('SELECT token_hash FROM sessions').get() as { token_hash: string };
  assert.notEqual(stored.token_hash, token);
  assert.equal(stored.token_hash.length, 64);

  const me = await call('/api/me', { headers: { Cookie: cookie } });
  assert.deepEqual(await me.json(), { signedIn: true, accountId: 'google-user-1', createdAt: NOW });
});

test('the session cookie is HttpOnly, Secure, SameSite=Lax, scoped to /api and lasts 30 days', async () => {
  const { post, key } = await setup();
  const res = await post('/api/auth/google', { credential: await key.sign(claims({}, NOW)) });
  const header = res.headers.get('set-cookie') ?? '';
  assert.match(header, /HttpOnly/i);
  assert.match(header, /Secure/i);
  assert.match(header, /SameSite=Lax/i);
  assert.match(header, /Path=\/api/);
  assert.match(header, /Max-Age=2592000/);
});

test('signing in twice is the same person', async () => {
  const { signIn, sql } = await setup();
  await signIn();
  await signIn();
  assert.equal((sql.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n, 1);
  assert.equal((sql.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n, 2);
});

test('tokens that are not good for this app are refused', async () => {
  const { post, key } = await setup();
  const bad: Record<string, unknown>[] = [
    claims({ aud: 'someone-elses-client' }, NOW),
    claims({ iss: 'https://evil.example' }, NOW),
    claims({ exp: Math.floor(NOW / 1000) - 1 }, NOW),
    claims({ sub: '' }, NOW),
  ];
  for (const c of bad) assert.equal((await post('/api/auth/google', { credential: await key.sign(c) })).status, 401, JSON.stringify(c));
  assert.equal((await post('/api/auth/google', { credential: await key.sign(claims({}, NOW), { alg: 'none' }) })).status, 401);
  assert.equal((await post('/api/auth/google', { credential: await key.sign(claims({}, NOW), { kid: 'unknown' }) })).status, 401);
  const tampered = (await key.sign(claims({}, NOW))).replace(/\.[^.]+\./, `.${Buffer.from(JSON.stringify(claims({ sub: 'someone-else' }, NOW))).toString('base64url')}.`);
  assert.equal((await post('/api/auth/google', { credential: tampered })).status, 401);
  assert.equal((await post('/api/auth/google', { credential: 'not a token' })).status, 401);
  assert.equal((await post('/api/auth/google', {})).status, 400);
  assert.equal((await post('/api/auth/google', { credential: 5 })).status, 400);
});

test('sign-in is off until a client id is set', async () => {
  const { post, key } = await setup({ GOOGLE_CLIENT_ID: '' });
  const res = await post('/api/auth/google', { credential: await key.sign(claims({ aud: '' }, NOW)) });
  assert.equal(res.status, 503);
});

test('a request from another site cannot change anything', async () => {
  const { call, signIn } = await setup();
  const cookie = await signIn();
  for (const [method, path] of [['POST', '/api/auth/logout'], ['DELETE', '/api/account'], ['POST', '/api/auth/google']]) {
    const none = await call(path, { method, headers: { Cookie: cookie } });
    const other = await call(path, { method, headers: { Cookie: cookie, Origin: 'https://evil.example' } });
    assert.equal(none.status, 403, `${method} ${path} without an Origin`);
    assert.equal(other.status, 403, `${method} ${path} from another site`);
  }
});

test('a session ends after 30 days', async () => {
  const { call, signIn, clock } = await setup();
  const cookie = await signIn();
  clock.now = NOW + 30 * 24 * 3600 * 1000 - 1;
  assert.equal(((await (await call('/api/me', { headers: { Cookie: cookie } })).json()) as { signedIn: boolean }).signedIn, true);
  clock.now = NOW + 30 * 24 * 3600 * 1000;
  assert.equal(((await (await call('/api/me', { headers: { Cookie: cookie } })).json()) as { signedIn: boolean }).signedIn, false);
});

test('a missing or made-up cookie is signed out', async () => {
  const { call } = await setup();
  assert.deepEqual(await (await call('/api/me')).json(), { signedIn: false });
  assert.deepEqual(await (await call('/api/me', { headers: { Cookie: 'td_session=made-up' } })).json(), { signedIn: false });
});

test('signing out ends that session only', async () => {
  const { call, post, signIn, sql } = await setup();
  const first = await signIn();
  const second = await signIn();
  const res = await post('/api/auth/logout', undefined, { Cookie: first });
  assert.equal(res.status, 200);
  assert.deepEqual(await (await call('/api/me', { headers: { Cookie: first } })).json(), { signedIn: false });
  assert.equal(((await (await call('/api/me', { headers: { Cookie: second } })).json()) as { signedIn: boolean }).signedIn, true);
  assert.equal((sql.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n, 1);
});

test('deleting the account removes the person and every session, and nobody else', async () => {
  const { call, signIn, sql } = await setup();
  const mine = await signIn('me');
  await signIn('me');
  const theirs = await signIn('someone-else');
  const res = await call('/api/account', { method: 'DELETE', headers: { Origin: ORIGIN, Cookie: mine } });
  assert.deepEqual(await res.json(), { deleted: true });
  assert.deepEqual(sql.prepare('SELECT google_sub FROM users').all().map((r) => ({ ...r })), [{ google_sub: 'someone-else' }]);
  assert.equal((sql.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n, 1);
  assert.equal(((await (await call('/api/me', { headers: { Cookie: theirs } })).json()) as { signedIn: boolean }).signedIn, true);
  assert.equal((await call('/api/account', { method: 'DELETE', headers: { Origin: ORIGIN } })).status, 401);
});

const lesson = (at: number) => ({ at, bpm: 80, bars: 8, failed: 0, accuracy: 1, seconds: 30, elements: {}, take: [{ strokes: [] }], raw: [[1, 36, 'kick', 90]] });
const mine = (over: Record<string, unknown> = {}) => ({
  settings: { lessonBars: 12, toleranceMs: 60, midiInput: 'my-kit', latencyMs: 40, theme: 'dark', language: 'de' },
  progress: { tempo: 90, history: [lesson(1), lesson(2)], lessons: 2 },
  ...over,
});

test('data needs a sign-in, and a new account has none', async () => {
  const { call, put, signIn } = await dataSetup();
  assert.equal((await call('/api/data')).status, 401);
  assert.equal((await put('/api/data', { baseVersion: 0, data: mine() })).status, 401);
  const cookie = await signIn();
  const res = await call('/api/data', { headers: { Cookie: cookie } });
  assert.deepEqual(await res.json(), { version: 0, updatedAt: NOW, data: null });
});

async function dataSetup() {
  const s = await setup();
  const put = (path: string, body: unknown, cookie?: string) =>
    s.call(path, { method: 'PUT', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
  return { ...s, put };
}

test('saving data bumps the version, keeps only what syncs and leaves the recordings on the device', async () => {
  const { call, put, signIn } = await dataSetup();
  const cookie = await signIn();
  const res = await put('/api/data', { baseVersion: 0, data: mine() }, cookie);
  assert.deepEqual(await res.json(), { version: 1 });
  const got = (await (await call('/api/data', { headers: { Cookie: cookie } })).json()) as { version: number; data: { settings: Record<string, unknown>; progress: { tempo: number; history: Record<string, unknown>[] } } };
  assert.equal(got.version, 1);
  assert.deepEqual(got.data.settings, { lessonBars: 12, toleranceMs: 60, theme: 'dark', language: 'de' }, 'kit settings stay on the device');
  assert.equal(got.data.progress.tempo, 90);
  assert.equal(got.data.progress.history.length, 2);
  for (const l of got.data.progress.history) {
    assert.equal(l.take, undefined);
    assert.equal(l.raw, undefined);
  }
});

const SONG = JSON.stringify({ format: 'touchdrummer-song', version: 1, title: 'Six eight', bpm: 120, time: '6/8', sections: [{ name: 'A', bars: [{ hihat: 'x-xx-x', kick: 'x-----' }] }] });

test('songs are saved with the rest, and a document without them stays as it was', async () => {
  const { call, put, signIn } = await dataSetup();
  const cookie = await signIn();
  const get = async () => ((await (await call('/api/data', { headers: { Cookie: cookie } })).json()) as { data: { songs?: { id: string; text: string }[] } }).data;
  assert.equal((await put('/api/data', { baseVersion: 0, data: mine() }, cookie)).status, 200);
  assert.equal('songs' in (await get()), false);
  assert.equal((await put('/api/data', { baseVersion: 1, data: mine({ songs: [{ id: 'a', text: SONG, extra: 1 }] }) }, cookie)).status, 200);
  assert.deepEqual((await get()).songs, [{ id: 'a', text: SONG }]);
});

test('songs that the app would not open, or too many, are refused rather than stored', async () => {
  const { put, signIn } = await dataSetup();
  const cookie = await signIn();
  const send = (songs: unknown) => put('/api/data', { baseVersion: 0, data: mine({ songs }) }, cookie);
  assert.equal((await send([{ id: 'a', text: '{"not":"a song"}' }])).status, 400);
  assert.equal((await send([{ id: 'a' }])).status, 400);
  assert.equal((await send('nope')).status, 400);
  assert.equal((await send(Array.from({ length: 31 }, (_, i) => ({ id: String(i), text: SONG })))).status, 400);
  assert.equal((await send([{ id: 'a', text: SONG + ' '.repeat(MAX_SONG_CHARS) }])).status, 400);
  const big = (id: string) => ({ id, text: SONG + ' '.repeat(MAX_SONG_CHARS - SONG.length) });
  const fits = Math.floor(MAX_SONGS_CHARS / MAX_SONG_CHARS);
  assert.equal((await send(Array.from({ length: fits + 1 }, (_, i) => big(String(i))))).status, 400, 'over the budget all songs share');
});

test('a song already stored with the same text is not read again; a new or changed one is', () => {
  const data = (songs: unknown) => ({ settings: {}, progress: {}, songs });
  // Text the app would refuse: accepted only because the server holds exactly this already.
  const odd = { id: 'a', text: '{"format":"touchdrummer-song"}' };
  assert.ok(checkData(data([odd]), data([odd])), 'unchanged, so not read');
  assert.equal(checkData(data([odd]), null), null, 'new, so read and refused');
  assert.equal(checkData(data([odd]), data([{ id: 'a', text: SONG }])), null, 'changed, so read and refused');
  assert.equal(checkData(data([{ id: 'b', text: odd.text }]), data([odd])), null, 'same text under another id is read');
});

test('setlists are saved with the songs, and bad ones are refused', async () => {
  const { call, put, signIn } = await dataSetup();
  const cookie = await signIn();
  const get = async () => ((await (await call('/api/data', { headers: { Cookie: cookie } })).json()) as { data: { setlists?: unknown[] } }).data;
  const list = { id: 'l', name: 'Gig', songs: ['a', 'a'], extra: 1 };
  assert.equal((await put('/api/data', { baseVersion: 0, data: mine({ songs: [{ id: 'a', text: SONG }], setlists: [list] }) }, cookie)).status, 200);
  assert.deepEqual((await get()).setlists, [{ id: 'l', name: 'Gig', songs: ['a', 'a'] }]);
  const send = (setlists: unknown) => put('/api/data', { baseVersion: 1, data: mine({ setlists }) }, cookie);
  assert.equal((await send([{ id: 'l', name: '', songs: [] }])).status, 400, 'a setlist needs a name');
  assert.equal((await send([{ id: 'l', name: 'x', songs: [1] }])).status, 400);
  assert.equal((await send([{ id: 'l', name: 'x', songs: Array(51).fill('a') }])).status, 400);
  assert.equal((await send(Array.from({ length: 21 }, (_, i) => ({ id: String(i), name: 'x', songs: [] })))).status, 400);
});

test('a device that is behind is refused and told the current version', async () => {
  const { put, signIn, call } = await dataSetup();
  const cookie = await signIn();
  assert.equal((await put('/api/data', { baseVersion: 0, data: mine() }, cookie)).status, 200);
  const stale = await put('/api/data', { baseVersion: 0, data: mine({ progress: { tempo: 50 } }) }, cookie);
  assert.equal(stale.status, 409);
  assert.deepEqual(await stale.json(), { error: 'behind', version: 1 });
  const ahead = await put('/api/data', { baseVersion: 5, data: mine() }, cookie);
  assert.equal(ahead.status, 409, 'a version the server never gave out is refused too');
  const kept = (await (await call('/api/data', { headers: { Cookie: cookie } })).json()) as { data: { progress: { tempo: number } } };
  assert.equal(kept.data.progress.tempo, 90, 'the refused write changed nothing');
  assert.equal((await put('/api/data', { baseVersion: 1, data: mine() }, cookie)).status, 200);
});

test('data that is not usable is refused', async () => {
  const { put, signIn, call } = await dataSetup();
  const cookie = await signIn();
  for (const body of [{}, { baseVersion: 0 }, { baseVersion: '0', data: mine() }, { baseVersion: -1, data: mine() }, { baseVersion: 0.5, data: mine() }, { baseVersion: 0, data: 'x' }, { baseVersion: 0, data: { settings: {}, progress: [] } }, { baseVersion: 0, data: { settings: [], progress: {} } }]) {
    assert.equal((await put('/api/data', body, cookie)).status, 400, JSON.stringify(body).slice(0, 60));
  }
  const notJson = await call('/api/data', { method: 'PUT', headers: { Origin: ORIGIN, Cookie: cookie }, body: '{nope' });
  assert.equal(notJson.status, 400);
  const bad = await put('/api/data', { baseVersion: 0, data: mine({ settings: { lessonBars: 99, theme: 'neon', toleranceMs: 'x' } }) }, cookie);
  assert.equal(bad.status, 200, 'values that do not fit are dropped, not stored');
  const got = (await (await call('/api/data', { headers: { Cookie: cookie } })).json()) as { data: { settings: Record<string, unknown> } };
  assert.deepEqual(got.data.settings, {});
});

test('a very large save is refused', async () => {
  const { put, signIn } = await dataSetup();
  const cookie = await signIn();
  const huge = mine({ progress: { tempo: 80, history: Array.from({ length: 9000 }, (_, i) => lesson(i)) } });
  assert.equal((await put('/api/data', { baseVersion: 0, data: huge }, cookie)).status, 413);
});

test('each person has their own data', async () => {
  const { put, signIn, call } = await dataSetup();
  const a = await signIn('a');
  const b = await signIn('b');
  await put('/api/data', { baseVersion: 0, data: mine() }, a);
  const theirs = (await (await call('/api/data', { headers: { Cookie: b } })).json()) as { version: number; data: unknown };
  assert.deepEqual([theirs.version, theirs.data], [0, null]);
  assert.equal((await put('/api/data', { baseVersion: 0, data: mine() }, b)).status, 200, 'their version counts from zero too');
});

test('a write from another site is refused', async () => {
  const { call, signIn } = await dataSetup();
  const cookie = await signIn();
  const res = await call('/api/data', { method: 'PUT', headers: { Origin: 'https://evil.example', Cookie: cookie }, body: JSON.stringify({ baseVersion: 0, data: mine() }) });
  assert.equal(res.status, 403);
});

const counts = (sql: { prepare: (q: string) => { all: () => unknown[] } }) =>
  (sql.prepare('SELECT day, event, detail, count, total FROM daily_counts ORDER BY day, event, detail').all() as Record<string, unknown>[]).map((r) => ({ ...r }));

test('the app can report what is allowed, and the totals add up per day', async () => {
  const { post, sql, clock } = await setup();
  const one = await post('/api/event', { events: [{ event: 'app_open', detail: 'de' }, { event: 'lesson_finished', detail: 'kit', value: 95 }, { event: 'lesson_accuracy', detail: '90-100' }] });
  assert.equal(one.status, 204);
  await post('/api/event', { events: [{ event: 'lesson_finished', detail: 'kit', value: 30 }, { event: 'skill_mastered', detail: 'hat8' }] });
  clock.now = NOW + 24 * 3600 * 1000;
  await post('/api/event', { events: [{ event: 'app_open', detail: 'de' }] });
  assert.deepEqual(counts(sql), [
    { day: '2026-12-12', event: 'app_open', detail: 'de', count: 1, total: 0 },
    { day: '2026-12-12', event: 'lesson_accuracy', detail: '90-100', count: 1, total: 0 },
    { day: '2026-12-12', event: 'lesson_finished', detail: 'kit', count: 2, total: 125 },
    { day: '2026-12-12', event: 'skill_mastered', detail: 'hat8', count: 1, total: 0 },
    { day: '2026-12-13', event: 'app_open', detail: 'de', count: 1, total: 0 },
  ]);
});

test('nothing can be counted that is not on the list, and a refused request counts nothing at all', async () => {
  const { post, sql, call } = await setup();
  const bad: unknown[] = [
    {},
    { events: [] },
    { events: 'x' },
    { events: [{ event: 'made_up' }] },
    { events: [{ event: 'app_open', detail: 'klingon' }] },
    { events: [{ event: 'app_open', detail: 'en' }, { event: 'app_open', detail: 'who-is-this-person' }] },
    { events: [{ event: 'lesson_finished', detail: 'kit', value: 99999 }] },
    { events: [{ event: 'lesson_finished', detail: 'kit', value: -1 }] },
    { events: [{ event: 'lesson_finished', detail: 'kit', value: 1.5 }] },
    { events: [{ event: 'app_open', detail: 'en', value: 5 }] },
    { events: [{ event: 'sign_in', detail: 'new' }] },
    { events: [{ event: 'account_deleted', detail: '' }] },
    { events: Array.from({ length: 9 }, () => ({ event: 'app_open', detail: 'en' })) },
  ];
  for (const body of bad) assert.equal((await post('/api/event', body)).status, 400, JSON.stringify(body).slice(0, 80));
  assert.equal((await post('/api/event', { events: [{ event: 'app_open', detail: 'en', pad: 'x'.repeat(3000) }] })).status, 413);
  assert.equal((await call('/api/event', { method: 'POST', headers: { Origin: ORIGIN }, body: '{nope' })).status, 400);
  assert.deepEqual(counts(sql), []);
});

test('counting is not an account feature: it needs no sign-in, but still only from the app itself', async () => {
  const { call } = await setup();
  const res = await call('/api/event', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: JSON.stringify({ events: [{ event: 'app_open', detail: 'en' }] }) });
  assert.equal(res.status, 403);
});

test('the server counts sign-ins as new or returning, and deleted accounts', async () => {
  const { signIn, call, sql, clock } = await setup();
  const cookie = await signIn('person');
  clock.now += 1000;
  await signIn('person');
  await signIn('another');
  await call('/api/account', { method: 'DELETE', headers: { Origin: ORIGIN, Cookie: cookie } });
  assert.deepEqual(counts(sql).map((r) => [r.event, r.detail, r.count]), [['account_deleted', '', 1], ['sign_in', 'new', 2], ['sign_in', 'returning', 1]]);
});

test('the totals table holds nothing about who', () => {
  const { sql } = testDb();
  const columns = (sql.prepare('PRAGMA table_info(daily_counts)').all() as { name: string }[]).map((c) => c.name);
  assert.deepEqual(columns, ['day', 'event', 'detail', 'count', 'total']);
});

test('a failure in counting does not stop a sign-in', async () => {
  const { db } = testDb();
  const broken = new Proxy(db, {
    get: (target, key) =>
      key === 'prepare'
        ? (q: string) => (q.includes('daily_counts') ? { bind: () => ({ run: async () => { throw new Error('counting is down'); } }) } : (target as unknown as Record<string, (q: string) => unknown>).prepare(q))
        : (target as unknown as Record<string, unknown>)[key as string],
  });
  const key = await signer();
  const flaky = createApp({ keys: async () => [key.jwk], now: () => NOW });
  const res = await flaky.request('/api/auth/google', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ credential: await key.sign(claims({}, NOW)) }) }, envWith(broken as unknown as D1Database));
  assert.equal(res.status, 200);
});

test('the daily cleanup removes sessions that have expired and keeps the rest', async () => {
  const { signIn, sql, db } = await setup();
  await signIn('old');
  // Someone who signed in later, whose session is still good thirty-one days after the first.
  sql.prepare("INSERT INTO users (google_sub, created_at, updated_at) VALUES ('newer', 1, 1)").run();
  const id = (sql.prepare("SELECT id FROM users WHERE google_sub = 'newer'").get() as { id: number }).id;
  const later = NOW + 31 * 24 * 3600 * 1000;
  sql.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run('hash', id, NOW, later + 1000);
  assert.equal(await removeExpiredSessions(db, later), 1);
  const left = sql.prepare('SELECT u.google_sub AS sub FROM sessions s JOIN users u ON u.id = s.user_id').all().map((r) => ({ ...r }));
  assert.deepEqual(left, [{ sub: 'newer' }]);
  assert.equal(await removeExpiredSessions(db, later), 0, 'nothing more to remove');
});
