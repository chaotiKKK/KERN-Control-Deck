import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus, Puzzle } from 'lucide-react';
import type { Device } from '../types';
import { resolvePlugins } from '../data/plugins';
import { useStore } from '../lib/store';
import { DeviceIcon, Field, InlineNote, Modal, PluginIcon } from './ui';

interface AddDeviceModalProps {
  open: boolean;
  onClose: () => void;
  preselect?: { pluginId: string; typeId: string } | null;
  onCreated?: (device: Device) => void;
}

export function AddDeviceModal({ open, onClose, preselect, onCreated }: AddDeviceModalProps) {
  const { state, addDevice, notify } = useStore();
  const plugins = useMemo(() => resolvePlugins(state).filter((p) => p.installed && p.enabled && p.templates.length > 0), [state]);
  // Keep the latest plugins in a ref so the form is not reset on every sensor or event tick.
  const pluginsRef = useRef(plugins);
  pluginsRef.current = plugins;
  const [pluginId, setPluginId] = useState('');
  const [typeId, setTypeId] = useState('');
  const [name, setName] = useState('');
  const [room, setRoom] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [error, setError] = useState('');

  const activePlugin = plugins.find((p) => p.id === pluginId);
  const activeTemplate = activePlugin?.templates.find((t) => t.typeId === typeId);

  useEffect(() => {
    if (!open) return;
    const available = pluginsRef.current;
    setError('');
    const wanted = preselect && available.find((p) => p.id === preselect.pluginId && p.templates.some((t) => t.typeId === preselect.typeId));
    const plugin = wanted ?? available[0];
    const template = wanted ? plugin?.templates.find((t) => t.typeId === preselect.typeId) : plugin?.templates[0];
    if (plugin && template) {
      setPluginId(plugin.id);
      setTypeId(template.typeId);
      setName(template.name);
      setRoom('');
      setBaseUrl(String(template.defaultConfig?.baseUrl ?? 'http://localhost:8080'));
    } else {
      setPluginId('');
      setTypeId('');
      setName('');
      setRoom('');
      setBaseUrl('');
    }
  }, [open, preselect?.pluginId, preselect?.typeId]);

  const selectTemplate = (pId: string, tId: string) => {
    const plugin = plugins.find((p) => p.id === pId);
    const template = plugin?.templates.find((t) => t.typeId === tId);
    if (!plugin || !template) return;
    setPluginId(pId);
    setTypeId(tId);
    setName(template.name);
    setBaseUrl(String(template.defaultConfig?.baseUrl ?? 'http://localhost:8080'));
    setError('');
  };

  const submit = () => {
    if (!activePlugin || !activeTemplate) {
      setError('Bitte wähle zuerst eine Vorlage.');
      return;
    }
    if (!name.trim()) {
      setError('Bitte gib einen Namen für das Gerät ein.');
      return;
    }
    if (activeTemplate.kind === 'http' && !baseUrl.trim()) {
      setError('Bitte gib eine Basis-URL ein.');
      return;
    }
    const config: Record<string, unknown> = {};
    if (activeTemplate.kind === 'http') config.baseUrl = baseUrl.trim();
    if (activeTemplate.kind === 'drone') {
      config.mode = 'bridge';
      config.transport = 'ws';
    }
    const device = addDevice({
      name: name.trim(),
      room: room.trim() || 'Allgemein',
      pluginId: activePlugin.id,
      typeId: activeTemplate.typeId,
      icon: activeTemplate.icon,
      config,
    });
    if (!device) {
      setError('Das Gerät konnte nicht angelegt werden. Ist das Plugin aktiv?');
      return;
    }
    notify(`„${device.name}“ wurde hinzugefügt.`, 'success');
    onCreated?.(device);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Gerät hinzufügen"
      subtitle="Wähle eine Plugin-Vorlage und vergib Name und Raum."
      icon={<Plus size={20} />}
      size="lg"
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn primary" onClick={submit} disabled={plugins.length === 0}>
            <Plus size={16} /> Gerät hinzufügen
          </button>
        </>
      }
    >
      {plugins.length === 0 ? (
        <InlineNote tone="warn">
          Kein aktives Plugin mit Geräte-Vorlagen gefunden. Aktiviere ein Plugin oder importiere ein eigenes Plugin.
        </InlineNote>
      ) : (
        <div className="add-device-grid">
          <div className="template-picker">
            <span className="field-label">Vorlage wählen</span>
            {plugins.map((p) => (
              <div key={p.id} className="template-group">
                <div className="template-plugin-head">
                  <span className="template-plugin-icon" style={{ color: p.color, background: `${p.color}18`, borderColor: `${p.color}33` }}>
                    <PluginIcon name={p.icon} size={15} />
                  </span>
                  <span>{p.name}</span>
                </div>
                {p.templates.map((t) => {
                  const selected = pluginId === p.id && typeId === t.typeId;
                  return (
                    <button
                      key={t.typeId}
                      type="button"
                      className={`template-option ${selected ? 'is-selected' : ''}`}
                      onClick={() => selectTemplate(p.id, t.typeId)}
                    >
                      <span className="template-option-icon"><DeviceIcon name={t.icon} size={17} /></span>
                      <span className="template-option-text">
                        <strong>{t.name}</strong>
                        <small>{t.description}</small>
                      </span>
                      {selected && <Check size={16} className="template-check" />}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="template-form">
            <span className="field-label">Details</span>
            {activeTemplate ? (
              <>
                <div className="template-preview">
                  <span className="device-icon" style={{ color: activePlugin?.color }}>
                    <DeviceIcon name={activeTemplate.icon} size={22} />
                  </span>
                  <div>
                    <strong>{activeTemplate.name}</strong>
                    <p>{activeTemplate.description}</p>
                  </div>
                </div>
                <Field label="Name">
                  <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Wohnzimmer Licht" maxLength={60} autoFocus />
                </Field>
                <Field label="Raum (optional)">
                  <input className="input" value={room} onChange={(e) => setRoom(e.target.value)} placeholder="z. B. Wohnzimmer" maxLength={40} />
                </Field>
                {activeTemplate.kind === 'http' && (
                  <Field label="Basis-URL" hint="Die Aktionen werden relativ zu dieser Adresse aufgerufen.">
                    <input className="input mono" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="http://localhost:8080" />
                  </Field>
                )}
                {activeTemplate.note && (
                  <div className="template-note">
                    <Puzzle size={14} /> {activeTemplate.note}
                  </div>
                )}
                {activePlugin?.note && <p className="field-hint">{activePlugin.note}</p>}
                {error && <p className="form-error">{error}</p>}
              </>
            ) : (
              <p className="field-hint">Wähle links eine Vorlage aus.</p>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
