import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bluetooth,
  Cable,
  Check,
  CheckCircle2,
  Copy,
  Info,
  Laptop,
  Play,
  PlugZap,
  Radio,
  RefreshCw,
  ShieldAlert,
  Usb,
  Wifi,
  XCircle,
} from 'lucide-react';
import type { PageId } from '../types';
import { findPlugin } from '../data/plugins';
import { useStore } from '../lib/store';
import { isSerialSupported, serialBridge, useSerialBridge } from '../lib/serialBridge';
import { bleUart, isBluetoothSupported, useBleUart } from '../lib/bleUart';
import { wsBridge, useWsBridge } from '../lib/wsBridge';
import {
  DEFAULT_WS_URL,
  TRANSPORT_LONG,
  normalizeBridgeUrl,
  transportFromConfig,
} from '../lib/bridgeProtocol';
import { isNativeAndroid, runtimeLabel } from '../lib/platform';
import { copyText, formatClockSeconds, friendlyError, prettyJson } from '../lib/utils';
import { InlineNote, PageHeader, Spinner, StatusDot } from '../components/ui';

const BRIDGE_PROTOCOL = `# Alle Nachrichten sind JSON, eine Zeile pro Nachricht, 115200 Baud (einstellbar).
# Steuerung wird mit ca. 20 Hz gesendet, solange das Flugstudio offen ist.
# Bridge-Pflicht (Heartbeat): Fehlen ctl/ping länger als 500 ms, muss die Bridge-Firmware
# selbstständig die Motoren stoppen (Gas ganz unten / -1, arm aus). Über eine getrennte Leitung kann KERN nichts senden.
# thr ist vorzeichenbehaftet: +1 = voll steigen, 0 = halten, -1 = voll sinken.
# Disco-Modus: KERN wechselt ctl.led etwa alle 180 ms zwischen 0 und 3 (ohne „Aus“).

→ {"t":"ctl","thr":0.42,"yaw":0,"pitch":0,"roll":-0.1,"spd":2,"headless":false,"armed":true,"seq":128}
    thr    Gas        -1 … 1   (positiv = steigen)
    yaw    Gieren     -1 … 1   (positiv = rechts)
    pitch  Neigen     -1 … 1   (positiv = vorwärts)
    roll   Rollen     -1 … 1   (positiv = rechts)
    spd    Tempo       1 | 2 | 3
    seq    laufende Nummer

→ {"t":"arm","armed":true}
→ {"t":"btn","id":"takeoff"}
→ {"t":"btn","id":"doubleflip"}
→ {"t":"btn","id":"pirouette","direction":1}
→ {"t":"btn","id":"climb","amount":0.4}
    IDs: takeoff, land, led, headless, flip, doubleflip, tripleflip, pirouette,
         climb, descend, return, emergency
    pirouette: direction 1 = rechts, -1 = links (360°)
    climb/descend: amount in Metern (0,1 … 2,5)
    Sprachbefehle im Flugstudio werden auf diese IDs abgebildet, z. B.
    „ein bisschen höher“ → climb, „Doppelsalto“ → doubleflip, „Pirouette“ → pirouette.

← {"t":"tel","battery":83,"altitude":1.4,"rssi":-62}
    Telemetrie von der Bridge: battery (%), altitude (m), rssi (dBm), optional signal

← {"t":"ack","id":"takeoff","ok":true}   # optionale Bestätigung`;

