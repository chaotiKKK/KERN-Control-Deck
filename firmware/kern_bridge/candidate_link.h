#pragma once
#include <Arduino.h>

// Gemeinsamer Steuerzustand, den alle Transporte (USB, BLE, WLAN) fuellen.
struct ControlState {
  bool armed = false;
  bool headless = false;
  bool emergency = false;
  // Einmalbefehle als Flag, werden nach dem Senden geloescht
  bool cmdTakeoff = false;
  bool cmdLand = false;
  bool cmdReturn = false;
  bool cmdFlip = false;
  bool cmdLed = false;

  float thr = -1.0f;  // -1..1 (+1 steigen, 0 halten, -1 sinken)
  float yaw = 0.0f;   // -1..1
  float pitch = 0.0f; // -1..1
  float roll = 0.0f;  // -1..1
  uint8_t spd = 1;    // 1..3
  uint8_t ledMode = 0;
  uint32_t seq = 0;
};

// Platzhalter-Funkadapter. Er sendet ein frei erfundenes 16-Byte-Format,
// das NUR zur Demonstration der Schichtentrennung dient.
//
// Kandidatenformat (NICHT das Protokoll der 234407):
//   byte 0: Flags  (bit0 armed, bit1 headless, bit2 emergency)
//   byte 1: Befehle (bit0 takeoff, bit1 land, bit2 return, bit3 flip, bit4 led)
//           Doppel-/Dreifachsalto sendet die Bridge als mehrere Rahmen mit Flip-Bit;
//           Pirouette als Yaw-Impuls, climb/descend als Thr-Impuls (siehe kern_bridge.ino).
//   byte 2: Gas 0..255 (0 = Minimum/-1, 128 = Mitte/0, 255 = Maximum/+1)
//   byte 3: Gier  -127..127 (int8)
//   byte 4: Nick  -127..127 (int8)
//   byte 5: Roll  -127..127 (int8)
//   byte 6: Tempo 1..3
//   byte 7: LED-Modus 0..7
//   byte 8..9: Sequenz (little endian, uint16)
//   byte 10..14: reserviert (0)
//   byte 15: Pruefsumme (Summe bytes 0..14 modulo 256)
// nRF24-only radio profiles. These are parameter presets, not verified protocols.
// Every profile stays marked unverified until a real transmitter or capture confirms it.
namespace CandidateLink {
  static const uint8_t PROFILE_COUNT = 5;

  bool begin();
  bool ready();
  bool send(const ControlState &state);

  // Select a profile by index. Returns false for an unknown index.
  bool setProfile(uint8_t index);
  uint8_t profile();
  const char *profileName();
  // Always false: no profile is verified for the Chameleon 234407.
  bool profileVerified();
}
