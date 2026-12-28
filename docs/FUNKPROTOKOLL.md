# Chameleon-Drohne (Smyths Toys 234407): Funkprotokoll und Bridge-Abbildung

Stand: 27.12.2026. Dieses Dokument trennt **Quellenangaben** von **Vermutungen** und beschreibt mögliche Ansätze für eine Bridge. Bei der Recherche wurde keine öffentliche Beschreibung des Funkprotokolls der 234407 gefunden. Funkchip und Protokoll bleiben unbekannt. Die Firmware ist nicht für den Flug mit dieser Drohne verifiziert.

## 1. Kurzfassung

- Frühere Produktangaben von Smyths nennen 2,4 GHz. Sie belegen weder den Funkchip noch das Protokoll oder eine direkte Steuerung per Handy oder PC.
- KERN sendet JSON-Zeilen an eine Bridge. Die Bridge muss diese Zeilen in Funkpakete der Drohne übersetzen.
- Welche Funkpakete die 234407 erwartet, ist unbekannt. Bei der Recherche wurde keine öffentliche Quelle dafür gefunden.
- Die Bridge-Transporte USB-Seriell, Bluetooth LE UART und WLAN-WebSocket sind in KERN fertig. Die Funkübersetzung ist ein Gerüst, das nach einer Protokollanalyse angepasst werden muss.
- Die mitgelieferte Referenz-Firmware (`firmware/kern_bridge/`) ist **nicht auf Hardware getestet** und spricht ein ausdrücklich erfundenes Kandidatenformat. Eine Steuerung der 234407 ist damit nicht nachgewiesen. Unerwartete Reaktionen sind nicht ausgeschlossen.

## 2. Quellenangaben und Grenzen

### 2.1 Produktdaten (Smyths Toys, Ref. 234407)

Die Tabelle gibt frühere Händlerangaben wieder, keine Messungen am Gerät. Bei der letzten Recherche war die Smyths-Seite nicht direkt abrufbar. Die Angaben konnten daher nicht erneut geprüft werden.

| Merkmal | Angabe | Quelle |
| --- | --- | --- |
| Frequenz | 2,4 GHz | Smyths UK, DE, FR |
| Reichweite | 30 m | Smyths UK |
| Flugzeit | 6 min | Smyths UK, FR |
| Ladezeit | 90 min | Smyths UK, FR |
| Maße | 12,5 × 12,5 × 4,5 cm | Smyths UK, DE, FR |
| Geschwindigkeiten | 3 (hoch, mittel, niedrig) | Smyths UK, DE, FR |
| Licht | RGB-LED, mehrere Modi | Smyths UK, DE |
| Funktionen | Höhenhaltung, 360°-Flip | Smyths DE, FR |
| Akku Drohne | 1× wiederaufladbarer Li-Ion-Akku, enthalten | Smyths UK, Ken Black, The Range |
| Akku Sender | 3× AAA, nicht enthalten | Smyths UK, DE, FR |
| Alter | ab 8 Jahren | Smyths DE, UK |
| Herstellerangabe | Smyths Toys HQ UC, Lyrr Building 1, Mervue Business Park, Galway (Händleranschrift, kein Werk) | Smyths Produktseite |

Ein neuerer Suchauszug der UK-Produktseite nennt einen Headless-Modus. Die vollständige Seite war bei der letzten Recherche nicht abrufbar. Ob und wie der Modus im Funkprotokoll gesteuert wird, ist offen.

Ergänzende Händlerangaben (nicht von Smyths bestätigt): The Range nennt für „Chameleon Remote Control Drone“ 130 g und 3,7 V / 500 mAh Li-Ion. Electus/Jaycar nennt für das ähnliche Modell GT4119 ebenfalls 3,7 V / 500 mAh.

### 2.2 Protokoll-Quellenlage

- Bei der Recherche wurde **keine** öffentliche Protokollbeschreibung, zugeordnete FCC-ID, Platinenanalyse oder Funkmitschnitt-Auswertung speziell zur Smyths-Ref. 234407 gefunden. Das beweist nicht, dass solche Quellen nicht existieren.
- Smyths nennt in den Produktdaten nur „2,4 GHz“, kein Funkverfahren, keinen Chip und keine Kanalnummer.
- Das Jaycar/Electus **GT4119** „R/C Mini Drone with RGB LEDs“ ist ein ähnliches Gerät (2,4 GHz, 30 m, 125 × 125 × 45 mm, 3,7 V / 500 mAh, 3× AAA, ca. 5 min Flug). Die Ähnlichkeit belegt **nicht**, dass es dasselbe Innenleben oder Protokoll hat. Das GT4119-Handbuch nennt ebenfalls kein Funkprotokoll und keinen Chip.

