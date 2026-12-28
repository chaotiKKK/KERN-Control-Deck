import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Blocks,
  Cable,
  Download,
  Layers,
  LayoutDashboard,
  Plus,
  Rocket,
  ScrollText,
  Settings2,
  Usb,
  Workflow,
} from 'lucide-react';
import type { PageId } from './types';
import { useStore } from './lib/store';
import { runtimeLabel } from './lib/platform';
import { downloadText, formatDateTime } from './lib/utils';
import { Sidebar } from './components/Sidebar';
import { Topbar } from './components/Topbar';
import { CommandPalette, type CommandItem } from './components/CommandPalette';
import { AddDeviceModal } from './components/AddDeviceModal';
import { DeviceDrawer } from './components/DeviceDrawer';
import { ToastStack } from './components/ui';
import { Dashboard } from './pages/Dashboard';
import { FlightStudio } from './pages/FlightStudio';
import { DrohnenPilot } from './pages/DrohnenPilot';
import { Devices } from './pages/Devices';
import { Automations } from './pages/Automations';
import { Plugins } from './pages/Plugins';
import { Connections } from './pages/Connections';
import { Events } from './pages/Events';
import { Settings } from './pages/Settings';

const PAGE_IDS: PageId[] = ['dashboard', 'flight', 'drohnenpilot', 'devices', 'automations', 'plugins', 'connections', 'events', 'settings'];

