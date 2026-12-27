// ---------------------------------------------------------------------------
// KERN Bridge – Referenz-Firmware fuer ESP32 + nRF24L01+ (NICHT GETESTET)
//
// Transporte: USB-Serial (115200 Baud), Bluetooth LE UART (Nordic UART),
// WLAN-WebSocket (Port 81). Alle sprechen dasselbe JSON-Zeilenprotokoll wie
// die KERN-App. Der Funkadapter ist ein Platzhalter (siehe candidate_link.cpp).
//
// Manöver aus der Sprachsteuerung: doubleflip/tripleflip als Flip-Kette,
// pirouette als Yaw-Vorgabe, climb/descend als Gasimpuls (siehe loop()).
// Disco-Modus braucht keine eigene Logik: KERN wechselt ctl.led zyklisch,
// die Bridge übernimmt den Wert in Byte 7 des Kandidatenformats.
//
// Dieses Programm fliegt die Chameleon 234407 NICHT, solange das echte
// Funkprotokoll nicht eingetragen ist. Erst ohne Propeller testen!
// ---------------------------------------------------------------------------

#include <Arduino.h>
#include <WiFi.h>
#include <WebSocketsServer.h>
#include <ArduinoJson.h>
#include "config.h"
#include "candidate_link.h"

#if KERN_ENABLE_BLE
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#endif

static WebSocketsServer webSocket(KERN_WS_PORT);
static ControlState control;
static uint32_t lastValidRxMs = 0;
static uint32_t lastTxMs = 0;
static bool linkWasActive = false;
static bool failsafeActive = false;
static bool failsafeNotePending = false;
static uint32_t failsafeEvents = 0;
static uint32_t lastTelMs = 0;

// Sprach- und Mehrfachmanöver: Die Bridge zerlegt sie in einzelne Funkrahmen.
static uint8_t pendingFlips = 0;       // 0..3 Saltos in der Warteschlange
static uint32_t nextFlipMs = 0;
static uint32_t pirouetteUntilMs = 0;  // Yaw-Vorgabe bis zu diesem Zeitpunkt
static int8_t pirouetteDir = 1;        // 1 rechts, -1 links
static uint32_t altitudeUntilMs = 0;   // Thr-Impuls bis zu diesem Zeitpunkt
static float altitudeThr = 0.0f;

#if KERN_ENABLE_BLE
static BLEServer *bleServer = nullptr;
static BLECharacteristic *bleTxChar = nullptr;
static bool bleConnected = false;
static String bleRxBuffer;
#endif

static void handleLine(const String &line);

#if KERN_ENABLE_BLE
// BLE-Notifications in kleine Stuecke teilen (Standard-MTU 23 -> 20 Nutzbytes).
// KERN setzt die Teile anhand des Zeilenumbruchs wieder zusammen.
static void bleNotifyText(const String &line) {
  if (!bleConnected || !bleTxChar) return;
  const size_t chunkSize = 20;
  for (size_t offset = 0; offset < (size_t)line.length(); offset += chunkSize) {
    size_t end = offset + chunkSize;
    if (end > (size_t)line.length()) end = line.length();
    String chunk = line.substring(offset, end);
    bleTxChar->setValue((uint8_t *)chunk.c_str(), chunk.length());
    bleTxChar->notify();
    delay(6);
  }
}
#endif

// Sendet eine JSON-Zeile an alle offenen Transporte (Monitor in KERN).
static void sendLine(const String &line) {
  Serial.println(line);
  String wsOut = line;
  webSocket.broadcastTXT(wsOut);
#if KERN_ENABLE_BLE
  bleNotifyText(line);
#endif
}

static void resetCommandFlags() {
  control.cmdTakeoff = false;
  control.cmdLand = false;
  control.cmdReturn = false;
  control.cmdFlip = false;
  control.cmdLed = false;
}

static void resetManeuverState() {
  pendingFlips = 0;
  nextFlipMs = 0;
  pirouetteUntilMs = 0;
  pirouetteDir = 1;
  altitudeUntilMs = 0;
  altitudeThr = 0.0f;
}

static void goNeutral() {
  control.armed = false;
  control.thr = -1.0f;
  control.yaw = 0.0f;
  control.pitch = 0.0f;
  control.roll = 0.0f;
  resetCommandFlags();
  resetManeuverState();
}

// Sofortiger Failsafe: entschaerft, stoppt alle Manoever und sendet ab dem naechsten
// Funkrahmen neutrale Pakete. Wird bei Heartbeat-Timeout und bei Transport-Abbruch aufgerufen.
static void enterFailsafe(const char *reason) {
  if (!linkWasActive) return;
  if (failsafeActive) {
    goNeutral();
    return;
  }
  failsafeActive = true;
  failsafeNotePending = true;
  failsafeEvents++;
  goNeutral();
  Serial.print("FAILSAFE: ");
  Serial.println(reason);
}