### 2.3 Allgemeine Funktechnik in dieser Geräteklasse (belegt, aber nicht modellspezifisch)

- Das Projekt „DIY Multiprotocol TX Module“ nennt für andere ferngesteuerte Modelle mehrere Funkchips, darunter **nRF24L01**, **CC2500**, **CYRF6936** und **A7105**. Daraus folgt keine Chipauswahl für die 234407.
- Der nRF24L01+ arbeitet im Band 2,400–2,4835 GHz, mit 250 kbit/s, 1 Mbit/s oder 2 Mbit/s, festen 3- bis 5-Byte-Adressen, 1 bis 32 Byte Nutzdaten und 8- oder 16-Bit-CRC.
- Auch XN297/XN297L und BK242x sind mögliche Vergleichschips. Ihre Verwendung in der 234407 ist nicht belegt.
- Diese Chips sind **Möglichkeiten**, keine Messung an der 234407.

### 2.4 Beispiele dokumentierter Spielzeug-Protokolle (andere Modelle)

Das quelloffene Projekt „DIY Multiprotocol TX Module“ beschreibt unter anderem:

| Modell | Funkchip (laut Projekt) | Tempo | Adresse | Nutzdaten | Anmerkung |
| --- | --- | --- | --- | --- | --- |
| Syma X5C (alt) | nRF24-kompatibel | 1 Mbit/s | `6D 6A 73 73 73` | 16 Byte | Prüfsumme als Summe |
| Eachine E010 / H36 (alt) | XN297 | 250 kbit/s | `6D 6A 77 77 77` | 16 Byte | verbreitetes Mini-Drohnen-Muster |
| JJRC H36 | XN297 | 1 Mbit/s | `CC 6C 47 90 53` | 13 Byte | anderes Paketmaß |
| Cheerson CX-10 | nRF24 | 1 Mbit/s | `CC CC CC CC CC` | 15 Byte | Kanal 2, 16-Bit-Kanäle für Aileron/Elevator/Throttle/Rudder |
| GW008 | XN297 | 1 Mbit/s | (projektabhängig) | 15 Byte | weiteres Mini-Drohnen-Muster |

Diese Beispiele zeigen typische Bauformen: feste Adresse, feste Kanalwahl oder Kanalsprung, kompakte Pakete mit gepackten Kanalwerten, Flags und Prüfsumme. Sie sind **kein Beleg** dafür, dass die 234407 eines dieser Formate nutzt.

## 3. Vermutungen (klar als solche gekennzeichnet)

| Nr. | Vermutung | Einschätzung |
| --- | --- | --- |
| V1 | Die Drohne könnte ein eigenes Funkprotokoll verwenden. | Funkverfahren und Richtung der Übertragung sind unbekannt. 2,4 GHz allein sagt nichts darüber aus. |
| V2 | Die Drohne könnte Daten zurücksenden oder nur empfangen. | Nicht geprüft. Ein Sender ohne Display beweist keinen fehlenden Rückkanal. |
| V3 | Das Protokoll könnte einen festen Kanal oder wechselnde Kanäle nutzen. | Kanalwahl und Anzahl sind unbekannt. |
| V4 | Steuerpakete könnten Achsen, Funktionen und eine Prüfsumme enthalten. | Aufbau und Länge sind unbekannt. Beispiele anderer Modelle belegen sie nicht. |
| V5 | Vor dem Flug könnte eine Kopplungs- oder Startsequenz nötig sein. | Ablauf und Bedingungen sind unbekannt. |
| V6 | Scharfschalten könnte ein eigenes Feld nutzen oder anders umgesetzt sein. | Die Bedeutung von Gasminimum und Neutralstellung ist für die 234407 nicht geprüft. |
| V7 | Bei Signalverlust könnte die Drohne Motoren stoppen oder einen früheren Befehl beibehalten. | Ihr Verhalten ist unbekannt. Neutrale Kandidatenpakete der Bridge garantieren keinen sicheren Zustand. |
| V8 | Ein nRF24L01+, BK242x, XN297 oder CC2500 könnte verbaut sein. | Auch ein anderer oder integrierter Funkchip ist möglich. Es gibt keinen Nachweis für eines dieser Modelle. |

