# KERN Control Deck

Lokale Steuerzentrale für die Chameleon-Drohne (Smyths Toys, Ref. 234407) auf Android, Windows und im Browser. Die App ist für die Bridge-Steuerung per USB, Bluetooth LE oder WLAN vorbereitet und bietet Sprachsteuerung, LED- und Disco-Modi, Not-Aus sowie einen Flugschreiber („Schwarzer Kasten“).

## Stand der Funksteuerung

Die echte Chameleon 234407 wird **noch nicht über Funk gesteuert**. Ihr 2,4-GHz-Funkprotokoll ist nicht öffentlich dokumentiert und wurde nicht gemessen. App, Transporte und Bridge-Firmware sind vorbereitet; die Firmware sendet aber nur ein ausdrücklich erfundenes Kandidatenformat und fliegt die Drohne nicht. Für echte Funksteuerung muss das Protokoll zuerst analysiert und in `firmware/kern_bridge/candidate_link.cpp` eingetragen werden. Anleitung und Quellen: [docs/FUNKPROTOKOLL.md](docs/FUNKPROTOKOLL.md). Die Firmware lässt sich mit dem ESP32-Compiler bauen, ist aber nicht auf Hardware getestet.

## Sicherheit bei Verbindungsabbruch

- **Bridge-Firmware:** Nach spätestens 500 ms ohne Heartbeat sowie sofort bei WLAN- oder Bluetooth-Abbruch entschärft sie (`armed=false`), setzt Gas auf −1 und alle Achsen auf 0, löscht laufende Manöver und sendet weiter neutrale Pakete.
- **App:** Bei einem unerwarteten Abbruch entschärft sie die Drohne sofort, zeigt eine rote Warnung und verbindet automatisch mit wachsendem Abstand neu. Nach dem Wiederverbinden bleibt die Drohne entschärft und muss neu scharfgeschaltet werden. Manuelles Trennen beendet das Wiederverbinden.
- **Bridge-Adresse:** Unter **Einstellungen → Drohne & Bridge** speichern (zum Beispiel `ws://192.168.4.1:81`). Die Adresse wird im Flugstudio, unter „Verbindungen“ und für das Wiederverbinden verwendet.

## Download

Fertige Pakete liegen unter [Releases](https://github.com/chaotiKKK/KERN-Control-Deck/releases):

- **Android (Release 1.1.1):** `KERN-Control-Deck-1.1.1-release.apk` – signiert, versionCode 4. Eine ältere Debug-Installation muss vorher deinstalliert werden.
- **Windows (Release 1.1.1):** `KERN-Control-Deck-1.1.1-Windows.exe` – portable 64-Bit-App, nicht signiert.
- **Browser:** mit `npm run dev` lokal starten.

Die SHA-256-Prüfsummen stehen in der Release-Beschreibung und in `SHA256SUMS.txt`.

## Entwicklung

Voraussetzungen: Node.js 22 oder neuer (getestet mit Node 24). Für Android zusätzlich JDK und Android SDK.

```bash
npm install
npm run dev             # Browser-Vorschau auf http://127.0.0.1:5173
npm run typecheck
npm test                # automatisierte Tests für BLE- und USB-Reconnect
npm run build           # Web-Build nach dist/
npm run desktop         # Electron-App starten
npm run dist:win        # Windows-EXE nach release/windows/
npm run android:sync    # Web-Build nach android/ kopieren
npm run android:apk     # Debug-APK bauen
npm run android:release # Signierte Release-APK bauen (benötigt android/keystore.properties und android/keystore/)
```

Keystore, Passwörter und `release/` sind von Git ausgeschlossen und dürfen nicht ins Repository.

### Firmware bauen

Die Bridge-Firmware wurde am 27.12.2026 mit einem echten ESP32-Compiler gebaut (ohne Warnungen):

- `arduino-cli` 1.6.1, Core `esp32:esp32` 2.0.17, Board `ESP32 Dev Module` (`esp32:esp32:esp32`), Compiler `xtensa-esp32-elf-g++` 8.4.0
- Bibliotheken: RF24 1.6.2, WebSockets 2.7.2, ArduinoJson 7.4.3
- Partition `Huge APP (3MB No OTA/1MB SPIFFS)`: Der Sketch braucht rund 1,57 MB (49 % von 3 MB; direkter Build 1.567.593 Bytes, Profil-Build 1.567.621 Bytes). Das Standard-Partitionsschema mit 1,2 MB App-Platz ist zu klein.

```bash
# Einmalig, falls der ESP32-Core noch nicht eingerichtet ist:
arduino-cli config init   # nur nötig, wenn noch keine arduino-cli-Konfiguration existiert
arduino-cli config add board_manager.additional_urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli core update-index
arduino-cli core install esp32:esp32@2.0.17
arduino-cli lib install "RF24@1.6.2" "WebSockets@2.7.2" "ArduinoJson@7.4.3"
arduino-cli compile --fqbn esp32:esp32:esp32:PartitionScheme=huge_app --warnings all firmware/kern_bridge
```

Alternativ das Profil in `firmware/kern_bridge/sketch.yaml` nutzen (Board, Partition und Bibliotheksversionen sind dort festgelegt):

```bash
arduino-cli compile --profile kern_bridge --warnings all firmware/kern_bridge
```

Der Build läuft auf dem Rechner; auf echter Hardware (ESP32 + nRF24L01+) wurde die Firmware nicht getestet.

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
