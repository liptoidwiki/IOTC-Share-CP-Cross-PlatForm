const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('iotc', {
  initial: () => ipcRenderer.invoke('app:initial'),
  pickFiles: () => ipcRenderer.invoke('files:pick'),
  pickFolder: () => ipcRenderer.invoke('folder:pick'),
  sendFiles: (paths, ips, pin) => ipcRenderer.invoke('send:files', paths, ips, pin),
  addDevice: (ip, name) => ipcRenderer.invoke('device:add', ip, name),
  removeDevice: ip => ipcRenderer.invoke('device:remove', ip),
  blockDevice: (ip, blocked) => ipcRenderer.invoke('device:block', ip, blocked),
  saveSettings: patch => ipcRenderer.invoke('settings:save', patch),
  setPin: pin => ipcRenderer.invoke('pairing:set', pin),
  chooseFolder: () => ipcRenderer.invoke('settings:choose-folder'),
  openFolder: p => ipcRenderer.invoke('folder:open', p),
  exportHistory: () => ipcRenderer.invoke('history:export'),
  onEvent: fn => ipcRenderer.on('engine:event', (_, e) => fn(e))
});