## 4. Wie die Bridge JSON auf Funk abbilden könnte

**Alle Funk-Zuordnungen in diesem Abschnitt sind Beispiele und für die 234407 nicht verifiziert.** Die App- und Bridge-Zustände beschreiben keine nachgewiesene Reaktion der Drohne. Weder Gasminimum, neutrale Achsen, Entschärfen noch ein Not-Aus-Befehl garantieren, dass die Motoren stoppen. Das Verhalten bei Signalverlust ist unbekannt. Tests nur ohne Propeller und mit einer Möglichkeit, die Stromversorgung sicher zu trennen.

### 4.1 JSON-Zeilenprotokoll von KERN (belegt, im Code)

KERN spricht auf allen drei Transporten dasselbe Protokoll: ein JSON-Objekt pro Zeile (NDJSON), UTF-8, `\n` am Ende. Steuerbefehle gehen mit ca. 20 Hz (alle 50 ms) von der App zur Bridge.

| JSON von KERN | Beispiel | Bedeutung | Mögliche Funk-Abbildung |
| --- | --- | --- | --- |
| `arm` | `{"t":"arm","armed":true}` | Scharfschalten / Entschärfen | Beispiel: Bridge merkt sich `armed` und setzt bei `false` Gas auf −1, Achsen neutral und Aktionsflags auf 0. Ob die Drohne diese Werte erkennt oder ihre Motoren stoppt, ist unbekannt. |
| `ctl` | `{"t":"ctl","thr":0.42,"yaw":0.0,"pitch":-0.1,"roll":0.1,"spd":2,"headless":false,"led":3,"armed":true,"seq":1234}` | 20-Hz-Steuerrahmen. `thr` **−1..1** (vorgesehene Knüppelstellung: +1 steigen, 0 neutral, −1 sinken; die tatsächliche Reaktion der Drohne ist unbekannt), `yaw`/`pitch`/`roll` −1..1 (expotentiell geformt), `spd` 1..3, `headless` bool, `led` 0..7 (optional), `seq` Zähler. | Gaskanal auf den Zielbereich abbilden: `round((thr+1)/2×1000)` bzw. `round((thr+1)/2×255)`. Die Bedeutung von Mittelstellung und Minimalwert hängt vom tatsächlichen Protokoll und der Drohne ab und ist hier unbekannt. Achsen `round(achse×±range)` und in die Bitbreite packen (z. B. 10 oder 16 Bit). `spd` auf 2 Bit, `headless` auf 1 Bit, `led` auf 3 Bit. Totzone und Trimmung des Zielprotokolls berücksichtigen. `seq` nur für Diagnose/Logging, nicht zwingend im Funkpaket. |
| `btn` | `{"t":"btn","id":"takeoff"}` | Einmalbefehl: `takeoff`, `land`, `return`, `flip`, `doubleflip`, `tripleflip`, `pirouette` (optional `direction`: 1 = rechts, −1 = links), `climb`/`descend` (optional `amount`: Meter, 0,1…2,5), `led`, `headless`, `emergency`. | In Flag-Bits oder Sonderpakete übersetzen. `flip` beispielsweise als 1 Bit für 1–2 Pakete; `doubleflip`/`tripleflip` = 2 bzw. 3 Flip-Bits nacheinander. `pirouette` = Gier-Impuls (z. B. ±0,85 für ca. 0,8 s). `climb`/`descend` = Gasimpuls, Dauer nach `amount` (Richtwert, keine Höhenrückmeldung). `led` zyklisch (Bridge zählt Modus mit) oder eigenes LED-Feld. `takeoff`/`land`/`return` nur nach Klärung des Zielprotokolls abbilden; eine Gasrampe oder neutrale Werte sind kein nachgewiesener Ersatz. `headless` als Modus-Bit. `emergency` = sofort Gas −1 + `armed=false`. |
| `ping` | `{"t":"ping","ts":173...}` | Verbindungstest. | Keine Funkauswirkung. Antwort `{"t":"pong","ts":...}` an die App. |
| `tel` (Bridge → KERN) | `{"t":"tel","battery":87,"altitude":1.4,"rssi":-62}` | Telemetrie (alle Felder optional). | Beispielwerte, keine Messung. Ob die Drohne Daten zurücksendet und welche Werte die Bridge messen kann, ist unbekannt. |

