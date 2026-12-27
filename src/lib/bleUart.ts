import { useSyncExternalStore } from 'react';
import { BleClient } from '@capacitor-community/bluetooth-le';
import type { FlightTelemetry } from '../types';
import { parseTelemetryLine } from './bridgeProtocol';
import { isNativeAndroid } from './platform';
import { friendlyError } from './utils';

export type BleStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface UartLine {
  dir: 'tx' | 'rx' | 'sys';
  text: string;
  ts: number;
}

export interface BleSnapshot {
  status: BleStatus;
  deviceName: string;
  serviceUuid: string;
  txUuid: string;
  rxUuid: string;
  lines: UartLine[];
  error: string | null;
}

export interface BleConnectOptions {
  serviceUuid: string;
  txUuid: string;
  rxUuid: string;
}

interface BluetoothLike {
  requestDevice(options: {
    acceptAllDevices?: boolean;
    optionalServices?: string[];
    filters?: { services?: string[] }[];
  }): Promise<BluetoothDeviceLike>;
}

interface BluetoothDeviceLike {
  name?: string;
  gatt?: {
    connected: boolean;
    connect(): Promise<BluetoothServerLike>;
    disconnect(): void;
  };
  addEventListener(type: string, listener: () => void): void;
}

interface BluetoothServerLike {
  getPrimaryService(uuid: string): Promise<BluetoothServiceLike>;
}

interface BluetoothServiceLike {
  getCharacteristic(uuid: string): Promise<BluetoothCharacteristicLike>;
}

interface BluetoothCharacteristicLike {
  value?: DataView;
  writeValue(value: Uint8Array): Promise<void>;
  writeValueWithoutResponse?(value: Uint8Array): Promise<void>;
  startNotifications?(): Promise<BluetoothCharacteristicLike>;
  addEventListener(type: string, listener: (event: Event) => void): void;
}

function getBluetoothApi(): BluetoothLike | undefined {
  return (navigator as Navigator & { bluetooth?: BluetoothLike }).bluetooth;
}

export function isBluetoothSupported(): boolean {
  if (isNativeAndroid()) return true;
  return typeof navigator !== 'undefined' && Boolean(getBluetoothApi());
}

