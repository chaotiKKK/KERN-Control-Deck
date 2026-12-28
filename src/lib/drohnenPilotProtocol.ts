// Paketformate aus DrohnenPilot. Dieses Modul öffnet keine Netzwerkverbindung.
export type ProfileId = 'rc-fpv-tc' | 'rc-fpv-gl' | 'wifi-8k' | 'wifi-cam-alt' | 'rcfpv-pro';
export type DroneCommand = 'takeoff' | 'land' | 'stop' | 'calibrate' | 'unlock' | 'lock' | 'flip';
export interface Axes { roll: number; pitch: number; throttle: number; yaw: number }
export interface DroneProfile {
  id: ProfileId;
  label: string;
  host: string;
  controlPort: number;
  videoPort: number;
  rcFpv: boolean;
  toggle: boolean;
  oneShot: boolean;
}

export const PROFILES: readonly DroneProfile[] = [
  { id: 'rc-fpv-tc', label: 'RC FPV · TC (9 Bytes)', host: '192.168.1.1', controlPort: 7099, videoPort: 7070, rcFpv: true, toggle: false, oneShot: true },
  { id: 'rc-fpv-gl', label: 'RC FPV · GL (FLOW-UFO)', host: '192.168.1.1', controlPort: 7099, videoPort: 7070, rcFpv: true, toggle: true, oneShot: true },
  { id: 'wifi-8k', label: 'WIFI_8K · WiFi_CAM', host: '192.168.4.153', controlPort: 8090, videoPort: 8080, rcFpv: false, toggle: false, oneShot: false },
  { id: 'wifi-cam-alt', label: 'WiFi_CAM · alternative Prüfsumme', host: '192.168.4.153', controlPort: 8090, videoPort: 8080, rcFpv: false, toggle: false, oneShot: false },
  { id: 'rcfpv-pro', label: 'RCFPVPro · E88 Pro', host: '192.168.28.1', controlPort: 7080, videoPort: 7080, rcFpv: false, toggle: true, oneShot: true },
];

export const VIDEO_START = new Uint8Array([0x42, 0x76]);
export const VIDEO_STOP = new Uint8Array([0x42, 0x77]);
export const RCF_HANDSHAKE = new Uint8Array([0xcc, 0x5a, 0x01, 0x82, 0x02, 0x36, 0xb7]);
export const IDLE = new Uint8Array([0xaa, 0x80, 0x80, 0, 0x80, 0, 0x80, 0x55]);

const limit = (value: number, lower: number, upper: number) => Math.max(lower, Math.min(upper, value));
const sanitize = (value: number) => value === 0x66 || value === 0x99 ? value + 1 : value;
const xor = (data: Uint8Array, first: number, last: number) => {
  let result = 0;
  for (let i = first; i <= last; i++) result ^= data[i];
  return result;
};

function flags(command: DroneCommand | undefined, values: readonly number[]): number {
  if (!command) return 0;
  const index = (['takeoff', 'land', 'stop', 'calibrate', 'unlock', 'lock', 'flip'] as const).indexOf(command);
  if (index < 0) throw new Error('Unbekannter Befehl');
  return values[index];
}

/** Erstellt ausschließlich ein Paket; es wird nichts gesendet. Achsen entsprechen Java-int-Werten. */
export function encodePacket(profile: ProfileId, axes: Axes, command?: DroneCommand, headless = false): Uint8Array {
  let { roll, pitch, throttle, yaw } = axes;
  if (![roll, pitch, throttle, yaw].every(Number.isInteger)) throw new RangeError('Achsen müssen ganze Zahlen sein');
  if (profile === 'rc-fpv-tc') {
    const f = flags(command, [1, 2, 4, 128, 0, 0, 8]) | (headless ? 16 : 0);
    const data = new Uint8Array([3, 0x66, limit(roll, 0, 255), limit(pitch, 0, 255), limit(throttle, 0, 255), limit(yaw, 0, 255), f, 0, 0x99]);
    data[7] = xor(data, 2, 6);
    return data;
  }
  if (profile === 'rc-fpv-gl' || profile === 'rcfpv-pro') {
    const pro = profile === 'rcfpv-pro';
    const data = new Uint8Array(pro ? 26 : 21);
    data.set(pro ? [0xcc, 0x5a, 1, 0x83, 0x15, 0x66, 0x14] : [3, 0x66, 0x14]);
    const start = pro ? 7 : 3;
    data.set([limit(roll, pro ? 1 : 0, 255), limit(pitch, pro ? 1 : 0, 255), limit(throttle, pro ? 1 : 0, 255), limit(yaw, pro ? 1 : 0, 255), flags(command, [1, 1, 2, 4, 0, 0, 8]), headless ? 1 : 0], start);
    const check = pro ? 23 : 19;
    data[check] = xor(data, start, start + 5);
    data[check + 1] = 0x99;
    if (pro) data[25] = xor(data, 2, 24);
    return data;
  }
  if (profile !== 'wifi-8k' && profile !== 'wifi-cam-alt') throw new Error('Unbekanntes Profil');
  let f = flags(command, [1, 2, 4, 128, 64, 32, 8]) | (headless ? 16 : 0);
  if (profile === 'wifi-cam-alt') {
    f &= ~(32 | 64);
    roll = sanitize(limit(roll, 0, 255));
    pitch = sanitize(limit(pitch, 0, 255));
    throttle = limit(throttle, 0, 255);
    yaw = sanitize(limit(yaw, 0, 255));
  } else {
    roll = limit(roll, 0, 254);
    pitch = limit(pitch, 0, 254);
    throttle = limit(throttle, 0, 254);
    yaw = limit(yaw, 0, 254);
  }
  let checksum = roll ^ pitch ^ throttle ^ yaw;
  if (profile === 'wifi-cam-alt') checksum = sanitize(checksum ^ f);
  return new Uint8Array([0x66, roll, pitch, throttle, yaw, f, checksum, 0x99]);
}

export function hex(data: Uint8Array): string {
  return Array.from(data, value => value.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}
