import { useSyncExternalStore } from 'react';
import type { FlightTelemetry } from '../types';
import type { BridgeLine, SerialStatus } from './serialBridge';
import { normalizeBridgeUrl, parseTelemetryLine } from './bridgeProtocol';
import { friendlyError } from './utils';

export interface WsSnapshot {
  status: SerialStatus;
  url: string;
  lines: BridgeLine[];
  error: string | null;
}

type TelemetryListener = (telemetry: FlightTelemetry) => void;

/**
 * WLAN bridge transport. The bridge (e.g. ESP32 in access-point or station mode) opens a
 * WebSocket on port 81 and exchanges the same JSON Lines protocol as the USB bridge.
 * Works in every browser, in the Android WebView and in the Windows desktop app.
 */
class WsBridge {
  private snapshot: WsSnapshot = { status: 'disconnected', url: '', lines: [], error: null };
  private listeners = new Set<() => void>();
  private telemetryListeners = new Set<TelemetryListener>();
  private ws: WebSocket | null = null;
  private attempt = 0;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): WsSnapshot => this.snapshot;

  onTelemetry(listener: TelemetryListener): () => void {
    this.telemetryListeners.add(listener);
    return () => this.telemetryListeners.delete(listener);
  }

  private set(patch: Partial<WsSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((l) => l());
  }

  private addLine(dir: BridgeLine['dir'], text: string): void {
    const line: BridgeLine = { dir, text, ts: Date.now() };
    this.set({ lines: [...this.snapshot.lines.slice(-79), line] });
  }

  private handleIncoming(text: string): void {
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      this.addLine('rx', line);
      const telemetry = parseTelemetryLine(line);
      if (telemetry) this.telemetryListeners.forEach((l) => l(telemetry));
    }
  }

  connect(rawUrl: string): Promise<void> {
    if (this.snapshot.status === 'connected' || this.snapshot.status === 'connecting') return Promise.resolve();
    if (typeof WebSocket === 'undefined') {
      const msg = 'WebSocket wird in dieser Umgebung nicht unterstützt.';
      this.set({ status: 'error', error: msg, url: rawUrl });
      return Promise.reject(new Error(msg));
    }
    let url: string;
    try {
      url = normalizeBridgeUrl(rawUrl);
    } catch (error) {
      const msg = friendlyError(error, 'Ungültige Bridge-Adresse.');
      this.set({ status: 'error', error: msg, url: rawUrl });
      return Promise.reject(new Error(msg));
    }

    const previous = this.ws;
    if (previous) {
      try {
        previous.close();
      } catch {
        // ignore
      }
    }
    this.ws = null;

    const attempt = ++this.attempt;
    this.set({ status: 'connecting', url, error: null, lines: [] });

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const port = new URL(url).port || '81';
      const failureMessage = `Verbindung zu ${url} fehlgeschlagen. Ist die Bridge im gleichen WLAN und läuft der WebSocket-Server auf Port ${port}?`;
      let socket: WebSocket;
      try {
        socket = new WebSocket(url);
      } catch (error) {
        const msg = friendlyError(error, failureMessage);
        this.set({ status: 'error', error: msg });
        reject(new Error(msg));
        return;
      }
      this.ws = socket;

      const timeout = window.setTimeout(() => {
        if (settled || attempt !== this.attempt) return;
        settled = true;
        try {
          socket.close();
        } catch {
          // ignore
        }
        if (this.ws === socket) this.ws = null;
        const msg = 'Zeitüberschreitung: Die WLAN-Bridge antwortet nicht.';
        this.set({ status: 'error', error: msg });
        reject(new Error(msg));
      }, 7000);

      socket.onopen = () => {
        if (attempt !== this.attempt) return;
        window.clearTimeout(timeout);
        settled = true;
        this.set({ status: 'connected', error: null });
        this.addLine('sys', `WLAN-Bridge verbunden · ${url}`);
        resolve();
      };

      socket.onmessage = (event) => {
        if (attempt !== this.attempt) return;
        if (typeof event.data === 'string') this.handleIncoming(event.data);
      };

      socket.onerror = () => {
        if (attempt !== this.attempt || settled) return;
        window.clearTimeout(timeout);
        settled = true;
        this.set({ status: 'error', error: failureMessage });
        reject(new Error(failureMessage));
      };

      socket.onclose = () => {
        window.clearTimeout(timeout);
        if (attempt !== this.attempt) return;
        if (this.ws === socket) this.ws = null;
        if (!settled) {
          settled = true;
          this.set({ status: 'error', error: failureMessage });
          reject(new Error(failureMessage));
          return;
        }
        if (this.snapshot.status === 'connected') {
          this.addLine('sys', 'WLAN-Bridge getrennt.');
          this.set({ status: 'disconnected' });
        }
      };
    });
  }

  async send(payload: Record<string, unknown>): Promise<boolean> {
    if (this.snapshot.status !== 'connected' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    const text = JSON.stringify(payload);
    try {
      this.ws.send(`${text}\n`);
      if (payload.t !== 'ctl' && payload.t !== 'ping') this.addLine('tx', text);
      return true;
    } catch (error) {
      this.addLine('sys', friendlyError(error, 'Senden an die WLAN-Bridge fehlgeschlagen.'));
      return false;
    }
  }

  async ping(): Promise<boolean> {
    const ts = Date.now();
    const ok = await this.send({ t: 'ping', ts });
    if (ok) this.addLine('tx', JSON.stringify({ t: 'ping', ts }));
    return ok;
  }

  disconnect(): void {
    this.attempt += 1;
    const socket = this.ws;
    this.ws = null;
    if (socket) {
      try {
        socket.close();
      } catch {
        // ignore
      }
    }
    if (this.snapshot.status !== 'disconnected' || this.snapshot.error) {
      this.set({ status: 'disconnected', error: null });
    }
  }

  clearLines(): void {
    this.set({ lines: [] });
  }
}

