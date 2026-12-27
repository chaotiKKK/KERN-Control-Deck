import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Bluetooth,
  CheckCircle2,
  CircleHelp,
  Cpu,
  Gauge,
  Info,
  Lightbulb,
  Plug,
  Power,
  Radio,
  Sparkles,
  Thermometer,
  Webhook,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { useStore } from '../lib/store';

export function DroneMark({ size = 28, className = '' }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} className={className} aria-hidden="true" fill="none">
      <circle cx="7.5" cy="7.5" r="4.6" stroke="currentColor" strokeWidth="2" />
      <circle cx="24.5" cy="7.5" r="4.6" stroke="currentColor" strokeWidth="2" />
      <circle cx="7.5" cy="24.5" r="4.6" stroke="currentColor" strokeWidth="2" />
      <circle cx="24.5" cy="24.5" r="4.6" stroke="currentColor" strokeWidth="2" />
      <path d="M10.8 10.8 16 16m5.2-5.2L16 16m-5.2 5.2L16 16m5.2 5.2L16 16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <rect x="13.2" y="13.2" width="5.6" height="5.6" rx="1.6" transform="rotate(45 16 16)" fill="currentColor" />
    </svg>
  );
}

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand ${compact ? 'is-compact' : ''}`}>
      <span className="brand-mark">
        <DroneMark size={24} />
      </span>
      {!compact && (
        <span className="brand-text">
          <strong>KERN</strong>
          <small>Control Deck</small>
        </span>
      )}
    </div>
  );
}

const ICON_MAP: Record<string, typeof Zap> = {
  drone: Cpu,
  lightbulb: Lightbulb,
  plug: Plug,
  thermometer: Thermometer,
  webhook: Webhook,
  bluetooth: Bluetooth,
  zap: Zap,
  radio: Radio,
  sparkles: Sparkles,
  gauge: Gauge,
  power: Power,
};

export function DeviceIcon({ name, size = 20 }: { name?: string; size?: number }) {
  if (name === 'drone') {
    return <DroneMark size={size + 2} />;
  }
  const Icon = ICON_MAP[name ?? 'zap'] ?? Zap;
  return <Icon size={size} strokeWidth={1.9} />;
}

export function PluginIcon({ name, size = 22 }: { name?: string; size?: number }) {
  return <DeviceIcon name={name?.toLowerCase()} size={size} />;
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        {description && <p className="page-desc">{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Switch({
  checked,
  onChange,
  disabled = false,
  label,
  size = 'md',
  tone = 'accent',
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
  size?: 'sm' | 'md';
  tone?: 'accent' | 'cyan' | 'warm';
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className={`switch switch-${size} switch-${tone} ${checked ? 'is-on' : ''}`}
    >
      <span className="switch-knob" />
    </button>
  );
}

export function StatusDot({ tone = 'idle', pulse = false }: { tone?: 'ok' | 'warn' | 'err' | 'idle' | 'sim'; pulse?: boolean }) {
  return <span className={`status-dot dot-${tone} ${pulse ? 'is-pulsing' : ''}`} aria-hidden="true" />;
}

export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <span
      className="spinner"
      style={{ width: size, height: size } as CSSProperties}
      role="status"
      aria-label="Lädt"
    />
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  icon,
  children,
  footer,
  size = 'md',
  className = '',
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;
  // Portals keep fixed-position dialogs anchored to the viewport even when a
  // page uses transform animations (which would otherwise become the
  // containing block and push the dialog to the bottom of a long page).
  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className={`modal modal-${size} ${className}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Dialog'}>
        {(title || subtitle) && (
          <header className="modal-head">
            <div className="modal-head-main">
              {icon && <span className="modal-icon">{icon}</span>}
              <div>
                {title && <h2>{title}</h2>}
                {subtitle && <p>{subtitle}</p>}
              </div>
            </div>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Schließen">
              <X size={18} />
            </button>
          </header>
        )}
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </section>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  title,
  text,
  confirmLabel = 'Bestätigen',
  cancelLabel = 'Abbrechen',
  danger = false,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  text: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      icon={<AlertTriangle size={20} />}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${danger ? 'danger-solid' : 'primary'}`}
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="confirm-text">{text}</p>
    </Modal>
  );
}

export function Field({
  label,
  hint,
  children,
  className = '',
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`field ${className}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">{icon}</span>
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}

export function ToastStack() {
  const { toasts, dismissToast } = useStore();
  const icons = {
    success: <CheckCircle2 size={18} />,
    info: <Info size={18} />,
    warn: <AlertTriangle size={18} />,
    error: <XCircle size={18} />,
  };
  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`} role="status">
          <span className="toast-icon">{icons[t.kind]}</span>
          <span className="toast-msg">{t.message}</span>
          <button type="button" className="toast-close" onClick={() => dismissToast(t.id)} aria-label="Hinweis schließen">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function InlineNote({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'warn' | 'ok';
  children: ReactNode;
}) {
  return (
    <div className={`inline-note note-${tone}`}>
      <span className="note-icon">{tone === 'warn' ? <AlertTriangle size={16} /> : tone === 'ok' ? <CheckCircle2 size={16} /> : <CircleHelp size={16} />}</span>
      <div>{children}</div>
    </div>
  );
}
