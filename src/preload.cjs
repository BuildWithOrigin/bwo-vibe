const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('bwo', {
  call: async (name, ...args) => {
    const r = await ipcRenderer.invoke('call', name, args);
    if (r.error) throw new Error(r.error);
    return r.value;
  },
  on: (fn) => ipcRenderer.on('event', (_e, type, payload) => fn(type, payload)),
  pathOf: (file) => webUtils.getPathForFile(file),
});
