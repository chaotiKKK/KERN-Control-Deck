import { useEffect, useRef, useState } from 'react';

interface JoystickProps {
  label: string;
  hint?: string;
  disabled?: boolean;
  accent?: 'lime' | 'cyan';
  onChange: (x: number, y: number) => void;
  testId?: string;
}

interface StickState {
  x: number;
  y: number;
}

const ZERO: StickState = { x: 0, y: 0 };

export function Joystick({ label, hint, disabled = false, accent = 'lime', onChange, testId }: JoystickProps) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef(false);
  const [stick, setStick] = useState<StickState>(ZERO);
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (disabled) {
      activeRef.current = false;
      setActive(false);
      setStick(ZERO);
      onChange(0, 0);
    }
  }, [disabled, onChange]);

  const updateFromPointer = (clientX: number, clientY: number) => {
    const base = baseRef.current;
    if (!base) return;
    const rect = base.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width / 2 - 26;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const len = Math.hypot(dx, dy);
    if (len > maxR && len > 0) {
      dx = (dx / len) * maxR;
      dy = (dy / len) * maxR;
    }
    const nx = dx / maxR;
    const ny = -dy / maxR;
    setStick({ x: dx, y: dy });
    onChange(nx, ny);
  };

  const release = () => {
    if (!activeRef.current) return;
    activeRef.current = false;
    setActive(false);
    setStick(ZERO);
    onChange(0, 0);
  };

  return (
    <div className={`joystick-wrap joy-${accent} ${disabled ? 'is-disabled' : ''} ${active ? 'is-active' : ''}`}>
      <div
        ref={baseRef}
        className="joystick"
        role="application"
        aria-label={`${label} – Steuerknüppel`}
        data-testid={testId}
        onPointerDown={(e) => {
          if (disabled) return;
          e.preventDefault();
          (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
          activeRef.current = true;
          setActive(true);
          updateFromPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!activeRef.current || disabled) return;
          updateFromPointer(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          try {
            (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
          } catch {
            // ignore
          }
          release();
        }}
        onPointerCancel={release}
        onLostPointerCapture={release}
      >
        <span className="joy-ring joy-ring-outer" />
        <span className="joy-ring joy-ring-inner" />
        <span className="joy-axis joy-axis-h" />
        <span className="joy-axis joy-axis-v" />
        <span className="joy-tick joy-tick-n" />
        <span className="joy-tick joy-tick-e" />
        <span className="joy-tick joy-tick-s" />
        <span className="joy-tick joy-tick-w" />
        <span
          className="joy-knob"
          style={{ transform: `translate(calc(-50% + ${stick.x}px), calc(-50% + ${stick.y}px))` }}
        >
          <span className="joy-knob-core" />
        </span>
      </div>
      <div className="joy-caption">
        <strong>{label}</strong>
        {hint && <span>{hint}</span>}
      </div>
    </div>
  );
}
