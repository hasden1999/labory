const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronDesktop', {
  isDesktop: true,
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),
  printDocument: (url, printOptions) => ipcRenderer.invoke('print-document', { url, printOptions }),
  getPrinters: () => ipcRenderer.invoke('get-printers'),
  inspectPrinter: (params) => ipcRenderer.invoke('printer:inspect', params || {}),
  openPrinterSettings: (params) => ipcRenderer.invoke('printer:open-settings', params || {}),
  openCashDrawer: (params) => ipcRenderer.invoke('pos:open-cash-drawer', params || {}),
  generateReportImage: (params) => ipcRenderer.invoke('report:generate-image', params),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  openExternal: (url) => ipcRenderer.send('open-external', url),
  notifyUiReady: () => ipcRenderer.send('window:ui-ready'),
  setThemePreference: (theme) => ipcRenderer.send('window:theme-changed', theme),
  exitApp: () => ipcRenderer.send('app-exit'),
  retryServer: () => ipcRenderer.send('server:retry-now'),
  readClipboardText: () => ipcRenderer.invoke('clipboard:read-text'),
  writeClipboardImage: (base64Data) => ipcRenderer.invoke('clipboard:write-image', { base64Data }),
  shareToWhatsApp: (params) => ipcRenderer.invoke('whatsapp:share-direct', params),
  updater: {
    getState: () => ipcRenderer.invoke('updater:get-state'),
    check: () => ipcRenderer.invoke('updater:check'),
    download: () => ipcRenderer.invoke('updater:download'),
    quitAndInstall: () => ipcRenderer.invoke('updater:quit-and-install'),
    resetLoopLock: () => ipcRenderer.invoke('updater:reset-loop-lock'),
    getChannel: () => ipcRenderer.invoke('updater:get-channel'),
    setChannel: (channel) => ipcRenderer.invoke('updater:set-channel', channel),
    onStateChange: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('updater:state-changed', listener);
      return () => ipcRenderer.removeListener('updater:state-changed', listener);
    },
  },
  recovery: {
    listPreUpdate: () => ipcRenderer.invoke('backup:list-pre-update'),
    restorePreUpdate: (snapshotId) => ipcRenderer.invoke('backup:restore-pre-update', { snapshotId }),
    onProgress: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('recovery:restore-progress', listener);
      return () => ipcRenderer.removeListener('recovery:restore-progress', listener);
    },
  },
  diagnostics: {
    exportBundle: () => ipcRenderer.invoke('diagnostics:export-bundle'),
  },
  autostart: {
    getStatus: () => ipcRenderer.invoke('autostart:get-status'),
    setEnabled: (enabled) => ipcRenderer.invoke('autostart:set-enabled', { enabled: Boolean(enabled) }),
  },
  firewall: {
    getStatus: () => ipcRenderer.invoke('firewall:get-status'),
    repairNow: () => ipcRenderer.invoke('firewall:repair-now'),
  },
  lanClient: {
    getState: () => ipcRenderer.invoke('lan-client:get-state'),
    scanServers: (options) => ipcRenderer.invoke('lan-client:scan-servers', options || {}),
    connectServer: (payload) => ipcRenderer.invoke('lan-client:connect-server', payload || {}),
    openSetup: () => ipcRenderer.invoke('lan-client:open-setup'),
    setAutostart: (enabled) => ipcRenderer.invoke('lan-client:set-autostart', { enabled: Boolean(enabled) }),
  },
});

