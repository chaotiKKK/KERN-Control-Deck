import type { AppState, Device, HttpActionDef } from '../types';
import { findPlugin } from '../data/plugins';
import { httpRequest, parseHeaders, type HttpResult } from './http';

export interface HttpCallInput {
  method?: string;
  path?: string;
  body?: string;
  actionId?: string;
}

export async function callDeviceHttp(
  device: Device,
  input: HttpCallInput,
  state: AppState,
  presetAction?: HttpActionDef,
): Promise<HttpResult> {
  const plugin = findPlugin(state, 'http-webhook');
  const timeoutMs = Number(plugin?.values.timeoutMs) || 6000;
  let defaultHeaders: Record<string, string> = {};
  try {
    defaultHeaders = parseHeaders(String(plugin?.values.defaultHeaders ?? '{}'));
  } catch {
    defaultHeaders = {};
  }

  let deviceHeaders: Record<string, string> = {};
  try {
    deviceHeaders = parseHeaders(device.config.headers);
  } catch {
    deviceHeaders = {};
  }

  const actions: HttpActionDef[] = Array.isArray(device.config.actions) ? device.config.actions : [];
  const action = presetAction ?? (input.actionId ? actions.find((a) => a.id === input.actionId) : undefined);

  const method = action?.method ?? input.method ?? 'GET';
  const path = action?.path ?? input.path ?? '/';
  const body = action?.body !== undefined && action.body !== '' ? action.body : input.body;

  return httpRequest({
    baseUrl: String(device.config.baseUrl ?? ''),
    path,
    method,
    body,
    headers: { ...defaultHeaders, ...deviceHeaders },
    timeoutMs,
  });
}

export function httpStatePatch(result: HttpResult): Record<string, unknown> {
  return {
    lastStatus: result.status,
    lastOk: result.ok,
    lastError: result.error ?? null,
    lastBody: result.bodyText.slice(0, 4000),
    lastAt: Date.now(),
    lastDurationMs: result.durationMs,
    lastUrl: result.url,
    lastMethod: result.method,
  };
}
