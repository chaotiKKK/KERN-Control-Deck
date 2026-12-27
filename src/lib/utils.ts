export function uid(prefix = 'id'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function formatClock(ts: number | Date): string {
  const d = typeof ts === 'number' ? new Date(ts) : ts;
  return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

export function formatClockSeconds(ts: number | Date): string {
  const d = typeof ts === 'number' ? new Date(ts) : ts;
  return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatDateLong(d: Date): string {
  return d.toLocaleDateString('de-DE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

export function formatDateShort(d: Date): string {
  return d.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
}

export function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function relativeTime(ts: number, now = Date.now()): string {
  const diff = Math.max(0, now - ts);
  const sec = Math.round(diff / 1000);
  if (sec < 10) return 'gerade eben';
  if (sec < 60) return `vor ${sec} Sek.`;
  const min = Math.round(sec / 60);
  if (min < 60) return `vor ${min} Min.`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `vor ${hours} Std.`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'gestern';
  return `vor ${days} Tagen`;
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function formatTemp(celsius: number, unit: 'C' | 'F'): string {
  if (!Number.isFinite(celsius)) return '–';
  if (unit === 'F') return `${(celsius * 9 / 5 + 32).toFixed(1)} °F`;
  return `${celsius.toFixed(1)} °C`;
}

export function tempValue(celsius: number, unit: 'C' | 'F'): number {
  return unit === 'F' ? celsius * 9 / 5 + 32 : celsius;
}

export function metricLabel(metric: string): string {
  const labels: Record<string, string> = {
    temperature: 'Temperatur',
    humidity: 'Luftfeuchte',
    battery: 'Akku',
    brightness: 'Helligkeit',
    powerDraw: 'Leistung',
  };
  return labels[metric] ?? metric;
}

export function metricUnit(metric: string, unit: 'C' | 'F' = 'C'): string {
  switch (metric) {
    case 'temperature':
      return unit === 'F' ? '°F' : '°C';
    case 'humidity':
      return '%';
    case 'battery':
      return '%';
    case 'brightness':
      return '%';
    case 'powerDraw':
      return 'W';
    default:
      return '';
  }
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = Number.parseInt(full || 'c9f43d', 16);
  if (Number.isNaN(num)) return `rgba(201, 244, 61, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function downloadText(filename: string, text: string, mime = 'application/json'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function prettyJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function friendlyError(error: unknown, fallback = 'Unbekannter Fehler'): string {
  if (!error) return fallback;
  if (typeof error === 'string') return error;
  const err = error as { name?: string; message?: string };
  const name = err.name ?? '';
  const msg = err.message ?? '';
  if (name === 'NotFoundError' && /port|device|chooser/i.test(msg)) {
    return 'Auswahl abgebrochen – kein Gerät ausgewählt.';
  }
  if (name === 'NotFoundError') return 'Kein passendes Gerät gefunden.';
  if (name === 'SecurityError' || name === 'NotAllowedError') {
    return 'Zugriff verweigert. Bitte Berechtigung erteilen und erneut versuchen.';
  }
  if (name === 'NetworkError') {
    return 'Verbindung fehlgeschlagen. Gerät getrennt oder nicht erreichbar.';
  }
  if (name === 'InvalidStateError') return 'Das Gerät ist bereits verbunden oder geöffnet.';
  if (name === 'NotSupportedError') {
    return 'Dieser Browser unterstützt die Funktion nicht. Bitte Chrome oder Edge auf localhost bzw. HTTPS nutzen.';
  }
  if (/Failed to fetch|NetworkError|load failed/i.test(msg)) {
    return 'Netzwerkfehler oder CORS-Blockade. Prüfe URL und erlaube Cross-Origin-Zugriff.';
  }
  if (/dictionary/i.test(msg)) return 'Ungültiges JSON in den Einstellungen.';
  return msg || fallback;
}

export function normalizeHexColor(input: string, fallback = '#c9f43d'): string {
  const v = input.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(v)) return v.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(v)) {
    return `#${v.slice(1).split('').map((c) => c + c).join('')}`.toLowerCase();
  }
  return fallback;
}
