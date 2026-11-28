import { z } from 'zod';
import { AppError } from '../errors';

export const HTTP_TIMEOUT_MS = 12_000;

/** JSON over HTTPS with a timeout and schema-validated response. Errors are explicit, never swallowed. */
export async function fetchJson<T>(service: string, url: string, init: RequestInit, schema: z.ZodType<T>, fetchImpl: typeof fetch = fetch): Promise<T> {
  let res: Response;
  try {
    res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
  } catch (e) {
    throw new AppError('EXTERNAL_API', `${service} could not be reached: ${(e as Error).message}`, 'Try again shortly', { service });
  }
  const text = await res.text();
  if (!res.ok) {
    throw new AppError('EXTERNAL_API', `${service} returned HTTP ${res.status}`, res.status === 401 || res.status === 403 ? `Check the ${service} API key` : 'Try again shortly', { service, status: res.status, body: text.slice(0, 500) });
  }
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new AppError('EXTERNAL_API', `${service} returned non-JSON`, 'Try again shortly', { service }); }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new AppError('EXTERNAL_API', `${service} response had an unexpected shape`, 'Report this; the API may have changed', { service, issues: parsed.error.issues.slice(0, 5) });
  return parsed.data;
}