static float clampedFloat(JsonVariantConst v, float fallback) {
  if (!v.is<float>()) return fallback;
  return v.as<float>();
}

static void handleJsonLine(const String &line) {
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, line);
  if (err) return;
  const char *type = doc["t"] | "";

  if (strcmp(type, "ping") == 0) {
    JsonDocument reply;
    reply["t"] = "pong";
    long long ts = doc["ts"] | 0LL;
    reply["ts"] = ts;
    String out;
    serializeJson(reply, out);
    sendLine(out);
    lastValidRxMs = millis();
    return;
  }

  if (strcmp(type, "arm") == 0) {
    bool armed = doc["armed"] | false;
    if (armed) {
      control.armed = true;
    } else {
      goNeutral();
    }
    lastValidRxMs = millis();
    linkWasActive = true;
    return;
  }

  if (strcmp(type, "ctl") == 0) {
    const bool armed = doc["armed"] | false;
    if (!armed) {
      goNeutral();
    } else {
      // Steuerwerte nur uebernehmen, wenn zuvor per arm scharfgeschaltet wurde.
      if (control.armed) {
        // thr ist vorzeichenbehaftet: +1 steigen, 0 halten, -1 sinken.
        control.thr = constrain(clampedFloat(doc["thr"], -1.0f), -1.0f, 1.0f);
        control.yaw = constrain(clampedFloat(doc["yaw"], 0.0f), -1.0f, 1.0f);
        control.pitch = constrain(clampedFloat(doc["pitch"], 0.0f), -1.0f, 1.0f);
        control.roll = constrain(clampedFloat(doc["roll"], 0.0f), -1.0f, 1.0f);
        int spd = doc["spd"] | 1;
        control.spd = (uint8_t)constrain(spd, 1, 3);
        control.headless = doc["headless"] | false;
        int led = doc["led"] | (int)control.ledMode;
        control.ledMode = (uint8_t)(led & 0x07);
        control.seq = doc["seq"] | 0;
      }
    }
    lastValidRxMs = millis();
    linkWasActive = true;
    return;
  }

  if (strcmp(type, "btn") == 0) {
    const char *id = doc["id"] | "";
    lastValidRxMs = millis();
    linkWasActive = true;
    if (strcmp(id, "emergency") == 0) {
      control.emergency = true;
      goNeutral();
      // Not-Aus-Flag nur fuer den naechsten Funkrahmen halten
      return;
    }
    if (!control.armed) return;
    if (strcmp(id, "takeoff") == 0) {
      control.cmdTakeoff = true;
      resetManeuverState();
    } else if (strcmp(id, "land") == 0) {
      control.cmdLand = true;
      resetManeuverState();
    } else if (strcmp(id, "return") == 0) {
      control.cmdReturn = true;
      resetManeuverState();
    } else if (strcmp(id, "flip") == 0 || strcmp(id, "doubleflip") == 0 || strcmp(id, "tripleflip") == 0) {
      // Salto-Warteschlange: flip = 1, doubleflip = 2, tripleflip = 3.
      const int count = strcmp(id, "doubleflip") == 0 ? 2 : (strcmp(id, "tripleflip") == 0 ? 3 : 1);
      pendingFlips = (uint8_t)constrain((int)pendingFlips + count, 0, 3);
    } else if (strcmp(id, "pirouette") == 0) {
      const int dir = doc["direction"] | 1;
      pirouetteDir = dir < 0 ? -1 : 1;
      pirouetteUntilMs = millis() + 800UL;
    } else if (strcmp(id, "climb") == 0 || strcmp(id, "descend") == 0) {
      const bool up = strcmp(id, "climb") == 0;
      float amount = clampedFloat(doc["amount"], 0.4f);
      amount = constrain(amount, 0.1f, 2.5f);
      // Keine Höhentelemetrie: amount wird als Gasimpuls-Dauer abgebildet (Richtwert).
      altitudeThr = (up ? 1.0f : -1.0f) * constrain(0.35f + amount * 0.35f, 0.35f, 0.75f);
      altitudeUntilMs = millis() + (uint32_t)constrain(amount * 800.0f, 250.0f, 1500.0f);
    } else if (strcmp(id, "led") == 0) {
      control.ledMode = (uint8_t)((control.ledMode + 1) & 0x07);
      control.cmdLed = true;
    }
    // "headless" braucht kein eigenes Flag: Der naechste ctl-Rahmen liefert den neuen Zustand.
  }
}

