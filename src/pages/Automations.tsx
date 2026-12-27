import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  Check,
  Clock,
  Pencil,
  Play,
  Plus,
  Save,
  Trash2,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import type { Action, Automation, Device, Trigger } from '../types';
import { useStore } from '../lib/store';
import { describeActionShort, describeTrigger, displayThreshold, storeThreshold } from '../lib/automationText';
import { DRONE_COMMAND_LABELS } from '../lib/flight';
import { metricLabel, metricUnit, relativeTime, uid } from '../lib/utils';
import { ConfirmDialog, EmptyState, Field, InlineNote, Modal, PageHeader, Spinner, Switch } from '../components/ui';

const COLOR_PRESETS = ['#ffd166', '#ffb35c', '#ff6b6b', '#c9f43d', '#5ad8ff', '#a99bff', '#ff8ad8', '#ffffff'];
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

function metricsFor(device: Device): { key: string; label: string; unit: string; base: number }[] {
  if (device.kind === 'sensor') {
    return [
      { key: 'temperature', label: 'Temperatur', unit: '°', base: 28 },
      { key: 'humidity', label: 'Luftfeuchte', unit: '%', base: 60 },
      { key: 'battery', label: 'Akku', unit: '%', base: 20 },
    ];
  }
  if (device.kind === 'light') return [{ key: 'brightness', label: 'Helligkeit', unit: '%', base: 50 }];
  if (device.kind === 'plug') return [{ key: 'powerDraw', label: 'Leistung', unit: 'W', base: 30 }];
  if (device.kind === 'drone') return [{ key: 'battery', label: 'Akku', unit: '%', base: 25 }];
  return [];
}

function defaultSetPatch(device: Device): Record<string, unknown> {
  if (device.kind === 'light') {
    return { power: true, brightness: Number(device.state.brightness ?? 60) || 60, color: String(device.state.color ?? '#ffd166') };
  }
  return { power: true };
}

function firstOfKind(devices: Device[], kind: Device['kind']): Device | undefined {
  return devices.find((d) => d.kind === kind);
}

function makeAction(type: Action['type'], devices: Device[]): Action | null {
  if (type === 'device.set') {
    const d = firstOfKind(devices, 'light') ?? firstOfKind(devices, 'plug');
    return d ? { type: 'device.set', deviceId: d.id, patch: defaultSetPatch(d) } : null;
  }
  if (type === 'drone.command') {
    const d = firstOfKind(devices, 'drone');
    return d ? { type: 'drone.command', deviceId: d.id, command: 'takeoff' } : null;
  }
  const d = firstOfKind(devices, 'http');
  return d ? { type: 'http.request', deviceId: d.id, method: 'GET', path: '/', body: '' } : null;
}

function defaultThresholdValue(metric: string, unit: 'C' | 'F'): number {
  if (metric === 'temperature') return unit === 'F' ? 86 : 30;
  if (metric === 'humidity') return 60;
  if (metric === 'battery') return 20;
  if (metric === 'brightness') return 50;
  if (metric === 'powerDraw') return 30;
  return 0;
}

