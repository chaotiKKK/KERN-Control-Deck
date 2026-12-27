import { useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Blocks,
  CheckCircle2,
  Download,
  FileJson,
  Info,
  Plus,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import type { CustomPluginDefinition, PluginSettingDef, ResolvedPlugin } from '../types';
import {
  BUILTIN_PLUGINS,
  EXAMPLE_CUSTOM_PLUGIN,
  parseCustomPlugin,
  resolvePlugins,
} from '../data/plugins';
import { useStore } from '../lib/store';
import { downloadText, prettyJson } from '../lib/utils';
import {
  ConfirmDialog,
  DeviceIcon,
  EmptyState,
  Field,
  InlineNote,
  Modal,
  PageHeader,
  PluginIcon,
  Spinner,
  Switch,
} from '../components/ui';

interface PluginsProps {
  onAddDevice: (preselect: { pluginId: string; typeId: string }) => void;
}

export function Plugins({ onAddDevice }: PluginsProps) {
  const { state, setPluginEnabled, updatePluginSettings, importCustomPlugin, removeCustomPlugin, notify } = useStore();
  const plugins = useMemo(() => resolvePlugins(state), [state]);
  const [settingsPluginId, setSettingsPluginId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ResolvedPlugin | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const activePlugin = settingsPluginId ? plugins.find((p) => p.id === settingsPluginId) ?? null : null;

  const templateCount = plugins.reduce((n, p) => n + p.templates.length, 0);
  const activePluginCount = plugins.filter((p) => p.enabled).length;

  const togglePlugin = (p: ResolvedPlugin, next: boolean) => {
    setPluginEnabled(p.id, next);
    notify(`Plugin „${p.name}“ ${next ? 'aktiviert' : 'deaktiviert'}.`, next ? 'success' : 'info');
  };

  return (
    <div className="page plugins-page">
      <PageHeader
        eyebrow="Erweiterungen"
        title="Plugins"
        description="Jedes Gerät und jede Integration kommt aus einem Plugin. Aktiviere, konfiguriere oder importiere eigene Plugins per JSON."
        actions={
          <>
            <button
              type="button"
              className="btn"
              onClick={() => {
                downloadText('kern-plugin-beispiel.json', prettyJson(EXAMPLE_CUSTOM_PLUGIN));
                notify('Beispiel-Plugin heruntergeladen.', 'success');
              }}
            >
              <Download size={16} /> Beispiel-JSON
            </button>
            <button type="button" className="btn primary" onClick={() => setImportOpen(true)}>
              <Upload size={16} /> Plugin importieren
            </button>
          </>
        }
      />

      <section className="plugin-hero panel">
        <div className="plugin-hero-copy">
          <div className="eyebrow">Plugin-System</div>
          <h2>Ein Kern. Beliebig erweiterbar.</h2>
          <p>
            Plugins bringen Vorlagen, Einstellungen und Geräte-Logik mit. Eingebaute Plugins decken Drohne, Smart Home, HTTP und Bluetooth LE ab. Eigene Plugins verbinden per JSON-Manifest beliebige Webhook-Aktionen.
          </p>
        </div>
        <div className="plugin-hero-stats">
          <div><strong>{activePluginCount}</strong><span>aktive Plugins</span></div>
          <div><strong>{templateCount}</strong><span>Geräte-Vorlagen</span></div>
          <div><strong>{state.devices.length}</strong><span>Geräte im Einsatz</span></div>
        </div>
      </section>

      <div className="plugin-grid">
        {plugins.map((p) => {
          const deviceCount = state.devices.filter((d) => d.pluginId === p.id).length;
          const isExpanded = expanded === p.id;
          return (
            <article key={p.id} className={`plugin-card panel ${p.enabled ? '' : 'is-disabled'} ${!p.builtin ? 'is-custom' : ''}`}>
              <header className="plugin-card-head">
                <span className="plugin-icon" style={{ color: p.color, background: `${p.color}18`, borderColor: `${p.color}38` }}>
                  <PluginIcon name={p.icon} size={23} />
                </span>
                <div className="plugin-title">
                  <div className="plugin-title-row">
                    <h3>{p.name}</h3>
                    <span className="version-chip mono">v{p.version}</span>
                    {!p.builtin && <span className="chip chip-xs chip-violet">Eigenbau</span>}
                  </div>
                  <span className="plugin-tagline">{p.tagline}</span>
                </div>
                <Switch checked={p.enabled} onChange={(next) => togglePlugin(p, next)} label={`${p.name} aktivieren oder deaktivieren`} />
              </header>

              <p className="plugin-desc">{p.description}</p>

              {p.highlights && p.highlights.length > 0 && (
                <div className="plugin-highlights">
                  {p.highlights.slice(0, 5).map((h, i) => (
                    <span key={i} className="highlight-chip"><CheckCircle2 size={12} /> {h}</span>
                  ))}
                </div>
              )}

              {isExpanded && p.note && (
                <InlineNote tone="info">{p.note}</InlineNote>
              )}

              <div className="plugin-meta-row">
                <span>von {p.author}</span>
                <span>{p.category}</span>
              </div>

              <div className="plugin-templates">
                <span className="field-label">Geräte-Vorlagen</span>
                <div className="plugin-template-list">
                  {p.templates.map((t) => (
                    <div key={t.typeId} className="plugin-template-row">
                      <span className="plugin-template-icon"><DeviceIcon name={t.icon} size={16} /></span>
                      <div>
                        <strong>{t.name}</strong>
                        <span>{t.description}</span>
                      </div>
                      <span className="template-count" title="Geräte dieses Typs">{state.devices.filter((d) => d.pluginId === p.id && d.typeId === t.typeId).length}</span>
                    </div>
                  ))}
                </div>
              </div>

              <footer className="plugin-card-foot">
                <div className="plugin-foot-left">
                  <button type="button" className="btn btn-sm" onClick={() => setSettingsPluginId(p.id)}>
                    <Settings2 size={14} /> Konfigurieren
                  </button>
                  <button type="button" className="link-btn" onClick={() => setExpanded(isExpanded ? null : p.id)}>
                    {isExpanded ? 'Weniger' : 'Hinweis'}
                  </button>
                </div>
                <div className="plugin-foot-right">
                  {!p.builtin && (
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm icon-btn-danger"
                      onClick={() => {
                        if (state.settings.confirmCritical) setDeleteTarget(p);
                        else {
                          removeCustomPlugin(p.id);
                          notify(`Plugin „${p.name}“ wurde entfernt.`, 'warn');
                        }
                      }}
                      aria-label={`${p.name} entfernen`}
                      title="Plugin entfernen"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm primary"
                    disabled={!p.enabled}
                    onClick={() => onAddDevice({ pluginId: p.id, typeId: p.templates[0].typeId })}
                    title={p.enabled ? 'Gerät aus diesem Plugin hinzufügen' : 'Plugin zuerst aktivieren'}
                  >
                    <Plus size={14} /> Gerät hinzufügen
                  </button>
                </div>
              </footer>

              {!p.enabled && (
                <div className="plugin-disabled-note">
                  <Info size={14} /> Deaktiviert · {deviceCount} {deviceCount === 1 ? 'Gerät ist' : 'Geräte sind'} offline
                </div>
              )}
            </article>
          );
        })}

        <button type="button" className="plugin-import-card" onClick={() => setImportOpen(true)}>
          <span className="plugin-import-icon"><FileJson size={26} /></span>
          <strong>Eigenes Plugin bauen</strong>
          <p>Ein JSON-Manifest mit Geräten und HTTP-Aktionen genügt. Kein Build, kein Server – einfach importieren.</p>
          <span className="link-btn">Manifest importieren <ArrowUpRight size={14} /></span>
        </button>
      </div>

      {plugins.length === 0 && (
        <div className="panel">
          <EmptyState icon={<Blocks size={26} />} title="Keine Plugins" text="Importiere ein Plugin, um Geräte hinzuzufügen." />
        </div>
      )}

      <PluginSettingsModal
        plugin={activePlugin}
        open={Boolean(activePlugin)}
        onClose={() => setSettingsPluginId(null)}
        onChange={(key, value) => {
          if (activePlugin) updatePluginSettings(activePlugin.id, { [key]: value });
        }}
        onAddDevice={(typeId) => {
          if (!activePlugin) return;
          const pluginId = activePlugin.id;
          setSettingsPluginId(null);
          onAddDevice({ pluginId, typeId });
        }}
      />

      <ImportPluginModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImport={(def) => {
          importCustomPlugin(def);
          notify(`Plugin „${def.name}“ wurde installiert.`, 'success');
          setImportOpen(false);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Plugin entfernen?"
        text={
          deleteTarget
            ? `„${deleteTarget.name}“ und alle ${state.devices.filter((d) => d.pluginId === deleteTarget.id).length} zugehörigen Geräte werden entfernt. Automationen mit diesen Geräten werden bereinigt.`
            : ''
        }
        confirmLabel="Plugin entfernen"
        danger
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            removeCustomPlugin(deleteTarget.id);
            notify(`Plugin „${deleteTarget.name}“ wurde entfernt.`, 'warn');
          }
        }}
      />
    </div>
  );
}

function SettingControl({
  def,
  value,
  onChange,
}: {
  def: PluginSettingDef;
  value: unknown;
  onChange: (next: unknown) => void;
}) {
  if (def.type === 'toggle') {
    return (
      <div className="setting-row setting-toggle">
        <div>
          <strong>{def.label}</strong>
          {def.help && <span>{def.help}</span>}
        </div>
        <Switch checked={Boolean(value)} onChange={onChange} label={def.label} />
      </div>
    );
  }
  if (def.type === 'select') {
    return (
      <Field label={def.label} hint={def.help}>
        <select className="input select" value={String(value ?? '')} onChange={(e) => {
          const opt = def.options?.find((o) => String(o.value) === e.target.value);
          onChange(opt ? opt.value : e.target.value);
        }}>
          {def.options?.map((o) => (
            <option key={String(o.value)} value={String(o.value)}>{o.label}</option>
          ))}
        </select>
      </Field>
    );
  }
  if (def.type === 'slider') {
    const num = Number(value ?? def.min ?? 0);
    return (
      <div className="field">
        <span className="field-label">{def.label}</span>
        <div className="slider-row">
          <input
            type="range"
            className="range"
            min={def.min ?? 0}
            max={def.max ?? 100}
            step={def.step ?? 1}
            value={num}
            onChange={(e) => onChange(Number(e.target.value))}
          />
          <span className="slider-value mono">{num}{def.unit ? ` ${def.unit}` : ''}</span>
        </div>
        {def.help && <span className="field-hint">{def.help}</span>}
      </div>
    );
  }
  if (def.type === 'number') {
    return (
      <Field label={def.label} hint={def.help}>
        <div className="input-unit">
          <input
            className="input"
            type="number"
            min={def.min}
            max={def.max}
            step={def.step ?? 1}
            value={Number(value ?? 0)}
            onChange={(e) => onChange(Number(e.target.value))}
          />
          {def.unit && <span>{def.unit}</span>}
        </div>
      </Field>
    );
  }
  return (
    <Field label={def.label} hint={def.help}>
      <input
        className="input mono"
        value={String(value ?? '')}
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
      />
    </Field>
  );
}

function PluginSettingsModal({
  plugin,
  open,
  onClose,
  onChange,
  onAddDevice,
}: {
  plugin: ResolvedPlugin | null;
  open: boolean;
  onClose: () => void;
  onChange: (key: string, value: unknown) => void;
  onAddDevice: (typeId: string) => void;
}) {
  if (!plugin) return null;
  const customDevices = plugin.templates.filter((t) => t.actions && t.actions.length > 0);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={plugin.name}
      subtitle={`${plugin.tagline} · v${plugin.version}`}
      icon={<span style={{ color: plugin.color }}><PluginIcon name={plugin.icon} size={22} /></span>}
      size="lg"
      footer={<button type="button" className="btn primary" onClick={onClose}>Fertig</button>}
    >
      <div className="plugin-modal-grid">
        <div>
          <div className="modal-section-title">Einstellungen</div>
          {plugin.settings.length === 0 ? (
            <InlineNote tone="info">
              Dieses Plugin hat keine globalen Einstellungen. Konfiguriere Basis-URL und Header direkt am Gerät unter „Konfiguration“.
            </InlineNote>
          ) : (
            <div className="settings-stack">
              {plugin.settings.map((def) => (
                <SettingControl
                  key={def.key}
                  def={def}
                  value={plugin.values[def.key] ?? plugin.defaultSettings[def.key]}
                  onChange={(v) => onChange(def.key, v)}
                />
              ))}
            </div>
          )}
          {plugin.note && (
            <div className="plugin-modal-note">
              <InlineNote tone="warn">{plugin.note}</InlineNote>
            </div>
          )}
          {!plugin.enabled && (
            <InlineNote tone="warn">Das Plugin ist deaktiviert. Einstellungen bleiben gespeichert, Geräte sind offline.</InlineNote>
          )}
        </div>

        <div>
          <div className="modal-section-title">Geräte-Vorlagen</div>
          <div className="modal-template-list">
            {plugin.templates.map((t) => (
              <div key={t.typeId} className="modal-template-card">
                <div className="modal-template-head">
                  <span className="device-icon"><DeviceIcon name={t.icon} size={18} /></span>
                  <div>
                    <strong>{t.name}</strong>
                    <span>{t.description}</span>
                  </div>
                </div>
                {t.note && <span className="template-note-pill">{t.note}</span>}
                {t.actions && t.actions.length > 0 && (
                  <div className="template-actions-list">
                    {t.actions.map((a) => (
                      <span key={a.id} className="mono action-chip"><b>{a.method}</b> {a.path}</span>
                    ))}
                  </div>
                )}
                <button type="button" className="btn btn-sm btn-block" disabled={!plugin.enabled} onClick={() => onAddDevice(t.typeId)}>
                  <Plus size={14} /> Gerät aus Vorlage hinzufügen
                </button>
              </div>
            ))}
          </div>
          {customDevices.length > 0 && (
            <p className="field-hint">Eigene Vorlagen senden HTTP-Anfragen an die Basis-URL des jeweiligen Geräts.</p>
          )}
        </div>
      </div>
    </Modal>
  );
}

function ImportPluginModal({
  open,
  onClose,
  onImport,
}: {
  open: boolean;
  onClose: () => void;
  onImport: (def: CustomPluginDefinition) => void;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const install = () => {
    setError('');
    if (!text.trim()) {
      setError('Bitte füge ein JSON-Manifest ein oder wähle eine Datei.');
      return;
    }
    setBusy(true);
    try {
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch (e) {
        throw new Error(`JSON-Syntaxfehler: ${(e as Error).message}`);
      }
      const def = parseCustomPlugin(raw);
      onImport(def);
      setText('');
    } catch (e) {
      setError((e as Error).message || 'Das Manifest konnte nicht gelesen werden.');
    } finally {
      setBusy(false);
    }
  };

  const onFile = (file: File | undefined) => {
    if (!file) return;
    setError('');
    const reader = new FileReader();
    reader.onload = () => setText(String(reader.result ?? ''));
    reader.onerror = () => setError('Die Datei konnte nicht gelesen werden.');
    reader.readAsText(file);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Plugin importieren"
      subtitle="JSON-Manifest einfügen oder Datei wählen. Das Plugin wird sofort lokal installiert."
      icon={<Upload size={20} />}
      size="lg"
      footer={
        <>
          <button type="button" className="btn ghost" onClick={() => setText(prettyJson(EXAMPLE_CUSTOM_PLUGIN))}>
            Beispiel laden
          </button>
          <button type="button" className="btn ghost" onClick={() => fileRef.current?.click()}>
            Datei wählen…
          </button>
          <button type="button" className="btn primary" onClick={install} disabled={busy}>
            {busy ? <Spinner size={15} /> : <Upload size={15} />} Installieren
          </button>
        </>
      }
    >
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        className="visually-hidden"
        onChange={(e) => {
          onFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <div className="import-grid">
        <div>
          <span className="field-label">Manifest (JSON)</span>
          <textarea
            className="input mono textarea import-textarea"
            rows={14}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder='{ "id": "mein-plugin", "name": "Mein Plugin", "devices": [ … ] }'
            spellCheck={false}
            aria-label="Plugin-Manifest"
          />
          {error && <p className="form-error">{error}</p>}
        </div>
        <aside className="import-help">
          <div className="modal-section-title">So funktioniert ein Manifest</div>
          <ul>
            <li><code>id</code> – eindeutig, Kleinbuchstaben, Ziffern, Bindestriche</li>
            <li><code>name</code>, <code>version</code>, <code>author</code>, <code>description</code></li>
            <li><code>devices</code> – Liste mit <code>typeId</code>, <code>name</code>, <code>icon</code> und <code>actions</code></li>
            <li>Jede Aktion hat <code>id</code>, <code>label</code>, <code>method</code>, <code>path</code> und optional <code>body</code></li>
          </ul>
          <p>
            Nach der Installation erscheint das Plugin im Raster. Lege ein Gerät an und trage dort die Basis-URL ein – zum Beispiel <code>http://localhost:8080</code>.
          </p>
          <div className="import-note">
            <FileJson size={15} />
            <span>Eigene Plugins führen ausschließlich HTTP-Anfragen aus. Es wird kein fremder Code im Browser ausgeführt.</span>
          </div>
        </aside>
      </div>
    </Modal>
  );
}
