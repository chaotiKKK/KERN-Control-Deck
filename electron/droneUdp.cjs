// DrohnenPilot WLAN-Link für die Windows-App.
// Spricht direkt per UDP mit den DrohnenPilot-Profilen. Keine Verbindung zur
// Chameleon-Bridge (ESP32 / WebSocket) und keine Chameleon-Steuerung.

const dgram = require('node:dgram');
const dns = require('node:dns');

const PROFILES = {
  'rc-fpv-tc': { rcFpv: true, pro: false, alt: false },
  'rc-fpv-gl': { rcFpv: true, pro: false, alt: false },
  'wifi-8k': { rcFpv: false, pro: false, alt: false },
  'wifi-cam-alt': { rcFpv: false, pro: false, alt: true },
  'rcfpv-pro': { rcFpv: false, pro: true, alt: false },
};

const VIDEO_START = Buffer.from([0x42, 0x76]);
const VIDEO_STOP = Buffer.from([0x42, 0x77]);
const RCF_HANDSHAKE = Buffer.from([0xcc, 0x5a, 0x01, 0x82, 0x02, 0x36, 0xb7]);
const HEARTBEAT = Buffer.from([0x01, 0x01]);
const RCF_EXIT = Buffer.from([0x08, 0x01]);

const MAX_JOURNAL_BYTES = 64;

function hexOf(buffer) {
  return Array.from(buffer.subarray(0, MAX_JOURNAL_BYTES), (value) => value.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

function parseHex(text) {
  if (typeof text !== 'string') throw new Error('Ungültige Paketdaten.');
  const clean = text.replace(/\s+/g, '');
  if (!clean || clean.length % 2 !== 0 || clean.length > 1024 || /[^0-9a-fA-F]/.test(clean)) {
    throw new Error('Ungültige Hex-Daten.');
  }
  return Buffer.from(clean, 'hex');
}

function normalizeOptions(options) {
  if (!options || typeof options !== 'object') throw new Error('Ungültige Verbindungsdaten.');
  const profile = String(options.profile || '');
  if (!PROFILES[profile]) throw new Error('Unbekanntes WLAN-Profil.');
  const host = String(options.host || '').trim();
  if (!/^[a-zA-Z0-9.:-]{1,253}$/.test(host)) throw new Error('Ungültige Zieladresse.');
  const port = (value, label) => {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1 || number > 65535) throw new Error(`Ungültiger ${label}.`);
    return number;
  };
  return {
    profile,
    host,
    controlPort: port(options.controlPort, 'Steuerport'),
    videoPort: port(options.videoPort, 'Videoport'),
  };
}

function bindSocket(socket, port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      socket.removeListener('listening', onListening);
      try {
        socket.close();
      } catch {
        // ignore
      }
      reject(error);
    };
    const onListening = () => {
      socket.removeListener('error', onError);
      resolve();
    };
    socket.once('error', onError);
    socket.once('listening', onListening);
    socket.bind(port, '0.0.0.0');
  });
}

function closeSocket(socket) {
  if (!socket) return;
  try {
    socket.close();
  } catch {
    // ignore
  }
}

class DroneUdp {
  constructor(onBatch) {
    this.onBatch = onBatch;
    this.profile = null;
    this.host = '';
    this.controlPort = 0;
    this.videoPort = 0;
    this.target = '';
    this.control = null;
    this.video = null;
    this.running = false;
    this.queue = [];
    this.flushTimer = null;
    this.handshakeTimer = null;
    this.heartbeatTimer = null;
    this.startedAt = 0;
    this.lastHandshakeAt = 0;
  }

  record(dir, channel, localPort, remote, buffer) {
    if (dir === 'sys') {
      this.queue.push({ time: Date.now(), dir: 'sys', channel: 'control', local: '', remote: '', hex: '', length: 0, note: String(remote || '') });
      return;
    }
    this.queue.push({
      time: Date.now(),
      dir,
      channel,
      local: `lokal:${localPort}`,
      remote,
      hex: hexOf(buffer),
      length: buffer.length,
      truncated: buffer.length > MAX_JOURNAL_BYTES,
    });
    if (this.queue.length > 3000) this.queue.splice(0, this.queue.length - 3000);
  }

  startFlush() {
    if (this.flushTimer) return;
    this.flushTimer = setInterval(() => this.flush(), 100);
  }

  flush() {
    if (this.queue.length === 0) return;
    const batch = this.queue.splice(0, this.queue.length);
    try {
      this.onBatch(batch);
    } catch {
      // Der Empfänger kann bereits geschlossen sein.
    }
  }

