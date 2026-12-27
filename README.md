# KERN Control Deck

Lokale Steuerzentrale für Geräte, Automationen und die Chameleon-Drohne (Smyths Toys, Ref. 234407). Läuft im Browser, als portable Windows-App und als Android-App.

Die App enthält ein Flugstudio mit Simulator, LED-Modi, Headless-Modus und Disco-Modus, Sprachsteuerung sowie eine Bridge für USB, Bluetooth LE und WLAN. Über die Bridge werden Steuerbefehle als JSON übertragen.

## Download

Die fertigen Pakete liegen unter [Releases](https://github.com/chaotiKKK/KERN-Control-Deck/releases):

- **Windows:** `KERN-Control-Deck-1.0.0-Windows.exe` (64 Bit, portabel, nicht signiert)
- **Android:** `KERN-Control-Deck-1.0.0-debug.apk` (debug-signiert, Installation nur nach Freigabe unbekannter Apps)

Die SHA-256-Prüfsummen stehen in der jeweiligen Release-Beschreibung und in `SHA256SUMS.txt`.

## Grenzen

- Die echte Chameleon-Drohne wird noch nicht über Funk gesteuert. Das Funkprotokoll der 234407 ist nicht bekannt und muss erst analysiert werden. Details stehen in [docs/FUNKPROTOKOLL.md](docs/FUNKPROTOKOLL.md).
- Die Firmware in `firmware/kern_bridge/` ist ein Gerüst, nicht auf Hardware getestet und fliegt die Drohne nicht ohne angepasstes Funkprotokoll.
- Die Spracherkennung unter Android wurde nicht auf einem Gerät getestet.
- Unter Windows gibt es keine Mikrofon-Spracherkennung. Dort funktionieren Textbefehle und Schnellbefehle; im Chromium-Browser steht die Web-Spracherkennung bereit.

## Entwicklung

Voraussetzungen: Node.js 22 oder neuer (getestet mit Node 24). Für Android zusätzlich JDK und Android SDK.

```bash
npm install
npm run dev          # Browser-Vorschau auf http://127.0.0.1:5173
npm run typecheck
npm run build        # Web-Build nach dist/
npm run desktop      # Electron-App starten
npm run dist:win     # Windows-EXE nach release/windows/
npm run android:sync # Web-Build nach android/ kopieren
npm run android:apk  # Debug-APK bauen (Android SDK nötig)
```

Die APK liegt danach unter `android/app/build/outputs/apk/debug/app-debug.apk`.

## Aufbau

| Pfad | Inhalt |
| --- | --- |
| `src/` | React-App mit Flugstudio, Sprachsteuerung, Bridge und Einstellungen |
| `electron/` | Windows-Hülle |
| `android/` | Capacitor-Projekt für Android |
| `firmware/kern_bridge/` | Bridge-Gerüst für ESP32 + nRF24L01 |
| `docs/` | Funkprotokoll und Bridge-Abbildung |

Für dieses Repository ist noch keine Lizenz festgelegt.
