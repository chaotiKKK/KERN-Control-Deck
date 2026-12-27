import { useSyncExternalStore } from 'react';
import type { FlightTelemetry } from '../types';
import { parseTelemetryLine } from './bridgeProtocol';
import { friendlyError } from './utils';

export type SerialStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface BridgeLine {
  dir: 'tx' | 'rx' | 'sys';
  text: string;
  ts: number;
}

export interface SerialSnapshot {
  status: SerialStatus;
  portLabel: string;
  baud: number;
  lines: BridgeLine[];
  error: string | null;
}

interface SerialPortInfo {
  usbVendorId?: number;
  usbProductId?: number;
}

interface SerialPortLike {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  getInfo(): SerialPortInfo;
  addEventListener?(type: string, listener: () => void): void;
}

interface SerialApi {
  requestPort(options?: { filters?: { usbVendorId?: number; usbProductId?: number }[] }): Promise<SerialPortLike>;
  getPorts(): Promise<SerialPortLike[]>;
  addEventListener?(type: string, listener: (event: { target?: unknown }) => void): void;
}

function getSerialApi(): SerialApi | undefined {
  return (navigator as Navigator & { serial?: SerialApi }).serial;
}

export function isSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean(getSerialApi());
}

function portLabel(port: SerialPortLike): string {
  try {
    const info = port.getInfo();
    if (info.usbVendorId !== undefined || info.usbProductId !== undefined) {
      const v = (info.usbVendorId ?? 0).toString(16).padStart(4, '0');
      const p = (info.usbProductId ?? 0).toString(16).padStart(4, '0');
      return `USB 0x${v}:0x${p}`;
    }
  } catch {
    // ignore
  }
  return 'Serielles Gerät';
}

type TelemetryListener = (telemetry: FlightTelemetry) => void;

