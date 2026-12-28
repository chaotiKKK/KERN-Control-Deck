import {
  Blocks,
  Cable,
  Layers,
  LayoutDashboard,
  Rocket,
  ScrollText,
  Settings2,
  Workflow,
  X,
} from 'lucide-react';
import type { PageId } from '../types';
import { useStore } from '../lib/store';
import { useSerialBridge } from '../lib/serialBridge';
import { useBleUart } from '../lib/bleUart';
import { useWsBridge } from '../lib/wsBridge';
import { TRANSPORT_LONG, transportFromConfig } from '../lib/bridgeProtocol';
import { BrandMark, StatusDot } from './ui';

interface SidebarProps {
  page: PageId;
  open: boolean;
  onClose: () => void;
  onNavigate: (page: PageId) => void;
}

const NAV_MAIN: { id: PageId; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Übersicht', icon: LayoutDashboard },
  { id: 'flight', label: 'Flugstudio', icon: Rocket },
  { id: 'drohnenpilot', label: 'DrohnenPilot · WLAN', icon: Rocket },
  { id: 'devices', label: 'Geräte', icon: Layers },
  { id: 'automations', label: 'Automationen', icon: Workflow },
];

const NAV_SYSTEM: { id: PageId; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'plugins', label: 'Plugins', icon: Blocks },
  { id: 'connections', label: 'Verbindungen', icon: Cable },
  { id: 'events', label: 'Ereignisse', icon: ScrollText },
];

export function Sidebar({ page, open, onClose, onNavigate }: SidebarProps) {
  const { state, plugins } = useStore();
  const serial = useSerialBridge();
  const ble = useBleUart();
  const ws = useWsBridge();

  const drone = state.devices.find((d) => d.kind === 'drone');
  const transport = transportFromConfig(drone?.config);
  const bridgeStatus = transport === 'serial' ? serial.status : transport === 'ble' ? ble.status : ws.status;
  const bridgeConnected = bridgeStatus === 'connected';
  const bridgeDetail =
    transport === 'serial' ? `${serial.baud} Baud` : transport === 'ble' ? ble.deviceName || 'BLE UART' : ws.url || 'WLAN';

  const activeAutos = state.automations.filter((a) => a.enabled).length;
  const enabledPlugins = plugins.filter((p) => p.enabled && p.installed).length;
  const onlineDevices = state.devices.filter((d) => plugins.find((p) => p.id === d.pluginId)?.enabled).length;

  const badges: Partial<Record<PageId, string | number>> = {
    devices: onlineDevices,
    automations: activeAutos,
    plugins: enabledPlugins,
  };

  const go = (id: PageId) => {
    onNavigate(id);
    onClose();
  };

  return (
    <>
      <div className={`sidebar-overlay ${open ? 'is-open' : ''}`} onClick={onClose} />
      <aside className={`sidebar ${open ? 'is-open' : ''}`} aria-label="Hauptnavigation">
        <div className="sidebar-top">
          <BrandMark />
          <button type="button" className="icon-btn sidebar-close" onClick={onClose} aria-label="Navigation schließen">
            <X size={18} />
          </button>
        </div>

        <nav className="sidebar-nav">
          <div className="nav-label">Steuerung</div>
          {NAV_MAIN.map((item) => {
            const Icon = item.icon;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${active ? 'is-active' : ''}`}
                onClick={() => go(item.id)}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={18} strokeWidth={1.9} />
                <span>{item.label}</span>
                {badges[item.id] !== undefined && <em>{badges[item.id]}</em>}
              </button>
            );
          })}

          <div className="nav-label nav-label-2">Erweiterungen</div>
          {NAV_SYSTEM.map((item) => {
            const Icon = item.icon;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${active ? 'is-active' : ''}`}
                onClick={() => go(item.id)}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={18} strokeWidth={1.9} />
                <span>{item.label}</span>
                {badges[item.id] !== undefined && <em>{badges[item.id]}</em>}
                {item.id === 'connections' && (serial.status === 'connected' || ble.status === 'connected') && (
                  <span className="nav-live"><StatusDot tone="ok" pulse /></span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-spacer" />

        <button type="button" className={`nav-item nav-settings ${page === 'settings' ? 'is-active' : ''}`} onClick={() => go('settings')}>
          <Settings2 size={18} strokeWidth={1.9} />
          <span>Einstellungen</span>
        </button>

        <button type="button" className="side-bridge" onClick={() => go('connections')}>
          <div className="side-bridge-top">
            <span className="side-bridge-label">
              <StatusDot tone={bridgeConnected ? 'ok' : 'idle'} pulse={bridgeConnected} />
              Bridge
            </span>
            <span className="side-bridge-state">{bridgeConnected ? `${TRANSPORT_LONG[transport]} · ${bridgeDetail}` : 'Bridge getrennt'}</span>
          </div>
          <p>
            {bridgeConnected
              ? `${bridgeDetail} verbunden · Protokoll & Monitor öffnen`
              : 'Bridge per USB, Bluetooth LE oder WLAN koppeln.'}
          </p>
        </button>

        <div className="sidebar-foot">
          <span>KERN v1.1</span>
          <span>Lokal · kein Cloud-Zwang</span>
        </div>
      </aside>
    </>
  );
}