export function Automations() {
  const { state, toggleAutomation, runAutomation, deleteAutomation, notify } = useStore();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Automation | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Automation | null>(null);

  const activeCount = state.automations.filter((a) => a.enabled).length;
  const pausedCount = state.automations.length - activeCount;
  const totalRuns = state.automations.reduce((n, a) => n + a.runCount, 0);

  const nextTime = useMemo(() => {
    const now = new Date();
    let best: { name: string; time: string; diffMin: number } | null = null;
    for (const auto of state.automations) {
      if (!auto.enabled || auto.trigger.type !== 'time') continue;
      const [h, m] = auto.trigger.time.split(':').map(Number);
      if (!Number.isFinite(h) || !Number.isFinite(m)) continue;
      const target = new Date(now);
      target.setHours(h, m, 0, 0);
      if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
      const diffMin = Math.round((target.getTime() - now.getTime()) / 60000);
      if (!best || diffMin < best.diffMin) best = { name: auto.name, time: auto.trigger.time, diffMin };
    }
    return best;
  }, [state.automations]);

  const runNow = async (auto: Automation) => {
    setRunningId(auto.id);
    const ok = await runAutomation(auto.id, 'manual');
    setRunningId(null);
    if (!ok) notify(`„${auto.name}“ läuft bereits oder hat keine Aktionen.`, 'warn');
  };

  return (
    <div className="page automations-page">
      <PageHeader
        eyebrow="Regeln & Abläufe"
        title="Automationen"
        description="Verbinde Auslöser mit Aktionen. Zeitpläne und Schwellwerte werden lokal im Browser überwacht."
        actions={
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
          >
            <Plus size={16} /> Neue Automation
          </button>
        }
      />

      <div className="summary-strip panel">
        <div className="summary-item">
          <span className="summary-icon tone-accent"><Zap size={18} /></span>
          <div><strong>{activeCount}</strong><span>aktiv</span></div>
        </div>
        <div className="summary-item">
          <span className="summary-icon tone-cyan"><Workflow size={18} /></span>
          <div><strong>{totalRuns}</strong><span>Ausführungen gesamt</span></div>
        </div>
        <div className="summary-item">
          <span className="summary-icon tone-violet"><Clock size={18} /></span>
          <div>
            <strong>{pausedCount === 0 ? 'Alle aktiv' : `${pausedCount} pausiert`}</strong>
            <span>
              {nextTime
                ? `Nächster Zeitplan: ${nextTime.name} · ${nextTime.diffMin < 60 ? `in ${nextTime.diffMin} Min.` : `in ${Math.round(nextTime.diffMin / 60)} Std.`}`
                : 'Kein aktiver Zeitplan'}
            </span>
          </div>
        </div>
      </div>

      {state.automations.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<Workflow size={26} />}
            title="Noch keine Automationen"
            text="Erstelle Regeln wie „Abends Licht an“ oder „Bei Hitze Lüfter einschalten“. Alles läuft lokal in deinem Browser."
            action={
              <button type="button" className="btn primary" onClick={() => { setEditing(null); setModalOpen(true); }}>
                <Plus size={16} /> Erste Automation erstellen
              </button>
            }
          />
        </div>
      ) : (
        <div className="automation-grid">
          {state.automations.map((auto) => (
            <article key={auto.id} className={`automation-card panel ${auto.enabled ? '' : 'is-paused'}`}>
              <header className="automation-head">
                <span className="automation-icon"><Workflow size={19} /></span>
                <div className="automation-title">
                  <h3>{auto.name}</h3>
                  {auto.description && <p>{auto.description}</p>}
                </div>
                <Switch checked={auto.enabled} onChange={(next) => toggleAutomation(auto.id, next)} label={`${auto.name} aktivieren oder pausieren`} />
              </header>

              <div className="automation-flow">
                <div className="flow-block flow-trigger">
                  <span className="flow-label">Auslöser</span>
                  <div className="flow-value">
                    {auto.trigger.type === 'manual' ? <Zap size={15} /> : auto.trigger.type === 'time' ? <Clock size={15} /> : <Workflow size={15} />}
                    <span>{describeTrigger(auto.trigger, state)}</span>
                  </div>
                </div>
                <div className="flow-arrow"><ArrowDown size={16} /></div>
                <div className="flow-block flow-actions">
                  <span className="flow-label">Aktionen ({auto.actions.length})</span>
                  <div className="flow-action-list">
                    {auto.actions.map((action, i) => (
                      <div key={i} className="flow-value">
                        <span className="flow-dot" />
                        <span>{describeActionShort(action, state)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <footer className="automation-foot">
                <div className="automation-meta">
                  <span>{auto.lastRun ? `Zuletzt ${relativeTime(auto.lastRun)}` : 'Noch nie ausgeführt'}</span>
                  <span className="mono">{auto.runCount}× ausgeführt</span>
                </div>
                <div className="automation-actions">
                  <button type="button" className="btn btn-sm primary" onClick={() => void runNow(auto)} disabled={runningId === auto.id || auto.actions.length === 0}>
                    {runningId === auto.id ? <Spinner size={14} /> : <Play size={14} />} Jetzt ausführen
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn-sm"
                    onClick={() => { setEditing(auto); setModalOpen(true); }}
                    aria-label={`${auto.name} bearbeiten`}
                    title="Bearbeiten"
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn-sm icon-btn-danger"
                    onClick={() => {
                      if (state.settings.confirmCritical) setDeleteTarget(auto);
                      else {
                        deleteAutomation(auto.id);
                        notify(`„${auto.name}“ wurde gelöscht.`, 'warn');
                      }
                    }}
                    aria-label={`${auto.name} löschen`}
                    title="Löschen"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </footer>
            </article>
          ))}
        </div>
      )}

      <AutomationModal
        open={modalOpen}
        initial={editing}
        onClose={() => {
          setModalOpen(false);
          setEditing(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Automation löschen?"
        text={deleteTarget ? `„${deleteTarget.name}“ wird dauerhaft entfernt. Die Geräte bleiben unverändert.` : ''}
        confirmLabel="Löschen"
        danger
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteAutomation(deleteTarget.id);
            notify(`„${deleteTarget.name}“ wurde gelöscht.`, 'warn');
          }
        }}
      />
    </div>
  );
}

function AutomationModal({
  open,
  initial,
  onClose,
}: {
  open: boolean;
  initial: Automation | null;
  onClose: () => void;
}) {
  const { state, saveAutomation, notify } = useStore();
  const unit = state.settings.temperatureUnit;

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [triggerType, setTriggerType] = useState<'manual' | 'time' | 'threshold'>('manual');
  const [time, setTime] = useState('19:00');
  const [thresholdDeviceId, setThresholdDeviceId] = useState('');
  const [metric, setMetric] = useState('temperature');
  const [op, setOp] = useState<'>' | '<'>('>');
  const [thresholdValue, setThresholdValue] = useState(30);
  const [actions, setActions] = useState<Action[]>([]);
  const [error, setError] = useState('');

  const setDeviceOptions = useMemo(() => state.devices.filter((d) => d.kind === 'light' || d.kind === 'plug'), [state.devices]);
  const droneOptions = useMemo(() => state.devices.filter((d) => d.kind === 'drone'), [state.devices]);
  const httpOptions = useMemo(() => state.devices.filter((d) => d.kind === 'http'), [state.devices]);
  const thresholdOptions = useMemo(() => state.devices.filter((d) => metricsFor(d).length > 0), [state.devices]);
  const thresholdDevice = thresholdOptions.find((d) => d.id === thresholdDeviceId);
  const thresholdMetrics = thresholdDevice ? metricsFor(thresholdDevice) : [];

  useEffect(() => {
    if (!open) return;
    setError('');
    if (initial) {
      setName(initial.name);
      setDescription(initial.description);
      setEnabled(initial.enabled);
      setTriggerType(initial.trigger.type);
      setTime(initial.trigger.type === 'time' ? initial.trigger.time : '19:00');
      if (initial.trigger.type === 'threshold') {
        setThresholdDeviceId(initial.trigger.deviceId);
        setMetric(initial.trigger.metric);
        setOp(initial.trigger.op);
        setThresholdValue(displayThreshold(initial.trigger.value, initial.trigger.metric, unit));
      } else {
        const first = thresholdOptions[0];
        setThresholdDeviceId(first?.id ?? '');
        const firstMetric = first ? metricsFor(first)[0].key : 'temperature';
        setMetric(firstMetric);
        setThresholdValue(defaultThresholdValue(firstMetric, unit));
        setOp('>');
      }
      setActions(structuredClone(initial.actions));
    } else {
      setName('');
      setDescription('');
      setEnabled(true);
      setTriggerType('manual');
      setTime('19:00');
      const first = thresholdOptions[0];
      setThresholdDeviceId(first?.id ?? '');
      const firstMetric = first ? metricsFor(first)[0].key : 'temperature';
      setMetric(firstMetric);
      setOp('>');
      setThresholdValue(defaultThresholdValue(firstMetric, unit));
      const firstAction = makeAction('device.set', state.devices) ?? makeAction('drone.command', state.devices) ?? makeAction('http.request', state.devices);
      setActions(firstAction ? [firstAction] : []);
    }
    // Initialisierung nur beim Öffnen bzw. Wechsel der bearbeiteten Automation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial]);

  const updateAction = (index: number, next: Action) => {
    setActions((prev) => prev.map((a, i) => (i === index ? next : a)));
  };

  const changeThresholdDevice = (deviceId: string) => {
    setThresholdDeviceId(deviceId);
    const d = state.devices.find((x) => x.id === deviceId);
    const firstMetric = d ? metricsFor(d)[0]?.key ?? 'temperature' : 'temperature';
    setMetric(firstMetric);
    setThresholdValue(defaultThresholdValue(firstMetric, unit));
  };

  const changeMetric = (nextMetric: string) => {
    setMetric(nextMetric);
    setThresholdValue(defaultThresholdValue(nextMetric, unit));
  };

  const changeActionType = (index: number, type: Action['type']) => {
    const created = makeAction(type, state.devices);
    if (created) updateAction(index, created);
  };

  const changeSetDevice = (index: number, deviceId: string) => {
    const current = actions[index];
    const nextDevice = state.devices.find((d) => d.id === deviceId);
    if (!nextDevice || current.type !== 'device.set') return;
    const currentDevice = state.devices.find((d) => d.id === current.deviceId);
    const sameKind = currentDevice?.kind === nextDevice.kind;
    updateAction(index, { type: 'device.set', deviceId, patch: sameKind ? current.patch : defaultSetPatch(nextDevice) });
  };

  const changeDroneDevice = (index: number, deviceId: string) => {
    const current = actions[index];
    if (current.type !== 'drone.command') return;
    updateAction(index, { ...current, deviceId });
  };

  const changeHttpDevice = (index: number, deviceId: string) => {
    const current = actions[index];
    if (current.type !== 'http.request') return;
    updateAction(index, { ...current, deviceId });
  };

  const applyHttpPreset = (index: number, actionId: string) => {
    const current = actions[index];
    if (current.type !== 'http.request') return;
    const device = state.devices.find((d) => d.id === current.deviceId);
    const preset = Array.isArray(device?.config.actions) ? device!.config.actions.find((a: { id: string }) => a.id === actionId) : undefined;
    if (!preset) return;
    updateAction(index, { ...current, actionId: undefined, method: preset.method, path: preset.path, body: preset.body ?? '' });
  };

  const submit = () => {
    if (!name.trim()) {
      setError('Bitte gib der Automation einen Namen.');
      return;
    }
    if (triggerType === 'time' && !/^\d{2}:\d{2}$/.test(time)) {
      setError('Bitte wähle eine gültige Uhrzeit.');
      return;
    }
    if (triggerType === 'threshold') {
      if (!thresholdDevice) {
        setError('Bitte wähle ein Gerät für den Schwellwert.');
        return;
      }
      if (!Number.isFinite(thresholdValue)) {
        setError('Bitte gib einen gültigen Schwellwert ein.');
        return;
      }
    }
    if (actions.length === 0) {
      setError('Mindestens eine Aktion ist nötig. Lege zuerst ein passendes Gerät an.');
      return;
    }
    for (let i = 0; i < actions.length; i += 1) {
      const a = actions[i];
      if (!state.devices.some((d) => d.id === a.deviceId)) {
        setError(`Aktion ${i + 1}: Das gewählte Gerät existiert nicht mehr.`);
        return;
      }
      if (a.type === 'http.request' && (!a.path.trim() || !a.path.trim().startsWith('/'))) {
        setError(`Aktion ${i + 1}: Der HTTP-Pfad muss mit „/“ beginnen.`);
        return;
      }
    }

    let trigger: Trigger;
    if (triggerType === 'manual') trigger = { type: 'manual' };
    else if (triggerType === 'time') trigger = { type: 'time', time };
    else {
      trigger = {
        type: 'threshold',
        deviceId: thresholdDeviceId,
        metric,
        op,
        value: storeThreshold(Number(thresholdValue), metric, unit),
      };
    }

    const auto: Automation = {
      id: initial?.id ?? uid('auto'),
      name: name.trim().slice(0, 80),
      description: description.trim().slice(0, 240),
      enabled,
      trigger,
      actions,
      lastRun: initial?.lastRun,
      runCount: initial?.runCount ?? 0,
      createdAt: initial?.createdAt ?? Date.now(),
    };
    saveAutomation(auto, !initial);
    notify(initial ? `„${auto.name}“ wurde gespeichert.` : `„${auto.name}“ wurde erstellt.`, 'success');
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initial ? 'Automation bearbeiten' : 'Neue Automation'}
      subtitle="Auslöser festlegen, Aktionen ergänzen, fertig."
      icon={<Workflow size={20} />}
      size="xl"
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>Abbrechen</button>
          <button type="button" className="btn primary" onClick={submit}>
            <Save size={16} /> {initial ? 'Änderungen speichern' : 'Automation erstellen'}
          </button>
        </>
      }
    >
      <div className="automation-form">
        <div className="form-grid-2">
          <Field label="Name">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Abendlicht" maxLength={80} autoFocus />
          </Field>
          <Field label="Beschreibung (optional)">
            <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Was macht diese Automation?" maxLength={240} />
          </Field>
        </div>

        <div className="form-section">
          <div className="form-section-head">
            <span className="step-badge">1</span>
            <div>
              <h4>Auslöser</h4>
              <p>Wann soll der Ablauf starten?</p>
            </div>
          </div>
          <div className="trigger-editor">
            <Field label="Typ">
              <select className="input select" value={triggerType} onChange={(e) => setTriggerType(e.target.value as typeof triggerType)}>
                <option value="manual">Manuell</option>
                <option value="time">Zeitplan (täglich)</option>
                <option value="threshold">Gerätewert (Schwellwert)</option>
              </select>
            </Field>
            {triggerType === 'time' && (
              <Field label="Uhrzeit (täglich)">
                <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
              </Field>
            )}
            {triggerType === 'threshold' && (
              <>
                <Field label="Gerät">
                  <select className="input select" value={thresholdDeviceId} onChange={(e) => changeThresholdDevice(e.target.value)}>
                    {thresholdOptions.length === 0 && <option value="">Kein messbares Gerät vorhanden</option>}
                    {thresholdOptions.map((d) => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Messwert">
                  <select className="input select" value={metric} onChange={(e) => changeMetric(e.target.value)}>
                    {thresholdMetrics.map((m) => (
                      <option key={m.key} value={m.key}>{m.label}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Bedingung">
                  <div className="condition-row">
                    <select className="input select" value={op} onChange={(e) => setOp(e.target.value as '>' | '<')} aria-label="Vergleich">
                      <option value=">">größer als (&gt;)</option>
                      <option value="<">kleiner als (&lt;)</option>
                    </select>
                    <div className="input-unit">
                      <input
                        className="input"
                        type="number"
                        step="0.1"
                        value={thresholdValue}
                        onChange={(e) => setThresholdValue(Number(e.target.value))}
                      />
                      <span>{metricUnit(metric, unit)}</span>
                    </div>
                  </div>
                </Field>
              </>
            )}
          </div>
          {triggerType === 'threshold' && (
            <p className="field-hint">Der Wert wird bei jeder Änderung geprüft. Die Automation startet, sobald die Bedingung von „falsch“ auf „wahr“ wechselt.</p>
          )}
        </div>

        <div className="form-section">
          <div className="form-section-head">
            <span className="step-badge">2</span>
            <div>
              <h4>Aktionen</h4>
              <p>Was soll passieren? Bis zu 4 Aktionen, in Reihenfolge.</p>
            </div>
          </div>

          <div className="action-editor-list">
            {actions.map((action, i) => {
              const device = state.devices.find((d) => d.id === action.deviceId);
              const httpDevice = state.devices.find((d) => d.id === (action.type === 'http.request' ? action.deviceId : ''));
              const presets: { id: string; label: string }[] = Array.isArray(httpDevice?.config.actions) ? httpDevice!.config.actions : [];
              return (
                <div key={i} className="action-editor">
                  <div className="action-editor-head">
                    <span className="action-num">Aktion {i + 1}</span>
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm icon-btn-danger"
                      onClick={() => setActions((prev) => prev.filter((_, idx) => idx !== i))}
                      disabled={actions.length <= 1}
                      aria-label={`Aktion ${i + 1} entfernen`}
                      title="Aktion entfernen"
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <div className="action-type-row">
                    <select
                      className="input select"
                      value={action.type}
                      onChange={(e) => changeActionType(i, e.target.value as Action['type'])}
                      aria-label={`Aktionstyp ${i + 1}`}
                    >
                      <option value="device.set" disabled={setDeviceOptions.length === 0}>Gerät steuern (Licht / Steckdose)</option>
                      <option value="drone.command" disabled={droneOptions.length === 0}>Drohne: Befehl</option>
                      <option value="http.request" disabled={httpOptions.length === 0}>HTTP-Anfrage</option>
                    </select>
                  </div>

                  {action.type === 'device.set' && (
                    <>
                      <Field label="Gerät">
                        <select className="input select" value={action.deviceId} onChange={(e) => changeSetDevice(i, e.target.value)}>
                          {setDeviceOptions.map((d) => (
                            <option key={d.id} value={d.id}>{d.name} ({d.kind === 'light' ? 'Licht' : 'Steckdose'})</option>
                          ))}
                        </select>
                      </Field>
                      {device?.kind === 'plug' && (
                        <Field label="Zustand">
                          <select
                            className="input select"
                            value={action.patch.power ? 'on' : 'off'}
                            onChange={(e) => updateAction(i, { type: 'device.set', deviceId: action.deviceId, patch: { power: e.target.value === 'on' } })}
                          >
                            <option value="on">Einschalten</option>
                            <option value="off">Ausschalten</option>
                          </select>
                        </Field>
                      )}
                      {device?.kind === 'light' && (
                        <>
                          <div className="form-grid-2">
                            <Field label="Zustand">
                              <select
                                className="input select"
                                value={action.patch.power ? 'on' : 'off'}
                                onChange={(e) => updateAction(i, { type: 'device.set', deviceId: action.deviceId, patch: { ...action.patch, power: e.target.value === 'on' } })}
                              >
                                <option value="on">Einschalten</option>
                                <option value="off">Ausschalten</option>
                              </select>
                            </Field>
                            <Field label={`Helligkeit: ${Math.round(Number(action.patch.brightness ?? 0))} %`}>
                              <input
                                type="range"
                                className="range"
                                min={0}
                                max={100}
                                step={5}
                                value={Number(action.patch.brightness ?? 0)}
                                onChange={(e) => updateAction(i, { type: 'device.set', deviceId: action.deviceId, patch: { ...action.patch, brightness: Number(e.target.value) } })}
                              />
                            </Field>
                          </div>
                          <div className="mini-swatches">
                            <span className="mini-swatches-label">Farbe</span>
                            {COLOR_PRESETS.map((c) => {
                              const active = String(action.patch.color ?? '').toLowerCase() === c;
                              return (
                                <button
                                  key={c}
                                  type="button"
                                  className={`color-swatch color-swatch-sm ${active ? 'is-active' : ''}`}
                                  style={{ background: c }}
                                  onClick={() => updateAction(i, { type: 'device.set', deviceId: action.deviceId, patch: { ...action.patch, color: c } })}
                                  aria-label={`Farbe ${c}`}
                                >
                                  {active && <Check size={12} />}
                                </button>
                              );
                            })}
                          </div>
                        </>
                      )}
                    </>
                  )}

                  {action.type === 'drone.command' && (
                    <div className="form-grid-2">
                      <Field label="Drohne">
                        <select className="input select" value={action.deviceId} onChange={(e) => changeDroneDevice(i, e.target.value)}>
                          {droneOptions.map((d) => (
                            <option key={d.id} value={d.id}>{d.name}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Befehl" hint="Ist das Flugstudio geschlossen, merkt KERN den Befehl vor und übernimmt ihn beim nächsten Öffnen. Die Scharfschaltung bleibt Pflicht.">
                        <select
                          className="input select"
                          value={action.command}
                          onChange={(e) => updateAction(i, { ...action, command: e.target.value })}
                        >
                          {Object.entries(DRONE_COMMAND_LABELS).map(([key, label]) => (
                            <option key={key} value={key}>{label}</option>
                          ))}
                        </select>
                      </Field>
                    </div>
                  )}

                  {action.type === 'http.request' && (
                    <>
                      <div className="form-grid-2">
                        <Field label="HTTP-Gerät">
                          <select className="input select" value={action.deviceId} onChange={(e) => changeHttpDevice(i, e.target.value)}>
                            {httpOptions.map((d) => (
                              <option key={d.id} value={d.id}>{d.name}</option>
                            ))}
                          </select>
                        </Field>
                        {presets.length > 0 && (
                          <Field label="Vorlage übernehmen (optional)">
                            <select className="input select" value="" onChange={(e) => applyHttpPreset(i, e.target.value)}>
                              <option value="">Eigene Anfrage</option>
                              {presets.map((p) => (
                                <option key={p.id} value={p.id}>{p.label}</option>
                              ))}
                            </select>
                          </Field>
                        )}
                      </div>
                      <div className="http-action-row">
                        <select
                          className="input select"
                          value={action.method}
                          onChange={(e) => updateAction(i, { ...action, method: e.target.value as typeof action.method })}
                          aria-label="HTTP-Methode"
                        >
                          {HTTP_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                        </select>
                        <input
                          className="input mono"
                          value={action.path}
                          onChange={(e) => updateAction(i, { ...action, path: e.target.value })}
                          placeholder="/status"
                          aria-label="HTTP-Pfad"
                        />
                      </div>
                      {action.method !== 'GET' && (
                        <textarea
                          className="input mono textarea"
                          rows={2}
                          value={action.body ?? ''}
                          onChange={(e) => updateAction(i, { ...action, body: e.target.value })}
                          placeholder='{"power": true}'
                          aria-label="HTTP-Body"
                        />
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>

          <button
            type="button"
            className="btn btn-sm add-action-btn"
            onClick={() => {
              const next = makeAction('device.set', state.devices) ?? makeAction('drone.command', state.devices) ?? makeAction('http.request', state.devices);
              if (next) setActions((prev) => [...prev.slice(0, 3), next]);
            }}
            disabled={actions.length >= 4 || (setDeviceOptions.length === 0 && droneOptions.length === 0 && httpOptions.length === 0)}
          >
            <Plus size={15} /> Aktion hinzufügen
          </button>
        </div>

        <div className="automation-enabled-row">
          <div>
            <strong>Automation aktiv</strong>
            <span>Pausierte Automationen werden nicht automatisch ausgelöst.</span>
          </div>
          <Switch checked={enabled} onChange={setEnabled} label="Automation aktivieren" />
        </div>

        {error && <p className="form-error">{error}</p>}
        {actions.length === 0 && (
          <InlineNote tone="warn">
            Es gibt noch keine passenden Geräte für Aktionen. Lege zuerst ein Licht, eine Steckdose, eine Drohne oder ein HTTP-Gerät an.
          </InlineNote>
        )}
      </div>
    </Modal>
  );
}
