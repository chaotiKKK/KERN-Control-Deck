#include "candidate_link.h"
#include <SPI.h>
#include <RF24.h>
#include "config.h"

// Kandidaten-Adresse: reiner Platzhalter ("KERN1"), kein Bezug zur 234407.
static const uint8_t CANDIDATE_ADDRESS[5] = {0x4B, 0x45, 0x52, 0x4E, 0x31};

struct RadioProfileSettings {
  const char *name;
  uint8_t channel;
  rf24_datarate_e dataRate;
  const uint8_t *address;
  rf24_crclength_e crc;
  uint8_t payload;
};

// nRF24-only presets. All values are unverified placeholders or common variants.
// None of these profiles is known to match the Chameleon 234407.
static const uint8_t PROFILE_ADDRESS_ALT[5] = {0xCC, 0xCC, 0xCC, 0xCC, 0xCC};

static const RadioProfileSettings RADIO_PROFILES[CandidateLink::PROFILE_COUNT] = {
  {"Candidate original (unverified)", 40, RF24_1MBPS, CANDIDATE_ADDRESS, RF24_CRC_16, 16},
  {"250 kbps (unverified)", 40, RF24_250KBPS, CANDIDATE_ADDRESS, RF24_CRC_16, 16},
  {"2 Mbps (unverified)", 40, RF24_2MBPS, CANDIDATE_ADDRESS, RF24_CRC_16, 16},
  {"CRC8 (unverified)", 40, RF24_1MBPS, PROFILE_ADDRESS_ALT, RF24_CRC_8, 16},
  {"No CRC (unverified)", 40, RF24_1MBPS, CANDIDATE_ADDRESS, RF24_CRC_DISABLED, 16}
};

static RF24 radio(KERN_NRF_CE_PIN, KERN_NRF_CSN_PIN);
static bool radioReady = false;
static uint8_t currentProfile = KERN_RADIO_PROFILE;

static void applyProfile(uint8_t index) {
  const RadioProfileSettings &profile = RADIO_PROFILES[index];
  radio.setChannel(profile.channel);
  radio.setDataRate(profile.dataRate);
  radio.setAutoAck(false);
  radio.setCRCLength(profile.crc);
  radio.setPayloadSize(profile.payload);
  radio.setPALevel(RF24_PA_LOW); // Zum Testen niedrigste Leistung verwenden
  radio.openWritingPipe(profile.address);
  radio.stopListening();
}

namespace CandidateLink {

bool begin() {
  radioReady = radio.begin();
  if (!radioReady) return false;
  if (currentProfile >= PROFILE_COUNT) currentProfile = 0;
  applyProfile(currentProfile);
  return true;
}

bool ready() { return radioReady; }

bool setProfile(uint8_t index) {
  if (index >= PROFILE_COUNT) return false;
  currentProfile = index;
  if (radioReady) applyProfile(currentProfile);
  return true;
}

uint8_t profile() { return currentProfile; }

const char *profileName() { return RADIO_PROFILES[currentProfile].name; }

bool profileVerified() { return false; }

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
