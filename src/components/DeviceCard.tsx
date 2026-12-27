import { ChevronRight, Star } from 'lucide-react';
import type { Device } from '../types';
import { findPlugin, isPluginEnabled } from '../data/plugins';
import { useStore } from '../lib/store';
import { useBleUart } from '../lib/bleUart';
import { TRANSPORT_SHORT, transportFromConfig } from '../lib/bridgeProtocol';
import { clamp, formatTemp } from '../lib/utils';
import { DeviceIcon, StatusDot, Switch } from './ui';

interface DeviceCardProps {
  device: Device;
  onOpen: (id: string) => void;
  onOpenFlight?: (id: string) => void;
}

export function DeviceCard({ device, onOpen, onOpenFlight }: DeviceCardProps) {
  const { state, toggleFavorite, setDeviceState } = useStore();
  const ble = useBleUart();
  const plugin = findPlugin(state, device.pluginId);
  const online = isPluginEnabled(state, device.pluginId) && (device.kind !== 'uart' || ble.status === 'connected');
  const unit = state.settings.temperatureUnit;

  const togglePower = (next: boolean) => {
    if (!online) return;
    const patch: Record<string, unknown> = { power: next };
    if (device.kind === 'plug') patch.powerDraw = next ? 42.5 : 0;
    setDeviceState(device.id, patch, {
      title: `${device.name} ${next ? 'eingeschaltet' : 'ausgeschaltet'}`,
      detail: plugin?.name,
      level: 'success',
    });
  };

  const brightness = clamp(Number(device.state.brightness ?? 0), 0, 100);
  const color = String(device.state.color ?? '#ffd166');

  return (
    <article
      className={`device-card ${online ? '' : 'is-offline'} kind-${device.kind}`}
      role="button"
      tabIndex={0}
      onClick={(e) => {
        const target = e.target as HTMLElement | null;
        if (target && target !== e.currentTarget && target.closest('button, a, input, select, textarea')) return;
        onOpen(device.id);
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(device.id);
        }
      }}
      aria-label={`${device.name} öffnen`}
    >
      <div className="device-card-top">
        <span className="device-icon" style={device.kind === 'light' && device.state.power ? { color, background: `${color}1f`, borderColor: `${color}44` } : undefined}>
          <DeviceIcon name={device.icon} size={20} />
        </span>
        <div className="device-card-status">
          <StatusDot tone={online ? 'ok' : 'idle'} />
          <span>{online ? 'Online' : 'Offline'}</span>
        </div>
        <button
          type="button"
          className={`star-btn ${device.favorite ? 'is-fav' : ''}`}
          aria-label={device.favorite ? 'Favorit entfernen' : 'Als Favorit markieren'}
          title={device.favorite ? 'Favorit entfernen' : 'Als Favorit markieren'}
          onClick={(e) => {
            e.stopPropagation();
            toggleFavorite(device.id);
          }}
        >
          <Star size={16} fill={device.favorite ? 'currentColor' : 'none'} />
        </button>
      </div>

      <div className="device-card-title">
        <h3>{device.name}</h3>
        <p>
          {device.room} <span>·</span> {plugin?.name ?? 'Unbekanntes Plugin'}
        </p>
      </div>

      <div className="device-card-control">
        {device.kind === 'light' && (
          <>
            <div className="quick-row">
              <span className="quick-label">Licht</span>
              <Switch checked={Boolean(device.state.power) && online} disabled={!online} onChange={togglePower} label={`${device.name} ein- oder ausschalten`} size="sm" />
            </div>
            <div className="mini-bar">
              <span style={{ width: `${device.state.power ? brightness : 0}%`, background: color }} />
            </div>
            <div className="mini-meta">
              <span>{device.state.power ? `${Math.round(brightness)} %` : 'Aus'}</span>
              <span className="color-dot" style={{ background: color }} />
            </div>
          </>
        )}
        {device.kind === 'plug' && (
          <>
            <div className="quick-row">
              <span className="quick-label">Steckdose</span>
              <Switch checked={Boolean(device.state.power) && online} disabled={!online} onChange={togglePower} label={`${device.name} ein- oder ausschalten`} size="sm" tone="cyan" />
            </div>
            <div className="mini-meta">
              <span>{device.state.power ? 'In Betrieb' : 'Bereit'}</span>
              <span className="mono">{device.state.power ? `${Number(device.state.powerDraw ?? 42.5).toFixed(1)} W` : '0,0 W'}</span>
            </div>
          </>
        )}
        {device.kind === 'sensor' && (
          <div className="sensor-readout">
            <div>
              <strong>{formatTemp(Number(device.state.temperature ?? 0), unit)}</strong>
              <span>Temperatur</span>
            </div>
            <div>
              <strong>{Math.round(Number(device.state.humidity ?? 0))} %</strong>
              <span>Feuchte</span>
            </div>
          </div>
        )}
        {device.kind === 'drone' && (
          <>
            <div className="mini-bar accent-bar">
              <span style={{ width: `${clamp(Number(device.state.battery ?? 0), 0, 100)}%` }} />
            </div>
            <div className="mini-meta">
              <span>Akku {Math.round(Number(device.state.battery ?? 0))} %</span>
              <span className="chip chip-xs">{device.config.mode === 'bridge' ? TRANSPORT_SHORT[transportFromConfig(device.config)] : 'Simulator'}</span>
            </div>
            {onOpenFlight && (
              <button
                type="button"
                className="btn primary btn-block btn-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenFlight(device.id);
                }}
              >
                Flugstudio öffnen
              </button>
            )}
          </>
        )}
        {device.kind === 'http' && (
          <>
            <div className="quick-row">
              <span className="quick-label mono ellipsis">{device.config.baseUrl || 'Keine URL gesetzt'}</span>
            </div>
            <div className="mini-meta">
              <span>{device.state.lastAt ? `Zuletzt HTTP ${device.state.lastStatus ?? '–'}` : 'Noch keine Anfrage'}</span>
            </div>
          </>
        )}
        {device.kind === 'uart' && (
          <>
            <div className="quick-row">
              <span className="quick-label">Bluetooth LE</span>
              <span className={`chip chip-xs ${ble.status === 'connected' ? 'chip-ok' : ''}`}>{ble.status === 'connected' ? ble.deviceName || 'Verbunden' : 'Getrennt'}</span>
            </div>
            <div className="mini-meta">
              <span>UART-Terminal in den Details</span>
            </div>
          </>
        )}
      </div>

      <div className="device-card-foot">
        <span className="device-id mono">{device.id}</span>
        <span className="device-open">
          Details <ChevronRight size={14} />
        </span>
      </div>
    </article>
  );
}