function parseHash(): { page: PageId | null; params: URLSearchParams } {
  const raw = window.location.hash.replace(/^#\/?/, '');
  if (!raw) return { page: null, params: new URLSearchParams() };
  const [path, query = ''] = raw.split('?');
  const page = PAGE_IDS.includes(path as PageId) ? (path as PageId) : null;
  return { page, params: new URLSearchParams(query) };
}

interface AddDeviceState {
  open: boolean;
  preselect: { pluginId: string; typeId: string } | null;
}

export default function App() {
  const { state, exportState, addEvent, notify } = useStore();
  const initialRoute = useMemo(() => parseHash(), []);
  const [page, setPage] = useState<PageId>(() => initialRoute.page ?? state.settings.startPage ?? 'dashboard');
  const [params, setParams] = useState<URLSearchParams>(initialRoute.params);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [addDevice, setAddDevice] = useState<AddDeviceState>({ open: false, preselect: null });

  const navigate = useCallback((next: PageId, nextParams?: Record<string, string>) => {
    const qs = nextParams ? new URLSearchParams(nextParams).toString() : '';
    const hash = `#/${next}${qs ? `?${qs}` : ''}`;
    setSelectedDeviceId(null);
    setSidebarOpen(false);
    if (window.location.hash === hash) {
      setPage(next);
      setParams(new URLSearchParams(qs));
    } else {
      window.location.hash = hash;
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    if (!window.location.hash) {
      window.history.replaceState(null, '', `#/${page}`);
    }
    const onHash = () => {
      const parsed = parseHash();
      setPage(parsed.page ?? 'dashboard');
      setParams(parsed.params);
      setSelectedDeviceId(null);
      setSidebarOpen(false);
      window.scrollTo({ top: 0, behavior: 'auto' });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    document.documentElement.dataset.accent = state.settings.accent;
    document.documentElement.dataset.reduceMotion = state.settings.reduceMotion ? 'true' : 'false';
  }, [state.settings.accent, state.settings.reduceMotion]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const openAddDevice = useCallback((preselect?: { pluginId: string; typeId: string }) => {
    setAddDevice({ open: true, preselect: preselect ?? null });
  }, []);

  const openFlight = useCallback(
    (droneId?: string) => {
      navigate('flight', droneId ? { device: droneId } : undefined);
    },
    [navigate],
  );

  const commands = useMemo<CommandItem[]>(() => {
    const nav: CommandItem[] = [
      { id: 'nav-dashboard', label: 'Übersicht', group: 'Navigation', icon: <LayoutDashboard size={17} />, hint: 'Dashboard & Status', run: () => navigate('dashboard'), keywords: 'home dashboard start' },
      { id: 'nav-flight', label: 'Flugstudio', group: 'Navigation', icon: <Rocket size={17} />, hint: 'Chameleon-Drohne steuern', run: () => navigate('flight'), keywords: 'drohne drone fliegen bridge funk' },
      { id: 'nav-drohnenpilot', label: 'DrohnenPilot · WLAN', group: 'Navigation', icon: <Rocket size={17} />, hint: 'WLAN-Profile, Verbindung und Paketdiagnose', run: () => navigate('drohnenpilot'), keywords: 'e88 wlan simulation pakete' },
      { id: 'nav-devices', label: 'Geräte', group: 'Navigation', icon: <Layers size={17} />, hint: 'Alle Geräte verwalten', run: () => navigate('devices'), keywords: 'devices' },
      { id: 'nav-automations', label: 'Automationen', group: 'Navigation', icon: <Workflow size={17} />, hint: 'Regeln & Abläufe', run: () => navigate('automations'), keywords: 'regeln szenen' },
      { id: 'nav-plugins', label: 'Plugins', group: 'Navigation', icon: <Blocks size={17} />, hint: 'Erweiterungen verwalten', run: () => navigate('plugins'), keywords: 'erweiterungen import' },
      { id: 'nav-connections', label: 'Verbindungen', group: 'Navigation', icon: <Cable size={17} />, hint: 'Bridge, Bluetooth, WLAN & Protokoll', run: () => navigate('connections'), keywords: 'serial bluetooth wlan websocket bridge webhook' },
      { id: 'nav-events', label: 'Ereignisse', group: 'Navigation', icon: <ScrollText size={17} />, hint: 'Aktivitätsprotokoll', run: () => navigate('events'), keywords: 'log protokoll' },
      { id: 'nav-settings', label: 'Einstellungen', group: 'Navigation', icon: <Settings2 size={17} />, hint: 'Darstellung, Daten & Backup', run: () => navigate('settings'), keywords: 'settings backup export import' },
    ];
    const actions: CommandItem[] = [
      { id: 'act-add-device', label: 'Gerät hinzufügen', group: 'Aktionen', icon: <Plus size={17} />, hint: 'Neue Plugin-Vorlage anlegen', run: () => openAddDevice(), keywords: 'neu erstellen add' },
      { id: 'act-flight', label: 'Flugstudio öffnen', group: 'Aktionen', icon: <Rocket size={17} />, hint: 'Chameleon-Cockpit starten', run: () => navigate('flight'), keywords: 'drohne start' },
      { id: 'act-bridge', label: 'Bridge koppeln', group: 'Aktionen', icon: <Usb size={17} />, hint: 'USB, Bluetooth LE oder WLAN', run: () => navigate('connections'), keywords: 'serial usb bluetooth wlan websocket drohne' },
      {
        id: 'act-export',
        label: 'Backup exportieren',
        group: 'Aktionen',
        icon: <Download size={17} />,
        hint: 'Alle Daten als JSON herunterladen',
        run: () => {
          const stamp = new Date().toISOString().slice(0, 10);
          downloadText(`kern-backup-${stamp}.json`, exportState());
          addEvent('system', 'info', 'Backup exportiert', `Datei kern-backup-${stamp}.json`);
          notify('Backup wurde heruntergeladen.', 'success');
        },
        keywords: 'json speichern',
      },
    ];
    const devices: CommandItem[] = state.devices.map((d) => ({
      id: `dev-${d.id}`,
      label: d.name,
      group: 'Geräte',
      icon: <Layers size={17} />,
      hint: `${d.room} · Details öffnen`,
      keywords: `${d.room} ${d.kind} ${d.pluginId}`,
      run: () => setSelectedDeviceId(d.id),
    }));
    return [...actions, ...nav, ...devices];
  }, [state.devices, navigate, openAddDevice, exportState, addEvent, notify]);

  const renderPage = () => {
    switch (page) {
      case 'dashboard':
        return (
          <Dashboard
            onNavigate={navigate}
            onOpenDevice={setSelectedDeviceId}
            onOpenFlight={openFlight}
            onOpenAddDevice={openAddDevice}
          />
        );
      case 'flight':
        return (
          <FlightStudio
            droneId={params.get('device') ?? undefined}
            onNavigate={navigate}
            onAddDrone={() => openAddDevice({ pluginId: 'chameleon-drone', typeId: 'chameleon' })}
          />
        );
      case 'drohnenpilot':
        return <DrohnenPilot />;
      case 'devices':
        return <Devices onOpenDevice={setSelectedDeviceId} onOpenAddDevice={openAddDevice} onOpenFlight={openFlight} onNavigate={navigate} />;
      case 'automations':
        return <Automations />;
      case 'plugins':
        return <Plugins onAddDevice={(pre) => openAddDevice(pre)} />;
      case 'connections':
        return <Connections onNavigate={navigate} />;
      case 'events':
        return <Events />;
      case 'settings':
        return <Settings />;
      default:
        return null;
    }
  };

  return (
    <div className="app-shell">
      <Sidebar page={page} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onNavigate={navigate} />
      <div className="main-area">
        <Topbar page={page} onMenu={() => setSidebarOpen(true)} onOpenPalette={() => setPaletteOpen(true)} />
        <main className="content">{renderPage()}</main>
        <footer className="app-footer">
          <span>KERN Control Deck · {formatDateTime(Date.now())}</span>
          <span>{runtimeLabel()} · Chameleon RC Drone Ref. 234407</span>
        </footer>
      </div>

      {selectedDeviceId && (
        <DeviceDrawer
          deviceId={selectedDeviceId}
          onClose={() => setSelectedDeviceId(null)}
          onOpenFlight={(droneId) => {
            setSelectedDeviceId(null);
            openFlight(droneId);
          }}
        />
      )}

      <AddDeviceModal
        open={addDevice.open}
        preselect={addDevice.preselect}
        onClose={() => setAddDevice({ open: false, preselect: null })}
      />

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
      <ToastStack />
    </div>
  );
}