  async start(rawOptions) {
    const options = normalizeOptions(rawOptions);
    if (this.running) await this.stop();
    const info = PROFILES[options.profile];
    const address = await new Promise((resolve, reject) => {
      dns.lookup(options.host, { family: 4 }, (error, result) => {
        if (error) reject(new Error(`Zieladresse nicht auflösbar: ${options.host}`));
        else resolve(result);
      });
    });

    this.profile = options.profile;
    this.host = options.host;
    this.target = address;
    this.controlPort = options.controlPort;
    this.videoPort = options.videoPort;
    this.running = true;
    this.startedAt = Date.now();
    this.lastHandshakeAt = 0;
    this.queue = [];
    this.startFlush();

    try {
      this.control = dgram.createSocket('udp4');
      await bindSocket(this.control, info.pro ? 7060 : 0);
      this.control.on('error', (error) => this.record('sys', 'control', 0, `Steuerkanal: ${error.message}`));
      this.control.on('message', (message, remote) => {
        if (!this.running || remote.address !== this.target || remote.port !== this.controlPort) return;
        this.record('rx', 'control', this.control.address().port, `${remote.address}:${remote.port}`, message);
      });

      if (info.rcFpv) {
        this.sendRaw(this.control, HEARTBEAT, this.controlPort, 'control');
        this.heartbeatTimer = setInterval(() => {
          if (!this.running || !this.control) return;
          try {
            this.sendRaw(this.control, HEARTBEAT, this.controlPort, 'control');
          } catch (error) {
            this.record('sys', 'control', 0, `Heartbeat fehlgeschlagen: ${error.message}`);
          }
        }, 1000);
      } else {
        this.video = dgram.createSocket('udp4');
        await bindSocket(this.video, info.pro ? 7070 : 0);
        this.video.on('error', (error) => this.record('sys', 'video', 0, `Videokanal: ${error.message}`));
        this.video.on('message', (message, remote) => {
          if (!this.running || remote.address !== this.target || remote.port !== this.videoPort) return;
          this.record('rx', 'video', this.video.address().port, `${remote.address}:${remote.port}`, message);
        });
        if (info.pro) {
          for (let i = 0; i < 3; i++) this.sendRaw(this.video, RCF_HANDSHAKE, this.videoPort, 'video');
        } else {
          this.sendHandshake(info);
          this.handshakeTimer = setInterval(() => {
            if (!this.running || !this.video) return;
            const now = Date.now();
            const opening = now - this.startedAt < 1000;
            if (opening && now - this.lastHandshakeAt >= 150) this.sendHandshake(info);
            else if (info.alt && now - this.lastHandshakeAt >= 1000) this.sendHandshake(info);
          }, 150);
        }
      }
    } catch (error) {
      await this.stop(true);
      throw new Error(error && error.code === 'EADDRINUSE' ? 'Lokaler UDP-Port ist bereits belegt.' : error.message || String(error));
    }

    return {
      localControlPort: this.control.address().port,
      localVideoPort: this.video ? this.video.address().port : null,
    };
  }

  sendHandshake(info) {
    if (!this.video) return;
    this.sendRaw(this.video, info.alt || !info.pro ? VIDEO_START : RCF_HANDSHAKE, this.videoPort, 'video');
    this.lastHandshakeAt = Date.now();
  }

  sendRaw(socket, buffer, port, channel) {
    const localPort = socket.address().port;
    socket.send(buffer, port, this.target, (error) => {
      if (error) this.record('sys', channel, localPort, `Senden fehlgeschlagen: ${error.message}`);
    });
    this.record('tx', channel, localPort, `${this.target}:${port}`, buffer);
  }

  async send(hexText) {
    if (!this.running || !this.control || !this.target) throw new Error('Keine WLAN-Verbindung.');
    const buffer = parseHex(hexText);
    this.sendRaw(this.control, buffer, this.controlPort, 'control');
  }

  async stop(quiet = false) {
    const wasRunning = this.running;
    this.running = false;
    if (this.handshakeTimer) {
      clearInterval(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    const info = this.profile ? PROFILES[this.profile] : null;
    if (wasRunning && !quiet && this.target && info) {
      try {
        if (info.rcFpv && this.control) this.sendRaw(this.control, RCF_EXIT, this.controlPort, 'control');
        else if (!info.rcFpv && !info.pro && this.video) this.sendRaw(this.video, VIDEO_STOP, this.videoPort, 'video');
        // Kurz warten, damit das Abschlusspaket den Socket vor dem Schließen verlässt.
        await new Promise((resolve) => setTimeout(resolve, 80));
      } catch {
        // Beim Trennen darf ein fehlgeschlagenes Abschlusspaket den Abbau nicht blockieren.
      }
    }
    closeSocket(this.video);
    closeSocket(this.control);
    this.video = null;
    this.control = null;
    this.target = '';
    this.profile = null;
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    this.flush();
  }
}

module.exports = { DroneUdp, PROFILES, parseHex, hexOf };
