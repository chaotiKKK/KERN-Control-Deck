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

export interface BleCandidate {
  id: string;
  name: string;
  detail: string;
  rssi?: number;
}

interface BluetoothLike {
  requestDevice(options: {
    acceptAllDevices?: boolean;
    optionalServices?: string[];
    filters?: { services?: string[] }[];
  }): Promise<BluetoothDeviceLike>;
  getDevices?(): Promise<BluetoothDeviceLike[]>;
}

interface BluetoothDeviceLike {
  id?: string;
  name?: string;
  gatt?: {
    connected: boolean;
    connect(): Promise<BluetoothServerLike>;
    disconnect(): void;
  };
  addEventListener(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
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
  removeEventListener?(type: string, listener: (event: Event) => void): void;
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
  private lastNative: { deviceId: string; name: string; opts: BleConnectOptions } | null = null;
  private lastWeb: { device: BluetoothDeviceLike; opts: BleConnectOptions } | null = null;
  private connectToken: object | null = null;
  private webDisconnectDevice: BluetoothDeviceLike | null = null;
  private webDisconnectHandler: (() => void) | null = null;
  private rxEventChar: BluetoothCharacteristicLike | null = null;
  private rxValueHandler: ((event: Event) => void) | null = null;
  private rxBuffer = '';
  private scannedNative = new Map<string, { deviceId: string; name: string }>();
  private scannedWeb = new Map<string, BluetoothDeviceLike>();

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

  private prepareConnecting(opts: BleConnectOptions): object {
    const token = {};
    this.connectToken = token;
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
    return token;
  }

  private detachWebListeners(): void {
    if (this.webDisconnectDevice && this.webDisconnectHandler) {
      this.webDisconnectDevice.removeEventListener?.('gattserverdisconnected', this.webDisconnectHandler);
    }
    this.webDisconnectDevice = null;
    this.webDisconnectHandler = null;
    if (this.rxEventChar && this.rxValueHandler) {
      this.rxEventChar.removeEventListener?.('characteristicvaluechanged', this.rxValueHandler);
    }
    this.rxEventChar = null;
    this.rxValueHandler = null;
  }

  private async initNative(): Promise<void> {
    // The Android manifest declares BLUETOOTH_SCAN with neverForLocation, so do not ask for location.
    await BleClient.initialize({ androidNeverForLocation: true });
    if (!(await BleClient.isEnabled())) {
      await BleClient.requestEnable();
    }
  }

  private async openNative(
    deviceId: string,
    fallbackName: string,
    opts: BleConnectOptions,
    token: object,
  ): Promise<void> {
    const aborted = () => token !== this.connectToken;
    let attempted = false;
    let lostDuringSetup = false;
    try {
      if (aborted()) throw new Error('Bluetooth-Verbindung abgebrochen.');
      this.nativeDeviceId = deviceId;
      this.lastNative = { deviceId, name: fallbackName, opts };
      attempted = true;
      await BleClient.connect(deviceId, (lostId) => {
        // A late disconnect callback from an earlier connection must not drop a new one.
        if (token !== this.connectToken) return;
        if (this.nativeDeviceId !== lostId) return;
        if (this.snapshot.status === 'connected') {
          this.nativeDeviceId = null;
          this.addLine('sys', 'Bluetooth-Verbindung getrennt.');
          this.set({ status: 'disconnected' });
        } else if (this.snapshot.status === 'connecting') {
          // The link dropped while GATT setup was still running.
          lostDuringSetup = true;
        }
      });
      if (aborted()) throw new Error('Bluetooth-Verbindung abgebrochen.');
      if (lostDuringSetup) throw new Error('Bluetooth-Verbindung getrennt.');
      try {
        await BleClient.startNotifications(deviceId, opts.serviceUuid, opts.rxUuid, (value) => {
          if (token === this.connectToken) this.handleRxBytes(value);
        });
      } catch {
        this.addLine('sys', 'Benachrichtigungen (RX) nicht verfügbar – Senden ist möglich.');
      }
      if (aborted()) throw new Error('Bluetooth-Verbindung abgebrochen.');
      if (lostDuringSetup) throw new Error('Bluetooth-Verbindung getrennt.');
      const name = fallbackName || 'BLE-UART-Gerät';
      this.set({ status: 'connected', deviceName: name, error: null });
      this.addLine('sys', `Verbunden mit ${name}`);
    } catch (error) {
      // Only this attempt (or an explicit cancel without a newer attempt) may clean up.
      if (token === this.connectToken || this.connectToken === null) {
        if (attempted) {
          try {
            await BleClient.disconnect(deviceId);
          } catch {
            // ignore cleanup errors
          }
        }
        if (this.nativeDeviceId === deviceId) this.nativeDeviceId = null;
      }
      if (aborted()) throw new Error('Bluetooth-Verbindung abgebrochen.');
      const msg = friendlyError(error, 'Bluetooth-Verbindung fehlgeschlagen.');
      this.set({ status: 'error', error: msg, deviceName: '' });
      throw new Error(msg);
    }
  }

  private async connectNative(opts: BleConnectOptions): Promise<void> {
    const token = this.prepareConnecting(opts);
    try {
      await this.initNative();
      const device = await BleClient.requestDevice({ services: [opts.serviceUuid] });
      await this.openNative(device.deviceId, device.name || '', opts, token);
    } catch (error) {
      if (this.snapshot.status === 'error') {
        throw error instanceof Error ? error : new Error(friendlyError(error, 'Bluetooth-Verbindung fehlgeschlagen.'));
      }
      if (token !== this.connectToken) {
        throw error instanceof Error ? error : new Error('Bluetooth-Verbindung abgebrochen.');
      }
      this.nativeDeviceId = null;
      const msg = friendlyError(error, 'Bluetooth-Verbindung fehlgeschlagen.');
      this.set({ status: 'error', error: msg, deviceName: '' });
      throw new Error(msg);
    }
  }

  private async openWebDevice(device: BluetoothDeviceLike, opts: BleConnectOptions, token: object): Promise<void> {
    const aborted = () => token !== this.connectToken;
    let lostDuringSetup = false;
    try {
      if (aborted()) throw new Error('Bluetooth-Verbindung abgebrochen.');
      this.detachWebListeners();
      if (!device.gatt) throw new Error('Das Gerät bietet keinen GATT-Dienst an.');
      if (device.gatt.connected) device.gatt.disconnect();
      const server = await device.gatt.connect();
      const ensureUsable = () => {
        if (aborted()) throw new Error('Bluetooth-Verbindung abgebrochen.');
        if (lostDuringSetup) throw new Error('Bluetooth-Verbindung getrennt.');
      };
      ensureUsable();
      this.device = device;
      const current = device;
      const onGattDisconnected = () => {
        if (token !== this.connectToken || this.device !== current) return;
        if (this.snapshot.status === 'connected') {
          this.addLine('sys', 'Bluetooth-Verbindung getrennt.');
          this.detachWebListeners();
          this.device = null;
          this.txChar = null;
          this.rxChar = null;
          this.set({ status: 'disconnected' });
        } else if (this.snapshot.status === 'connecting') {
          // The link dropped while GATT setup was still running.
          lostDuringSetup = true;
        }
      };
      this.webDisconnectDevice = device;
      this.webDisconnectHandler = onGattDisconnected;
      device.addEventListener('gattserverdisconnected', onGattDisconnected);
      const service = await server.getPrimaryService(opts.serviceUuid);
      ensureUsable();
      const tx = await service.getCharacteristic(opts.txUuid);
      ensureUsable();
      this.txChar = tx;

      try {
        const rx = await service.getCharacteristic(opts.rxUuid);
        ensureUsable();
        await rx.startNotifications?.();
        ensureUsable();
        const rxHandler = (event: Event) => {
          if (token !== this.connectToken) return;
          const target = event.target as unknown as { value?: DataView };
          if (target?.value) {
            this.handleRxBytes(target.value);
          }
        };
        rx.addEventListener('characteristicvaluechanged', rxHandler);
        this.rxChar = rx;
        this.rxEventChar = rx;
        this.rxValueHandler = rxHandler;
      } catch (error) {
        if (aborted() || lostDuringSetup) throw error;
        this.addLine('sys', 'Benachrichtigungen (RX) nicht verfügbar – Senden ist möglich.');
      }

      ensureUsable();
      const name = device.name || 'BLE-UART-Gerät';
      this.lastWeb = { device, opts };
      this.set({ status: 'connected', deviceName: name, error: null });
      this.addLine('sys', `Verbunden mit ${name}`);
    } catch (error) {
      // Only this attempt (or an explicit cancel without a newer attempt) may clean up.
      if (token === this.connectToken || this.connectToken === null) {
        try {
          device.gatt?.disconnect();
        } catch {
          // ignore cleanup errors
        }
        this.detachWebListeners();
        this.txChar = null;
        this.rxChar = null;
        this.device = null;
      }
      if (aborted()) throw new Error('Bluetooth-Verbindung abgebrochen.');
      const msg = friendlyError(error, 'Bluetooth-Verbindung fehlgeschlagen.');
      this.set({ status: 'error', error: msg, deviceName: '', lines: this.snapshot.lines });
      throw new Error(msg);
    }
  }

  private async scanNative(opts: BleConnectOptions, durationMs: number): Promise<BleCandidate[]> {
    await this.initNative();
    const found = new Map<string, BleCandidate>();
    try {
      await BleClient.requestLEScan({ services: [opts.serviceUuid], allowDuplicates: false }, (result) => {
        const deviceId = result.device?.deviceId;
        if (!deviceId) return;
        const rssi = typeof result.rssi === 'number' ? result.rssi : undefined;
        const name = result.localName || result.device?.name || 'BLE-Gerät';
        const id = `ble:${deviceId}`;
        const previous = found.get(id);
        if (previous && (rssi === undefined || (previous.rssi !== undefined && rssi <= previous.rssi))) return;
        found.set(id, {
          id,
          name,
          detail: rssi !== undefined ? `Bluetooth LE · ${rssi} dBm` : 'Bluetooth LE',
          rssi,
        });
        this.scannedNative.set(id, { deviceId, name });
      });
      await new Promise<void>((resolve) => setTimeout(resolve, durationMs));
    } finally {
      try {
        await BleClient.stopLEScan();
      } catch {
        // ignore stop errors
      }
    }
    return Array.from(found.values()).sort((a, b) => (b.rssi ?? -999) - (a.rssi ?? -999));
  }

  private async scanWeb(opts: BleConnectOptions, probeTimeoutMs: number): Promise<BleCandidate[]> {
    const api = getBluetoothApi();
    if (!api) {
      throw new Error('Web Bluetooth wird von diesem Browser nicht unterstützt. Bitte Chrome oder Edge auf localhost bzw. HTTPS verwenden.');
    }
    const getDevices = api.getDevices;
    if (typeof getDevices !== 'function') {
      throw new Error('Dieser Browser listet Bluetooth-Geräte nicht automatisch auf. Nutze „Bluetooth-Bridge verbinden“ und wähle die Bridge im Dialog.');
    }
    let devices: BluetoothDeviceLike[];
    try {
      devices = await getDevices.call(api);
    } catch (error) {
      throw new Error(friendlyError(error, 'Bluetooth-Geräte konnten nicht gelesen werden.'));
    }
    const candidates: BleCandidate[] = [];
    await Promise.all(
      devices.map(async (device, index) => {
        if (!device.gatt) return;
        const key = `ble-web:${device.id || device.name || index}`;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const probe = (async () => {
          if (device.gatt?.connected) device.gatt.disconnect();
          const server = await device.gatt!.connect();
          await server.getPrimaryService(opts.serviceUuid);
        })();
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Zeitüberschreitung')), probeTimeoutMs);
        });
        try {
          await Promise.race([probe, timeout]);
          this.scannedWeb.set(key, device);
          candidates.push({
            id: key,
            name: device.name || 'BLE-Gerät',
            detail: 'Bluetooth LE · bereits freigegeben',
          });
        } catch {
          // Device is not reachable, does not offer the UART service, or is not our bridge.
          probe
            .then(() => {
              try {
                if (device.gatt?.connected) device.gatt.disconnect();
              } catch {
                // ignore late cleanup errors
              }
            })
            .catch(() => undefined);
        } finally {
          if (timer) clearTimeout(timer);
          try {
            if (device.gatt?.connected) device.gatt.disconnect();
          } catch {
            // ignore cleanup errors
          }
        }
      }),
    );
    return candidates;
  }

  /**
   * Automatic search: native Android uses a BLE scan for the UART service; browsers can
   * only inspect devices the user already permitted (Web Bluetooth privacy rule).
   */
  async scanCandidates(opts: BleConnectOptions, durationMs = 2600, webProbeTimeoutMs = 1600): Promise<BleCandidate[]> {
    if (this.snapshot.status === 'connected' || this.snapshot.status === 'connecting') {
      throw new Error('Bluetooth ist bereits verbunden oder verbindet gerade.');
    }
    this.scannedNative.clear();
    this.scannedWeb.clear();
    if (isNativeAndroid()) return this.scanNative(opts, durationMs);
    return this.scanWeb(opts, webProbeTimeoutMs);
  }

  /** Connects to a device returned by scanCandidates without opening a picker. */
  async connectCandidate(id: string, opts: BleConnectOptions): Promise<void> {
    if (this.snapshot.status === 'connected' || this.snapshot.status === 'connecting') return;
    if (isNativeAndroid()) {
      const entry = this.scannedNative.get(id);
      if (!entry) {
        const msg = 'Das Bluetooth-Gerät ist nicht mehr in der Liste. Bitte erneut suchen.';
        this.set({ status: 'error', error: msg, deviceName: '' });
        throw new Error(msg);
      }
      const token = this.prepareConnecting(opts);
      try {
        await this.initNative();
      } catch (error) {
        if (token !== this.connectToken) throw new Error('Bluetooth-Verbindung abgebrochen.');
        const msg = friendlyError(error, 'Bluetooth konnte nicht aktiviert werden.');
        this.set({ status: 'error', error: msg, deviceName: '' });
        throw new Error(msg);
      }
      await this.openNative(entry.deviceId, entry.name, opts, token);
      return;
    }
    const device = this.scannedWeb.get(id);
    if (!device) {
      const msg = 'Das Bluetooth-Gerät ist nicht mehr freigegeben. Bitte erneut suchen oder manuell verbinden.';
      this.set({ status: 'error', error: msg, deviceName: '' });
      throw new Error(msg);
    }
    const token = this.prepareConnecting(opts);
    await this.openWebDevice(device, opts, token);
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
    const token = this.prepareConnecting(opts);
    let device: BluetoothDeviceLike;
    try {
      const optionalServices = Array.from(
        new Set([opts.serviceUuid, opts.rxUuid, 'battery_service', 'generic_access'].filter(Boolean)),
      );
      device = await api.requestDevice({ acceptAllDevices: true, optionalServices });
    } catch (error) {
      if (token !== this.connectToken) throw new Error('Bluetooth-Verbindung abgebrochen.');
      const msg = friendlyError(error, 'Bluetooth-Verbindung fehlgeschlagen.');
      this.set({ status: 'error', error: msg, deviceName: '', lines: this.snapshot.lines });
      throw new Error(msg);
    }
    await this.openWebDevice(device, opts, token);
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

  /** Reconnects to the last BLE bridge after an unexpected disconnect. */
  async reconnect(): Promise<void> {
    if (this.snapshot.status === 'connected' || this.snapshot.status === 'connecting') return;
    if (isNativeAndroid()) {
      const last = this.lastNative;
      if (!last) {
        const msg = 'Bluetooth-Bridge ist nicht mehr bekannt. Bitte erneut verbinden.';
        this.set({ status: 'error', error: msg, deviceName: '' });
        throw new Error(msg);
      }
      const token = this.prepareConnecting(last.opts);
      try {
        await this.initNative();
      } catch (error) {
        if (token !== this.connectToken) throw new Error('Bluetooth-Verbindung abgebrochen.');
        const msg = friendlyError(error, 'Bluetooth konnte nicht aktiviert werden.');
        this.set({ status: 'error', error: msg, deviceName: '' });
        throw new Error(msg);
      }
      await this.openNative(last.deviceId, last.name, last.opts, token);
      return;
    }
    const last = this.lastWeb;
    if (!last || !last.device.gatt) {
      const msg = 'Bluetooth-Bridge ist nicht mehr freigegeben. Bitte erneut verbinden.';
      this.set({ status: 'error', error: msg, deviceName: '' });
      throw new Error(msg);
    }
    const token = this.prepareConnecting(last.opts);
    await this.openWebDevice(last.device, last.opts, token);
  }

  disconnect(): void {
    this.connectToken = null;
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
    this.detachWebListeners();
    this.device = null;
    this.txChar = null;
    this.rxChar = null;
    this.lastNative = null;
    this.lastWeb = null;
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
