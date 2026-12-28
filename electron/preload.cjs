// Brücke zwischen der KERN-Oberfläche und dem lokalen UDP-Link in electron/main.cjs.
// Nur für die getrennte DrohnenPilot-WLAN-Verbindung. Keine Chameleon-Bridge.

const { contextBridge, ipcRenderer } = require('electron');

let batchListener = null;

contextBridge.exposeInMainWorld('kernDroneUdp', {
  start: (options) => ipcRenderer.invoke('drohnenpilot:start', options),
  send: (hex) => ipcRenderer.invoke('drohnenpilot:send', hex),
  stop: () => ipcRenderer.invoke('drohnenpilot:stop'),
  onBatch: (callback) => {
    if (batchListener) ipcRenderer.removeListener('drohnenpilot:batch', batchListener);
    batchListener = (_event, batch) => callback(batch);
    ipcRenderer.on('drohnenpilot:batch', batchListener);
  },
  offBatch: () => {
    if (batchListener) ipcRenderer.removeListener('drohnenpilot:batch', batchListener);
    batchListener = null;
  },
});
