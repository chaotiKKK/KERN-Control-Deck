import { useMemo, useState } from 'react';
import { ArrowRight, Cable, Plus, Search, Layers, X } from 'lucide-react';
import type { PageId } from '../types';
import { isPluginEnabled } from '../data/plugins';
import { useStore } from '../lib/store';
import { useBleUart } from '../lib/bleUart';
import { DeviceCard } from '../components/DeviceCard';
import { EmptyState, PageHeader } from '../components/ui';

interface DevicesProps {
  onOpenDevice: (id: string) => void;
  onOpenAddDevice: (preselect?: { pluginId: string; typeId: string }) => void;
  onOpenFlight: (droneId: string) => void;
  onNavigate: (page: PageId) => void;
}

type Filter = 'all' | 'online' | 'offline' | 'fav';

export function Devices({ onOpenDevice, onOpenAddDevice, onOpenFlight, onNavigate }: DevicesProps) {
  const { state } = useStore();
  const ble = useBleUart();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [pluginFilter, setPluginFilter] = useState('all');

  const pluginOptions = useMemo(() => {
    const ids = Array.from(new Set(state.devices.map((d) => d.pluginId)));
    return ids.map((id) => ({ id, name: state.customPlugins.find((p) => p.id === id)?.name ?? pluginName(state, id) }));
  }, [state]);

  const counts = useMemo(() => {
    let online = 0;
    for (const d of state.devices) {
      if (isPluginEnabled(state, d.pluginId) && (d.kind !== 'uart' || ble.status === 'connected')) online += 1;
    }
    return {
      all: state.devices.length,
      online,
      offline: state.devices.length - online,
      fav: state.devices.filter((d) => d.favorite).length,
    };
  }, [state, ble.status]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.devices
      .filter((d) => {
        const online = isPluginEnabled(state, d.pluginId) && (d.kind !== 'uart' || ble.status === 'connected');
        if (filter === 'online' && !online) return false;
        if (filter === 'offline' && online) return false;
        if (filter === 'fav' && !d.favorite) return false;
        if (pluginFilter !== 'all' && d.pluginId !== pluginFilter) return false;
        if (q && !`${d.name} ${d.room} ${d.kind} ${pluginName(state, d.pluginId)}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.createdAt - a.createdAt);
  }, [state, filter, query, pluginFilter, ble.status]);

  const filterButtons: { id: Filter; label: string; count: number }[] = [
    { id: 'all', label: 'Alle', count: counts.all },
    { id: 'online', label: 'Online', count: counts.online },
    { id: 'offline', label: 'Offline', count: counts.offline },
    { id: 'fav', label: 'Favoriten', count: counts.fav },
  ];

  return (
    <div className="page devices-page">
      <PageHeader
        eyebrow="Geräteverwaltung"
        title="Geräte"
        description={`${counts.all} Geräte aus ${state.plugins.filter((p) => p.enabled).length} aktiven Plugins. Steuere direkt vom Dashboard oder öffne die Detailansicht.`}
        actions={
          <>
            <button type="button" className="btn" onClick={() => onNavigate('connections')}>
              <Cable size={16} /> Bridge koppeln
            </button>
            <button type="button" className="btn primary" onClick={() => onOpenAddDevice()}>
              <Plus size={16} /> Gerät hinzufügen
            </button>
          </>
        }
      />

      <div className="toolbar panel">
        <div className="filter-chips" role="group" aria-label="Geräte filtern">
          {filterButtons.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`filter-chip ${filter === f.id ? 'is-active' : ''}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label} <span>{f.count}</span>
            </button>
          ))}
        </div>
        <div className="toolbar-right">
          {pluginOptions.length > 1 && (
            <select className="input select select-sm" value={pluginFilter} onChange={(e) => setPluginFilter(e.target.value)} aria-label="Nach Plugin filtern">
              <option value="all">Alle Plugins</option>
              {pluginOptions.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          )}
          <div className="search-field">
            <Search size={15} />
            <input
              type="search"
              className="input search-input"
              placeholder="Gerät oder Raum suchen…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Geräte durchsuchen"
            />
            {query && (
              <button type="button" className="search-clear" onClick={() => setQuery('')} aria-label="Suche leeren">
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      </div>

      {state.devices.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<Layers size={26} />}
            title="Noch keine Geräte"
            text="Lege dein erstes Gerät über eine Plugin-Vorlage an – zum Beispiel die Chameleon-Drohne, ein Licht oder eine Steckdose."
            action={
              <button type="button" className="btn primary" onClick={() => onOpenAddDevice()}>
                <Plus size={16} /> Gerät hinzufügen
              </button>
            }
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<Search size={24} />}
            title="Keine Treffer"
            text="Kein Gerät passt zu den aktuellen Filtern. Setze die Filter zurück oder suche anders."
            action={
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setFilter('all');
                  setQuery('');
                  setPluginFilter('all');
                }}
              >
                Filter zurücksetzen
              </button>
            }
          />
        </div>
      ) : (
        <div className="device-grid device-grid-lg">
          {filtered.map((device) => (
            <DeviceCard key={device.id} device={device} onOpen={onOpenDevice} onOpenFlight={onOpenFlight} />
          ))}
        </div>
      )}

      <div className="panel devices-footer-cta">
        <div>
          <div className="eyebrow">Mehr Möglichkeiten</div>
          <h3>Weitere Gerätetypen oder eigene Webhooks?</h3>
          <p>Plugins bringen fertige Vorlagen mit. Eigene Plugins verbinden per JSON-Manifest beliebige HTTP-Aktionen.</p>
        </div>
        <div className="devices-footer-actions">
          <button type="button" className="btn btn-sm" onClick={() => onNavigate('plugins')}>
            Plugins verwalten <ArrowRight size={14} />
          </button>
          <button type="button" className="btn btn-sm primary" onClick={() => onOpenAddDevice()}>
            <Plus size={14} /> Gerät hinzufügen
          </button>
        </div>
      </div>
    </div>
  );
}

function pluginName(state: ReturnType<typeof useStore>['state'], id: string): string {
  const builtin: Record<string, string> = {
    'chameleon-drone': 'Chameleon RC Drone',
    'smart-home': 'Smart Home Basis',
    'http-webhook': 'HTTP & Webhook',
    'ble-uart': 'Bluetooth LE UART',
  };
  return state.customPlugins.find((p) => p.id === id)?.name ?? builtin[id] ?? id;
}
