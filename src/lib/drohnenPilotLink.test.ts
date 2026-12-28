import { describe, expect, it } from 'vitest';
import { encodePacket, hex, type Axes } from './drohnenPilotProtocol';
import { classifyRcTelemetryId, describeControlPacket, describePacket, parseHex } from './drohnenPilotLink';

const neutral: Axes = { roll: 128, pitch: 128, throttle: 128, yaw: 128 };

describe('DrohnenPilot Paketdiagnose', () => {
  it('beschreibt Steuerpakete aller Profile mit Prüfsummenprüfung', () => {
    for (const profile of ['rc-fpv-tc', 'rc-fpv-gl', 'wifi-8k', 'wifi-cam-alt', 'rcfpv-pro'] as const) {
      const packet = encodePacket(profile, neutral, 'takeoff');
      expect(describeControlPacket(profile, packet), profile).toContain('Start');
    }
    const tc = encodePacket('rc-fpv-tc', neutral, 'land');
    const broken = Uint8Array.from(tc);
    broken[7] ^= 0xff;
    expect(describeControlPacket('rc-fpv-tc', broken)).toBeNull();
  });

  it('beschreibt Handshake, Heartbeat und Steuermodus-Ende', () => {
    expect(describePacket('wifi-8k', 'video', 'tx', '42 76')).toBe('Video öffnen (Handshake)');
    expect(describePacket('wifi-8k', 'video', 'tx', '42 77')).toBe('Video schließen');
    expect(describePacket('wifi-8k', 'control', 'tx', 'AA 80 80 00 80 00 80 55')).toBe('Keepalive');
    expect(describePacket('rc-fpv-gl', 'control', 'tx', '01 01')).toBe('Heartbeat / Steuermodus öffnen');
    expect(describePacket('rc-fpv-tc', 'control', 'tx', '08 01')).toBe('Steuermodus verlassen');
    expect(describePacket('rcfpv-pro', 'video', 'tx', 'CC 5A 01 82 02 36 B7')).toBe('Handshake / Video öffnen');
  });

  it('beschreibt GL-Kommandos eindeutig und WLAN-Pakete korrekt', () => {
    const gl = encodePacket('rc-fpv-gl', neutral, 'land');
    expect(describePacket('rc-fpv-gl', 'control', 'tx', hex(gl))).toContain('Start/Landung (gleicher Befehl)');
    const glStop = encodePacket('rc-fpv-gl', neutral, 'stop');
    expect(describePacket('rc-fpv-gl', 'control', 'tx', hex(glStop))).toContain('Motorstopp');
    const wifi = encodePacket('wifi-cam-alt', neutral, 'unlock');
    expect(describePacket('wifi-cam-alt', 'control', 'tx', hex(wifi))).toContain('Steuerwerte');
  });

  it('erkennt RC-FPV-Antworten und Videopakete', () => {
    expect(describePacket('rc-fpv-gl', 'control', 'rx', '5A 00 00 00 00 00 00 00')).toContain('Antwort-ID 90');
    expect(describePacket('rc-fpv-tc', 'control', 'rx', '03 00 00 00 00 00 00 00')).toContain('Modellkennung TC');
    expect(describePacket('wifi-8k', 'video', 'rx', '86 00 00 02 54 5A 48 00 FF D8')).toContain('Videopaket');
    expect(classifyRcTelemetryId(90)).toBe('GL');
    expect(classifyRcTelemetryId(64)).toBe('TC');
    expect(classifyRcTelemetryId(255)).toBe('unbekannt');
  });

  it('parst Hex nur bei gültiger Eingabe', () => {
    expect(Array.from(parseHex('42 76'))).toEqual([0x42, 0x76]);
    expect(parseHex('4 27').length).toBe(0);
    expect(parseHex('zz').length).toBe(0);
  });
});
