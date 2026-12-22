// Adapted from Standcast (MIT). See THIRD_PARTY_NOTICES.md.

export const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
export const GOOGLE_CERTS = 'https://www.googleapis.com/oauth2/v3/certs';

const CACHE_MS = 60 * 60 * 1000;
const REFRESH_MS = 5 * 60 * 1000;
const SKEW_MS = 60_000;

type Key = JsonWebKey & { kid?: string };
export type Claims = Record<string, unknown>;
export type KeySource = (opts?: { refresh?: boolean }) => Promise<Key[]>;

/** Google's public keys, cached. */
export function googleKeys(url: string, fetchImpl: typeof fetch = fetch): KeySource {
  let cached: { keys: Key[]; at: number } | undefined;
  return async ({ refresh = false } = {}) => {
    const age = cached ? Date.now() - cached.at : Number.POSITIVE_INFINITY;
    if (cached && age < (refresh ? REFRESH_MS : CACHE_MS)) return cached.keys;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`google keys: HTTP ${res.status}`);
    const { keys } = (await res.json()) as { keys: Key[] };
    cached = { keys, at: Date.now() };
    return keys;
  };
}

const decode = (part: string): Claims =>
  JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

/** Whether the token is meant for us and still valid. The signature is checked apart. */
function acceptable(header: Claims, claims: Claims, audience: string, issuers: string[]): boolean {
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') return false;
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now()) return false;
  if (typeof claims.iat === 'number' && claims.iat * 1000 > Date.now() + SKEW_MS) return false;
  return claims.aud === audience && issuers.includes(String(claims.iss));
}

async function signedBy(jwk: Key, content: string, signature: string): Promise<boolean> {
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e },
    algorithm,
    false,
    ['verify'],
  );
  return crypto.subtle.verify(
    algorithm.name,
    key,
    Buffer.from(signature, 'base64url'),
    new TextEncoder().encode(content),
  );
}

/** The claims of a valid, unexpired token for this audience, or null. */
export async function verifyGoogleJwt(
  token: string,
  audience: string,
  issuers: string[],
  keys: KeySource,
): Promise<Claims | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || !audience) return null;
    const [rawHeader, rawPayload, rawSignature] = parts as [string, string, string];
    const header = decode(rawHeader);
    const claims = decode(rawPayload);
    if (!acceptable(header, claims, audience, issuers)) return null;
    const byKid = (list: Key[]) => list.find((k) => k.kid === header.kid);
    const jwk = byKid(await keys()) ?? byKid(await keys({ refresh: true }));
    if (jwk?.kty !== 'RSA') return null;
    return (await signedBy(jwk, `${rawHeader}.${rawPayload}`, rawSignature)) ? claims : null;
  } catch (error) {
    console.error('google token not verified:', (error as Error).message);
    return null;
  }
}
