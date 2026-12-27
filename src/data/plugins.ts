import type {
  CustomPluginDefinition,
  CustomPluginDevice,
  HttpActionDef,
  PluginManifest,
  ResolvedPlugin,
  AppState,
} from '../types';

export const DRONE_MODEL = {
  name: 'Chameleon Remote Control Drone RGB LED',
  brand: 'Smyths Toys',
  ref: '234407',
  batch: '13660HD052',
  frequency: '2,4 GHz',
  range: '30 m',
  flightTime: '6 min',
  chargeTime: '90 min',
  battery: '3,7 V · 500 mAh Li-Ion',
  dimensions: '12,5 × 12,5 × 4,5 cm',
  speeds: 'Niedrig · Mittel · Hoch',
};

export const BUILTIN_PLUGINS: PluginManifest[] = [
  {
    id: 'chameleon-drone',
    name: 'Chameleon RC Drone',
    tagline: 'Flugstudio, Simulator & Bridge',
    description:
      'Steuert die Chameleon RC Drohne (Smyths Toys Ref. 234407) mit virtuellem Cockpit. Im Simulator fliegst du ohne Hardware – auf Wunsch per Sprachsteuerung („ein bisschen höher“, „Doppelsalto“, „Pirouette“, „Disco an“). Für echte Flüge verbindet sich das Plugin per USB-Serial, Bluetooth LE UART oder WLAN-WebSocket mit einer Bridge.',
    version: '1.4.0',
    author: 'KERN Labs',
    category: 'Drohne',
    color: '#c9f43d',
    icon: 'drone',
    builtin: true,
    highlights: ['Sprachsteuerung', 'Disco-Modus', '2,4-GHz-Bridge', 'Flugsimulator', 'RGB-LED-Modi', 'Sicherheits-Scharfschaltung'],
    note: 'Der Browser kann das 2,4-GHz-Funksignal nicht direkt senden. Die Bridge (z. B. ESP32/Arduino + nRF24L01) übersetzt das JSON-Zeilenprotokoll in Funkpakete.',
    settings: [
      {
        key: 'deadzone',
        label: 'Totzone der Steuerknüppel',
        type: 'slider',
        min: 0,
        max: 0.25,
        step: 0.01,
        help: 'Kleine Ausschläge werden ignoriert, damit die Drohne ruhig bleibt.',
      },
      {
        key: 'expo',
        label: 'Feinfühligkeit (Expo)',
        type: 'slider',
        min: 0,
        max: 0.8,
        step: 0.05,
        help: 'Mehr Expo bedeutet weichere Steuerung nahe der Mitte.',
      },
      {
        key: 'maxAltitude',
        label: 'Simulierte Maximalhöhe',
        type: 'slider',
        min: 5,
        max: 30,
        step: 1,
        unit: 'm',
      },
      {
        key: 'baud',
        label: 'Bridge-Baudrate',
        type: 'select',
        options: [
          { label: '9.600', value: 9600 },
          { label: '57.600', value: 57600 },
          { label: '115.200 (Standard)', value: 115200 },
          { label: '230.400', value: 230400 },
        ],
        help: 'Muss zur Baudrate der Bridge-Firmware passen.',
      },
      {
        key: 'safetyArm',
        label: 'Scharfschaltung erzwingen',
        type: 'toggle',
        help: 'Steuerung ist erst nach bewusstem Scharfschalten aktiv.',
      },
      {
        key: 'simDrain',
        label: 'Akkuverbrauch im Simulator',
        type: 'select',
        options: [
          { label: 'Sparsam (halbe Geschwindigkeit)', value: 0.5 },
          { label: 'Realistisch (6 min Flugzeit)', value: 1 },
          { label: 'Schnell (Test)', value: 3 },
        ],
      },
    ],
    defaultSettings: {
      deadzone: 0.08,
      expo: 0.35,
      maxAltitude: 15,
      baud: 115200,
      safetyArm: true,
      simDrain: 1,
    },
    templates: [
      {
        typeId: 'chameleon',
        name: 'Chameleon Drohne',
        description: 'Vollständiges Flugstudio mit Simulator und Bridge (USB, Bluetooth LE, WLAN).',
        kind: 'drone',
        icon: 'drone',
        defaultState: { battery: 100, ledMode: 0 },
        defaultConfig: { mode: 'simulator' },
        note: 'Simulator benötigt keine Hardware.',
      },
    ],
  },
  {
    id: 'smart-home',
    name: 'Smart Home Basis',
    tagline: 'Licht, Steckdose & Klimasensor',
    description:
      'Lokale Demo-Geräte für Licht, Steckdose und Umweltsensorik. Ideal, um Automationen zu testen und das Dashboard zu füllen. Die Geräte laufen vollständig in deinem Browser.',
    version: '1.0.0',
    author: 'KERN Labs',
    category: 'Smart Home',
    color: '#5ad8ff',
    icon: 'lightbulb',
    builtin: true,
    highlights: ['Dimmbares Licht', 'Farbwahl', 'Steckdose', 'Klimasensor'],
    note: 'Die Geräte in diesem Plugin werden lokal simuliert und sprechen kein echtes Funkprotokoll.',
    settings: [
      {
        key: 'simulate',
        label: 'Sensorwerte simulieren',
        type: 'toggle',
        help: 'Temperatur und Luftfeuchte driften leicht, damit Schwellwert-Automationen greifen können.',
      },
      {
        key: 'startBrightness',
        label: 'Standard-Helligkeit neuer Lampen',
        type: 'slider',
        min: 10,
        max: 100,
        step: 5,
        unit: '%',
      },
    ],
    defaultSettings: { simulate: true, startBrightness: 70 },
    templates: [
      {
        typeId: 'light',
        name: 'Licht',
        description: 'Dimmbares Licht mit Farbwahl.',
        kind: 'light',
        icon: 'lightbulb',
        defaultState: { power: true, brightness: 70, color: '#ffd166' },
        note: 'Lokal simuliert',
      },
      {
        typeId: 'plug',
        name: 'Steckdose',
        description: 'Schaltbare Steckdose mit Leistungsanzeige.',
        kind: 'plug',
        icon: 'plug',
        defaultState: { power: false, powerDraw: 0 },
        note: 'Lokal simuliert',
      },
      {
        typeId: 'sensor',
        name: 'Klimasensor',
        description: 'Temperatur, Luftfeuchte und Akkustand.',
        kind: 'sensor',
        icon: 'thermometer',
        defaultState: { temperature: 22.5, humidity: 55, battery: 96, lastUpdate: Date.now() },
        note: 'Lokal simuliert',
      },
    ],
  },
  {
    id: 'http-webhook',
    name: 'HTTP & Webhook',
    tagline: 'REST-Endpunkte steuern',
    description:
      'Verbinde jedes Gerät, das eine HTTP-Schnittstelle anbietet – vom eigenen Skript bis zur lokalen Bridge. Sende Anfragen direkt aus der Geräteansicht oder als Automation.',
    version: '1.0.0',
    author: 'KERN Labs',
    category: 'Integration',
    color: '#ffb454',
    icon: 'webhook',
    builtin: true,
    highlights: ['GET · POST · PUT · PATCH · DELETE', 'Eigene Header', 'Antwort-Protokoll'],
    note: 'Der Zielserver muss Cross-Origin-Anfragen (CORS) aus dem Browser erlauben.',
    settings: [
      {
        key: 'timeoutMs',
        label: 'Zeitlimit pro Anfrage',
        type: 'number',
        min: 500,
        max: 30000,
        step: 500,
        unit: 'ms',
      },
      {
        key: 'defaultHeaders',
        label: 'Standard-Header (JSON)',
        type: 'text',
        help: 'Beispiel: {"Authorization": "Bearer token"}',
      },
    ],
    defaultSettings: { timeoutMs: 6000, defaultHeaders: '{}' },
    templates: [
      {
        typeId: 'http-endpoint',
        name: 'HTTP-Gerät',
        description: 'Freier REST-Endpunkt mit Anfragebuilder und Antwortanzeige.',
        kind: 'http',
        icon: 'webhook',
        defaultState: {},
        defaultConfig: { baseUrl: '' },
        note: 'Echte Netzwerkanfragen',
      },
    ],
  },
  {
    id: 'ble-uart',
    name: 'Bluetooth LE UART',
    tagline: 'Transparente BLE-Serienverbindung',
    description:
      'Verbinde BLE-UART-Module (z. B. Nordic UART Service oder HM-10) und sende Text- oder Hex-Zeilen. Geeignet für Mikrocontroller, Sensorboards und eigene Bastelprojekte.',
    version: '1.0.0',
    author: 'KERN Labs',
    category: 'Funk',
    color: '#a99bff',
    icon: 'bluetooth',
    builtin: true,
    highlights: ['Bluetooth LE', 'Nordic UART', 'Sende-Terminal'],
    note: 'Benötigt Chrome oder Edge auf localhost bzw. HTTPS. Die UUIDs müssen zum Gerät passen.',
    settings: [
      {
        key: 'serviceUuid',
        label: 'Service-UUID',
        type: 'text',
      },
      {
        key: 'txUuid',
        label: 'TX-Characteristic (schreiben)',
        type: 'text',
      },
      {
        key: 'rxUuid',
        label: 'RX-Characteristic (Benachrichtigungen)',
        type: 'text',
      },
      {
        key: 'appendNewline',
        label: 'Zeilenumbruch anhängen',
        type: 'toggle',
      },
    ],
    defaultSettings: {
      serviceUuid: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
      txUuid: '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
      rxUuid: '6e400003-b5a3-f393-e0a9-e50e24dcca9e',
      appendNewline: true,
    },
    templates: [
      {
        typeId: 'uart-terminal',
        name: 'BLE-UART-Terminal',
        description: 'Serielles Terminal für ein Bluetooth-LE-UART-Modul.',
        kind: 'uart',
        icon: 'bluetooth',
        defaultState: {},
        defaultConfig: {},
        note: 'Bluetooth LE UART',
      },
    ],
  },
];

