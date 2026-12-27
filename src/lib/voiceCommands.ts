export type VoiceIntent =
  | { type: 'takeoff' }
  | { type: 'land' }
  | { type: 'emergency' }
  | { type: 'altitude'; delta: number }
  | { type: 'flip'; count: 1 | 2 | 3 }
  | { type: 'pirouette'; direction: 1 | -1 }
  | { type: 'speed'; speed: 1 | 2 | 3 }
  | { type: 'speedStep'; delta: 1 | -1 }
  | { type: 'led' }
  | { type: 'disco'; enabled: boolean }
  | { type: 'headless' }
  | { type: 'return' }
  | { type: 'arm' }
  | { type: 'disarm' };

export interface VoiceCommand {
  intent: VoiceIntent;
  label: string;
}

export const VOICE_EXAMPLES: { label: string; command: string }[] = [
  { label: 'Ein bisschen höher', command: 'Ein bisschen höher' },
  { label: 'Ein bisschen tiefer', command: 'Ein bisschen tiefer' },
  { label: 'Doppelsalto', command: 'Doppelsalto' },
  { label: 'Dreifacher Salto', command: 'Dreifacher Salto' },
  { label: 'Pirouette', command: 'Pirouette' },
  { label: 'Abheben', command: 'Abheben' },
  { label: 'Landen', command: 'Landen' },
  { label: 'Stopp', command: 'Stopp' },
  { label: 'LED wechseln', command: 'LED wechseln' },
  { label: 'Disco an', command: 'Disco an' },
  { label: 'Disco aus', command: 'Disco aus' },
];

