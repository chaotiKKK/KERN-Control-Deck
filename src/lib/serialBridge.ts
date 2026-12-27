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

export interface SerialScanResult {
  id: string;
  label: string;
  found: boolean;
  detail: string;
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
  removeEventListener?(type: string, listener: () => void): void;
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
  private lastPort: SerialPortLike | null = null;
  private lastBaud = 115200;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private closing = false;
  private attempt = 0;
  private disconnectHandler: (() => void) | null = null;
  private scannedPorts = new Map<string, { port: SerialPortLike; baud: number }>();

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
    let port: SerialPortLike;
    try {
      port = await api.requestPort();
    } catch (error) {
      if (attempt !== this.attempt) return;
      const msg = friendlyError(error, 'Bridge konnte nicht verbunden werden.');
      this.set({ status: 'error', error: msg, portLabel: '', lines: this.snapshot.lines });
      throw new Error(msg);
    }
    if (attempt !== this.attempt) return;
    await this.openPort(port, baud, attempt);
  }

  /** Connects to a previously found authorized port without a new browser picker. */
  async connectScanned(id: string, baud = 115200): Promise<void> {
    if (this.snapshot.status === 'connected' || this.snapshot.status === 'connecting') return;
    const api = getSerialApi();
    if (!api) {
      const msg = 'Web Serial wird von diesem Browser nicht unterstützt. Bitte Chrome oder Edge auf localhost bzw. HTTPS verwenden.';
      this.set({ status: 'error', error: msg, baud });
      throw new Error(msg);
    }
    const scanned = this.scannedPorts.get(id);
    if (!scanned) {
      const msg = 'Der gefundene USB-Port ist nicht mehr verfügbar. Bitte erneut suchen.';
      this.set({ status: 'error', error: msg, baud, portLabel: '' });
      throw new Error(msg);
    }
    this.set({ status: 'connecting', error: null, baud, lines: [] });
    const attempt = ++this.attempt;
    await this.openPort(scanned.port, baud, attempt);
  }

  private async openPort(port: SerialPortLike, baud: number, attempt: number): Promise<void> {
    try {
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
      this.lastPort = port;
      this.lastBaud = baud;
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

  /**
   * Probes all ports the user already authorized. Ports are opened one probe at a time,
   * pinged and closed again. Only a JSON bridge answer counts as a hit.
   */
  async scanAuthorized(baud = 115200, timeoutMs = 900): Promise<SerialScanResult[]> {
    const api = getSerialApi();
    if (!api) return [];
    this.scannedPorts.clear();
    let ports: SerialPortLike[];
    try {
      ports = await api.getPorts();
    } catch (error) {
      throw new Error(friendlyError(error, 'USB-Ports konnten nicht gelesen werden.'));
    }
    return Promise.all(
      ports.map(async (port, index) => {
        const label = `${portLabel(port)}${ports.length > 1 ? ` #${index + 1}` : ''}`;
        const id = `serial-${index}`;
        const result = await this.probePort(port, baud, timeoutMs);
        if (result.found) this.scannedPorts.set(id, { port, baud });
        return { id, label, found: result.found, detail: result.detail };
      }),
    );
  }

  private async probePort(
    port: SerialPortLike,
    baud: number,
    timeoutMs: number,
  ): Promise<{ found: boolean; detail: string }> {
    try {
      await port.open({ baudRate: baud });
    } catch (error) {
      return { found: false, detail: friendlyError(error, 'Port konnte nicht geöffnet werden.') };
    }
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    let writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
    try {
      if (!port.readable || !port.writable) {
        return { found: false, detail: 'Port bietet keine Lese-/Schreibströme.' };
      }
      writer = port.writable.getWriter();
      await writer.write(new TextEncoder().encode(`${JSON.stringify({ t: 'ping', ts: Date.now() })}\n`));
      reader = port.readable.getReader();
      const answer = await this.readBridgeAnswer(reader, timeoutMs);
      return answer
        ? { found: true, detail: `Antwortet auf Ping: ${answer.slice(0, 120)}` }
        : { found: false, detail: 'Keine Bridge-Antwort auf Ping.' };
    } catch (error) {
      return { found: false, detail: friendlyError(error, 'Port konnte nicht geprüft werden.') };
    } finally {
      try {
        await reader?.cancel();
      } catch {
        // ignore
      }
      try {
        reader?.releaseLock();
      } catch {
        // ignore
      }
      try {
        writer?.releaseLock();
      } catch {
        // ignore
      }
      try {
        await port.close();
      } catch {
        // ignore
      }
    }
  }

  private readBridgeAnswer(reader: ReadableStreamDefaultReader<Uint8Array>, timeoutMs: number): Promise<string | null> {
    return new Promise((resolve) => {
      const decoder = new TextDecoder();
      let buffer = '';
      let done = false;
      const finish = (value: string | null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), timeoutMs);
      const pump = () => {
        reader
          .read()
          .then(({ value, done: streamDone }) => {
            if (done) return;
            if (value) {
              buffer += decoder.decode(value, { stream: true });
              let idx = buffer.indexOf('\n');
              while (idx >= 0) {
                const line = buffer.slice(0, idx).replace(/\r$/, '').trim();
                buffer = buffer.slice(idx + 1);
                if (line) {
                  try {
                    const message = JSON.parse(line) as { t?: unknown };
                    if (message && typeof message === 'object' && ['pong', 'hello', 'tel'].includes(String(message.t))) {
                      finish(line);
                      return;
                    }
                  } catch {
                    // Boot banners or plain text are not bridge answers.
                  }
                }
                idx = buffer.indexOf('\n');
              }
            }
            if (streamDone) {
              finish(null);
              return;
            }
            pump();
          })
          .catch(() => finish(null));
      };
      pump();
    });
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
    const handler = this.disconnectHandler;
    if (port && handler && port.removeEventListener) {
      try {
        port.removeEventListener('disconnect', handler);
      } catch {
        // ignore cleanup errors
      }
    }
    this.disconnectHandler = null;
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

  /** Reopens the last authorized USB port after an unexpected disconnect. */
  async reconnect(): Promise<void> {
    if (this.snapshot.status === 'connected' || this.snapshot.status === 'connecting') return;
    const port = this.lastPort;
    if (!port) {
      const msg = 'USB-Bridge ist nicht mehr freigegeben. Bitte erneut verbinden.';
      this.set({ status: 'error', error: msg, portLabel: '' });
      throw new Error(msg);
    }
    this.set({ status: 'connecting', error: null, baud: this.lastBaud, lines: [] });
    const attempt = ++this.attempt;
    await this.openPort(port, this.lastBaud, attempt);
  }

  async disconnect(): Promise<void> {
    this.lastPort = null;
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