Weitere Regeln aus dem KERN-Code:

- Telemetrie-Befehle von der Bridge werden nur übernommen, wenn sie von genau dem aktiven Transport kommen.
- Unbekannte Felder und Zeilen ohne `"t":"tel"` werden ignoriert, aber im Monitor angezeigt.
- WLAN-Bridge: WebSocket, Standard `ws://192.168.4.1:81`, gleiche NDJSON-Zeilen. Die App hängt an jede Nachricht `\n` an.
- Bluetooth LE: Nordic UART Service (`6e400001-…`, App schreibt auf `6e400002-…`, Bridge benachrichtigt auf `6e400003-…`). Android-APK nutzt natives BLE, Browser Web Bluetooth. KERN puffert BLE-Empfangsdaten bis zum Zeilenende. Die Bridge muss ihre Ausgaben in kleinen Stücken senden (Standard-MTU, z. B. 20 Byte) und eingehende Schreibvorgänge bis `\n` zusammensetzen, weil eine `ctl`-Zeile ca. 120 Byte lang ist.
- USB: Web Serial mit 115200 Baud (im Plugin einstellbar), im Windows-Build über Electron-eigene Portauswahl.

**Disco-Modus:** Im Flugstudio gibt es einen Disco-Knopf und die Sprachbefehle „Disco an“ / „Disco aus“. Er braucht den scharfen Zustand in KERN (im Sprachmodus wird dieser automatisch gesetzt). KERN schaltet die LEDs nicht direkt, sondern wechselt `led` im 20-Hz-`ctl` zwischen den farbigen Modi 0–3. Die Referenz-Firmware übernimmt den wechselnden Wert in Byte 7 des Kandidatenformats; eine Wirkung auf die Drohnen-LEDs ist nicht belegt. Während Disco aktiv ist, speichert KERN den vorherigen LED-Modus und stellt ihn beim Ausschalten, Entschärfen oder Verlassen des Flugstudios wieder her.

### 4.1.1 Sprachsteuerung: Befehl → KERN-Logik → JSON

Im Flugstudio gibt es einen Sprachmodus (Mikrofon on/off) mit Schnellbefehlen und Textfeld als Fallback. „Sprachmodus an“ setzt den scharfen Zustand in KERN und startet das Zuhören; „Sprachmodus aus“ setzt ihn nicht zurück. Eine Reaktion der Drohne ist nicht nachgewiesen. Die Erkennung läuft im Browser über die Web Speech API (Chrome/Edge) und in der Android-App über ein natives Spracherkennungs-Plugin. Im Windows-Build und in Browsern ohne Spracherkennung bleiben Schnellbefehle und Textfeld.

| Sprachbefehl (Beispiele) | KERN-Logik | JSON an die Bridge |
| --- | --- | --- |
| „Scharfschalten“, „Entschärfen“ | `safetyArm` beachten; lokalen Zustand setzen oder zurücksetzen | `arm` mit `armed: true/false` |
| „Abheben“ | Scharfschalten falls nötig, Startbefehl an die Bridge | `{"t":"btn","id":"takeoff"}` |
| „Landen“ | Landebefehl an die Bridge | `{"t":"btn","id":"land"}` |
| „Ein bisschen höher“ / „viel höher“ | Steigbefehl mit Zielwert +0,4 m bzw. +0,9 m (max. `maxAltitude`); tatsächliche Höhe unbekannt | `{"t":"btn","id":"climb","amount":0.4}` bzw. `0.9` |
| „Ein bisschen tiefer“ / „viel tiefer“ | Sinkbefehl mit Zielwert −0,4 m bzw. −0,9 m; tatsächliche Höhe unbekannt | `{"t":"btn","id":"descend","amount":0.4}` bzw. `0.9` |
| „Salto“, „Doppelsalto“, „dreifaches Doppelsalto“ | 1, 2 oder 3 angeforderte Rollen (je 0,7 s Zeitfenster) | `flip`, `doubleflip` oder `tripleflip` |
| „Pirouette“, „Pirouette links“ | Angeforderte Drehung mit 0,9 s Zeitfenster | `{"t":"btn","id":"pirouette","direction":1}` bzw. `-1` |
| „Schneller“, „langsamer“, „Tempo 2“ | Tempo 1–3 | nächster `ctl` mit geändertem `spd` |
| „LED wechseln“, „Headless“ | LED-Modus zyklisch / Headless umschalten | `btn` `led` / `headless` plus nächster `ctl` |
| „Disco an“, „Disco aus“ (auch „Disko“, „Disco-Modus“, „Party“) | Disco-Modus: Braucht den scharfen KERN-Zustand (im Sprachmodus setzt KERN ihn automatisch). Wechselt die farbigen LED-Modi (0–3, ohne „Aus“) alle 180 ms und stellt beim Ausschalten den vorherigen Modus wieder her. Entschärfen beendet den Disco-Modus. | Kein eigener Befehl: KERN sendet im `ctl`-Rahmen abwechselnd `led: 0`, `1`, `2`, `3` (ca. 5–6 Wechsel pro Sekunde). Die Bridge muss `led` auf ihre LED-Modi abbilden. |
| „Zurück“ | Rückkehrbefehl; eine Rückkehr zum Startpunkt ist nicht belegt | `{"t":"btn","id":"return"}` |
| „Stopp“, „Not-Aus“ | Lokalen Zustand entschärfen; Motorstopp nicht nachgewiesen | `emergency` (Bridge neutral + `armed=false`) |