static void handleLine(const String &rawLine) {
  String line = rawLine;
  line.trim();
  if (line.length() == 0) return;

  // Serielle Befehle fuer nRF24-Profile (alle Profile sind unverifiziert).
  if (line.equalsIgnoreCase("profiles")) {
    Serial.println("nRF24-Profile (alle UNVERIFIED):");
    for (uint8_t i = 0; i < CandidateLink::PROFILE_COUNT; i++) {
      CandidateLink::setProfile(i);
      Serial.print("  ");
      Serial.print(i);
      Serial.print(": ");
      Serial.println(CandidateLink::profileName());
    }
    CandidateLink::setProfile(KERN_RADIO_PROFILE);
    return;
  }
  if (line.startsWith("profile ")) {
    int index = line.substring(8).toInt();
    if (CandidateLink::setProfile((uint8_t)index)) {
      Serial.print("nRF24-Profil gesetzt: ");
      Serial.print(CandidateLink::profile());
      Serial.print(" = ");
      Serial.print(CandidateLink::profileName());
      Serial.println(" (UNVERIFIED)");
    } else {
      Serial.println("Unbekanntes Profil. 'profiles' zeigt die Liste.");
    }
    return;
  }

  if (!line.startsWith("{")) return;
  handleJsonLine(line);
}

#if KERN_ENABLE_BLE
class KernBleServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer *server) override {
    bleConnected = true;
    bleRxBuffer = "";
    String hello = "{\"t\":\"hello\",\"fw\":\"kern-bridge-ref\",\"proto\":1,\"radio\":\"candidate-unverified\",\"profile\":\"";
    hello += CandidateLink::profileName();
    hello += "\"}";
    sendLine(hello);
  }
  void onDisconnect(BLEServer *server) override {
    bleConnected = false;
    bleRxBuffer = "";
    // Sofort entschaerfen; der Heartbeat-Timeout bleibt als zweite Absicherung aktiv.
    enterFailsafe("Bluetooth-Verbindung getrennt");
    // Nach Disconnect weiter neutral senden und wieder werben.
    server->getAdvertising()->start();
  }
};

class KernBleWriteCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *characteristic) override {
    String chunk(characteristic->getValue().c_str());
    if (chunk.length() == 0) return;
    // Schreibvorgaenge koennen in kleinen Fragmenten ankommen: bis '\n' sammeln.
    bleRxBuffer += chunk;
    int idx;
    while ((idx = bleRxBuffer.indexOf('\n')) >= 0) {
      String line = bleRxBuffer.substring(0, idx);
      bleRxBuffer.remove(0, idx + 1);
      handleLine(line);
    }
    if (bleRxBuffer.length() > 1024) bleRxBuffer = "";
  }
};
#endif

static void onWsEvent(uint8_t num, WStype_t type, uint8_t *payload, size_t length) {
  if (type == WStype_CONNECTED) {
    String hello = "{\"t\":\"hello\",\"fw\":\"kern-bridge-ref\",\"proto\":1,\"radio\":\"candidate-unverified\",\"profile\":\"";
    hello += CandidateLink::profileName();
    hello += "\"}";
    webSocket.sendTXT(num, hello.c_str());
  } else if (type == WStype_TEXT) {
    String line;
    line.reserve(length + 1);
    for (size_t i = 0; i < length; i++) line += (char)payload[i];
    handleLine(line);
  } else if (type == WStype_DISCONNECTED) {
    // Sofort entschaerfen; der Heartbeat-Timeout bleibt als zweite Absicherung aktiv.
    enterFailsafe("WLAN-Verbindung getrennt");
  }
}

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("KERN Bridge Referenz-Firmware – Kandidatenprofil, nicht fuer 234407 verifiziert.");

  if (!CandidateLink::begin()) {
    Serial.println("WARNUNG: nRF24L01+ nicht gefunden. Transporte laufen, Funk ist inaktiv.");
  } else {
    Serial.print("nRF24-Profil: ");
    Serial.print(CandidateLink::profileName());
    Serial.println(" (UNVERIFIED - nicht fuer 234407 verifiziert)");
  }

  WiFi.mode(KERN_AP_MODE ? WIFI_AP : WIFI_STA);
  if (KERN_AP_MODE) {
    WiFi.softAP(KERN_AP_SSID, KERN_AP_PASSWORD);
    Serial.print("WLAN-AP: ");
    Serial.println(KERN_AP_SSID);
    Serial.print("Bridge-URL: ws://");
    Serial.print(WiFi.softAPIP());
    Serial.print(":");
    Serial.println(KERN_WS_PORT);
  } else {
    WiFi.begin(KERN_STA_SSID, KERN_STA_PASSWORD);
    Serial.print("WLAN verbinden");
    for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) {
      delay(250);
      Serial.print(".");
    }
    Serial.println();
    if (WiFi.status() == WL_CONNECTED) {
      Serial.print("Bridge-URL: ws://");
      Serial.print(WiFi.localIP());
      Serial.print(":");
      Serial.println(KERN_WS_PORT);
    } else {
      Serial.println("WLAN-Verbindung fehlgeschlagen. USB und BLE funktionieren weiter.");
    }
  }

  webSocket.begin();
  webSocket.onEvent(onWsEvent);

