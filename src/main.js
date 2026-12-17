const { app, BrowserWindow, ipcMain, dialog, Notification, shell } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { ShareEngine } = require('./share-engine');

let win, engine;
const appDataDir = () => path.join(app.getPath('appData'), 'IOTC_Share');
const settingsPath = () => path.join(appDataDir(), 'data.log');
const historyPath = () => path.join(appDataDir(), 'history.json');

const { toCsv } = require('./csv-utils');

function loadHistory() { try { const rows=JSON.parse(fs.readFileSync(historyPath(),'utf8')); return Array.isArray(rows)?rows.slice(-2000):[]; } catch { return []; } }
function saveHistory(rows) { fs.mkdirSync(appDataDir(),{recursive:true}); const tmp=historyPath()+'.tmp'; fs.writeFileSync(tmp,JSON.stringify(rows.slice(-2000),null,2)); fs.renameSync(tmp,historyPath()); }

function loadSettings() {
  try { return JSON.parse(fs.readFileSync(settingsPath(), 'utf8')); } catch {}
  return {
    PeerIps: [], DeviceNames: {}, NotificationsEnabled: true,
    ReceiveFolder: path.join(app.getPath('desktop'), 'IOTC Share'),
    DeviceReceiveFolders: {}, Port: 5050, MaxFileSizeMb: 2048,
    MaxParallelTransfers: 2, AskEveryTime: true, AutoAcceptTrusted: false,
    TrustedIps: [], OutgoingTrustedIps: [], BlockedIpHashes: [],
    PairingKeyVerifier: '', PairingSaltBase64: '', AllowedExtensions: [],
    RequestTimeoutSeconds: 120, SocketTimeoutSeconds: 180, DarkMode: false, CompressionLevel: 0,
    TransferLimitMbps: 0, Language: 'Arabic'
  };
}
function saveSettings() {
  fs.mkdirSync(appDataDir(), { recursive: true });
  const tmp = settingsPath() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(engine.settings, null, 2));
  fs.renameSync(tmp, settingsPath());
}
function notify(title, body) {
  if (engine?.settings.NotificationsEnabled && Notification.isSupported())
    new Notification({ title, body }).show();
}
function createWindow() {
  win = new BrowserWindow({
    width: 1120, height: 760, minWidth: 850, minHeight: 600,
    backgroundColor: '#101722',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('closed', () => { win = null; });
}
app.whenReady().then(async () => {
  engine = new ShareEngine(loadSettings(), {
    onHistory: rows => { try { saveHistory(rows); } catch (e) { console.error('History save failed:', e); } },
    onSettingsChanged: () => { try { saveSettings(); } catch (e) { console.error('Settings save failed:', e); } },
    onEvent: e => { if (win) win.webContents.send('engine:event', e); },
    onIncoming: async request => {
      if (!win) return 0;
      const result = await win.webContents.executeJavaScript(
        `window.iotcAskIncoming(${JSON.stringify(request).replace(/</g, '\\u003c')})`
      );
      return result === 'trust' ? 2 : result === 'accept' ? 1 : 0;
    },
    onNotify: notify
  });
  engine.history = loadHistory();
  await engine.start();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
let isQuitting = false;
app.on('before-quit', event => {
  if (isQuitting || !engine) return;
  event.preventDefault();
  isQuitting = true;
  engine.stop().finally(() => app.exit(0));
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

ipcMain.handle('app:initial', () => ({
  settings: engine.settings,
  devices: engine.getDevices(),
  history: engine.history.slice(-100).reverse(),
  localIps: Object.values(os.networkInterfaces()).flat().filter(x => x && !x.internal && x.family === 'IPv4').map(x => x.address)
}));
ipcMain.handle('files:pick', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('folder:pick', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('send:files', async (_, paths, ips, pin) => engine.sendFiles(paths, ips, pin));
ipcMain.handle('device:add', async (_, ip, name) => { engine.addDevice(ip, name); saveSettings(); return engine.getDevices(); });
ipcMain.handle('device:remove', async (_, ip) => { engine.removeDevice(ip); saveSettings(); return engine.getDevices(); });
ipcMain.handle('device:block', async (_, ip, blocked) => { engine.setBlocked(ip, blocked); saveSettings(); return engine.getDevices(); });
ipcMain.handle('settings:save', async (_, patch) => {
  const next = { ...patch };
  if (next.Port !== undefined && (!Number.isInteger(Number(next.Port)) || Number(next.Port) < 1024 || Number(next.Port) > 65535)) throw new Error('المنفذ يجب أن يكون بين 1024 و65535');
  if (next.ReceiveFolder !== undefined && (typeof next.ReceiveFolder !== 'string' || !next.ReceiveFolder.trim())) throw new Error('مجلد الاستلام غير صالح');
  if (next.RequestTimeoutSeconds !== undefined && (!Number.isInteger(Number(next.RequestTimeoutSeconds)) || Number(next.RequestTimeoutSeconds) < 5 || Number(next.RequestTimeoutSeconds) > 600)) throw new Error('مهلة الموافقة يجب أن تكون بين 5 و600 ثانية');
  if (next.RequestTimeoutSeconds !== undefined) next.RequestTimeoutSeconds = Number(next.RequestTimeoutSeconds);
  if (next.Port !== undefined) next.Port = Number(next.Port);
  Object.assign(engine.settings, next); saveSettings(); await engine.restart(); return engine.settings;
});
ipcMain.handle('pairing:set', async (_, pin) => { engine.setPairingPin(pin); saveSettings(); return true; });
ipcMain.handle('folder:open', async (_, p) => shell.openPath(p));
ipcMain.handle('settings:choose-folder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('history:export', async () => {
  const result = await dialog.showSaveDialog(win, {
    title: 'تصدير سجل النقل',
    defaultPath: 'IOTC-Share-History.csv',
    filters: [{ name: 'CSV', extensions: ['csv'] }]
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  const columns = ['time','direction','name','size','ip','status','error'];
  const csv = toCsv(columns, engine.history);
  fs.writeFileSync(result.filePath, csv, 'utf8');
  return { canceled: false, filePath: result.filePath };
});
