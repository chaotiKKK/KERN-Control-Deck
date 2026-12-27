import { useSyncExternalStore } from 'react';

export type RecorderKind = 'command' | 'mode' | 'connection' | 'error' | 'system';
export type RecorderLevel = 'info' | 'success' | 'warn' | 'error';

export interface RecorderEntry {
  id: string;
  ts: number;
  kind: RecorderKind;
  level: RecorderLevel;
  title: string;
  detail?: string;
}

export type RecorderFilter = 'all' | RecorderKind;

const RECORDER_STORAGE_KEY = 'kern.flight-recorder.v1';
export const RECORDER_MAX_ENTRIES = 300;

const RECORDER_KINDS: RecorderKind[] = ['command', 'mode', 'connection', 'error', 'system'];

export const RECORDER_KIND_LABEL: Record<RecorderKind, string> = {
  command: 'Befehl',
  mode: 'Modus',
  connection: 'Verbindung',
  error: 'Fehler',
  system: 'System',
};

const LEVELS: RecorderLevel[] = ['info', 'success', 'warn', 'error'];

function isRecorderEntry(value: unknown): value is RecorderEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<RecorderEntry>;
  return (
    typeof entry.id === 'string' &&
    typeof entry.ts === 'number' &&
    Number.isFinite(entry.ts) &&
    typeof entry.title === 'string' &&
    RECORDER_KINDS.includes(entry.kind as RecorderKind) &&
    LEVELS.includes(entry.level as RecorderLevel) &&
    (entry.detail === undefined || typeof entry.detail === 'string')
  );
}

function loadEntries(): RecorderEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RECORDER_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { entries?: unknown }).entries)
        ? (parsed as { entries: unknown[] }).entries
        : [];
    return list
      .filter(isRecorderEntry)
      .sort((a, b) => b.ts - a.ts)
      .slice(0, RECORDER_MAX_ENTRIES);
  } catch {
    return [];
  }
}

class FlightRecorder {
  private entries: RecorderEntry[] = loadEntries();
  private listeners = new Set<() => void>();
  private sequence = 0;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): RecorderEntry[] => this.entries;

  getEntries(): RecorderEntry[] {
    return this.entries;
  }

  record(kind: RecorderKind, level: RecorderLevel, title: string, detail?: string): RecorderEntry {
    const entry: RecorderEntry = {
      id: `rec-${Date.now().toString(36)}-${(++this.sequence).toString(36)}`,
      ts: Date.now(),
      kind,
      level,
      title: title.trim().slice(0, 160) || 'Eintrag',
      ...(detail && detail.trim() ? { detail: detail.trim().slice(0, 700) } : {}),
    };
    this.entries = [entry, ...this.entries].slice(0, RECORDER_MAX_ENTRIES);
    this.persist();
    this.emit();
    return entry;
  }

  clear(): void {
    this.entries = [];
    this.persist();
    this.emit();
  }

  private persist(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(RECORDER_STORAGE_KEY, JSON.stringify(this.entries));
    } catch {
      // Storage can be full or blocked (private mode). The in-memory list still works.
    }
  }

  private emit(): void {
    this.listeners.forEach((listener) => listener());
  }
}

export const flightRecorder = new FlightRecorder();

export function useFlightRecorder(): RecorderEntry[] {
  return useSyncExternalStore(flightRecorder.subscribe, flightRecorder.getSnapshot, flightRecorder.getSnapshot);
}

export interface RecorderExportMeta {
  mode?: string;
  transport?: string;
  bridgeConnected?: boolean;
  bridgeStatus?: string;
  device?: string;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function recorderFilename(ext: 'json' | 'txt', now = new Date()): string {
  const date = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const time = `${pad2(now.getHours())}${pad2(now.getMinutes())}`;
  return `schwarzer-kasten-${date}-${time}.${ext}`;
}

export function formatRecorderTime(ts: number, now = new Date()): string {
  const date = new Date(ts);
  const sameDay =
    date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  return sameDay ? time : `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}. ${time}`;
}

export function formatRecorderFullTime(ts: number): string {
  const date = new Date(ts);
  return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.${date.getFullYear()} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export function recorderToJson(entries: RecorderEntry[], meta: RecorderExportMeta = {}, now = new Date()): string {
  return JSON.stringify(
    {
      app: 'KERN Control Deck',
      box: 'schwarzer-kasten',
      exportedAt: now.toISOString(),
      meta,
      count: entries.length,
      entries: entries.map((entry) => ({
        time: new Date(entry.ts).toISOString(),
        timestamp: entry.ts,
        kind: entry.kind,
        kindLabel: RECORDER_KIND_LABEL[entry.kind],
        level: entry.level,
        title: entry.title,
        ...(entry.detail ? { detail: entry.detail } : {}),
      })),
    },
    null,
    2,
  );
}

export function recorderToText(entries: RecorderEntry[], meta: RecorderExportMeta = {}, now = new Date()): string {
  const lines: string[] = [
    'KERN Control Deck – Schwarzer Kasten',
    `Exportiert: ${formatRecorderFullTime(now.getTime())}`,
  ];
  if (meta.device) lines.push(`Drohne: ${meta.device}`);
  if (meta.mode) lines.push(`Steuerquelle: ${meta.mode}`);
  if (meta.transport) lines.push(`Bridge-Weg: ${meta.transport}`);
  if (typeof meta.bridgeConnected === 'boolean') lines.push(`Bridge verbunden: ${meta.bridgeConnected ? 'ja' : 'nein'}`);
  lines.push(`Einträge: ${entries.length}`, '');
  if (entries.length === 0) {
    lines.push('Keine Einträge vorhanden.');
  } else {
    for (const entry of entries) {
      const detail = entry.detail ? ` – ${entry.detail}` : '';
      lines.push(
        `[${formatRecorderFullTime(entry.ts)}] ${RECORDER_KIND_LABEL[entry.kind].toUpperCase()} · ${entry.title}${detail}`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}
