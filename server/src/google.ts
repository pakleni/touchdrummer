/** Checking a Google sign-in token (an RS256 JWT) against Google's public keys. */

export type Jwk = JsonWebKey & { kid?: string };
export type KeyFetcher = (refresh: boolean) => Promise<Jwk[]>;

const CERTS = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

let cached: { keys: Jwk[]; until: number } | null = null;

/** Google's current keys, kept for an hour; `refresh` skips the copy, for a token signed with a newer key. */
export const googleKeys: KeyFetcher = async (refresh) => {
  if (!refresh && cached && cached.until > Date.now()) return cached.keys;
  const res = await fetch(CERTS);
  if (!res.ok) throw new Error(`Google keys: ${res.status}`);
  const { keys } = (await res.json()) as { keys: Jwk[] };
  cached = { keys, until: Date.now() + 3600_000 };
  return keys;
};

const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const json = (s: string) => JSON.parse(new TextDecoder().decode(b64(s)));

/** The Google account id (`sub`) a valid token belongs to, or null for anything that isn't one. */
export async function verifyGoogleToken(token: string, clientId: string, keys: KeyFetcher, nowMs = Date.now()): Promise<string | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const header = json(parts[0]);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
    let jwk = (await keys(false)).find((k) => k.kid === header.kid);
    jwk ??= (await keys(true)).find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64(parts[2]), signed))) return null;
    const claims = json(parts[1]);
    if (!ISSUERS.includes(claims.iss) || claims.aud !== clientId) return null;
    if (typeof claims.exp !== 'number' || claims.exp * 1000 <= nowMs) return null;
    return typeof claims.sub === 'string' && claims.sub ? claims.sub : null;
  } catch {
    return null;
  }
}
