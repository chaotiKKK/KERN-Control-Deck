import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bluetooth,
  Check,
  ExternalLink,
  Info,
  Play,
  RotateCw,
  Save,
  Send,
  Settings2,
  SlidersHorizontal,
  Star,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type { Device, HttpActionDef } from '../types';
import { findPlugin, isPluginEnabled, DRONE_MODEL } from '../data/plugins';
import { useStore } from '../lib/store';
import { useBleUart, bleUart, isBluetoothSupported } from '../lib/bleUart';
import { TRANSPORT_LONG, transportFromConfig } from '../lib/bridgeProtocol';
import { callDeviceHttp, httpStatePatch } from '../lib/httpDevice';
import { summarizeHttpResult } from '../lib/http';
import {
  clamp,
  copyText,
  formatDateTime,
  formatTemp,
  friendlyError,
  normalizeHexColor,
  prettyJson,
  relativeTime,
} from '../lib/utils';
import { ConfirmDialog, DeviceIcon, Field, InlineNote, Spinner, StatusDot, Switch } from './ui';

interface DeviceDrawerProps {
  deviceId: string;
  onClose: () => void;
  onOpenFlight: (droneId: string) => void;
}

const COLOR_PRESETS = ['#ffd166', '#ffb35c', '#ff6b6b', '#c9f43d', '#5ad8ff', '#a99bff', '#ff8ad8', '#ffffff'];
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

export function DeviceDrawer({ deviceId, onClose, onOpenFlight }: DeviceDrawerProps) {
  const { state } = useStore();
  const device = state.devices.find((d) => d.id === deviceId);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  if (!device) return null;
  return <DeviceDrawerInner key={device.id} device={device} onClose={onClose} onOpenFlight={onOpenFlight} />;
}