class BleUart {
  private snapshot: BleSnapshot = {
    status: 'disconnected',
    deviceName: '',
    serviceUuid: '',
    txUuid: '',
    rxUuid: '',
    lines: [],
    error: null,
  };
  private listeners = new Set<() => void>();
  private telemetryListeners = new Set<(telemetry: FlightTelemetry) => void>();
  private device: BluetoothDeviceLike | null = null;
  private txChar: BluetoothCharacteristicLike | null = null;
  private rxChar: BluetoothCharacteristicLike | null = null;
  private nativeDeviceId: string | null = null;
  private rxBuffer = '';

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): BleSnapshot => this.snapshot;

  onTelemetry(listener: (telemetry: FlightTelemetry) => void): () => void {
    this.telemetryListeners.add(listener);
    return () => this.telemetryListeners.delete(listener);
  }

  private set(patch: Partial<BleSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((l) => l());
  }

  addLine(dir: UartLine['dir'], text: string): void {
    const line: UartLine = { dir, text, ts: Date.now() };
    this.set({ lines: [...this.snapshot.lines.slice(-79), line] });
  }

  private processLine(line: string): void {
    this.addLine('rx', line);
    const telemetry = parseTelemetryLine(line);
    if (telemetry) this.telemetryListeners.forEach((l) => l(telemetry));
  }

  private handleRxText(text: string): void {
    this.rxBuffer += text;
    // NDJSON from a bridge can arrive in small BLE notifications (e.g. 20 bytes).
    // Buffer JSON until a newline is complete before parsing or showing it.
    const looksLikeJson = this.rxBuffer.trimStart().startsWith('{');
    if (this.rxBuffer.includes('\n')) {
      let idx = this.rxBuffer.indexOf('\n');
      while (idx >= 0) {
        const line = this.rxBuffer.slice(0, idx).replace(/\r$/, '').trim();
        this.rxBuffer = this.rxBuffer.slice(idx + 1);
        if (line) this.processLine(line);
        idx = this.rxBuffer.indexOf('\n');
      }
      return;
    }
    if (looksLikeJson) {
      if (this.rxBuffer.length > 8192) this.rxBuffer = '';
      return;
    }
    // Plain terminal text without newline is shown immediately (old behaviour).
    const chunk = this.rxBuffer;
    this.rxBuffer = '';
    for (const raw of chunk.split(/\r/)) {
      const line = raw.trim();
      if (line) this.processLine(line);
    }
  }

  private handleRxBytes(value: DataView): void {
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    this.handleRxText(new TextDecoder().decode(bytes));
  }

  private async connectNative(opts: BleConnectOptions): Promise<void> {
    this.rxBuffer = '';
    this.set({
      status: 'connecting',
      error: null,
      serviceUuid: opts.serviceUuid,
      txUuid: opts.txUuid,
      rxUuid: opts.rxUuid,
      deviceName: '',
      lines: [],
    });
    let deviceId: string | null = null;
    try {
      await BleClient.initialize();
      if (!(await BleClient.isEnabled())) {
        await BleClient.requestEnable();
      }
      const device = await BleClient.requestDevice({ services: [opts.serviceUuid] });
      deviceId = device.deviceId;
      this.nativeDeviceId = deviceId;
      await BleClient.connect(deviceId, (lostId) => {
        if (this.nativeDeviceId !== lostId || this.snapshot.status !== 'connected') return;
        this.nativeDeviceId = null;
        this.addLine('sys', 'Bluetooth-Verbindung getrennt.');
        this.set({ status: 'disconnected' });
      });
      try {
        await BleClient.startNotifications(deviceId, opts.serviceUuid, opts.rxUuid, (value) => this.handleRxBytes(value));
      } catch {
        this.addLine('sys', 'Benachrichtigungen (RX) nicht verfügbar – Senden ist möglich.');
      }
      const name = device.name || 'BLE-UART-Gerät';
      this.set({ status: 'connected', deviceName: name, error: null });
      this.addLine('sys', `Verbunden mit ${name}`);
    } catch (error) {
      if (deviceId) {
        try {
          await BleClient.disconnect(deviceId);
        } catch {
          // ignore cleanup errors
        }
      }
      this.nativeDeviceId = null;
      const msg = friendlyError(error, 'Bluetooth-Verbindung fehlgeschlagen.');
      this.set({ status: 'error', error: msg, deviceName: '' });
      throw new Error(msg);
    }
  }

  async connect(opts: BleConnectOptions): Promise<void> {
    if (this.snapshot.status === 'connected' || this.snapshot.status === 'connecting') return;
    if (isNativeAndroid()) {
      await this.connectNative(opts);
      return;
    }
    const api = getBluetoothApi();
    if (!api) {
      const msg = 'Web Bluetooth wird von diesem Browser nicht unterstützt. Bitte Chrome oder Edge auf localhost bzw. HTTPS verwenden.';
      this.set({ status: 'error', error: msg });
      throw new Error(msg);
    }
    this.rxBuffer = '';
    this.set({
      status: 'connecting',
      error: null,
      serviceUuid: opts.serviceUuid,
      txUuid: opts.txUuid,
      rxUuid: opts.rxUuid,
      deviceName: '',
      lines: [],
    });
    let device: BluetoothDeviceLike | null = null;
    try {
      const optionalServices = Array.from(
        new Set([opts.serviceUuid, opts.rxUuid, 'battery_service', 'generic_access'].filter(Boolean)),
      );
      device = await api.requestDevice({ acceptAllDevices: true, optionalServices });
      if (!device.gatt) throw new Error('Das Gerät bietet keinen GATT-Dienst an.');
      const server = await device.gatt.connect();
      this.device = device;
      const service = await server.getPrimaryService(opts.serviceUuid);
      const tx = await service.getCharacteristic(opts.txUuid);
      this.txChar = tx;

      let rx: BluetoothCharacteristicLike | null = null;
      try {
        rx = await service.getCharacteristic(opts.rxUuid);
        await rx.startNotifications?.();
        rx.addEventListener('characteristicvaluechanged', (event: Event) => {
          const target = event.target as unknown as { value?: DataView };
          if (target?.value) {
            this.handleRxBytes(target.value);
          }
        });
        this.rxChar = rx;
      } catch {
        this.addLine('sys', 'Benachrichtigungen (RX) nicht verfügbar – Senden ist möglich.');
      }

      device.addEventListener('gattserverdisconnected', () => {
        if (this.snapshot.status === 'connected') {
          this.addLine('sys', 'Bluetooth-Verbindung getrennt.');
          this.set({ status: 'disconnected' });
        }
      });

      const name = device.name || 'BLE-UART-Gerät';
      this.set({ status: 'connected', deviceName: name, error: null });
      this.addLine('sys', `Verbunden mit ${name}`);
    } catch (error) {
      try {
        device?.gatt?.disconnect();
      } catch {
        // ignore cleanup errors
      }
      const msg = friendlyError(error, 'Bluetooth-Verbindung fehlgeschlagen.');
      this.txChar = null;
      this.rxChar = null;
      this.device = null;
      this.set({ status: 'error', error: msg, deviceName: '', lines: this.snapshot.lines });
      throw new Error(msg);
    }
  }

  async send(text: string, mode: 'text' | 'hex' = 'text', appendNewline = true): Promise<boolean> {
    if (this.snapshot.status !== 'connected' || (!this.txChar && !this.nativeDeviceId)) return false;
    let bytes: Uint8Array;
    if (mode === 'hex') {
      const clean = text.replace(/0x/gi, '').replace(/[\s,;:-]/g, '');
      if (!clean || clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
        this.addLine('sys', 'Ungültiger Hex-Wert. Beispiel: 01 A2 FF');
        return false;
      }
      bytes = new Uint8Array(clean.match(/.{2}/g)!.map((b) => parseInt(b, 16)));
    } else {
      bytes = new TextEncoder().encode(appendNewline ? `${text}\n` : text);
    }
    try {
      if (this.nativeDeviceId) {
        const copy = Uint8Array.from(bytes);
        await BleClient.write(this.nativeDeviceId, this.snapshot.serviceUuid, this.snapshot.txUuid, new DataView(copy.buffer));
      } else if (this.txChar) {
        const characteristic = this.txChar;
        try {
          await characteristic.writeValue(bytes);
        } catch (err) {
          if (characteristic.writeValueWithoutResponse) {
            await characteristic.writeValueWithoutResponse(bytes);
          } else {
            throw err;
          }
        }
      } else {
        return false;
      }
      this.addLine('tx', mode === 'hex' ? `HEX ${Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join(' ')}` : text);
      return true;
    } catch (error) {
      this.addLine('sys', friendlyError(error, 'Senden über Bluetooth fehlgeschlagen.'));
      return false;
    }
  }

  disconnect(): void {
    if (this.nativeDeviceId) {
      const id = this.nativeDeviceId;
      this.nativeDeviceId = null;
      void BleClient.disconnect(id).catch(() => undefined);
    }
    try {
      this.device?.gatt?.disconnect();
    } catch {
      // ignore
    }
    const wasConnected = this.snapshot.status === 'connected';
    this.rxBuffer = '';
    this.device = null;
    this.txChar = null;
    this.rxChar = null;
    this.set({ status: 'disconnected', error: null });
    if (wasConnected) this.addLine('sys', 'Verbindung getrennt.');
  }

  clearLines(): void {
    this.set({ lines: [] });
  }
}

export const bleUart = new BleUart();

export function useBleUart(): BleSnapshot {
  return useSyncExternalStore(bleUart.subscribe, bleUart.getSnapshot, bleUart.getSnapshot);
}
