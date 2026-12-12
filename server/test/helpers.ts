import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Env } from '../src/index.ts';

const MIGRATIONS = join(import.meta.dirname, '..', 'migrations');

/** A D1-shaped wrapper over in-memory SQLite with the real migrations applied, plus the raw handle for assertions. */
export function testDb() {
  const sql = new DatabaseSync(':memory:');
  for (const f of readdirSync(MIGRATIONS).sort()) sql.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
  const statement = (query: string, args: unknown[]) => ({
    bind: (...a: unknown[]) => statement(query, a),
    first: async () => (sql.prepare(query).get(...(args as never[])) as unknown) ?? null,
    run: async () => ({ success: true, meta: { changes: Number(sql.prepare(query).run(...(args as never[])).changes) } }),
  });
  const db = { prepare: (query: string) => statement(query, []) } as unknown as D1Database;
  return { db, sql };
}

export const ORIGIN = 'https://touchdrummer.com';
export const CLIENT_ID = 'client-123.apps.googleusercontent.com';

export const envWith = (db: D1Database, over: Partial<Env> = {}): Env => ({ DB: db, GOOGLE_CLIENT_ID: CLIENT_ID, ALLOWED_ORIGINS: ORIGIN, ...over });

const enc = (o: unknown) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');

/** A throwaway signing key that stands in for Google's. */
export async function signer(kid = 'key-1') {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const jwk = { ...((await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey), kid, alg: 'RS256', use: 'sig' };
  const sign = async (claims: Record<string, unknown>, header: Record<string, unknown> = {}) => {
    const head = enc({ alg: 'RS256', kid, typ: 'JWT', ...header });
    const body = enc(claims);
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${head}.${body}`));
    return `${head}.${body}.${Buffer.from(sig).toString('base64url')}`;
  };
  return { jwk, sign };
}

export const claims = (over: Record<string, unknown> = {}, now = Date.now()) => ({
  iss: 'https://accounts.google.com',
  aud: CLIENT_ID,
  sub: 'google-user-1',
  exp: Math.floor(now / 1000) + 3600,
  ...over,
});