function DeviceDrawerInner({
  device,
  onClose,
  onOpenFlight,
}: {
  device: Device;
  onClose: () => void;
  onOpenFlight: (droneId: string) => void;
}) {
  const { state, plugins, setDeviceState, updateDeviceInfo, removeDevice, toggleFavorite, notify, addEvent } = useStore();
  const plugin = findPlugin(state, device.pluginId);
  const pluginEnabled = isPluginEnabled(state, device.pluginId);
  const ble = useBleUart();
  const [tab, setTab] = useState<'control' | 'config' | 'info'>('control');
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Config draft
  const [name, setName] = useState(device.name);
  const [room, setRoom] = useState(device.room);
  const [baseUrl, setBaseUrl] = useState(String(device.config.baseUrl ?? ''));
  const [headersText, setHeadersText] = useState(
    typeof device.config.headers === 'string' ? device.config.headers : device.config.headers ? JSON.stringify(device.config.headers) : '',
  );
  const [mode, setMode] = useState<'simulator' | 'bridge'>(device.config.mode === 'bridge' ? 'bridge' : 'simulator');
  const [serviceUuid, setServiceUuid] = useState(String(device.config.serviceUuid ?? plugin?.values.serviceUuid ?? ''));
  const [txUuid, setTxUuid] = useState(String(device.config.txUuid ?? plugin?.values.txUuid ?? ''));
  const [rxUuid, setRxUuid] = useState(String(device.config.rxUuid ?? plugin?.values.rxUuid ?? ''));

  // HTTP builder
  const actions: HttpActionDef[] = Array.isArray(device.config.actions) ? device.config.actions : [];
  const [httpMethod, setHttpMethod] = useState<string>('GET');
  const [httpPath, setHttpPath] = useState<string>(actions[0]?.path ?? '/');
  const [httpBody, setHttpBody] = useState<string>('');
  const [sending, setSending] = useState(false);
  const [sendingAction, setSendingAction] = useState<string | null>(null);

  // UART terminal
  const [uartInput, setUartInput] = useState('');
  const [uartMode, setUartMode] = useState<'text' | 'hex'>('text');
  const [uartBusy, setUartBusy] = useState(false);
  const terminalRef = useRef<HTMLDivElement | null>(null);
  const appendNewline = plugin?.values.appendNewline !== false;

  useEffect(() => {
    if (terminalRef.current) terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
  }, [ble.lines.length, tab]);

  const unit = state.settings.temperatureUnit;
  const online = pluginEnabled && (device.kind !== 'uart' || ble.status === 'connected');

  const saveConfig = () => {
    const config: Record<string, any> = {};
    if (device.kind === 'http') {
      if (headersText.trim()) {
        try {
          const parsed = JSON.parse(headersText);
          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('kein Objekt');
          config.headers = JSON.stringify(parsed);
        } catch {
          notify('Header sind kein gültiges JSON-Objekt.', 'error');
          return;
        }
      } else {
        config.headers = '';
      }
      config.baseUrl = baseUrl.trim();
    }
    if (device.kind === 'drone') config.mode = mode;
    if (device.kind === 'uart') {
      config.serviceUuid = serviceUuid.trim();
      config.txUuid = txUuid.trim();
      config.rxUuid = rxUuid.trim();
    }
    updateDeviceInfo(device.id, { name, room, config });
    notify('Gerät gespeichert.', 'success');
  };

  const togglePower = (next: boolean) => {
    const patch: Record<string, unknown> = { power: next };
    if (device.kind === 'plug') patch.powerDraw = next ? 42.5 : 0;
    setDeviceState(device.id, patch, {
      title: `${device.name} ${next ? 'eingeschaltet' : 'ausgeschaltet'}`,
      detail: plugin?.name,
      level: 'success',
    });
  };

  const setBrightness = (value: number) => {
    setDeviceState(device.id, { brightness: Math.round(value) });
  };

  const setColor = (value: string) => {
    setDeviceState(device.id, { color: normalizeHexColor(value) });
  };

  const refreshSensor = () => {
    const temp = clamp(Number(device.state.temperature ?? 22) + (Math.random() - 0.5) * 0.4, 15, 35);
    const hum = clamp(Number(device.state.humidity ?? 55) + (Math.random() - 0.5) * 2, 25, 90);
    setDeviceState(
      device.id,
      { temperature: Math.round(temp * 10) / 10, humidity: Math.round(hum), lastUpdate: Date.now() },
      { title: `Messwert aktualisiert: ${device.name}`, detail: `${formatTemp(temp, unit)} · ${Math.round(hum)} % Luftfeuchte`, level: 'info' },
    );
  };

  const runHttp = async (input: { method?: string; path?: string; body?: string; actionId?: string }, action?: HttpActionDef) => {
    setSending(true);
    setSendingAction(action?.id ?? 'custom');
    try {
      const result = await callDeviceHttp(device, input, state, action);
      const path = action?.path ?? input.path ?? '/';
      setDeviceState(device.id, httpStatePatch(result), {
        category: 'device',
        level: result.ok ? 'success' : 'error',
        title: `HTTP ${result.method} ${path} · ${result.ok ? 'erfolgreich' : 'fehlgeschlagen'}`,
        detail: `${device.name} · ${summarizeHttpResult(result)}${result.ok ? '' : ` · ${result.error ?? ''}`}`,
      });
      notify(result.ok ? `HTTP ${result.status} empfangen.` : result.error ?? 'Anfrage fehlgeschlagen.', result.ok ? 'success' : 'error');
    } finally {
      setSending(false);
      setSendingAction(null);
    }
  };

  const connectBle = async () => {
    if (!isBluetoothSupported()) {
      notify('Web Bluetooth wird von diesem Browser nicht unterstützt.', 'error');
      return;
    }
    if (ble.status === 'connected') {
      notify('Bitte zuerst die bestehende Bluetooth-Verbindung trennen.', 'warn');
      return;
    }
    setUartBusy(true);
    try {
      await bleUart.connect({
        serviceUuid: serviceUuid.trim() || String(plugin?.values.serviceUuid ?? ''),
        txUuid: txUuid.trim() || String(plugin?.values.txUuid ?? ''),
        rxUuid: rxUuid.trim() || String(plugin?.values.rxUuid ?? ''),
      });
      addEvent('bridge', 'success', 'Bluetooth LE verbunden', `${device.name} · ${bleUart.getSnapshot().deviceName}`);
      notify('Bluetooth-Gerät verbunden.', 'success');
    } catch (error) {
      notify(friendlyError(error, 'Bluetooth-Verbindung fehlgeschlagen.'), 'error');
    } finally {
      setUartBusy(false);
    }
  };

  const disconnectBle = () => {
    bleUart.disconnect();
    addEvent('bridge', 'info', 'Bluetooth LE getrennt', device.name);
  };

  const sendUart = async () => {
    if (!uartInput.trim() && uartMode === 'text') return;
    const ok = await bleUart.send(uartInput, uartMode, appendNewline);
    if (ok) setUartInput('');
  };

  const lastBody = typeof device.state.lastBody === 'string' ? device.state.lastBody : '';
  let prettyBody = lastBody;
  if (lastBody) {
    try {
      prettyBody = prettyJson(JSON.parse(lastBody));
    } catch {
      prettyBody = lastBody;
    }
  }

  const statusTone = !pluginEnabled ? 'idle' : device.kind === 'uart' ? (ble.status === 'connected' ? 'ok' : 'idle') : device.kind === 'http' && device.state.lastOk === false ? 'err' : 'ok';
  const statusText = !pluginEnabled
    ? 'Plugin deaktiviert'
    : device.kind === 'uart'
      ? ble.status === 'connected'
        ? 'Verbunden'
        : 'Nicht verbunden'
      : device.kind === 'http' && device.state.lastAt
        ? device.state.lastOk === false
          ? 'Letzte Anfrage fehlgeschlagen'
          : 'Online'
        : 'Online';

  return (
    <div className="drawer-layer">
      <div className="drawer-backdrop" onClick={onClose} />
      <aside className="device-drawer" role="dialog" aria-modal="true" aria-label={`${device.name} – Details`}>
        <header className="drawer-head">
          <div className="drawer-head-top">
            <span className="device-icon device-icon-lg">
              <DeviceIcon name={device.icon} size={24} />
            </span>
            <div className="drawer-head-titles">
              <span className="drawer-eyebrow">{device.room} · {plugin?.name ?? 'Plugin'}</span>
              <h2>{device.name}</h2>
              <div className="drawer-status">
                <StatusDot tone={statusTone} pulse={online} />
                <span>{statusText}</span>
              </div>
            </div>
            <div className="drawer-head-actions">
              <button
                type="button"
                className={`icon-btn ${device.favorite ? 'is-fav' : ''}`}
                onClick={() => toggleFavorite(device.id)}
                aria-label={device.favorite ? 'Favorit entfernen' : 'Als Favorit markieren'}
                title={device.favorite ? 'Favorit entfernen' : 'Als Favorit markieren'}
              >
                <Star size={18} fill={device.favorite ? 'currentColor' : 'none'} />
              </button>
              <button type="button" className="icon-btn" onClick={onClose} aria-label="Gerät schließen">
                <X size={18} />
              </button>
            </div>
          </div>
          <nav className="drawer-tabs" aria-label="Gerätebereiche">
            <button type="button" className={tab === 'control' ? 'is-active' : ''} onClick={() => setTab('control')}>
              <SlidersHorizontal size={15} /> Steuerung
            </button>
            <button type="button" className={tab === 'config' ? 'is-active' : ''} onClick={() => setTab('config')}>
              <Settings2 size={15} /> Konfiguration
            </button>
            <button type="button" className={tab === 'info' ? 'is-active' : ''} onClick={() => setTab('info')}>
              <Info size={15} /> Info
            </button>
          </nav>
        </header>

        <div className="drawer-body">
          {!pluginEnabled && (
            <InlineNote tone="warn">
              Das Plugin <strong>{plugin?.name}</strong> ist deaktiviert. Aktiviere es auf der Plugin-Seite, um dieses Gerät zu steuern.
            </InlineNote>
          )}

          {tab === 'control' && (
            <>
              {device.kind === 'light' && (
                <section className="drawer-section">
                  <div
                    className="light-preview"
                    style={{
                      background: device.state.power
                        ? `radial-gradient(circle at 50% 20%, ${normalizeHexColor(String(device.state.color ?? '#ffd166'))}55, transparent 68%)`
                        : undefined,
                    }}
                  >
                    <span
                      className="light-bulb"
                      style={{
                        background: device.state.power ? normalizeHexColor(String(device.state.color ?? '#ffd166')) : '#2a323b',
                        boxShadow: device.state.power
                          ? `0 0 ${Math.round(Number(device.state.brightness ?? 60) * 0.7)}px ${normalizeHexColor(String(device.state.color ?? '#ffd166'))}aa`
                          : 'none',
                        opacity: device.state.power ? 0.4 + (Number(device.state.brightness ?? 60) / 100) * 0.6 : 0.5,
                      }}
                    >
                      <DeviceIcon name="lightbulb" size={34} />
                    </span>
                    <div>
                      <strong>{device.state.power ? `${Math.round(Number(device.state.brightness ?? 0))} % Helligkeit` : 'Licht ist aus'}</strong>
                      <span>{device.state.power ? 'Farbtemperatur & Helligkeit aktiv' : 'Schalte das Licht ein, um es zu dimmen.'}</span>
                    </div>
                    <Switch checked={Boolean(device.state.power) && pluginEnabled} disabled={!pluginEnabled} onChange={togglePower} label="Licht schalten" />
                  </div>

                  <div className="control-block">
                    <div className="control-label-row">
                      <span>Helligkeit</span>
                      <span className="mono">{Math.round(Number(device.state.brightness ?? 0))} %</span>
                    </div>
                    <input
                      type="range"
                      className="range"
                      min={0}
                      max={100}
                      step={1}
                      value={Number(device.state.brightness ?? 0)}
                      disabled={!pluginEnabled || !device.state.power}
                      onChange={(e) => setBrightness(Number(e.target.value))}
                      aria-label="Helligkeit"
                    />
                  </div>

                  <div className="control-block">
                    <div className="control-label-row">
                      <span>Farbe</span>
                      <span className="mono">{normalizeHexColor(String(device.state.color ?? '#ffd166')).toUpperCase()}</span>
                    </div>
                    <div className="color-swatches">
                      {COLOR_PRESETS.map((c) => {
                        const active = normalizeHexColor(String(device.state.color ?? '')) === c;
                        return (
                          <button
                            key={c}
                            type="button"
                            className={`color-swatch ${active ? 'is-active' : ''}`}
                            style={{ background: c }}
                            disabled={!pluginEnabled}
                            onClick={() => setColor(c)}
                            aria-label={`Farbe ${c}`}
                          >
                            {active && <Check size={14} />}
                          </button>
                        );
                      })}
                      <label className="color-custom" title="Eigene Farbe wählen">
                        <input
                          type="color"
                          value={normalizeHexColor(String(device.state.color ?? '#ffd166'))}
                          disabled={!pluginEnabled}
                          onChange={(e) => setColor(e.target.value)}
                          aria-label="Eigene Farbe wählen"
                        />
                        <span>+</span>
                      </label>
                    </div>
                  </div>
                </section>
              )}

              {device.kind === 'plug' && (
                <section className="drawer-section">
                  <div className="plug-hero">
                    <div className="plug-state">
                      <span className={`plug-orb ${device.state.power ? 'is-on' : ''}`}>
                        <DeviceIcon name="plug" size={30} />
                      </span>
                      <div>
                        <strong>{device.state.power ? 'Steckdose ist aktiv' : 'Steckdose ist aus'}</strong>
                        <span>{device.state.power ? 'Angeschlossenes Gerät wird versorgt.' : 'Kein Stromfluss.'}</span>
                      </div>
                      <Switch checked={Boolean(device.state.power) && pluginEnabled} disabled={!pluginEnabled} onChange={togglePower} label="Steckdose schalten" tone="cyan" />
                    </div>
                  </div>
                  <div className="metric-grid">
                    <div className="metric-tile">
                      <span>Leistungsaufnahme</span>
                      <strong>{device.state.power ? `${Number(device.state.powerDraw ?? 42.5).toFixed(1)} W` : '0,0 W'}</strong>
                    </div>
                    <div className="metric-tile">
                      <span>Status</span>
                      <strong>{device.state.power ? 'In Betrieb' : 'Bereitschaft'}</strong>
                    </div>
                  </div>
                  <InlineNote>Dieses Gerät ist ein lokales Demo-Gerät des Plugins „Smart Home Basis“. Es schaltet keine echte Steckdose.</InlineNote>
                </section>
              )}

              {device.kind === 'sensor' && (
                <section className="drawer-section">
                  <div className="sensor-hero">
                    <div>
                      <span className="sensor-label">Temperatur</span>
                      <strong>{formatTemp(Number(device.state.temperature ?? 0), unit)}</strong>
                    </div>
                    <div>
                      <span className="sensor-label">Luftfeuchte</span>
                      <strong>{Math.round(Number(device.state.humidity ?? 0))} %</strong>
                    </div>
                    <div>
                      <span className="sensor-label">Sensor-Akku</span>
                      <strong>{Math.round(Number(device.state.battery ?? 0))} %</strong>
                    </div>
                  </div>
                  <div className="sensor-meta-row">
                    <span>Letzte Messung: {device.state.lastUpdate ? relativeTime(Number(device.state.lastUpdate)) : 'unbekannt'}</span>
                    <button type="button" className="btn btn-sm" onClick={refreshSensor} disabled={!pluginEnabled}>
                      <RotateCw size={14} /> Wert aktualisieren
                    </button>
                  </div>
                  <InlineNote>Der Sensor wird lokal simuliert. Die Werte driften leicht, damit Schwellwert-Automationen auslösen können.</InlineNote>
                </section>
              )}

              {device.kind === 'drone' && (
                <section className="drawer-section">
                  <div className="drone-summary">
                    <div className="drone-summary-art">
                      <DeviceIcon name="drone" size={44} />
                    </div>
                    <div className="drone-summary-text">
                      <span className="eyebrow">Chameleon · Ref. {DRONE_MODEL.ref}</span>
                      <h3>{device.name}</h3>
                      <p>Quelle: {mode === 'bridge' ? TRANSPORT_LONG[transportFromConfig(device.config)] : 'Lokaler Flugsimulator'}</p>
                    </div>
                  </div>
                  <div className="metric-grid">
                    <div className="metric-tile">
                      <span>Akku</span>
                      <strong>{Math.round(Number(device.state.battery ?? 0))} %</strong>
                    </div>
                    <div className="metric-tile">
                      <span>Funk / Modus</span>
                      <strong>{device.config.mode === 'bridge' ? 'Bridge' : 'Simulator'}</strong>
                    </div>
                    <div className="metric-tile">
                      <span>Reichweite</span>
                      <strong>{DRONE_MODEL.range}</strong>
                    </div>
                    <div className="metric-tile">
                      <span>Flugzeit</span>
                      <strong>{DRONE_MODEL.flightTime}</strong>
                    </div>
                  </div>
                  <InlineNote tone="warn">
                    KERN sendet nicht direkt auf 2,4 GHz. Für echte Flüge brauchst du eine Bridge, die das KERN-Bridge-Protokoll per USB, Bluetooth LE oder WLAN spricht. Im Simulator funktioniert jede Funktion ohne Hardware.
                  </InlineNote>
                  <button type="button" className="btn primary btn-block btn-lg" onClick={() => onOpenFlight(device.id)} disabled={!pluginEnabled}>
                    <Play size={17} /> Flugstudio öffnen
                  </button>
                </section>
              )}

              {device.kind === 'http' && (
                <section className="drawer-section">
                  <div className="http-target">
                    <span className="mono ellipsis">{device.config.baseUrl || 'Basis-URL in der Konfiguration setzen'}</span>
                  </div>
                  {actions.length > 0 && (
                    <div className="action-buttons">
                      {actions.map((action) => (
                        <button
                          key={action.id}
                          type="button"
                          className="btn"
                          disabled={sending || !pluginEnabled}
                          title={action.description}
                          onClick={() => void runHttp({ actionId: action.id }, action)}
                        >
                          {sendingAction === action.id ? <Spinner size={14} /> : <Play size={14} />}
                          {action.label}
                          <span className="method-tag">{action.method}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="http-builder">
                    <div className="http-builder-row">
                      <select className="input select" value={httpMethod} onChange={(e) => setHttpMethod(e.target.value)} aria-label="HTTP-Methode">
                        {HTTP_METHODS.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                      <input
                        className="input mono"
                        value={httpPath}
                        onChange={(e) => setHttpPath(e.target.value)}
                        placeholder="/status"
                        aria-label="Pfad"
                      />
                      <button
                        type="button"
                        className="btn primary"
                        disabled={sending || !pluginEnabled || !device.config.baseUrl}
                        onClick={() => void runHttp({ method: httpMethod, path: httpPath, body: httpBody })}
                      >
                        {sendingAction === 'custom' ? <Spinner size={14} /> : <Send size={14} />} Senden
                      </button>
                    </div>
                    {httpMethod !== 'GET' && (
                      <textarea
                        className="input mono textarea"
                        rows={4}
                        value={httpBody}
                        onChange={(e) => setHttpBody(e.target.value)}
                        placeholder='{"power": true}'
                        aria-label="Request-Body"
                      />
                    )}
                  </div>
                  {device.state.lastAt ? (
                    <div className="response-box">
                      <div className="response-head">
                        <span className={`chip ${device.state.lastOk ? 'chip-ok' : 'chip-err'}`}>
                          {device.state.lastStatus ? `HTTP ${device.state.lastStatus}` : 'Fehler'}
                        </span>
                        <span className="mono">{device.state.lastDurationMs ? `${device.state.lastDurationMs} ms` : ''}</span>
                        <span className="response-time">{relativeTime(Number(device.state.lastAt))}</span>
                      </div>
                      {device.state.lastError && <p className="response-error">{String(device.state.lastError)}</p>}
                      {prettyBody && (
                        <>
                          <pre className="code-block response-code">{prettyBody.slice(0, 1800)}</pre>
                          <button
                            type="button"
                            className="btn btn-sm ghost"
                            onClick={async () => {
                              const ok = await copyText(prettyBody);
                              notify(ok ? 'Antwort kopiert.' : 'Kopieren nicht möglich.', ok ? 'success' : 'error');
                            }}
                          >
                            <Check size={14} /> Antwort kopieren
                          </button>
                        </>
                      )}
                    </div>
                  ) : (
                    <InlineNote>Noch keine Anfrage gesendet. Fehler wie CORS-Blockaden erscheinen hier im Klartext.</InlineNote>
                  )}
                </section>
              )}

              {device.kind === 'uart' && (
                <section className="drawer-section">
                  <div className="ble-panel">
                    <div className="ble-status-row">
                      <span className={`ble-orb ${ble.status === 'connected' ? 'is-on' : ''}`}>
                        <Bluetooth size={20} />
                      </span>
                      <div>
                        <strong>{ble.status === 'connected' ? ble.deviceName || 'BLE-Gerät' : 'Keine Bluetooth-Verbindung'}</strong>
                        <span className="mono ellipsis">
                          {ble.status === 'connected' ? `${blShort(serviceUuid)} · TX ${blShort(ble.txUuid || txUuid)}` : 'Bluetooth LE · UART'}
                        </span>
                      </div>
                      {ble.status === 'connected' ? (
                        <button type="button" className="btn btn-sm danger" onClick={disconnectBle}>
                          Trennen
                        </button>
                      ) : (
                        <button type="button" className="btn primary btn-sm" onClick={() => void connectBle()} disabled={uartBusy || !pluginEnabled}>
                          {uartBusy ? <Spinner size={14} /> : <Bluetooth size={14} />} Verbinden
                        </button>
                      )}
                    </div>
                    {ble.error && ble.status === 'error' && <p className="form-error">{ble.error}</p>}
                  </div>

                  <div className="terminal">
                    <div className="terminal-head">
                      <span><Terminal size={14} /> UART-Terminal</span>
                      <button type="button" className="link-btn" onClick={() => bleUart.clearLines()}>Leeren</button>
                    </div>
                    <div className="terminal-body" ref={terminalRef}>
                      {ble.lines.length === 0 && (
                        <div className="terminal-empty">Verbinde ein BLE-UART-Modul und sende eine Zeile, z. B. <code>ping</code>.</div>
                      )}
                      {ble.lines.map((line, i) => (
                        <div key={`${line.ts}-${i}`} className={`terminal-line line-${line.dir}`}>
                          <span className="line-mark">{line.dir === 'tx' ? '→' : line.dir === 'rx' ? '←' : '•'}</span>
                          <span>{line.text}</span>
                        </div>
                      ))}
                    </div>
                    <form
                      className="terminal-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void sendUart();
                      }}
                    >
                      <select className="input select select-sm" value={uartMode} onChange={(e) => setUartMode(e.target.value as 'text' | 'hex')} aria-label="Sendeformat">
                        <option value="text">Text</option>
                        <option value="hex">Hex</option>
                      </select>
                      <input
                        className="input mono"
                        value={uartInput}
                        onChange={(e) => setUartInput(e.target.value)}
                        placeholder={uartMode === 'hex' ? '01 A2 FF' : 'Nachricht senden…'}
                        disabled={ble.status !== 'connected'}
                        aria-label="UART-Nachricht"
                      />
                      <button type="submit" className="btn primary" disabled={ble.status !== 'connected' || (uartMode === 'text' && !uartInput.trim())}>
                        <Send size={14} />
                      </button>
                    </form>
                  </div>
                  <InlineNote>
                    Standardmäßig wird der Nordic UART Service verwendet. Andere Module (z. B. HM-10) brauchen passende UUIDs im Reiter „Konfiguration“.
                  </InlineNote>
                </section>
              )}
            </>
          )}

          {tab === 'config' && (
            <section className="drawer-section">
              <div className="form-grid-2">
                <Field label="Name">
                  <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
                </Field>
                <Field label="Raum">
                  <input className="input" value={room} onChange={(e) => setRoom(e.target.value)} maxLength={40} />
                </Field>
              </div>

              {device.kind === 'drone' && (
                <div className="control-block">
                  <div className="control-label-row">
                    <span>Steuerquelle</span>
                  </div>
                  <div className="segmented">
                    <button type="button" className={mode === 'simulator' ? 'is-active' : ''} onClick={() => setMode('simulator')}>
                      Simulator
                    </button>
                    <button type="button" className={mode === 'bridge' ? 'is-active' : ''} onClick={() => setMode('bridge')}>
                      USB-Bridge
                    </button>
                  </div>
                  <p className="field-hint">
                    Simulator: lokale Physik ohne Hardware. USB-Bridge: Steuerbefehle gehen als JSON-Zeilen über die serielle Schnittstelle. Die Bridge wird im Flugstudio oder unter „Verbindungen“ gekoppelt.
                  </p>
                </div>
              )}

              {device.kind === 'http' && (
                <>
                  <Field label="Basis-URL" hint="Zum Beispiel http://localhost:8080 oder https://api.example.com">
                    <input className="input mono" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="http://localhost:8080" />
                  </Field>
                  <Field label="Eigene Header (JSON-Objekt, optional)" hint='Beispiel: {"Authorization": "Bearer geheim"} – wird lokal im Klartext gespeichert und ist im Backup enthalten.'>
                    <textarea className="input mono textarea" rows={3} value={headersText} onChange={(e) => setHeadersText(e.target.value)} placeholder="{}" />
                  </Field>
                  <InlineNote>Der Server muss CORS für diese Seite erlauben. Für lokale Tests eignen sich kleine HTTP-Server mit entsprechendem Header.</InlineNote>
                </>
              )}

              {device.kind === 'uart' && (
                <>
                  <Field label="Service-UUID">
                    <input className="input mono" value={serviceUuid} onChange={(e) => setServiceUuid(e.target.value)} />
                  </Field>
                  <Field label="TX-Characteristic (schreiben)">
                    <input className="input mono" value={txUuid} onChange={(e) => setTxUuid(e.target.value)} />
                  </Field>
                  <Field label="RX-Characteristic (Benachrichtigungen)">
                    <input className="input mono" value={rxUuid} onChange={(e) => setRxUuid(e.target.value)} />
                  </Field>
                  <InlineNote>Die UUIDs werden beim Verbinden als zulässige Dienste angefragt. Änderungen wirken bei der nächsten Verbindung.</InlineNote>
                </>
              )}

              <div className="drawer-save-row">
                <button type="button" className="btn primary" onClick={saveConfig}>
                  <Save size={15} /> Änderungen speichern
                </button>
              </div>
            </section>
          )}

          {tab === 'info' && (
            <section className="drawer-section">
              <div className="info-list">
                <div><span>Geräte-ID</span><code className="mono">{device.id}</code></div>
                <div><span>Plugin</span><strong>{plugin?.name ?? device.pluginId} · v{plugin?.version}</strong></div>
                <div><span>Typ</span><strong>{device.typeId}</strong></div>
                <div><span>Hinzugefügt</span><strong>{formatDateTime(device.createdAt)}</strong></div>
                <div><span>Verbindung</span><strong>{pluginEnabled ? 'Plugin aktiv' : 'Plugin deaktiviert'}</strong></div>
              </div>
              {device.kind === 'drone' && (
                <div className="info-list">
                  <div><span>Modell</span><strong>{DRONE_MODEL.brand} · {DRONE_MODEL.name}</strong></div>
                  <div><span>Artikelnummer</span><code className="mono">{DRONE_MODEL.ref}</code></div>
                  <div><span>Charge</span><code className="mono">{DRONE_MODEL.batch}</code></div>
                  <div><span>Frequenz</span><strong>{DRONE_MODEL.frequency}</strong></div>
                  <div><span>Akku</span><strong>{DRONE_MODEL.battery}</strong></div>
                  <div><span>Maße</span><strong>{DRONE_MODEL.dimensions}</strong></div>
                </div>
              )}
              <div className="danger-zone">
                <h4>Gerät entfernen</h4>
                <p>Entfernt das Gerät und alle Automationen, die nur dieses Gerät betreffen. Das Plugin bleibt installiert.</p>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => {
                    if (state.settings.confirmCritical) setConfirmDelete(true);
                    else {
                      removeDevice(device.id);
                      onClose();
                    }
                  }}
                >
                  <Trash2 size={15} /> Gerät entfernen
                </button>
              </div>
            </section>
          )}
        </div>
      </aside>

      <ConfirmDialog
        open={confirmDelete}
        title="Gerät entfernen?"
        text={`„${device.name}“ wird aus KERN gelöscht. Automationen, die nur mit diesem Gerät verbunden sind, werden ebenfalls entfernt.`}
        confirmLabel="Gerät entfernen"
        danger
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => {
          removeDevice(device.id);
          notify(`„${device.name}“ wurde entfernt.`, 'warn');
          onClose();
        }}
      />
    </div>
  );
}

function blShort(uuid: string): string {
  if (!uuid) return '–';
  const clean = uuid.toLowerCase().replace(/^0x/, '');
  if (clean.length > 12) return `${clean.slice(0, 8)}…`;
  return clean;
}
