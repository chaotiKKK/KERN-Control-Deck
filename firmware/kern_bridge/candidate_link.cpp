#include "candidate_link.h"
#include <SPI.h>
#include <RF24.h>
#include "config.h"

// Kandidaten-Adresse: reiner Platzhalter ("KERN1"), kein Bezug zur 234407.
static const uint8_t CANDIDATE_ADDRESS[5] = {0x4B, 0x45, 0x52, 0x4E, 0x31};

static RF24 radio(KERN_NRF_CE_PIN, KERN_NRF_CSN_PIN);
static bool radioReady = false;

namespace CandidateLink {

bool begin() {
  radioReady = radio.begin();
  if (!radioReady) return false;
  // Kandidaten-Einstellungen. Nach der Analyse durch die echten Werte ersetzen.
  radio.setChannel(KERN_CANDIDATE_CHANNEL);
  radio.setDataRate(RF24_1MBPS);
  radio.setAutoAck(false);
  radio.setCRCLength(RF24_CRC_16);
  radio.setPayloadSize(KERN_CANDIDATE_PAYLOAD);
  radio.setPALevel(RF24_PA_LOW); // Zum Testen niedrigste Leistung verwenden
  radio.openWritingPipe(CANDIDATE_ADDRESS);
  radio.stopListening();
  return true;
}

bool ready() { return radioReady; }

static int8_t toInt8(float value) {
  float clamped = constrain(value, -1.0f, 1.0f);
  return (int8_t)lroundf(clamped * 127.0f);
}

bool send(const ControlState &s) {
  if (!radioReady) return false;

  uint8_t frame[KERN_CANDIDATE_PAYLOAD];
  memset(frame, 0, sizeof(frame));

  // Sicherheitsregel: ohne armed immer neutral, Not-Aus immer neutral.
  // thr ist vorzeichenbehaftet (-1..1). Neutral = -1 (Minimum).
  const bool active = s.armed && !s.emergency;
  const float thr = active ? constrain(s.thr, -1.0f, 1.0f) : -1.0f;
  const int8_t yaw = active ? toInt8(s.yaw) : 0;
  const int8_t pitch = active ? toInt8(s.pitch) : 0;
  const int8_t roll = active ? toInt8(s.roll) : 0;

  frame[0] = (active ? 0x01 : 0x00) | (s.headless ? 0x02 : 0x00) | (s.emergency ? 0x04 : 0x00);
  frame[1] = (active && s.cmdTakeoff ? 0x01 : 0) |
             (active && s.cmdLand ? 0x02 : 0) |
             (active && s.cmdReturn ? 0x04 : 0) |
             (active && s.cmdFlip ? 0x08 : 0) |
             (active && s.cmdLed ? 0x10 : 0);
  frame[2] = (uint8_t)lroundf((thr + 1.0f) * 127.5f);
  frame[3] = (uint8_t)yaw;
  frame[4] = (uint8_t)pitch;
  frame[5] = (uint8_t)roll;
  frame[6] = (uint8_t)constrain((int)s.spd, 1, 3);
  frame[7] = s.ledMode & 0x07;
  frame[8] = (uint8_t)(s.seq & 0xFF);
  frame[9] = (uint8_t)((s.seq >> 8) & 0xFF);

  uint8_t sum = 0;
  for (int i = 0; i < KERN_CANDIDATE_PAYLOAD - 1; i++) sum = (uint8_t)(sum + frame[i]);
  frame[KERN_CANDIDATE_PAYLOAD - 1] = sum;

  return radio.write(frame, sizeof(frame));
}

} // namespace CandidateLink
