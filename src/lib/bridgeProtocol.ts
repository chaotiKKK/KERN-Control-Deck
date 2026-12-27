import type { FlightTelemetry } from '../types';

export type BridgeTransportId = 'serial' | 'ble' | 'ws';

export const DEFAULT_WS_URL = 'ws://192.168.4.1:81';

export const DEFAULT_BLE_UUIDS = {
  serviceUuid: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  txUuid: '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
  rxUuid: '6e400003-b5a3-f393-e0a9-e50e24dcca9e',
};

export const TRANSPORT_LONG: Record<BridgeTransportId, string> = {
  serial: 'USB-Bridge',
  ble: 'Bluetooth-Bridge',
  ws: 'WLAN-Bridge',
};

export const TRANSPORT_SHORT: Record<BridgeTransportId, string> = {
  serial: 'USB',
  ble: 'Bluetooth',
  ws: 'WLAN',
};

export function transportFromConfig(config: Record<string, unknown> | undefined): BridgeTransportId {
  const value = config?.transport;
  return value === 'ble' || value === 'ws' ? value : 'serial';
}

/** Parses one NDJSON telemetry line from a bridge. Returns null for every other message. */
export function parseTelemetryLine(line: string): FlightTelemetry | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (!parsed || parsed.t !== 'tel') return null;
    const telemetry: FlightTelemetry = {};
    if (typeof parsed.battery === 'number' && Number.isFinite(parsed.battery)) telemetry.battery = parsed.battery;
    if (typeof parsed.altitude === 'number' && Number.isFinite(parsed.altitude)) telemetry.altitude = parsed.altitude;
    if (typeof parsed.rssi === 'number' && Number.isFinite(parsed.rssi)) telemetry.rssi = parsed.rssi;
    if (typeof parsed.signal === 'number' && Number.isFinite(parsed.signal)) telemetry.signal = parsed.signal;
    return telemetry;
  } catch {
    return null;
  }
}

/** Accepts "192.168.4.1", "ws://host:81" or "http://host" and returns a WebSocket URL. */
export function normalizeBridgeUrl(input: string): string {
  let value = input.trim();
  if (!value) value = DEFAULT_WS_URL;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `ws://${value}`;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Ungültige Bridge-Adresse. Beispiel: ws://192.168.4.1:81');
  }
  if (url.protocol === 'http:') url.protocol = 'ws:';
  else if (url.protocol === 'https:') url.protocol = 'wss:';
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    throw new Error('Die Bridge-Adresse muss mit ws://, wss://, http:// oder https:// beginnen.');
  }
  if (!url.port && url.protocol === 'ws:') url.port = '81';
  return url.toString().replace(/\/$/, '');
}
