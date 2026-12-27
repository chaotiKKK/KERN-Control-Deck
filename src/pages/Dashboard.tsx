import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Cable,
  Clock,
  Layers,
  Play,
  Plus,
  Radio,
  Rocket,
  ShieldCheck,
  Sparkles,
  Usb,
  Workflow,
  Zap,
} from 'lucide-react';
import type { PageId } from '../types';
import { DRONE_MODEL, isPluginEnabled, resolvePlugins } from '../data/plugins';
import { useStore } from '../lib/store';
import { useSerialBridge } from '../lib/serialBridge';
import { useBleUart } from '../lib/bleUart';
import { useWsBridge } from '../lib/wsBridge';
import { TRANSPORT_LONG, TRANSPORT_SHORT, transportFromConfig } from '../lib/bridgeProtocol';
import { ledModeColor, ledModeName } from '../lib/flight';
import { describeTrigger } from '../lib/automationText';
import { formatDateLong, formatDateTime, relativeTime } from '../lib/utils';
import { DroneVisual } from '../components/DroneVisual';
import { DeviceCard } from '../components/DeviceCard';
import { EventItem } from '../components/EventItem';
import { EmptyState, Spinner, StatusDot, Switch } from '../components/ui';

interface DashboardProps {
  onNavigate: (page: PageId) => void;
  onOpenDevice: (id: string) => void;
  onOpenFlight: (droneId?: string) => void;
  onOpenAddDevice: (preselect?: { pluginId: string; typeId: string }) => void;
}

