import { useState } from 'react';
import { Mic, MicOff, Send } from 'lucide-react';
import { VOICE_EXAMPLES } from '../lib/voiceCommands';
import { voiceEngineHint, voiceEngineLabel, type VoiceEngine } from '../lib/voiceRecognition';

interface VoiceControlPanelProps {
  active: boolean;
  onToggle: () => void;
  engine: VoiceEngine;
  listening: boolean;
  interim: string;
  error: string | null;
  transcript: string;
  result: string | null;
  tone: 'ok' | 'warn' | 'error';
  onTextCommand: (text: string) => void;
}

export function VoiceControlPanel({
  active,
  onToggle,
  engine,
  listening,
  interim,
  error,
  transcript,
  result,
  tone,
  onTextCommand,
}: VoiceControlPanelProps) {
  const [text, setText] = useState('');

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = text.trim();
    if (!value) return;
    onTextCommand(value);
    setText('');
  };

  const statusLabel = error
    ? 'Hinweis'
    : listening
      ? 'Ich höre zu …'
      : active
        ? engine === 'none'
          ? 'Keine Spracherkennung'
          : 'Bereit'
        : 'Sprachmodus aus';

  return (
    <section className={`panel voice-panel ${active ? 'is-on' : ''}`} aria-label="Sprachsteuerung">
      <div className="voice-head">
        <span className="voice-icon">
          <Mic size={19} />
        </span>
        <div className="voice-title">
          <div className="eyebrow">Freihändig fliegen</div>
          <h3>Sprachsteuerung</h3>
          <p>
            Einfach sprechen: „ein bisschen höher“, „Doppelsalto“, „Pirouette“, „Disco an“ oder „Disco aus“.
          </p>
        </div>
        <button
          type="button"
          className={`btn voice-toggle ${active ? 'is-on' : 'primary'}`}
          onClick={onToggle}
          aria-pressed={active}
        >
          {active ? <MicOff size={16} /> : <Mic size={16} />}
          {active ? 'Sprachmodus aus' : 'Sprachmodus an'}
        </button>
      </div>

      {active && (
        <div className="voice-live">
          <span className={`voice-orb ${listening && !error ? 'is-listening' : ''}`} aria-hidden="true">
            <span className="voice-bars">
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
          </span>
          <div className="voice-live-text" aria-live="polite">
            <span className="voice-status">{statusLabel}</span>
            <strong>{interim ? `„${interim}“` : transcript ? `„${transcript}“` : 'Sag einen Befehl.'}</strong>
            {result && !error && <span className={`voice-result tone-${tone}`}>{result}</span>}
            {error && <span className="voice-error">{error}</span>}
          </div>
        </div>
      )}

      {!active && (transcript || result || error) && (
        <div className="voice-feedback" aria-live="polite">
          {transcript && <span className="voice-heard">„{transcript}“</span>}
          {result && <span className={`voice-result tone-${tone}`}>{result}</span>}
          {error && <span className="voice-error">{error}</span>}
        </div>
      )}

      <div className="voice-quick" role="group" aria-label="Schnellbefehle für die Drohne">
        {VOICE_EXAMPLES.map((example) => (
          <button
            key={example.command}
            type="button"
            className="voice-chip"
            onClick={() => onTextCommand(example.command)}
            title={`Befehl „${example.command}“ ausführen`}
          >
            {example.label}
          </button>
        ))}
      </div>

      <form className="voice-text-form" onSubmit={submit}>
        <input
          className="input"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Befehl tippen, z. B. „Doppelsalto“"
          aria-label="Sprachbefehl als Text eingeben"
          maxLength={160}
          autoComplete="off"
        />
        <button type="submit" className="btn" disabled={!text.trim()}>
          <Send size={15} /> Ausführen
        </button>
      </form>

      <div className="voice-foot">
        <span className={`chip chip-xs ${engine === 'none' ? '' : 'chip-ok'}`}>{voiceEngineLabel(engine)}</span>
        <p className="field-hint">{voiceEngineHint(engine)}</p>
      </div>
    </section>
  );
}
