// Adapted from Standcast (MIT). See THIRD_PARTY_NOTICES.md.
import { z } from 'zod';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/chat.bot';
const LIFETIME_S = 3600;
const MARGIN_MS = 60_000;

const accountSchema = z.object({
  client_email: z.string().min(1),
  private_key: z.string().min(1),
});

/** The JSON key as downloaded, or the same in base64. */
export function parseAccount(value: string) {
  try {
    const json = value.trim().startsWith('{')
      ? value
      : Buffer.from(value, 'base64').toString('utf8');
    return accountSchema.parse(JSON.parse(json));
  } catch {
    // The value is a secret: the error must not repeat any of it.
    throw new Error('GOOGLE_CHAT_SERVICE_ACCOUNT must be a service account JSON key');
  }
}

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Access tokens for the Chat API, renewed shortly before they expire. */
export function tokenSource(value: string, fetchImpl: typeof fetch): () => Promise<string> {
  const account = parseAccount(value);
  let cached: { token: string; until: number } | undefined;
  return async () => {
    if (cached && Date.now() < cached.until) return cached.token;
    const der = Buffer.from(account.private_key.replace(/-----[^-]+-----|\s/g, ''), 'base64');
    const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await crypto.subtle.importKey('pkcs8', der, algorithm, false, ['sign']);
    const iat = Math.floor(Date.now() / 1000);
    const claims = { iss: account.client_email, scope: SCOPE, aud: TOKEN_URL };
    const input = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ ...claims, iat, exp: iat + LIFETIME_S })}`;
    const signature = await crypto.subtle.sign(
      algorithm.name,
      key,
      new TextEncoder().encode(input),
    );
    const res = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${input}.${Buffer.from(signature).toString('base64url')}`,
      }),
    });
    if (!res.ok) throw new Error(`google token: HTTP ${res.status}`);
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new Error('google token: empty answer');
    const life = (body.expires_in ?? LIFETIME_S) * 1000 - MARGIN_MS;
    cached = { token: body.access_token, until: Date.now() + life };
    return cached.token;
  };
}