Mehrere Befehle in einer Äußerung („Doppelsalto und dann Pirouette“) werden nacheinander ausgeführt; KERN wartet dabei die Zeitfenster der Manöver ab (Saltos 0,7 s pro Umdrehung, Pirouette 0,9 s). Unbekannte Sätze werden nicht ausgeführt, sondern als Hinweis angezeigt.

**Grenzen:** Frühere Smyths-Produktangaben nennen den einfachen 360°-Flip und die Höhenhaltung. Das ist keine Prüfung der Funksteuerung. Doppel-/Dreifachsalto, Pirouette und Höhenkommandos sind Erweiterungen von KERN. Ob die Drohne sie im Funkprotokoll kennt, ist offen. Die Referenz-Firmware bildet Doppel-/Dreifachsalto als Flip-Kette (ein Flip-Bit pro Rahmen, ca. 650 ms Abstand), die Pirouette als Yaw-Vorgabe ±0,85 für ca. 0,8 s und Steigen/Sinken als Gasimpuls (Dauer nach `amount`, 250–1500 ms) ab. Diese Abbildung ist **nicht auf Hardware getestet** und muss nach der Protokollanalyse geprüft werden.

### 4.2 Vorgeschlagene Funkschicht (Vermutung + Entwurf)

Die Bridge soll drei Schichten haben:

1. **Transport** (belegt): USB-Serial, BLE UART, WLAN-WebSocket. Alle drei rufen denselben Zeilen-Parser auf.
2. **Bridge-Logik** (belegt): JSON parsen, Zustand halten, 20 Hz senden, Heartbeat überwachen, bei Ausfall neutral senden.
3. **Funkadapter** (zu analysieren): baut aus dem Zustand ein Paket und sendet es über den verbauten Transceiver.

Die folgende Zuordnung ist ein **unverifiziertes Beispiel**, keine Anleitung zum sicheren Betrieb der 234407. Auch die letzte Spalte enthält nur angestrebte Regeln, keine nachgewiesenen Schutzfunktionen. Insbesondere beweisen neutrale Werte keinen Motorstopp. Die tatsächliche Zuordnung muss erst ermittelt und sicher geprüft werden:

