import { tokenSource } from './token';

export type ChatClient = {
  /** The same requestId never posts twice. */
  send(space: string, message: object, requestId: string): Promise<void>;
};

export function chatClient(serviceAccount: string, fetchImpl: typeof fetch = fetch): ChatClient {
  const token = tokenSource(serviceAccount, fetchImpl);
  return {
    async send(space, message, requestId) {
      const query = new URLSearchParams({ requestId });
      const res = await fetchImpl(`https://chat.googleapis.com/v1/${space}/messages?${query}`, {
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
        headers: { authorization: `Bearer ${await token()}`, 'content-type': 'application/json' },
        body: JSON.stringify(message),
      });
      if (!res.ok) throw new Error(`google chat: HTTP ${res.status}`);
    },
  };
}
