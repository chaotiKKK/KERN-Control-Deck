import { friendlyError } from './utils';

export interface HttpResult {
  ok: boolean;
  status: number | null;
  statusText: string;
  bodyText: string;
  json?: unknown;
  error?: string;
  durationMs: number;
  url: string;
  method: string;
}

export interface HttpRequestOptions {
  baseUrl: string;
  path: string;
  method: string;
  body?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export function buildUrl(baseUrl: string, path: string): string {
  const p = path.trim();
  if (/^https?:\/\//i.test(p)) return p;
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (!base) return p;
  if (!p) return base;
  return `${base}/${p.replace(/^\/+/, '')}`;
}

export function parseHeaders(input: string | undefined | Record<string, string>): Record<string, string> {
  if (!input) return {};
  if (typeof input === 'object') return input;
  const trimmed = input.trim();
  if (!trimmed) return {};
  const parsed = JSON.parse(trimmed);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Header müssen ein JSON-Objekt sein, z. B. {"X-Token": "abc"}.');
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (v !== undefined && v !== null) out[k] = String(v);
  }
  return out;
}

export async function httpRequest(opts: HttpRequestOptions): Promise<HttpResult> {
  const method = opts.method.toUpperCase();
  const url = buildUrl(opts.baseUrl, opts.path);
  const started = performance.now();
  const base: HttpResult = {
    ok: false,
    status: null,
    statusText: '',
    bodyText: '',
    durationMs: 0,
    url,
    method,
  };

  if (!/^https?:\/\//i.test(url)) {
    return {
      ...base,
      error: 'Ungültige URL. Bitte eine vollständige Adresse mit http:// oder https:// angeben.',
      durationMs: Math.round(performance.now() - started),
    };
  }

  let headers: Record<string, string>;
  try {
    headers = { ...(opts.headers ?? {}) };
  } catch {
    headers = {};
  }

  const hasBody = !['GET', 'HEAD'].includes(method) && opts.body !== undefined && opts.body.trim() !== '';
  if (hasBody && !Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) {
    const trimmed = opts.body!.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      headers['Content-Type'] = 'application/json';
    }
  }

  const controller = new AbortController();
  const timeoutMs = Math.max(500, opts.timeoutMs ?? 6000);
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method,
      headers,
      body: hasBody ? opts.body : undefined,
      signal: controller.signal,
      mode: 'cors',
      cache: 'no-store',
    });
    const text = await res.text();
    let json: unknown;
    const ct = res.headers.get('content-type') ?? '';
    if (ct.includes('json') || /^\s*[\[{]/.test(text)) {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }
    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      bodyText: text,
      json,
      durationMs: Math.round(performance.now() - started),
      url,
      method,
      error: res.ok ? undefined : `Server antwortete mit HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}.`,
    };
  } catch (error) {
    const aborted = (error as { name?: string })?.name === 'AbortError';
    return {
      ...base,
      error: aborted
        ? `Zeitlimit von ${timeoutMs} ms überschritten.`
        : friendlyError(error, 'Anfrage fehlgeschlagen.'),
      durationMs: Math.round(performance.now() - started),
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export function summarizeHttpResult(result: HttpResult): string {
  if (result.error && result.status === null) return result.error;
  const code = result.status ?? '–';
  const size = result.bodyText ? ` · ${new Blob([result.bodyText]).size} B` : '';
  return `HTTP ${code}${result.statusText ? ` ${result.statusText}` : ''} · ${result.durationMs} ms${size}`;
}
