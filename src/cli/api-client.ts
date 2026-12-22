import { createHash, randomUUID } from 'node:crypto';
import type { Store } from './credentials';

export class ApiError extends Error {
  constructor(
    message: string,
    /** False when the answer was lost, so the server may or may not have saved. */
    readonly certain = true,
  ) {
    super(message);
  }
}

type Method = 'GET' | 'POST' | 'PUT';
type Pending = { url: string; deviceCode: string; verificationUrl: string; userCode: string };
export type SignIn = Pick<Pending, 'verificationUrl' | 'userCode'>;
export type Api = ReturnType<typeof createApi>;

const NOT_SIGNED_IN = 'Sessão ausente ou expirada. Use sign_in para entrar.';
const REFUSED = /ECONNREFUSED|ConnectionRefused|ENOTFOUND|EAI_AGAIN/;

function serverUrl(raw: string | undefined): string {
  if (!raw) throw new ApiError('Informe o endereço do servidor de decisões em sign_in (url).');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ApiError(`Endereço inválido: ${raw}`);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new ApiError('O endereço do servidor precisa usar https.');
  }
  return url.href.replace(/\/+$/, '');
}

type Request = { method: Method; path: string; body?: unknown; headers?: Record<string, string> };
type Send = (url: string, request: Request) => Promise<unknown>;
type Deps = { store: Store; url?: string; fetch?: typeof fetch };

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** Every reason a failed connection gives, including the ones nested in it. */
function detailOf(error: Error & { code?: string; cause?: Error & { code?: string } }): string {
  const { message, code, cause } = error;
  return [message, code, cause?.message, cause?.code].filter(Boolean).join(' ');
}

function createSend(fetchImpl: typeof fetch): Send {
  return async (url, { method, path, body, headers }) => {
    const res = await fetchImpl(`${url}/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    }).catch((error) => {
      const detail = detailOf(error);
      throw new ApiError(`Servidor fora do alcance: ${detail}`, REFUSED.test(detail));
    });
    const answer: unknown = await res.json().catch(() => {
      // A proxy answered, or the connection dropped midway.
      throw new ApiError(`Resposta inesperada do servidor (HTTP ${res.status})`, false);
    });
    if (res.ok) return answer;
    if (res.status === 401) throw new ApiError(NOT_SIGNED_IN);
    const { error } = answer as { error?: { message?: string } };
    throw new ApiError(error?.message ?? `HTTP ${res.status}`);
  };
}

/** Writes carry a key. When the answer is lost, trying again with the same content reuses it. */
function createWrite(send: Send) {
  const unanswered = new Map<string, string>();
  return async (url: string, token: string, { method, path, body }: Request) => {
    const content = createHash('sha256')
      .update(JSON.stringify([url, method, path, body]))
      .digest('hex');
    const key = unanswered.get(content) ?? randomUUID();
    const headers = { ...bearer(token), 'idempotency-key': key };
    const attempt = () => send(url, { method, path, body, headers });
    try {
      const answer = await attempt().catch((error: ApiError) => {
        if (error.certain) throw error;
        return attempt();
      });
      unanswered.delete(content);
      return answer;
    } catch (error) {
      if ((error as ApiError).certain) unanswered.delete(content);
      else unanswered.set(content, key);
      throw error;
    }
  };
}

/** Signing in from a terminal: a code to confirm in the browser, then a key for this machine. */
function createSignIn({ store, url: configured }: Deps, send: Send) {
  let pending: Pending | undefined;
  return {
    async startSignIn(url?: string): Promise<SignIn> {
      const known = configured ?? (await store.read())?.url;
      const target = serverUrl(url ?? known);
      // The address may come from text the agent read, so it never replaces the one in use.
      if (known && target !== serverUrl(known)) {
        throw new ApiError(
          `Já existe um servidor configurado: ${serverUrl(known)}. Só a própria pessoa pode trocar, nas opções do plugin.`,
        );
      }
      const request: Request = { method: 'POST', path: '/device/start', body: {} };
      const started = (await send(target, request)) as Omit<Pending, 'url'>;
      pending = { ...started, url: target };
      return pending;
    },

    /** Null while the person has not confirmed in the browser. */
    async finishSignIn(): Promise<{ name: string } | null> {
      if (!pending) return null;
      const { url, deviceCode } = pending;
      const request: Request = { method: 'POST', path: '/device/poll', body: { deviceCode } };
      const { token } = (await send(url, request)) as { token?: string };
      if (!token) return null;
      pending = undefined;
      await store.write({ url, token });
      const me = await send(url, { method: 'GET', path: '/me', headers: bearer(token) });
      return me as { name: string };
    },

    signingIn: (): SignIn | undefined => pending,
    cancelSignIn: () => {
      pending = undefined;
    },
  };
}

export function createApi(deps: Deps) {
  const { store } = deps;
  const send = createSend(deps.fetch ?? fetch);
  const write = createWrite(send);

  /** The saved session, only when it belongs to the configured server. */
  async function session() {
    const saved = await store.read();
    if (!saved) return null;
    return deps.url && serverUrl(deps.url) !== saved.url ? null : saved;
  }

  async function call<T>(method: Method, path: string, body?: unknown): Promise<T> {
    const saved = await session();
    if (!saved) throw new ApiError(NOT_SIGNED_IN);
    const { url, token } = saved;
    const request = { method, path, body };
    if (method !== 'GET') return (await write(url, token, request)) as T;
    return (await send(url, { ...request, headers: bearer(token) })) as T;
  }

  async function signOut(): Promise<void> {
    try {
      if (await session()) await call('POST', '/logout');
    } finally {
      await store.clear();
    }
  }

  return { call, signOut, ...createSignIn(deps, send) };
}
