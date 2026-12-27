import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  Accent,
  Action,
  AppEvent,
  AppSettings,
  AppState,
  Automation,
  CustomPluginDefinition,
  Device,
  EventCategory,
  EventLevel,
  PageId,
  ResolvedPlugin,
  Toast,
  ToastKind,
  Trigger,
} from '../types';
import { findPlugin, isPluginEnabled, parseCustomPlugin, resolvePlugins } from '../data/plugins';
import { createSeedState, sanitizeImportedState } from '../data/seed';
import { callDeviceHttp, httpStatePatch } from './httpDevice';
import { summarizeHttpResult } from './http';
import { clamp, uid } from './utils';

const STORAGE_KEY = 'kern.control-deck.v1';

export interface AddDeviceInput {
  name: string;
  room: string;
  pluginId: string;
  typeId: string;
  icon?: string;
  config?: Record<string, unknown>;
}

interface StateEventInput {
  title: string;
  detail?: string;
  level?: EventLevel;
  category?: EventCategory;
}

interface StoreValue {
  state: AppState;
  plugins: ResolvedPlugin[];
  toasts: Toast[];
  notify: (message: string, kind?: ToastKind) => void;
  dismissToast: (id: string) => void;
  addEvent: (category: EventCategory, level: EventLevel, title: string, detail?: string) => void;
  clearEvents: () => void;
  addDevice: (input: AddDeviceInput) => Device | null;
  updateDeviceInfo: (id: string, patch: { name: string; room: string; config: Record<string, any> }) => void;
  toggleFavorite: (id: string) => void;
  setDeviceState: (id: string, patch: Record<string, unknown>, event?: StateEventInput) => void;
  removeDevice: (id: string) => void;
  setPluginEnabled: (id: string, enabled: boolean) => void;
  updatePluginSettings: (id: string, patch: Record<string, unknown>) => void;
  importCustomPlugin: (def: CustomPluginDefinition) => void;
  removeCustomPlugin: (id: string) => void;
  saveAutomation: (auto: Automation, isNew: boolean) => void;
  deleteAutomation: (id: string) => void;
  toggleAutomation: (id: string, enabled: boolean) => void;
  runAutomation: (id: string, source?: 'manual' | 'auto' | 'condition') => Promise<boolean>;
  updateSettings: (patch: Partial<AppSettings>) => void;
  exportState: () => string;
  importState: (raw: unknown) => void;
  resetDemo: () => void;
}

const StoreContext = createContext<StoreValue | null>(null);

function loadInitialState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      try {
        return sanitizeImportedState(parsed);
      } catch {
        return createSeedState();
      }
    }
  } catch {
    // localStorage can be blocked (private mode); fall back to an in-memory seed.
  }
  return createSeedState();
}

function pushEvent(
  draft: AppState,
  category: EventCategory,
  level: EventLevel,
  title: string,
  detail?: string,
): void {
  const event: AppEvent = { id: uid('evt'), ts: Date.now(), category, level, title, detail };
  draft.events.unshift(event);
  if (draft.events.length > 300) draft.events = draft.events.slice(0, 300);
}

function actionText(action: Action, draft: AppState): string {
  if (action.type === 'drone.command') {
    const d = draft.devices.find((x) => x.id === action.deviceId);
    return `${d?.name ?? 'Drohne'} → ${action.command}`;
  }
  if (action.type === 'http.request') {
    return `HTTP ${action.method} ${action.path}`;
  }
  const d = draft.devices.find((x) => x.id === action.deviceId);
  const parts = Object.entries(action.patch).map(([k, v]) => `${k}: ${String(v)}`);
  return `${d?.name ?? 'Gerät'} → ${parts.join(', ')}`;
}

