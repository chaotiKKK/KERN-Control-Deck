import { Capacitor } from '@capacitor/core';

export type AppRuntime = 'web' | 'android' | 'windows-desktop';

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function isDesktopShell(): boolean {
  // Nur die eigene Electron-Shell setzt diesen UA-Zusatz. So wird z. B. ein
  // Electron-basierter Browser nicht falsch als Windows-App erkannt.
  return typeof navigator !== 'undefined' && /KERNDesktop\//i.test(navigator.userAgent);
}

export function getRuntime(): AppRuntime {
  if (isNativeAndroid()) return 'android';
  if (isDesktopShell()) return 'windows-desktop';
  return 'web';
}

export function runtimeLabel(): string {
  const runtime = getRuntime();
  if (runtime === 'android') return 'Android-APK';
  if (runtime === 'windows-desktop') return 'Windows-App';
  return 'Browser';
}

export function runtimeDetail(): string {
  const runtime = getRuntime();
  if (runtime === 'android') return 'Bluetooth LE & WLAN-Bridge in der Android-App';
  if (runtime === 'windows-desktop') return 'USB-Seriell (COM), Bluetooth LE & WLAN-Bridge';
  return 'Web Serial, Web Bluetooth & WLAN-Bridge im Browser';
}
