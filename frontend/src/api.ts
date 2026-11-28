import { idToken } from './auth';

/** Error returned by the FindMyDeal API: what went wrong and what to do next. */
export class ApiError extends Error {
  constructor(public readonly code: string, message: string, public readonly action: string, public readonly details: unknown, public readonly status: number) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (auth) headers.authorization = `Bearer ${await idToken()}`;
  let r: Response;
  try {
    r = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) {
    throw new ApiError('NETWORK', 'Could not reach FindMyDeal', 'Check your internet connection and try again', null, 0);
  }
  const text = await r.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error page handled below */ }
  if (!r.ok) {
    const e = (json as { error?: { code: string; message: string; action: string; details: unknown } } | null)?.error;
    if (e) throw new ApiError(e.code, e.message, e.action, e.details, r.status);
    throw new ApiError('HTTP', `Request failed (HTTP ${r.status})`, r.status === 401 || r.status === 403 ? 'Sign in again' : 'Try again', text.slice(0, 200), r.status);
  }
  return json as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),
  publicGet: <T>(path: string) => request<T>('GET', path, undefined, false),
  publicPost: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body, false),
};

export function toBase64(bytes: ArrayBuffer): string {
  let s = '';
  const b = new Uint8Array(bytes);
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