class SerialBridge {
  private snapshot: SerialSnapshot = {
    status: 'disconnected',
    portLabel: '',
    baud: 115200,
    lines: [],
    error: null,
  };
  private listeners = new Set<() => void>();
  private telemetryListeners = new Set<TelemetryListener>();
  private port: SerialPortLike | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private closing = false;
  private attempt = 0;
  private disconnectHandler: (() => void) | null = null;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): SerialSnapshot => this.snapshot;

  onTelemetry(listener: TelemetryListener): () => void {
    this.telemetryListeners.add(listener);
    return () => this.telemetryListeners.delete(listener);
  }

  private set(patch: Partial<SerialSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((l) => l());
  }

  private addLine(dir: BridgeLine['dir'], text: string): void {
    const line: BridgeLine = { dir, text, ts: Date.now() };
    this.set({ lines: [...this.snapshot.lines.slice(-79), line] });
  }

  async connect(baud = 115200): Promise<void> {
    if (this.snapshot.status === 'connected' || this.snapshot.status === 'connecting') return;
    const api = getSerialApi();
    if (!api) {
      const msg = 'Web Serial wird von diesem Browser nicht unterstützt. Bitte Chrome oder Edge auf localhost bzw. HTTPS verwenden.';
      this.set({ status: 'error', error: msg, baud });
      throw new Error(msg);
    }
    this.set({ status: 'connecting', error: null, baud, lines: [] });
    const attempt = ++this.attempt;
    let port: SerialPortLike | null = null;
    try {
      port = await api.requestPort();
      if (attempt !== this.attempt) return;
      await port.open({ baudRate: baud });
      if (attempt !== this.attempt) {
        try {
          await port.close();
        } catch {
          // ignore
        }
        return;
      }
      this.port = port;
      this.closing = false;
      this.writer = port.writable?.getWriter() ?? null;
      this.set({ status: 'connected', portLabel: portLabel(port), baud, error: null });
      this.addLine('sys', `Bridge verbunden · ${baud} Baud · ${portLabel(port)}`);
      if (port.addEventListener) {
        this.disconnectHandler = () => {
          if (!this.closing && this.snapshot.status === 'connected') {
            this.addLine('sys', 'USB-Gerät wurde getrennt.');
            void this.cleanup('disconnected', null);
          }
        };
        port.addEventListener('disconnect', this.disconnectHandler);
      }
      void this.readLoop(port);
    } catch (error) {
      if (attempt !== this.attempt) return;
      const msg = friendlyError(error, 'Bridge konnte nicht verbunden werden.');
      this.set({ status: 'error', error: msg, lines: this.snapshot.lines });
      this.port = null;
      this.writer = null;
      throw new Error(msg);
    }
  }

  private async readLoop(port: SerialPortLike): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (!this.closing && port.readable) {
        const reader = port.readable.getReader();
        this.reader = reader;
        try {
          while (!this.closing) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) {
              buffer += decoder.decode(value, { stream: true });
              let idx = buffer.indexOf('\n');
              while (idx >= 0) {
                const line = buffer.slice(0, idx).replace(/\r$/, '').trim();
                buffer = buffer.slice(idx + 1);
                if (line) this.handleIncoming(line);
                idx = buffer.indexOf('\n');
              }
            }
          }
        } finally {
          reader.releaseLock();
          this.reader = null;
        }
        if (this.closing) break;
        // Stream ended unexpectedly
        if (this.snapshot.status === 'connected') {
          this.addLine('sys', 'Datenstrom beendet – Bridge getrennt.');
          await this.cleanup('disconnected', null);
        }
        break;
      }
    } catch (error) {
      if (!this.closing) {
        const msg = friendlyError(error, 'Lesen von der Bridge fehlgeschlagen.');
        this.addLine('sys', msg);
        await this.cleanup('error', msg);
      }
    }
  }

  private handleIncoming(line: string): void {
    this.addLine('rx', line);
    const telemetry = parseTelemetryLine(line);
    if (telemetry) this.telemetryListeners.forEach((l) => l(telemetry));
  }

  async send(payload: Record<string, unknown>): Promise<boolean> {
    if (this.snapshot.status !== 'connected' || !this.writer) return false;
    const text = JSON.stringify(payload);
    try {
      await this.writer.write(new TextEncoder().encode(`${text}\n`));
      if (payload.t !== 'ctl' && payload.t !== 'ping') this.addLine('tx', text);
      return true;
    } catch (error) {
      const msg = friendlyError(error, 'Senden fehlgeschlagen.');
      this.addLine('sys', msg);
      return false;
    }
  }

  async ping(): Promise<boolean> {
    const ok = await this.send({ t: 'ping', ts: Date.now() });
    if (ok) this.addLine('tx', `{"t":"ping","ts":${Date.now()}}`);
    return ok;
  }

  private async cleanup(status: SerialStatus, error: string | null): Promise<void> {
    const port = this.port;
    const writer = this.writer;
    const reader = this.reader;
    this.port = null;
    this.writer = null;
    this.reader = null;
    this.closing = true;
    try {
      if (reader) await reader.cancel().catch(() => undefined);
    } catch {
      // ignore
    }
    try {
      writer?.releaseLock();
    } catch {
      // ignore
    }
    try {
      await port?.close();
    } catch {
      // ignore
    }
    this.set({ status, error, portLabel: status === 'connected' ? this.snapshot.portLabel : '' });
  }

  async disconnect(): Promise<void> {
    if (this.snapshot.status === 'disconnected') return;
    this.attempt += 1;
    this.closing = true;
    const wasConnected = this.snapshot.status === 'connected';
    await this.cleanup('disconnected', null);
    if (wasConnected) this.addLine('sys', 'Bridge getrennt.');
  }

  clearLines(): void {
    this.set({ lines: [] });
  }

  async listPorts(): Promise<number> {
    const api = getSerialApi();
    if (!api) return 0;
    try {
      return (await api.getPorts()).length;
    } catch {
      return 0;
    }
  }
}

export const serialBridge = new SerialBridge();

export function useSerialBridge(): SerialSnapshot {
  return useSyncExternalStore(serialBridge.subscribe, serialBridge.getSnapshot, serialBridge.getSnapshot);
}
