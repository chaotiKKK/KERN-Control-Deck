import { useEffect, useState } from 'react';
import { InlineNote, PageHeader, StatusDot } from '../components/ui';
import { encodePacket, PROFILES, type ProfileId } from '../lib/drohnenPilotProtocol';
import {
  drohnenPilotLink,
  isNativeUdpSupported,
  nativeUdpKind,
  profileDefaults,
  useDrohnenPilotLink,
  type JournalEntry,
} from '../lib/drohnenPilotLink';
import { isNativeAndroid } from '../lib/platform';
import { downloadText, friendlyError } from '../lib/utils';

type Command = 'takeoff' | 'land' | 'stop' | 'calibrate' | 'unlock' | 'lock' | 'flip' | null;
type Axes = { roll: number; pitch: number; throttle: number; yaw: number };

const NEUTRAL: Axes = { roll: 128, pitch: 128, throttle: 128, yaw: 128 };
const AXES: { id: keyof Axes; label: string }[] = [
  { id: 'roll', label: 'Rollen' },
  { id: 'pitch', label: 'Neigen' },
  { id: 'throttle', label: 'Höhe' },
  { id: 'yaw', label: 'Drehen' },
];
const COMMANDS: { id: Command; label: string }[] = [
  { id: null, label: 'Steuerwerte' },
  { id: 'takeoff', label: 'Start' },
  { id: 'land', label: 'Landung' },
  { id: 'stop', label: 'Motorstopp' },
  { id: 'calibrate', label: 'Kalibrieren' },
  { id: 'unlock', label: 'Entsperren' },
  { id: 'lock', label: 'Sperren' },
  { id: 'flip', label: 'Flip' },
];

const DIR_LABEL: Record<JournalEntry['dir'], string> = { tx: 'TX', rx: 'RX', sim: 'SIM', sys: 'SYS' };
const CHANNEL_LABEL: Record<JournalEntry['channel'], string> = { control: 'Steuer', video: 'Video', system: 'System' };
const STATUS_TEXT = { disconnected: 'Getrennt', connecting: 'Verbinde…', connected: 'Verbunden', error: 'Fehler' } as const;

function formatTime(ts: number): string {
  return new Date(ts).toISOString().slice(11, 23);
}

