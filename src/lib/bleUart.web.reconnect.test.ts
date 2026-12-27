import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor-community/bluetooth-le', () => ({ BleClient: {} }));
vi.mock('./platform', () => ({ isNativeAndroid: () => false }));

type Listener = (event?: Event) => void;

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class FakeCharacteristic {
  writes: Uint8Array[] = [];
  notificationStarts = 0;
  listeners = new Map<string, Set<Listener>>();

  async writeValue(value: Uint8Array): Promise<void> {
    this.writes.push(Uint8Array.from(value));
  }

  async writeValueWithoutResponse(value: Uint8Array): Promise<void> {
    this.writes.push(Uint8Array.from(value));
  }

  async startNotifications(): Promise<FakeCharacteristic> {
    this.notificationStarts += 1;
    return this;
  }

  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  count(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  emitValue(text: string): void {
    const bytes = new TextEncoder().encode(text);
    const value = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const event = { target: { value } } as unknown as Event;
    for (const listener of [...(this.listeners.get('characteristicvaluechanged') ?? [])]) {
      listener(event);
    }
  }
}

class FakeDevice {
  readonly id: string;
  readonly name: string;
  connected = false;
  connectCalls = 0;
  disconnectCalls = 0;
  connectGate: Promise<void> | null = null;
  connectError: Error | null = null;
  serviceGate: Promise<void> | null = null;
  serviceCalls: string[] = [];
  characteristicCalls: string[] = [];
  readonly tx = new FakeCharacteristic();
  readonly rx = new FakeCharacteristic();
  listeners = new Map<string, Set<() => void>>();
  readonly gatt: {
    connected: boolean;
    connect(): Promise<{
      getPrimaryService(uuid: string): Promise<{
        getCharacteristic(uuid: string): Promise<FakeCharacteristic>;
      }>;
    }>;
    disconnect(): void;
  };

  constructor(id: string, name: string, private readonly rxUuid: string) {
    this.id = id;
    this.name = name;
    this.gatt = {
      connected: false,
      connect: async () => {
        this.connectCalls += 1;
        if (this.connectGate) await this.connectGate;
        if (this.connectError) throw this.connectError;
        this.connected = true;
        this.gatt.connected = true;
        return {
          getPrimaryService: async (uuid: string) => {
            this.serviceCalls.push(uuid);
            if (this.serviceGate) await this.serviceGate;
            return {
              getCharacteristic: async (charUuid: string) => {
                this.characteristicCalls.push(charUuid);
                return charUuid === this.rxUuid ? this.rx : this.tx;
              },
            };
          },
        };
      },
      disconnect: () => {
        this.disconnectCalls += 1;
        this.connected = false;
        this.gatt.connected = false;
      },
    };
  }

  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set<() => void>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  count(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }
}

const OPTS = {
  serviceUuid: 'svc',
  txUuid: 'tx',
  rxUuid: 'rx',
};

let bleUart: (typeof import('./bleUart'))['bleUart'];
let device: FakeDevice;
let requestDevice: ReturnType<typeof vi.fn>;

function installBluetooth(request: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('navigator', { bluetooth: { requestDevice: request } });
}

beforeEach(async () => {
  vi.resetModules();
  vi.unstubAllGlobals();
  device = new FakeDevice('web-1', 'KERN-Bridge Web', OPTS.rxUuid);
  requestDevice = vi.fn(async () => device);
  installBluetooth(requestDevice);
  const mod = await import('./bleUart');
  bleUart = mod.bleUart;
});

afterEach(() => {
  bleUart?.disconnect();
  vi.unstubAllGlobals();
});

describe('bleUart Web Bluetooth reconnect', () => {
  it('reconnects to the same device without picker and without stacked listeners', async () => {
    const telemetry: unknown[] = [];
    bleUart.onTelemetry((value) => telemetry.push(value));

    await bleUart.connect(OPTS);
    expect(bleUart.getSnapshot().status).toBe('connected');
    expect(bleUart.getSnapshot().deviceName).toBe('KERN-Bridge Web');
    expect(requestDevice).toHaveBeenCalledTimes(1);
    expect(device.connectCalls).toBe(1);
    expect(device.count('gattserverdisconnected')).toBe(1);
    expect(device.rx.count('characteristicvaluechanged')).toBe(1);
    expect(await bleUart.send('ping')).toBe(true);
    expect(new TextDecoder().decode(device.tx.writes[0])).toBe('ping\n');

    // Reconnect while connected must not reconnect.
    await bleUart.reconnect();
    expect(device.connectCalls).toBe(1);

    device.rx.emitValue('{"t":"tel","battery":64}\n');
    await vi.waitFor(() => expect(telemetry).toEqual([{ battery: 64 }]));

    device.emit('gattserverdisconnected');
    expect(bleUart.getSnapshot().status).toBe('disconnected');
    expect(device.count('gattserverdisconnected')).toBe(0);
    expect(device.rx.count('characteristicvaluechanged')).toBe(0);
    expect(await bleUart.send('ping')).toBe(false);

    await bleUart.reconnect();
    expect(bleUart.getSnapshot().status).toBe('connected');
    expect(requestDevice).toHaveBeenCalledTimes(1);
    expect(device.connectCalls).toBe(2);
    expect(device.rx.notificationStarts).toBe(2);
    expect(device.count('gattserverdisconnected')).toBe(1);
    expect(device.rx.count('characteristicvaluechanged')).toBe(1);
    expect(await bleUart.send('again')).toBe(true);
    expect(device.tx.writes).toHaveLength(2);

    device.rx.emitValue('{"t":"tel","battery":88}\n');
    await vi.waitFor(() => expect(telemetry).toEqual([{ battery: 64 }, { battery: 88 }]));
  });

  it('forgets the device and listeners after manual disconnect', async () => {
    await bleUart.connect(OPTS);
    bleUart.disconnect();
    expect(bleUart.getSnapshot().status).toBe('disconnected');
    expect(device.connected).toBe(false);
    expect(device.count('gattserverdisconnected')).toBe(0);
    expect(device.rx.count('characteristicvaluechanged')).toBe(0);

    await expect(bleUart.reconnect()).rejects.toThrow('Bluetooth-Bridge ist nicht mehr freigegeben. Bitte erneut verbinden.');
    expect(bleUart.getSnapshot().status).toBe('error');
    expect(requestDevice).toHaveBeenCalledTimes(1);
    expect(device.connectCalls).toBe(1);
  });

  it('aborts a pending reconnect when the user disconnects', async () => {
    await bleUart.connect(OPTS);
    device.emit('gattserverdisconnected');

    const gate = deferred();
    device.connectGate = gate.promise;
    const pending = bleUart.reconnect();
    await vi.waitFor(() => expect(device.connectCalls).toBe(2));
    expect(bleUart.getSnapshot().status).toBe('connecting');

    bleUart.disconnect();
    gate.resolve();
    await expect(pending).rejects.toThrow('Bluetooth-Verbindung abgebrochen.');
    await Promise.resolve();

    expect(bleUart.getSnapshot().status).toBe('disconnected');
    expect(device.connected).toBe(false);
    expect(await bleUart.send('ping')).toBe(false);
    expect(device.count('gattserverdisconnected')).toBe(0);
    expect(device.rx.count('characteristicvaluechanged')).toBe(0);
    await expect(bleUart.reconnect()).rejects.toThrow('Bluetooth-Bridge ist nicht mehr freigegeben. Bitte erneut verbinden.');
  });

  it('keeps the device for a retry after a failed reconnect', async () => {
    await bleUart.connect(OPTS);
    device.emit('gattserverdisconnected');
    device.connectError = new Error('GATT 133');
    await expect(bleUart.reconnect()).rejects.toThrow('GATT 133');
    expect(bleUart.getSnapshot().status).toBe('error');
    expect(bleUart.getSnapshot().error).toBe('GATT 133');
    expect(device.count('gattserverdisconnected')).toBe(0);
    expect(device.rx.count('characteristicvaluechanged')).toBe(0);

    device.connectError = null;
    await bleUart.reconnect();
    expect(bleUart.getSnapshot().status).toBe('connected');
    expect(requestDevice).toHaveBeenCalledTimes(1);
    expect(device.connectCalls).toBe(3);
    expect(device.count('gattserverdisconnected')).toBe(1);
    expect(device.rx.count('characteristicvaluechanged')).toBe(1);
    expect(await bleUart.send('after-retry')).toBe(true);
  });

  it('cancels a first connection if the picker resolves after manual disconnect', async () => {
    const picker = deferred<FakeDevice>();
    const slowPicker = vi.fn(() => picker.promise);
    installBluetooth(slowPicker);

    const pending = bleUart.connect(OPTS);
    await vi.waitFor(() => expect(slowPicker).toHaveBeenCalledTimes(1));
    bleUart.disconnect();
    picker.resolve(device);

    await expect(pending).rejects.toThrow('Bluetooth-Verbindung abgebrochen.');
    expect(device.connectCalls).toBe(0);
    expect(bleUart.getSnapshot().status).toBe('disconnected');
    expect(device.count('gattserverdisconnected')).toBe(0);
  });

  it('does not let an aborted old attempt tear down a newer connection', async () => {
    await bleUart.connect(OPTS);
    device.emit('gattserverdisconnected');

    const oldGate = deferred();
    device.connectGate = oldGate.promise;
    const oldAttempt = bleUart.reconnect();
    await vi.waitFor(() => expect(device.connectCalls).toBe(2));

    bleUart.disconnect();
    device.connectGate = null;
    const newAttempt = bleUart.connect(OPTS);
    await vi.waitFor(() => expect(bleUart.getSnapshot().status).toBe('connected'));
    expect(device.connectCalls).toBe(3);

    oldGate.resolve();
    await expect(oldAttempt).rejects.toThrow('Bluetooth-Verbindung abgebrochen.');
    expect(bleUart.getSnapshot().status).toBe('connected');
    expect(await bleUart.send('still-alive')).toBe(true);
    expect(device.connected).toBe(true);
    expect(device.count('gattserverdisconnected')).toBe(1);
    expect(device.rx.count('characteristicvaluechanged')).toBe(1);
    await newAttempt;
  });

  it('reports an error when the link drops during connection setup', async () => {
    const serviceGate = deferred();
    device.serviceGate = serviceGate.promise;
    const pending = bleUart.connect(OPTS);
    await vi.waitFor(() => expect(device.count('gattserverdisconnected')).toBe(1));
    expect(bleUart.getSnapshot().status).toBe('connecting');
    expect(device.serviceCalls).toEqual(['svc']);

    device.emit('gattserverdisconnected');
    serviceGate.resolve();

    await expect(pending).rejects.toThrow('Bluetooth-Verbindung getrennt.');
    expect(bleUart.getSnapshot().status).toBe('error');
    expect(bleUart.getSnapshot().error).toBe('Bluetooth-Verbindung getrennt.');
    expect(device.count('gattserverdisconnected')).toBe(0);
    expect(device.rx.count('characteristicvaluechanged')).toBe(0);
    expect(await bleUart.send('ping')).toBe(false);
  });
});
