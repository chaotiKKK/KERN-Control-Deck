import { hexToRgba } from '../lib/utils';

interface DroneVisualProps {
  size?: number | string;
  spinning?: boolean;
  idle?: boolean;
  ledColor?: string;
  className?: string;
  showGlow?: boolean;
  disco?: boolean;
}

const ROTORS = [
  { x: 70, y: 70, dir: 1, dur: 0.19 },
  { x: 190, y: 70, dir: -1, dur: 0.22 },
  { x: 70, y: 190, dir: -1, dur: 0.21 },
  { x: 190, y: 190, dir: 1, dur: 0.18 },
];

export function DroneVisual({
  size = 320,
  spinning = false,
  idle = false,
  ledColor = '#c9f43d',
  className = '',
  showGlow = true,
  disco = false,
}: DroneVisualProps) {
  const glowId = `drone-glow-${ledColor.replace('#', '')}`;
  return (
    <svg
      viewBox="0 0 260 260"
      width={size}
      height={size}
      className={`drone-art ${spinning ? 'is-spinning' : ''} ${idle ? 'is-idle' : ''} ${disco ? 'is-disco' : ''} ${className}`}
      aria-hidden="true"
      role="presentation"
    >
      <defs>
        <linearGradient id="kern-body-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="48%" stopColor="#e7ecdf" />
          <stop offset="100%" stopColor="#aeb8aa" />
        </linearGradient>
        <linearGradient id="kern-guard-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f7f9f2" />
          <stop offset="100%" stopColor="#9eaa9d" />
        </linearGradient>
        <linearGradient id="kern-arm-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#e8ede1" />
          <stop offset="100%" stopColor="#97a296" />
        </linearGradient>
        <radialGradient id="kern-blade-grad" cx="30%" cy="30%" r="80%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.98" />
          <stop offset="100%" stopColor="#c6cec2" stopOpacity="0.88" />
        </radialGradient>
        <filter id={glowId} x="-120%" y="-120%" width="340%" height="340%">
          <feGaussianBlur stdDeviation="4.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter id="kern-soft-shadow" x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="0" dy="6" stdDeviation="5" floodColor="#000000" floodOpacity="0.45" />
        </filter>
      </defs>

      {showGlow && (
        <circle cx="130" cy="130" r="104" fill={hexToRgba(ledColor, 0.1)} filter={`url(#${glowId})`} className="drone-aura" />
      )}

      {/* Arms */}
      <g strokeLinecap="round" filter="url(#kern-soft-shadow)">
        <path d="M130 130 L70 70" stroke="#3a423f" strokeWidth="24" opacity="0.55" />
        <path d="M130 130 L190 70" stroke="#3a423f" strokeWidth="24" opacity="0.55" />
        <path d="M130 130 L70 190" stroke="#3a423f" strokeWidth="24" opacity="0.55" />
        <path d="M130 130 L190 190" stroke="#3a423f" strokeWidth="24" opacity="0.55" />
        <path d="M130 130 L70 70" stroke="url(#kern-arm-grad)" strokeWidth="17" />
        <path d="M130 130 L190 70" stroke="url(#kern-arm-grad)" strokeWidth="17" />
        <path d="M130 130 L70 190" stroke="url(#kern-arm-grad)" strokeWidth="17" />
        <path d="M130 130 L190 190" stroke="url(#kern-arm-grad)" strokeWidth="17" />
      </g>

      {/* Propeller guards */}
      {ROTORS.map((r, i) => (
        <g key={`guard-${i}`}>
          <circle cx={r.x} cy={r.y} r="58" fill="none" stroke="#070a0c" strokeWidth="12" opacity="0.5" />
          <circle cx={r.x} cy={r.y} r="58" fill="none" stroke="url(#kern-guard-grad)" strokeWidth="6.5" />
          <circle cx={r.x} cy={r.y} r="50" fill="none" stroke="#ffffff" strokeOpacity="0.16" strokeWidth="1.2" strokeDasharray="5 7" />
        </g>
      ))}

      {/* Rotors */}
      {ROTORS.map((r, i) => (
        <g key={`rotor-${i}`} transform={`translate(${r.x} ${r.y})`}>
          <circle cx="0" cy="0" r="47" fill="#0a0e11" opacity="0.3" />
          <g className={`rotor ${r.dir < 0 ? 'rotor-rev' : ''}`} style={{ animationDuration: `${r.dur * (idle ? 7 : 1)}s` }}>
            <path
              d="M0 0 C 9 -12, 33 -13, 46 -3 C 40 9, 16 11, 0 0 Z"
              fill="url(#kern-blade-grad)"
              stroke="#ffffff"
              strokeOpacity="0.35"
              strokeWidth="0.8"
            />
            <path
              d="M0 0 C -9 12, -33 13, -46 3 C -40 -9, -16 -11, 0 0 Z"
              fill="url(#kern-blade-grad)"
              stroke="#ffffff"
              strokeOpacity="0.35"
              strokeWidth="0.8"
            />
            <circle cx="0" cy="0" r="3.2" fill="#20262b" opacity="0.5" />
          </g>
          <circle cx="0" cy="0" r="6.4" fill="#1a2025" stroke="#f0f4ea" strokeWidth="2" />
          <circle cx="0" cy="0" r="2.4" fill={ledColor} filter={`url(#${glowId})`} />
        </g>
      ))}

      {/* Vibration isolators */}
      <g fill="#222a2e">
        <circle cx="130" cy="99" r="5.5" />
        <circle cx="161" cy="130" r="5.5" />
        <circle cx="130" cy="161" r="5.5" />
        <circle cx="99" cy="130" r="5.5" />
      </g>

      {/* Central body (chamfered diamond) */}
      <g transform="translate(130 130)">
        <rect x="-39" y="-39" width="78" height="78" rx="19" transform="rotate(45)" fill="#070a0c" opacity="0.45" />
        <rect x="-45" y="-45" width="90" height="90" rx="20" transform="rotate(45)" fill="url(#kern-body-grad)" />
        <rect x="-45" y="-45" width="90" height="90" rx="20" transform="rotate(45)" fill="none" stroke="#ffffff" strokeOpacity="0.65" strokeWidth="1.4" />
        <rect x="-30" y="-30" width="60" height="60" rx="13" transform="rotate(45)" fill="none" stroke="#7d897e" strokeOpacity="0.4" strokeWidth="1.2" />
        {/* top shell */}
        <rect x="-17" y="-25" width="34" height="50" rx="12" fill="#f7faf2" stroke="#b3bdb0" strokeWidth="1.2" />
        <rect x="-10" y="-17" width="20" height="15" rx="5.5" fill="#161c21" />
        <circle cx="-3.5" cy="-9.5" r="2.2" fill={ledColor} filter={`url(#${glowId})`} />
        <circle cx="3.5" cy="-9.5" r="2.2" fill={ledColor} opacity="0.8" />
        <rect x="-11" y="5" width="22" height="3.4" rx="1.7" fill="#98a397" />
        <rect x="-7" y="12" width="14" height="3.4" rx="1.7" fill="#bcc5b9" />
        {/* LED strip */}
        <rect x="-23" y="21" width="46" height="4.2" rx="2.1" fill={ledColor} filter={`url(#${glowId})`} />
      </g>

      {/* Navigation LEDs on arms */}
      {ROTORS.map((r, i) => (
        <circle
          key={`led-${i}`}
          cx={(130 + r.x) / 2 + (r.x < 130 ? -5 : 5)}
          cy={(130 + r.y) / 2 + (r.y < 130 ? -5 : 5)}
          r="3"
          fill={ledColor}
          filter={`url(#${glowId})`}
          className={spinning || idle || disco ? 'led-blink' : ''}
          style={{ animationDelay: `${i * 0.22}s` }}
        />
      ))}
    </svg>
  );
}