export function DrohnenPilot() {
  const link = useDrohnenPilotLink();
  const [profileId, setProfileId] = useState<ProfileId>(PROFILES[0].id);
  const [axes, setAxes] = useState<Axes>(NEUTRAL);
  const [headless, setHeadless] = useState(false);
  const [host, setHost] = useState(profileDefaults(PROFILES[0].id).host);
  const [controlPort, setControlPort] = useState(profileDefaults(PROFILES[0].id).controlPort);
  const [videoPort, setVideoPort] = useState(profileDefaults(PROFILES[0].id).videoPort);
  const [testStand, setTestStand] = useState(false);
  const [allowSend, setAllowSend] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const profile = PROFILES.find((item) => item.id === profileId) ?? PROFILES[0];
  const nativeKind = nativeUdpKind();
  const supported = isNativeUdpSupported();
  const connected = link.status === 'connected';
  const busy = link.status === 'connecting';

  useEffect(() => {
    if (!connected) setAllowSend(false);
  }, [connected]);

  useEffect(() => {
    return () => {
      void drohnenPilotLink.disconnect();
    };
  }, []);

  const chooseProfile = (next: ProfileId) => {
    setProfileId(next);
    const defaults = profileDefaults(next);
    setHost(testStand ? '127.0.0.1' : defaults.host);
    setControlPort(defaults.controlPort);
    setVideoPort(defaults.videoPort);
  };

  const toggleTestStand = (next: boolean) => {
    setTestStand(next);
    const defaults = profileDefaults(profileId);
    setHost(next ? '127.0.0.1' : defaults.host);
    setControlPort(defaults.controlPort);
    setVideoPort(defaults.videoPort);
  };

  const connect = async () => {
    setLocalError(null);
    try {
      await drohnenPilotLink.connect({ profile: profileId, host, controlPort: Number(controlPort), videoPort: Number(videoPort) });
    } catch (error) {
      setLocalError(friendlyError(error, 'WLAN-Verbindung fehlgeschlagen.'));
    }
  };

  const disconnect = async () => {
    setLocalError(null);
    await drohnenPilotLink.disconnect();
  };

  const runCommand = async (command: Command) => {
    const label = COMMANDS.find((item) => item.id === command)?.label ?? 'Steuerwerte';
    setLocalError(null);
    if (connected) {
      if (!allowSend) return;
      try {
        await drohnenPilotLink.send(encodePacket(profileId, axes, command ?? undefined, headless));
      } catch (error) {
        setLocalError(friendlyError(error, 'Senden fehlgeschlagen.'));
      }
      return;
    }
    drohnenPilotLink.simulate(profileId, command ?? undefined, axes, headless, label);
  };

  const exportCsv = () => {
    const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const lines = link.entries.map((entry) =>
      [
        new Date(entry.time).toISOString(),
        entry.source === 'simulation' ? 'Simulation' : entry.source === 'system' ? 'System' : 'Live',
        DIR_LABEL[entry.dir],
        CHANNEL_LABEL[entry.channel],
        entry.profile ? PROFILES.find((item) => item.id === entry.profile)?.label ?? entry.profile : '',
        entry.description,
        entry.hex,
      ]
        .map(quote)
        .join(','),
    );
    downloadText(
      'drohnenpilot-diagnose.csv',
      ['zeit_utc,quelle,richtung,kanal,profil,bezeichnung,hex', ...lines].join('\r\n'),
      'text/csv;charset=utf-8',
    );
  };

  const errorText = localError ?? link.error;

  return (
    <div className="page">
      <PageHeader
        eyebrow="DrohnenPilot · WLAN"
        title="WLAN-Verbindung & Paketdiagnose"
        description="Fünf WLAN-Profile, getrennte UDP-Verbindung für Android und Windows und lokale Simulation."
      />
      <InlineNote tone="warn">
        <strong>Getrennt von der Chameleon-Bridge:</strong> Diese WLAN-Profile nutzen einen eigenen UDP-Kanal und sind nicht mit der ESP32-Bridge oder der Chameleon verbunden. Ihre Eignung für die Chameleon 234407 ist nicht nachgewiesen. Bei GL und RCFPVPro sind Start und Landung im Paket identisch; ein erneuter Befehl kann auf echter Hardware eine andere Wirkung haben. Ein Motorstopp ist nicht garantiert.
      </InlineNote>

      <section className="panel bridge-card">
        <h2>Profil und Steuerwerte</h2>
        <label className="field">
          <span className="field-label">WLAN-Profil</span>
          <select className="input select" value={profileId} disabled={connected || busy} onChange={(event) => chooseProfile(event.target.value as ProfileId)}>
            {PROFILES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <p className="field-hint">Profilwerte: {profile.host}, Steuerport {profile.controlPort}, Videoport {profile.videoPort}.</p>

        <h3>WLAN-Ziel</h3>
        {!supported && (
          <InlineNote tone="warn">
            {isNativeAndroid()
              ? 'Die Android-App konnte den UDP-Link nicht laden. Bitte die App neu bauen und installieren.'
              : 'Direkte WLAN-Verbindungen per UDP gibt es nur in der Android- und Windows-App. Im Browser werden Pakete nur simuliert.'}
          </InlineNote>
        )}
        <div className="form-grid-2">
          <label className="field">
            <span className="field-label">Zieladresse</span>
            <input className="input mono" value={host} disabled={connected || busy} onChange={(event) => setHost(event.target.value)} spellCheck={false} />
          </label>
          <label className="field">
            <span className="field-label">Steuerport</span>
            <input className="input mono" type="number" min={1} max={65535} value={controlPort} disabled={connected || busy} onChange={(event) => setControlPort(Number(event.target.value))} />
          </label>
          <label className="field">
            <span className="field-label">Videoport</span>
            <input className="input mono" type="number" min={1} max={65535} value={videoPort} disabled={connected || busy} onChange={(event) => setVideoPort(Number(event.target.value))} />
          </label>
        </div>
        <div className="bridge-buttons">
          <label>
            <input type="checkbox" checked={testStand} disabled={connected || busy} onChange={(event) => toggleTestStand(event.target.checked)} /> Lokaler Teststand (127.0.0.1)
          </label>
          {connected || busy ? (
            <button type="button" className="btn" onClick={() => void disconnect()}>
              Trennen
            </button>
          ) : (
            <button type="button" className="btn primary" onClick={() => void connect()} disabled={!supported || busy}>
              WLAN verbinden
            </button>
          )}
          <span className={`chip ${connected ? 'chip-ok' : link.status === 'error' ? 'chip-err' : ''}`}>
            <StatusDot tone={connected ? 'ok' : link.status === 'error' ? 'err' : 'idle'} pulse={connected || busy} />
            {STATUS_TEXT[link.status]}
            {nativeKind ? ` · ${nativeKind === 'windows' ? 'Windows-App' : 'Android-App'}` : ''}
          </span>
        </div>
        <p className="field-hint">
          Der lokale Teststand läuft nur auf dem eigenen Rechner (127.0.0.1). Verbinde ihn erst, wenn er gestartet ist. Für echte Hardware gilt: Adresse und Ports des Profils verwenden und zuerst ohne Steuerbefehle prüfen.
        </p>
        {errorText && <p className="form-error">{errorText}</p>}

        {connected && (
          <>
            <div className="bridge-info-row">
              <span><StatusDot tone="ok" pulse /> {link.target?.host}:{link.target?.controlPort} · Video {link.target?.videoPort}</span>
              <span className="mono">lokal Steuerport {link.local.controlPort ?? '–'} · Videoport {link.local.videoPort ?? '–'}</span>
            </div>
            <div className="metric-grid">
              <div className="metric-tile">
                <span>Gesendet (TX)</span>
                <strong>{link.stats.tx}</strong>
              </div>
              <div className="metric-tile">
                <span>Empfangen (RX)</span>
                <strong>{link.stats.rx}</strong>
              </div>
              <div className="metric-tile">
                <span>RX-Bytes</span>
                <strong>{link.stats.rxBytes}</strong>
              </div>
              <div className="metric-tile">
                <span>Videopakete</span>
                <strong>{link.stats.videoPackets}</strong>
              </div>
            </div>
            {link.telemetry && (
              <p className="field-hint">
                RC-FPV-Antwort: ID {link.telemetry.id} · Modellkennung {link.telemetry.label} · <span className="mono">{link.telemetry.hex}</span>
              </p>
            )}
            <label>
              <input type="checkbox" checked={allowSend} onChange={(event) => setAllowSend(event.target.checked)} /> Steuerpakete an dieses Ziel senden erlauben
            </label>
            {!allowSend && <p className="field-hint">Die Verbindung sendet nur Handshake und Heartbeat. Steuerpakete bleiben gesperrt, bis du das Senden erlaubst.</p>}
          </>
        )}

        <InlineNote tone="warn">
          Bei GL und RCFPVPro sind Start und Landung im Paket identisch. Ein erneuter Befehl kann auf echter Hardware eine andere Wirkung haben. Ein Motorstopp ist nicht garantiert.
        </InlineNote>
        <div className="bridge-controls">
          {AXES.map(({ id, label }) => (
            <label className="field" key={id}>
              <span className="field-label">{label}: {axes[id]}</span>
              <input type="range" min="0" max="255" value={axes[id]} onChange={(event) => setAxes((current) => ({ ...current, [id]: Number(event.target.value) }))} />
            </label>
          ))}
        </div>
        <div className="bridge-buttons">
          <button type="button" className="btn" onClick={() => setAxes({ ...NEUTRAL })}>Achsen zentrieren</button>
          <label><input type="checkbox" checked={headless} onChange={(event) => setHeadless(event.target.checked)} /> Headless-Modus</label>
        </div>
        <h3>{connected ? 'Paket senden' : 'Befehl simulieren'}</h3>
        <p className="field-hint">
          {connected
            ? 'Sendet ein echtes UDP-Paket an das eingestellte Ziel. Die Diagnose zeigt TX und RX.'
            : 'Erstellt nur ein Paket. Es wird nichts gesendet und keine Hardware angesprochen.'}
        </p>
        <div className="bridge-buttons">
          {COMMANDS.map(({ id, label }) => (
            <button
              type="button"
              className="btn"
              key={id ?? 'control'}
              disabled={connected && !allowSend}
              onClick={() => void runCommand(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className="panel bridge-card">
        <div className="panel-head">
          <div><div className="eyebrow">Lokal · Live & Simulation · maximal 1000 Einträge</div><h2>Paketdiagnose</h2></div>
          <div className="bridge-buttons">
            <button type="button" className="btn" onClick={exportCsv} disabled={link.entries.length === 0}>CSV exportieren</button>
            <button type="button" className="btn" onClick={() => drohnenPilotLink.clearEntries()} disabled={link.entries.length === 0}>Leeren</button>
          </div>
        </div>
        <p className="field-hint">TX sind gesendete, RX empfangene Bytes der WLAN-Verbindung. SIM sind nur erzeugte Pakete ohne Netzwerk. Hex wird bei langen Paketen nach 64 Bytes gekürzt.</p>
        <div className="monitor" aria-live="polite">
          <div className="monitor-body">
            {link.entries.length === 0 ? <p>Noch keine Pakete simuliert oder empfangen.</p> : link.entries.map((entry) => (
              <div className={`monitor-line line-${entry.dir}`} key={entry.id}>
                <time>{formatTime(entry.time)}</time>
                <span className="monitor-dir">{DIR_LABEL[entry.dir]}</span>
                <span>{CHANNEL_LABEL[entry.channel]}</span>
                <span>{entry.description}{entry.truncated ? ` · ${entry.length} B` : ''}</span>
                {entry.hex && <span className="mono">{entry.hex}</span>}
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
