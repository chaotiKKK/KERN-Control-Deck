export type PageId =
  | 'dashboard'
  | 'flight'
  | 'drohnenpilot'
  | 'devices'
  | 'automations'
  | 'plugins'
  | 'connections'
  | 'events'
  | 'settings';

export type DeviceKind = 'drone' | 'light' | 'plug' | 'sensor' | 'http' | 'uart';

export type Accent = 'lime' | 'cyan' | 'amber' | 'violet';

export interface HttpActionDef {
  id: string;
  label: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: string;
  description?: string;
}

export interface DeviceTemplate {
  typeId: string;
  name: string;
  description: string;
  kind: DeviceKind;
  icon: string;
  defaultState: Record<string, unknown>;
  defaultConfig?: Record<string, unknown>;
  actions?: HttpActionDef[];
  note?: string;
}

export interface PluginSettingDef {
  key: string;
  label: string;
  type: 'toggle' | 'select' | 'number' | 'slider' | 'text';
  options?: { label: string; value: string | number }[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  help?: string;
}

export interface PluginManifest {
  id: string;
  name: string;
  tagline: string;
  description: string;
  version: string;
  author: string;
  category: string;
  color: string;
  icon: string;
  builtin: boolean;
  settings: PluginSettingDef[];
  defaultSettings: Record<string, unknown>;
  templates: DeviceTemplate[];
  highlights?: string[];
  note?: string;
}

export interface PluginState {
  id: string;
  installed: boolean;
  enabled: boolean;
  settings: Record<string, unknown>;
}

export interface ResolvedPlugin extends Omit<PluginManifest, 'settings'> {
  settings: PluginSettingDef[];
  values: Record<string, unknown>;
  installed: boolean;
  enabled: boolean;
}

export interface CustomPluginDevice {
  typeId: string;
  name: string;
  description: string;
  icon: string;
  actions: HttpActionDef[];
}

export interface CustomPluginDefinition {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  icon: string;
  color: string;
  devices: CustomPluginDevice[];
}

export interface Device {
  id: string;
  name: string;
  room: string;
  pluginId: string;
  typeId: string;
  kind: DeviceKind;
  icon: string;
  favorite: boolean;
  state: Record<string, any>;
  config: Record<string, any>;
  createdAt: number;
}

export type DeviceStatus = 'online' | 'offline' | 'busy';

export type Trigger =
  | { type: 'manual' }
  | { type: 'time'; time: string }
  | {
      type: 'threshold';
      deviceId: string;
      metric: string;
      op: '>' | '<';
      value: number;
    };

export type Action =
  | { type: 'device.set'; deviceId: string; patch: Record<string, unknown> }
  | { type: 'drone.command'; deviceId: string; command: string }
  | {
      type: 'http.request';
      deviceId: string;
      actionId?: string;
      method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      path: string;
      body?: string;
    };

export interface Automation {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  trigger: Trigger;
  actions: Action[];
  lastRun?: number;
  runCount: number;
  createdAt: number;
}

export type EventCategory = 'system' | 'device' | 'automation' | 'plugin' | 'flight' | 'bridge';
export type EventLevel = 'info' | 'success' | 'warn' | 'error';

export interface AppEvent {
  id: string;
  ts: number;
  category: EventCategory;
  level: EventLevel;
  title: string;
  detail?: string;
}

export interface AppSettings {
  confirmCritical: boolean;
  temperatureUnit: 'C' | 'F';
  accent: Accent;
  reduceMotion: boolean;
  startPage: PageId;
  bridgeUrl: string;
}

export interface AppState {
  version: number;
  devices: Device[];
  automations: Automation[];
  plugins: PluginState[];
  customPlugins: CustomPluginDefinition[];
  events: AppEvent[];
  settings: AppSettings;
}

export type ToastKind = 'success' | 'info' | 'warn' | 'error';

export interface Toast {
  id: string;
  kind: ToastKind;
  message: string;
}

export interface FlightTelemetry {
  battery?: number;
  altitude?: number;
  rssi?: number;
  signal?: number;
}