| KERN-Zustand | Funkfeld (unverifiziertes Beispiel) | Angestrebte Regel, nicht als Schutz nachgewiesen |
| --- | --- | --- |
| `armed=false` | Gas = Minimum (−1), alle Achsen = neutral, Aktionsbits = 0 | Immer erzwingen, auch bei `ctl` mit `armed=true` |
| `thr` −1..1 | Gaskanal, z. B. 10 Bit (`(thr+1)/2×1000`) | Bei nicht scharf auf −1 (Minimum) klemmen |
| `yaw`/`pitch`/`roll` −1..1 | 3 Kanäle, z. B. 10 Bit um Mittelwert | Auf Zielbereich klemmen, Totzone des Protokolls beachten |
| `spd` 1..3 | 2-Bit-Geschwindigkeitsmodus | Nur bei Änderung oder in jedem Paket senden (protokollabhängig) |
| `headless` | 1 Bit | Teil des Zustands |
| `btn.flip` | Flip-Bit für 1–2 Pakete | Nur wenn scharf und in der Luft; Flugzustand ist nicht verifiziert |
| `btn.doubleflip` / `tripleflip` | Flip-Bit in 2 bzw. 3 Rahmen (ca. 650 ms Abstand) | Nur wenn scharf und in der Luft; Flugzustand ist nicht verifiziert |
| `btn.pirouette` (`direction`) | Yaw-Vorgabe ±0,85 für ca. 0,8 s | Nur wenn scharf und in der Luft; Flugzustand ist nicht verifiziert |
| `btn.climb` / `descend` (`amount`) | Thr-Impuls 0,35…0,75 für 250…1500 ms | Beispielwerte; keine bestätigte Höhenänderung |
| `btn.led` | LED-Modus 0..7 | Bridge zählt zyklisch |
| `ctl.led` im Disco-Modus | LED-Modus wechselt ca. alle 180 ms zwischen 0–3 | Bridge bildet `led` auf ihre Lichtmodi ab; kein separater Disco-Befehl |
| `btn.headless` | Headless-Bit toggeln | konsistent zu `ctl.headless` |
| `btn.takeoff`/`land`/`return` | Protokoll-Flags oder Gasrampe | Abhängig davon, ob der Sender solche Tasten hat |
| `btn.emergency` | Gas −1 + `armed=false`, Aktionsbits 0 | Sofort, ohne Verzögerung |

**Heartbeat und Failsafe:** Die folgenden Angaben betreffen den vorgesehenen Bridge-Zustand, nicht eine nachgewiesene Reaktion der Drohne. Neutrale Kandidatenwerte garantieren keinen Motorstopp. KERN sendet im Bridge-Modus laufend `ctl` (20 Hz). Die Bridge darf nach **500 ms ohne gültigen `ctl`/`arm`/`btn`/`ping`** keine Steuerwerte mehr übernehmen und muss neutral senden (Gas −1 / Minimum, Achsen mittig, alle Flags 0). Sie soll weiter neutral senden, solange sie Strom hat. Wenn das Zielprotokoll einen Bind-Keepalive braucht, muss dieser ebenfalls weiterlaufen.

**App-Seite bei Abbruch (belegt, im Code):** Erkennt die App einen unerwarteten Abbruch der aktiven Bridge-Verbindung, entschärft sie sofort lokal (`armed=false`, Gas −1, Manöver aus), zeigt eine rote Warnung mit Wiederherstellungsstatus und verbindet automatisch mit Backoff neu (1,5 s, 3 s, 5 s, 8 s, 12 s, danach alle 15 s). Nach dem Wiederverbinden bleibt der lokale KERN-Zustand entschärft und muss erneut scharfgeschaltet werden. Der tatsächliche Zustand der Drohne ist unbekannt. Manuelles Trennen beendet das automatische Wiederverbinden. Die Referenz-Firmware geht bei WLAN- und Bluetooth-Abbruch sofort in Failsafe; bei USB-Abbruch greift der Heartbeat-Timeout nach 500 ms.

**Angestrebte Regeln für den Bridge-Zustand:** Diese Regeln belegen keine sichere Reaktion der Drohne.

- Nach dem Einschalten und nach jedem Verbindungsverlust `armed=false`, Gas −1 (Minimum).
- `emergency` hat Vorrang vor allem anderen.
- Nur ein Steuer-Client gleichzeitig (oder klar definierte Priorität). Die Referenz-Firmware nutzt eine gemeinsame Zustandsmaschine für alle Transporte.
- Beim ersten Verbinden noch nicht senden, bis mindestens ein `ctl` mit `armed=false` oder ein `arm`-Befehl kam? Empfehlung: nach dem Verbinden neutral senden, aber niemals scharf, bis `arm:true` **und** ein `ctl` mit `armed:true` eintreffen.

### 4.3 Kandidatenprofile für die Analyse

Wenn der verbaute Chip bekannt ist, kommen diese Profile als Startpunkt infrage (alle Angaben sind Beispiele aus anderen Modellen, keine Zusage für die 234407):