export function mapCustomPlugin(def: CustomPluginDefinition): PluginManifest {
  return {
    id: def.id,
    name: def.name,
    tagline: 'Eigenes Webhook-Plugin',
    description: def.description || 'Benutzerdefiniertes Plugin mit HTTP-Aktionen.',
    version: def.version || '1.0.0',
    author: def.author || 'Lokal',
    category: 'Eigenbau',
    color: def.color,
    icon: def.icon,
    builtin: false,
    highlights: def.devices.flatMap((d) => d.actions.slice(0, 2).map((a) => `${d.name}: ${a.label}`)).slice(0, 4),
    note: 'Dieses Plugin wurde lokal importiert. Seine Geräte senden HTTP-Anfragen an die konfigurierte Basis-URL.',
    settings: [],
    defaultSettings: {},
    templates: def.devices.map((d) => ({
      typeId: d.typeId,
      name: d.name,
      description: d.description || 'Webhook-Gerät mit eigenen Aktionen.',
      kind: 'http',
      icon: d.icon,
      defaultState: {},
      defaultConfig: { baseUrl: 'http://localhost:8080', actions: d.actions },
      actions: d.actions,
      note: 'Eigene HTTP-Aktionen',
    })),
  };
}

export function resolvePlugins(state: Pick<AppState, 'plugins' | 'customPlugins'>): ResolvedPlugin[] {
  const manifests: PluginManifest[] = [
    ...BUILTIN_PLUGINS,
    ...state.customPlugins.map(mapCustomPlugin),
  ];
  return manifests.map((manifest) => {
    const p = state.plugins.find((x) => x.id === manifest.id);
    return {
      ...manifest,
      installed: p?.installed ?? manifest.builtin,
      enabled: p?.enabled ?? manifest.builtin,
      values: { ...manifest.defaultSettings, ...(p?.settings ?? {}) },
    };
  });
}

