import { useSyncExternalStore } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { encodePacket, hex as formatHex, PROFILES, type Axes, type DroneCommand, type ProfileId } from './drohnenPilotProtocol';
import { isDesktopShell, isNativeAndroid } from './platform';

export type LinkStatus = 'disconnected' | 'connecting' | 'connected' | 'error';
export type LinkChannel = 'control' | 'video' | 'system';
export type JournalDir = 'tx' | 'rx' | 'sys' | 'sim';
export type JournalSource = 'live' | 'simulation' | 'system';

export interface RawUdpEntry {
  time: number;
  dir: 'tx' | 'rx' | 'sys';
  channel: LinkChannel;
  local: string;
  remote: string;
  hex: string;
  length: number;
  truncated?: boolean;
  note?: string;
}

export interface JournalEntry {
  id: number;
  time: number;
  dir: JournalDir;
  channel: LinkChannel;
  local: string;
  remote: string;
  hex: string;
  length: number;
  truncated: boolean;
  description: string;
  profile: ProfileId | null;
  source: JournalSource;
}

export interface LinkTarget {
  host: string;
  controlPort: number;
  videoPort: number;
}

export interface StartResult {
  localControlPort: number;
  localVideoPort: number | null;
}

export interface LinkSnapshot {
  status: LinkStatus;
  error: string | null;
  profile: ProfileId | null;
  target: LinkTarget | null;
  local: { controlPort: number | null; videoPort: number | null };
  entries: JournalEntry[];
  stats: { tx: number; rx: number; rxBytes: number; videoPackets: number };
  telemetry: { id: number; label: string; hex: string; at: number } | null;
}

export interface ConnectOptions extends LinkTarget {
  profile: ProfileId;
}

const MAX_ENTRIES = 1000;
const ENTRY_HEX_BYTES = 64;

interface ElectronUdpBridge {
  start(options: { host: string; profile: ProfileId; controlPort: number; videoPort: number }): Promise<StartResult>;
  send(hex: string): Promise<void>;
  stop(): Promise<void>;
  onBatch(callback: (entries: RawUdpEntry[]) => void): void;
  offBatch(): void;
}