const BRIDGE_PROTOCOL_JSON = {
  transports: {
    serial: { baud: 115200, encoding: 'ndjson', framing: 'newline' },
    ble: { service: '6e400001-b5a3-f393-e0a9-e50e24dcca9e', tx: '6e400002-b5a3-f393-e0a9-e50e24dcca9e', rx: '6e400003-b5a3-f393-e0a9-e50e24dcca9e', encoding: 'ndjson', framing: 'newline' },
    ws: { url: 'ws://192.168.4.1:81', encoding: 'ndjson', framing: 'newline' },
  },
  encoding: 'ndjson',
  controlRateHz: 20,
  heartbeat: {
    required: true,
    timeoutMs: 500,
    note: 'Die Bridge-Firmware muss bei fehlendem ctl/ping selbstständig Gas ganz unten (-1) und arm aus setzen.',
  },
  tx: {
    control: { t: 'ctl', thr: 'number -1..1 (+1 steigen, 0 halten, -1 sinken)', yaw: 'number -1..1', pitch: 'number -1..1', roll: 'number -1..1', spd: '1|2|3', headless: 'boolean', led: '0..7 optional (Disco: 0..3 zyklisch alle ca. 180 ms)', armed: 'boolean', seq: 'integer' },
    arm: { t: 'arm', armed: 'boolean' },
    button: { t: 'btn', id: 'takeoff|land|led|headless|flip|doubleflip|tripleflip|pirouette|climb|descend|return|emergency', direction: 'optional 1|-1 (pirouette)', amount: 'optional meters (climb|descend)' },
    ping: { t: 'ping', ts: 'epoch ms' },
  },
  rx: {
    telemetry: { t: 'tel', battery: '0..100', altitude: 'meters', rssi: 'dBm (negative)', signal: 'optional 0..100' },
  },
};

