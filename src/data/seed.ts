import type { Action, AppEvent, AppState, Automation, CustomPluginDefinition, Device, PluginState, Trigger } from '../types';
import { DEFAULT_WS_URL, normalizeBridgeUrl } from '../lib/bridgeProtocol';
import { BUILTIN_PLUGINS, mapCustomPlugin, parseCustomPlugin } from './plugins';

export const STATE_VERSION = 1;

export const DEFAULT_SETTINGS: AppState['settings'] = {
  confirmCritical: true,
  temperatureUnit: 'C',
  accent: 'lime',
  reduceMotion: false,
  startPage: 'dashboard',
  bridgeUrl: DEFAULT_WS_URL,
};

function seedPlugins(): PluginState[] {
  return BUILTIN_PLUGINS.map((p) => ({
    id: p.id,
    installed: true,
    enabled: true,
    settings: { ...p.defaultSettings },
  }));
}

function seedEvents(now: number): AppEvent[] {
  return [
    {
      id: 'evt-seed-1',
      ts: now - 1000 * 60 * 2,
      category: 'system',
      level: 'success',
      title: 'KERN gestartet',
      detail: 'Lokales Kontrollzentrum bereit. Alle Daten bleiben in diesem Browser.',
    },
    {
      id: 'evt-seed-2',
      ts: now - 1000 * 60 * 9,
      category: 'plugin',
      level: 'info',
      title: '4 Plugins geladen',
      detail: 'Chameleon RC Drone, Smart Home Basis, HTTP & Webhook, Bluetooth LE UART.',
    },
    {
      id: 'evt-seed-3',
      ts: now - 1000 * 60 * 18,
      category: 'device',
      level: 'info',
      title: 'Chameleon Drohne bereit',
      detail: 'Smyths Toys Ref. 234407 · 2,4 GHz · Bridge verbinden, um zu steuern.',
    },
    {
      id: 'evt-seed-4',
      ts: now - 1000 * 60 * 42,
      category: 'automation',
      level: 'info',
      title: '3 Automationen aktiviert',
      detail: 'Abendlicht, Hitzeschutz Gewächshaus und Nachtruhe.',
    },
  ];
}

export function createSeedState(): AppState {
  const now = Date.now();
  const devices: Device[] = [
    {
      id: 'drone-1',
      name: 'Chameleon Drohne',
      room: 'Wohnzimmer',
      pluginId: 'chameleon-drone',
      typeId: 'chameleon',
      kind: 'drone',
      icon: 'drone',
      favorite: true,
      state: { battery: 87, ledMode: 0 },
      config: { mode: 'bridge', transport: 'ws' },
      createdAt: now - 1000 * 60 * 60 * 24 * 5,
    },
    {
      id: 'light-1',
      name: 'Wohnzimmer Licht',
      room: 'Wohnzimmer',
      pluginId: 'smart-home',
      typeId: 'light',
      kind: 'light',
      icon: 'lightbulb',
      favorite: true,
      state: { power: true, brightness: 62, color: '#ffd166' },
      config: {},
      createdAt: now - 1000 * 60 * 60 * 24 * 4,
    },
    {
      id: 'plug-1',
      name: 'Gewächshaus Lüfter',
      room: 'Balkon',
      pluginId: 'smart-home',
      typeId: 'plug',
      kind: 'plug',
      icon: 'plug',
      favorite: false,
      state: { power: false, powerDraw: 0 },
      config: {},
      createdAt: now - 1000 * 60 * 60 * 24 * 4,
    },
    {
      id: 'sensor-1',
      name: 'Gewächshaus Klima',
      room: 'Balkon',
      pluginId: 'smart-home',
      typeId: 'sensor',
      kind: 'sensor',
      icon: 'thermometer',
      favorite: false,
      state: { temperature: 27.6, humidity: 61, battery: 92, lastUpdate: now - 1000 * 20 },
      config: {},
      createdAt: now - 1000 * 60 * 60 * 24 * 4,
    },
  ];

  const automations: Automation[] = [
    {
      id: 'auto-evening',
      name: 'Abendlicht',
      description: 'Warmes, gedimmtes Licht für den Feierabend.',
      enabled: true,
      trigger: { type: 'time', time: '19:30' },
      actions: [{ type: 'device.set', deviceId: 'light-1', patch: { power: true, brightness: 35, color: '#ffb35c' } }],
      lastRun: now - 1000 * 60 * 60 * 20,
      runCount: 14,
      createdAt: now - 1000 * 60 * 60 * 24 * 3,
    },
    {
      id: 'auto-heat',
      name: 'Hitzeschutz Gewächshaus',
      description: 'Schaltet den Lüfter ein, sobald es im Gewächshaus zu warm wird.',
      enabled: true,
      trigger: { type: 'threshold', deviceId: 'sensor-1', metric: 'temperature', op: '>', value: 29.5 },
      actions: [{ type: 'device.set', deviceId: 'plug-1', patch: { power: true, powerDraw: 38 } }],
      lastRun: now - 1000 * 60 * 60 * 26,
      runCount: 6,
      createdAt: now - 1000 * 60 * 60 * 24 * 3,
    },
    {
      id: 'auto-night',
      name: 'Nachtruhe',
      description: 'Licht und Lüfter gehen schlafen.',
      enabled: true,
      trigger: { type: 'time', time: '23:30' },
      actions: [
        { type: 'device.set', deviceId: 'light-1', patch: { power: false } },
        { type: 'device.set', deviceId: 'plug-1', patch: { power: false, powerDraw: 0 } },
      ],
      lastRun: now - 1000 * 60 * 60 * 16,
      runCount: 22,
      createdAt: now - 1000 * 60 * 60 * 24 * 3,
    },
  ];

  return {
    version: STATE_VERSION,
    devices,
    automations,
    plugins: seedPlugins(),
    customPlugins: [],
    events: seedEvents(now),
    settings: { ...DEFAULT_SETTINGS },
  };
}

