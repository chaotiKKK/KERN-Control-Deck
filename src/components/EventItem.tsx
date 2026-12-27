import { Cable, Cpu, Layers, Navigation, Blocks, Workflow } from 'lucide-react';
import type { AppEvent, EventCategory } from '../types';
import { formatClockSeconds, relativeTime } from '../lib/utils';

const CATEGORY_ICON: Record<EventCategory, typeof Cpu> = {
  system: Cpu,
  device: Layers,
  automation: Workflow,
  plugin: Blocks,
  flight: Navigation,
  bridge: Cable,
};

export function EventItem({ event, compact = false }: { event: AppEvent; compact?: boolean }) {
  const Icon = CATEGORY_ICON[event.category] ?? Cpu;
  return (
    <div className={`event-row ${compact ? 'is-compact' : ''}`}>
      <span className={`event-icon level-${event.level}`}>
        <Icon size={16} />
      </span>
      <div className="event-content">
        <div className="event-title-row">
          <strong>{event.title}</strong>
          <time title={new Date(event.ts).toLocaleString('de-DE')}>{relativeTime(event.ts)}</time>
        </div>
        {event.detail && <p>{event.detail}</p>}
      </div>
      {!compact && <span className="event-clock mono">{formatClockSeconds(event.ts)}</span>}
    </div>
  );
}
