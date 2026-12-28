import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bluetooth,
  Cable,
  Compass,
  Copy,
  Download,
  FileText,
  Gauge,
  History,
  Home,
  Lock,
  PartyPopper,
  Radar,
  RefreshCw,
  RotateCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Usb,
  Wifi,
  Zap,
} from 'lucide-react';
import type { FlightTelemetry, PageId } from '../types';
import { DRONE_MODEL, findPlugin, isPluginEnabled } from '../data/plugins';
import { useStore } from '../lib/store';
import { isSerialSupported, serialBridge, useSerialBridge } from '../lib/serialBridge';
import { bleUart, useBleUart } from '../lib/bleUart';
import { wsBridge, useWsBridge } from '../lib/wsBridge';
import {
  DEFAULT_BLE_UUIDS,
  DEFAULT_WS_URL,
  TRANSPORT_LONG,
  TRANSPORT_SHORT,
  normalizeBridgeUrl,
  transportFromConfig,
  type BridgeTransportId,
} from '../lib/bridgeProtocol';
import { discoverBridges, summarizeAttempts, type BridgeCandidate, type DiscoveryAttempt } from '../lib/bridgeDiscovery';
import {
  flightRecorder,
  formatRecorderFullTime,
  formatRecorderTime,
  RECORDER_KIND_LABEL,
  RECORDER_MAX_ENTRIES,
  recorderFilename,
  recorderToJson,
  recorderToText,
  useFlightRecorder,
  type RecorderFilter,
  type RecorderKind,
} from '../lib/flightRecorder';
import { isNativeAndroid } from '../lib/platform';
import { advanceDisco, DISCO_INTERVAL_MS, LED_MODES, SPEED_LABELS, ledModeColor, ledModeName, startDisco, stopDisco } from '../lib/flight';
import { copyText, downloadText, hexToRgba, clamp, formatDuration, friendlyError } from '../lib/utils';
import { DroneVisual } from '../components/DroneVisual';
import { Joystick } from '../components/Joystick';
import { VoiceControlPanel } from '../components/VoiceControlPanel';
import { normalizeVoiceText, parseVoiceCommands, type VoiceCommand, type VoiceIntent } from '../lib/voiceCommands';
import { useSpeechInput, voiceEngineLabel } from '../lib/voiceRecognition';
import { ConfirmDialog, EmptyState, InlineNote, Modal, PageHeader, Spinner, StatusDot } from '../components/ui';

interface FlightStudioProps {
  droneId?: string;
  onNavigate: (page: PageId) => void;
  onAddDrone: () => void;
}

interface FlightSim {
  armed: boolean;
  flying: boolean;
  altitude: number;
  posX: number;
  posZ: number;
  heading: number;
  flightTime: number;
  battery: number;
  speed: 1 | 2 | 3;
  headless: boolean;
  ledMode: number;
  disco: boolean;
  discoPrevLed: number | null;
  discoStepAt: number;
  rssi: number | null;
  flipUntil: number;
  flipTurns: number;
  pirouetteUntil: number;
  pirouetteStart: number;
  pirouetteDir: 1 | -1;
  altTarget: number | null;
  autoReturn: boolean;
  auto: 'takeoff' | 'landing' | null;
  lowBatteryWarned: boolean;
  inPitch: number;
  inRoll: number;
  inThr: number;
}

interface FlightSettings {
  deadzone: number;
  expo: number;
  maxAltitude: number;
  baud: number;
  safetyArm: boolean;
}

interface FlightActions {
  takeoff: () => void;
  land: () => void;
  takeoffLand: () => void;
  flip: () => void;
  led: () => void;
  headless: () => void;
  ret: () => void;
  emergency: () => void;
  armToggle: () => void;
}

interface LinkAlert {
  kind: 'lost' | 'restored';
  transport: BridgeTransportId;
  wasArmed: boolean;
  message: string;
  ts: number;
}

interface ReconnectState {
  active: boolean;
  phase: 'waiting' | 'connecting';
  attempt: number;
  nextAt: number | null;
  error: string | null;
}

function normAngle(a: number): number {
  return ((a % 360) + 360) % 360;
}

