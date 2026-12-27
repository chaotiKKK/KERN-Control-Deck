import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = () => void;

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class FakePort {
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;
  openCalls: { baudRate: number }[] = [];
  closeCalls = 0;
  chunks: Uint8Array[] = [];
  failOpen: Error | null = null;
  openGate: Promise<void> | null = null;
  listeners = new Map<string, Set<Listener>>();
  private controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  private readonly info = { usbVendorId: 0x303a, usbProductId: 0x1001 };

  async open(options: { baudRate: number }): Promise<void> {
    this.openCalls.push(options);
    if (this.openGate) await this.openGate;
    if (this.failOpen) throw this.failOpen;
    this.chunks = [];
    this.readable = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.controller = controller;
      },
    });
    this.writable = new WritableStream<Uint8Array>({
      write: (chunk) => {
        this.chunks.push(Uint8Array.from(chunk));
      },
    });
  }

  async close(): Promise<void> {
    this.closeCalls += 1;
    this.readable = null;
    this.writable = null;
    this.controller = null;
  }

  getInfo(): { usbVendorId: number; usbProductId: number } {
    return this.info;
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

  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }

  pushLine(line: string): void {
    this.controller?.enqueue(new TextEncoder().encode(line));
  }

  endReadable(): void {
    this.controller?.close();
  }

  failReadable(error: Error): void {
    this.controller?.error(error);
  }
}

let serialBridge: (typeof import('./serialBridge'))['serialBridge'];

async function setup(port: FakePort) {
  const requestPort = vi.fn(async () => port);
  vi.stubGlobal('navigator', {
    serial: {
      requestPort,
      getPorts: vi.fn(async () => [port]),
    },
  });
  const mod = await import('./serialBridge');
  serialBridge = mod.serialBridge;
  return { requestPort };
}

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
});

afterEach(async () => {
  await serialBridge?.disconnect();
  vi.unstubAllGlobals();
});

