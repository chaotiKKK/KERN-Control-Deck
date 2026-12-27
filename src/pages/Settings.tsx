import { useMemo, useRef, useState } from 'react';
import {
  Check,
  Database,
  Download,
  FileJson,
  Info,
  Palette,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { Accent } from '../types';
import { useStore } from '../lib/store';
import { runtimeLabel } from '../lib/platform';
import { downloadText, prettyJson } from '../lib/utils';
import { ConfirmDialog, Field, InlineNote, PageHeader, Switch } from '../components/ui';

const ACCENTS: { id: Accent; label: string; color: string }[] = [
  { id: 'lime', label: 'Limette', color: '#c9f43d' },
  { id: 'cyan', label: 'Cyan', color: '#5ad8ff' },
  { id: 'amber', label: 'Bernstein', color: '#ffb454' },
  { id: 'violet', label: 'Violett', color: '#b3a4ff' },
];

const PAGE_LABELS: { value: string; label: string }[] = [
  { value: 'dashboard', label: 'Übersicht' },
  { value: 'flight', label: 'Flugstudio' },
  { value: 'devices', label: 'Geräte' },
  { value: 'automations', label: 'Automationen' },
  { value: 'plugins', label: 'Plugins' },
  { value: 'connections', label: 'Verbindungen' },
  { value: 'events', label: 'Ereignisse' },
];

export function Settings() {
  const { state, updateSettings, exportState, importState, resetDemo, addEvent, notify } = useStore();
  const [confirmReset, setConfirmReset] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const settings = state.settings;

  const storageSize = useMemo(() => {
    try {
      const bytes = new Blob([JSON.stringify(state)]).size;
      return bytes > 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
    } catch {
      return '–';
    }
  }, [state]);

  const doExport = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadText(`kern-backup-${stamp}.json`, exportState());
    addEvent('system', 'info', 'Backup exportiert', `Datei kern-backup-${stamp}.json mit ${state.devices.length} Geräten.`);
    notify('Backup wurde heruntergeladen.', 'success');
  };

  const doImport = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const raw = JSON.parse(String(reader.result ?? ''));
        importState(raw);
        notify('Backup importiert. Alle Daten wurden übernommen.', 'success');
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Die Datei konnte nicht gelesen werden.';
        notify(`Import fehlgeschlagen: ${msg}`, 'error');
      }
    };
    reader.onerror = () => notify('Die Datei konnte nicht gelesen werden.', 'error');
    reader.readAsText(file);
  };

  return (
    <div className="page settings-page">
      <PageHeader
        eyebrow="Konfiguration"
        title="Einstellungen"
        description="Darstellung, Einheiten und Datenverwaltung. Alle Änderungen wirken sofort und bleiben lokal in deinem Browser."
      />

      <div className="settings-layout">
        <div className="settings-col">
          <section className="panel settings-card">
            <header className="settings-head">
              <span className="settings-icon"><Palette size={19} /></span>
              <div>
                <h2>Darstellung</h2>
                <p>Akzentfarbe, Bewegung und Startseite.</p>
              </div>
            </header>

            <div className="setting-block">
              <span className="field-label">Akzentfarbe</span>
              <div className="accent-options" role="group" aria-label="Akzentfarbe wählen">
                {ACCENTS.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    className={`accent-option ${settings.accent === a.id ? 'is-active' : ''}`}
                    onClick={() => updateSettings({ accent: a.id })}
                    aria-pressed={settings.accent === a.id}
                  >
                    <span className="accent-dot" style={{ background: a.color }} />
                    <span>{a.label}</span>
                    {settings.accent === a.id && <Check size={14} />}
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row setting-toggle">
              <div>
                <strong>Bewegung reduzieren</strong>
                <span>Schaltet Animationen und rotierende Propeller weitgehend ab.</span>
              </div>
              <Switch checked={settings.reduceMotion} onChange={(v) => updateSettings({ reduceMotion: v })} label="Bewegung reduzieren" />
            </div>

            <Field label="Startseite" hint="Diese Seite öffnet KERN beim nächsten Start.">
              <select className="input select" value={settings.startPage} onChange={(e) => updateSettings({ startPage: e.target.value as typeof settings.startPage })}>
                {PAGE_LABELS.map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
            </Field>
          </section>

          <section className="panel settings-card">
            <header className="settings-head">
              <span className="settings-icon tone-cyan"><ShieldCheck size={19} /></span>
              <div>
                <h2>Allgemein & Sicherheit</h2>
                <p>Einheiten und Schutz vor versehentlichem Löschen.</p>
              </div>
            </header>

            <div className="setting-block">
              <span className="field-label">Temperatur-Einheit</span>
              <div className="segmented">
                <button type="button" className={settings.temperatureUnit === 'C' ? 'is-active' : ''} onClick={() => updateSettings({ temperatureUnit: 'C' })}>
                  Celsius (°C)
                </button>
                <button type="button" className={settings.temperatureUnit === 'F' ? 'is-active' : ''} onClick={() => updateSettings({ temperatureUnit: 'F' })}>
                  Fahrenheit (°F)
                </button>
              </div>
              <p className="field-hint">Gilt für Anzeige und Schwellwerte von Temperatur-Automationen.</p>
            </div>

            <div className="setting-row setting-toggle">
              <div>
                <strong>Bestätigung vor kritischen Aktionen</strong>
                <span>Nachfrage beim Löschen von Geräten, Automationen, Plugins und Protokoll.</span>
              </div>
              <Switch checked={settings.confirmCritical} onChange={(v) => updateSettings({ confirmCritical: v })} label="Bestätigung vor kritischen Aktionen" />
            </div>

            <InlineNote>
              Die Scharfschaltung der Drohne ist ein zusätzlicher Schutz und wird separat in den Einstellungen des Drohnen-Plugins verwaltet.
            </InlineNote>
          </section>
        </div>

        <div className="settings-col">
          <section className="panel settings-card">
            <header className="settings-head">
              <span className="settings-icon tone-warn"><Database size={19} /></span>
              <div>
                <h2>Daten & Speicher</h2>
                <p>Backups, Umzug und Zurücksetzen.</p>
              </div>
            </header>

            <div className="storage-box">
              <div>
                <span className="mono">localStorage · kern.control-deck.v1</span>
                <strong>{storageSize}</strong>
              </div>
              <div className="storage-stats">
                <span>{state.devices.length} Geräte</span>
                <span>{state.automations.length} Automationen</span>
                <span>{state.events.length} Ereignisse</span>
                <span>{state.customPlugins.length} {state.customPlugins.length === 1 ? 'eigenes Plugin' : 'eigene Plugins'}</span>
              </div>
            </div>

            <div className="data-actions">
              <button type="button" className="btn" onClick={doExport}>
                <Download size={16} /> Backup exportieren
              </button>
              <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
                <Upload size={16} /> Backup importieren
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                className="visually-hidden"
                onChange={(e) => {
                  doImport(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>
            <p className="field-hint">
              Das Backup enthält Geräte, Konfigurationen, Automationen, Plugin-Einstellungen, eigene Plugins, Ereignisse und Einstellungen. HTTP-Header wie API-Tokens liegen im lokalen Speicher im Klartext und sind im Backup enthalten – teile Backups nur mit vertrauenswürdigen Personen.
            </p>

            <div className="danger-zone">
              <h4>Demo-Daten zurücksetzen</h4>
              <p>Setzt KERN auf den Ausgangszustand zurück: Chameleon-Drohne, Smart-Home-Demo, drei Automationen und vier Plugins. Eigene Geräte und Plugins gehen verloren.</p>
              <button type="button" className="btn danger" onClick={() => setConfirmReset(true)}>
                <RotateCcw size={15} /> Demo-Daten zurücksetzen
              </button>
            </div>
          </section>

          <section className="panel settings-card about-card">
            <header className="settings-head">
              <span className="settings-icon tone-violet"><Info size={19} /></span>
              <div>
                <h2>Über KERN</h2>
                <p>Version 1.0.0 · Lokales Control Deck</p>
              </div>
            </header>
            <p className="about-text">
              KERN ist ein lokales Steuerungs-, Konfigurations- und Plugin-Cockpit. Es bündelt Geräte, Automationen, Verbindungen und das Flugstudio für die Chameleon RC Drohne (Smyths Toys Ref. 234407) in einer Oberfläche – im Browser, als Android-APK und als Windows-App.
            </p>
            <div className="about-chips">
              <span><FileJson size={13} /> Plugin-Manifeste</span>
              <span><ShieldCheck size={13} /> Daten bleiben lokal</span>
              <span><Database size={13} /> Kein Server nötig</span>
            </div>
            <pre className="code-block about-snippet">{prettyJson({
              app: 'KERN Control Deck',
              version: '1.0.0',
              runtime: runtimeLabel(),
              storage: 'localStorage',
              platforms: ['browser', 'android-apk', 'windows-desktop'],
              transport: ['simulator', 'usb-serial', 'ble-uart', 'wlan-websocket', 'http'],
            })}</pre>
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={confirmReset}
        title="Demo-Daten zurücksetzen?"
        text="Alle eigenen Geräte, Automationen, importierten Plugins und Ereignisse werden gelöscht und durch die Demo-Daten ersetzt. Exportiere vorher ein Backup, wenn du sie behalten möchtest."
        confirmLabel="Alles zurücksetzen"
        danger
        onClose={() => setConfirmReset(false)}
        onConfirm={() => {
          resetDemo();
          notify('Demo-Daten wurden zurückgesetzt.', 'success');
        }}
      />
    </div>
  );
}
