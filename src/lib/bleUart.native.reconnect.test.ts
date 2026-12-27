import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  native: { value: true },
  ble: {
    initialize: vi.fn(async (): Promise<void> => undefined),
    isEnabled: vi.fn(async () => true),
    requestEnable: vi.fn(async (): Promise<void> => undefined),
    requestDevice: vi.fn(async () => ({ deviceId: 'dev-1', name: 'KERN-Bridge' })),
    connect: vi.fn(async (_deviceId: string, _onDisconnect: (id: string) => void): Promise<void> => undefined),
    startNotifications: vi.fn(async (): Promise<void> => undefined),
    disconnect: vi.fn(async (): Promise<void> => undefined),
    write: vi.fn(async (): Promise<void> => undefined),
  },
}));

vi.mock('@capacitor-community/bluetooth-le', () => ({ BleClient: h.ble }));
vi.mock('./platform', () => ({ isNativeAndroid: () => h.native.value }));

type Deferred = {
  promise: Promise<void>;
  resolve: () => void;
  reject: (reason?: unknown) => void;
};

function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type PendingConnect = {
  deviceId: string;
  onDisconnect: (id: string) => void;
  deferred: Deferred;
};

const OPTS = { serviceUuid: 'svc', txUuid: 'tx', rxUuid: 'rx' };

let bleUart: (typeof import('./bleUart'))['bleUart'];
let connectCalls: PendingConnect[] = [];
let autoConnect = true;

beforeEach(async () => {
  vi.resetModules();
  connectCalls = [];
  autoConnect = true;
  h.native.value = true;
  vi.clearAllMocks();
  h.ble.initialize.mockResolvedValue(undefined);
  h.ble.isEnabled.mockResolvedValue(true);
  h.ble.requestEnable.mockResolvedValue(undefined);
  h.ble.requestDevice.mockResolvedValue({ deviceId: 'dev-1', name: 'KERN-Bridge' });
  h.ble.startNotifications.mockResolvedValue(undefined);
  h.ble.disconnect.mockResolvedValue(undefined);
  h.ble.write.mockResolvedValue(undefined);
  h.ble.connect.mockImplementation((deviceId: string, onDisconnect: (id: string) => void) => {
    const pending = deferred();
    connectCalls.push({ deviceId, onDisconnect, deferred: pending });
    if (autoConnect) pending.resolve();
    return pending.promise;
  });
  const mod = await import('./bleUart');
  bleUart = mod.bleUart;
});

afterEach(() => {
  bleUart?.disconnect();
  vi.unstubAllGlobals();
});