describe('serialBridge reconnect', () => {
  it('opens the last authorized port again after a disconnect without a new picker', async () => {
    const port = new FakePort();
    const { requestPort } = await setup(port);
    const telemetry: unknown[] = [];
    serialBridge.onTelemetry((value) => telemetry.push(value));

    await serialBridge.connect(230400);
    expect(serialBridge.getSnapshot().status).toBe('connected');
    expect(requestPort).toHaveBeenCalledTimes(1);
    expect(port.count('disconnect')).toBe(1);
    expect(await serialBridge.send({ t: 'ping' })).toBe(true);
    expect(port.chunks).toHaveLength(1);

    // Reconnect while connected must not open a second connection.
    await serialBridge.reconnect();
    expect(port.openCalls).toHaveLength(1);

    port.emit('disconnect');
    await vi.waitFor(() => expect(serialBridge.getSnapshot().status).toBe('disconnected'));
    expect(port.count('disconnect')).toBe(0);
    expect(await serialBridge.send({ t: 'ctl' })).toBe(false);

    await serialBridge.reconnect();
    expect(serialBridge.getSnapshot().status).toBe('connected');
    expect(requestPort).toHaveBeenCalledTimes(1);
    expect(port.openCalls).toEqual([{ baudRate: 230400 }, { baudRate: 230400 }]);
    expect(port.count('disconnect')).toBe(1);

    port.pushLine('{"t":"tel","battery":71}\n');
    await vi.waitFor(() => expect(telemetry).toEqual([{ battery: 71 }]));
    expect(await serialBridge.send({ t: 'arm', armed: false })).toBe(true);
    expect(new TextDecoder().decode(port.chunks.at(-1))).toContain('"armed":false');
  });

  it('does not stack disconnect listeners over repeated reconnects', async () => {
    const port = new FakePort();
    const { requestPort } = await setup(port);
    await serialBridge.connect();

    for (let i = 0; i < 3; i += 1) {
      port.emit('disconnect');
      await vi.waitFor(() => expect(serialBridge.getSnapshot().status).toBe('disconnected'));
      expect(port.count('disconnect')).toBe(0);
      await serialBridge.reconnect();
      expect(serialBridge.getSnapshot().status).toBe('connected');
      expect(port.count('disconnect')).toBe(1);
    }

    expect(requestPort).toHaveBeenCalledTimes(1);
    expect(port.openCalls).toHaveLength(4);
  });

  it('reconnects after the USB data stream ends unexpectedly', async () => {
    const port = new FakePort();
    const { requestPort } = await setup(port);
    await serialBridge.connect();
    port.endReadable();
    await vi.waitFor(() => expect(serialBridge.getSnapshot().status).toBe('disconnected'));
    expect(port.count('disconnect')).toBe(0);

    await serialBridge.reconnect();
    expect(serialBridge.getSnapshot().status).toBe('connected');
    expect(requestPort).toHaveBeenCalledTimes(1);
    expect(port.count('disconnect')).toBe(1);
  });

  it('forgets the port after manual disconnect', async () => {
    const port = new FakePort();
    const { requestPort } = await setup(port);
    await serialBridge.connect();

    await serialBridge.disconnect();
    expect(serialBridge.getSnapshot().status).toBe('disconnected');
    expect(port.count('disconnect')).toBe(0);

    await expect(serialBridge.reconnect()).rejects.toThrow('USB-Bridge ist nicht mehr freigegeben. Bitte erneut verbinden.');
    expect(serialBridge.getSnapshot().status).toBe('error');
    expect(serialBridge.getSnapshot().error).toContain('nicht mehr freigegeben');
    expect(requestPort).toHaveBeenCalledTimes(1);
    expect(port.openCalls).toHaveLength(1);
  });

  it('keeps the port for a retry after reopening fails', async () => {
    const port = new FakePort();
    const { requestPort } = await setup(port);
    await serialBridge.connect();

    port.emit('disconnect');
    await vi.waitFor(() => expect(serialBridge.getSnapshot().status).toBe('disconnected'));
    port.failOpen = new Error('Port ist belegt.');
    await expect(serialBridge.reconnect()).rejects.toThrow('Port ist belegt.');
    expect(serialBridge.getSnapshot().status).toBe('error');
    expect(serialBridge.getSnapshot().error).toBe('Port ist belegt.');
    expect(port.count('disconnect')).toBe(0);

    port.failOpen = null;
    await serialBridge.reconnect();
    expect(serialBridge.getSnapshot().status).toBe('connected');
    expect(requestPort).toHaveBeenCalledTimes(1);
    expect(port.count('disconnect')).toBe(1);
  });

  it('reconnects after a USB read error', async () => {
    const port = new FakePort();
    const { requestPort } = await setup(port);
    await serialBridge.connect();
    expect(port.count('disconnect')).toBe(1);

    port.failReadable(new Error('USB-Lesefehler'));
    await vi.waitFor(() => expect(serialBridge.getSnapshot().status).toBe('error'));
    expect(serialBridge.getSnapshot().error).toBe('USB-Lesefehler');
    expect(port.count('disconnect')).toBe(0);
    expect(await serialBridge.send({ t: 'ping' })).toBe(false);

    await serialBridge.reconnect();
    expect(serialBridge.getSnapshot().status).toBe('connected');
    expect(requestPort).toHaveBeenCalledTimes(1);
    expect(port.openCalls).toHaveLength(2);
    expect(port.count('disconnect')).toBe(1);
  });

  it('aborts a pending reconnect when the user disconnects', async () => {
    const port = new FakePort();
    const { requestPort } = await setup(port);
    await serialBridge.connect();

    port.emit('disconnect');
    await vi.waitFor(() => expect(serialBridge.getSnapshot().status).toBe('disconnected'));

    const gate = deferred();
    port.openGate = gate.promise;
    const pending = serialBridge.reconnect();
    await vi.waitFor(() => expect(port.openCalls).toHaveLength(2));
    expect(serialBridge.getSnapshot().status).toBe('connecting');

    await serialBridge.disconnect();
    expect(serialBridge.getSnapshot().status).toBe('disconnected');
    gate.resolve();
    await expect(pending).resolves.toBeUndefined();
    await Promise.resolve();

    expect(serialBridge.getSnapshot().status).toBe('disconnected');
    expect(await serialBridge.send({ t: 'ping' })).toBe(false);
    expect(port.count('disconnect')).toBe(0);
    expect(port.closeCalls).toBeGreaterThanOrEqual(2);
    expect(requestPort).toHaveBeenCalledTimes(1);
    await expect(serialBridge.reconnect()).rejects.toThrow('USB-Bridge ist nicht mehr freigegeben. Bitte erneut verbinden.');
  });
});
