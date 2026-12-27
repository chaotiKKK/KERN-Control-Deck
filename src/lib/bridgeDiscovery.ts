import { isNativeAndroid } from './platform';
import { isSerialSupported, serialBridge } from './serialBridge';
import { bleUart, isBluetoothSupported, type BleConnectOptions } from './bleUart';
import { probeWsBridge, wsBridge } from './wsBridge';
import { DEFAULT_WS_URL, TRANSPORT_LONG, normalizeBridgeUrl, type BridgeTransportId } from './bridgeProtocol';
import { friendlyError } from './utils';

export interface BridgeCandidate {
  id: string;
  transport: BridgeTransportId;
  name: string;
  detail: string;
  wsUrl?: string;
  connect: () => Promise<void>;
}

export interface DiscoveryAttempt {
  transport: BridgeTransportId;
  target: string;
  ok: boolean;
  detail: string;
}

export interface DiscoveryReport {
  candidates: BridgeCandidate[];
  attempts: DiscoveryAttempt[];
}

export interface DiscoverOptions {
  baud: number;
  bleUuids: BleConnectOptions;
  extraWsUrls?: string[];
}

const WS_SCAN_TIMEOUT_MS = 1400;
const BLE_SCAN_MS = 2600;
const SERIAL_PROBE_TIMEOUT_MS = 900;
const WEB_BLE_PROBE_TIMEOUT_MS = 1600;

function buildWsUrls(extraUrls: string[]): string[] {
  const raw = [
    ...extraUrls,
    DEFAULT_WS_URL,
    'ws://192.168.4.1:81',
    'ws://127.0.0.1:81',
    'ws://localhost:81',
    'ws://kern-bridge.local:81',
    'ws://leocopter-bridge.local:81',
    'ws://kern-bridge:81',
  ];
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    if (!value || !value.trim()) continue;
    let normalized: string;
    try {
      normalized = normalizeBridgeUrl(value);
    } catch {
      normalized = value.trim();
    }
    let key = normalized.toLowerCase();
    try {
      // localhost and 127.0.0.1 reach the same loopback bridge; probe it only once.
      const parsed = new URL(normalized);
      if (parsed.hostname === 'localhost') parsed.hostname = '127.0.0.1';
      key = parsed.toString().toLowerCase();
    } catch {
      // Keep the string key for malformed URLs; the probe reports the error.
    }
    if (seen.has(key)) continue;
    seen.add(key);
    urls.push(normalized);
  }
  return urls;
}

async function discoverSerial(baud: number): Promise<DiscoveryReport> {
  const candidates: BridgeCandidate[] = [];
  const attempts: DiscoveryAttempt[] = [];
  if (!isSerialSupported()) {
    attempts.push({
      transport: 'serial',
      target: 'USB-Seriell',
      ok: false,
      detail: isNativeAndroid()
        ? 'In der Android-App nicht verfügbar. Nutze Bluetooth LE oder WLAN.'
        : 'Web Serial ist hier nicht verfügbar (Windows-App, Chrome oder Edge nötig).',
    });
    return { candidates, attempts };
  }
  let results;
  try {
    results = await serialBridge.scanAuthorized(baud, SERIAL_PROBE_TIMEOUT_MS);
  } catch (error) {
    attempts.push({
      transport: 'serial',
      target: 'USB-Seriell',
      ok: false,
      detail: friendlyError(error, 'USB-Ports konnten nicht geprüft werden.'),
    });
    return { candidates, attempts };
  }
  if (results.length === 0) {
    attempts.push({
      transport: 'serial',
      target: 'USB-Seriell',
      ok: false,
      detail: 'Kein USB-Port freigegeben. Einmal manuell verbinden, um den Port freizugeben.',
    });
    return { candidates, attempts };
  }
  for (const result of results) {
    attempts.push({
      transport: 'serial',
      target: result.label,
      ok: result.found,
      detail: result.detail,
    });
    if (result.found) {
      candidates.push({
        id: `serial:${result.id}`,
        transport: 'serial',
        name: `USB-Bridge · ${result.label}`,
        detail: result.detail,
        connect: () => serialBridge.connectScanned(result.id, baud),
      });
    }
  }
  return { candidates, attempts };
}