interface AndroidUdpPlugin {
  start(options: { host: string; profile: ProfileId; controlPort: number; videoPort: number }): Promise<StartResult>;
  send(options: { hex: string }): Promise<void>;
  stop(): Promise<void>;
  addListener(
    eventName: 'packet',
    listener: (data: { entries: RawUdpEntry[] }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

declare global {
  interface Window {
    kernDroneUdp?: ElectronUdpBridge;
  }
}

const DroneUdpPlugin = registerPlugin<AndroidUdpPlugin>('DroneUdp');

export function nativeUdpKind(): 'windows' | 'android' | null {
  if (isDesktopShell() && typeof window !== 'undefined' && window.kernDroneUdp) return 'windows';
  if (isNativeAndroid() && Capacitor.isPluginAvailable('DroneUdp')) return 'android';
  return null;
}

export function isNativeUdpSupported(): boolean {
  return nativeUdpKind() !== null;
}

export function parseHex(input: string): Uint8Array {
  const clean = input.replace(/\s+/g, '');
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) return new Uint8Array();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function xor(data: Uint8Array, first: number, last: number): number {
  let result = 0;
  for (let i = first; i <= last; i++) result ^= data[i];
  return result;
}

function shortHex(bytes: Uint8Array): string {
  return formatHex(bytes.slice(0, ENTRY_HEX_BYTES));
}

export function classifyRcTelemetryId(id: number): 'GL' | 'TC' | 'unbekannt' {
  if ((id >= 90 && id <= 101) || id === 82 || id === 85 || id === 103 || id === 105) return 'GL';
  if (
    (id >= 63 && id <= 72) ||
    (id >= 80 && id <= 87) ||
    [3, 5, 9, 11, 12, 19, 20, 21, 23, 24, 26, 27, 29, 30, 31, 33, 41, 43, 44, 45, 46, 51].includes(id)
  ) {
    return 'TC';
  }
  return 'unbekannt';
}

function commandListFromFlags(profile: ProfileId, flags: number): string[] {
  const out: string[] = [];
  const add = (bit: number, label: string) => {
    if (flags & bit) out.push(label);
  };
  if (profile === 'rc-fpv-gl' || profile === 'rcfpv-pro') {
    if (flags & 1) out.push('Start/Landung (gleicher Befehl)');
    add(2, 'Motorstopp');
    add(4, 'Kalibrieren');
    add(8, 'Flip');
    return out;
  }
  add(1, 'Start');
  add(2, 'Landung');
  add(4, 'Motorstopp');
  add(8, 'Flip');
  add(16, 'Headless');
  add(32, 'Sperren');
  add(64, 'Entsperren');
  add(128, 'Kalibrieren');
  return out;
}

function describeAxes(values: number[], flags: number, profile: ProfileId, headless: number): string {
  const commands = commandListFromFlags(profile, flags | (headless ? 16 : 0));
  const command = commands.length > 0 ? commands.join(' + ') : 'Steuerwerte';
  return `Rollen=${values[0]} Neigen=${values[1]} Höhe=${values[2]} Drehen=${values[3]} · ${command}`;
}

/** Beschreibt ein Steuerpaket. Gibt null zurück, wenn Aufbau oder Prüfsumme nicht passen. */
export function describeControlPacket(profile: ProfileId, bytes: Uint8Array): string | null {
  if (profile === 'rc-fpv-tc') {
    if (bytes.length !== 9 || bytes[0] !== 0x03 || bytes[1] !== 0x66 || bytes[8] !== 0x99) return null;
    if (bytes[7] !== xor(bytes, 2, 6)) return null;
    return describeAxes(Array.from(bytes.slice(2, 6)), bytes[6], profile, 0);
  }
  if (profile === 'rc-fpv-gl') {
    if (bytes.length !== 21 || bytes[0] !== 0x03 || bytes[1] !== 0x66 || bytes[2] !== 0x14 || bytes[20] !== 0x99) return null;
    if (bytes[19] !== xor(bytes, 3, 8)) return null;
    for (let i = 9; i < 19; i++) if (bytes[i] !== 0) return null;
    return describeAxes(Array.from(bytes.slice(3, 7)), bytes[7], profile, bytes[8]);
  }
  if (profile === 'rcfpv-pro') {
    if (bytes.length !== 26 || bytes[24] !== 0x99) return null;
    const header = [0xcc, 0x5a, 0x01, 0x83, 0x15, 0x66, 0x14];
    for (let i = 0; i < header.length; i++) if (bytes[i] !== header[i]) return null;
    if (bytes[23] !== xor(bytes, 7, 12) || bytes[25] !== xor(bytes, 2, 24)) return null;
    for (let i = 13; i < 23; i++) if (bytes[i] !== 0) return null;
    return describeAxes(Array.from(bytes.slice(7, 11)), bytes[11], profile, bytes[12]);
  }
  if (bytes.length !== 8 || bytes[0] !== 0x66 || bytes[7] !== 0x99) return null;
  const flags = bytes[5];
  if (profile === 'wifi-cam-alt') {
    const expected = xor(bytes, 1, 5);
    const checksum = expected === 0x66 || expected === 0x99 ? expected + 1 : expected;
    if (bytes[6] !== checksum) return null;
  } else if (bytes[6] !== xor(bytes, 1, 4)) {
    return null;
  }
  return describeAxes(Array.from(bytes.slice(1, 5)), flags, profile, flags & 16);
}

function sameBytes(bytes: Uint8Array, expected: number[]): boolean {
  return bytes.length === expected.length && expected.every((value, index) => bytes[index] === value);
}

/** Erstellt eine verständliche Beschreibung für die Paketdiagnose. */
export function describePacket(profile: ProfileId, channel: LinkChannel, dir: JournalDir, hexText: string): string {
  const bytes = parseHex(hexText);
  if (bytes.length === 0) return 'Leeres Paket';
  if (dir === 'rx' && channel === 'video') {
    return `Videopaket (${bytes.length < 64 ? bytes.length : '≥64'} B)`;
  }
  if (profile === 'rc-fpv-tc' || profile === 'rc-fpv-gl') {
    if (dir === 'tx' && sameBytes(bytes, [0x01, 0x01])) return 'Heartbeat / Steuermodus öffnen';
    if (dir === 'tx' && sameBytes(bytes, [0x08, 0x01])) return 'Steuermodus verlassen';
    if (dir === 'tx' && sameBytes(bytes, [0x06, 0x01])) return 'Kamerawahl 1';
    if (dir === 'tx' && sameBytes(bytes, [0x06, 0x02])) return 'Kamerawahl 2';
    const control = describeControlPacket(profile, bytes);
    if (control) return `Steuerpaket · ${control}`;
    if (dir === 'rx' && channel === 'control') {
      const id = bytes[0];
      return `Antwort-ID ${id} · Modellkennung ${classifyRcTelemetryId(id)} · ${bytes.length} B`;
    }
    return `Daten (${bytes.length} B)`;
  }
  if (profile === 'rcfpv-pro') {
    if (sameBytes(bytes, [0xcc, 0x5a, 0x01, 0x82, 0x02, 0x36, 0xb7])) return 'Handshake / Video öffnen';
    const control = describeControlPacket(profile, bytes);
    if (control) return `Steuerpaket · ${control}`;
    return `Daten (${bytes.length} B)`;
  }
  if (sameBytes(bytes, [0x42, 0x76])) return 'Video öffnen (Handshake)';
  if (sameBytes(bytes, [0x42, 0x77])) return 'Video schließen';
  if (sameBytes(bytes, [0xaa, 0x80, 0x80, 0, 0x80, 0, 0x80, 0x55])) return 'Keepalive';
  const control = describeControlPacket(profile, bytes);
  if (control) return `Steuerpaket · ${control}`;
  return `Daten (${bytes.length} B)`;
}

function validTarget(target: LinkTarget): void {
  if (!/^[a-zA-Z0-9.:-]+$/.test(target.host.trim())) throw new Error('Ungültige Zieladresse.');
  for (const port of [target.controlPort, target.videoPort]) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Ungültiger Port (1–65535).');
  }
}

class DrohnenPilotLink {
  private snapshot: LinkSnapshot = {
    status: 'disconnected',
    error: null,
    profile: null,
    target: null,
    local: { controlPort: null, videoPort: null },
    entries: [],
    stats: { tx: 0, rx: 0, rxBytes: 0, videoPackets: 0 },
    telemetry: null,
  };
  private listeners = new Set<() => void>();
  private nextId = 1;
  private removeBatch: (() => void) | null = null;
  private androidHandle: { remove: () => Promise<void> } | null = null;
  private connectToken: object | null = null;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): LinkSnapshot => this.snapshot;

  private set(patch: Partial<LinkSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  private append(entries: JournalEntry[]): void {
    if (entries.length === 0) return;
    this.set({ entries: [...this.snapshot.entries, ...entries].slice(-MAX_ENTRIES) });
  }

  private systemEntry(description: string, profile: ProfileId | null = this.snapshot.profile): void {
    const entry: JournalEntry = {
      id: this.nextId++,
      time: Date.now(),
      dir: 'sys',
      channel: 'system',
      local: '',
      remote: '',
      hex: '',
      length: 0,
      truncated: false,
      description,
      profile,
      source: 'system',
    };
    this.append([entry]);
  }

  simulate(profile: ProfileId, command: DroneCommand | undefined, axes: Axes, headless: boolean, commandLabel: string): void {
    const packet = encodePacket(profile, axes, command, headless);
    const hexText = formatHex(packet);
    const entry: JournalEntry = {
      id: this.nextId++,
      time: Date.now(),
      dir: 'sim',
      channel: 'control',
      local: '',
      remote: '',
      hex: hexText,
      length: packet.length,
      truncated: false,
      description: `${commandLabel} (Simulation) · ${describePacket(profile, 'control', 'sim', hexText)}`,
      profile,
      source: 'simulation',
    };
    this.append([entry]);
  }

  private handleBatch = (batch: RawUdpEntry[]): void => {
    if (!Array.isArray(batch) || batch.length === 0) return;
    const profile = this.snapshot.profile;
    if (!profile) return;
    const mapped: JournalEntry[] = [];
    let tx = 0;
    let rx = 0;
    let rxBytes = 0;
    let videoPackets = 0;
    let telemetry = this.snapshot.telemetry;
    for (const raw of batch) {
      if (!raw || typeof raw.hex !== 'string') continue;
      if (raw.dir === 'sys') {
        mapped.push({
          id: this.nextId++,
          time: raw.time || Date.now(),
          dir: 'sys',
          channel: 'system',
          local: raw.local ?? '',
          remote: raw.remote ?? '',
          hex: '',
          length: 0,
          truncated: false,
          description: raw.note || 'Hinweis der Verbindung',
          profile,
          source: 'system',
        });
        continue;
      }
      const dir: JournalDir = raw.dir === 'rx' ? 'rx' : 'tx';
      const channel: LinkChannel = raw.channel === 'video' ? 'video' : 'control';
      if (dir === 'tx') tx++;
      if (dir === 'rx') {
        rx++;
        rxBytes += raw.length || 0;
        if (channel === 'video') videoPackets++;
        if (channel === 'control' && (profile === 'rc-fpv-tc' || profile === 'rc-fpv-gl')) {
          const first = parseHex(raw.hex)[0];
          if (first !== undefined) {
            telemetry = {
              id: first,
              label: classifyRcTelemetryId(first),
              hex: raw.hex,
              at: raw.time || Date.now(),
            };
          }
        }
      }
      mapped.push({
        id: this.nextId++,
        time: raw.time || Date.now(),
        dir,
        channel,
        local: raw.local ?? '',
        remote: raw.remote ?? '',
        hex: raw.hex,
        length: raw.length || 0,
        truncated: Boolean(raw.truncated),
        description: describePacket(profile, channel, dir, raw.hex),
        profile,
        source: 'live',
      });
    }
    if (mapped.length === 0) return;
    const stats = this.snapshot.stats;
    this.set({
      entries: [...this.snapshot.entries, ...mapped].slice(-MAX_ENTRIES),
      stats: {
        tx: stats.tx + tx,
        rx: stats.rx + rx,
        rxBytes: stats.rxBytes + rxBytes,
        videoPackets: stats.videoPackets + videoPackets,
      },
      telemetry,
    });
  };

  private async attachListener(kind: 'windows' | 'android', token: object): Promise<void> {
    this.removeBatch = null;
    this.androidHandle = null;
    if (kind === 'windows') {
      const api = window.kernDroneUdp!;
      api.onBatch((batch) => {
        if (token === this.connectToken) this.handleBatch(batch);
      });
      this.removeBatch = () => api.offBatch();
      return;
    }
    const handle = await DroneUdpPlugin.addListener('packet', (data) => {
      if (token === this.connectToken) this.handleBatch(data?.entries ?? []);
    });
    this.androidHandle = handle;
  }

  private detachListener(): void {
    if (this.removeBatch) {
      this.removeBatch();
      this.removeBatch = null;
    }
    if (this.androidHandle) {
      const handle = this.androidHandle;
      this.androidHandle = null;
      void handle.remove().catch(() => undefined);
    }
  }

  async connect(options: ConnectOptions): Promise<void> {
    if (this.snapshot.status === 'connected' || this.snapshot.status === 'connecting') {
      throw new Error('Es besteht bereits eine WLAN-Verbindung.');
    }
    const kind = nativeUdpKind();
    if (!kind) {
      throw new Error('Direkte WLAN-Verbindungen sind nur in der Android- und Windows-App verfügbar. Im Browser bleibt nur die Simulation.');
    }
    const target: LinkTarget = {
      host: options.host.trim(),
      controlPort: options.controlPort,
      videoPort: options.videoPort,
    };
    validTarget(target);
    const token = {};
    this.connectToken = token;
    this.set({
      status: 'connecting',
      error: null,
      profile: options.profile,
      target,
      telemetry: null,
      stats: { tx: 0, rx: 0, rxBytes: 0, videoPackets: 0 },
    });
    try {
      await this.attachListener(kind, token);
      if (token !== this.connectToken) throw new Error('Verbindung abgebrochen.');
      const result =
        kind === 'windows'
          ? await window.kernDroneUdp!.start({ host: target.host, profile: options.profile, controlPort: target.controlPort, videoPort: target.videoPort })
          : await DroneUdpPlugin.start({ host: target.host, profile: options.profile, controlPort: target.controlPort, videoPort: target.videoPort });
      if (token !== this.connectToken) throw new Error('Verbindung abgebrochen.');
      this.set({
        status: 'connected',
        local: { controlPort: result.localControlPort ?? null, videoPort: result.localVideoPort ?? null },
      });
      this.systemEntry(`WLAN-Verbindung geöffnet: ${target.host} · Steuerport ${target.controlPort} · Videoport ${target.videoPort}. Getrennt von der Chameleon-Bridge.`);
    } catch (error) {
      if (token === this.connectToken) {
        this.detachListener();
        this.connectToken = null;
        const message = error instanceof Error ? error.message : String(error);
        this.set({ status: 'error', error: message, local: { controlPort: null, videoPort: null } });
        this.systemEntry(`WLAN-Verbindung fehlgeschlagen: ${message}`);
      }
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  async send(bytes: Uint8Array): Promise<void> {
    if (this.snapshot.status !== 'connected') throw new Error('Keine WLAN-Verbindung.');
    const kind = nativeUdpKind();
    if (!kind) throw new Error('Keine native WLAN-Verbindung verfügbar.');
    const hexText = formatHex(bytes);
    try {
      if (kind === 'windows') await window.kernDroneUdp!.send(hexText);
      else await DroneUdpPlugin.send({ hex: hexText });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.systemEntry(`Senden fehlgeschlagen: ${message}`);
      throw new Error(message);
    }
  }

  async disconnect(): Promise<void> {
    const wasActive = this.snapshot.status === 'connected' || this.snapshot.status === 'connecting';
    this.connectToken = null;
    const kind = nativeUdpKind();
    try {
      if (kind === 'windows') await window.kernDroneUdp!.stop();
      else if (kind === 'android') await DroneUdpPlugin.stop();
    } catch {
      // Ein bereits geschlossener Socket ist kein Fehler.
    }
    this.detachListener();
    this.set({ status: 'disconnected', error: null, local: { controlPort: null, videoPort: null } });
    if (wasActive) {
      this.systemEntry('WLAN-Verbindung getrennt.');
    }
  }

  clearEntries(): void {
    this.set({ entries: [] });
  }

  /** Setzt einen lokalen Fehlerzustand, z. B. wenn die Verbindung ohne Zutun endet. */
  reset(): void {
    this.connectToken = null;
    this.detachListener();
    this.set({ status: 'disconnected', error: null, local: { controlPort: null, videoPort: null } });
  }
}

export const drohnenPilotLink = new DrohnenPilotLink();

export function useDrohnenPilotLink(): LinkSnapshot {
  return useSyncExternalStore(drohnenPilotLink.subscribe, drohnenPilotLink.getSnapshot, drohnenPilotLink.getSnapshot);
}

export function profileDefaults(profileId: ProfileId): LinkTarget {
  const profile = PROFILES.find((item) => item.id === profileId) ?? PROFILES[0];
  return { host: profile.host, controlPort: profile.controlPort, videoPort: profile.videoPort };
}
