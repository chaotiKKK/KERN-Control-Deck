import { describe, expect, it } from 'vitest';
import { encodePacket, hex, PROFILES, type ProfileId } from './drohnenPilotProtocol';

const neutral = { roll: 128, pitch: 128, throttle: 128, yaw: 128 };
const packet = (profile: ProfileId, command?: Parameters<typeof encodePacket>[2], headless = false) =>
  hex(encodePacket(profile, neutral, command, headless));

describe('DrohnenPilot WLAN-Protokoll', () => {
  it('enthält fünf getrennte WLAN-Profile mit ihren Zieladressen', () => {
    expect(PROFILES.map(({ id, host, controlPort, videoPort }) => [id, host, controlPort, videoPort])).toEqual([
      ['rc-fpv-tc', '192.168.1.1', 7099, 7070],
      ['rc-fpv-gl', '192.168.1.1', 7099, 7070],
      ['wifi-8k', '192.168.4.153', 8090, 8080],
      ['wifi-cam-alt', '192.168.4.153', 8090, 8080],
      ['rcfpv-pro', '192.168.28.1', 7080, 7080],
    ]);
  });

  it('kodiert neutrale Pakete für alle fünf Profile', () => {
    expect(packet('rc-fpv-tc')).toBe('03 66 80 80 80 80 00 00 99');
    expect(packet('rc-fpv-gl')).toBe('03 66 14 80 80 80 80 00 00 00 00 00 00 00 00 00 00 00 00 00 99');
    expect(packet('wifi-8k')).toBe('66 80 80 80 80 00 00 99');
    expect(packet('wifi-cam-alt')).toBe('66 80 80 80 80 00 00 99');
    expect(packet('rcfpv-pro')).toBe('CC 5A 01 83 15 66 14 80 80 80 80 00 00 00 00 00 00 00 00 00 00 00 00 00 99 7C');
  });

  it('kodiert GL-Start und Landung gleich und Motorstopp getrennt', () => {
    expect(packet('rc-fpv-gl', 'takeoff')).toBe(packet('rc-fpv-gl', 'land'));
    expect(encodePacket('rc-fpv-gl', neutral, 'stop')[7]).toBe(2);
    expect(encodePacket('rcfpv-pro', neutral, 'land')[11]).toBe(1);
    expect(encodePacket('rc-fpv-tc', neutral, 'land')[6]).toBe(2);
  });

  it('kodiert Befehle, Headless und profilabhängige Prüfsummen', () => {
    expect(packet('wifi-8k', 'takeoff', true)).toBe('66 80 80 80 80 11 00 99');
    expect(packet('wifi-cam-alt', 'takeoff', true)).toBe('66 80 80 80 80 11 11 99');
    expect(encodePacket('wifi-cam-alt', neutral, 'unlock')[5]).toBe(0);
    expect(encodePacket('rc-fpv-gl', neutral, 'flip', true)[8]).toBe(1);
  });

  it('begrenzt Achsen und ersetzt reservierte Werte im alternativen Profil', () => {
    expect(hex(encodePacket('wifi-cam-alt', { roll: 102, pitch: 153, throttle: 300, yaw: -1 })))
      .toBe('66 67 9A FF 00 00 02 99');
    expect(Array.from(encodePacket('rcfpv-pro', { roll: 0, pitch: 300, throttle: -4, yaw: 128 }).slice(7, 11)))
      .toEqual([1, 255, 1, 128]);
  });
});