| Kandidat | Typische Einstellungen | Typische Paketlänge | Prüfung |
| --- | --- | --- | --- |
| nRF24-Standard | 1 Mbit/s oder 250 kbit/s, feste 5-Byte-Adresse, Kanal 0–125 | 10–16 Byte | Empfang mit geeignetem nRF24-Aufbau oder SDR; Erfassung ist nicht garantiert |
| XN297 | 1 Mbit/s oder 250 kbit/s, 3–5 Byte Adresse, Kanalsprung möglich | 10–16 Byte | XN297-kompatibler Empfänger/Analyser oder SDR mit passendem Demodulator |
| BK242x | ähnlich nRF24, teils andere Register | 10–16 Byte | Datenblatt Registervergleich, Logikanalysator am Sender |
| CC2500 | GFSK, packet engine, Sync-Wort | variabel | CC2500 als Sniffer mit eigenem Mikrocontroller |

## 5. Analyseanleitung für einen Funkprotokoll-Mitschnitt

**Ohne Originalsender ist eine Untersuchung möglich.** Die Drohne könnte beim Einschalten oder bei der Kopplung selbst senden; das ist nicht geprüft. Ein passender Funkempfänger kann nach solchen Signalen suchen. Funkstille beweist weder, dass die Drohne nie sendet, noch welches Protokoll sie nutzt: Empfangsgerät und Einstellungen können ungeeignet sein. Platinenfotos und Chipmarkierungen können auch ohne Sender weiterhelfen. Die folgenden Sender-Messungen setzen einen passenden Sender voraus.

### 5.1 Hardware

| Teil | Empfehlung | Zweck |
| --- | --- | --- |
| Drohne | Chameleon 234407 | Platine untersuchen und mögliche eigene Sendungen erfassen |
| Optional: passender Sender | Originalsender oder nachweislich kompatibler Ersatz | Steuerpakete aufzeichnen; für die folgenden Sender-Messungen nötig |
| Logikanalysator | 8 Kanäle, mindestens 16 MS/s, 3,3-V-Pegel (Saleae Logic 8, DSLogic, Saleae-Klon) | SPI-Leitungen des Sender-Funkchips aufzeichnen |
| Prüfspitzen / Hakennadeln | feine Klemmen für SMD-Pins | sichere Kontaktierung ohne Kurzschluss |
| PC + Software | PulseView (Sigrok) oder Saleae Logic; nRF24-Decoder | Aufzeichnung und Auswertung |
| Werkzeug | feiner Schraubendreher, Kunststoffhebel, optional Multimeter | Gehäuse öffnen, Leitungen prüfen |
| Optional: nRF24L01+ + ESP32 | 2 Module, 3,3-V-Versorgung, Stützkondensator | Promiscuous-Sniffer oder eigener Sendetest |
| Optional: SDR | HackRF One oder ADALM-Pluto + Universal Radio Hacker | Über-Luft-Mitschnitt, falls SPI nicht zugänglich ist |

### 5.2 Schritte

1. **Vorbereiten:** Propeller abnehmen und Drohne sicher festsetzen. Nur falls ein passender Sender vorhanden ist: diesen für die folgenden Sender-Messungen öffnen. Spannungen und Messgerät vor dem Anschluss anhand der Platine und Datenblätter prüfen; keine unbekannte Leitung mit 5 V speisen.
2. **Funkchip identifizieren:** Beschriftungen und Platinen- und Modellnummern der Drohne fotografieren. Falls vorhanden, auch die Senderplatine fotografieren. Der Funkchip kann einzeln oder integriert sein. Passende Datenblätter und Zulassungsunterlagen suchen.
3. **SPI abgreifen:** Beim Funkchip im Sender GND, CSN, SCK, MOSI, MISO, CE und IRQ finden (Datenblatt/Pinout). Logikanalysator zuerst mit GND verbinden, dann die Kanäle anlegen. Mit 16–24 MS/s aufzeichnen.
4. **Binden aufzeichnen:** Sender aus, Aufzeichnung starten, Drohne einschalten, dann Sender mit Gas unten einschalten. Bis nach dem Binden aufnehmen und Notizen mit Zeitstempeln machen.
5. **Jede Funktion einzeln aufnehmen:** Gas langsam 0 → 100 → 0, Gier links/rechts, Nick vor/zurück, Roll links/rechts, Tempo, Flip, LED und Headless. Jede Bewegung etwa 2 s halten, dann Pause. Der Vergleich kann Hinweise auf Funktionen einzelner Bits geben; eine eindeutige Zuordnung ist nicht garantiert. Zum Schluss Sender ausschalten und das Failsafe-Verhalten der Drohne beobachten.
6. **Auswerten:** Aus den SPI-Schreibzugriffen Register und Payloads lesen: Kanal, Datenrate, Adresse, Nutzdatenlänge, CRC, Auto-Ack, Paketintervall, Kanalsprung und Bind-Sequenz. PulseView hat einen nRF24-Decoder; bei XN297/BK242x Register mit dem Datenblatt vergleichen. Alternativ über Luft mitschneiden: nRF24-Promiscuous-Sniffer (Travis-Goodspeed-Trick) oder HackRF/PlutoSDR mit Universal Radio Hacker.
7. **In die Firmware eintragen:** In `firmware/kern_bridge/candidate_link.cpp` die echten Werte in `CandidateLink::begin()` (Kanal, Tempo, Adresse, CRC) und die echte Paketbildung in `CandidateLink::send()` eintragen. Die Transport- und JSON-Schicht bleibt unverändert. Danach zuerst ohne Propeller testen, mit kleiner Gasstellung und klarer Abbruchregel.

