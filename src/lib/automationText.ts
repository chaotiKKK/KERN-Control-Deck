import type { Action, AppState, Trigger } from '../types';
import { DRONE_COMMAND_LABELS } from './flight';
import { metricLabel, metricUnit } from './utils';

export function displayThreshold(value: number, metric: string, unit: 'C' | 'F'): number {
  if (metric === 'temperature' && unit === 'F') return Math.round((value * 9 / 5 + 32) * 10) / 10;
  return value;
}

export function storeThreshold(value: number, metric: string, unit: 'C' | 'F'): number {
  if (metric === 'temperature' && unit === 'F') return Math.round(((value - 32) * 5 / 9) * 10) / 10;
  return value;
}

export function describeTrigger(trigger: Trigger, state: AppState): string {
  if (trigger.type === 'manual') return 'Manuell';
  if (trigger.type === 'time') return `Täglich · ${trigger.time} Uhr`;
  const device = state.devices.find((d) => d.id === trigger.deviceId);
  const unit = state.settings.temperatureUnit;
  const value = displayThreshold(trigger.value, trigger.metric, unit);
  return `Wenn ${device?.name ?? 'Gerät'} · ${metricLabel(trigger.metric)} ${trigger.op === '>' ? '>' : '<'} ${value} ${metricUnit(trigger.metric, unit)}`;
}

const COMMAND_LABELS = DRONE_COMMAND_LABELS;

export function describeActionShort(action: Action, state: AppState): string {
  if (action.type === 'drone.command') {
    const device = state.devices.find((d) => d.id === action.deviceId);
    return `${device?.name ?? 'Drohne'} → ${COMMAND_LABELS[action.command] ?? action.command}`;
  }
  if (action.type === 'http.request') {
    const device = state.devices.find((d) => d.id === action.deviceId);
    return `${device?.name ?? 'HTTP'} → ${action.method} ${action.path}`;
  }
  const device = state.devices.find((d) => d.id === action.deviceId);
  const parts: string[] = [];
  for (const [key, val] of Object.entries(action.patch)) {
    if (key === 'powerDraw') continue;
    if (key === 'power') parts.push(val ? 'Ein' : 'Aus');
    else if (key === 'brightness') parts.push(`${val} %`);
    else if (key === 'color') parts.push(String(val).toUpperCase());
    else parts.push(`${key}: ${String(val)}`);
  }
  return `${device?.name ?? 'Gerät'} → ${parts.join(' · ') || 'aktualisieren'}`;
}
