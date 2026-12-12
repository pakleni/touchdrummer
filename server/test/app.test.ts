import assert from 'node:assert/strict';
import { test } from 'node:test';
import { app, type Env } from '../src/index.ts';

/** The smallest stand-in for D1 that the routes use. */
const db = (fail = false) =>
  ({
    prepare: () => ({
      first: async () => {
        if (fail) throw new Error('D1 is down');
        return { 1: 1 };
      },
    }),
  }) as unknown as D1Database;

const env = (fail = false): Env => ({ DB: db(fail) });

test('health says ok when the database answers', async () => {
  const res = await app.request('/api/health', {}, env());
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, db: true });
});

test('health says 503 when the database does not', async () => {
  const res = await app.request('/api/health', {}, env(true));
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, db: false });
});

test('an unknown route is a JSON 404', async () => {
  const res = await app.request('/api/nope', {}, env());
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'not found' });
});
