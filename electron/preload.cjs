const { contextBridge, ipcRenderer, webUtils } = require('electron')

contextBridge.exposeInMainWorld('pdfCrossProbeDesktop', {
  isDesktop: true,
  isAutomatedTest: process.env.PDF_CROSS_PROBE_MOCK_REGISTRY === '1',
  getCacheBudget: () => ipcRenderer.invoke('desktop:cache-budget'),
  openNewWindow: () => ipcRenderer.invoke('desktop:new-window'),
  getUpdateStatus: () => ipcRenderer.invoke('desktop:update-status'),
  checkForUpdates: manual => ipcRenderer.invoke('desktop:update-check', manual === true),
  downloadUpdate: () => ipcRenderer.invoke('desktop:update-download'),
  cancelUpdate: () => ipcRenderer.invoke('desktop:update-cancel'),
  installUpdate: () => ipcRenderer.invoke('desktop:update-install'),
  openUpdatePage: target => target === undefined ? ipcRenderer.invoke('desktop:update-page') : ipcRenderer.invoke('desktop:update-page', target),
  onUpdateStatus: callback => {
    const listener = (_event, value) => callback(value)
    ipcRenderer.on('desktop:update-state', listener)
    return () => ipcRenderer.removeListener('desktop:update-state', listener)
  },
  consumeLaunchQueue: () => ipcRenderer.invoke('desktop:consume-launch-queue'),
  ackLaunchDelivery: (deliveryId, outcome) => ipcRenderer.invoke('desktop:ack-launch-delivery', deliveryId, outcome),
  onLaunchFiles: callback => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('desktop:launch-files', listener)
    return () => ipcRenderer.removeListener('desktop:launch-files', listener)
  },
  reportWorkspaceState: slots => ipcRenderer.invoke('desktop:report-workspace', slots),
  getExternalOpenRequest: () => ipcRenderer.invoke('desktop:get-external-open'),
  resolveExternalOpen: decision => ipcRenderer.invoke('desktop:resolve-external-open', decision),
  onExternalOpenRequest: callback => {
    const listener = (_event, request) => callback(request)
    ipcRenderer.on('desktop:external-open-request', listener)
    return () => ipcRenderer.removeListener('desktop:external-open-request', listener)
  },
  getShellStatus: () => ipcRenderer.invoke('desktop:get-shell-status'),
  setShellIntegration: value => ipcRenderer.invoke(
    'desktop:set-shell-integration',
    typeof value === 'boolean'
      ? value
      : {
          ...(typeof value?.contextMenu === 'boolean' ? { contextMenu: value.contextMenu } : {}),
          ...(typeof value?.pdfAssociation === 'boolean' ? { pdfAssociation: value.pdfAssociation } : {}),
          ...(typeof value?.win11ClassicMenu === 'boolean' ? { win11ClassicMenu: value.win11ClassicMenu } : {}),
        },
  ),
  openDefaultApps: () => ipcRenderer.invoke('desktop:open-default-apps'),
  restartExplorer: () => ipcRenderer.invoke('desktop:restart-explorer'),
  openToolWindow: toolId => ipcRenderer.invoke('desktop:open-tool-window', toolId),
  registerProjectPdf: (file, sha256) => {
    const filename = webUtils.getPathForFile(file)
    return filename ? ipcRenderer.invoke('desktop:project-register-pdf', filename, sha256) : null
  },
  listProjects: () => ipcRenderer.invoke('desktop:project-list'),
  deleteProject: id => ipcRenderer.invoke('desktop:project-delete', id),
  saveProject: value => ipcRenderer.invoke('desktop:project-save', value),
  openProject: (id, relink) => ipcRenderer.invoke('desktop:project-open', id, relink),
  selectProjectFile: kind => ipcRenderer.invoke('desktop:project-select-file', kind),
  openProjectBom: token => ipcRenderer.invoke('desktop:project-open-bom', token),
  readProjectBom: () => ipcRenderer.invoke('desktop:project-read-bom'),
  ackProjectFlush: (token, result) => ipcRenderer.invoke('desktop:project-flush-ack', token, result),
  onProjectFlush: callback => {
    const listener = (_event, token) => callback(token)
    ipcRenderer.on('desktop:project-flush', listener)
    return () => ipcRenderer.removeListener('desktop:project-flush', listener)
  },
  focusSession: sessionId => ipcRenderer.invoke('desktop:focus-session', sessionId),
  getPrinters: () => ipcRenderer.invoke('desktop:get-printers'),
  previewPrintPdf: options => ipcRenderer.invoke('desktop:print-preview-pdf', options),
  print: options => ipcRenderer.invoke('desktop:print', options),
  getAccentColor: () => ipcRenderer.invoke('desktop:accent-color'),
  onAccentColorChange: callback => {
    const listener = (_event, color) => callback(color)
    ipcRenderer.on('desktop:accent-color-changed', listener)
    return () => ipcRenderer.removeListener('desktop:accent-color-changed', listener)
  },
})