describe('bleUart native Android reconnect', () => {
  it('reconnects to the last device without opening the picker again', async () => {
    await bleUart.connect(OPTS);
    expect(bleUart.getSnapshot().status).toBe('connected');
    expect(bleUart.getSnapshot().deviceName).toBe('KERN-Bridge');
    expect(h.ble.requestDevice).toHaveBeenCalledTimes(1);
    expect(connectCalls).toHaveLength(1);
    expect(h.ble.startNotifications).toHaveBeenCalledTimes(1);
    expect(await bleUart.send('ping')).toBe(true);
    expect(h.ble.write).toHaveBeenCalledTimes(1);

    // Reconnect while connected must not open a second connection.
    await bleUart.reconnect();
    expect(connectCalls).toHaveLength(1);

    connectCalls[0].onDisconnect('dev-1');
    expect(bleUart.getSnapshot().status).toBe('disconnected');
    expect(await bleUart.send('ping')).toBe(false);

    await bleUart.reconnect();
    expect(bleUart.getSnapshot().status).toBe('connected');
    expect(h.ble.requestDevice).toHaveBeenCalledTimes(1);
    expect(connectCalls).toHaveLength(2);
    expect(connectCalls[1].deviceId).toBe('dev-1');
    expect(h.ble.startNotifications).toHaveBeenCalledTimes(2);
    expect(await bleUart.send('arm')).toBe(true);
    expect(h.ble.write).toHaveBeenLastCalledWith(
      'dev-1',
      'svc',
      'tx',
      expect.any(DataView),
    );
  });

  it('ignores a late disconnect callback from an older connection', async () => {
    await bleUart.connect(OPTS);
    connectCalls[0].onDisconnect('dev-1');
    await bleUart.reconnect();
    expect(bleUart.getSnapshot().status).toBe('connected');

    connectCalls[0].onDisconnect('dev-1');
    expect(bleUart.getSnapshot().status).toBe('connected');
    expect(await bleUart.send('still-alive')).toBe(true);
  });

  it('forgets the device after manual disconnect', async () => {
    await bleUart.connect(OPTS);
    bleUart.disconnect();
    expect(bleUart.getSnapshot().status).toBe('disconnected');
    expect(h.ble.disconnect).toHaveBeenCalledWith('dev-1');

    await expect(bleUart.reconnect()).rejects.toThrow('Bluetooth-Bridge ist nicht mehr bekannt. Bitte erneut verbinden.');
    expect(bleUart.getSnapshot().status).toBe('error');
    expect(h.ble.requestDevice).toHaveBeenCalledTimes(1);
    expect(connectCalls).toHaveLength(1);
  });

  it('aborts a pending reconnect when the user disconnects', async () => {
    await bleUart.connect(OPTS);
    connectCalls[0].onDisconnect('dev-1');
    autoConnect = false;

    const pending = bleUart.reconnect();
    await vi.waitFor(() => expect(connectCalls).toHaveLength(2));
    expect(bleUart.getSnapshot().status).toBe('connecting');

    await bleUart.disconnect();
    connectCalls[1].deferred.resolve();
    await expect(pending).rejects.toThrow('Bluetooth-Verbindung abgebrochen.');
    await Promise.resolve();

    expect(bleUart.getSnapshot().status).toBe('disconnected');
    expect(await bleUart.send('ping')).toBe(false);
    expect(h.ble.startNotifications).toHaveBeenCalledTimes(1);
    expect(h.ble.requestDevice).toHaveBeenCalledTimes(1);
    await expect(bleUart.reconnect()).rejects.toThrow('Bluetooth-Bridge ist nicht mehr bekannt. Bitte erneut verbinden.');
  });

  it('aborts a reconnect cancelled while Bluetooth is initializing', async () => {
    await bleUart.connect(OPTS);
    connectCalls[0].onDisconnect('dev-1');

    const initGate = deferred();
    h.ble.initialize.mockReturnValueOnce(initGate.promise);
    const pending = bleUart.reconnect();
    await vi.waitFor(() => expect(h.ble.initialize).toHaveBeenCalledTimes(2));
    bleUart.disconnect();
    initGate.resolve();

    await expect(pending).rejects.toThrow('Bluetooth-Verbindung abgebrochen.');
    expect(connectCalls).toHaveLength(1);
    expect(bleUart.getSnapshot().status).toBe('disconnected');
    expect(await bleUart.send('ping')).toBe(false);
  });

  it('keeps the device for a retry after a failed reconnect', async () => {
    await bleUart.connect(OPTS);
    connectCalls[0].onDisconnect('dev-1');
    autoConnect = false;

    const pending = bleUart.reconnect();
    await vi.waitFor(() => expect(connectCalls).toHaveLength(2));
    connectCalls[1].deferred.reject(new Error('GATT-Fehler 133'));
    await expect(pending).rejects.toThrow('GATT-Fehler 133');
    expect(bleUart.getSnapshot().status).toBe('error');
    expect(bleUart.getSnapshot().error).toBe('GATT-Fehler 133');

    autoConnect = true;
    await bleUart.reconnect();
    expect(bleUart.getSnapshot().status).toBe('connected');
    expect(h.ble.requestDevice).toHaveBeenCalledTimes(1);
    expect(connectCalls).toHaveLength(3);
    expect(h.ble.startNotifications).toHaveBeenCalledTimes(2);
  });

  it('cancels a first connection if the picker resolves after manual disconnect', async () => {
    const pickerGate = deferred();
    h.ble.requestDevice.mockImplementationOnce(async () => {
      await pickerGate.promise;
      return { deviceId: 'dev-1', name: 'KERN-Bridge' };
    });

    const pending = bleUart.connect(OPTS);
    await vi.waitFor(() => expect(h.ble.requestDevice).toHaveBeenCalledTimes(1));
    bleUart.disconnect();
    pickerGate.resolve();

    await expect(pending).rejects.toThrow('Bluetooth-Verbindung abgebrochen.');
    expect(connectCalls).toHaveLength(0);
    expect(bleUart.getSnapshot().status).toBe('disconnected');
  });

  it('does not let an aborted old attempt tear down a newer connection', async () => {
    await bleUart.connect(OPTS);
    connectCalls[0].onDisconnect('dev-1');
    autoConnect = false;

    const oldAttempt = bleUart.reconnect();
    await vi.waitFor(() => expect(connectCalls).toHaveLength(2));
    bleUart.disconnect();

    const newAttempt = bleUart.connect(OPTS);
    await vi.waitFor(() => expect(connectCalls).toHaveLength(3));
    expect(bleUart.getSnapshot().status).toBe('connecting');

    connectCalls[1].deferred.resolve();
    await expect(oldAttempt).rejects.toThrow('Bluetooth-Verbindung abgebrochen.');
    expect(bleUart.getSnapshot().status).toBe('connecting');
    expect(h.ble.disconnect).toHaveBeenCalledTimes(1);

    connectCalls[2].deferred.resolve();
    await newAttempt;
    expect(bleUart.getSnapshot().status).toBe('connected');
    expect(await bleUart.send('still-alive')).toBe(true);
    expect(h.ble.disconnect).toHaveBeenCalledTimes(1);
    expect(h.ble.startNotifications).toHaveBeenCalledTimes(2);
  });

  it('reports an error when the link drops during connection setup', async () => {
    autoConnect = false;
    const notificationGate = deferred();
    h.ble.startNotifications.mockReturnValueOnce(notificationGate.promise);
    const pending = bleUart.connect(OPTS);
    await vi.waitFor(() => expect(connectCalls).toHaveLength(1));
    connectCalls[0].deferred.resolve();
    await vi.waitFor(() => expect(h.ble.startNotifications).toHaveBeenCalledTimes(1));
    expect(bleUart.getSnapshot().status).toBe('connecting');

    connectCalls[0].onDisconnect('dev-1');
    notificationGate.resolve();

    await expect(pending).rejects.toThrow('Bluetooth-Verbindung getrennt.');
    expect(bleUart.getSnapshot().status).toBe('error');
    expect(bleUart.getSnapshot().error).toBe('Bluetooth-Verbindung getrennt.');
    expect(await bleUart.send('ping')).toBe(false);
  });
});