async function discoverBle(bleUuids: BleConnectOptions): Promise<DiscoveryReport> {
  const candidates: BridgeCandidate[] = [];
  const attempts: DiscoveryAttempt[] = [];
  if (!isBluetoothSupported()) {
    attempts.push({
      transport: 'ble',
      target: 'Bluetooth LE',
      ok: false,
      detail: 'Bluetooth ist hier nicht verfügbar.',
    });
    return { candidates, attempts };
  }
  try {
    const found = await bleUart.scanCandidates(bleUuids, BLE_SCAN_MS, WEB_BLE_PROBE_TIMEOUT_MS);
    if (found.length === 0) {
      attempts.push({
        transport: 'ble',
        target: 'Bluetooth LE',
        ok: false,
        detail: isNativeAndroid()
          ? 'Keine Bridge in Reichweite.'
          : 'Keine bereits freigegebenen Bluetooth-Geräte gefunden. Web Bluetooth braucht eine einmalige manuelle Auswahl.',
      });
    }
    for (const device of found) {
      attempts.push({
        transport: 'ble',
        target: device.name,
        ok: true,
        detail: device.detail,
      });
      candidates.push({
        id: device.id,
        transport: 'ble',
        name: device.name,
        detail: device.detail,
        connect: () => bleUart.connectCandidate(device.id, bleUuids),
      });
    }
  } catch (error) {
    attempts.push({
      transport: 'ble',
      target: 'Bluetooth LE',
      ok: false,
      detail: friendlyError(error, 'Bluetooth-Suche fehlgeschlagen.'),
    });
  }
  return { candidates, attempts };
}

async function discoverWs(extraUrls: string[]): Promise<DiscoveryReport> {
  const candidates: BridgeCandidate[] = [];
  const attempts: DiscoveryAttempt[] = [];
  const urls = buildWsUrls(extraUrls);
  const probes = await Promise.all(
    urls.map(async (url) => {
      const probe = await probeWsBridge(url, WS_SCAN_TIMEOUT_MS);
      return { url, probe };
    }),
  );
  for (const { url, probe } of probes) {
    attempts.push({
      transport: 'ws',
      target: url,
      ok: probe.ok,
      detail: probe.detail,
    });
    if (probe.ok) {
      candidates.push({
        id: `ws:${url}`,
        transport: 'ws',
        name: `WLAN-Bridge · ${url.replace(/^wss?:\/\//i, '')}`,
        detail: `${probe.detail} · ${url}`,
        wsUrl: url,
        connect: () => wsBridge.connect(url),
      });
    }
  }
  return { candidates, attempts };
}

/**
 * Searches all transports in parallel: authorized USB serial ports, Bluetooth LE
 * (native scan on Android, permitted devices in Web Bluetooth) and WLAN WebSocket URLs.
 * Individual transport errors are captured as attempts instead of rejecting the whole search.
 */
export async function discoverBridges(options: DiscoverOptions): Promise<DiscoveryReport> {
  const [serial, ble, ws] = await Promise.all([
    discoverSerial(options.baud),
    discoverBle(options.bleUuids),
    discoverWs(options.extraWsUrls ?? []),
  ]);
  return {
    candidates: [...serial.candidates, ...ble.candidates, ...ws.candidates],
    attempts: [...serial.attempts, ...ble.attempts, ...ws.attempts],
  };
}

export function summarizeAttempts(attempts: DiscoveryAttempt[]): string {
  return attempts
    .map((attempt) => `${TRANSPORT_LONG[attempt.transport]} · ${attempt.target}: ${attempt.detail}`)
    .join(' | ');
}