function metricNumber(device: Device | undefined, metric: string): number | null {
  if (!device) return null;
  const raw = device.state?.[metric];
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState>(loadInitialState);
  const stateRef = useRef(state);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const runningRef = useRef<Set<string>>(new Set());
  const thresholdRef = useRef<Record<string, boolean>>({});

  const commit = useCallback((next: AppState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const mutate = useCallback(
    (fn: (draft: AppState) => void) => {
      const draft = structuredClone(stateRef.current) as AppState;
      fn(draft);
      if (draft.events.length > 300) draft.events = draft.events.slice(0, 300);
      commit(draft);
    },
    [commit],
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Storage full or unavailable; the app keeps working in memory.
    }
  }, [state]);

  const notify = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = uid('toast');
    setToasts((prev) => [...prev.slice(-3), { id, kind, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addEvent = useCallback(
    (category: EventCategory, level: EventLevel, title: string, detail?: string) => {
      mutate((draft) => pushEvent(draft, category, level, title, detail));
    },
    [mutate],
  );

  const clearEvents = useCallback(() => {
    mutate((draft) => {
      draft.events = [];
      pushEvent(draft, 'system', 'info', 'Protokoll geleert', 'Alle bisherigen Ereignisse wurden entfernt.');
    });
  }, [mutate]);

  const plugins = useMemo(() => resolvePlugins(state), [state]);

  const addDevice = useCallback(
    (input: AddDeviceInput): Device | null => {
      const st = stateRef.current;
      const plugin = findPlugin(st, input.pluginId);
      if (!plugin) return null;
      if (!plugin.enabled) return null;
      const template = plugin.templates.find((t) => t.typeId === input.typeId);
      if (!template) return null;
      const now = Date.now();
      const defaultState: Record<string, any> = structuredClone(template.defaultState ?? {});
      if (template.kind === 'sensor') defaultState.lastUpdate = now;
      if (template.kind === 'light' && plugin.id === 'smart-home') {
        defaultState.brightness = Number(plugin.values.startBrightness) || defaultState.brightness || 70;
      }
      if (template.kind === 'plug') {
        defaultState.power = Boolean(defaultState.power);
        defaultState.powerDraw = defaultState.power ? 42.5 : 0;
      }
      const defaultConfig: Record<string, any> = structuredClone(template.defaultConfig ?? {});
      if (plugin.id === 'ble-uart') {
        defaultConfig.serviceUuid = plugin.values.serviceUuid;
        defaultConfig.txUuid = plugin.values.txUuid;
        defaultConfig.rxUuid = plugin.values.rxUuid;
      }
      const config = { ...defaultConfig, ...(input.config ?? {}) };
      const device: Device = {
        id: uid('dev'),
        name: input.name.trim().slice(0, 60) || template.name,
        room: input.room.trim().slice(0, 40) || 'Allgemein',
        pluginId: plugin.id,
        typeId: template.typeId,
        kind: template.kind,
        icon: input.icon || template.icon || plugin.icon || 'zap',
        favorite: false,
        state: defaultState,
        config,
        createdAt: now,
      };
      mutate((draft) => {
        draft.devices.unshift(device);
        pushEvent(draft, 'device', 'success', `Gerät „${device.name}“ hinzugefügt`, `Plugin: ${plugin.name} · Raum: ${device.room}`);
      });
      return device;
    },
    [mutate],
  );

  const updateDeviceInfo = useCallback(
    (id: string, patch: { name: string; room: string; config: Record<string, any> }) => {
      mutate((draft) => {
        const d = draft.devices.find((x) => x.id === id);
        if (!d) return;
        d.name = patch.name.trim().slice(0, 60) || d.name;
        d.room = patch.room.trim().slice(0, 40) || 'Allgemein';
        d.config = { ...d.config, ...patch.config };
        pushEvent(draft, 'device', 'info', `Gerät „${d.name}“ konfiguriert`, `Raum: ${d.room}`);
      });
    },
    [mutate],
  );

  const toggleFavorite = useCallback(
    (id: string) => {
      mutate((draft) => {
        const d = draft.devices.find((x) => x.id === id);
        if (d) d.favorite = !d.favorite;
      });
    },
    [mutate],
  );

  const setDeviceState = useCallback(
    (id: string, patch: Record<string, unknown>, event?: StateEventInput) => {
      mutate((draft) => {
        const d = draft.devices.find((x) => x.id === id);
        if (!d) return;
        d.state = { ...d.state, ...patch };
        if (event) pushEvent(draft, event.category ?? 'device', event.level ?? 'info', event.title, event.detail);
      });
    },
    [mutate],
  );

  const removeDevice = useCallback(
    (id: string) => {
      mutate((draft) => {
        const d = draft.devices.find((x) => x.id === id);
        if (!d) return;
        draft.devices = draft.devices.filter((x) => x.id !== id);
        draft.automations = draft.automations
          .map((a) => {
            const trigger: Trigger = a.trigger.type === 'threshold' && a.trigger.deviceId === id ? { type: 'manual' } : a.trigger;
            return { ...a, trigger, actions: a.actions.filter((act) => act.deviceId !== id) };
          })
          .filter((a) => a.actions.length > 0);
        pushEvent(draft, 'device', 'warn', `Gerät „${d.name}“ entfernt`);
      });
    },
    [mutate],
  );

  const setPluginEnabled = useCallback(
    (id: string, enabled: boolean) => {
      mutate((draft) => {
        const p = draft.plugins.find((x) => x.id === id);
        const plugin = findPlugin(draft, id);
        if (!plugin) return;
        if (p) p.enabled = enabled;
        else draft.plugins.push({ id, installed: true, enabled, settings: { ...plugin.defaultSettings } });
        pushEvent(
          draft,
          'plugin',
          enabled ? 'success' : 'warn',
          `Plugin „${plugin.name}“ ${enabled ? 'aktiviert' : 'deaktiviert'}`,
          enabled ? 'Zugehörige Geräte sind wieder verfügbar.' : 'Zugehörige Geräte sind offline, Einstellungen bleiben erhalten.',
        );
      });
    },
    [mutate],
  );

  const updatePluginSettings = useCallback(
    (id: string, patch: Record<string, unknown>) => {
      mutate((draft) => {
        const p = draft.plugins.find((x) => x.id === id);
        if (p) p.settings = { ...p.settings, ...patch };
      });
    },
    [mutate],
  );

  const importCustomPlugin = useCallback(
    (def: CustomPluginDefinition) => {
      mutate((draft) => {
        const idx = draft.customPlugins.findIndex((p) => p.id === def.id);
        if (idx >= 0) draft.customPlugins[idx] = def;
        else draft.customPlugins.push(def);
        const p = draft.plugins.find((x) => x.id === def.id);
        if (p) {
          p.installed = true;
          p.enabled = true;
        } else {
          draft.plugins.push({ id: def.id, installed: true, enabled: true, settings: {} });
        }

        // Existing devices follow the updated templates; devices of removed templates are cleaned up.
        const templates = new Map(def.devices.map((t) => [t.typeId, t]));
        const removedIds = new Set<string>();
        for (const d of draft.devices) {
          if (d.pluginId !== def.id) continue;
          const t = templates.get(d.typeId);
          if (!t) {
            removedIds.add(d.id);
            continue;
          }
          d.icon = t.icon;
          d.kind = 'http';
          d.config = { ...d.config, actions: structuredClone(t.actions) };
        }
        if (removedIds.size > 0) {
          draft.devices = draft.devices.filter((d) => !removedIds.has(d.id));
          draft.automations = draft.automations
            .map((a) => ({
              ...a,
              trigger:
                a.trigger.type === 'threshold' && removedIds.has(a.trigger.deviceId)
                  ? ({ type: 'manual' } as Trigger)
                  : a.trigger,
              actions: a.actions.filter((act) => !removedIds.has(act.deviceId)),
            }))
            .filter((a) => a.actions.length > 0);
        }
        pushEvent(
          draft,
          'plugin',
          'success',
          `Plugin „${def.name}“ ${idx >= 0 ? 'aktualisiert' : 'installiert'}`,
          `${def.devices.length} Geräte-Template(s) · ${def.devices.reduce((n, d) => n + d.actions.length, 0)} Aktionen${removedIds.size > 0 ? ` · ${removedIds.size} verwaiste Gerät(e) entfernt` : ''}`,
        );
      });
    },
    [mutate],
  );

  const removeCustomPlugin = useCallback(
    (id: string) => {
      mutate((draft) => {
        const def = draft.customPlugins.find((p) => p.id === id);
        if (!def) return;
        draft.customPlugins = draft.customPlugins.filter((p) => p.id !== id);
        draft.plugins = draft.plugins.filter((p) => p.id !== id);
        const removed = draft.devices.filter((d) => d.pluginId === id);
        const removedIds = new Set(removed.map((d) => d.id));
        draft.devices = draft.devices.filter((d) => d.pluginId !== id);
        draft.automations = draft.automations
          .map((a) => ({
            ...a,
            trigger:
              a.trigger.type === 'threshold' && removedIds.has(a.trigger.deviceId)
                ? ({ type: 'manual' } as Trigger)
                : a.trigger,
            actions: a.actions.filter((act) => !removedIds.has(act.deviceId)),
          }))
          .filter((a) => a.actions.length > 0);
        pushEvent(draft, 'plugin', 'warn', `Plugin „${def.name}“ entfernt`, `${removed.length} Gerät(e) wurden mit entfernt.`);
      });
    },
    [mutate],
  );

  const saveAutomation = useCallback(
    (auto: Automation, isNew: boolean) => {
      mutate((draft) => {
        const idx = draft.automations.findIndex((a) => a.id === auto.id);
        if (idx >= 0) draft.automations[idx] = auto;
        else draft.automations.unshift(auto);
        pushEvent(draft, 'automation', 'success', `Automation „${auto.name}“ ${isNew ? 'erstellt' : 'gespeichert'}`, auto.description || undefined);
      });
    },
    [mutate],
  );

  const deleteAutomation = useCallback(
    (id: string) => {
      mutate((draft) => {
        const auto = draft.automations.find((a) => a.id === id);
        if (!auto) return;
        draft.automations = draft.automations.filter((a) => a.id !== id);
        pushEvent(draft, 'automation', 'warn', `Automation „${auto.name}“ gelöscht`);
      });
    },
    [mutate],
  );

  const toggleAutomation = useCallback(
    (id: string, enabled: boolean) => {
      mutate((draft) => {
        const auto = draft.automations.find((a) => a.id === id);
        if (!auto) return;
        auto.enabled = enabled;
        pushEvent(draft, 'automation', enabled ? 'success' : 'info', `Automation „${auto.name}“ ${enabled ? 'aktiviert' : 'pausiert'}`);
      });
    },
    [mutate],
  );

  const runAutomation = useCallback(
    async (id: string, source: 'manual' | 'auto' | 'condition' = 'manual'): Promise<boolean> => {
      if (runningRef.current.has(id)) return false;
      const auto = stateRef.current.automations.find((a) => a.id === id);
      if (!auto || auto.actions.length === 0) return false;
      const actions = structuredClone(auto.actions);
      runningRef.current.add(id);
      let hadError = false;
      let skipped = 0;
      const skipAction = (action: Action, detail: string) => {
        skipped += 1;
        mutate((draft) => {
          pushEvent(draft, 'automation', 'warn', `Aktion übersprungen: ${actionText(action, draft)}`, `Automation „${auto.name}“ · ${detail}`);
        });
      };
      try {
        for (const action of actions) {
          if (action.type === 'device.set') {
            const target = stateRef.current.devices.find((d) => d.id === action.deviceId);
            if (!target) {
              skipAction(action, 'Gerät nicht gefunden.');
              continue;
            }
            if (!isPluginEnabled(stateRef.current, target.pluginId)) {
              skipAction(action, `Plugin für „${target.name}“ ist deaktiviert.`);
              continue;
            }
            mutate((draft) => {
              const device = draft.devices.find((d) => d.id === action.deviceId);
              if (!device) return;
              const patch: Record<string, unknown> = { ...action.patch };
              if (device.kind === 'plug' && 'power' in patch) {
                patch.power = Boolean(patch.power);
                if (!('powerDraw' in patch)) patch.powerDraw = patch.power ? 42.5 : 0;
              }
              device.state = { ...device.state, ...patch };
            });
          } else if (action.type === 'drone.command') {
            const target = stateRef.current.devices.find((d) => d.id === action.deviceId);
            if (!target) {
              skipAction(action, 'Drohne nicht gefunden.');
              continue;
            }
            if (!isPluginEnabled(stateRef.current, target.pluginId)) {
              skipAction(action, `Plugin für „${target.name}“ ist deaktiviert.`);
              continue;
            }
            const ts = Date.now();
            mutate((draft) => {
              const device = draft.devices.find((d) => d.id === action.deviceId);
              if (!device) return;
              device.state = { ...device.state, pendingCommand: { command: action.command, ts } };
              pushEvent(draft, 'flight', 'info', `Drohnen-Befehl „${action.command}“`, `Ausgelöst durch Automation „${auto.name}“`);
            });
            window.dispatchEvent(
              new CustomEvent('kern:drone-command', { detail: { deviceId: action.deviceId, command: action.command, ts } }),
            );
          } else if (action.type === 'http.request') {
            const device = stateRef.current.devices.find((d) => d.id === action.deviceId);
            if (!device) {
              skipAction(action, 'Gerät nicht gefunden.');
              continue;
            }
            if (!isPluginEnabled(stateRef.current, device.pluginId)) {
              skipAction(action, `Plugin für „${device.name}“ ist deaktiviert.`);
              continue;
            }
            const result = await callDeviceHttp(
              device,
              { actionId: action.actionId, method: action.method, path: action.path, body: action.body },
              stateRef.current,
            );
            if (!result.ok) hadError = true;
            mutate((draft) => {
              const d = draft.devices.find((x) => x.id === device.id);
              if (d) d.state = { ...d.state, ...httpStatePatch(result) };
              pushEvent(
                draft,
                'device',
                result.ok ? 'success' : 'error',
                `HTTP ${result.method} ${action.path} · ${result.ok ? 'erfolgreich' : 'fehlgeschlagen'}`,
                `${device.name} · ${summarizeHttpResult(result)}${result.ok ? '' : ` · ${result.error ?? ''}`}`,
              );
            });
          }
        }
        const now = Date.now();
        const success = !hadError && skipped === 0;
        mutate((draft) => {
          const current = draft.automations.find((a) => a.id === id);
          if (current) {
            current.lastRun = now;
            if (success) current.runCount += 1;
          }
          pushEvent(
            draft,
            'automation',
            success ? 'success' : 'warn',
            `Automation „${auto.name}“ ${success ? 'ausgeführt' : 'nicht vollständig ausgeführt'}`,
            `${source === 'manual' ? 'Manuell' : source === 'auto' ? 'Zeitplan' : 'Schwellwert'} · ${actions.map((a) => actionText(a, draft)).join(' · ')}${hadError ? ' · mindestens eine HTTP-Aktion ist fehlgeschlagen' : ''}${skipped > 0 ? ` · ${skipped} Aktion(en) übersprungen (Plugin deaktiviert oder Gerät fehlt)` : ''}`,
          );
        });
        if (source === 'manual') {
          notify(
            success
              ? `„${auto.name}“ wurde ausgeführt.`
              : hadError
                ? `„${auto.name}“ wurde mit Fehlern ausgeführt.`
                : `„${auto.name}“: ${skipped} Aktion(en) übersprungen.`,
            success ? 'success' : 'warn',
          );
        }
        // The run was attempted; partial failures are reported with their own toast and event.
        return true;
      } finally {
        runningRef.current.delete(id);
      }
    },
    [mutate, notify],
  );

  // Automation engine: time triggers and threshold edges.
  useEffect(() => {
    const evaluate = () => {
      const st = stateRef.current;
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const minuteKey = `${now.toDateString()} ${hhmm}`;
      for (const auto of st.automations) {
        if (!auto.enabled) continue;
        if (auto.trigger.type === 'time') {
          if (auto.trigger.time !== hhmm) continue;
          const last = auto.lastRun ? new Date(auto.lastRun) : null;
          const lastKey = last ? `${last.toDateString()} ${String(last.getHours()).padStart(2, '0')}:${String(last.getMinutes()).padStart(2, '0')}` : '';
          if (lastKey === minuteKey) continue;
          void runAutomation(auto.id, 'auto');
        } else if (auto.trigger.type === 'threshold') {
          const tr = auto.trigger;
          const device = st.devices.find((d) => d.id === tr.deviceId);
          if (device && !isPluginEnabled(st, device.pluginId)) continue;
          const val = metricNumber(device, tr.metric);
          const cond = val !== null && (tr.op === '>' ? val > tr.value : val < tr.value);
          const was = thresholdRef.current[auto.id] ?? false;
          if (cond && !was) void runAutomation(auto.id, 'condition');
          thresholdRef.current[auto.id] = cond;
        }
      }
    };
    const timer = window.setInterval(evaluate, 4000);
    evaluate();
    return () => window.clearInterval(timer);
  }, [runAutomation]);

  // Local sensor simulation for the Smart Home demo plugin.
  useEffect(() => {
    const tick = () => {
      const st = stateRef.current;
      const plugin = st.plugins.find((p) => p.id === 'smart-home');
      if (!plugin?.enabled || plugin.settings.simulate === false) return;
      const sensors = st.devices.filter((d) => d.kind === 'sensor' && d.pluginId === 'smart-home');
      if (sensors.length === 0) return;
      mutate((draft) => {
        for (const device of draft.devices) {
          if (device.kind !== 'sensor' || device.pluginId !== 'smart-home') continue;
          const temp = Number(device.state.temperature ?? 22);
          const hum = Number(device.state.humidity ?? 55);
          const nextTemp = clamp(temp + (Math.random() - 0.47) * 0.55, 18, 31.4);
          const nextHum = clamp(hum + (Math.random() - 0.5) * 1.8, 35, 85);
          device.state = {
            ...device.state,
            temperature: Math.round(nextTemp * 10) / 10,
            humidity: Math.round(nextHum),
            lastUpdate: Date.now(),
          };
        }
      });
    };
    const timer = window.setInterval(tick, 6000);
    return () => window.clearInterval(timer);
  }, [mutate]);

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      mutate((draft) => {
        draft.settings = { ...draft.settings, ...patch };
      });
    },
    [mutate],
  );

  const exportState = useCallback((): string => {
    return JSON.stringify({ ...stateRef.current, exportedAt: new Date().toISOString(), app: 'KERN Control Deck' }, null, 2);
  }, []);

  const importState = useCallback(
    (raw: unknown) => {
      const clean = sanitizeImportedState(raw);
      commit(clean);
      mutate((draft) => {
        pushEvent(draft, 'system', 'success', 'Backup importiert', `${clean.devices.length} Geräte · ${clean.automations.length} Automationen · ${clean.customPlugins.length} eigene Plugins`);
      });
    },
    [commit, mutate],
  );

  const resetDemo = useCallback(() => {
    const seed = createSeedState();
    commit(seed);
    mutate((draft) => {
      pushEvent(draft, 'system', 'warn', 'Demo-Daten zurückgesetzt', 'Alle Geräte, Automationen, Plugins und Ereignisse wurden neu angelegt.');
    });
  }, [commit, mutate]);

  const value = useMemo<StoreValue>(
    () => ({
      state,
      plugins,
      toasts,
      notify,
      dismissToast,
      addEvent,
      clearEvents,
      addDevice,
      updateDeviceInfo,
      toggleFavorite,
      setDeviceState,
      removeDevice,
      setPluginEnabled,
      updatePluginSettings,
      importCustomPlugin,
      removeCustomPlugin,
      saveAutomation,
      deleteAutomation,
      toggleAutomation,
      runAutomation,
      updateSettings,
      exportState,
      importState,
      resetDemo,
    }),
    [
      state,
      plugins,
      toasts,
      notify,
      dismissToast,
      addEvent,
      clearEvents,
      addDevice,
      updateDeviceInfo,
      toggleFavorite,
      setDeviceState,
      removeDevice,
      setPluginEnabled,
      updatePluginSettings,
      importCustomPlugin,
      removeCustomPlugin,
      saveAutomation,
      deleteAutomation,
      toggleAutomation,
      runAutomation,
      updateSettings,
      exportState,
      importState,
      resetDemo,
    ],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore muss innerhalb von StoreProvider verwendet werden.');
  return ctx;
}

export type { StoreValue, Accent, PageId };
