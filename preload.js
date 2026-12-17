const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // Feature detection
  isElectron: true,

  // ── File Operations ───────────────────────────────────────────

  saveFile: (data, defaultName) =>
    ipcRenderer.invoke('file:save', { data, defaultName }),

  openFile: () =>
    ipcRenderer.invoke('file:open'),

  saveCollectionKit: () => ipcRenderer.invoke('file:collection-kit'),

  openFolder: () =>
    ipcRenderer.invoke('file:open-folder'),

  exportFile: (data, defaultName, filters) =>
    ipcRenderer.invoke('file:export', { data, defaultName, filters }),

  // ── AWS CLI ───────────────────────────────────────────────────

  checkCli: () =>
    ipcRenderer.invoke('aws:check-cli'),

  scanProfiles: () => ipcRenderer.invoke('aws:profiles'),
  checkScanIdentity: input => ipcRenderer.invoke('aws:identity', input),
  discardScanIdentity: () => ipcRenderer.send('aws:identity:discard'),
  scanAWS: ({profile, region}) =>
    ipcRenderer.invoke('aws:scan', {profile, region, guided:true}),

  abortScan: () =>
    ipcRenderer.send('aws:scan:abort'),

  // ── Event Listeners (return unsubscribe function) ─────────────

  onScanProgress: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('aws:scan:progress', handler);
    return () => ipcRenderer.removeListener('aws:scan:progress', handler);
  },

  onScanComplete: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('aws:scan:complete', handler);
    return () => ipcRenderer.removeListener('aws:scan:complete', handler);
  },

  onScanError: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('aws:scan:error', handler);
    return () => ipcRenderer.removeListener('aws:scan:error', handler);
  },

  onUpdateAvailable: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('update:available', handler);
    return () => ipcRenderer.removeListener('update:available', handler);
  },

  onUpdateDownloadProgress: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('update:download-progress', handler);
    return () => ipcRenderer.removeListener('update:download-progress', handler);
  },

  onUpdateDownloaded: (callback) => {
    const handler = (_event) => callback();
    ipcRenderer.on('update:downloaded', handler);
    return () => ipcRenderer.removeListener('update:downloaded', handler);
  },

  onUpdateError: (callback) => {
    const handler = (_event, msg) => callback(msg);
    ipcRenderer.on('update:error', handler);
    return () => ipcRenderer.removeListener('update:error', handler);
  },

  downloadUpdate: () => ipcRenderer.send('update:download'),
  installUpdate: () => ipcRenderer.send('update:install'),

  // Menu triggers (main process → renderer)
  onMenuSave: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('menu:save', handler);
    return () => ipcRenderer.removeListener('menu:save', handler);
  },

  onMenuOpen: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('menu:open', handler);
    return () => ipcRenderer.removeListener('menu:open', handler);
  },

  onMenuScanAWS: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('menu:scan-aws', handler);
    return () => ipcRenderer.removeListener('menu:scan-aws', handler);
  },

  onMenuToggleTheme: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('menu:toggle-theme', handler);
    return () => ipcRenderer.removeListener('menu:toggle-theme', handler);
  },

  onFileOpened: (callback) => {
    const handler = (_event, content) => callback(content);
    ipcRenderer.on('file:opened', handler);
    return () => ipcRenderer.removeListener('file:opened', handler);
  }
});