export function findPlugin(state: Pick<AppState, 'plugins' | 'customPlugins'>, id: string): ResolvedPlugin | undefined {
  return resolvePlugins(state).find((p) => p.id === id);
}

export function isPluginEnabled(state: Pick<AppState, 'plugins' | 'customPlugins'>, id: string): boolean {
  return findPlugin(state, id)?.enabled ?? false;
}

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const ICON_KEYS = ['zap', 'lightbulb', 'plug', 'thermometer', 'webhook', 'bluetooth', 'radio', 'sparkles', 'gauge', 'power'];
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ID_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;

function fail(message: string): never {
  throw new Error(message);
}

function sanitizeActions(raw: unknown, context: string): HttpActionDef[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    fail(`${context}: Mindestens eine Aktion ist nötig.`);
  }
  if (raw.length > 12) fail(`${context}: Höchstens 12 Aktionen pro Gerät.`);
  const seen = new Set<string>();
  return raw.map((entry, i) => {
    if (typeof entry !== 'object' || entry === null) fail(`${context}, Aktion ${i + 1}: Ungültiges Format.`);
    const a = entry as Record<string, unknown>;
    const id = String(a.id ?? '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const label = String(a.label ?? '').trim();
    const method = String(a.method ?? 'POST').toUpperCase();
    const path = String(a.path ?? '').trim();
    if (!id) fail(`${context}, Aktion ${i + 1}: Die ID fehlt.`);
    if (seen.has(id)) fail(`${context}: Die Aktions-ID „${id}“ kommt doppelt vor.`);
    seen.add(id);
    if (!label) fail(`${context}, Aktion ${i + 1}: Die Beschriftung fehlt.`);
    if (!HTTP_METHODS.includes(method as (typeof HTTP_METHODS)[number])) {
      fail(`${context}, Aktion ${i + 1}: Methode ${method} wird nicht unterstützt.`);
    }
    if (!path.startsWith('/')) fail(`${context}, Aktion ${i + 1}: Der Pfad muss mit „/“ beginnen.`);
    return {
      id,
      label: label.slice(0, 60),
      method: method as HttpActionDef['method'],
      path: path.slice(0, 300),
      body: typeof a.body === 'string' ? a.body : '',
      description: typeof a.description === 'string' ? a.description.slice(0, 160) : undefined,
    };
  });
}

