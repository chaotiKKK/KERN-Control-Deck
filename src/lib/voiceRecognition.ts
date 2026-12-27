import { useEffect, useRef, useState } from 'react';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { isNativeAndroid } from './platform';

export type VoiceEngine = 'web' | 'native' | 'none';

interface WebSpeechAlternative {
  transcript: string;
  confidence: number;
}

interface WebSpeechResult {
  isFinal: boolean;
  length: number;
  [index: number]: WebSpeechAlternative;
}

interface WebSpeechResultList {
  length: number;
  [index: number]: WebSpeechResult;
}

interface WebSpeechEvent {
  resultIndex: number;
  results: WebSpeechResultList;
}

interface WebSpeechErrorEvent {
  error?: string;
}

interface WebSpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: WebSpeechEvent) => void) | null;
  onerror: ((event: WebSpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort?: () => void;
}

type WebSpeechCtor = new () => WebSpeechRecognitionLike;

function getWebSpeechCtor(): WebSpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    SpeechRecognition?: WebSpeechCtor;
    webkitSpeechRecognition?: WebSpeechCtor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export function detectVoiceEngine(): VoiceEngine {
  if (isNativeAndroid()) return 'native';
  if (getWebSpeechCtor()) return 'web';
  return 'none';
}

export function voiceEngineLabel(engine: VoiceEngine): string {
  if (engine === 'native') return 'Android-Spracherkennung';
  if (engine === 'web') return 'Browser-Spracherkennung';
  return 'Textbefehl';
}

export function voiceEngineHint(engine: VoiceEngine): string {
  if (engine === 'native') {
    return 'Die Android-App nutzt die Spracherkennung des Geräts (Mikrofon-Berechtigung nötig). Mikrofon nur bei aktivem Sprachmodus.';
  }
  if (engine === 'web') {
    return 'Die Spracherkennung nutzt das Mikrofon über Chrome oder Edge. In anderen Browsern funktioniert der Textbefehl. Es werden keine Aufnahmen gespeichert.';
  }
  return 'Spracherkennung ist in dieser Umgebung nicht verfügbar (z. B. Windows-App oder Firefox). Befehle kannst du unten tippen oder die Schnellbefehle nutzen.';
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function describeNativeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : JSON.stringify(error ?? '');
  const text = raw.toLowerCase();
  if (/permission|denied|missing|berechtigung/.test(text)) {
    return 'Mikrofon-Zugriff wurde verweigert. Erlaube ihn in den Android-Einstellungen für KERN.';
  }
  if (/not available|unavailable|nicht verfugbar|nicht verfuegbar/.test(text)) {
    return 'Spracherkennung ist auf diesem Gerät nicht verfügbar. Nutze den Textbefehl.';
  }
  if (/network|no match|timeout|speech|busy|server/.test(text) || text === '') {
    return 'Spracherkennung hat gerade nichts verstanden. Ich höre weiter zu.';
  }
  return `Spracherkennung nicht möglich (${raw || 'unbekannter Fehler'}). Nutze den Textbefehl.`;
}

function isFatalNativeError(error: unknown): boolean {
  const raw = (error instanceof Error ? error.message : typeof error === 'string' ? error : JSON.stringify(error ?? '')).toLowerCase();
  return /permission|denied|missing|not available|unavailable/.test(raw);
}

export interface UseSpeechInputOptions {
  active: boolean;
  onResult: (text: string) => void;
}

export interface SpeechInputState {
  engine: VoiceEngine;
  listening: boolean;
  interim: string;
  error: string | null;
}

/**
 * Continuous speech input. Uses the native Android SpeechRecognizer in the app
 * and the Web Speech API in Chromium browsers. Unsupported environments simply
 * report an error; typed commands remain available there.
 */
export function useSpeechInput({ active, onResult }: UseSpeechInputOptions): SpeechInputState {
  const [engine] = useState<VoiceEngine>(() => detectVoiceEngine());
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const onResultRef = useRef(onResult);
  const generationRef = useRef(0);
  onResultRef.current = onResult;

  useEffect(() => {
    if (!active) {
      setListening(false);
      setInterim('');
      setError(null);
      return;
    }

    const generation = ++generationRef.current;
    let disposed = false;
    let retryTimer: number | null = null;
    let recognition: WebSpeechRecognitionLike | null = null;

    setError(null);
    setInterim('');

    const isCurrent = () => !disposed && generationRef.current === generation;
    const fail = (message: string) => {
      if (!isCurrent()) return;
      setListening(false);
      setInterim('');
      setError(message);
    };

    if (engine === 'none') {
      fail('Spracherkennung ist in dieser Umgebung nicht verfügbar. Nutze die Schnellbefehle oder das Textfeld unten.');
      return () => {
        disposed = true;
      };
    }

    if (engine === 'native') {
      const runNative = async () => {
        try {
          const available = await SpeechRecognition.available();
          if (!isCurrent()) return;
          if (!available.available) {
            fail('Spracherkennung ist auf diesem Gerät nicht verfügbar. Nutze den Textbefehl.');
            return;
          }
          let permission = await SpeechRecognition.checkPermissions();
          if (permission.speechRecognition !== 'granted') {
            permission = await SpeechRecognition.requestPermissions();
          }
          if (!isCurrent()) return;
          if (permission.speechRecognition !== 'granted') {
            fail('Mikrofon-Zugriff wurde verweigert. Erlaube ihn in den Android-Einstellungen für KERN.');
            return;
          }
        } catch (err) {
          if (!isCurrent()) return;
          fail(describeNativeError(err));
          return;
        }

        let errorStreak = 0;
        while (isCurrent()) {
          setListening(true);
          try {
            const result = await SpeechRecognition.start({
              language: 'de-DE',
              maxResults: 3,
              prompt: '',
              partialResults: false,
              popup: false,
            });
            if (!isCurrent()) break;
            const text = result.matches?.find((m) => m && m.trim().length > 0)?.trim();
            if (text) {
              errorStreak = 0;
              setError(null);
              setInterim('');
              onResultRef.current(text);
            }
          } catch (err) {
            if (!isCurrent()) break;
            if (isFatalNativeError(err)) {
              fail(describeNativeError(err));
              return;
            }
            errorStreak += 1;
            if (errorStreak >= 4) {
              fail('Spracherkennung antwortet nicht. Prüfe das Mikrofon oder nutze den Textbefehl.');
              return;
            }
          }
          if (!isCurrent()) break;
          setListening(false);
          await delay(300);
        }
      };
      void runNative();
      return () => {
        disposed = true;
        setListening(false);
        void SpeechRecognition.stop().catch(() => undefined);
      };
    }

    // Web Speech API (Chrome / Edge). Chromium-based shells without a speech
    // service fail with "network"; the panel then falls back to typed commands.
    const Ctor = getWebSpeechCtor();
    if (!Ctor) {
      fail('Spracherkennung ist in diesem Browser nicht verfügbar. Nutze den Textbefehl.');
      return () => {
        disposed = true;
      };
    }

    let fatal = false;

    const startWeb = () => {
      if (!isCurrent() || fatal) return;
      try {
        recognition = new Ctor();
        recognition.lang = 'de-DE';
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        recognition.onstart = () => {
          if (isCurrent()) setListening(true);
        };

        recognition.onresult = (event) => {
          if (!isCurrent()) return;
          let finalText = '';
          let interimText = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const result = event.results[i];
            const alt = result[0];
            if (!alt) continue;
            if (result.isFinal) finalText += alt.transcript;
            else interimText += alt.transcript;
          }
          setInterim(interimText.trim());
          if (interimText.trim()) setError(null);
          const cleaned = finalText.replace(/\s+/g, ' ').trim();
          if (cleaned) {
            setInterim('');
            onResultRef.current(cleaned);
          }
        };

        recognition.onerror = (event) => {
          if (!isCurrent()) return;
          const code = event.error ?? 'unknown';
          if (code === 'no-speech' || code === 'aborted') return;
          if (code === 'not-allowed' || code === 'service-not-allowed') {
            fatal = true;
            fail('Mikrofon-Zugriff wurde verweigert. Erlaube das Mikrofon im Browser oder nutze den Textbefehl.');
          } else if (code === 'audio-capture') {
            fatal = true;
            fail('Kein Mikrofon gefunden. Nutze den Textbefehl.');
          } else if (code === 'network') {
            fatal = true;
            fail('Die Browser-Spracherkennung braucht Internet (Chrome/Edge). Nutze den Textbefehl oder die Android-App.');
          } else if (code === 'language-not-supported') {
            fatal = true;
            fail('Deutsch wird von dieser Spracherkennung nicht unterstützt. Nutze den Textbefehl.');
          } else {
            setError('Spracherkennung meldet einen Fehler. Ich versuche es weiter …');
          }
        };

        recognition.onend = () => {
          if (!isCurrent()) return;
          setListening(false);
          if (fatal) return;
          retryTimer = window.setTimeout(startWeb, 350);
        };

        recognition.start();
      } catch {
        fatal = true;
        fail('Sprachsteuerung konnte nicht gestartet werden. Nutze den Textbefehl.');
      }
    };

    startWeb();

    return () => {
      disposed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      try {
        recognition?.abort?.();
        recognition?.stop();
      } catch {
        // ignore cleanup errors
      }
      setListening(false);
    };
  }, [active, engine]);

  return { engine, listening, interim, error };
}

