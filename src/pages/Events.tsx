import { useMemo, useState } from 'react';
import { ScrollText, Trash2 } from 'lucide-react';
import type { EventCategory } from '../types';
import { useStore } from '../lib/store';
import { EventItem } from '../components/EventItem';
import { ConfirmDialog, EmptyState, PageHeader } from '../components/ui';

const FILTERS: { id: 'all' | EventCategory; label: string }[] = [
  { id: 'all', label: 'Alle' },
  { id: 'system', label: 'System' },
  { id: 'device', label: 'Geräte' },
  { id: 'automation', label: 'Automationen' },
  { id: 'flight', label: 'Flug' },
  { id: 'bridge', label: 'Bridge' },
  { id: 'plugin', label: 'Plugins' },
];

function dayLabel(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startToday - startDay) / 86400000);
  if (diffDays === 0) return 'Heute';
  if (diffDays === 1) return 'Gestern';
  return d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
}

export function Events() {
  const { state, clearEvents, notify } = useStore();
  const [filter, setFilter] = useState<'all' | EventCategory>('all');
  const [confirmClear, setConfirmClear] = useState(false);

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: state.events.length };
    for (const e of state.events) map[e.category] = (map[e.category] ?? 0) + 1;
    return map;
  }, [state.events]);

  const filtered = useMemo(
    () => (filter === 'all' ? state.events : state.events.filter((e) => e.category === filter)),
    [state.events, filter],
  );

  const groups = useMemo(() => {
    const out: { label: string; events: typeof filtered }[] = [];
    for (const event of filtered) {
      const label = dayLabel(event.ts);
      const last = out[out.length - 1];
      if (last && last.label === label) last.events.push(event);
      else out.push({ label, events: [event] });
    }
    return out;
  }, [filtered]);

  return (
    <div className="page events-page">
      <PageHeader
        eyebrow="Aktivitätsprotokoll"
        title="Ereignisse"
        description="Alle Befehle, Verbindungen, Plugin-Wechsel und Automationen – lokal protokolliert, maximal 300 Einträge."
        actions={
          <button
            type="button"
            className="btn danger"
            disabled={state.events.length === 0}
            onClick={() => {
              if (state.settings.confirmCritical) setConfirmClear(true);
              else {
                clearEvents();
                notify('Protokoll geleert.', 'info');
              }
            }}
          >
            <Trash2 size={15} /> Protokoll leeren
          </button>
        }
      />

      <div className="toolbar panel">
        <div className="filter-chips" role="group" aria-label="Ereignisse filtern">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`filter-chip ${filter === f.id ? 'is-active' : ''}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label} <span>{counts[f.id] ?? 0}</span>
            </button>
          ))}
        </div>
        <span className="toolbar-meta">{filtered.length} von {state.events.length} Einträgen</span>
      </div>

      {groups.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<ScrollText size={26} />}
            title={state.events.length === 0 ? 'Protokoll ist leer' : 'Keine Ereignisse in diesem Bereich'}
            text={state.events.length === 0 ? 'Sobald du Geräte steuerst, fliegst oder Automationen ausführst, erscheinen die Einträge hier.' : 'Wähle einen anderen Filter, um mehr Einträge zu sehen.'}
          />
        </div>
      ) : (
        <div className="events-timeline">
          {groups.map((group) => (
            <section key={group.label} className="event-group">
              <header className="event-group-head">
                <h3>{group.label}</h3>
                <span className="mono">{group.events.length} {group.events.length === 1 ? 'Eintrag' : 'Einträge'}</span>
              </header>
              <div className="panel event-list">
                {group.events.map((event) => (
                  <EventItem key={event.id} event={event} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={confirmClear}
        title="Protokoll leeren?"
        text={`Alle ${state.events.length} Ereignisse werden dauerhaft entfernt. Der neue Eintrag „Protokoll geleert“ bleibt erhalten.`}
        confirmLabel="Protokoll leeren"
        danger
        onClose={() => setConfirmClear(false)}
        onConfirm={() => {
          clearEvents();
          notify('Protokoll geleert.', 'info');
        }}
      />
    </div>
  );
}