export const wsBridge = new WsBridge();

export function useWsBridge(): WsSnapshot {
  return useSyncExternalStore(wsBridge.subscribe, wsBridge.getSnapshot, wsBridge.getSnapshot);
}

export interface WsProbeResult {
  ok: boolean;
  detail: string;
  hello?: string;
}

/**
 * Short, non-persistent WebSocket probe for automatic bridge discovery. Opens a socket,
 * waits briefly for the bridge hello/telemetry line and closes it again.
 */
export function probeWsBridge(rawUrl: string, timeoutMs = 1400): Promise<WsProbeResult> {
  let url: string;
  try {
    url = normalizeBridgeUrl(rawUrl);
  } catch (error) {
    return Promise.resolve({ ok: false, detail: friendlyError(error, 'Ungültige Bridge-Adresse.') });
  }
  if (typeof WebSocket === 'undefined') {
    return Promise.resolve({ ok: false, detail: 'WebSocket wird hier nicht unterstützt.' });
  }
  return new Promise<WsProbeResult>((resolve) => {
    let settled = false;
    let opened = false;
    let socket: WebSocket | null = null;
    const finish = (result: WsProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) socket.close();
      } catch {
        // ignore
      }
      resolve(result);
    };
    const timer = setTimeout(() => {
      finish({ ok: false, detail: opened ? 'Keine Bridge-Begrüßung erhalten.' : 'Zeitüberschreitung.' });
    }, timeoutMs);
    try {
      socket = new WebSocket(url);
    } catch (error) {
      finish({ ok: false, detail: friendlyError(error, 'Nicht erreichbar.') });
      return;
    }
    socket.onopen = () => {
      opened = true;
    };
    socket.onmessage = (event) => {
      if (typeof event.data !== 'string') return;
      for (const raw of event.data.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        try {
          const message = JSON.parse(line) as { t?: unknown; fw?: unknown };
          if (message && typeof message === 'object' && (message.t === 'hello' || message.t === 'tel' || message.t === 'pong')) {
            const firmware = typeof message.fw === 'string' && message.fw ? ` · ${message.fw}` : '';
            finish({ ok: true, detail: `Bridge antwortet${firmware}`, hello: line.slice(0, 160) });
            return;
          }
        } catch {
          // Ignore non-JSON banners; keep waiting for a bridge message.
        }
      }
    };
    socket.onerror = () => finish({ ok: false, detail: opened ? 'Keine Bridge-Begrüßung erhalten.' : 'Nicht erreichbar' });
    socket.onclose = () => finish({ ok: false, detail: opened ? 'Keine Bridge-Begrüßung erhalten.' : 'Nicht erreichbar' });
  });
}