export function Dashboard({ onNavigate, onOpenDevice, onOpenFlight, onOpenAddDevice }: DashboardProps) {
  const { state, plugins, toggleAutomation, runAutomation, notify } = useStore();
  const serial = useSerialBridge();
  const ble = useBleUart();
  const ws = useWsBridge();
  const [runningId, setRunningId] = useState<string | null>(null);
  const now = Date.now();

  const drones = state.devices.filter((d) => d.kind === 'drone');
  const drone = drones.find((d) => d.favorite) ?? drones[0];
  const droneOnline = drone ? isPluginEnabled(state, drone.pluginId) : false;
  const droneTransport = transportFromConfig(drone?.config);
  const activeBridgeStatus = droneTransport === 'serial' ? serial.status : droneTransport === 'ble' ? ble.status : ws.status;
  const bridgeConnected = activeBridgeStatus === 'connected';
  const bridgeDetail =
    droneTransport === 'serial' ? `${serial.baud} Baud` : droneTransport === 'ble' ? ble.deviceName || 'BLE UART' : ws.url || 'WebSocket';
  const ledColor = drone ? ledModeColor(Number(drone.state.ledMode ?? 0)) : '#c9f43d';

  const onlineCount = state.devices.filter(
    (d) => isPluginEnabled(state, d.pluginId) && (d.kind !== 'uart' || ble.status === 'connected'),
  ).length;
  const enabledPlugins = resolvePlugins(state).filter((p) => p.enabled && p.installed);
  const activeAutomations = state.automations.filter((a) => a.enabled);
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const eventsToday = state.events.filter((e) => e.ts >= startOfDay.getTime()).length;

  const sortedDevices = useMemo(
    () => [...state.devices].sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.createdAt - a.createdAt),
    [state.devices],
  );

  const runNow = async (id: string, name: string) => {
    setRunningId(id);
    const ok = await runAutomation(id, 'manual');
    setRunningId(null);
    if (!ok) notify(`„${name}“ konnte nicht ausgeführt werden.`, 'warn');
  };

  return (
    <div className="page dashboard-page">
      {/* HERO */}
      <section className="dash-hero">
        <div className="hero-copy">
          <div className="eyebrow">Kontrollzentrum · {formatDateLong(new Date())}</div>
          <h1>
            Ein Cockpit für <span className="accent-text">alles</span>, was du steuerst.
          </h1>
          <p className="hero-lead">
            Steuere die Chameleon-Drohne im Flugstudio, verbinde Geräte über Plugins und lasse Automationen den Rest erledigen.
          </p>
          <div className="hero-actions">
            <button
              type="button"
              className="btn primary btn-lg"
              onClick={() => (drone ? onOpenFlight(drone.id) : onOpenAddDevice({ pluginId: 'chameleon-drone', typeId: 'chameleon' }))}
            >
              <Rocket size={18} /> Flugstudio öffnen
            </button>
            <button type="button" className="btn btn-lg" onClick={() => onOpenAddDevice()}>
              <Plus size={17} /> Gerät hinzufügen
            </button>
          </div>
          <div className="hero-detected">
            <Sparkles size={14} />
            <span>
              Aus deinem Foto erkannt: <strong>Chameleon RC Drone</strong> · Smyths Toys Ref. {DRONE_MODEL.ref}
            </span>
          </div>
        </div>

        <div className="hero-visual">
          <div className="hero-visual-glow" style={{ background: `radial-gradient(circle, ${ledColor}30, transparent 65%)` }} />
          <div className="hero-orbit hero-orbit-1" />
          <div className="hero-orbit hero-orbit-2" />
          <div className="hero-drone">
            <DroneVisual size={340} idle ledColor={ledColor} />
          </div>
          <div className="float-chip chip-a">
            <span className="chip-dot" style={{ background: ledColor }} />
            <div>
              <small>LED-Modus</small>
              <strong>{drone ? ledModeName(Number(drone.state.ledMode ?? 0)) : 'Regenbogen'}</strong>
            </div>
          </div>
          <div className="float-chip chip-b">
            <Radio size={15} />
            <div>
              <small>Funk & Reichweite</small>
              <strong>2,4 GHz · 30 m</strong>
            </div>
          </div>
          <div className="float-chip chip-c">
            <span className={`live-dot ${serial.status === 'connected' ? 'is-live' : ''}`} />
            <div>
              <small>Status</small>
              <strong>{serial.status === 'connected' ? 'Bridge verbunden' : 'Simulator bereit'}</strong>
            </div>
          </div>
        </div>
      </section>

      {/* STATS */}
      <section className="stats-row" aria-label="Systemübersicht">
        <button type="button" className="stat-card" onClick={() => onNavigate('devices')}>
          <span className="stat-icon tone-cyan"><Layers size={18} /></span>
          <div className="stat-main">
            <span className="stat-label">Geräte online</span>
            <strong>{onlineCount}<small> / {state.devices.length}</small></strong>
            <span className="stat-sub">{state.devices.length - onlineCount === 0 ? 'Alle erreichbar' : `${state.devices.length - onlineCount} offline`}</span>
          </div>
          <ArrowUpRight size={16} className="stat-arrow" />
        </button>
        <button type="button" className="stat-card" onClick={() => onNavigate('automations')}>
          <span className="stat-icon tone-accent"><Workflow size={18} /></span>
          <div className="stat-main">
            <span className="stat-label">Automationen aktiv</span>
            <strong>{activeAutomations.length}<small> / {state.automations.length}</small></strong>
            <span className="stat-sub">{state.automations.reduce((n, a) => n + a.runCount, 0)} Ausführungen gesamt</span>
          </div>
          <ArrowUpRight size={16} className="stat-arrow" />
        </button>
        <button type="button" className="stat-card" onClick={() => onNavigate('plugins')}>
          <span className="stat-icon tone-violet"><Zap size={18} /></span>
          <div className="stat-main">
            <span className="stat-label">Plugins aktiv</span>
            <strong>{enabledPlugins.length}<small> / {plugins.length}</small></strong>
            <span className="stat-sub">{plugins.filter((p) => !p.builtin).length} eigene importiert</span>
          </div>
          <ArrowUpRight size={16} className="stat-arrow" />
        </button>
        <button type="button" className="stat-card" onClick={() => onNavigate('connections')}>
          <span className={`stat-icon ${bridgeConnected ? 'tone-ok' : 'tone-warn'}`}><Cable size={18} /></span>
          <div className="stat-main">
            <span className="stat-label">Bridge-Status</span>
            <strong className="stat-text">{bridgeConnected ? 'Verbunden' : 'Simulator'}</strong>
            <span className="stat-sub">{bridgeConnected ? `${TRANSPORT_LONG[droneTransport]} · ${bridgeDetail}` : 'USB, Bluetooth oder WLAN'}</span>
          </div>
          <ArrowUpRight size={16} className="stat-arrow" />
        </button>
      </section>

      {/* FLAGSHIP + AUTOMATIONS */}
      <section className="dash-main-grid">
        {drone ? (
          <article className="flagship-card">
            <div className="flagship-copy">
              <div className="eyebrow">Dein Gerät aus dem Foto</div>
              <h2>Chameleon Drohne</h2>
              <p>
                Der leichte RGB-LED-Quadrocopter von Smyths Toys mit Höhenhaltung, Headless-Modus und drei Geschwindigkeitsstufen – hier im Cockpit mit Flugsimulator und Bridge-Anbindung.
              </p>
              <div className="spec-pills">
                <span><Radio size={13} /> 2,4 GHz</span>
                <span><Clock size={13} /> 6 min Flugzeit</span>
                <span><Activity size={13} /> 30 m Reichweite</span>
                <span><Sparkles size={13} /> RGB-LED</span>
              </div>
              <div className="flagship-actions">
                <button type="button" className="btn primary" onClick={() => onOpenFlight(drone.id)} disabled={!droneOnline}>
                  <Play size={16} /> Flugstudio öffnen
                </button>
                <button type="button" className="btn" onClick={() => onNavigate('connections')}>
                  <Usb size={16} /> Bridge koppeln
                </button>
              </div>
              {!droneOnline && <p className="form-error">Das Drohnen-Plugin ist deaktiviert. Aktiviere es auf der Plugin-Seite.</p>}
            </div>
            <div className="flagship-visual">
              <DroneVisual size={250} idle={droneOnline} ledColor={ledColor} showGlow={false} />
              <div className="flagship-panel">
                <div className="flagship-panel-row">
                  <span>Akku</span>
                  <strong>{Math.round(Number(drone.state.battery ?? 0))} %</strong>
                </div>
                <div className="mini-bar accent-bar">
                  <span style={{ width: `${Math.max(0, Math.min(100, Number(drone.state.battery ?? 0)))}%` }} />
                </div>
                <div className="flagship-panel-meta">
                  <span className="chip chip-xs">{drone.config.mode === 'bridge' ? TRANSPORT_LONG[droneTransport] : 'Simulator'}</span>
                  <span className="mono">Ref. {DRONE_MODEL.ref}</span>
                </div>
              </div>
            </div>
          </article>
        ) : (
          <article className="panel flagship-empty">
            <DroneVisual size={170} idle ledColor="#c9f43d" showGlow={false} />
            <div>
              <div className="eyebrow">Chameleon RC Drone</div>
              <h2>Drohne fehlt noch</h2>
              <p>Füge das Plugin-Gerät „Chameleon Drohne“ hinzu, um das Flugstudio mit Simulator und Bridge (USB, Bluetooth, WLAN) zu nutzen.</p>
              <button type="button" className="btn primary" onClick={() => onOpenAddDevice({ pluginId: 'chameleon-drone', typeId: 'chameleon' })}>
                <Plus size={16} /> Drohne hinzufügen
              </button>
            </div>
          </article>
        )}

        <aside className="panel quick-automations">
          <header className="panel-head">
            <div>
              <div className="eyebrow">Automatisch</div>
              <h3>Automationen</h3>
            </div>
            <button type="button" className="link-btn" onClick={() => onNavigate('automations')}>
              Alle <ArrowRight size={14} />
            </button>
          </header>
          <div className="quick-auto-list">
            {state.automations.slice(0, 4).map((auto) => (
              <div key={auto.id} className={`quick-auto-row ${auto.enabled ? '' : 'is-paused'}`}>
                <span className="quick-auto-icon"><Workflow size={16} /></span>
                <div className="quick-auto-text">
                  <strong>{auto.name}</strong>
                  <span>{describeTrigger(auto.trigger, state)}</span>
                </div>
                <button
                  type="button"
                  className="icon-btn icon-btn-sm"
                  onClick={() => void runNow(auto.id, auto.name)}
                  disabled={runningId === auto.id}
                  aria-label={`${auto.name} jetzt ausführen`}
                  title="Jetzt ausführen"
                >
                  {runningId === auto.id ? <Spinner size={14} /> : <Play size={14} />}
                </button>
                <Switch
                  checked={auto.enabled}
                  onChange={(next) => toggleAutomation(auto.id, next)}
                  label={`${auto.name} aktivieren oder pausieren`}
                  size="sm"
                />
              </div>
            ))}
            {state.automations.length === 0 && (
              <EmptyState
                icon={<Workflow size={22} />}
                title="Noch keine Automation"
                text="Verbinde Geräte und lasse Abläufe automatisch starten."
                action={<button type="button" className="btn btn-sm" onClick={() => onNavigate('automations')}>Automation erstellen</button>}
              />
            )}
          </div>
          <div className="quick-auto-foot">
            <ShieldCheck size={14} />
            <span>{activeAutomations.length} aktiv · {eventsToday} Ereignisse heute</span>
          </div>
        </aside>
      </section>

      {/* DEVICES */}
      <section className="dash-section">
        <header className="section-head">
          <div>
            <div className="eyebrow">Steuerung</div>
            <h2>Deine Geräte</h2>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => onNavigate('devices')}>
            Alle Geräte <ArrowRight size={14} />
          </button>
        </header>
        {sortedDevices.length === 0 ? (
          <EmptyState
            icon={<Layers size={24} />}
            title="Noch keine Geräte"
            text="Füge dein erstes Gerät über eine Plugin-Vorlage hinzu."
            action={<button type="button" className="btn primary" onClick={() => onOpenAddDevice()}><Plus size={16} /> Gerät hinzufügen</button>}
          />
        ) : (
          <div className="device-grid">
            {sortedDevices.slice(0, 4).map((device) => (
              <DeviceCard key={device.id} device={device} onOpen={onOpenDevice} onOpenFlight={(id) => onOpenFlight(id)} />
            ))}
          </div>
        )}
      </section>

      {/* EVENTS + BRIDGE */}
      <section className="dash-bottom-grid">
        <div className="panel events-preview">
          <header className="panel-head">
            <div>
              <div className="eyebrow">Protokoll</div>
              <h3>Letzte Ereignisse</h3>
            </div>
            <button type="button" className="link-btn" onClick={() => onNavigate('events')}>
              Alle ansehen <ArrowRight size={14} />
            </button>
          </header>
          <div className="events-preview-list">
            {state.events.slice(0, 5).map((event) => (
              <EventItem key={event.id} event={event} compact />
            ))}
            {state.events.length === 0 && <p className="field-hint">Noch keine Ereignisse aufgezeichnet.</p>}
          </div>
        </div>

        <div className="panel bridge-promo">
          <div className="bridge-promo-head">
            <span className="bridge-promo-icon"><Usb size={22} /></span>
            <div>
              <div className="eyebrow">Hardware-Bridge</div>
              <h3>Bereit für echte Flüge?</h3>
            </div>
          </div>
          <p>
            KERN sendet nicht direkt auf 2,4 GHz. Eine Bridge (z. B. ESP32 + nRF24L01) übersetzt die JSON-Befehle aus KERN in Funkpakete – per USB, Bluetooth LE oder WLAN.
          </p>
          <ol className="bridge-steps">
            <li><span>01</span> Bridge mit dem JSON-Zeilenprotokoll verbinden</li>
            <li><span>02</span> Im Flugstudio „Bridge“ und den Bridge-Weg wählen</li>
            <li><span>03</span> Scharfschalten und abheben</li>
          </ol>
          <div className="bridge-promo-foot">
            <span className={`chip ${bridgeConnected ? 'chip-ok' : ''}`}>
              <StatusDot tone={bridgeConnected ? 'ok' : 'idle'} /> {bridgeConnected ? 'Bridge verbunden' : 'Nicht verbunden'}
            </span>
            <button type="button" className="btn primary btn-sm" onClick={() => onNavigate('connections')}>
              <Cable size={15} /> Bridge & Protokoll
            </button>
          </div>
          <span className="bridge-promo-meta mono">{bridgeConnected ? `${TRANSPORT_SHORT[droneTransport]} · ${bridgeDetail}` : 'USB · Bluetooth LE · WLAN'}</span>
        </div>
      </section>

      <footer className="dash-foot">
        <span>Stand: {formatDateTime(now)}</span>
        <span>Alle Daten bleiben lokal in diesem Browser.</span>
      </footer>
    </div>
  );
}