/** Lowercase, strip German umlauts/diacritics and punctuation for robust matching. */
export function normalizeVoiceText(input: string): string {
  return input
    .toLowerCase()
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function matches(text: string, pattern: RegExp): boolean {
  return pattern.test(text);
}

const EMERGENCY = /\b(not aus|notaus|notstopp|stopp|stop|halt|stoppen|anhalten|motoren aus|sofort aus|emergency)\b/;
const RETURN = /\b(ruckkehr|zuruck|zuruckfliegen|zuruckkommen|komm zuruck|heim|nach hause|return)\b/;
const DISARM = /\b(entscharfen|entscharfe|entscharft|unscharf|sperren|deaktivieren|disarm)\b/;
const ARM = /\b(scharfschalten|scharfschalte|scharf machen|scharf|scharfe|entsperren|arm)\b/;
const TAKEOFF = /\b(abheben|abhebst|heb ab|starte|starten|start|losfliegen|flieg los|take off|takeoff)\b/;
const LAND = /\b(landen|lande|landest|landung|setz auf|aufsetzen|runterkommen)\b/;
const HEADLESS = /\b(headless|kopflos|kopfmodus)\b/;
const LED = /\b(led|leds|licht|lichter|farbe|farben|beleuchtung|rgb|lichtmodus)\b/;
const CRITICAL_EMERGENCY = /\b(not aus|notaus|notstopp|not stopp|motoren aus|emergency)\b/;
const DISCO = /\b(disco|disko|discomodus|diskomodus|party|partymodus)\b/;
const DISCO_OFF = /\b(aus|ausschalten|abschalten|ausmachen|abstellen|deaktivieren|stopp|stoppen|halt|anhalten|beenden|ende|off)\b/;

const FLIP_NOUN = /salto|saltos|saltoe|flip|flips|rolle|rollen|uberschlag|uberschlage|stunt|kunststuck/;
const TRIPLE_MARKER = /\b(dreifach\w*|dreimal|drei|triple|3)\b/;
const DOUBLE_MARKER = /\b(doppel\w*|zweifach\w*|zweimal|zwei|double|2)\b/;

const PIROUETTE = /\b(pirouette\w*|kreiseln|kreisel|wirbel\w*|spin|dreh dich|drehung|volle drehung|360 grad drehung|360 drehung|360 grad wende)\b/;
const HIGHER = /\b(hoher|hoeher|hoch|steigen|steige|steig|rauf|aufwarts|hinauf|nach oben|mehr gas|mehr schub|up)\b/;
const LOWER = /\b(tiefer|runter|sinken|sinke|sink|abwarts|hinunter|nach unten|niedriger|weniger gas|weniger schub|down)\b/;
const STRONG = /\b(viel|deutlich|stark|ordentlich|richtig|sehr|ein stück|ein ganzes stuck)\b/;

const SPEED_FASTER = /\b(schneller|schnell|beschleunigen|tempo hoch|speed up|mehr tempo)\b/;
const SPEED_SLOWER = /\b(langsamer|langsam|abbremsen|bremsen|tempo runter|slow down|weniger tempo)\b/;

const SPEED_NUMBER_PATTERNS: { re: RegExp; speed: 1 | 2 | 3 }[] = [
  { re: /\b(?:tempo|geschwindigkeit|speed|stufe)\s+(?:eins|1|langsam|niedrig)\b/, speed: 1 },
  { re: /\b(?:tempo|geschwindigkeit|speed|stufe)\s+(?:zwei|2|mittel|mittlere|normal)\b/, speed: 2 },
  { re: /\b(?:tempo|geschwindigkeit|speed|stufe)\s+(?:drei|3|hoch|schnell|schnelle|maximal)\b/, speed: 3 },
];

const NEGATION = /\b(nicht|kein|keine|keinen|keinem|keiner|keines|niemals|nie)\b/;

function parseSegment(text: string): VoiceCommand | null {
  if (!text) return null;
  // Verneinte Sätze wie „nicht höher“ oder „keine Pirouette“ dürfen nichts auslösen.
  if (NEGATION.test(text)) return null;

  // Harte Not-Aus-Begriffe haben immer Vorrang, auch wenn „Disco“ im Satz steht.
  if (matches(text, CRITICAL_EMERGENCY)) return { intent: { type: 'emergency' }, label: 'Not-Aus' };
  // Danach Disco vor allgemeinen Stopp-/Deaktivieren-Wörtern: „Disco stoppen“ betrifft nur die Lichter.
  if (matches(text, DISCO)) {
    // „Disco“, „Disko an“ und „Disco-Modus“ schalten ein; „Disco aus“ und „Disco beenden“ schalten aus.
    const enabled = !DISCO_OFF.test(text);
    return { intent: { type: 'disco', enabled }, label: enabled ? 'Disco an' : 'Disco aus' };
  }
  if (matches(text, EMERGENCY)) return { intent: { type: 'emergency' }, label: 'Not-Aus' };
  if (matches(text, RETURN)) return { intent: { type: 'return' }, label: 'Rückkehr' };
  if (matches(text, DISARM)) return { intent: { type: 'disarm' }, label: 'Entschärfen' };
  if (matches(text, ARM)) return { intent: { type: 'arm' }, label: 'Scharfschalten' };
  if (matches(text, TAKEOFF)) return { intent: { type: 'takeoff' }, label: 'Abheben' };
  if (matches(text, LAND)) return { intent: { type: 'land' }, label: 'Landen' };

  if (FLIP_NOUN.test(text)) {
    if (TRIPLE_MARKER.test(text)) {
      return { intent: { type: 'flip', count: 3 }, label: 'Dreifacher Salto' };
    }
    if (DOUBLE_MARKER.test(text)) {
      return { intent: { type: 'flip', count: 2 }, label: 'Doppelsalto' };
    }
    if (/\b(salto|saltos|saltoe|flip|flips|rolle|rollen|uberschlag|uberschlage|stunt|kunststuck)\b/.test(text)) {
      return { intent: { type: 'flip', count: 1 }, label: 'Salto' };
    }
  }

  if (matches(text, PIROUETTE)) {
    const direction: 1 | -1 = /\blinks\b|\blinksherum\b|\bgegen den uhrzeigersinn\b/.test(text) ? -1 : 1;
    return {
      intent: { type: 'pirouette', direction },
      label: direction === -1 ? 'Pirouette linksherum' : 'Pirouette',
    };
  }

  const higher = matches(text, HIGHER);
  const lower = matches(text, LOWER);
  if (higher !== lower) {
    const strong = matches(text, STRONG);
    const delta = strong ? 0.9 : 0.4;
    if (higher) {
      return {
        intent: { type: 'altitude', delta },
        label: strong ? 'Deutlich höher' : 'Ein bisschen höher',
      };
    }
    return {
      intent: { type: 'altitude', delta: -delta },
      label: strong ? 'Deutlich tiefer' : 'Ein bisschen tiefer',
    };
  }

  if (matches(text, SPEED_FASTER)) return { intent: { type: 'speedStep', delta: 1 }, label: 'Schneller' };
  if (matches(text, SPEED_SLOWER)) return { intent: { type: 'speedStep', delta: -1 }, label: 'Langsamer' };
  for (const entry of SPEED_NUMBER_PATTERNS) {
    if (entry.re.test(text)) {
      return {
        intent: { type: 'speed', speed: entry.speed },
        label: `Tempo ${entry.speed === 1 ? 'langsam' : entry.speed === 2 ? 'mittel' : 'schnell'}`,
      };
    }
  }

  if (matches(text, LED)) return { intent: { type: 'led' }, label: 'LED-Modus wechseln' };
  if (matches(text, HEADLESS)) return { intent: { type: 'headless' }, label: 'Headless umschalten' };

  return null;
}

/** Parses one spoken sentence. Supports simple chains such as "Doppelsalto und dann Pirouette". */
export function parseVoiceCommands(input: string): VoiceCommand[] {
  const normalized = normalizeVoiceText(input);
  if (!normalized) return [];

  const segments = normalized
    .split(/\s+(?:und dann|und danach|danach|anschliessend|dann|und)\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (segments.length <= 1) {
    const single = parseSegment(normalized);
    return single ? [single] : [];
  }

  const commands: VoiceCommand[] = [];
  for (const segment of segments) {
    const parsed = parseSegment(segment);
    if (parsed) commands.push(parsed);
  }
  if (commands.length === 0) {
    const fallback = parseSegment(normalized);
    if (fallback) commands.push(fallback);
  }
  return commands;
}