const ACCENTS = ['lime', 'cyan', 'amber', 'violet'];
const PAGES = ['dashboard', 'flight', 'devices', 'automations', 'plugins', 'connections', 'events', 'settings'];
const EVENT_CATEGORIES = ['system', 'device', 'automation', 'plugin', 'flight', 'bridge'];
const EVENT_LEVELS = ['info', 'success', 'warn', 'error'];
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const DRONE_COMMANDS = ['takeoff', 'land', 'led', 'headless', 'flip', 'return', 'emergency'];
const MAX_DEVICES = 200;
const MAX_AUTOMATIONS = 200;
const MAX_ACTIONS = 8;
const MAX_CUSTOM_PLUGINS = 50;

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function sanitizeTrigger(raw: unknown, devices: Map<string, Device>): Trigger {
  if (isRecord(raw)) {
    if (raw.type === 'time' && typeof raw.time === 'string') {
      const match = /^(\d{2}):(\d{2})$/.exec(raw.time);
      if (match && Number(match[1]) <= 23 && Number(match[2]) <= 59) {
        return { type: 'time', time: raw.time };
      }
    }
    if (raw.type === 'threshold' && typeof raw.deviceId === 'string' && devices.has(raw.deviceId) && typeof raw.metric === 'string') {
      const metric = cleanText(raw.metric, 40);
      const value = Number(raw.value);
      if (metric && Number.isFinite(value)) {
        return { type: 'threshold', deviceId: raw.deviceId, metric, op: raw.op === '<' ? '<' : '>', value };
      }
    }
  }
  return { type: 'manual' };
}

function sanitizeAction(raw: unknown, devices: Map<string, Device>): Action | null {
  if (!isRecord(raw) || typeof raw.type !== 'string') return null;
  if (raw.type === 'device.set') {
    if (typeof raw.deviceId !== 'string' || !devices.has(raw.deviceId) || !isRecord(raw.patch)) return null;
    const patch: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(raw.patch).slice(0, 16)) {
      if (!key || key.length > 40 || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      if (typeof val === 'boolean') patch[key] = val;
      else if (typeof val === 'number' && Number.isFinite(val)) patch[key] = val;
      else if (typeof val === 'string') patch[key] = val.slice(0, 200);
    }
    return Object.keys(patch).length > 0 ? { type: 'device.set', deviceId: raw.deviceId, patch } : null;
  }
  if (raw.type === 'drone.command') {
    if (typeof raw.deviceId !== 'string' || devices.get(raw.deviceId)?.kind !== 'drone') return null;
    if (typeof raw.command !== 'string' || !DRONE_COMMANDS.includes(raw.command)) return null;
    return { type: 'drone.command', deviceId: raw.deviceId, command: raw.command };
  }
  if (raw.type === 'http.request') {
    if (typeof raw.deviceId !== 'string' || !devices.has(raw.deviceId)) return null;
    const method = typeof raw.method === 'string' ? raw.method.toUpperCase() : '';
    if (!HTTP_METHODS.includes(method)) return null;
    const path = typeof raw.path === 'string' && raw.path.startsWith('/') ? raw.path.slice(0, 300) : '';
    if (!path) return null;
    return {
      type: 'http.request',
      deviceId: raw.deviceId,
      actionId: typeof raw.actionId === 'string' ? raw.actionId.slice(0, 60) : undefined,
      method: method as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
      path,
      body: typeof raw.body === 'string' ? raw.body.slice(0, 4000) : undefined,
    };
  }
  return null;
}