export function Connections({ onNavigate }: { onNavigate: (page: PageId) => void }) {
  const { state, plugins, addDevice, updateDeviceInfo, updateSettings, addEvent, notify } = useStore();
  const serial = useSerialBridge();
  const ble = useBleUart();
  const ws = useWsBridge();
  const chameleon = plugins.find((p) => p.id === 'chameleon-drone');
  const blePlugin = plugins.find((p) => p.id === 'ble-uart');
  const [baud, setBaud] = useState<number>(Number(chameleon?.values.baud ?? 115200) || 115200);
  const [serialBusy, setSerialBusy] = useState(false);
  const [bleBusy, setBleBusy] = useState(false);
  const [wsBusy, setWsBusy] = useState(false);
  const [wsUrl, setWsUrl] = useState(
    String(state.settings.bridgeUrl || state.devices.find((d) => d.kind === 'drone')?.config.wsUrl || DEFAULT_WS_URL),
  );
  const [copied, setCopied] = useState(false);
  const monitorRef = useRef<HTMLDivElement | null>(null);
  const wsMonitorRef = useRef<HTMLDivElement | null>(null);
  const drones = state.devices.filter((d) => d.kind === 'drone');

  const diagnostics = useMemo(
    () => [
      {
        label: 'Web Serial',
        detail: isNativeAndroid() ? 'Auf Android nicht verfügbar – Bluetooth oder WLAN nutzen' : 'USB-Bridge für die Drohne',
        ok: isSerialSupported(),
        icon: <Usb size={16} />,
      },
      {
        label: 'Bluetooth LE',
        detail: isNativeAndroid() ? 'Nativ in der Android-App' : 'BLE-UART-Bridge im Browser',
        ok: isBluetoothSupported(),
        icon: <Bluetooth size={16} />,
      },
      {
        label: 'WLAN-Bridge',
        detail: 'WebSocket im lokalen Netz',
        ok: typeof WebSocket !== 'undefined',
        icon: <Wifi size={16} />,
      },
      {
        label: 'Sicherer Kontext',
        detail: window.isSecureContext ? 'localhost oder HTTPS aktiv' : 'Bitte localhost oder HTTPS verwenden',
        ok: window.isSecureContext,
        icon: <ShieldAlert size={16} />,
      },
      {
        label: 'Lokaler Speicher',
        detail: 'Geräte, Regeln und Einstellungen',
        ok: (() => {
          try {
            localStorage.setItem('kern.test', '1');
            localStorage.removeItem('kern.test');
            return true;
          } catch {
            return false;
          }
        })(),
        icon: <Laptop size={16} />,
      },
    ],
    [],
  );

  useEffect(() => {
    if (monitorRef.current) monitorRef.current.scrollTop = monitorRef.current.scrollHeight;
  }, [serial.lines.length]);

  useEffect(() => {
    if (wsMonitorRef.current) wsMonitorRef.current.scrollTop = wsMonitorRef.current.scrollHeight;
  }, [ws.lines.length]);

  const connectSerial = async () => {
    setSerialBusy(true);
    try {
      await serialBridge.connect(baud);
      addEvent('bridge', 'success', 'USB-Bridge verbunden', `${baud} Baud · ${serialBridge.getSnapshot().portLabel || 'Serielles Gerät'}`);
      notify('USB-Bridge verbunden. Im Flugstudio den Bridge-Weg „USB“ wählen.', 'success');
    } catch (error) {
      const msg = friendlyError(error, 'Bridge konnte nicht verbunden werden.');
      addEvent('bridge', 'error', 'Bridge-Verbindung fehlgeschlagen', msg);
      notify(msg, 'error');
    } finally {
      setSerialBusy(false);
    }
  };

  const disconnectSerial = async () => {
    await serialBridge.disconnect();
    addEvent('bridge', 'info', 'USB-Bridge getrennt');
    notify('USB-Bridge getrennt.', 'info');
  };

  const ping = async () => {
    const ok = await serialBridge.ping();
    notify(ok ? 'Ping an die Bridge gesendet.' : 'Ping konnte nicht gesendet werden.', ok ? 'success' : 'error');
  };

  const connectWs = async () => {
    if (ws.status === 'connected') return;
    setWsBusy(true);
    try {
      const normalized = normalizeBridgeUrl(wsUrl);
      await wsBridge.connect(normalized);
      setWsUrl(normalized);
      updateSettings({ bridgeUrl: normalized });
      const drone = state.devices.find((d) => d.kind === 'drone');
      if (drone) updateDeviceInfo(drone.id, { name: drone.name, room: drone.room, config: { mode: 'bridge', wsUrl: normalized } });
      addEvent('bridge', 'success', 'WLAN-Bridge verbunden', normalized);
      notify('WLAN-Bridge verbunden. Die Adresse ist in den Einstellungen gespeichert.', 'success');
    } catch (error) {
      const msg = friendlyError(error, 'WLAN-Bridge konnte nicht verbunden werden.');
      addEvent('bridge', 'error', 'WLAN-Bridge-Verbindung fehlgeschlagen', msg);
      notify(msg, 'error');
    } finally {
      setWsBusy(false);
    }
  };

  const disconnectWs = () => {
    wsBridge.disconnect();
    addEvent('bridge', 'info', 'WLAN-Bridge getrennt');
    notify('WLAN-Bridge getrennt.', 'info');
  };

  const connectBle = async () => {
    if (!isBluetoothSupported()) {
      notify('Bluetooth LE wird in dieser Umgebung nicht unterstützt.', 'error');
      return;
    }
    if (ble.status === 'connected') {
      notify('Es besteht bereits eine Bluetooth-Verbindung. Bitte zuerst trennen.', 'warn');
      return;
    }
    setBleBusy(true);
    try {
      await bleUart.connect({
        serviceUuid: String(blePlugin?.values.serviceUuid ?? '6e400001-b5a3-f393-e0a9-e50e24dcca9e'),
        txUuid: String(blePlugin?.values.txUuid ?? '6e400002-b5a3-f393-e0a9-e50e24dcca9e'),
        rxUuid: String(blePlugin?.values.rxUuid ?? '6e400003-b5a3-f393-e0a9-e50e24dcca9e'),
      });
      const snap = bleUart.getSnapshot();
      addEvent('bridge', 'success', 'Bluetooth LE verbunden', snap.deviceName || 'BLE-UART-Gerät');
      const existing = state.devices.find((d) => d.kind === 'uart');
      if (!existing) {
        const created = addDevice({
          name: snap.deviceName || 'BLE-UART-Terminal',
          room: 'Funk',
          pluginId: 'ble-uart',
          typeId: 'uart-terminal',
          icon: 'bluetooth',
        });
        notify(created ? 'Verbunden. Das UART-Gerät wurde unter „Geräte“ angelegt. Im Flugstudio den Bridge-Weg „Bluetooth“ wählen.' : 'Verbunden. Im Flugstudio den Bridge-Weg „Bluetooth“ wählen.', 'success');
      } else {
        notify(`Verbunden mit ${snap.deviceName || 'BLE-Gerät'}. Im Flugstudio den Bridge-Weg „Bluetooth“ wählen.`, 'success');
      }
    } catch (error) {
      const msg = friendlyError(error, 'Bluetooth-Verbindung fehlgeschlagen.');
      addEvent('bridge', 'error', 'Bluetooth-Verbindung fehlgeschlagen', msg);
      notify(msg, 'error');
    } finally {
      setBleBusy(false);
    }
  };

  const copyProtocol = async () => {
    const ok = await copyText(BRIDGE_PROTOCOL);
    setCopied(ok);
    notify(ok ? 'Protokoll kopiert.' : 'Kopieren nicht möglich.', ok ? 'success' : 'error');
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="page connections-page">
      <PageHeader
        eyebrow="Transporte & Diagnose"
        title="Verbindungen"
        description="USB-, Bluetooth-LE- und WLAN-Bridge, Diagnose und Protokoll. Die Bridge-Adresse für WLAN lässt sich in den Einstellungen dauerhaft speichern."
        actions={
          <button type="button" className="btn primary" onClick={() => onNavigate(drones[0] ? 'flight' : 'devices')}>
            <Play size={16} /> {drones[0] ? 'Zum Flugstudio' : 'Zu den Geräten'}
          </button>
        }
      />

      <div className="conn-layout">
        <div className="conn-main">
          {/* SERIAL BRIDGE */}
          <section className="panel bridge-card">
            <header className="conn-card-head">
              <span className="conn-icon tone-accent"><Usb size={22} /></span>
              <div>
                <div className="eyebrow">Web Serial · USB</div>
                <h2>USB-Bridge für die Drohne</h2>
                <p>Steuert die Chameleon RC Drohne über eine Bridge, die das JSON-Zeilenprotokoll spricht.</p>
              </div>
              <span className={`chip ${serial.status === 'connected' ? 'chip-ok' : serial.status === 'error' ? 'chip-err' : ''}`}>
                <StatusDot tone={serial.status === 'connected' ? 'ok' : serial.status === 'error' ? 'err' : 'idle'} pulse={serial.status === 'connected'} />
                {serial.status === 'connected' ? 'Verbunden' : serial.status === 'connecting' ? 'Verbinde…' : serial.status === 'error' ? 'Fehler' : 'Getrennt'}
              </span>
            </header>

            {!isSerialSupported() && (
              <InlineNote tone="warn">
                {isNativeAndroid()
                  ? 'Die Android-App hat keinen USB-Seriell-Zugang. Nutze den Bridge-Weg „Bluetooth“ (BLE UART) oder „WLAN“ (WebSocket) – oder die Windows-App für USB.'
                  : 'Dieser Browser unterstützt Web Serial nicht. Nutze die Windows-App oder Chrome/Edge am Computer – auf Android nutzt du Bluetooth oder WLAN.'}
              </InlineNote>
            )}

            <div className="bridge-controls">
              <label className="bridge-baud">
                <span className="field-label">Baudrate</span>
                <select className="input select" value={baud} disabled={serial.status === 'connected'} onChange={(e) => setBaud(Number(e.target.value))}>
                  {[9600, 57600, 115200, 230400].map((b) => (
                    <option key={b} value={b}>{b.toLocaleString('de-DE')} Baud</option>
                  ))}
                </select>
              </label>
              <div className="bridge-buttons">
                {serial.status === 'connected' ? (
                  <>
                    <button type="button" className="btn" onClick={() => void disconnectSerial()}>
                      <Cable size={16} /> Trennen
                    </button>
                    <button type="button" className="btn primary" onClick={() => void ping()}>
                      <Radio size={16} /> Ping senden
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn primary btn-lg" onClick={() => void connectSerial()} disabled={serialBusy || serial.status === 'connecting' || !isSerialSupported()}>
                    {serialBusy || serial.status === 'connecting' ? <Spinner size={16} /> : <PlugZap size={17} />} Bridge verbinden
                  </button>
                )}
              </div>
            </div>

            {serial.status === 'connected' && (
              <div className="bridge-info-row">
                <span><StatusDot tone="ok" pulse /> {serial.portLabel || 'Serielles Gerät'}</span>
                <span className="mono">{serial.baud} Baud · 8N1 · NDJSON</span>
                <span>{drones[0] ? `Drohnen-Quelle: ${TRANSPORT_LONG[transportFromConfig(drones[0].config)]}` : 'Keine Drohne angelegt'}</span>
              </div>
            )}

            {serial.error && serial.status === 'error' && <p className="form-error">{serial.error}</p>}

            <div className="monitor">
              <div className="monitor-head">
                <span className="monitor-title"><span className="live-dot is-live" /> Live-Monitor</span>
                <button type="button" className="link-btn" onClick={() => serialBridge.clearLines()} disabled={serial.lines.length === 0}>
                  Leeren
                </button>
              </div>
              <div className="monitor-body" ref={monitorRef}>
                {serial.lines.length === 0 ? (
                  <div className="monitor-empty">
                    <span className="mono">Warte auf Bridge…</span>
                    <span>Nach dem Verbinden erscheinen hier Sende- und Empfangszeilen. Hochfrequente Steuerframes werden ausgeblendet.</span>
                  </div>
                ) : (
                  serial.lines.map((line, i) => (
                    <div key={`${line.ts}-${i}`} className={`monitor-line line-${line.dir}`}>
                      <time>{formatClockSeconds(line.ts)}</time>
                      <span className="monitor-dir">{line.dir === 'tx' ? 'TX' : line.dir === 'rx' ? 'RX' : 'SYS'}</span>
                      <span className="monitor-text">{line.text}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bridge-setup">
              <div className="modal-section-title">Drohne verbinden – so gehst du vor</div>
              <ol className="setup-steps">
                <li>
                  <span className="setup-num">1</span>
                  <div>
                    <strong>Bridge vorbereiten</strong>
                    <p>Firmware auf ESP32, Arduino oder RP2040 aufspielen, die das Protokoll rechts spricht, bei fehlendem Heartbeat selbstständig stoppt und ein 2,4-GHz-Funkmodul (z. B. nRF24L01) ansteuert.</p>
                  </div>
                </li>
                <li>
                  <span className="setup-num">2</span>
                  <div>
                    <strong>Bridge per USB verbinden</strong>
                    <p>„Bridge verbinden“ klicken, den seriellen Port auswählen und die Baudrate passend zur Firmware einstellen.</p>
                  </div>
                </li>
                <li>
                  <span className="setup-num">3</span>
                  <div>
                    <strong>Im Flugstudio scharfschalten</strong>
                    <p>Im Flugstudio den Bridge-Weg USB, Bluetooth oder WLAN verbinden. Dann scharfschalten und abheben. Bei Verbindungsverlust entschärft KERN sofort lokal und verbindet sich automatisch neu; die Motoren stoppt die Bridge-Firmware über ihren Heartbeat-Timeout, weil über eine getrennte Leitung kein Befehl mehr ankommt.</p>
                  </div>
                </li>
              </ol>
            </div>

            <div className="protocol-box">
              <div className="protocol-head">
                <div>
                  <strong>Bridge-Protokoll</strong>
                  <span className="mono">JSON Lines · 115200 Baud · 20 Hz</span>
                </div>
                <div className="protocol-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      downloadBridgeSpec();
                      notify('Protokollspezifikation heruntergeladen.', 'success');
                    }}
                  >
                    <Usb size={14} /> Spezifikation
                  </button>
                  <button type="button" className="btn btn-sm primary" onClick={() => void copyProtocol()}>
                    {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Kopiert' : 'Kopieren'}
                  </button>
                </div>
              </div>
              <details className="protocol-details" open>
                <summary>Nachrichtenformat anzeigen</summary>
                <pre className="code-block protocol-code">{BRIDGE_PROTOCOL}</pre>
              </details>
            </div>

            <InlineNote tone="warn">
              <strong>Wichtig zur Chameleon Ref. 234407:</strong> Das Gerät funkt mit 2,4 GHz und einem eigenen, nicht öffentlich dokumentierten Protokoll. KERN sendet nicht direkt auf 2,4 GHz. Für echte Flüge muss die Bridge (z. B. ESP32 + nRF24L01) das passende Funkprotokoll sprechen. Die Referenz-Firmware nutzt bisher nur ein Kandidatenformat und steuert die 234407 nicht. Wie du das Protokoll ermittelst, steht in <code>docs/FUNKPROTOKOLL.md</code>.
            </InlineNote>
          </section>

          {/* WLAN / WEBSOCKET BRIDGE */}
          <section className="panel bridge-card ws-card">
            <header className="conn-card-head">
              <span className="conn-icon tone-cyan"><Wifi size={22} /></span>
              <div>
                <div className="eyebrow">WLAN · WebSocket</div>
                <h2>WLAN-Bridge für die Drohne</h2>
                <p>Für ESP32-Bridges im gleichen WLAN oder im Access-Point-Modus. Funktioniert in Android-App, Windows-App und Browser.</p>
              </div>
              <span className={`chip ${ws.status === 'connected' ? 'chip-ok' : ws.status === 'error' ? 'chip-err' : ''}`}>
                <StatusDot tone={ws.status === 'connected' ? 'ok' : ws.status === 'error' ? 'err' : 'idle'} pulse={ws.status === 'connected'} />
                {ws.status === 'connected' ? 'Verbunden' : ws.status === 'connecting' ? 'Verbinde…' : ws.status === 'error' ? 'Fehler' : 'Getrennt'}
              </span>
            </header>

            <div className="bridge-controls">
              <label className="bridge-url-field">
                <span className="field-label">Bridge-Adresse</span>
                <input
                  className="input mono"
                  value={wsUrl}
                  onChange={(e) => setWsUrl(e.target.value)}
                  placeholder={DEFAULT_WS_URL}
                  disabled={ws.status === 'connected' || ws.status === 'connecting' || wsBusy}
                  spellCheck={false}
                  inputMode="url"
                  aria-label="WLAN-Bridge-Adresse"
                />
              </label>
              <div className="bridge-buttons">
                {ws.status === 'connected' ? (
                  <>
                    <button type="button" className="btn" onClick={disconnectWs}>
                      <Cable size={16} /> Trennen
                    </button>
                    <button
                      type="button"
                      className="btn primary"
                      onClick={() => {
                        void wsBridge.ping().then((ok) => notify(ok ? 'Ping an die WLAN-Bridge gesendet.' : 'Ping konnte nicht gesendet werden.', ok ? 'success' : 'error'));
                      }}
                    >
                      <Radio size={16} /> Ping senden
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn primary btn-lg" onClick={() => void connectWs()} disabled={wsBusy || ws.status === 'connecting'}>
                    {wsBusy || ws.status === 'connecting' ? <Spinner size={16} /> : <PlugZap size={17} />} WLAN-Bridge verbinden
                  </button>
                )}
              </div>
            </div>

            {ws.status === 'connected' && (
              <div className="bridge-info-row">
                <span><StatusDot tone="ok" pulse /> {ws.url}</span>
                <span className="mono">WebSocket · NDJSON · 20 Hz</span>
                <span>Standard: {DEFAULT_WS_URL}</span>
              </div>
            )}
            {ws.status === 'error' && ws.error && <p className="form-error">{ws.error}</p>}

            <div className="monitor">
              <div className="monitor-head">
                <span className="monitor-title"><span className="live-dot is-live" /> Live-Monitor</span>
                <button type="button" className="link-btn" onClick={() => wsBridge.clearLines()} disabled={ws.lines.length === 0}>
                  Leeren
                </button>
              </div>
              <div className="monitor-body" ref={wsMonitorRef}>
                {ws.lines.length === 0 ? (
                  <div className="monitor-empty">
                    <span className="mono">Warte auf WLAN-Bridge…</span>
                    <span>Die ESP32-Bridge öffnet einen WebSocket-Server (Standardport 81) und spricht dasselbe JSON-Zeilenprotokoll wie die USB-Bridge.</span>
                  </div>
                ) : (
                  ws.lines.map((line, i) => (
                    <div key={`${line.ts}-${i}`} className={`monitor-line line-${line.dir}`}>
                      <time>{formatClockSeconds(line.ts)}</time>
                      <span className="monitor-dir">{line.dir === 'tx' ? 'TX' : line.dir === 'rx' ? 'RX' : 'SYS'}</span>
                      <span className="monitor-text">{line.text}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <p className="field-hint">
              Die Bridge muss im gleichen WLAN sein wie dieses Gerät. Ein ESP32 kann USB, Bluetooth LE und WLAN gleichzeitig anbieten. Die hier verwendete Adresse wird beim Verbinden auch als Bridge-Adresse in den Einstellungen gespeichert und für das automatische Wiederverbinden genutzt.
            </p>
          </section>

          {/* BLUETOOTH */}
          <section className="panel ble-card">
            <header className="conn-card-head">
              <span className="conn-icon tone-violet"><Bluetooth size={22} /></span>
              <div>
                <div className="eyebrow">{isNativeAndroid() ? 'Bluetooth LE · Android nativ' : 'Web Bluetooth · Bluetooth LE'}</div>
                <h2>Bluetooth LE UART</h2>
                <p>Für BLE-UART-Bridges wie Nordic UART Service oder HM-10.</p>
              </div>
              <span className={`chip ${ble.status === 'connected' ? 'chip-ok' : ble.status === 'error' ? 'chip-err' : ''}`}>
                <StatusDot tone={ble.status === 'connected' ? 'ok' : ble.status === 'error' ? 'err' : 'idle'} pulse={ble.status === 'connected'} />
                {ble.status === 'connected' ? 'Verbunden' : ble.status === 'connecting' ? 'Verbinde…' : 'Getrennt'}
              </span>
            </header>
            <div className="ble-quick">
              <div className="ble-quick-info">
                <strong>{ble.status === 'connected' ? ble.deviceName || 'BLE-Gerät' : 'Kein Gerät gekoppelt'}</strong>
                <span className="mono">
                  {ble.status === 'connected'
                    ? `Service ${ble.serviceUuid.slice(0, 8)}… · TX ${ble.txUuid.slice(0, 8)}…`
                    : 'Beim Koppeln werden bekannte UART-Dienste angefragt.'}
                </span>
              </div>
              {ble.status === 'connected' ? (
                <button type="button" className="btn" onClick={() => { bleUart.disconnect(); addEvent('bridge', 'info', 'Bluetooth LE getrennt'); notify('Bluetooth getrennt.', 'info'); }}>
                  Trennen
                </button>
              ) : (
                <button type="button" className="btn primary" onClick={() => void connectBle()} disabled={bleBusy || ble.status === 'connecting' || !isBluetoothSupported()}>
                  {bleBusy ? <Spinner size={15} /> : <Bluetooth size={15} />} BLE-Gerät koppeln
                </button>
              )}
            </div>
            {ble.error && ble.status === 'error' && <p className="form-error">{ble.error}</p>}
            <p className="field-hint">
              Nach dem Koppeln legt KERN automatisch ein UART-Gerät an, falls noch keines existiert. Dasselbe BLE-Gerät kann im Flugstudio als Bridge-Weg „Bluetooth“ dienen. Das Sende-Terminal (Text oder Hex) findest du in der Geräteansicht. UUIDs lassen sich im Plugin „Bluetooth LE UART“ ändern.
            </p>
            <InlineNote>
              Die Android-App nutzt Bluetooth LE nativ. Im Browser braucht Bluetooth Web Bluetooth (Chrome/Edge). Die Bridge muss den Nordic-UART-Dienst anbieten und das JSON-Zeilenprotokoll sprechen.
            </InlineNote>
          </section>
        </div>

        <aside className="conn-side">
          <section className="panel diag-card">
            <div className="panel-head">
              <div>
                <div className="eyebrow">Systemcheck · {runtimeLabel()}</div>
                <h3>Umgebungs-Diagnose</h3>
              </div>
              <span className="diag-icon"><Wifi size={18} /></span>
            </div>
            <div className="diag-list">
              {diagnostics.map((d) => (
                <div key={d.label} className="diag-row">
                  <span className="diag-row-icon">{d.icon}</span>
                  <div>
                    <strong>{d.label}</strong>
                    <span>{d.detail}</span>
                  </div>
                  <span className={`diag-status ${d.ok ? 'is-ok' : 'is-err'}`}>
                    {d.ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
                    {d.ok ? 'Bereit' : 'Fehlt'}
                  </span>
                </div>
              ))}
            </div>
            <p className="field-hint">
              Verbindungen zu USB- und Bluetooth-Geräten brauchen eine Nutzer-Auswahl. Browser und Android-App öffnen beim Koppeln deshalb einen eigenen Auswahldialog. Die WLAN-Bridge wählst du direkt über ihre Adresse.
            </p>
          </section>

          <section className="panel conn-summary">
            <div className="eyebrow">Aktueller Stand</div>
            <h3>Verbindungen im Überblick</h3>
            <ul className="conn-list">
              <li>
                <span><Usb size={15} /> USB-Bridge</span>
                <strong className={serial.status === 'connected' ? 'text-ok' : ''}>{serial.status === 'connected' ? `${serial.baud} Baud` : 'Getrennt'}</strong>
              </li>
              <li>
                <span><Bluetooth size={15} /> Bluetooth LE</span>
                <strong className={ble.status === 'connected' ? 'text-ok' : ''}>{ble.status === 'connected' ? ble.deviceName || 'Verbunden' : 'Getrennt'}</strong>
              </li>
              <li>
                <span><Wifi size={15} /> WLAN-Bridge</span>
                <strong className={ws.status === 'connected' ? 'text-ok' : ''}>{ws.status === 'connected' ? ws.url : 'Getrennt'}</strong>
              </li>
              <li>
                <span><Radio size={15} /> Drohnen-Quelle</span>
                <strong>{drones[0] ? TRANSPORT_LONG[transportFromConfig(drones[0].config)] : 'Keine Drohne'}</strong>
              </li>
              <li>
                <span><RefreshCw size={15} /> Wiederverbinden</span>
                <strong className="text-ok">Automatisch nach Abbruch</strong>
              </li>
            </ul>
          </section>

          <section className="panel conn-help">
            <div className="conn-help-head">
              <Info size={18} />
              <h3>Warum braucht die Drohne eine Bridge?</h3>
            </div>
            <p>
              Smartphones, Tablets und PCs dürfen nicht ohne Weiteres auf dem 2,4-GHz-Spielzeugfunk senden – und sie haben kein passendes Funkmodul dafür. Die Bridge übernimmt den Funkteil und wird per USB, Bluetooth LE oder WLAN angesprochen.
            </p>
            <p>
              Bei einem Verbindungsabbruch entschärft KERN die Drohne sofort, warnt deutlich und verbindet sich automatisch neu. Die Bridge-Firmware stoppt die Motoren zusätzlich nach spätestens 500 ms ohne Heartbeat und sendet neutrale Pakete.
            </p>
          </section>

          <section className="panel conn-help protocol-facts">
            <div className="conn-help-head">
              <Info size={18} />
              <h3>Chameleon 234407: Fakten & Vermutungen</h3>
            </div>
            <p>
              <strong>Belegt:</strong> 2,4 GHz, ca. 30 m Reichweite, ca. 6 min Flugzeit, Li-Ion-Akku (Händlerlisten nennen 3,7 V / 500 mAh). Smyths nennt kein Funkprotokoll. Eine öffentliche Teardown-, FCC- oder Protokollquelle zur 234407 wurde nicht gefunden.
            </p>
            <p>
              <strong>Vermutung:</strong> Wie viele Spielzeugdrohnen dieser Klasse nutzt sie einen GFSK-Transceiver (nRF24L01-kompatibel, BK242x, XN297 oder CC2500) mit eigenem Paketformat. Adresse, Kanäle, Bind-Folge und Checksumme sind unbekannt.
            </p>
            <p>
              <strong>Folge:</strong> Die Bridge kann die JSON-Befehle erst in Funkpakete übersetzen, wenn das Protokoll gemessen wurde (SPI-Mitschnitt am Sender/Empfänger oder SDR). Anleitung und Quellen: <code>docs/FUNKPROTOKOLL.md</code>.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}

function downloadBridgeSpec(): void {
  const spec = JSON.stringify(BRIDGE_PROTOCOL_JSON, null, 2);
  const blob = new Blob([spec], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'kern-bridge-protokoll.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