**Tests:** Propeller abnehmen und die Drohne sichern. Nie in der Hand oder in der Nähe von Menschen testen. Funkpakete können unerwartete Reaktionen auslösen. Die Stromversorgung muss sicher getrennt werden können.

## 6. Recht und Sicherheit

- Senden im 2,4-GHz-Band ist in Deutschland/EU nur innerhalb der Grenzwerte für SRD (EN 300 328, Vfg. 243/2016 bzw. Ofcom IR 2030 in UK) erlaubt. Fertige Funkmodule wie nRF24L01+ mit CE-Kennzeichnung und vorgeschriebener Antenne sind dafür vorgesehen.
- Keine Störsender, keine Reichweitenverstärkung über die erlaubten Grenzen, kein Abhören oder Steuern fremder Drohnen.
- Auch bei eigenen Geräten können rechtliche und technische Grenzen gelten. Lokale Vorschriften beachten und keine fremden Funknetze stören.
- Teste zuerst ohne Propeller. Das Verhalten der Drohne bei Signalverlust ist unbekannt. Die neutralen Kandidatenpakete der Bridge garantieren kein Stoppen der Motoren.
- Die Drohne ist ein Spielzeug (Empfehlung ab 8 Jahren). Halte Abstand zu Menschen, Tieren und Hindernissen. Örtliche Drohnenregeln beachten.

## 7. Quellen

- Smyths Toys UK, „Chameleon Remote Control Drone RGB LED“, Ref. 234407: https://www.smythstoys.com/uk/en-gb/toys/construction-and-cars/drones-and-flying/chameleon-remote-control-drone-rgb-led/p/234407
- Smyths Toys Deutschland, „Chameleon Drohne Mini Quadrocopter mit Licht weiß“, Ref. 234407: https://www.smythstoys.com/de/de-de/spielzeug/action-spielzeug/ferngesteuerte-autos/chameleon-drohne-mini-quadrocopter-mit-licht-weiss/p/234407
- Electus Distribution / Jaycar, „R/C Mini Drone with RGB LEDs“, GT4119: https://www.electusdistribution.com.au/r-c-mini-drone-with-rgb-leds/p/GT4119 und https://www.jaycar.com.au/rc-mini-drone-with-rgb-leds/p/GT4119
- The Range, „Chameleon Remote Control Drone“ (Händlerangaben Akku/Gewicht): https://www.therange.co.uk/toys/electric-and-interactive-toys/drones/chameleon-remote-control-drone
- DIY Multiprotocol TX Module (Protokollbeispiele anderer Spielzeugmodelle): https://github.com/pascallanger/DIY-Multiprotocol-TX-Module
- Nordic Semiconductor nRF24L01+ Produktdatenblatt (2,4 GHz, 250 kbit/s–2 Mbit/s, Adressen, CRC)
- Panchip XN297/XN297L Produktinformationen
- Ofcom IR 2030 (UK) bzw. EU-Entscheidung 2013/752/EU und EN 300 328 (2,4-GHz-SRD)

Recherchestand: 27.12.2026. Es wurde keine öffentliche Quelle gefunden, die das Funkprotokoll der Smyths-Ref. 234407 beschreibt.