export function parseCustomPlugin(raw: unknown): CustomPluginDefinition {
  if (typeof raw !== 'object' || raw === null) fail('Das Plugin-Manifest muss ein JSON-Objekt sein.');
  const obj = raw as Record<string, unknown>;
  const id = String(obj.id ?? '').trim().toLowerCase();
  if (!ID_RE.test(id)) {
    fail('Die Plugin-ID muss 3–40 Zeichen lang sein und darf nur Kleinbuchstaben, Ziffern und Bindestriche enthalten.');
  }
  if (BUILTIN_PLUGINS.some((p) => p.id === id)) {
    fail(`Die ID „${id}“ gehört zu einem eingebauten Plugin. Bitte wähle eine andere ID.`);
  }
  const name = String(obj.name ?? '').trim();
  if (!name) fail('Der Plugin-Name fehlt.');
  if (!Array.isArray(obj.devices) || obj.devices.length === 0) {
    fail('Das Plugin braucht mindestens ein Gerät in „devices“.');
  }
  if (obj.devices.length > 10) fail('Höchstens 10 Geräte pro Plugin.');
  const deviceIds = new Set<string>();
  const devices: CustomPluginDevice[] = obj.devices.map((entry, i) => {
    if (typeof entry !== 'object' || entry === null) fail(`Gerät ${i + 1}: Ungültiges Format.`);
    const d = entry as Record<string, unknown>;
    const rawType = String(d.typeId ?? `gerät-${i + 1}`).trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const typeId = rawType || `gerät-${i + 1}`;
    if (deviceIds.has(typeId)) fail(`Gerät ${i + 1}: Die typeId „${typeId}“ kommt doppelt vor.`);
    deviceIds.add(typeId);
    const deviceName = String(d.name ?? '').trim();
    if (!deviceName) fail(`Gerät ${i + 1}: Der Name fehlt.`);
    const rawIcon = String(d.icon ?? 'zap');
    return {
      typeId,
      name: deviceName.slice(0, 50),
      description: String(d.description ?? '').slice(0, 200),
      icon: ICON_KEYS.includes(rawIcon) ? rawIcon : 'zap',
      actions: sanitizeActions(d.actions, `Gerät „${deviceName}“`),
    };
  });
  const color = typeof obj.color === 'string' && COLOR_RE.test(obj.color) ? obj.color.toLowerCase() : '#5ad8ff';
  const rawIcon = String(obj.icon ?? 'zap');
  return {
    id,
    name: name.slice(0, 48),
    version: String(obj.version ?? '1.0.0').slice(0, 20),
    author: String(obj.author ?? 'Lokal').slice(0, 40) || 'Lokal',
    description: String(obj.description ?? '').slice(0, 500),
    icon: ICON_KEYS.includes(rawIcon) ? rawIcon : 'zap',
    color,
    devices,
  };
}

export const EXAMPLE_CUSTOM_PLUGIN: CustomPluginDefinition = {
  id: 'werkstatt-funk',
  name: 'Werkstatt-Funk',
  version: '1.0.0',
  author: 'Ich',
  description: 'Beispiel-Plugin: steuert eine lokale Bridge per HTTP-Webhooks.',
  icon: 'zap',
  color: '#ff8a5c',
  devices: [
    {
      typeId: 'relais',
      name: 'Werkstatt-Relais',
      description: 'Zwei Kanäle plus Statusabfrage an einer lokalen Bridge.',
      icon: 'power',
      actions: [
        { id: 'an', label: 'Relais einschalten', method: 'POST', path: '/relay/on', body: '{"channel":1}' },
        { id: 'aus', label: 'Relais ausschalten', method: 'POST', path: '/relay/off', body: '{"channel":1}' },
        { id: 'status', label: 'Status abfragen', method: 'GET', path: '/status' },
      ],
    },
  ],
};
