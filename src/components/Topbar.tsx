import { useEffect, useState } from 'react';
import { Command, Menu, Search } from 'lucide-react';
import type { PageId } from '../types';
import { formatClock, formatDateShort } from '../lib/utils';
import { StatusDot } from './ui';

const PAGE_LABELS: Record<PageId, string> = {
  dashboard: 'Übersicht',
  flight: 'Flugstudio',
  drohnenpilot: 'DrohnenPilot · WLAN',
  devices: 'Geräte',
  automations: 'Automationen',
  plugins: 'Plugins',
  connections: 'Verbindungen',
  events: 'Ereignisse',
  settings: 'Einstellungen',
};

export function Topbar({ page, onMenu, onOpenPalette }: { page: PageId; onMenu: () => void; onOpenPalette: () => void }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 20000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button type="button" className="icon-btn topbar-menu" onClick={onMenu} aria-label="Navigation öffnen">
          <Menu size={19} />
        </button>
        <div className="breadcrumb">
          <span className="mono">KERN</span>
          <i>/</i>
          <strong>{PAGE_LABELS[page]}</strong>
        </div>
      </div>

      <div className="topbar-right">
        <button type="button" className="palette-trigger" onClick={onOpenPalette} aria-label="Befehle durchsuchen">
          <Search size={15} />
          <span>Befehl suchen…</span>
          <kbd><Command size={11} /> K</kbd>
        </button>
        <div className="topbar-clock">
          <span>{formatDateShort(now)}</span>
          <strong className="mono">{formatClock(now)}</strong>
        </div>
        <span className="system-pill">
          <StatusDot tone="ok" pulse />
          <span>Lokal</span>
        </span>
      </div>
    </header>
  );
}
