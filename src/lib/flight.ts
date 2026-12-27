export interface LedMode {
  name: string;
  color: string;
  hint: string;
}

export const LED_MODES: LedMode[] = [
  { name: 'Regenbogen', color: '#c9f43d', hint: 'Wechselnde RGB-Farben' },
  { name: 'Glut', color: '#ffb454', hint: 'Warmes Orange' },
  { name: 'Ozean', color: '#5ad8ff', hint: 'Kühles Cyan' },
  { name: 'Neon', color: '#ff6bd6', hint: 'Magenta-Pink' },
  { name: 'Aus', color: '#7c8794', hint: 'LEDs ausgeschaltet' },
];

export function ledModeColor(mode: number): string {
  const idx = ((Math.round(mode) % LED_MODES.length) + LED_MODES.length) % LED_MODES.length;
  return LED_MODES[idx].color;
}

export function ledModeName(mode: number): string {
  const idx = ((Math.round(mode) % LED_MODES.length) + LED_MODES.length) % LED_MODES.length;
  return LED_MODES[idx].name;
}

// Disco-Modus: wechselt die farbigen LED-Modi (ohne „Aus“) automatisch.
export const DISCO_INTERVAL_MS = 180;
export const DISCO_LED_MODES = LED_MODES.map((mode, index) => ({ mode, index }))
  .filter(({ mode }) => mode.name !== 'Aus')
  .map(({ index }) => index);

export function nextDiscoLedMode(current: number): number {
  const normalized = ((Math.round(current) % LED_MODES.length) + LED_MODES.length) % LED_MODES.length;
  const pos = DISCO_LED_MODES.indexOf(normalized);
  if (pos === -1) return DISCO_LED_MODES[0];
  return DISCO_LED_MODES[(pos + 1) % DISCO_LED_MODES.length];
}

export interface DiscoState {
  ledMode: number;
  disco: boolean;
  discoPrevLed: number | null;
  discoStepAt: number;
}

/** Schaltet Disco ein, merkt sich den bisherigen LED-Modus und startet mit der nächsten Farbe. */
export function startDisco(sim: DiscoState, nowMs: number): boolean {
  if (sim.disco) return false;
  sim.discoPrevLed = sim.ledMode;
  sim.disco = true;
  sim.ledMode = nextDiscoLedMode(sim.ledMode);
  sim.discoStepAt = nowMs + DISCO_INTERVAL_MS;
  return true;
}

/** Beendet Disco. Mit restore=true kehrt der vorherige LED-Modus zurück. */
export function stopDisco(sim: DiscoState, restore = true): boolean {
  if (!sim.disco) return false;
  sim.disco = false;
  if (restore && sim.discoPrevLed !== null) sim.ledMode = sim.discoPrevLed;
  sim.discoPrevLed = null;
  sim.discoStepAt = 0;
  return true;
}

/** Wechselt den LED-Modus, wenn das Intervall erreicht ist. */
export function advanceDisco(sim: DiscoState, nowMs: number): boolean {
  if (!sim.disco || nowMs < sim.discoStepAt) return false;
  sim.ledMode = nextDiscoLedMode(sim.ledMode);
  sim.discoStepAt = nowMs + DISCO_INTERVAL_MS;
  return true;
}

export const DRONE_COMMAND_LABELS: Record<string, string> = {
  takeoff: 'Abheben',
  land: 'Landen',
  led: 'LED-Modus wechseln',
  headless: 'Headless umschalten',
  flip: '360°-Stunt',
  return: 'Rückkehr',
  emergency: 'Not-Aus',
};

export const SPEED_LABELS: Record<number, string> = {
  1: 'Langsam',
  2: 'Mittel',
  3: 'Schnell',
};
