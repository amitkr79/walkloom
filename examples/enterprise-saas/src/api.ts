import type { User } from '../shared/model.ts';

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const api = {
  session: () => request<{ user: User | null; users: User[] }>('GET', '/api/session'),
  signIn: (userId: string) => request<{ user: User }>('POST', '/api/session', { userId }),
  signOut: () => request<void>('DELETE', '/api/session'),
  aiStatus: () => request<{ enabled: boolean }>('GET', '/api/ai/status'),
  forget: () => request<void>('DELETE', '/api/privacy'),
  log: (level: 'warn' | 'error', message: string, context?: Record<string, unknown>) =>
    request<void>('POST', '/api/logs', { level, message, context }),
};
