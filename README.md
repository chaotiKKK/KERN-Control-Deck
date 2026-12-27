# KERN Control Deck

Lokale Steuerzentrale für die Chameleon-Drohne (Smyths Toys, Ref. 234407) auf Android, Windows und im Browser. Die App ist für die Bridge-Steuerung per USB, Bluetooth LE oder WLAN vorbereitet und bietet Sprachsteuerung, LED- und Disco-Modi, Not-Aus sowie einen Flugschreiber („Schwarzer Kasten“).

## Stand der Funksteuerung

Die echte Chameleon 234407 wird **noch nicht über Funk gesteuert**. Ihr 2,4-GHz-Funkprotokoll ist nicht öffentlich dokumentiert und wurde nicht gemessen. App, Transporte und Bridge-Firmware sind vorbereitet; die Firmware sendet aber nur ein ausdrücklich erfundenes Kandidatenformat und fliegt die Drohne nicht. Für echte Funksteuerung muss das Protokoll zuerst analysiert und in `firmware/kern_bridge/candidate_link.cpp` eingetragen werden. Anleitung und Quellen: [docs/FUNKPROTOKOLL.md](docs/FUNKPROTOKOLL.md). Die Firmware ist nicht auf Hardware getestet.

## Sicherheit bei Verbindungsabbruch

- **Bridge-Firmware:** Nach spätestens 500 ms ohne Heartbeat sowie sofort bei WLAN- oder Bluetooth-Abbruch entschärft sie (`armed=false`), setzt Gas auf −1 und alle Achsen auf 0, löscht laufende Manöver und sendet weiter neutrale Pakete.
- **App:** Bei einem unerwarteten Abbruch entschärft sie die Drohne sofort, zeigt eine rote Warnung und verbindet automatisch mit wachsendem Abstand neu. Nach dem Wiederverbinden bleibt die Drohne entschärft und muss neu scharfgeschaltet werden. Manuelles Trennen beendet das Wiederverbinden.
- **Bridge-Adresse:** Unter **Einstellungen → Drohne & Bridge** speichern (zum Beispiel `ws://192.168.4.1:81`). Die Adresse wird im Flugstudio, unter „Verbindungen“ und für das Wiederverbinden verwendet.

## Download

Fertige Pakete liegen unter [Releases](https://github.com/chaotiKKK/KERN-Control-Deck/releases):

- **Android (Release 1.1.0):** `KERN-Control-Deck-1.1.0-release.apk` – signiert, versionCode 3. Eine ältere Debug-Installation muss vorher deinstalliert werden.
- **Windows (Release 1.1.0):** `KERN-Control-Deck-1.1.0-Windows.exe` – portable 64-Bit-App, nicht signiert.
- **Browser:** mit `npm run dev` lokal starten.

Die SHA-256-Prüfsummen stehen in der Release-Beschreibung und in `SHA256SUMS.txt`.

## Entwicklung

Voraussetzungen: Node.js 22 oder neuer (getestet mit Node 24). Für Android zusätzlich JDK und Android SDK.

```bash
npm install
npm run dev             # Browser-Vorschau auf http://127.0.0.1:5173
npm run typecheck
npm run build           # Web-Build nach dist/
npm run desktop         # Electron-App starten
npm run dist:win        # Windows-EXE nach release/windows/
npm run android:sync    # Web-Build nach android/ kopieren
npm run android:apk     # Debug-APK bauen
npm run android:release # Signierte Release-APK bauen (benötigt android/keystore.properties und android/keystore/)
```

Keystore, Passwörter und `release/` sind von Git ausgeschlossen und dürfen nicht ins Repository.

## Aufbau

| Pfad | Inhalt |
| --- | --- |
| `src/` | React-App mit Flugstudio, Sprachsteuerung, Bridge, Einstellungen und Flugschreiber |
| `electron/` | Windows-Hülle |
| `android/` | Capacitor-Projekt für Android |
| `firmware/kern_bridge/` | Bridge-Firmware für ESP32 + nRF24L01 (Kandidatenformat, Heartbeat-Failsafe) |
| `docs/` | Funkprotokoll-Recherche, Analyseanleitung, Bridge-Abbildung |

## Lizenz

Für dieses Repository ist noch keine Lizenz festgelegt.
