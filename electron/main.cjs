// KERN Control Deck – Windows-Desktop-Shell (Electron)
// Laedt den gebauten Web-App-Build und erlaubt Web Serial ueber eine eigene
// Portauswahl. Startet mit KERN_SMOKE=1 als Headless-Selbsttest.

const { app, BrowserWindow, dialog, ipcMain, session } = require('electron');
const path = require('node:path');
const { DroneUdp } = require('./droneUdp.cjs');

const isSmoke = process.env.KERN_SMOKE === '1';
let mainWindow = null;
let droneUdp = null;

async function stopDroneUdp() {
  if (!droneUdp) return;
  const current = droneUdp;
  droneUdp = null;
  try {
    await current.stop();
  } catch {
    // Ein geschlossener Link ist kein Fehler.
  }
}

function registerDroneUdp() {
  // Getrennt von der Chameleon-Bridge: eigener UDP-Link mit eigenem Kanal.
  ipcMain.handle('drohnenpilot:start', async (event, options) => {
    await stopDroneUdp();
    const sender = event.sender;
    const link = new DroneUdp((batch) => {
      if (!sender.isDestroyed()) sender.send('drohnenpilot:batch', batch);
    });
    droneUdp = link;
    try {
      return await link.start(options);
    } catch (error) {
      if (droneUdp === link) droneUdp = null;
      throw new Error(error && error.message ? error.message : 'WLAN-Verbindung fehlgeschlagen.');
    }
  });

  ipcMain.handle('drohnenpilot:send', async (_event, hex) => {
    if (!droneUdp) throw new Error('Keine WLAN-Verbindung.');
    await droneUdp.send(hex);
  });

  ipcMain.handle('drohnenpilot:stop', async () => {
    await stopDroneUdp();
  });
}

function configureSerialAccess() {
  const ses = session.defaultSession;

  // Eigene Kennung, damit die App die Desktop-Shell sicher erkennt.
  ses.setUserAgent(`${app.userAgentFallback} KERNDesktop/${app.getVersion()}`);

  ses.setPermissionCheckHandler((_webContents, permission) => {
    return permission === 'serial' || permission === 'clipboard-sanitized-write';
  });

  ses.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'serial' || permission === 'clipboard-sanitized-write');
  });

  ses.setDevicePermissionHandler((details) => details.deviceType === 'serial');

  ses.on('select-serial-port', (event, portList, _webContents, callback) => {
    event.preventDefault();
    if (!portList || portList.length === 0) {
      callback('');
      return;
    }

    const labels = portList.map((port, index) => {
      const name = port.displayName || port.portName || `Port ${index + 1}`;
      const ids = port.vendorId ? ` (VID ${port.vendorId}${port.productId ? ` PID ${port.productId}` : ''})` : '';
      return `${name}${ids}`;
    });

    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: 'question',
      title: 'Seriellen Port wählen',
      message: 'Welche USB-Bridge soll verbunden werden?',
      detail: 'KERN spricht mit der Bridge über USB-Seriell (JSON-Zeilenprotokoll, 115200 Baud).',
      buttons: [...labels, 'Abbrechen'],
      defaultId: 0,
      cancelId: labels.length,
      noLink: true,
    });

    if (choice >= 0 && choice < portList.length) {
      callback(portList[choice].portId);
    } else {
      callback('');
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: '#090c0f',
    title: 'KERN Control Deck',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (!isSmoke) mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // Die App nutzt Hash-Routing. Nur echte Seitensprünge nach außen blockieren.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow.webContents.getURL().split('#')[0];
    if (url.split('#')[0] !== current) event.preventDefault();
  });

  const devUrl = process.env.KERN_DEV_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  return mainWindow;
}

function runSmokeTest(win) {
  win.webContents.once('did-fail-load', (_event, code, description) => {
    console.error('KERN_SMOKE_FAIL_LOAD', code, description);
    app.exit(1);
  });

  win.webContents.once('did-finish-load', async () => {
    try {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const result = await win.webContents.executeJavaScript(`(() => ({
        title: document.title,
        protocol: location.protocol,
        serial: typeof navigator.serial,
        droneUdp: typeof window.kernDroneUdp,
        rootChildren: document.getElementById('root') ? document.getElementById('root').children.length : 0,
        heading: (document.querySelector('.dash-hero h1') || document.querySelector('h1') || {}).textContent || '',
        footer: (document.querySelector('.app-footer') || {}).textContent || ''
      }))()`);
      console.log('KERN_SMOKE_RESULT ' + JSON.stringify(result));
      const ok =
        result.serial === 'object' &&
        result.rootChildren > 0 &&
        /KERN/i.test(result.title) &&
        String(result.heading).trim().length > 0;
      app.exit(ok ? 0 : 1);
    } catch (error) {
      console.error('KERN_SMOKE_ERROR', error);
      app.exit(1);
    }
  });
}

app.whenReady().then(() => {
  configureSerialAccess();
  registerDroneUdp();
  const win = createWindow();
  if (isSmoke) runSmokeTest(win);
});

app.on('before-quit', () => {
  void stopDroneUdp();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
