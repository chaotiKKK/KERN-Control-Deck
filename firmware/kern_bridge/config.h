#pragma once

// ---------------------------------------------------------------------------
// KERN Bridge – Referenz-Firmware (NICHT auf Hardware getestet)
//
// Zielplatine: ESP32 (klassisches WROOM-32 DevKit) mit nRF24L01+.
// Arduino IDE oder PlatformIO. Bibliotheken:
//   - RF24 (TMRh20)
//   - WebSockets (Links2004) – API der Version 2.x
//   - ArduinoJson (v7)
//   - ESP32 BLE Arduino (im ESP32-Core enthalten)
//
// ACHTUNG: Der Funkadapter "CandidateLink" sendet ein erfundenes
// Kandidatenformat. Es ist NICHT das Protokoll der Chameleon 234407.
// ---------------------------------------------------------------------------

// 1 = Bluetooth LE UART (Nordic UART Service) aktivieren.
// Klassischer ESP32: 1. ESP32-S3/C3 ohne klassisches BLE: 0 setzen.
#define KERN_ENABLE_BLE 1

// Pins ESP32 VSPI -> nRF24L01+
#define KERN_NRF_CE_PIN 4
#define KERN_NRF_CSN_PIN 5
#define KERN_NRF_SCK_PIN 18
#define KERN_NRF_MISO_PIN 19
#define KERN_NRF_MOSI_PIN 23

// Kandidatenprofil (nur Platzhalter, nach Analyse ersetzen!)
#define KERN_CANDIDATE_CHANNEL 40
#define KERN_CANDIDATE_PAYLOAD 16

// nRF24-only radio profile index at boot. All profiles are unverified.
// 0 = Candidate original, 1 = 250 kbps, 2 = 2 Mbps, 3 = CRC8, 4 = No CRC.
#define KERN_RADIO_PROFILE 0

// Heartbeat: Ohne gueltigen Befehl von KERN laenger als diesen Wert -> neutrale Pakete
#define KERN_HEARTBEAT_TIMEOUT_MS 500UL
// Steuerrate der Bridge Richtung Funk
#define KERN_TX_INTERVAL_MS 50UL

// WLAN im Access-Point-Modus (Standard-URL in KERN: ws://192.168.4.1:81)
#define KERN_AP_SSID "KERN-Bridge"
#define KERN_AP_PASSWORD "kernbridge"
#define KERN_WS_PORT 81

// Optional: mit WLAN verbinden statt Access Point (dann KERN_AP_MODE 0 setzen)
#define KERN_AP_MODE 1
#define KERN_STA_SSID "DEIN-WLAN"
#define KERN_STA_PASSWORD "DEIN-PASSWORT"

// Nordic UART Service (identisch zu KERN DEFAULT_BLE_UUIDS)
#define KERN_BLE_SERVICE_UUID "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
#define KERN_BLE_RX_UUID      "6e400002-b5a3-f393-e0a9-e50e24dcca9e" // App -> Bridge (Write)
#define KERN_BLE_TX_UUID      "6e400003-b5a3-f393-e0a9-e50e24dcca9e" // Bridge -> App (Notify)