#if KERN_ENABLE_BLE
  BLEDevice::init("KERN-Bridge");
  bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new KernBleServerCallbacks());
  BLEService *service = bleServer->createService(KERN_BLE_SERVICE_UUID);
  bleTxChar = service->createCharacteristic(
      KERN_BLE_TX_UUID,
      BLECharacteristic::PROPERTY_NOTIFY | BLECharacteristic::PROPERTY_READ);
  bleTxChar->addDescriptor(new BLE2902());
  BLECharacteristic *rxChar = service->createCharacteristic(
      KERN_BLE_RX_UUID,
      BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  rxChar->setCallbacks(new KernBleWriteCallbacks());
  service->start();
  bleServer->getAdvertising()->addServiceUUID(KERN_BLE_SERVICE_UUID);
  bleServer->getAdvertising()->start();
  Serial.println("Bluetooth LE UART aktiv: KERN-Bridge");
#endif

  lastValidRxMs = millis();
  lastTxMs = millis();
}

static void handleSerialInput() {
  static String buffer;
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      if (buffer.length() > 0) {
        handleLine(buffer);
        buffer = "";
      }
    } else if (buffer.length() < 512) {
      buffer += c;
    }
  }
}

void loop() {
  webSocket.loop();
  handleSerialInput();

  const uint32_t now = millis();

  // Heartbeat / Failsafe
  if (linkWasActive) {
    const bool stale = (now - lastValidRxMs) > KERN_HEARTBEAT_TIMEOUT_MS;
    if (stale) {
      enterFailsafe("Heartbeat ausgeblieben");
    } else if (failsafeActive) {
      failsafeActive = false;
      Serial.println("Heartbeat wieder da.");
    }
  }

  // Failsafe-Meldung ausserhalb der Transport-Callbacks senden (keine Reentranz).
  if (failsafeNotePending) {
    failsafeNotePending = false;
    String note = "{\"t\":\"log\",\"msg\":\"failsafe\",\"events\":";
    note += String(failsafeEvents);
    note += "}";
    sendLine(note);
  }

  // 20 Hz Funkrahmen. Im Failsafe werden weiter neutrale Pakete gesendet.
  if ((now - lastTxMs) >= KERN_TX_INTERVAL_MS) {
    lastTxMs = now;
    if (linkWasActive) {
      if (failsafeActive) goNeutral();
      ControlState frame = control;
      bool flipFrame = false;
      if (frame.armed && !frame.emergency) {
        // Mehrfachsalto: ein Flip-Bit pro Rahmen, ca. 650 ms Abstand.
        if (pendingFlips > 0 && (int32_t)(now - nextFlipMs) >= 0) {
          frame.cmdFlip = true;
          flipFrame = true;
        }
        // Pirouette: Gier fuer ca. 800 ms fest vorgeben.
        if (pirouetteUntilMs != 0 && (int32_t)(now - pirouetteUntilMs) < 0) {
          frame.yaw = 0.85f * (float)pirouetteDir;
        } else {
          pirouetteUntilMs = 0;
        }
        // Steigen/Sinken: Gasimpuls fuer die Dauer, die amount vorgibt.
        if (altitudeUntilMs != 0 && (int32_t)(now - altitudeUntilMs) < 0) {
          frame.thr = altitudeThr;
        } else {
          altitudeUntilMs = 0;
          altitudeThr = 0.0f;
        }
      } else {
        pendingFlips = 0;
        pirouetteUntilMs = 0;
        altitudeUntilMs = 0;
      }
      // Einmalbefehle nur loeschen, wenn der Funkrahmen erfolgreich rausging.
      if (CandidateLink::send(frame)) {
        control.emergency = false;
        resetCommandFlags();
        if (flipFrame) {
          if (pendingFlips > 0) pendingFlips--;
          nextFlipMs = now + 650UL;
        }
      }
    }
  }

  // Einfache Bridge-Telemetrie (keine Drohnendaten, da Funkprotokoll unbekannt).
  if ((now - lastTelMs) >= 1000UL) {
    lastTelMs = now;
    String tel = "{\"t\":\"tel\",\"bridge\":\"ref\",\"radioReady\":";
    tel += CandidateLink::ready() ? "true" : "false";
    tel += ",\"failsafe\":";
    tel += failsafeActive ? "true" : "false";
    tel += ",\"armed\":";
    tel += control.armed ? "true" : "false";
    tel += ",\"uptimeMs\":";
    tel += String(now);
    tel += "}";
    sendLine(tel);
  }
}
