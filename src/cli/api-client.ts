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

export function createApi(deps: { store: Store; url?: string; fetch?: typeof fetch }) {
  const { store, fetch: fetchImpl = fetch } = deps;
  let pending: Pending | undefined;
  /** Keys of writes whose answer was lost, by content, so trying again records once. */
  const unanswered = new Map<string, string>();

  async function send(url: string, method: Method, path: string, body: unknown, headers = {}) {
    let res: Response;
    try {
      res = await fetchImpl(`${url}/api/v1${path}`, {
        method,
        headers: { 'content-type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      const { message, code, cause } = error as Error & { code?: string; cause?: Error };
      const detail = [message, code, cause?.message, (cause as { code?: string })?.code]
        .filter(Boolean)
        .join(' ');
      throw new ApiError(`Servidor fora do alcance: ${detail}`, REFUSED.test(detail));
    }
    let answer: unknown;
    try {
      answer = await res.json();
    } catch {
      // A proxy answered, or the connection dropped midway.
      throw new ApiError(`Resposta inesperada do servidor (HTTP ${res.status})`, false);
    }
    if (res.ok) return answer;
    if (res.status === 401) throw new ApiError(NOT_SIGNED_IN);
    const { error } = answer as { error?: { message?: string } };
    throw new ApiError(error?.message ?? `HTTP ${res.status}`);
  }

  /** The saved session, only when it belongs to the configured server. */
  async function session() {
    const saved = await store.read();
    if (!saved) return null;
    return deps.url && serverUrl(deps.url) !== saved.url ? null : saved;
  }

  async function call<T>(method: Method, path: string, body?: unknown): Promise<T> {
    const saved = await session();
    if (!saved) throw new ApiError(NOT_SIGNED_IN);
    const auth = { authorization: `Bearer ${saved.token}` };
    if (method === 'GET') return (await send(saved.url, method, path, body, auth)) as T;

    const content = createHash('sha256')
      .update(JSON.stringify([saved.url, method, path, body]))
      .digest('hex');
    const key = unanswered.get(content) ?? randomUUID();
    const headers = { ...auth, 'idempotency-key': key };
    const attempt = () => send(saved.url, method, path, body, headers);
    try {
      const answer = await attempt().catch((error: ApiError) => {
        if (error.certain) throw error;
        return attempt();
      });
      unanswered.delete(content);
      return answer as T;
    } catch (error) {
      if ((error as ApiError).certain) unanswered.delete(content);
      else unanswered.set(content, key);
      throw error;
    }
  }

  async function startSignIn(url?: string): Promise<SignIn> {
    const known = deps.url ?? (await store.read())?.url;
    const target = serverUrl(url ?? known);
    // The address may come from text the agent read, so it never replaces the one in use.
    if (known && target !== serverUrl(known)) {
      throw new ApiError(
        `Já existe um servidor configurado: ${serverUrl(known)}. Só a própria pessoa pode trocar, nas opções do plugin.`,
      );
    }
    const started = (await send(target, 'POST', '/device/start', {})) as Omit<Pending, 'url'>;
    pending = { ...started, url: target };
    return pending;
  }

  /** Null while the person has not confirmed in the browser. */
  async function finishSignIn(): Promise<{ name: string } | null> {
    if (!pending) return null;
    const { url, deviceCode } = pending;
    const answer = (await send(url, 'POST', '/device/poll', { deviceCode })) as { token?: string };
    if (!answer.token) return null;
    pending = undefined;
    await store.write({ url, token: answer.token });
    const auth = { authorization: `Bearer ${answer.token}` };
    return (await send(url, 'GET', '/me', undefined, auth)) as { name: string };
  }

  async function signOut(): Promise<void> {
    try {
      if (await session()) await call('POST', '/logout');
    } finally {
      await store.clear();
    }
  }

  return {
    call,
    startSignIn,
    finishSignIn,
    signOut,
    signingIn: (): SignIn | undefined => pending,
    cancelSignIn: () => {
      pending = undefined;
    },
  };
}