export function sanitizeImportedState(raw: unknown): AppState {
  if (!isRecord(raw)) throw new Error('Die Datei enthält kein gültiges KERN-Backup.');
  if (!Array.isArray(raw.devices) || !Array.isArray(raw.automations)) {
    throw new Error('Das Backup ist unvollständig (devices oder automations fehlen).');
  }
  const obj = raw;
  const base = createSeedState();

  const customPlugins: CustomPluginDefinition[] = Array.isArray(obj.customPlugins)
    ? obj.customPlugins
        .slice(0, MAX_CUSTOM_PLUGINS)
        .map((p: unknown) => {
          try {
            return parseCustomPlugin(p);
          } catch {
            return null;
          }
        })
        .filter((p): p is CustomPluginDefinition => p !== null)
    : [];

  const manifests = [...BUILTIN_PLUGINS, ...customPlugins.map(mapCustomPlugin)];

  const devices: Device[] = [];
  const deviceIds = new Set<string>();
  for (const [i, rawDevice] of (obj.devices as unknown[]).slice(0, MAX_DEVICES * 2).entries()) {
    if (devices.length >= MAX_DEVICES) break;
    if (!isRecord(rawDevice) || typeof rawDevice.id !== 'string' || typeof rawDevice.name !== 'string') continue;
    const id = cleanText(rawDevice.id, 80);
    if (!id || deviceIds.has(id)) continue;
    const plugin = manifests.find((p) => p.id === rawDevice.pluginId);
    const template = plugin?.templates.find((t) => t.typeId === rawDevice.typeId);
    if (!plugin || !template) continue;
    const baseConfig = structuredClone(template.defaultConfig ?? {});
    const config = { ...baseConfig, ...(isRecord(rawDevice.config) ? structuredClone(rawDevice.config) : {}) };
    if (template.actions && template.actions.length > 0) config.actions = structuredClone(template.actions);
    deviceIds.add(id);
    devices.push({
      id,
      name: cleanText(rawDevice.name, 80) || template.name,
      room: cleanText(rawDevice.room, 50) || 'Allgemein',
      pluginId: plugin.id,
      typeId: template.typeId,
      kind: template.kind,
      icon: cleanText(rawDevice.icon, 40) || template.icon || plugin.icon || 'zap',
      favorite: Boolean(rawDevice.favorite),
      state: isRecord(rawDevice.state) ? structuredClone(rawDevice.state) : structuredClone(template.defaultState ?? {}),
      config,
      createdAt: Number.isFinite(rawDevice.createdAt) ? rawDevice.createdAt : Date.now() - i,
    });
  }
  const deviceMap = new Map(devices.map((d) => [d.id, d]));

  const automations: Automation[] = [];
  const automationIds = new Set<string>();
  for (const [i, rawAuto] of (obj.automations as unknown[]).slice(0, MAX_AUTOMATIONS * 2).entries()) {
    if (automations.length >= MAX_AUTOMATIONS) break;
    if (!isRecord(rawAuto) || typeof rawAuto.name !== 'string' || !rawAuto.name.trim()) continue;
    const actions = Array.isArray(rawAuto.actions)
      ? rawAuto.actions
          .slice(0, MAX_ACTIONS * 2)
          .map((a: unknown) => sanitizeAction(a, deviceMap))
          .filter((a): a is Action => a !== null)
          .slice(0, MAX_ACTIONS)
      : [];
    if (actions.length === 0) continue;
    let id = cleanText(rawAuto.id, 80) || `auto-${i}`;
    while (automationIds.has(id)) id = `${id}-${i}`;
    automationIds.add(id);
    automations.push({
      id,
      name: rawAuto.name.trim().slice(0, 80),
      description: cleanText(rawAuto.description, 240),
      enabled: Boolean(rawAuto.enabled),
      trigger: sanitizeTrigger(rawAuto.trigger, deviceMap),
      actions,
      lastRun: Number.isFinite(rawAuto.lastRun) ? rawAuto.lastRun : undefined,
      runCount: Number.isFinite(rawAuto.runCount) ? Math.max(0, Math.floor(rawAuto.runCount)) : 0,
      createdAt: Number.isFinite(rawAuto.createdAt) ? rawAuto.createdAt : Date.now(),
    });
  }

  const storedPlugins: PluginState[] = Array.isArray(obj.plugins) ? obj.plugins : [];
  const plugins: PluginState[] = [
    ...BUILTIN_PLUGINS.map((p) => {
      const stored = storedPlugins.find((x: any) => isRecord(x) && x.id === p.id);
      const rawSettings = stored && isRecord(stored.settings) ? stored.settings : {};
      const settings: Record<string, unknown> = { ...p.defaultSettings };
      for (const def of p.settings) {
        if (!(def.key in rawSettings)) continue;
        const val = rawSettings[def.key];
        if (def.type === 'toggle') settings[def.key] = Boolean(val);
        else if (def.type === 'number' || def.type === 'slider') {
          const num = Number(val);
          if (Number.isFinite(num)) {
            const min = def.min ?? -Number.MAX_SAFE_INTEGER;
            const max = def.max ?? Number.MAX_SAFE_INTEGER;
            settings[def.key] = Math.min(max, Math.max(min, num));
          }
        } else if (def.type === 'select') {
          const opt = def.options?.find((o) => o.value === val || String(o.value) === String(val));
          if (opt) settings[def.key] = opt.value;
        } else if (def.type === 'text') {
          settings[def.key] = String(val).slice(0, 500);
        }
      }
      return {
        id: p.id,
        installed: true,
        enabled: stored ? Boolean(stored.enabled) : true,
        settings,
      };
    }),
    ...customPlugins.map((p) => {
      const stored = storedPlugins.find((x: any) => isRecord(x) && x.id === p.id);
      return {
        id: p.id,
        installed: true,
        enabled: stored ? Boolean(stored.enabled) : true,
        settings: {},
      };
    }),
  ];

  const rawSettings = isRecord(obj.settings) ? obj.settings : {};
  const storedBridgeUrl = devices.find((d) => d.kind === 'drone' && typeof d.config.wsUrl === 'string')?.config.wsUrl;
  let bridgeUrl = DEFAULT_WS_URL;
  const requestedBridgeUrl =
    typeof rawSettings.bridgeUrl === 'string' && rawSettings.bridgeUrl.trim()
      ? rawSettings.bridgeUrl
      : typeof storedBridgeUrl === 'string'
        ? storedBridgeUrl
        : '';
  if (requestedBridgeUrl.trim()) {
    try {
      bridgeUrl = normalizeBridgeUrl(requestedBridgeUrl);
    } catch {
      bridgeUrl = DEFAULT_WS_URL;
    }
  }
  const settings: AppState['settings'] = {
    confirmCritical: rawSettings.confirmCritical !== false,
    temperatureUnit: rawSettings.temperatureUnit === 'F' ? 'F' : 'C',
    accent: ACCENTS.includes(rawSettings.accent) ? rawSettings.accent : 'lime',
    reduceMotion: Boolean(rawSettings.reduceMotion),
    startPage: PAGES.includes(rawSettings.startPage) ? rawSettings.startPage : 'dashboard',
    bridgeUrl,
  };

  const events: AppEvent[] = Array.isArray(obj.events)
    ? obj.events
        .filter((e: unknown) => isRecord(e) && typeof e.title === 'string')
        .slice(0, 300)
        .map((e: any, i: number) => ({
          id: cleanText(e.id, 80) || `evt-import-${i}`,
          ts: Number.isFinite(e.ts) ? e.ts : Date.now(),
          category: EVENT_CATEGORIES.includes(e.category) ? e.category : 'system',
          level: EVENT_LEVELS.includes(e.level) ? e.level : 'info',
          title: String(e.title).slice(0, 200),
          detail: typeof e.detail === 'string' && e.detail ? e.detail.slice(0, 600) : undefined,
        }))
    : base.events;

  return {
    version: STATE_VERSION,
    devices,
    automations,
    plugins,
    customPlugins,
    events,
    settings,
  };
}