function approachAngle(current: number, target: number, maxStep: number): number {
  const diff = ((target - current + 540) % 360) - 180;
  return normAngle(current + clamp(diff, -maxStep, maxStep));
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

const RECORDER_FILTERS: { id: RecorderFilter; label: string }[] = [
  { id: 'all', label: 'Alle' },
  { id: 'command', label: 'Befehle' },
  { id: 'mode', label: 'Modi' },
  { id: 'connection', label: 'Verbindung' },
  { id: 'error', label: 'Fehler' },
];

function classifyFlightLog(level: 'info' | 'success' | 'warn' | 'error', title: string): RecorderKind {
  if (level === 'error') return 'error';
  if (/nicht ausgeführt|blockiert|fehlgeschlagen|getrennt/i.test(title)) return 'error';
  if (/Akku schwach|Akku leer/i.test(title)) return 'error';
  if (/scharfgeschaltet|entschärft|Modus|Sprachsteuerung|Rückkehr abgebrochen|Sanft gelandet|Tempo:|Akku geladen|Steuerquelle|Bridge-Weg|Flugzustand|Suche/i.test(title)) {
    return 'mode';
  }
  return 'command';
}

export function FlightStudio({ droneId, onNavigate, onAddDrone }: FlightStudioProps) {
  const { state } = useStore();
  const device = state.devices.find((d) => d.id === droneId && d.kind === 'drone') ?? state.devices.find((d) => d.kind === 'drone');

  if (!device) {
    return (
      <div className="page flight-page">
        <PageHeader
          eyebrow={`Flugstudio · Chameleon · Ref. ${DRONE_MODEL.ref}`}
          title="Flugstudio"
          description="Bridge-Steuerung für die Chameleon-Drohne per USB, Bluetooth LE oder WLAN."
        />
        <div className="panel">
          <EmptyState
            icon={<Gauge size={26} />}
            title="Keine Drohne verbunden"
            text="Füge die Chameleon Drohne über das Plugin „Chameleon RC Drone“ hinzu. Danach steht das Flugstudio bereit."
            action={
              <button type="button" className="btn primary" onClick={onAddDrone}>
                Drohne hinzufügen
              </button>
            }
          />
        </div>
      </div>
    );
  }

  return <FlightStudioInner key={device.id} deviceId={device.id} onNavigate={onNavigate} onAddDrone={onAddDrone} />;
}

function FlightStudioInner({
  deviceId,
  onNavigate,
  onAddDrone,
}: {
  deviceId: string;
  onNavigate: (page: PageId) => void;
  onAddDrone: () => void;
}) {
  const { state, plugins, setDeviceState, updateDeviceInfo, updateSettings, addEvent, notify } = useStore();
  const device = state.devices.find((d) => d.id === deviceId);
  const plugin = plugins.find((p) => p.id === 'chameleon-drone') ?? plugins.find((p) => p.id === device?.pluginId);
  const pluginEnabled = device ? isPluginEnabled(state, device.pluginId) : false;
  const serial = useSerialBridge();
  const ble = useBleUart();
  const ws = useWsBridge();
  const blePlugin = plugins.find((p) => p.id === 'ble-uart');
  const bleUuids = {
    serviceUuid: String(blePlugin?.values.serviceUuid ?? DEFAULT_BLE_UUIDS.serviceUuid),
    txUuid: String(blePlugin?.values.txUuid ?? DEFAULT_BLE_UUIDS.txUuid),
    rxUuid: String(blePlugin?.values.rxUuid ?? DEFAULT_BLE_UUIDS.rxUuid),
  };

  // Es gibt nur noch die echte Bridge-Steuerung. Alte gespeicherte Einstellungen mit
  // mode "simulator" werden automatisch als Bridge-Steuerung behandelt.
  const mode: 'simulator' | 'bridge' = 'bridge';
  const transport: BridgeTransportId = transportFromConfig(device?.config);
  const bridgeStatus = transport === 'serial' ? serial.status : transport === 'ble' ? ble.status : ws.status;
  const bridgeConnected = bridgeStatus === 'connected';
  const bridgeConnecting = bridgeStatus === 'connecting';
  const serialSupported = isSerialSupported();
  const transportInfo =
    transport === 'serial'
      ? `${serial.baud} Baud`
      : transport === 'ble'
        ? ble.deviceName || 'BLE UART'
        : ws.url || 'WLAN';
  const bridgeChipText = bridgeConnected
    ? `${TRANSPORT_SHORT[transport]} · ${transportInfo}`
    : bridgeStatus === 'connecting'
      ? `${TRANSPORT_SHORT[transport]} · Verbinde…`
      : bridgeStatus === 'error'
        ? `${TRANSPORT_SHORT[transport]} · Fehler`
        : `${TRANSPORT_SHORT[transport]} getrennt`;
  const [wsUrlInput, setWsUrlInput] = useState(
    String(state.settings.bridgeUrl || device?.config.wsUrl || ws.url || DEFAULT_WS_URL),
  );
  const settings: FlightSettings = {
    deadzone: clamp(Number(plugin?.values.deadzone ?? 0.08), 0, 0.5),
    expo: clamp(Number(plugin?.values.expo ?? 0.35), 0, 0.9),
    maxAltitude: clamp(Number(plugin?.values.maxAltitude ?? 15), 3, 40),
    baud: Number(plugin?.values.baud ?? 115200) || 115200,
    safetyArm: plugin?.values.safetyArm !== false,
  };

  const initialBattery = clamp(Number(device?.state.battery ?? 100), 0, 100);
  const simRef = useRef<FlightSim>({
    armed: false,
    flying: false,
    altitude: 0,
    posX: 0,
    posZ: 0,
    heading: 0,
    flightTime: 0,
    battery: initialBattery > 2 ? initialBattery : 100,
    speed: 2,
    headless: false,
    ledMode: Number(device?.state.ledMode ?? 0) || 0,
    disco: false,
    discoPrevLed: null,
    discoStepAt: 0,
    rssi: null,
    flipUntil: 0,
    flipTurns: 1,
    pirouetteUntil: 0,
    pirouetteStart: 0,
    pirouetteDir: 1,
    altTarget: null,
    autoReturn: false,
    auto: null,
    lowBatteryWarned: false,
    inPitch: 0,
    inRoll: 0,
    inThr: 0,
  });
  const [sim, setSim] = useState<FlightSim>({ ...simRef.current });
  const [busy, setBusy] = useState(false);
  const [autoScanning, setAutoScanning] = useState(false);
  const [autoConnecting, setAutoConnecting] = useState<string | null>(null);
  const [autoTone, setAutoTone] = useState<'info' | 'error' | 'success'>('info');
  const [autoNote, setAutoNote] = useState<string | null>(null);
  const [linkAlert, setLinkAlert] = useState<LinkAlert | null>(null);
  const [reconnectPlan, setReconnectPlan] = useState<{ id: number; transport: BridgeTransportId } | null>(null);
  const [reconnectKick, setReconnectKick] = useState(0);
  const [reconnectState, setReconnectState] = useState<ReconnectState>({
    active: false,
    phase: 'waiting',
    attempt: 0,
    nextAt: null,
    error: null,
  });
  const [nowTick, setNowTick] = useState(0);
  const [autoAttempts, setAutoAttempts] = useState<DiscoveryAttempt[]>([]);
  const [autoCandidates, setAutoCandidates] = useState<BridgeCandidate[]>([]);
  const [autoModalOpen, setAutoModalOpen] = useState(false);
  const recorderEntries = useFlightRecorder();
  const [recorderFilter, setRecorderFilter] = useState<RecorderFilter>('all');
  const [confirmRecorderClear, setConfirmRecorderClear] = useState(false);
  const initialPendingRef = useRef<string | null>(
    typeof device?.state?.pendingCommand?.command === 'string' ? device.state.pendingCommand.command : null,
  );

  const controlsRef = useRef({ leftX: 0, leftY: 0, rightX: 0, rightY: 0 });
  const keysRef = useRef<Set<string>>(new Set());
  const actionsRef = useRef<FlightActions | null>(null);
  const settingsRef = useRef(settings);
  const modeRef = useRef(mode);
  const transportRef = useRef(transport);
  const bridgeConnectedRef = useRef(bridgeConnected);
  const mountedRef = useRef(false);
  const intentionalDisconnectRef = useRef(false);
  const connectionStateRef = useRef({ transport, status: bridgeStatus });
  const lastVoiceErrorRef = useRef<string | null>(null);
  const bridgeUrlRef = useRef(String(state.settings.bridgeUrl || device?.config.wsUrl || DEFAULT_WS_URL));
  const linkAlertRef = useRef<LinkAlert | null>(null);
  const reconnectSeqRef = useRef(0);

  settingsRef.current = settings;
  modeRef.current = mode;
  transportRef.current = transport;
  bridgeConnectedRef.current = bridgeConnected;
  bridgeUrlRef.current = String(state.settings.bridgeUrl || device?.config.wsUrl || ws.url || DEFAULT_WS_URL);
  linkAlertRef.current = linkAlert;

  // Voice control state. The recognition hook stays mounted; it only listens while voiceActive is true.
  const voiceHandlerRef = useRef<(text: string, source: 'voice' | 'text') => void>(() => undefined);
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceTurn, setVoiceTurn] = useState<{ transcript: string; result: string | null; tone: 'ok' | 'warn' | 'error' }>({
    transcript: '',
    result: null,
    tone: 'ok',
  });
  const voiceActiveRef = useRef(voiceActive);
  const voiceTimersRef = useRef<number[]>([]);
  const lastVoiceRef = useRef<{ text: string; ts: number }>({ text: '', ts: 0 });
  voiceActiveRef.current = voiceActive;
  const clearVoiceTimers = useCallback(() => {
    voiceTimersRef.current.forEach((id) => window.clearTimeout(id));
    voiceTimersRef.current = [];
  }, []);
  const voice = useSpeechInput({
    active: voiceActive,
    onResult: (text) => voiceHandlerRef.current(text, 'voice'),
  });

  useEffect(() => {
    return () => {
      voiceTimersRef.current.forEach((id) => window.clearTimeout(id));
      voiceTimersRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (!pluginEnabled) {
      clearVoiceTimers();
      setVoiceActive(false);
    }
  }, [pluginEnabled, clearVoiceTimers]);

  const publish = useCallback(() => {
    setSim({ ...simRef.current });
  }, []);

  const log = useCallback(
    (level: 'info' | 'success' | 'warn' | 'error', title: string, detail?: string) => {
      addEvent('flight', level, title, detail);
      flightRecorder.record(classifyFlightLog(level, title), level, title, detail);
    },
    [addEvent],
  );

  const logBridge = useCallback(
    (level: 'info' | 'success' | 'warn' | 'error', title: string, detail?: string) => {
      addEvent('bridge', level, title, detail);
      const kind = level === 'error' || /keine bridge gefunden|fehlgeschlagen/i.test(title) ? 'error' : 'connection';
      flightRecorder.record(kind, level, title, detail);
    },
    [addEvent],
  );

  useEffect(() => {
    if (mountedRef.current) return;
    mountedRef.current = true;
    flightRecorder.record(
      'system',
      'info',
      'Flugstudio geöffnet',
      `${TRANSPORT_LONG[transportRef.current]} · Schwarzer Kasten bereit.`,
    );
  }, []);

  useEffect(() => {
    if (voice.error && voice.error !== lastVoiceErrorRef.current) {
      lastVoiceErrorRef.current = voice.error;
      flightRecorder.record('error', 'warn', 'Sprachsteuerung', voice.error);
    } else if (!voice.error) {
      lastVoiceErrorRef.current = null;
    }
  }, [voice.error]);

  const persist = useCallback(() => {
    const s = simRef.current;
    // Während Disco läuft, bleibt der vorherige LED-Modus gespeichert.
    setDeviceState(deviceId, {
      battery: Math.round(s.battery),
      ledMode: s.disco && s.discoPrevLed !== null ? s.discoPrevLed : s.ledMode,
    });
  }, [deviceId, setDeviceState]);

  const bridgeSend = useCallback((payload: Record<string, unknown>) => {
    if (modeRef.current !== 'bridge' || !bridgeConnectedRef.current) return;
    const current = transportRef.current;
    const sent =
      current === 'serial'
        ? serialBridge.send(payload)
        : current === 'ble'
          ? bleUart.send(JSON.stringify(payload), 'text', true)
          : wsBridge.send(payload);
    if (payload.t !== 'ctl') {
      void sent
        .then((ok) => {
          if (!ok) {
            const command = `${String(payload.t)}${payload.id ? `/${String(payload.id)}` : ''}`;
            flightRecorder.record(
              'error',
              'warn',
              'Befehl nicht gesendet',
              `Bridge-Befehl „${command}“ konnte nicht an ${TRANSPORT_LONG[current]} gesendet werden.`,
            );
          }
        })
        .catch(() => undefined);
    }
  }, []);

  const sendBtn = useCallback(
    (id: string, extra?: Record<string, unknown>) => {
      bridgeSend({ t: 'btn', id, ...(extra ?? {}) });
    },
    [bridgeSend],
  );

  const sendArm = useCallback(
    (armed: boolean) => {
      bridgeSend({ t: 'arm', armed });
    },
    [bridgeSend],
  );

  const warnLowBattery = useCallback(() => {
    log('warn', 'Akku schwach', `Nur noch ${Math.round(simRef.current.battery)} % – bitte bald landen.`);
    notify('Akku schwach – bitte bald landen.', 'warn');
  }, [log, notify]);

  // Main control loop: sends ctl frames at 20 Hz while the bridge is connected.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lastPublish = 0;
    let lastSend = 0;
    let seq = 0;

    const applyPirouette = (target: FlightSim, nowMs: number): boolean => {
      if (!target.pirouetteUntil) return false;
      const duration = 900;
      const startAt = target.pirouetteUntil - duration;
      if (nowMs >= target.pirouetteUntil) {
        target.heading = normAngle(target.pirouetteStart);
        target.pirouetteUntil = 0;
        return false;
      }
      const progress = clamp((nowMs - startAt) / duration, 0, 1);
      const eased = progress * progress * (3 - 2 * progress);
      target.heading = normAngle(target.pirouetteStart + target.pirouetteDir * 360 * eased);
      return true;
    };

    const applyAltTarget = (target: FlightSim, dtSec: number, cfg: FlightSettings): boolean => {
      if (target.altTarget === null) return false;
      if (!target.armed || !target.flying) {
        target.altTarget = null;
        return false;
      }
      const diff = target.altTarget - target.altitude;
      if (Math.abs(diff) <= 0.03) {
        target.altitude = target.altTarget;
        target.altTarget = null;
        return false;
      }
      const rate = clamp(diff * 2.4, -1.9, 1.9);
      target.altitude = clamp(target.altitude + rate * dtSec, 0, cfg.maxAltitude);
      return true;
    };

    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      const s = simRef.current;
      const c = controlsRef.current;
      const keys = keysRef.current;
      const cfg = settingsRef.current;

      let lx = c.leftX + (keys.has('d') ? 1 : 0) - (keys.has('a') ? 1 : 0);
      let ly = c.leftY + (keys.has('w') ? 1 : 0) - (keys.has('s') ? 1 : 0);
      let rx = c.rightX + (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
      let ry = c.rightY + (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0);
      lx = clamp(lx, -1, 1);
      ly = clamp(ly, -1, 1);
      rx = clamp(rx, -1, 1);
      ry = clamp(ry, -1, 1);

      const shape = (v: number): number => {
        const abs = Math.abs(v);
        if (abs <= cfg.deadzone) return 0;
        const n = clamp((abs - cfg.deadzone) / (1 - cfg.deadzone), 0, 1);
        const curved = n * (1 - cfg.expo) + Math.pow(n, 3) * cfg.expo;
        return Math.sign(v) * curved;
      };

      const yaw = shape(lx);
      const thr = shape(ly);
      const roll = shape(rx);
      const pitch = shape(ry);

      s.inThr = thr;
      s.inPitch = pitch;
      s.inRoll = roll;

      const connected = bridgeConnectedRef.current;
      if (connected && now - lastSend >= 50) {
        seq += 1;
        bridgeSend({
          t: 'ctl',
          thr: round3(thr),
          yaw: round3(yaw),
          pitch: round3(pitch),
          roll: round3(roll),
          spd: s.speed,
          headless: s.headless,
          led: s.ledMode,
          armed: s.armed,
          seq,
        });
        lastSend = now;
      }
      if (s.auto) s.auto = null;
      if (s.armed && s.flying) {
        applyAltTarget(s, dt, cfg);
        applyPirouette(s, now);
        s.flightTime += dt;
        if (s.battery < 20 && !s.lowBatteryWarned) {
          s.lowBatteryWarned = true;
          warnLowBattery();
        }
      } else {
        s.altTarget = null;
        if (s.pirouetteUntil) applyPirouette(s, now);
      }
      if (s.flipUntil && now > s.flipUntil) {
        s.flipUntil = 0;
        s.flipTurns = 1;
      }

      if (s.disco && s.armed) advanceDisco(s, now);

      if (now - lastPublish >= 50) {
        lastPublish = now;
        setSim({ ...simRef.current });
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [warnLowBattery, bridgeSend]);

  // Bridge telemetry from the active transport (USB serial, Bluetooth LE or WLAN WebSocket)
  useEffect(() => {
    const apply = (source: BridgeTransportId) => (telemetry: FlightTelemetry) => {
      if (modeRef.current !== 'bridge' || transportRef.current !== source) return;
      const s = simRef.current;
      if (typeof telemetry.battery === 'number') s.battery = clamp(telemetry.battery, 0, 100);
      if (typeof telemetry.altitude === 'number') s.altitude = clamp(telemetry.altitude, 0, 80);
      if (typeof telemetry.rssi === 'number') s.rssi = telemetry.rssi;
      publish();
    };
    const offSerial = serialBridge.onTelemetry(apply('serial'));
    const offBle = bleUart.onTelemetry(apply('ble'));
    const offWs = wsBridge.onTelemetry(apply('ws'));
    return () => {
      offSerial();
      offBle();
      offWs();
    };
  }, [publish]);

  const disarmNow = useCallback(
    (reason: string, level: 'info' | 'warn' = 'info') => {
      const s = simRef.current;
      const wasArmed = s.armed;
      s.armed = false;
      s.flying = false;
      s.altitude = 0;
      s.auto = null;
      s.autoReturn = false;
      s.flipUntil = 0;
      s.flipTurns = 1;
      s.pirouetteUntil = 0;
      s.altTarget = null;
      s.inPitch = 0;
      s.inRoll = 0;
      s.inThr = 0;
      stopDisco(s);
      clearVoiceTimers();
      keysRef.current.clear();
      sendArm(false);
      if (wasArmed) log(level, 'KERN lokal entschärft', reason);
      persist();
      publish();
    },
    [clearVoiceTimers, log, persist, publish, sendArm],
  );

  const cancelReconnect = useCallback(() => {
    setReconnectPlan(null);
    setReconnectKick(0);
    setReconnectState({ active: false, phase: 'waiting', attempt: 0, nextAt: null, error: null });
  }, []);

  const beginReconnect = useCallback((target: BridgeTransportId, immediate = false) => {
    reconnectSeqRef.current += 1;
    setReconnectKick(immediate ? 1 : 0);
    setReconnectPlan({ id: reconnectSeqRef.current, transport: target });
    setReconnectState({
      active: true,
      phase: 'waiting',
      attempt: 1,
      nextAt: Date.now() + (immediate ? 0 : 1500),
      error: null,
    });
  }, []);

  // Verbindungsabbruch: sofort entschärfen, deutlich warnen und automatisch neu verbinden.
  useEffect(() => {
    const prev = connectionStateRef.current;
    connectionStateRef.current = { transport, status: bridgeStatus };
    if (prev.transport !== transport) {
      intentionalDisconnectRef.current = false;
      cancelReconnect();
      setLinkAlert(null);
      return;
    }
    const errorText = transport === 'serial' ? serial.error : transport === 'ble' ? ble.error : ws.error;
    if (prev.status === 'connected' && (bridgeStatus === 'disconnected' || bridgeStatus === 'error')) {
      if (intentionalDisconnectRef.current) {
        intentionalDisconnectRef.current = false;
        return;
      }
      const wasArmed = simRef.current.armed || simRef.current.flying;
      disarmNow(
        `Verbindung zur ${TRANSPORT_LONG[transport]} verloren – KERN lokal entschärft. Das Verhalten der Drohne ist nicht verifiziert; ein Motorstopp ist nicht garantiert.`,
        'warn',
      );
      setAutoTone('error');
      setAutoNote(`Verbindung verloren: ${errorText || TRANSPORT_LONG[transport]} – automatischer Wiederverbindungsversuch läuft.`);
      setLinkAlert({
        kind: 'lost',
        transport,
        wasArmed,
        message: errorText || 'Die Verbindung wurde unerwartet getrennt.',
        ts: Date.now(),
      });
      beginReconnect(transport, false);
      logBridge(
        'error',
        `${TRANSPORT_LONG[transport]} Verbindung verloren`,
        `${errorText || 'Unerwartete Trennung.'} · KERN lokal entschärft · Wiederverbindung läuft.`,
      );
      notify(
        `Verbindung verloren! KERN lokal entschärft. ${TRANSPORT_LONG[transport]} wird automatisch neu verbunden…`,
        'error',
      );
      return;
    }
    if (
      bridgeStatus === 'connected' &&
      prev.status !== 'connected' &&
      (reconnectPlan !== null || linkAlertRef.current?.kind === 'lost')
    ) {
      const attempts = reconnectState.attempt || 1;
      const wasArmed = linkAlertRef.current?.wasArmed ?? false;
      setReconnectPlan(null);
      setReconnectKick(0);
      setReconnectState({ active: false, phase: 'waiting', attempt: 0, nextAt: null, error: null });
      setLinkAlert({
        kind: 'restored',
        transport,
        wasArmed,
        message: 'Verbindung wiederhergestellt. KERN bleibt lokal entschärft. Der Zustand der Drohne ist unbekannt.',
        ts: Date.now(),
      });
      setAutoTone('success');
      setAutoNote(`Automatisch wieder verbunden (${attempts}. Versuch). KERN bleibt lokal entschärft.`);
      logBridge('success', 'Automatisch wieder verbunden', `${TRANSPORT_LONG[transport]} · ${attempts}. Versuch · KERN bleibt lokal entschärft.`);
      notify('Wieder verbunden. KERN bleibt lokal entschärft; der Zustand der Drohne ist unbekannt.', 'success');
    }
  }, [
    transport,
    bridgeStatus,
    serial.error,
    ble.error,
    ws.error,
    logBridge,
    disarmNow,
    notify,
    reconnectPlan,
    reconnectState.attempt,
    cancelReconnect,
    beginReconnect,
  ]);

  // Automatische Wiederverbindung mit Backoff. Manuelles Trennen beendet den Versuch.
  useEffect(() => {
    if (!reconnectPlan) return;
    let cancelled = false;
    let timer: number | null = null;
    let wake: (() => void) | null = null;
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        wake = resolve;
        timer = window.setTimeout(() => {
          timer = null;
          wake = null;
          resolve();
        }, ms);
      });
    const delays = [1500, 3000, 5000, 8000, 12000, 15000];
    const run = async () => {
      let attempt = 0;
      let lastError: string | null = null;
      while (!cancelled) {
        const delay = attempt === 0 && reconnectKick > 0 ? 0 : delays[Math.min(attempt, delays.length - 1)];
        setReconnectState({ active: true, phase: 'waiting', attempt: attempt + 1, nextAt: Date.now() + delay, error: lastError });
        await wait(delay);
        if (cancelled) return;
        setReconnectState({ active: true, phase: 'connecting', attempt: attempt + 1, nextAt: null, error: lastError });
        try {
          if (reconnectPlan.transport === 'ws') {
            let url = DEFAULT_WS_URL;
            try {
              url = normalizeBridgeUrl(String(bridgeUrlRef.current));
            } catch {
              url = DEFAULT_WS_URL;
            }
            await wsBridge.connect(url);
          } else if (reconnectPlan.transport === 'ble') {
            await bleUart.reconnect();
          } else {
            await serialBridge.reconnect();
          }
          return;
        } catch (error) {
          if (cancelled) return;
          lastError = friendlyError(error, 'Wiederverbinden fehlgeschlagen.');
          attempt += 1;
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      if (wake) wake();
    };
  }, [reconnectPlan, reconnectKick]);

  useEffect(() => {
    if (!reconnectState.active || reconnectState.phase !== 'waiting') return;
    const id = window.setInterval(() => setNowTick((n) => n + 1), 500);
    return () => window.clearInterval(id);
  }, [reconnectState.active, reconnectState.phase]);

  // Failsafe when the active bridge transport drops while armed
  useEffect(() => {
    if (mode === 'bridge' && !bridgeConnected && simRef.current.armed) {
      disarmNow(
        `Verbindung zur ${TRANSPORT_LONG[transport]} getrennt – KERN lokal entschärft. Das Verhalten der Drohne ist unbekannt; ein Motorstopp ist nicht garantiert.`,
        'warn',
      );
    }
  }, [mode, bridgeConnected, transport, disarmNow]);

  // Stop listening for voice commands when the bridge drops.
  useEffect(() => {
    if (voiceActive && mode === 'bridge' && !bridgeConnected) {
      clearVoiceTimers();
      setVoiceActive(false);
      setVoiceTurn((turn) => ({ ...turn, result: 'Bridge getrennt – Sprachmodus aus.', tone: 'warn' }));
    }
  }, [voiceActive, mode, bridgeConnected, clearVoiceTimers]);

  // Persist on unmount; disarm bridge as failsafe when leaving the cockpit
  useEffect(() => {
    return () => {
      const s = simRef.current;
      stopDisco(s);
      if (modeRef.current === 'bridge' && bridgeConnectedRef.current) {
        if (s.armed) bridgeSend({ t: 'arm', armed: false });
        bridgeSend({ t: 'ctl', thr: -1, yaw: 0, pitch: 0, roll: 0, spd: s.speed, headless: s.headless, led: s.ledMode, armed: false, seq: 0 });
      }
      setDeviceState(deviceId, { battery: Math.round(s.battery), ledMode: s.ledMode });
    };
  }, [bridgeSend, deviceId, setDeviceState]);

  const armNow = useCallback(() => {
    const s = simRef.current;
    if (modeRef.current === 'bridge' && !bridgeConnectedRef.current) {
      notify(`Bridge nicht verbunden. Verbinde zuerst die ${TRANSPORT_LONG[transportRef.current]}.`, 'warn');
      return false;
    }
    if (s.battery < 8) {
      notify('Akku zu schwach zum Scharfschalten. Bitte laden.', 'error');
      return false;
    }
    if (linkAlertRef.current?.kind === 'restored') setLinkAlert(null);
    s.armed = true;
    sendArm(true);
    log('info', 'Drohne scharfgeschaltet', `Quelle: ${TRANSPORT_LONG[transportRef.current]}`);
    publish();
    return true;
  }, [log, notify, publish, sendArm]);

  const armToggle = useCallback(() => {
    if (simRef.current.armed) {
      disarmNow('Manuell entschärft.');
      return;
    }
    armNow();
  }, [armNow, disarmNow]);

  const takeoff = useCallback(() => {
    const s = simRef.current;
    if (s.flying) return;
    if (!s.armed) {
      if (settingsRef.current.safetyArm) {
        notify('Bitte zuerst scharfschalten.', 'warn');
        return;
      }
      if (!armNow()) return;
    }
    if (modeRef.current === 'bridge' && !bridgeConnectedRef.current) {
      notify('Bridge nicht verbunden.', 'warn');
      return;
    }
    if (s.battery <= 5) {
      notify('Akku zu schwach für den Start. Bitte laden.', 'error');
      return;
    }
    s.flying = true;
    s.auto = modeRef.current === 'bridge' ? null : 'takeoff';
    s.autoReturn = false;
    s.flightTime = 0;
    s.lowBatteryWarned = false;
    s.altTarget = null;
    s.pirouetteUntil = 0;
    s.flipUntil = 0;
    s.flipTurns = 1;
    if (modeRef.current === 'bridge') sendBtn('takeoff');
    log('success', 'Abheben', modeRef.current === 'bridge' ? `Startbefehl an ${TRANSPORT_LONG[transportRef.current]} gesendet.` : 'Automatischer Steigflug auf 1,4 m.');
    publish();
  }, [armNow, log, notify, publish, sendBtn]);

  const land = useCallback(() => {
    const s = simRef.current;
    if (!s.flying) return;
    if (modeRef.current === 'bridge') {
      s.flying = false;
      s.auto = null;
      s.autoReturn = false;
      s.altTarget = null;
      s.pirouetteUntil = 0;
      s.flipUntil = 0;
      s.flipTurns = 1;
      sendBtn('land');
      log('info', 'Landung eingeleitet', `Landebefehl an ${TRANSPORT_LONG[transportRef.current]} gesendet.`);
      publish();
      return;
    }
    if (s.auto === 'landing') return;
    s.auto = 'landing';
    s.autoReturn = false;
    s.altTarget = null;
    s.pirouetteUntil = 0;
    s.flipUntil = 0;
    s.flipTurns = 1;
    log('info', 'Landung eingeleitet', 'Automatischer Sinkflug.');
    publish();
  }, [log, publish, sendBtn]);

  const takeoffLand = useCallback(() => {
    if (simRef.current.flying) land();
    else takeoff();
  }, [land, takeoff]);

  const startFlips = useCallback(
    (count: 1 | 2 | 3) => {
      const s = simRef.current;
      if (modeRef.current === 'bridge' && !bridgeConnectedRef.current) {
        notify('Bridge nicht verbunden.', 'warn');
        return false;
      }
      if (!s.armed || !s.flying) {
        notify(count === 1 ? 'Der 360°-Stunt braucht einen aktiven Flug.' : 'Saltos brauchen einen aktiven Flug.', 'warn');
        return false;
      }
      const now = performance.now();
      if (s.flipUntil > now) {
        notify('Ein Salto läuft noch.', 'warn');
        return false;
      }
      if (s.pirouetteUntil > now) {
        notify('Eine Pirouette läuft noch.', 'warn');
        return false;
      }
      s.flipTurns = count;
      s.flipUntil = now + 700 * count;
      s.auto = null;
      s.autoReturn = false;
      s.altTarget = null;
      const btnId = count === 1 ? 'flip' : count === 2 ? 'doubleflip' : 'tripleflip';
      sendBtn(btnId);
      const title = count === 1 ? '360°-Stunt' : count === 2 ? 'Doppelsalto' : 'Dreifacher Salto';
      const detail =
        count === 1
          ? `${SPEED_LABELS[s.speed]} · Drehung um die Rollachse.`
          : count === 2
            ? `${SPEED_LABELS[s.speed]} · Zwei Saltos nacheinander.`
            : `${SPEED_LABELS[s.speed]} · Drei Saltos nacheinander.`;
      log(
        'info',
        title,
        modeRef.current === 'bridge' ? `${detail} Befehl „${btnId}“ an ${TRANSPORT_LONG[transportRef.current]} gesendet.` : detail,
      );
      publish();
      return true;
    },
    [log, notify, publish, sendBtn],
  );

  const flip = useCallback(() => {
    startFlips(1);
  }, [startFlips]);

  const pirouette = useCallback(
    (direction: 1 | -1 = 1) => {
      const s = simRef.current;
      if (modeRef.current === 'bridge' && !bridgeConnectedRef.current) {
        notify('Bridge nicht verbunden.', 'warn');
        return false;
      }
      if (!s.armed || !s.flying) {
        notify('Die Pirouette braucht einen aktiven Flug.', 'warn');
        return false;
      }
      const now = performance.now();
      if (s.flipUntil > now) {
        notify('Ein Salto läuft noch.', 'warn');
        return false;
      }
      if (s.pirouetteUntil > now) {
        notify('Eine Pirouette läuft noch.', 'warn');
        return false;
      }
      s.pirouetteStart = s.heading;
      s.pirouetteDir = direction;
      s.pirouetteUntil = now + 900;
      s.auto = null;
      s.autoReturn = false;
      s.altTarget = null;
      sendBtn('pirouette', { direction });
      log(
        'info',
        direction === -1 ? 'Pirouette linksherum' : 'Pirouette rechtsherum',
        modeRef.current === 'bridge'
          ? `Befehl „pirouette“ an ${TRANSPORT_LONG[transportRef.current]} gesendet.`
          : 'Volle 360°-Drehung um die Hochachse.',
      );
      publish();
      return true;
    },
    [log, notify, publish, sendBtn],
  );

  const led = useCallback(() => {
    const s = simRef.current;
    if (!s.armed) {
      notify('Bitte zuerst scharfschalten.', 'warn');
      return;
    }
    // Manueller LED-Wechsel beendet den Disco-Modus, ohne den alten Modus wiederherzustellen.
    stopDisco(s, false);
    s.ledMode = (s.ledMode + 1) % LED_MODES.length;
    sendBtn('led');
    log('info', `LED-Modus: ${ledModeName(s.ledMode)}`, LED_MODES[s.ledMode].hint);
    persist();
    publish();
  }, [log, notify, persist, publish, sendBtn]);

  const setDisco = useCallback(
    (enabled: boolean): { ok: boolean; message: string } => {
      const s = simRef.current;
      if (modeRef.current === 'bridge' && !bridgeConnectedRef.current) {
        notify('Bridge nicht verbunden.', 'warn');
        return { ok: false, message: 'Bridge nicht verbunden. Verbinde zuerst die Bridge.' };
      }
      if (!s.armed) {
        notify('Bitte zuerst scharfschalten.', 'warn');
        return { ok: false, message: 'Drohne ist nicht scharf. Sage „Scharfschalten“ oder aktiviere den Sprachmodus.' };
      }
      if (enabled) {
        if (s.disco) return { ok: true, message: 'Disco-Modus ist schon an.' };
        startDisco(s, performance.now());
        log(
          'info',
          'Disco-Modus an',
          modeRef.current === 'bridge'
            ? `LED-Modi wechseln automatisch; die Bridge erhält etwa alle ${DISCO_INTERVAL_MS} ms einen neuen ctl.led-Wert (0–3).`
            : 'LEDs wechseln automatisch zwischen Regenbogen, Glut, Ozean und Neon.',
        );
        notify('Disco-Modus an.', 'success');
        publish();
        return { ok: true, message: 'Disco-Modus an.' };
      }
      if (!s.disco) return { ok: true, message: 'Disco-Modus ist schon aus.' };
      stopDisco(s);
      log('info', 'Disco-Modus aus', `LED-Modus: ${ledModeName(s.ledMode)}.`);
      notify('Disco-Modus aus.', 'info');
      persist();
      publish();
      return { ok: true, message: 'Disco-Modus aus.' };
    },
    [log, notify, persist, publish],
  );

  const toggleDisco = useCallback(() => {
    setDisco(!simRef.current.disco);
  }, [setDisco]);

  const headless = useCallback(() => {
    const s = simRef.current;
    if (!s.armed) {
      notify('Bitte zuerst scharfschalten.', 'warn');
      return;
    }
    s.headless = !s.headless;
    sendBtn('headless');
    log('info', `Headless-Modus ${s.headless ? 'an' : 'aus'}`, s.headless ? 'Steuerbefehle beziehen sich auf deine Blickrichtung.' : 'Steuerbefehle beziehen sich auf die Nase der Drohne.');
    publish();
  }, [log, notify, publish, sendBtn]);

  const ret = useCallback(() => {
    const s = simRef.current;
    if (!s.armed || !s.flying) {
      notify('Die Rückkehr braucht einen aktiven Flug.', 'warn');
      return;
    }
    if (modeRef.current === 'bridge') {
      sendBtn('return');
      log('info', 'Rückkehrbefehl gesendet', `Die ${TRANSPORT_LONG[transportRef.current]} muss die Rückkehr zum Startpunkt ausführen; KERN beendet sie nicht lokal.`);
      return;
    }
    if (s.autoReturn) {
      s.autoReturn = false;
      log('info', 'Rückkehr abgebrochen', 'Manuelle Steuerung wieder aktiv.');
    } else {
      s.autoReturn = true;
      s.auto = null;
      s.altTarget = null;
      s.pirouetteUntil = 0;
      s.flipUntil = 0;
      s.flipTurns = 1;
      log('info', 'Rückkehr eingeleitet', 'Die Drohne fliegt zum Startpunkt zurück und landet.');
    }
    publish();
  }, [log, notify, publish, sendBtn]);

  const emergency = useCallback(() => {
    const viaBridge = modeRef.current === 'bridge' && bridgeConnectedRef.current;
    if (viaBridge) {
      bridgeSend({ t: 'btn', id: 'emergency' });
    }
    disarmNow(
      viaBridge
        ? 'NOT-AUS: Befehl an die Bridge gesendet und lokal entschärft. Motorstopp nicht bestätigt.'
        : 'NOT-AUS: KERN lokal entschärft. Motorstopp nicht bestätigt.',
      'warn',
    );
    notify(viaBridge ? 'NOT-AUS gesendet. KERN lokal entschärft; Motorstopp nicht bestätigt.' : 'NOT-AUS: KERN lokal entschärft; Motorstopp nicht bestätigt.', 'warn');
  }, [bridgeSend, disarmNow, notify]);

  const setSpeed = useCallback(
    (speed: 1 | 2 | 3) => {
      if (simRef.current.speed === speed) return;
      simRef.current.speed = speed;
      log('info', `Tempo: ${SPEED_LABELS[speed]}`, 'Wirkt auf Steig- und Horizontalgeschwindigkeit.');
      publish();
    },
    [log, publish],
  );

  type VoiceOutcome = { ok: boolean; message: string; tone: 'ok' | 'warn' | 'error' };

  const executeVoiceIntent = (intent: VoiceIntent, label: string, source: 'voice' | 'text'): VoiceOutcome => {
    const s = simRef.current;
    const bridgeMode = modeRef.current === 'bridge';
    const bridgeOk = !bridgeMode || bridgeConnectedRef.current;
    const requireControl = (): string | null => {
      if (!bridgeOk) return 'Bridge nicht verbunden. Verbinde zuerst die Bridge.';
      if (!s.armed) return 'Drohne ist nicht scharf. Sage „Scharfschalten“ oder aktiviere den Sprachmodus.';
      return null;
    };
    const requireFlight = (): string | null => {
      const base = requireControl();
      if (base) return base;
      if (!s.flying) return 'Bitte zuerst abheben. Sage „Abheben“.';
      return null;
    };
    const fail = (message: string): VoiceOutcome => {
      log('warn', `${source === 'voice' ? 'Sprachbefehl' : 'Textbefehl'} nicht ausgeführt: ${label}`, message);
      notify(message, 'warn');
      return { ok: false, message, tone: 'warn' };
    };

    switch (intent.type) {
      case 'takeoff': {
        if (!bridgeOk) return fail('Bridge nicht verbunden. Verbinde zuerst die Bridge.');
        if (s.flying) return { ok: true, message: 'Die Drohne fliegt schon.', tone: 'ok' };
        if (s.battery <= 5) return { ok: false, message: 'Akku zu schwach für den Start. Bitte laden.', tone: 'error' };
        if (!s.armed && !armNow()) {
          return { ok: false, message: 'Scharfschalten nicht möglich. Prüfe Akku und Bridge.', tone: 'error' };
        }
        takeoff();
        return { ok: true, message: 'Abheben eingeleitet.', tone: 'ok' };
      }
      case 'land': {
        if (!bridgeOk) return fail('Bridge nicht verbunden. Verbinde zuerst die Bridge.');
        if (!s.flying) return { ok: true, message: 'Die Drohne ist schon am Boden.', tone: 'ok' };
        land();
        return { ok: true, message: 'Landung eingeleitet.', tone: 'ok' };
      }
      case 'emergency': {
        clearVoiceTimers();
        if (!s.armed && !s.flying) return { ok: true, message: 'Drohne ist bereits entschärft.', tone: 'ok' };
        emergency();
        return { ok: true, message: 'NOT-AUS ausgelöst. KERN lokal entschärft; Motorstopp nicht bestätigt.', tone: 'warn' };
      }
      case 'arm': {
        if (!bridgeOk) return fail('Bridge nicht verbunden. Verbinde zuerst die Bridge.');
        if (s.armed) return { ok: true, message: 'Drohne ist schon scharf.', tone: 'ok' };
        if (!armNow()) return { ok: false, message: 'Scharfschalten nicht möglich. Prüfe den Akku.', tone: 'error' };
        return { ok: true, message: 'Drohne ist scharf.', tone: 'ok' };
      }
      case 'disarm': {
        clearVoiceTimers();
        if (!s.armed) return { ok: true, message: 'Drohne ist bereits entschärft.', tone: 'ok' };
        disarmNow('Sprachbefehl: entschärfen.');
        return { ok: true, message: 'KERN lokal entschärft; Zustand der Drohne unbekannt.', tone: 'ok' };
      }
      case 'altitude': {
        const guard = requireFlight();
        if (guard) return fail(guard);
        const maxAlt = settingsRef.current.maxAltitude;
        const dir = intent.delta > 0 ? 'climb' : 'descend';
        if (bridgeMode) {
          // Ohne Höhentelemetrie zählt die angeforderte Differenz. Die maximale Zielhöhe kommt aus den Plugin-Einstellungen.
          const delta = round3(Math.abs(intent.delta));
          const visualBase = s.altTarget !== null ? s.altTarget : clamp(s.altitude, 0, maxAlt);
          s.altTarget = clamp(round3(visualBase + intent.delta), 0, maxAlt);
          s.auto = null;
          s.autoReturn = false;
          sendBtn(dir, { amount: delta });
          log(
            'info',
            `Sprachbefehl: ${label}`,
            `Befehl „${dir}“ (${delta.toFixed(1)} m) an ${TRANSPORT_LONG[transportRef.current]} gesendet.`,
          );
          publish();
          return { ok: true, message: `${delta.toFixed(1)} m ${intent.delta > 0 ? 'höher' : 'tiefer'}.`, tone: 'ok' };
        }
        const current = clamp(s.altitude, 0, maxAlt);
        // Stack repeat commands on the pending target, not on the current (still moving) altitude.
        const base = s.altTarget !== null ? s.altTarget : current;
        const target = clamp(round3(base + intent.delta), 0.25, maxAlt);
        if (Math.abs(target - base) < 0.04) {
          const msg = intent.delta > 0 ? 'Maximale Höhe erreicht.' : 'Mindesthöhe erreicht. Sage „Landen“ zum Landen.';
          return { ok: true, message: msg, tone: 'warn' };
        }
        s.altTarget = target;
        s.auto = null;
        s.autoReturn = false;
        log('info', `Sprachbefehl: ${label}`, `Neue Zielhöhe ${target.toFixed(1)} m.`);
        publish();
        return { ok: true, message: `Zielhöhe ${target.toFixed(1)} m.`, tone: 'ok' };
      }
      case 'flip': {
        const guard = requireFlight();
        if (guard) return fail(guard);
        const now = performance.now();
        if (s.flipUntil > now) return fail('Ein Salto läuft noch.');
        if (s.pirouetteUntil > now) return fail('Eine Pirouette läuft noch.');
        if (!startFlips(intent.count)) return fail('Salto konnte nicht gestartet werden.');
        const message =
          intent.count === 1
            ? 'Salto ausgeführt (360°).'
            : intent.count === 2
              ? 'Doppelsalto ausgeführt (2 × 360°).'
              : 'Dreifacher Salto ausgeführt (3 × 360°).';
        return { ok: true, message, tone: 'ok' };
      }
      case 'pirouette': {
        const guard = requireFlight();
        if (guard) return fail(guard);
        const now = performance.now();
        if (s.flipUntil > now) return fail('Ein Salto läuft noch.');
        if (s.pirouetteUntil > now) return fail('Eine Pirouette läuft noch.');
        if (!pirouette(intent.direction)) return fail('Pirouette konnte nicht gestartet werden.');
        return { ok: true, message: 'Pirouette ausgeführt (360°).', tone: 'ok' };
      }
      case 'speed': {
        const guard = requireControl();
        if (guard) return fail(guard);
        if (s.speed === intent.speed) return { ok: true, message: `Tempo ist schon ${SPEED_LABELS[intent.speed]}.`, tone: 'ok' };
        setSpeed(intent.speed);
        return { ok: true, message: `Tempo: ${SPEED_LABELS[intent.speed]}.`, tone: 'ok' };
      }
      case 'speedStep': {
        const guard = requireControl();
        if (guard) return fail(guard);
        const next = clamp(s.speed + intent.delta, 1, 3) as 1 | 2 | 3;
        if (next === s.speed) {
          return {
            ok: true,
            message: intent.delta > 0 ? 'Tempo ist schon schnell.' : 'Tempo ist schon langsam.',
            tone: 'warn',
          };
        }
        setSpeed(next);
        return { ok: true, message: `Tempo: ${SPEED_LABELS[next]}.`, tone: 'ok' };
      }
      case 'led': {
        const guard = requireControl();
        if (guard) return fail(guard);
        const previous = s.ledMode;
        led();
        const nextMode = (previous + 1) % LED_MODES.length;
        return { ok: true, message: `LED-Modus: ${ledModeName(nextMode)}.`, tone: 'ok' };
      }
      case 'disco': {
        const guard = requireControl();
        if (guard) return fail(guard);
        const result = setDisco(intent.enabled);
        return { ok: result.ok, message: result.message, tone: result.ok ? 'ok' : 'warn' };
      }
      case 'headless': {
        const guard = requireControl();
        if (guard) return fail(guard);
        headless();
        return { ok: true, message: `Headless ${s.headless ? 'an' : 'aus'}.`, tone: 'ok' };
      }
      case 'return': {
        const guard = requireFlight();
        if (guard) return fail(guard);
        const wasReturning = s.autoReturn;
        ret();
        return { ok: true, message: wasReturning ? 'Rückkehr abgebrochen.' : 'Rückkehr eingeleitet.', tone: 'ok' };
      }
      default:
        return { ok: false, message: 'Befehl nicht erkannt.', tone: 'warn' };
    }
  };

  const executeVoiceText = (raw: string, source: 'voice' | 'text') => {
    const text = raw.replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!text) return;
    if (source === 'voice') {
      const now = Date.now();
      const key = normalizeVoiceText(text);
      if (key && key === lastVoiceRef.current.text && now - lastVoiceRef.current.ts < 900) return;
      lastVoiceRef.current = { text: key, ts: now };
    }
    const commands: VoiceCommand[] = parseVoiceCommands(text);
    if (commands.length === 0) {
      setVoiceTurn({
        transcript: text,
        result: `Nicht erkannt: „${text}“. Versuche „ein bisschen höher“, „Doppelsalto“, „Pirouette“ oder „Disco an“.`,
        tone: 'warn',
      });
      return;
    }
    log(
      'info',
      `${source === 'voice' ? 'Sprachbefehl' : 'Textbefehl'}: ${commands.map((cmd) => cmd.label).join(' → ')}`,
      `Erkannt aus: „${text}“`,
    );
    clearVoiceTimers();
    const first = executeVoiceIntent(commands[0].intent, commands[0].label, source);
    setVoiceTurn({ transcript: text, result: `${commands[0].label}: ${first.message}`, tone: first.tone });
    // Fehlgeschlagene, entschärfende oder Not-Aus-Befehle starten keine Folgeaktionen.
    const haltsChain = commands[0].intent.type === 'emergency' || commands[0].intent.type === 'disarm';
    if (!first.ok || haltsChain) return;
    let delayMs = 0;
    for (let i = 1; i < commands.length; i++) {
      const previous = commands[i - 1];
      const previousDuration =
        previous.intent.type === 'flip'
          ? previous.intent.count * 700 + 150
          : previous.intent.type === 'pirouette'
            ? 900 + 150
            : previous.intent.type === 'altitude'
              ? 650
              : previous.intent.type === 'takeoff'
                ? 900
                : 300;
      delayMs += previousDuration + 200;
      const cmd = commands[i];
      const timer = window.setTimeout(() => {
        const outcome = executeVoiceIntent(cmd.intent, cmd.label, source);
        setVoiceTurn({ transcript: text, result: `${cmd.label}: ${outcome.message}`, tone: outcome.tone });
      }, delayMs);
      voiceTimersRef.current.push(timer);
    }
  };

  voiceHandlerRef.current = executeVoiceText;

  const toggleVoiceMode = () => {
    if (voiceActiveRef.current) {
      clearVoiceTimers();
      setVoiceActive(false);
      setVoiceTurn((turn) => ({ ...turn, result: 'Sprachmodus aus. Manuelle Steuerung bleibt aktiv.', tone: 'ok' }));
      log('info', 'Sprachsteuerung deaktiviert', 'Mikrofon ist aus. Die Drohne bleibt im aktuellen Zustand.');
      return;
    }
    if (modeRef.current === 'bridge' && !bridgeConnectedRef.current) {
      notify('Bridge nicht verbunden. Verbinde zuerst die Bridge, um den Sprachmodus zu starten.', 'warn');
      return;
    }
    const s = simRef.current;
    if (!s.armed && !armNow()) {
      notify('Sprachmodus konnte nicht starten: Drohne lässt sich nicht scharfschalten.', 'error');
      return;
    }
    setVoiceActive(true);
    const engineHint =
      voice.engine === 'none'
        ? 'Spracherkennung fehlt in dieser Umgebung – nutze die Schnellbefehle oder das Textfeld.'
        : 'Sag z. B. „Abheben“, „ein bisschen höher“, „Doppelsalto“ oder „Pirouette“.';
    setVoiceTurn({ transcript: '', result: `Sprachmodus aktiv. ${engineHint}`, tone: 'ok' });
    log(
      'info',
      'Sprachsteuerung aktiviert',
      `Drohne scharfgeschaltet · ${TRANSPORT_LONG[transportRef.current]} · ${voiceEngineLabel(voice.engine)}`,
    );
    notify('Sprachmodus aktiv.', 'success');
  };

  const disconnectTransport = async (target: BridgeTransportId = transport, announce = true) => {
    if (target === transportRef.current && bridgeConnectedRef.current) {
      intentionalDisconnectRef.current = true;
    }
    cancelReconnect();
    setLinkAlert(null);
    if (simRef.current.armed) disarmNow(`${TRANSPORT_LONG[target]} wird getrennt.`);
    if (target === 'serial') await serialBridge.disconnect();
    else if (target === 'ble') bleUart.disconnect();
    else wsBridge.disconnect();
    if (announce) {
      logBridge('info', `${TRANSPORT_LONG[target]} getrennt`, 'Manuell getrennt. Automatisches Wiederverbinden ist aus.');
      notify(`${TRANSPORT_LONG[target]} getrennt.`, 'info');
      setAutoTone('info');
      setAutoNote(`${TRANSPORT_LONG[target]} getrennt.`);
    }
  };

  const changeTransport = (next: BridgeTransportId) => {
    if (next === transport) return;
    if (simRef.current.armed) {
      disarmNow(`Transportwechsel auf ${TRANSPORT_LONG[next]} – KERN lokal entschärft.`);
    }
    const previous = transport;
    cancelReconnect();
    setLinkAlert(null);
    void disconnectTransport(transport, false);
    updateDeviceInfo(deviceId, {
      name: device?.name ?? 'Chameleon Drohne',
      room: device?.room ?? 'Allgemein',
      config: { transport: next },
    });
    notify(`Bridge-Weg: ${TRANSPORT_LONG[next]}.`, 'info');
    flightRecorder.record('mode', 'info', `Bridge-Weg: ${TRANSPORT_LONG[next]}`, `Gewechselt von ${TRANSPORT_LONG[previous]}.`);
    setAutoNote(null);
    setAutoCandidates([]);
    setAutoAttempts([]);
    setAutoModalOpen(false);
  };

  const connectTransport = async () => {
    if (autoScanning || autoConnecting !== null) return;
    cancelReconnect();
    setAutoNote(null);
    setAutoCandidates([]);
    setAutoAttempts([]);
    setAutoModalOpen(false);
    setBusy(true);
    try {
      if (transport === 'serial') {
        await serialBridge.connect(settings.baud);
        logBridge('success', 'USB-Bridge verbunden', `${settings.baud} Baud · Web Serial`);
      } else if (transport === 'ble') {
        await bleUart.connect(bleUuids);
        logBridge('success', 'Bluetooth-Bridge verbunden', bleUart.getSnapshot().deviceName || 'BLE-UART-Gerät');
      } else {
        const normalized = normalizeBridgeUrl(wsUrlInput);
        await wsBridge.connect(normalized);
        setWsUrlInput(normalized);
        updateSettings({ bridgeUrl: normalized });
        updateDeviceInfo(deviceId, {
          name: device?.name ?? 'Chameleon Drohne',
          room: device?.room ?? 'Allgemein',
          config: { mode: 'bridge', wsUrl: normalized },
        });
        logBridge('success', 'WLAN-Bridge verbunden', normalized);
      }
      notify(`${TRANSPORT_LONG[transport]} verbunden.`, 'success');
    } catch (error) {
      const msg = friendlyError(error, `${TRANSPORT_LONG[transport]} konnte nicht verbunden werden.`);
      logBridge('error', 'Bridge-Verbindung fehlgeschlagen', `${TRANSPORT_LONG[transport]} · ${msg}`);
      notify(msg, 'error');
      if (linkAlertRef.current?.kind === 'lost') beginReconnect(transport, false);
    } finally {
      setBusy(false);
    }
  };

  const connectAutoCandidate = async (candidate: BridgeCandidate) => {
    cancelReconnect();
    setAutoConnecting(candidate.name);
    setAutoTone('info');
    setAutoNote(`Verbinde mit ${candidate.name} (${TRANSPORT_LONG[candidate.transport]}) …`);
    try {
      if (simRef.current.armed) {
        disarmNow(`Automatische Verbindung (${TRANSPORT_LONG[candidate.transport]}) – KERN lokal entschärft.`);
      }
      await candidate.connect();
      const config: Record<string, unknown> = { mode: 'bridge', transport: candidate.transport };
      if (candidate.transport === 'ws' && candidate.wsUrl) {
        config.wsUrl = candidate.wsUrl;
        setWsUrlInput(candidate.wsUrl);
        updateSettings({ bridgeUrl: candidate.wsUrl });
      }
      updateDeviceInfo(deviceId, {
        name: device?.name ?? 'Chameleon Drohne',
        room: device?.room ?? 'Allgemein',
        config,
      });
      logBridge('success', `Automatisch verbunden · ${TRANSPORT_LONG[candidate.transport]}`, `${candidate.name} · ${candidate.detail}`);
      notify(`Automatisch verbunden: ${candidate.name}.`, 'success');
      setAutoTone('success');
      setAutoNote(`Verbunden mit ${candidate.name}.`);
      setAutoCandidates([]);
      setAutoAttempts([]);
      setAutoModalOpen(false);
    } catch (error) {
      const msg = friendlyError(error, `${candidate.name} konnte nicht verbunden werden.`);
      logBridge('error', 'Automatische Verbindung fehlgeschlagen', `${TRANSPORT_LONG[candidate.transport]} · ${candidate.name} · ${msg}`);
      notify(msg, 'error');
      setAutoTone('error');
      setAutoNote(`Verbindung fehlgeschlagen: ${msg}`);
      if (linkAlertRef.current?.kind === 'lost') beginReconnect(transportRef.current, false);
    } finally {
      setAutoConnecting(null);
    }
  };

  const autoConnect = async () => {
    if (autoScanning || autoConnecting !== null) return;
    if (busy || bridgeConnecting) {
      notify('Eine Verbindung läuft bereits. Bitte warten.', 'info');
      return;
    }
    if (bridgeConnectedRef.current) {
      const currentTransport = transportRef.current;
      setAutoAttempts([]);
      setAutoCandidates([]);
      setAutoModalOpen(false);
      flightRecorder.record('connection', 'info', 'Bereits verbunden', TRANSPORT_LONG[currentTransport]);
      notify(`Bereits verbunden: ${TRANSPORT_LONG[currentTransport]}.`, 'info');
      setAutoTone('success');
      setAutoNote(`Bereits verbunden über ${TRANSPORT_LONG[currentTransport]}.`);
      return;
    }
    setAutoScanning(true);
    setAutoTone('info');
    setAutoNote('Suche über USB, Bluetooth LE und WLAN …');
    setAutoAttempts([]);
    setAutoCandidates([]);
    setAutoModalOpen(false);
    flightRecorder.record(
      'connection',
      'info',
      'Automatische Bridge-Suche gestartet',
      'USB-Seriell, Bluetooth LE und WLAN werden geprüft.',
    );
    const configuredUrl = String(device?.config.wsUrl ?? '').trim();
    const savedUrl = String(state.settings.bridgeUrl ?? '').trim();
    try {
      const report = await discoverBridges({ baud: settings.baud, bleUuids, extraWsUrls: [savedUrl, wsUrlInput, configuredUrl] });
      setAutoAttempts(report.attempts);
      if (report.candidates.length === 0) {
        const summary = summarizeAttempts(report.attempts);
        setAutoTone('error');
        setAutoNote('Keine Bridge gefunden. Prüfe Strom, Nähe, WLAN und USB-Freigabe.');
        notify('Keine Bridge gefunden. Prüfe, ob die Bridge eingeschaltet und in Reichweite ist.', 'warn');
        logBridge('warn', 'Keine Bridge gefunden', summary.slice(0, 700));
        return;
      }
      for (const candidate of report.candidates) {
        const transportLabel = TRANSPORT_LONG[candidate.transport];
        const candidateLabel = candidate.name.startsWith(transportLabel) ? candidate.name : `${transportLabel} · ${candidate.name}`;
        flightRecorder.record('connection', 'success', 'Bridge gefunden', `${candidateLabel} · ${candidate.detail}`);
      }
      if (report.candidates.length === 1) {
        const only = report.candidates[0];
        setAutoTone('info');
        setAutoNote(`Gefunden: ${only.name}. Verbinde automatisch …`);
        await connectAutoCandidate(only);
        return;
      }
      setAutoCandidates(report.candidates);
      setAutoModalOpen(true);
      setAutoTone('info');
      setAutoNote(`${report.candidates.length} Bridges gefunden. Bitte im Dialog auswählen.`);
      notify(`${report.candidates.length} Bridges gefunden – bitte auswählen.`, 'info');
      flightRecorder.record(
        'connection',
        'info',
        'Mehrere Bridges gefunden',
        report.candidates.map((candidate) => candidate.name).join(' · '),
      );
    } catch (error) {
      const msg = friendlyError(error, 'Automatische Suche fehlgeschlagen.');
      setAutoTone('error');
      setAutoNote(`Suche fehlgeschlagen: ${msg}`);
      logBridge('error', 'Automatische Suche fehlgeschlagen', msg);
      notify(msg, 'error');
    } finally {
      setAutoScanning(false);
    }
  };

  const chooseAutoCandidate = (candidate: BridgeCandidate) => {
    setAutoModalOpen(false);
    void connectAutoCandidate(candidate);
  };

  const filteredRecorder = useMemo(
    () => (recorderFilter === 'all' ? recorderEntries : recorderEntries.filter((entry) => entry.kind === recorderFilter)),
    [recorderEntries, recorderFilter],
  );
  const recorderCounts = useMemo(() => {
    const counts: Record<RecorderKind, number> = { command: 0, mode: 0, connection: 0, error: 0, system: 0 };
    for (const entry of recorderEntries) counts[entry.kind] += 1;
    return counts;
  }, [recorderEntries]);
  const recorderMeta = () => ({
    mode: 'Bridge',
    transport: TRANSPORT_LONG[transport],
    bridgeConnected,
    bridgeStatus,
    device: device?.name ?? '',
  });
  const exportRecorder = async (format: 'json' | 'text') => {
    const entries = flightRecorder.getEntries();
    const meta = recorderMeta();
    const label = format === 'json' ? 'JSON' : 'Text';
    if (isNativeAndroid()) {
      // Android WebView has no download folder access; clipboard is the reliable export path there.
      const content = format === 'json' ? recorderToJson(entries, meta) : recorderToText(entries, meta);
      const ok = await copyText(content);
      if (ok) {
        flightRecorder.record(
          'system',
          'info',
          'Schwarzer Kasten exportiert',
          `${entries.length} Einträge als ${label} in die Zwischenablage kopiert (Android).`,
        );
        notify(`${label}-Export in die Zwischenablage kopiert. Jetzt in eine Datei oder Nachricht einfügen.`, 'success');
      } else {
        notify('Export fehlgeschlagen: Die Zwischenablage ist nicht verfügbar.', 'error');
      }
      return;
    }
    try {
      if (format === 'json') {
        downloadText(recorderFilename('json'), recorderToJson(entries, meta), 'application/json;charset=utf-8');
      } else {
        downloadText(recorderFilename('txt'), recorderToText(entries, meta), 'text/plain;charset=utf-8');
      }
      flightRecorder.record(
        'system',
        'info',
        'Schwarzer Kasten exportiert',
        `${entries.length} Einträge als ${label} heruntergeladen.`,
      );
      notify(`Schwarzer Kasten als ${label} exportiert.`, 'success');
    } catch (error) {
      notify(friendlyError(error, 'Export fehlgeschlagen.'), 'error');
    }
  };
  const copyRecorder = async () => {
    const entries = flightRecorder.getEntries();
    const ok = await copyText(recorderToText(entries, recorderMeta()));
    if (ok) {
      flightRecorder.record('system', 'info', 'Schwarzer Kasten kopiert', `${entries.length} Einträge in die Zwischenablage.`);
      notify('Schwarzer Kasten in die Zwischenablage kopiert.', 'success');
    } else {
      notify('Kopieren nicht möglich. Nutze JSON- oder Text-Export.', 'error');
    }
  };
  const clearRecorder = () => {
    flightRecorder.clear();
    flightRecorder.record('system', 'info', 'Schwarzer Kasten geleert', 'Alle bisherigen Einträge wurden gelöscht.');
    setConfirmRecorderClear(false);
    setRecorderFilter('all');
    notify('Schwarzer Kasten geleert.', 'info');
  };

  actionsRef.current = {
    takeoff,
    land,
    takeoffLand,
    flip,
    led,
    headless,
    ret,
    emergency,
    armToggle,
  };

  // Keyboard controls
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (['w', 'a', 's', 'd', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key)) {
        keysRef.current.add(key);
        if (key.startsWith('Arrow')) e.preventDefault();
        return;
      }
      if (e.repeat) return;
      const actions = actionsRef.current;
      if (!actions) return;
      if (key === 'f') {
        e.preventDefault();
        actions.flip();
      } else if (key === 'l') {
        e.preventDefault();
        actions.led();
      } else if (key === 'h') {
        e.preventDefault();
        actions.headless();
      } else if (key === 'r') {
        e.preventDefault();
        actions.ret();
      } else if (key === 't') {
        e.preventDefault();
        actions.takeoffLand();
      }
    };
    const up = (e: KeyboardEvent) => {
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      keysRef.current.delete(key);
    };
    const clear = () => keysRef.current.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', clear);
    };
  }, []);

  const clearPendingCommand = useCallback(() => {
    setDeviceState(deviceId, { pendingCommand: null });
  }, [deviceId, setDeviceState]);

  const runDroneCommand = useCallback((command: string) => {
    const actions = actionsRef.current;
    if (!actions) return;
    switch (command) {
      case 'takeoff':
        actions.takeoff();
        break;
      case 'land':
        actions.land();
        break;
      case 'led':
        actions.led();
        break;
      case 'headless':
        actions.headless();
        break;
      case 'flip':
        actions.flip();
        break;
      case 'return':
        actions.ret();
        break;
      case 'emergency':
        actions.emergency();
        break;
      default:
        break;
    }
  }, []);

  // Commands from automations while the studio is open.
  useEffect(() => {
    if (!pluginEnabled) return;
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ deviceId: string; command: string }>).detail;
      if (!detail || detail.deviceId !== deviceId) return;
      runDroneCommand(detail.command);
      clearPendingCommand();
    };
    window.addEventListener('kern:drone-command', handler);
    return () => window.removeEventListener('kern:drone-command', handler);
  }, [deviceId, pluginEnabled, runDroneCommand, clearPendingCommand]);

  // Commands queued while the studio was closed are consumed once on open.
  useEffect(() => {
    if (!pluginEnabled) return;
    const pending = initialPendingRef.current;
    if (!pending) return;
    initialPendingRef.current = null;
    log('info', `Vorgemerkter Drohnen-Befehl „${pending}“ übernommen`, 'Aus einer Automation beim Öffnen des Flugstudios übernommen. Die Scharfschaltung bleibt Pflicht.');
    runDroneCommand(pending);
    clearPendingCommand();
  }, [pluginEnabled, log, runDroneCommand, clearPendingCommand]);

  const onLeftStick = useCallback((x: number, y: number) => {
    controlsRef.current.leftX = x;
    controlsRef.current.leftY = y;
  }, []);
  const onRightStick = useCallback((x: number, y: number) => {
    controlsRef.current.rightX = x;
    controlsRef.current.rightY = y;
  }, []);

  if (!device) return null;

  if (!pluginEnabled) {
    return (
      <div className="page flight-page">
        <PageHeader eyebrow={`Flugstudio · Ref. ${DRONE_MODEL.ref}`} title={device.name} description="Das Flugstudio ist pausiert, weil das Drohnen-Plugin deaktiviert wurde." />
        <div className="panel">
          <EmptyState
            icon={<Lock size={26} />}
            title="Drohnen-Plugin deaktiviert"
            text="Aktiviere „Chameleon RC Drone“ auf der Plugin-Seite, um die Bridge-Steuerung weiter zu nutzen."
            action={<button type="button" className="btn primary" onClick={() => onNavigate('plugins')}>Zu den Plugins</button>}
          />
        </div>
      </div>
    );
  }

  const battery = clamp(sim.battery, 0, 100);
  const ledColor = ledModeColor(sim.ledMode);
  const flipping = sim.flipUntil > performance.now();
  const pirouetting = sim.pirouetteUntil > performance.now();
  const flipChipLabel = sim.flipTurns === 1 ? '360°-Stunt' : sim.flipTurns === 2 ? 'Doppelsalto' : 'Dreifacher Salto';
  const canControl = bridgeConnected;
  const controlsDisabled = !sim.armed || !canControl;
  const lowBattery = battery < 20;
  const stateLabel = !canControl
    ? 'Bridge getrennt'
    : sim.flying
      ? sim.auto === 'landing'
        ? 'Landung'
        : sim.auto === 'takeoff'
          ? 'Abheben'
          : sim.autoReturn
            ? 'Rückkehr'
            : 'Im Flug'
      : sim.armed
        ? 'Scharf'
        : 'Entschärft';
  const stateTone: 'ok' | 'warn' | 'idle' = !canControl ? 'idle' : sim.flying ? 'ok' : sim.armed ? 'warn' : 'idle';
  const signalText = sim.rssi !== null ? `${Math.round(sim.rssi)} dBm` : bridgeConnected ? 'Verbunden' : '–';
  void nowTick;
  const reconnectSeconds = reconnectState.nextAt
    ? Math.max(0, Math.ceil((reconnectState.nextAt - Date.now()) / 1000))
    : 0;

  const radarMaxDist = 14;
  const radarPos = Math.hypot(sim.posX, sim.posZ);
  const radarScale = radarPos > radarMaxDist ? radarMaxDist / radarPos : 1;
  const radarX = sim.posX * radarScale;
  const radarY = -sim.posZ * radarScale;

  return (
    <div className="page flight-page">
      <PageHeader
        eyebrow={`Flugstudio · Chameleon · Ref. ${DRONE_MODEL.ref}`}
        title={device.name}
        description="Bridge-Steuerung für die Chameleon-Drohne per USB, Bluetooth LE oder WLAN. Bei einem Verbindungsabbruch wird automatisch entschärft und neu verbunden."
        actions={
          <div className="flight-head-actions">
            <span className={`chip conn-chip ${bridgeConnected ? 'chip-ok' : bridgeStatus === 'error' ? 'chip-err' : ''}`}>
              <StatusDot tone={bridgeConnected ? 'ok' : bridgeStatus === 'error' ? 'err' : 'idle'} pulse={bridgeConnected} />
              {bridgeChipText}
            </span>
          </div>
        }
      />

      {linkAlert && (
        <div
          className={`link-alert link-alert-${linkAlert.kind}`}
          role={linkAlert.kind === 'lost' ? 'alert' : 'status'}
          aria-live={linkAlert.kind === 'lost' ? 'assertive' : 'polite'}
        >
          <span className="link-alert-icon">
            {linkAlert.kind === 'lost' ? <ShieldAlert size={22} /> : <ShieldCheck size={22} />}
          </span>
          <div className="link-alert-body">
            <strong>
              {linkAlert.kind === 'lost'
                ? `Verbindung verloren – Drohne${linkAlert.wasArmed ? ' automatisch entschärft' : ' entschärft'}`
                : 'Wieder verbunden – KERN lokal entschärft'}
            </strong>
            <span>
              {linkAlert.kind === 'lost' ? (
                <>
                  {TRANSPORT_LONG[linkAlert.transport]}: {linkAlert.message}{' '}
                  {reconnectState.phase === 'connecting'
                    ? `Neuer Verbindungsversuch läuft (Versuch ${reconnectState.attempt}) …`
                    : `Automatischer Wiederverbindungsversuch ${Math.max(1, reconnectState.attempt)} in ${reconnectSeconds} s.`}
                </>
              ) : (
                linkAlert.message
              )}
            </span>
            {linkAlert.kind === 'lost' && reconnectState.error && (
              <span className="link-alert-error">Letzter Fehler: {reconnectState.error}</span>
            )}
          </div>
          <div className="link-alert-actions">
            {linkAlert.kind === 'lost' ? (
              <>
                <button
                  type="button"
                  className="btn btn-sm primary"
                  onClick={() => setReconnectKick((k) => k + 1)}
                  disabled={reconnectState.phase === 'connecting'}
                >
                  <RefreshCw size={14} /> Jetzt versuchen
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void autoConnect()}
                  disabled={autoScanning || autoConnecting !== null || busy || bridgeConnecting}
                >
                  <Radar size={14} /> Bridge suchen
                </button>
                <button
                  type="button"
                  className="btn btn-sm ghost"
                  onClick={() => {
                    const wasConnecting = reconnectState.phase === 'connecting';
                    cancelReconnect();
                    setLinkAlert(null);
                    if (wasConnecting) {
                      // Laufenden Verbindungsversuch wirklich abbrechen, damit er nicht still erfolgreich wird.
                      if (transportRef.current === 'serial') void serialBridge.disconnect();
                      else if (transportRef.current === 'ble') bleUart.disconnect();
                      else wsBridge.disconnect();
                    }
                    setAutoNote('Automatisches Wiederverbinden abgebrochen. Manuell verbinden oder erneut suchen.');
                  }}
                >
                  Abbrechen
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-sm ghost" onClick={() => setLinkAlert(null)}>
                Schließen
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flight-layout">
        <div className="flight-main">
          <section
            className={`flight-stage ${sim.flying ? 'is-flying' : ''} ${sim.armed ? 'is-armed' : ''} ${sim.disco ? 'is-disco' : ''}`}
            style={{ background: `radial-gradient(ellipse at 50% 42%, ${hexToRgba(ledColor, sim.flying ? 0.19 : 0.08)}, transparent 62%), linear-gradient(160deg, #121920 0%, #0b1015 58%, #0a0e13 100%)` }}
          >
            <div className="stage-grid" />

            <div className="hud-tile hud-altitude">
              <span>Höhe</span>
              <strong>{sim.altitude.toFixed(1)}<small>m</small></strong>
              <div className="hud-meter"><i style={{ width: `${clamp((sim.altitude / 15) * 100, 0, 100)}%` }} /></div>
            </div>
            <div className={`hud-tile hud-battery ${lowBattery ? 'is-low' : ''}`}>
              <span>Akku</span>
              <strong>{Math.round(battery)}<small>%</small></strong>
              <div className="hud-meter"><i style={{ width: `${battery}%`, background: lowBattery ? '#ff6370' : ledColor }} /></div>
            </div>

            <div className="stage-state">
              <span className={`state-pill state-${stateTone}`}>
                <StatusDot tone={stateTone} pulse={sim.flying || sim.armed} />
                {stateLabel}
              </span>
              {sim.headless && <span className="chip chip-xs">Headless</span>}
              {sim.autoReturn && <span className="chip chip-xs chip-cyan">Auto-Rückkehr</span>}
              {flipping && <span className="chip chip-xs chip-cyan">{flipChipLabel}</span>}
              {pirouetting && <span className="chip chip-xs chip-cyan">Pirouette</span>}
              {sim.disco && <span className="chip chip-xs chip-disco">Disco</span>}
              {voiceActive && <span className="chip chip-xs chip-ok">Sprachmodus</span>}
            </div>

            <div className="stage-center">
              <div className="drone-shadow" style={{ transform: `translateX(-50%) scale(${1 - clamp(sim.altitude / 28, 0, 0.45)})`, opacity: sim.flying ? clamp(0.38 - sim.altitude * 0.014, 0.12, 0.38) : 0.42 }} />
              <div
                className="drone-rig"
                style={{
                  transform: `translate3d(${clamp(sim.inRoll * 16, -16, 16)}px, ${-clamp(sim.altitude * 2.2, 0, 30) - (sim.flying ? 4 : 0)}px, 0) rotateX(${sim.inPitch * 17}deg) rotateY(${sim.inRoll * 19}deg) rotateZ(${sim.flying && (!sim.headless || pirouetting) ? sim.heading : 0}deg)`,
                }}
              >
                <div
                  className={`drone-flip ${flipping ? 'is-flipping' : ''}`}
                  style={flipping ? { animationIterationCount: Math.max(1, sim.flipTurns) } : undefined}
                >
                  <DroneVisual size={292} spinning={sim.flying} ledColor={ledColor} disco={sim.disco} />
                </div>
              </div>
            </div>

            {!sim.armed && (
              <div className="stage-lock">
                <Lock size={14} />
                <span>{canControl ? 'Entschärft – scharfschalten, um zu steuern.' : 'Bridge verbinden, um zu steuern.'}</span>
              </div>
            )}

            <div className="stage-radar" aria-hidden="true">
              <svg viewBox="-14 -14 28 28">
                <circle r="12" fill="rgba(8,12,16,.55)" stroke="rgba(237,241,230,.14)" strokeWidth="0.3" />
                <circle r="7.5" fill="none" stroke="rgba(237,241,230,.08)" strokeWidth="0.25" />
                <circle r="3.4" fill="none" stroke="rgba(237,241,230,.08)" strokeWidth="0.25" />
                <line x1="-12" y1="0" x2="12" y2="0" stroke="rgba(237,241,230,.08)" strokeWidth="0.25" />
                <line x1="0" y1="-12" x2="0" y2="12" stroke="rgba(237,241,230,.08)" strokeWidth="0.25" />
                <circle cx="0" cy="0" r="1.1" fill="none" stroke="rgba(237,241,230,.5)" strokeWidth="0.4" />
                <g transform={`translate(${radarX.toFixed(2)} ${radarY.toFixed(2)}) rotate(${sim.flying ? sim.heading : 0})`}>
                  <circle r="1.35" fill={ledColor} />
                  <path d="M 0 -2.4 L 1.1 -0.9 L -1.1 -0.9 Z" fill={ledColor} opacity="0.85" />
                </g>
              </svg>
              <span>Radar</span>
            </div>

            <div className="stage-readout">
              <span className="mono">X {sim.posX.toFixed(1)} · Z {sim.posZ.toFixed(1)} · HDG {String(Math.round(sim.flying ? sim.heading : 0)).padStart(3, '0')}°</span>
              <span>
                <Sparkles size={12} style={{ color: ledColor }} /> {sim.disco ? `Disco · ${ledModeName(sim.ledMode)}` : ledModeName(sim.ledMode)} · Tempo {SPEED_LABELS[sim.speed]}
              </span>
            </div>
          </section>

          <VoiceControlPanel
            active={voiceActive}
            onToggle={toggleVoiceMode}
            engine={voice.engine}
            listening={voice.listening}
            interim={voice.interim}
            error={voice.error}
            transcript={voiceTurn.transcript}
            result={voiceTurn.result}
            tone={voiceTurn.tone}
            onTextCommand={(text) => executeVoiceText(text, 'text')}
          />

          <section className="panel flight-controls">
            <div className="controls-head">
              <div>
                <div className="eyebrow">Manuelle Steuerung</div>
                <h3>Steuerknüppel</h3>
              </div>
              <span className="controls-mode-hint">
                {sim.armed && canControl ? 'Maus, Touch oder Tastatur aktiv' : 'Scharfschalten zum Aktivieren'}
              </span>
            </div>
            <div className="controls-grid">
              <Joystick
                label="Gas & Gieren"
                hint="W/S Gas · A/D Gieren"
                accent="lime"
                disabled={controlsDisabled}
                onChange={onLeftStick}
                testId="joystick-left"
              />
              <div className="controls-center">
                <span className="field-label">Tempo</span>
                <div className="speed-dial" role="group" aria-label="Geschwindigkeit">
                  {([1, 2, 3] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`speed-btn ${sim.speed === n ? 'is-active' : ''}`}
                      onClick={() => setSpeed(n)}
                      aria-pressed={sim.speed === n}
                    >
                      <span className="speed-bars">
                        <i /><i /><i />
                      </span>
                      {SPEED_LABELS[n]}
                    </button>
                  ))}
                </div>
                <div className="key-hints">
                  <span><kbd>F</kbd> Stunt</span>
                  <span><kbd>L</kbd> LED</span>
                  <span><kbd>H</kbd> Headless</span>
                  <span><kbd>T</kbd> Start/Landung</span>
                </div>
              </div>
              <Joystick
                label="Neigen & Rollen"
                hint="Pfeiltasten ↑ ↓ ← →"
                accent="cyan"
                disabled={controlsDisabled}
                onChange={onRightStick}
                testId="joystick-right"
              />
            </div>
          </section>
        </div>

        <aside className="flight-side">
          <section className="panel flight-command">
            <div className="command-head">
              <div>
                <div className="eyebrow">Flugkontrolle</div>
                <h3>{TRANSPORT_LONG[transport]}</h3>
              </div>
              <span className="command-chip">
                <StatusDot tone={stateTone} /> {stateLabel}
              </span>
            </div>

            <div className="auto-bridge">
              <button
                type="button"
                className="btn btn-block btn-lg auto-bridge-btn"
                onClick={() => void autoConnect()}
                disabled={autoScanning || autoConnecting !== null || busy || bridgeConnecting}
                title="Sucht automatisch per USB, Bluetooth LE und WLAN nach einer erreichbaren Bridge."
              >
                {autoScanning || autoConnecting !== null ? <Spinner size={15} /> : <Radar size={16} />}
                {autoScanning
                  ? 'Suche USB, Bluetooth, WLAN …'
                  : autoConnecting !== null
                    ? `Verbinde ${autoConnecting} …`
                    : 'Automatisch verbinden'}
              </button>
              <p className="field-hint auto-bridge-hint">
                Prüft freigegebene USB-Ports, Bluetooth-Geräte und WLAN-Adressen (Bridge-URL, 192.168.4.1, lokal). Bei mehreren Treffern wählst du aus.
              </p>
              {autoNote && (
                <p className={`auto-bridge-note tone-${autoTone}`} role="status">
                  {autoNote}
                </p>
              )}
              {autoCandidates.length > 1 && !autoModalOpen && !autoScanning && (
                <button type="button" className="link-btn" onClick={() => setAutoModalOpen(true)}>
                  Gefundene Bridges anzeigen ({autoCandidates.length})
                </button>
              )}
              {autoAttempts.length > 0 && !autoScanning && (
                <details className="auto-bridge-attempts">
                  <summary>Suchprotokoll · {autoAttempts.length} Wege geprüft</summary>
                  <ul>
                    {autoAttempts.map((attempt, index) => (
                      <li key={`${attempt.transport}-${attempt.target}-${index}`} className={attempt.ok ? 'is-ok' : 'is-miss'}>
                        <span className="attempt-mark">{attempt.ok ? '✓' : '–'}</span>
                        <span>
                          <strong>{TRANSPORT_SHORT[attempt.transport]}</strong> {attempt.target}: {attempt.detail}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>

            <div className="arm-box">
              {mode === 'bridge' && (
                <div className="transport-picker">
                  <span className="field-label">Bridge-Weg</span>
                  <div className="segmented transport-seg" role="group" aria-label="Bridge-Weg">
                    {(['serial', 'ble', 'ws'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={transport === t ? 'is-active' : ''}
                        onClick={() => changeTransport(t)}
                        aria-pressed={transport === t}
                        disabled={autoScanning || autoConnecting !== null}
                      >
                        {t === 'serial' ? <Usb size={14} /> : t === 'ble' ? <Bluetooth size={14} /> : <Wifi size={14} />}
                        {TRANSPORT_SHORT[t]}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="arm-status">
                <span className={`arm-icon ${sim.armed ? 'is-on' : ''}`}>{sim.armed ? <ShieldCheck size={20} /> : <Shield size={20} />}</span>
                <div>
                  <strong>{sim.armed ? 'Drohne ist scharf' : 'Drohne ist gesperrt'}</strong>
                  <span>{sim.armed ? 'Steuerbefehle werden übertragen.' : settings.safetyArm ? 'Erst scharfschalten, dann steuern.' : 'Schnellstart ohne Scharfschaltung erlaubt.'}</span>
                </div>
              </div>
              <button
                type="button"
                className={`btn btn-block btn-lg ${sim.armed ? 'arm-on' : 'primary'}`}
                onClick={armToggle}
                disabled={mode === 'bridge' && !bridgeConnected}
              >
                {sim.armed ? <Shield size={17} /> : <ShieldCheck size={17} />}
                {sim.armed ? 'Entschärfen' : 'Scharfschalten'}
              </button>
              {mode === 'bridge' && !bridgeConnected && (
                <>
                  {transport === 'ws' && (
                    <label className="bridge-url-field">
                      <span className="field-label">Bridge-Adresse (WebSocket)</span>
                      <input
                        className="input mono"
                        value={wsUrlInput}
                        onChange={(e) => setWsUrlInput(e.target.value)}
                        placeholder={DEFAULT_WS_URL}
                        disabled={busy || bridgeConnecting}
                        spellCheck={false}
                        inputMode="url"
                        aria-label="WLAN-Bridge-Adresse"
                      />
                      <span className="field-hint">
                        Gilt für die Verbindung und die automatische Wiederverbindung. Dauerhaft speichern unter{' '}
                        <button type="button" className="link-btn" onClick={() => onNavigate('settings')}>
                          Einstellungen → Drohne & Bridge
                        </button>
                        .
                      </span>
                    </label>
                  )}
                  {transport === 'ble' && (
                    <p className="field-hint bridge-hint">
                      Die Android-App nutzt Bluetooth LE direkt. Im Browser braucht Bluetooth Web Bluetooth. Die Bridge muss den Nordic-UART-Dienst anbieten.
                    </p>
                  )}
                  {transport === 'serial' && !serialSupported && (
                    <p className="field-hint bridge-hint">
                      USB-Seriell ist hier nicht verfügbar. Nutze die Windows-App oder Chrome/Edge am PC – auf Android Bluetooth oder WLAN.
                    </p>
                  )}
                  <button
                    type="button"
                    className="btn btn-block btn-lg"
                    onClick={() => void connectTransport()}
                    disabled={busy || bridgeConnecting || autoScanning || autoConnecting !== null || (transport === 'serial' && !serialSupported)}
                  >
                    {busy || bridgeConnecting ? <Spinner size={15} /> : transport === 'serial' ? <Usb size={15} /> : transport === 'ble' ? <Bluetooth size={15} /> : <Wifi size={15} />}
                    {TRANSPORT_LONG[transport]} verbinden
                  </button>
                  {bridgeStatus === 'error' && (
                    <p className="form-error">{transport === 'serial' ? serial.error : transport === 'ble' ? ble.error : ws.error}</p>
                  )}
                </>
              )}
              {mode === 'bridge' && bridgeConnected && (
                <div className="bridge-connected-row">
                  <span><StatusDot tone="ok" pulse /> {transportInfo}</span>
                  <button type="button" className="link-btn" onClick={() => void disconnectTransport()}>Trennen</button>
                </div>
              )}
            </div>

            <button
              type="button"
              className={`btn btn-block btn-lg takeoff-btn ${sim.flying ? 'is-landing' : ''}`}
              onClick={takeoffLand}
              disabled={!canControl || (!sim.armed && settings.safetyArm) || (battery <= 5 && !sim.flying)}
            >
              {sim.flying ? <ArrowDown size={18} /> : <ArrowUp size={18} />}
              {sim.flying ? (sim.auto === 'landing' ? 'Landung läuft…' : 'Landen') : 'Abheben'}
            </button>

            <div className="quick-actions-grid">
              <button
                type="button"
                className="quick-action"
                onClick={flip}
                disabled={controlsDisabled || !sim.flying}
                title="360°-Stunt (F)"
              >
                <RotateCw size={17} />
                <span>360°-Stunt</span>
              </button>
              <button
                type="button"
                className="quick-action"
                onClick={led}
                disabled={controlsDisabled}
                title="LED-Modus wechseln (L)"
              >
                <Sparkles size={17} style={{ color: ledColor }} />
                <span>LED-Modus</span>
              </button>
              <button
                type="button"
                className={`quick-action quick-action-disco ${sim.disco ? 'is-active' : ''}`}
                onClick={toggleDisco}
                disabled={controlsDisabled}
                aria-pressed={sim.disco}
                title={sim.disco ? 'Disco-Modus ausschalten' : 'Disco-Modus einschalten'}
              >
                <PartyPopper size={17} />
                <span>{sim.disco ? 'Disco-Modus aus' : 'Disco-Modus an'}</span>
              </button>
              <button
                type="button"
                className={`quick-action ${sim.headless ? 'is-active' : ''}`}
                onClick={headless}
                disabled={controlsDisabled}
                title="Headless-Modus umschalten (H)"
              >
                <Compass size={17} />
                <span>Headless {sim.headless ? 'an' : 'aus'}</span>
              </button>
              <button
                type="button"
                className={`quick-action ${sim.autoReturn ? 'is-active' : ''}`}
                onClick={ret}
                disabled={controlsDisabled || !sim.flying}
                title="Automatische Rückkehr zum Startpunkt (R)"
              >
                <Home size={17} />
                <span>{sim.autoReturn ? 'Rückkehr aktiv' : 'Rückkehr'}</span>
              </button>
            </div>

            <button
              type="button"
              className="btn danger-solid btn-block emergency-btn"
              onClick={emergency}
              disabled={!sim.armed && !sim.flying}
            >
              <Zap size={17} /> NOT-AUS
            </button>

          </section>

          <section className="panel flight-telemetry">
            <div className="panel-head">
              <div>
                <div className="eyebrow">Bridge-Daten</div>
                <h3>Telemetrie</h3>
              </div>
              <span className="chip chip-xs">{TRANSPORT_SHORT[transport]}</span>
            </div>
            <p className="field-hint">
              Akku, Höhe und Flugzeit sind lokale Werte, bis die Bridge Drohnentelemetrie sendet.
            </p>
            <div className="telemetry-grid">
              <div className="telemetry-tile">
                <span>Akku</span>
                <strong className={lowBattery ? 'text-danger' : ''}>{Math.round(battery)} %</strong>
                <div className="mini-bar accent-bar"><span style={{ width: `${battery}%`, background: lowBattery ? '#ff6370' : undefined }} /></div>
              </div>
              <div className="telemetry-tile">
                <span>Höhe</span>
                <strong>{sim.altitude.toFixed(1)} m</strong>
              </div>
              <div className="telemetry-tile">
                <span>Flugzeit</span>
                <strong>{formatDuration(sim.flightTime)}</strong>
              </div>
              <div className="telemetry-tile">
                <span>Signal</span>
                <strong>{signalText}</strong>
              </div>
            </div>
            <div className="telemetry-rows">
              <div><span>Tempo</span><strong>{SPEED_LABELS[sim.speed]}</strong></div>
              <div><span>LED-Modus</span><strong><i className="led-dot" style={{ background: ledColor }} /> {sim.disco ? `Disco · ${ledModeName(sim.ledMode)}` : ledModeName(sim.ledMode)}</strong></div>
              <div><span>Modus</span><strong>{sim.headless ? 'Headless' : 'Normal'}</strong></div>
              <div><span>Schutz</span><strong>{settings.safetyArm ? 'Scharfschaltung aktiv' : 'Schnellstart'}</strong></div>
            </div>
          </section>

          <section className="panel flight-recorder" aria-label="Schwarzer Kasten">
            <div className="panel-head recorder-head">
              <div>
                <div className="eyebrow">Flugschreiber</div>
                <h3>
                  <History size={16} /> Schwarzer Kasten
                </h3>
              </div>
              <span className="chip chip-xs">{recorderEntries.length} / {RECORDER_MAX_ENTRIES}</span>
            </div>
            <div className="recorder-filters" role="group" aria-label="Einträge filtern">
              {RECORDER_FILTERS.map((filter) => {
                const count = filter.id === 'all' ? recorderEntries.length : recorderCounts[filter.id];
                return (
                  <button
                    key={filter.id}
                    type="button"
                    className={`recorder-filter ${recorderFilter === filter.id ? 'is-active' : ''}`}
                    onClick={() => setRecorderFilter(filter.id)}
                    aria-pressed={recorderFilter === filter.id}
                  >
                    {filter.label} <span>{count}</span>
                  </button>
                );
              })}
            </div>
            {filteredRecorder.length === 0 ? (
              <p className="recorder-empty">
                {recorderEntries.length === 0
                  ? 'Noch keine Einträge. Befehle, Modi, Verbindungen und Fehler erscheinen hier automatisch.'
                  : 'Keine Einträge in diesem Filter.'}
              </p>
            ) : (
              <ol className="recorder-list">
                {filteredRecorder.map((entry) => (
                  <li key={entry.id} className={`recorder-entry kind-${entry.kind} level-${entry.level}`}>
                    <div className="recorder-meta">
                      <time dateTime={new Date(entry.ts).toISOString()} title={formatRecorderFullTime(entry.ts)}>
                        {formatRecorderTime(entry.ts)}
                      </time>
                      <span className={`recorder-kind kind-${entry.kind}`}>{RECORDER_KIND_LABEL[entry.kind]}</span>
                    </div>
                    <div className="recorder-text">
                      <strong>{entry.title}</strong>
                      {entry.detail && <span>{entry.detail}</span>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
            <div className="recorder-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void exportRecorder('json')}
                disabled={recorderEntries.length === 0}
                title="Als JSON exportieren (Browser/Desktop: Datei, Android: Zwischenablage)"
              >
                <Download size={14} /> JSON
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void exportRecorder('text')}
                disabled={recorderEntries.length === 0}
                title="Als Text exportieren (Browser/Desktop: Datei, Android: Zwischenablage)"
              >
                <FileText size={14} /> Text
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void copyRecorder()}
                disabled={recorderEntries.length === 0}
                title="Als Text in die Zwischenablage kopieren"
              >
                <Copy size={14} /> Kopieren
              </button>
              <button
                type="button"
                className="btn btn-sm ghost recorder-clear"
                onClick={() => setConfirmRecorderClear(true)}
                disabled={recorderEntries.length === 0}
                title="Liste leeren"
              >
                <Trash2 size={14} /> Leeren
              </button>
            </div>
            <p className="field-hint recorder-hint">
              Lokal gespeichert (max. {RECORDER_MAX_ENTRIES} Einträge, neueste zuerst). JSON/Text werden als Datei geladen; auf Android landen sie in der Zwischenablage. Enthält keine Kameradaten oder Zugangsdaten.
            </p>
          </section>

          <section className="panel flight-hardware">
            <div className="hardware-head">
              <span className="hardware-icon"><Cable size={17} /></span>
              <div>
                <strong>Echter Flug mit Bridge (USB, Bluetooth, WLAN)</strong>
                <span>{DRONE_MODEL.frequency} · {DRONE_MODEL.range} · {DRONE_MODEL.flightTime}</span>
              </div>
            </div>
            <p>
              KERN sendet JSON-Befehle per USB, Bluetooth LE oder WLAN an eine Bridge. Die Referenz-Firmware sendet ein Kandidatenformat. Funkchip, Protokoll und Verhalten der Chameleon 234407 sind nicht verifiziert. Ein Motorstopp ist nicht garantiert.
            </p>
            <button type="button" className="btn btn-sm btn-block" onClick={() => onNavigate('connections')}>
              <Cable size={14} /> Bridge, Protokoll & Diagnose
            </button>
          </section>

          {!settings.safetyArm && (
            <InlineNote tone="warn">
              Die Scharfschaltung ist in den Plugin-Einstellungen ausgeschaltet. „Abheben“ schaltet die Drohne automatisch scharf.
            </InlineNote>
          )}
        </aside>
      </div>

      <Modal
        open={autoModalOpen}
        onClose={() => {
          setAutoModalOpen(false);
          if (autoCandidates.length > 1) setAutoNote(`${autoCandidates.length} Bridges gefunden – Auswahl noch offen.`);
        }}
        title={`${autoCandidates.length} Bridges gefunden`}
        subtitle="Wähle die Bridge, mit der KERN verbinden soll. Danach wird automatisch verbunden."
        icon={<Radar size={20} />}
        size="md"
        footer={
          <button
            type="button"
            className="btn"
            onClick={() => {
              setAutoModalOpen(false);
              if (autoCandidates.length > 1) setAutoNote(`${autoCandidates.length} Bridges gefunden – Auswahl noch offen.`);
            }}
          >
            Abbrechen
          </button>
        }
      >
        <div className="auto-candidate-list">
          {autoCandidates.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              className="auto-candidate"
              onClick={() => chooseAutoCandidate(candidate)}
              disabled={autoConnecting !== null}
            >
              <span className="auto-candidate-icon">
                {candidate.transport === 'serial' ? <Usb size={18} /> : candidate.transport === 'ble' ? <Bluetooth size={18} /> : <Wifi size={18} />}
              </span>
              <span className="auto-candidate-text">
                <strong>{candidate.name}</strong>
                <span>
                  {TRANSPORT_LONG[candidate.transport]} · {candidate.detail}
                </span>
              </span>
              <span className="auto-candidate-go">Verbinden</span>
            </button>
          ))}
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmRecorderClear}
        title="Schwarzen Kasten leeren?"
        text="Alle gespeicherten Befehle, Modi, Verbindungen und Fehler werden gelöscht. Ein Export ist danach nicht mehr möglich."
        confirmLabel="Liste leeren"
        danger
        onConfirm={clearRecorder}
        onClose={() => setConfirmRecorderClear(false)}
      />

      {device.kind !== 'drone' && onAddDrone && (
        <button type="button" className="btn btn-sm" onClick={onAddDrone}>Andere Drohne hinzufügen</button>
      )}
    </div>
  );
}
