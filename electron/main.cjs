const { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell, systemPreferences } = require('electron')
const { execFile, spawn } = require('node:child_process')
const fs = require('node:fs')
const fsPromises = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { promisify } = require('node:util')
const { createHash, randomUUID } = require('node:crypto')
const { createMemoryPolicy, sampleSystemMemoryKB } = require('./memory-budget.cjs')
const { createProjectStore, validateProjectPayload, readReference, checkPath } = require('./review-projects.cjs')

const execFileAsync = promisify(execFile)
const maxExternalPdfBytes = 512 * 1024 * 1024
const releaseTagBase = 'https://github.com/Tony9193/pdf-cross-probe/releases/tag/v'

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, codeCache: true,
} }])

const origin = 'app://viewer'
const windowIcon = path.join(app.getAppPath(), 'dist', 'app-icon.png')
const progId = 'PDFCrossProbe.Document'
const contentTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm',
  '.json': 'application/json', '.bcmap': 'application/octet-stream', '.ttf': 'font/ttf', '.pfb': 'application/octet-stream' }
const csp = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
let closing = false
let updateCleanupComplete = false
let lastFocusedMainWindow
let updater
let projectStore
let nextWorkspaceNumber = 1
const mainWindows = new Map()
const windowOwners = new Map()
const toolWindows = new Map()
const activePrintJobs = new Set()
const toolSpecs = new Map([
  ['bom_compare', { title: 'BOM 双文件比对工具', width: 1260, height: 860 }],
  ['bom_check', { title: 'BOM 位号 / 用量体检工具', width: 1180, height: 840 }],
  ['resistor_divider', { title: '分压电阻 & Buck / LDO 反馈配比计算器', width: 1140, height: 840 }],
  ['resistor_color', { title: '电阻色环计算器', width: 760, height: 640 }],
  ['pcb_trace_via', { title: 'PCB 走线宽度 / 过孔载流与压降速算器', width: 1080, height: 800 }],
  ['smd_rc_calc', { title: '贴片阻容丝印解码 & RC 滤波速算', width: 1060, height: 780 }],
  ['peripheral_thermal', { title: 'I2C 上拉 / LED 限流 / LDO 热阻温升速算', width: 1080, height: 800 }],
])
const externalOpenQueue = []
const pendingLaunchDeliveries = new Map()
let activeExternalOpen = null
let appReady = false
const earlyOpenFiles = []

function emptySlots() {
  return [
    { status: 'empty', id: '', name: '' },
    { status: 'empty', id: '', name: '' },
  ]
}

function parseLaunchArgv(argv, cwd = process.cwd()) {
  let targetSlot = null
  const files = []
  for (const raw of argv) {
    if (!raw || typeof raw !== 'string') continue
    if (raw === '--slot=0' || raw === '--slot=a' || raw === '--slot=A') { targetSlot = 0; continue }
    if (raw === '--slot=1' || raw === '--slot=b' || raw === '--slot=B') { targetSlot = 1; continue }
    if (raw.startsWith('-')) continue
    const cleaned = raw.replace(/^"+|"+$/g, '')
    if (!cleaned.toLowerCase().endsWith('.pdf')) continue
    const resolved = path.resolve(cwd, cleaned)
    files.push(resolved)
  }
  return { targetSlot, files }
}

function deliverPayloadToWindow(target, payload, focusWindow = true) {
  if (!target || target.isDestroyed()) target = createMainWindow()
  const context = mainWindows.get(target)
  if (!context) return
  if (context.ready) target.webContents.send('desktop:launch-files', payload)
  else context.queue.push(payload)
  if (focusWindow) {
    if (target.isMinimized()) target.restore()
    target.focus()
    lastFocusedMainWindow = target
  }
}

function pickHostMainWindow(preferred = lastFocusedMainWindow) {
  if (preferred && !preferred.isDestroyed() && mainWindows.get(preferred) && !mainWindows.get(preferred).closing) return preferred
  for (const [window, context] of mainWindows.entries()) {
    if (!window.isDestroyed() && !context.closing) return window
  }
  return createMainWindow()
}

function listWorkspaceSummaries(hostWindow) {
  const summaries = []
  for (const [window, context] of mainWindows.entries()) {
    if (window.isDestroyed() || context.closing) continue
    summaries.push({
      sessionId: context.sessionId,
      workspaceNumber: context.workspaceNumber,
      isCurrent: window === hostWindow,
      separated: [...context.children].some(child => !child.isDestroyed()),
      slots: context.slots.map(slot => ({ status: slot.status, id: slot.id, name: slot.name })),
    })
  }
  return summaries
}

function buildExternalOpenView(request = activeExternalOpen) {
  if (!request || !request.ready || !request.hostWindow || request.hostWindow.isDestroyed()) return null
  const pendingCount = externalOpenQueue.filter(item => item !== request).length
  return {
    requestId: request.requestId,
    token: request.token,
    files: request.files.map(item => ({ name: item.name })),
    preferredSlot: request.preferredSlot,
    paired: request.paired,
    queueRemaining: pendingCount,
    workspaces: listWorkspaceSummaries(request.hostWindow),
  }
}

function sendExternalOpenView(window = activeExternalOpen?.hostWindow) {
  if (!window || window.isDestroyed()) return
  const context = mainWindows.get(window)
  if (!context || !context.ready || context.closing) return
  const payload = activeExternalOpen?.hostWindow === window ? buildExternalOpenView(activeExternalOpen) : null
  window.webContents.send('desktop:external-open-request', payload)
}

function failDeliveriesForWindow(window) {
  for (const [deliveryId, entry] of pendingLaunchDeliveries.entries()) {
    if (entry.targetWindow !== window) continue
    pendingLaunchDeliveries.delete(deliveryId)
    entry.resolve('target-closed')
  }
}

function commitLaunchToWindow(targetWindow, payload) {
  if (!targetWindow || targetWindow.isDestroyed() || mainWindows.get(targetWindow)?.closing) {
    return Promise.resolve('target-closed')
  }
  const context = mainWindows.get(targetWindow)
  if (!context) return Promise.resolve('target-closed')
  if (!context.ready) {
    deliverPayloadToWindow(targetWindow, payload, true)
    return Promise.resolve('accepted')
  }
  const deliveryId = randomUUID()
  return new Promise(resolve => {
    pendingLaunchDeliveries.set(deliveryId, { targetWindow, resolve })
    if (targetWindow.isMinimized()) targetWindow.restore()
    targetWindow.focus()
    lastFocusedMainWindow = targetWindow
    targetWindow.webContents.send('desktop:launch-files', { ...payload, deliveryId })
  })
}

function pumpExternalOpenQueue(preferredHost = lastFocusedMainWindow) {
  if (closing || updater?.getStatus().phase === 'installing') return
  if (activeExternalOpen) {
    if (!activeExternalOpen.hostWindow || activeExternalOpen.hostWindow.isDestroyed() || mainWindows.get(activeExternalOpen.hostWindow)?.closing) {
      if (mainWindows.size === 0) {
        externalOpenQueue.length = 0
        activeExternalOpen = null
        return
      }
      activeExternalOpen.hostWindow = pickHostMainWindow(preferredHost)
      if (activeExternalOpen.committing) return
      activeExternalOpen.token = randomUUID()
      activeExternalOpen.processing = false
      if (activeExternalOpen.ready) {
        if (activeExternalOpen.hostWindow.isMinimized()) activeExternalOpen.hostWindow.restore()
        activeExternalOpen.hostWindow.focus()
        sendExternalOpenView(activeExternalOpen.hostWindow)
      }
    } else if (activeExternalOpen.ready && !activeExternalOpen.committing) {
      sendExternalOpenView(activeExternalOpen.hostWindow)
    }
    return
  }
  while (externalOpenQueue.length > 0) {
    const candidate = externalOpenQueue[0]
    if (!candidate.checked) return
    if (candidate.error) {
      externalOpenQueue.shift()
      const target = pickHostMainWindow(candidate.preferredHost ?? preferredHost)
      deliverPayloadToWindow(target, { targetSlot: null, files: [], error: candidate.error }, true)
      continue
    }
    activeExternalOpen = candidate
    activeExternalOpen.hostWindow = pickHostMainWindow(candidate.preferredHost ?? preferredHost)
    activeExternalOpen.token = randomUUID()
    activeExternalOpen.ready = true
    activeExternalOpen.processing = false
    activeExternalOpen.committing = false
    if (activeExternalOpen.hostWindow.isMinimized()) activeExternalOpen.hostWindow.restore()
    activeExternalOpen.hostWindow.focus()
    lastFocusedMainWindow = activeExternalOpen.hostWindow
    sendExternalOpenView(activeExternalOpen.hostWindow)
    return
  }
}

async function checkReadablePdf(filePath) {
  let handle
  try {
    handle = await fsPromises.open(filePath, 'r')
    const stat = await handle.stat()
    if (!stat.isFile()) return { ok: false, error: '无法读取指定 PDF 文件' }
    let limit = maxExternalPdfBytes
    try {
      const info = await sampleSystemMemoryKB()
      if (info?.free > 0) limit = Math.min(limit, Math.max(64 * 1024 * 1024, Math.floor((info.free * 1024) / 4)))
    } catch {}
    if (stat.size > limit) return { ok: false, error: 'PDF 文件过大，超出可安全加载的内存上限' }
    return { ok: true, size: stat.size }
  } catch {
    return { ok: false, error: '无法读取指定 PDF 文件' }
  } finally {
    await handle?.close().catch(() => {})
  }
}

async function enqueueLaunchFiles(argv, cwd = process.cwd(), preferredHost = lastFocusedMainWindow) {
  const { targetSlot, files } = parseLaunchArgv(argv, cwd)
  if (!files.length) return
  const bounded = files.slice(0, 20)
  const descriptors = bounded.length === 2 && targetSlot === null
    ? [{
        requestId: randomUUID(),
        token: '',
        files: bounded.map(filePath => ({ path: filePath, name: path.basename(filePath) })),
        preferredSlot: null,
        paired: true,
        checked: false,
        ready: false,
        processing: false,
        committing: false,
        error: '',
        preferredHost,
        hostWindow: null,
      }]
    : bounded.map(filePath => ({
        requestId: randomUUID(),
        token: '',
        files: [{ path: filePath, name: path.basename(filePath) }],
        preferredSlot: targetSlot,
        paired: false,
        checked: false,
        ready: false,
        processing: false,
        committing: false,
        error: '',
        preferredHost,
        hostWindow: null,
      }))
  externalOpenQueue.push(...descriptors)
  for (const descriptor of descriptors) {
    const checks = await Promise.all(descriptor.files.map(item => checkReadablePdf(item.path)))
    const failed = checks.find(item => !item.ok)
    if (failed) descriptor.error = failed.error
    descriptor.checked = true
    pumpExternalOpenQueue(preferredHost)
  }
}

function launchCommandPrefix() {
  if (app.isPackaged) return `"${process.execPath}"`
  return `"${process.execPath}" "${path.resolve(app.getAppPath())}"`
}

function desktopQuote(arg) {
  return `"${String(arg).replace(/[\\"$`]/g, '\\$&')}"`
}

function linuxDesktopExecPrefix() {
  if (app.isPackaged) return desktopQuote(process.execPath)
  return `${desktopQuote(process.execPath)} ${desktopQuote(path.resolve(app.getAppPath()))}`
}

function linuxDesktopFilePath() {
  const dataHome = process.env.XDG_DATA_HOME && path.isAbsolute(process.env.XDG_DATA_HOME)
    ? process.env.XDG_DATA_HOME
    : path.join(os.homedir(), '.local', 'share')
  return path.join(dataHome, 'applications', 'pdf-cross-probe.desktop')
}

const win11ClassicMenuKey = 'HKCU\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}'

function isWindows11Host() {
  if (process.platform !== 'win32') return false
  const build = Number(os.release().split('.')[2] ?? 0)
  return Number.isFinite(build) && build >= 22000
}

async function queryRegValue(key, valueName = '') {
  try {
    const args = ['query', key]
    if (valueName === '') args.push('/ve')
    else args.push('/v', valueName)
    const { stdout } = await execFileAsync('reg.exe', args, { windowsHide: true })
    return { exists: true, stdout }
  } catch {
    return { exists: false, stdout: '' }
  }
}

async function queryShellIntegration() {
  const platform = process.platform
  if (platform !== 'win32' && platform !== 'linux') {
    return {
      supported: false,
      enabled: false,
      contextMenu: false,
      pdfAssociation: false,
      win11ClassicMenu: false,
      isWindows11: false,
      executablePath: process.execPath,
      platform,
    }
  }
  if (process.env.PDF_CROSS_PROBE_MOCK_REGISTRY === '1') {
    const fallback = globalThis.__mockShellEnabled === true
    const state = globalThis.__mockShellState ?? {
      contextMenu: fallback,
      pdfAssociation: fallback,
      win11ClassicMenu: false,
    }
    const contextMenu = Boolean(state.contextMenu)
    const pdfAssociation = Boolean(state.pdfAssociation)
    return {
      supported: true,
      enabled: contextMenu || pdfAssociation,
      contextMenu,
      pdfAssociation,
      win11ClassicMenu: Boolean(state.win11ClassicMenu),
      isWindows11: platform === 'win32',
      executablePath: process.execPath,
      platform,
    }
  }
  if (platform === 'linux') {
    try {
      const content = await fsPromises.readFile(linuxDesktopFilePath(), 'utf8')
      const enabled = content.includes(linuxDesktopExecPrefix())
      const pdfAssociation = enabled && content.includes('MimeType=application/pdf;')
      return {
        supported: true,
        enabled,
        contextMenu: enabled,
        pdfAssociation,
        win11ClassicMenu: false,
        isWindows11: false,
        executablePath: process.execPath,
        platform,
      }
    } catch {
      return {
        supported: true,
        enabled: false,
        contextMenu: false,
        pdfAssociation: false,
        win11ClassicMenu: false,
        isWindows11: false,
        executablePath: process.execPath,
        platform,
      }
    }
  }
  const expectedPrefix = launchCommandPrefix().toLowerCase()
  const [menuQuery, assocQuery, openWithQuery, win11Query] = await Promise.all([
    queryRegValue('HKCU\\Software\\Classes\\SystemFileAssociations\\.pdf\\shell\\PDFCrossProbe.Open\\command', ''),
    queryRegValue(`HKCU\\Software\\Classes\\${progId}\\shell\\open\\command`, ''),
    queryRegValue('HKCU\\Software\\Classes\\.pdf\\OpenWithProgids', progId),
    queryRegValue(`${win11ClassicMenuKey}\\InprocServer32`, ''),
  ])
  const contextMenu = menuQuery.exists && menuQuery.stdout.toLowerCase().includes(expectedPrefix)
  const pdfAssociation = assocQuery.exists && assocQuery.stdout.toLowerCase().includes(expectedPrefix) && openWithQuery.exists
  return {
    supported: true,
    enabled: contextMenu || pdfAssociation,
    contextMenu,
    pdfAssociation,
    win11ClassicMenu: win11Query.exists,
    isWindows11: isWindows11Host(),
    executablePath: process.execPath,
    platform,
  }
}

function normalizeShellPatch(input) {
  if (typeof input === 'boolean') {
    return { contextMenu: input, pdfAssociation: input }
  }
  if (input && typeof input === 'object') {
    return {
      ...(typeof input.contextMenu === 'boolean' ? { contextMenu: input.contextMenu } : {}),
      ...(typeof input.pdfAssociation === 'boolean' ? { pdfAssociation: input.pdfAssociation } : {}),
      ...(typeof input.win11ClassicMenu === 'boolean' ? { win11ClassicMenu: input.win11ClassicMenu } : {}),
    }
  }
  return { contextMenu: Boolean(input), pdfAssociation: Boolean(input) }
}

async function updateShellIntegration(input) {
  const platform = process.platform
  if (platform !== 'win32' && platform !== 'linux') {
    return queryShellIntegration()
  }
  const patch = normalizeShellPatch(input)
  if (process.env.PDF_CROSS_PROBE_MOCK_REGISTRY === '1') {
    const fallback = globalThis.__mockShellEnabled === true
    const current = globalThis.__mockShellState ?? {
      contextMenu: fallback,
      pdfAssociation: fallback,
      win11ClassicMenu: false,
    }
    const next = {
      contextMenu: typeof patch.contextMenu === 'boolean' ? patch.contextMenu : Boolean(current.contextMenu),
      pdfAssociation: typeof patch.pdfAssociation === 'boolean' ? patch.pdfAssociation : Boolean(current.pdfAssociation),
      win11ClassicMenu: typeof patch.win11ClassicMenu === 'boolean' ? patch.win11ClassicMenu : Boolean(current.win11ClassicMenu),
    }
    globalThis.__mockShellState = next
    globalThis.__mockShellEnabled = Boolean(next.contextMenu || next.pdfAssociation)
    return queryShellIntegration()
  }
  const current = await queryShellIntegration()
  const nextContextMenu = typeof patch.contextMenu === 'boolean' ? patch.contextMenu : current.contextMenu
  const nextPdfAssociation = typeof patch.pdfAssociation === 'boolean' ? patch.pdfAssociation : current.pdfAssociation

  if (platform === 'linux') {
    const desktopFile = linuxDesktopFilePath()
    const appsDir = path.dirname(desktopFile)
    if (nextContextMenu || nextPdfAssociation) {
      const execPrefix = linuxDesktopExecPrefix()
      const iconPath = app.isPackaged ? path.join(path.dirname(process.execPath), 'app-icon.png') : windowIcon
      const entry = [
        '[Desktop Entry]',
        'Type=Application',
        'Version=1.0',
        'Name=PDF Cross Probe',
        'Name[zh_CN]=PDF 联动查看器',
        'Comment=Offline linked PDF viewer for hardware schematic and PCB review',
        'Comment[zh_CN]=离线双栏原理图与 PCB 位号联动查看器',
        `Exec=${execPrefix} %f`,
        `Icon=${iconPath.replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll('\r', '\\r')}`,
        'Terminal=false',
        'Categories=Development;Engineering;Viewer;',
        ...(nextPdfAssociation ? ['MimeType=application/pdf;'] : []),
        'Actions=OpenA;OpenB;',
        '',
        '[Desktop Action OpenA]',
        'Name=Open as Drawing A',
        'Name[zh_CN]=作为 A 图打开',
        `Exec=${execPrefix} --slot=0 %f`,
        '',
        '[Desktop Action OpenB]',
        'Name=Open as Drawing B',
        'Name[zh_CN]=作为 B 图打开',
        `Exec=${execPrefix} --slot=1 %f`,
        '',
      ].join('\n')
      await fsPromises.mkdir(appsDir, { recursive: true })
      await fsPromises.writeFile(desktopFile, entry, { mode: 0o644 })
    } else {
      await fsPromises.rm(desktopFile, { force: true })
    }
    await execFileAsync('update-desktop-database', [appsDir]).catch(() => {})
    return queryShellIntegration()
  }

  const cmdPrefix = launchCommandPrefix()
  const exeName = path.basename(process.execPath)
  const addKey = (key, valueName, type, data) => {
    const args = ['add', key]
    if (valueName === '') args.push('/ve')
    else args.push('/v', valueName)
    args.push('/t', type, '/d', data, '/f')
    return execFileAsync('reg.exe', args, { windowsHide: true })
  }
  const removeKey = key => execFileAsync('reg.exe', ['delete', key, '/f'], { windowsHide: true }).catch(() => {})
  const removeValue = (key, valueName) => {
    const args = ['delete', key]
    if (valueName === '') args.push('/ve')
    else args.push('/v', valueName)
    args.push('/f')
    return execFileAsync('reg.exe', args, { windowsHide: true }).catch(() => {})
  }

  const menus = [
    ['PDFCrossProbe.Open', '用 PDF 联动查看器打开', `${cmdPrefix} "%1"`],
    ['PDFCrossProbe.OpenA', '用 PDF 联动查看器作为 A 图打开', `${cmdPrefix} --slot=0 "%1"`],
    ['PDFCrossProbe.OpenB', '用 PDF 联动查看器作为 B 图打开', `${cmdPrefix} --slot=1 "%1"`],
  ]

  if (nextContextMenu) {
    for (const [keyName, title, command] of menus) {
      const base = `HKCU\\Software\\Classes\\SystemFileAssociations\\.pdf\\shell\\${keyName}`
      await addKey(base, '', 'REG_SZ', title)
      await addKey(base, 'Icon', 'REG_SZ', `"${process.execPath}",0`)
      await addKey(base, 'Position', 'REG_SZ', 'Top')
      await addKey(`${base}\\command`, '', 'REG_SZ', command)
    }
  } else {
    for (const [keyName] of menus) {
      await removeKey(`HKCU\\Software\\Classes\\SystemFileAssociations\\.pdf\\shell\\${keyName}`)
    }
    await removeKey(`HKCU\\Software\\Classes\\${progId}\\shell\\OpenA`)
    await removeKey(`HKCU\\Software\\Classes\\${progId}\\shell\\OpenB`)
  }

  if (nextPdfAssociation) {
    await addKey(`HKCU\\Software\\Classes\\${progId}`, '', 'REG_SZ', 'PDF 联动查看器文档')
    await addKey(`HKCU\\Software\\Classes\\${progId}`, 'FriendlyTypeName', 'REG_SZ', 'PDF 联动查看器')
    await addKey(`HKCU\\Software\\Classes\\${progId}\\DefaultIcon`, '', 'REG_SZ', `"${process.execPath}",0`)
    await addKey(`HKCU\\Software\\Classes\\${progId}\\shell\\open`, '', 'REG_SZ', '用 PDF 联动查看器打开')
    await addKey(`HKCU\\Software\\Classes\\${progId}\\shell\\open\\command`, '', 'REG_SZ', `${cmdPrefix} "%1"`)
    if (nextContextMenu) {
      await addKey(`HKCU\\Software\\Classes\\${progId}\\shell\\OpenA`, '', 'REG_SZ', '作为 A 图打开')
      await addKey(`HKCU\\Software\\Classes\\${progId}\\shell\\OpenA`, 'Icon', 'REG_SZ', `"${process.execPath}",0`)
      await addKey(`HKCU\\Software\\Classes\\${progId}\\shell\\OpenA\\command`, '', 'REG_SZ', `${cmdPrefix} --slot=0 "%1"`)
      await addKey(`HKCU\\Software\\Classes\\${progId}\\shell\\OpenB`, '', 'REG_SZ', '作为 B 图打开')
      await addKey(`HKCU\\Software\\Classes\\${progId}\\shell\\OpenB`, 'Icon', 'REG_SZ', `"${process.execPath}",0`)
      await addKey(`HKCU\\Software\\Classes\\${progId}\\shell\\OpenB\\command`, '', 'REG_SZ', `${cmdPrefix} --slot=1 "%1"`)
    }
    await addKey(`HKCU\\Software\\Classes\\Applications\\${exeName}`, 'FriendlyAppName', 'REG_SZ', 'PDF 联动查看器 (PDF Cross Probe)')
    await addKey(`HKCU\\Software\\Classes\\Applications\\${exeName}\\DefaultIcon`, '', 'REG_SZ', `"${process.execPath}",0`)
    await addKey(`HKCU\\Software\\Classes\\Applications\\${exeName}\\SupportedTypes`, '.pdf', 'REG_SZ', '')
    await addKey(`HKCU\\Software\\Classes\\Applications\\${exeName}\\shell\\open\\command`, '', 'REG_SZ', `${cmdPrefix} "%1"`)
    await addKey('HKCU\\Software\\Classes\\.pdf\\OpenWithProgids', progId, 'REG_NONE', '')
    await addKey('HKCU\\Software\\PDFCrossProbe\\Capabilities', 'ApplicationName', 'REG_SZ', 'PDF 联动查看器 (PDF Cross Probe)')
    await addKey('HKCU\\Software\\PDFCrossProbe\\Capabilities', 'ApplicationDescription', 'REG_SZ', '离线双栏原理图与 PCB 位号联动查看器')
    await addKey('HKCU\\Software\\PDFCrossProbe\\Capabilities\\FileAssociations', '.pdf', 'REG_SZ', progId)
    await addKey('HKCU\\Software\\RegisteredApplications', 'PDFCrossProbe', 'REG_SZ', 'Software\\PDFCrossProbe\\Capabilities')
    const dotPdfDefault = await queryRegValue('HKCU\\Software\\Classes\\.pdf', '')
    if (!dotPdfDefault.exists) {
      await addKey('HKCU\\Software\\Classes\\.pdf', '', 'REG_SZ', progId)
    }
  } else {
    await removeKey(`HKCU\\Software\\Classes\\${progId}`)
    await removeKey(`HKCU\\Software\\Classes\\Applications\\${exeName}`)
    await removeKey('HKCU\\Software\\PDFCrossProbe')
    await removeValue('HKCU\\Software\\RegisteredApplications', 'PDFCrossProbe')
    await removeValue('HKCU\\Software\\Classes\\.pdf\\OpenWithProgids', progId)
    const dotPdfDefault = await queryRegValue('HKCU\\Software\\Classes\\.pdf', '')
    if (dotPdfDefault.exists && dotPdfDefault.stdout.includes(progId)) {
      await removeValue('HKCU\\Software\\Classes\\.pdf', '')
    }
  }

  if (typeof patch.win11ClassicMenu === 'boolean') {
    if (patch.win11ClassicMenu) {
      await addKey(`${win11ClassicMenuKey}\\InprocServer32`, '', 'REG_SZ', '')
    } else {
      await removeKey(win11ClassicMenuKey)
    }
  }

  return queryShellIntegration()
}

function viewerOrigin(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'app:' && url.hostname === 'viewer'
  } catch { return false }
}

function viewerUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'app:' && url.hostname === 'viewer' && url.pathname === '/index.html'
  } catch { return false }
}

function secureWindow(window) {
  if (process.platform !== 'darwin') window.setMenu(null)
  window.webContents.on('will-navigate', (event, url) => { if (!viewerUrl(url)) event.preventDefault() })
  window.webContents.on('will-attach-webview', event => event.preventDefault())
  window.webContents.on('context-menu', (_event, params) => {
    const hasSelection = params.selectionText.trim().length > 0
    if (!params.isEditable && !hasSelection) return
    const template = params.isEditable ? [
      { label: '剪切', role: 'cut', enabled: params.editFlags.canCut },
      { label: '复制', role: 'copy', enabled: params.editFlags.canCopy },
      { label: '粘贴', role: 'paste', enabled: params.editFlags.canPaste },
      { type: 'separator' },
      { label: '全选', role: 'selectAll', enabled: params.editFlags.canSelectAll },
    ] : [
      { label: '复制', role: 'copy', enabled: params.editFlags.canCopy || hasSelection },
    ]
    Menu.buildFromTemplate(template).popup({ window })
  })
}

function isClipboardPermission(permission, urlOrOrigin) {
  return viewerOrigin(urlOrOrigin) && (
    permission === 'clipboard-sanitized-write' ||
    permission === 'clipboard-write' ||
    permission === 'clipboard-read'
  )
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
}

app.on('second-instance', (_event, commandLine, workingDirectory) => {
  if (closing || updater?.getStatus().phase === 'installing') return
  const args = commandLine.slice(app.isPackaged ? 1 : 2)
  if (!parseLaunchArgv(args, workingDirectory).files.length) createMainWindow()
  else void enqueueLaunchFiles(args, workingDirectory || process.cwd()).catch(() => {})
})

app.on('open-file', (event, filePath) => {
  event.preventDefault()
  if (!filePath || typeof filePath !== 'string' || closing || updater?.getStatus().phase === 'installing') return
  if (!appReady) {
    earlyOpenFiles.push(filePath)
    return
  }
  void enqueueLaunchFiles([filePath], process.cwd()).catch(() => {})
})

function handleViewerIPC(name, callback) {
  ipcMain.handle(name, (event, ...args) => {
    const owner = windowOwners.get(event.sender.id)
    const context = owner && mainWindows.get(owner)
    if (!context || event.senderFrame !== event.sender.mainFrame || !viewerUrl(event.senderFrame.url) ||
      new URL(event.senderFrame.url).searchParams.get('session') !== context.sessionId) throw new Error('Untrusted viewer request')
    return callback(owner, event, ...args)
  })
}

function addProjectReference(owner, file, kind, sha256) {
  const references = mainWindows.get(owner).projectReferences
  const existing = [...references].find(([, ref]) => ref.path === file && ref.kind === kind && ref.sha256 === sha256)
  if (existing) return existing[0]
  if (references.size >= 1024) throw new Error('本窗口打开的工程文件过多，请新建窗口')
  const token = randomUUID()
  references.set(token, { path: checkPath(file, kind), kind, sha256 })
  return token
}

function handleProject(name, callback, childAllowed = false) {
  handleViewerIPC(`desktop:project-${name}`, (owner, event, ...args) => {
    if (!childAllowed && event.sender !== owner.webContents) throw new Error('仅主查看窗口可管理工程')
    return callback(owner, mainWindows.get(owner), ...args)
  })
}

handleProject('register-pdf', (owner, _context, file, sha256) => {
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error('无效的 PDF 指纹')
  return addProjectReference(owner, file, 'pdf', sha256)
}, true)
handleProject('list', () => projectStore.list())
handleProject('delete', async (owner, context, id) => {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw new Error('无效的工程编号')
  if (context.openingProject || [...mainWindows].some(([other, ctx]) => other !== owner &&
    (ctx.activeProject === id || ctx.openingProject === id))) {
    throw new Error('工程正在打开或被其他窗口使用，请关闭该窗口中的工程后重试')
  }
  await projectStore.remove(id)
  if (context.activeProject === id) context.activeProject = null
})
handleProject('save', async (owner, context, payload) => {
  const value = validateProjectPayload(payload, context.projectReferences)
  if (value.id && (value.id !== context.activeProject || [...mainWindows].some(([other, ctx]) => other !== owner && ctx.activeProject === value.id))) {
    throw new Error('工程未在此窗口打开，或已被其他窗口占用')
  }
  const saved = await projectStore.save(value)
  context.activeProject = saved.id
  return saved
})
handleProject('select-file', async (owner, _context, kind) => {
  if (kind !== 'pdf' && kind !== 'bom') throw new Error('未知工程文件类型')
  const selection = await dialog.showOpenDialog(owner, { properties: ['openFile'], filters: kind === 'pdf' ?
    [{ name: 'PDF', extensions: ['pdf'] }] : [{ name: 'BOM', extensions: ['xlsx', 'xlsm', 'csv', 'tsv'] }] })
  const file = selection.filePaths[0]
  if (selection.canceled || !file) return null
  const value = await readReference(file, kind, checkReadablePdf)
  const token = addProjectReference(owner, file, kind, value.sha256)
  return { name: value.name, token, sha256: value.sha256, ...(kind === 'pdf' ? { bytes: value.bytes } : {}) }
}, true)

handleProject('open', async (owner, context, id, relink) => {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw new Error('无效的工程编号')
  if ([...mainWindows].some(([other, ctx]) => other !== owner && (ctx.activeProject === id || ctx.openingProject === id))) {
    throw new Error('此工程已在另一个窗口打开')
  }
  if (context.openingProject) throw new Error('正在打开工程')
  context.openingProject = id
  try {
    const saved = await projectStore.get(id)
    let modified = false
    if (relink != null) {
      const kind = relink.key === 'bom' ? 'bom' : 'pdf'
      if (relink.key !== 0 && relink.key !== 1 && relink.key !== 'bom') throw new Error('无效的工程文件位置')
      const previous = kind === 'bom' ? saved.bom : saved.slots[relink.key]
      const reference = context.projectReferences.get(relink.token)
      if (!previous || !reference || reference.kind !== kind) throw new Error('无效的工程文件引用')
      if (previous.sha256 !== reference.sha256) {
        const answer = await dialog.showMessageBox(owner, { type: 'warning', buttons: ['取消', '用新版替换'], defaultId: 0, cancelId: 0,
          message: kind === 'pdf' ? '选择的 PDF 与原文件内容不同，替换后将清除此栏旧批注和查看位置。' : '选择的 BOM 与原文件内容不同，确认使用新版。' })
        if (answer.response !== 1) return { cancelled: true }
      }
      const updated = { ...previous, path: reference.path, sha256: reference.sha256,
        ...(kind === 'pdf' && previous.sha256 !== reference.sha256 ? { view: null, strokes: [] } : {}) }
      if (kind === 'bom') saved.bom = updated
      else saved.slots[relink.key] = updated
      modified = true
    }
    const issues = []
    async function open(ref, key) {
      if (!ref) return null
      const kind = key === 'bom' ? 'bom' : 'pdf'
      try {
        const file = await readReference(ref.path, kind, checkReadablePdf)
        if (file.sha256 !== ref.sha256) throw new Error('内容已更换')
        return { name: file.name, sha256: file.sha256, token: addProjectReference(owner, ref.path, kind, file.sha256),
          ...(kind === 'pdf' ? { bytes: file.bytes, view: ref.view, strokes: ref.strokes } : {}) }
      } catch (error) {
        const message = error.code ? '文件缺失或不可读' : error.message
        issues.push({ key, name: path.basename(ref.path), message })
        return null
      }
    }
    const slots = []
    for (const [index, ref] of saved.slots.entries()) slots.push(await open(ref, index))
    const bom = await open(saved.bom, 'bom')
    if (modified) {
      const metadata = await projectStore.save(saved)
      saved.revision = metadata.revision
      if (context.activeProject === id) context.activeProject = null
    }
    if (issues.length) return { issues }
    context.activeProject = id
    return {
      project: { id, name: saved.name, revision: saved.revision },
      slots,
      bom,
      checklist: Array.isArray(saved.checklist) ? saved.checklist : [],
    }
  } finally { context.openingProject = null }
})

handleProject('flush-ack', (_owner, context, token, result) => {
  if (token === context.flushToken) context.resolveProjectFlush?.(result === true)
})

function flushProject(owner, context) {
  if (!context.activeProject) return Promise.resolve(true)
  if (context.projectFlush) return context.projectFlush
  const token = randomUUID()
  context.flushToken = token
  let timer
  context.projectFlush = new Promise(resolve => {
    context.resolveProjectFlush = resolve
    timer = setTimeout(() => resolve(false), 12000)
    owner.webContents.send('desktop:project-flush', token)
  }).finally(() => {
    clearTimeout(timer)
    context.projectFlush = null; context.resolveProjectFlush = null; context.flushToken = null
  })
  return context.projectFlush
}

handleViewerIPC('desktop:consume-launch-queue', (owner, event) => {
  if (event.sender !== owner.webContents) throw new Error('Untrusted launch queue consumer')
  const context = mainWindows.get(owner)
  context.ready = true
  void updater?.acknowledge()
  if (activeExternalOpen?.hostWindow === owner && !activeExternalOpen.committing) setImmediate(() => sendExternalOpenView(owner))
  return context.queue.splice(0)
})
handleViewerIPC('desktop:ack-launch-delivery', (owner, event, deliveryId, outcome) => {
  if (event.sender !== owner.webContents) throw new Error('Untrusted launch delivery ack')
  if (typeof deliveryId !== 'string') return
  const entry = pendingLaunchDeliveries.get(deliveryId)
  if (!entry || entry.targetWindow !== owner) return
  pendingLaunchDeliveries.delete(deliveryId)
  entry.resolve(outcome === 'accepted' || outcome === 'cancelled' || outcome === 'slot-changed' ? outcome : 'cancelled')
})
handleViewerIPC('desktop:report-workspace', (owner, event, rawSlots) => {
  if (event.sender !== owner.webContents) throw new Error('Untrusted workspace state sender')
  if (!Array.isArray(rawSlots) || rawSlots.length !== 2) throw new Error('Invalid workspace slots')
  const context = mainWindows.get(owner)
  const allowedStatuses = new Set(['empty', 'loading', 'password', 'ready'])
  context.slots = rawSlots.map(raw => {
    const status = allowedStatuses.has(raw?.status) ? raw.status : 'empty'
    if (status === 'empty') return { status: 'empty', id: '', name: '' }
    return {
      status,
      id: String(raw?.id ?? '').slice(0, 128),
      name: path.basename(String(raw?.name ?? '')).slice(0, 260),
    }
  })
  if (context.slots.some(slot => slot.status !== 'empty')) context.initialColdStart = false
  if (activeExternalOpen?.ready && !activeExternalOpen.committing) sendExternalOpenView(activeExternalOpen.hostWindow)
})
handleViewerIPC('desktop:get-external-open', (owner, event) => {
  if (event.sender !== owner.webContents) return null
  return activeExternalOpen?.hostWindow === owner && !activeExternalOpen.committing ? buildExternalOpenView(activeExternalOpen) : null
})
handleViewerIPC('desktop:resolve-external-open', async (owner, event, decision) => {
  if (event.sender !== owner.webContents) throw new Error('Untrusted external open resolver')
  if (!decision || typeof decision !== 'object') throw new Error('Invalid external open decision')
  const current = activeExternalOpen
  if (!current || !current.ready || current.hostWindow !== owner ||
    current.requestId !== decision.requestId || current.token !== decision.token || current.processing) {
    return { ok: false, reason: 'stale', request: current?.hostWindow === owner && !current.committing ? buildExternalOpenView(current) : null }
  }
  if (decision.action === 'cancel') {
    const index = externalOpenQueue.indexOf(current)
    if (index >= 0) externalOpenQueue.splice(index, 1)
    activeExternalOpen = null
    sendExternalOpenView(owner)
    pumpExternalOpenQueue(owner)
    return { ok: true }
  }
  if (decision.action !== 'open') throw new Error('Invalid external open action')
  const slot = current.paired ? null : (decision.slot === 1 ? 1 : decision.slot === 0 ? 0 : null)
  if (!current.paired && slot === null) throw new Error('Invalid external open slot')
  const affectedSlots = current.paired ? [0, 1] : [slot]
  const attemptToken = current.token
  const stillActive = () => activeExternalOpen === current && current.token === attemptToken && current.processing
  const resetAndResend = (reason, message) => {
    current.processing = false
    current.committing = false
    current.token = randomUUID()
    if (!current.hostWindow || current.hostWindow.isDestroyed() || mainWindows.get(current.hostWindow)?.closing) {
      if (mainWindows.size === 0) {
        externalOpenQueue.length = 0
        activeExternalOpen = null
        return { ok: false, reason, message, request: null }
      }
      current.hostWindow = pickHostMainWindow(lastFocusedMainWindow)
    }
    const nextView = buildExternalOpenView(current)
    if (current.hostWindow.isMinimized()) current.hostWindow.restore()
    current.hostWindow.focus()
    sendExternalOpenView(current.hostWindow)
    return { ok: false, reason, message, request: current.hostWindow === owner ? nextView : null }
  }
  const validateExistingTarget = () => {
    let targetWindow = null
    for (const [window, context] of mainWindows.entries()) {
      if (context.sessionId === decision.target.sessionId && !window.isDestroyed() && !context.closing) {
        targetWindow = window
        break
      }
    }
    if (!targetWindow) return { error: ['target-closed', '所选工作区已关闭，请重新选择打开位置'] }
    const targetContext = mainWindows.get(targetWindow)
    const expected = Array.isArray(decision.target.expectedSlotIds) ? decision.target.expectedSlotIds : []
    const mismatch = affectedSlots.some(index => (targetContext.slots[index].status === 'empty' ? '' : targetContext.slots[index].id) !== String(expected[index] ?? ''))
    if (mismatch) return { error: ['slot-changed', '目标面板的图纸已发生变化，请确认最新状态后再操作'] }
    return { targetWindow, expected }
  }

  current.processing = true
  const isNewTarget = decision.target === 'new'
  let existingTarget = null
  if (!isNewTarget) {
    if (!decision.target || typeof decision.target !== 'object' || typeof decision.target.sessionId !== 'string') {
      current.processing = false
      throw new Error('Invalid external open target')
    }
    existingTarget = validateExistingTarget()
    if (existingTarget.error) return resetAndResend(existingTarget.error[0], existingTarget.error[1])
  }

  const loaded = []
  let readFailureMessage = '无法读取指定 PDF 文件'
  try {
    for (const item of current.files) {
      const check = await checkReadablePdf(item.path)
      if (!check.ok) {
        readFailureMessage = check.error
        throw new Error(check.error)
      }
      const body = await fsPromises.readFile(item.path)
      loaded.push({ id: randomUUID(), name: item.name, sha256: createHash('sha256').update(body).digest('hex'),
        bytes: new Uint8Array(body.buffer, body.byteOffset, body.byteLength) })
    }
  } catch {
    if (!stillActive()) return { ok: false, reason: 'stale', request: null }
    const index = externalOpenQueue.indexOf(current)
    if (index >= 0) externalOpenQueue.splice(index, 1)
    activeExternalOpen = null
    sendExternalOpenView(owner)
    deliverPayloadToWindow(owner, { targetSlot: null, files: [], error: readFailureMessage }, false)
    pumpExternalOpenQueue(owner)
    return { ok: false, reason: 'read-error', message: readFailureMessage }
  }

  if (!stillActive()) return { ok: false, reason: 'stale', request: null }

  let targetWindow = null
  let expectedSlotIds
  if (isNewTarget) {
    const ownerContext = mainWindows.get(owner)
    if (ownerContext && !owner.isDestroyed() && !ownerContext.closing && ownerContext.initialColdStart &&
      mainWindows.size === 1 && ownerContext.slots.every(item => item.status === 'empty' && !item.id)) {
      ownerContext.initialColdStart = false
      targetWindow = owner
    } else {
      targetWindow = createMainWindow()
    }
  } else {
    existingTarget = validateExistingTarget()
    if (existingTarget.error) return resetAndResend(existingTarget.error[0], existingTarget.error[1])
    targetWindow = existingTarget.targetWindow
    expectedSlotIds = existingTarget.expected
  }

  current.committing = true
  const outcome = await commitLaunchToWindow(targetWindow, {
    targetSlot: current.paired ? null : slot,
    files: loaded.map((file, index) => {
      try { return { ...file, token: addProjectReference(targetWindow, current.files[index].path, 'pdf', file.sha256) } }
      catch (error) { console.warn('Unable to register an external PDF for project saving:', error); return file }
    }),
    ...(expectedSlotIds ? { expectedSlotIds } : {}),
  })
  if (outcome !== 'accepted') {
    if (outcome === 'slot-changed') return resetAndResend('slot-changed', '目标面板的图纸已发生变化，请确认最新状态后再操作')
    if (outcome === 'cancelled') return resetAndResend('cancelled', '已取消替换，原图纸和笔迹已保留')
    return resetAndResend('target-closed', '所选工作区已关闭，请重新选择打开位置')
  }

  const targetContext = mainWindows.get(targetWindow)
  if (targetContext) {
    targetContext.initialColdStart = false
    if (current.paired) {
      if (targetContext.slots[0].id !== loaded[0].id) targetContext.slots[0] = { status: 'loading', id: loaded[0].id, name: loaded[0].name }
      if (targetContext.slots[1].id !== loaded[1].id) targetContext.slots[1] = { status: 'loading', id: loaded[1].id, name: loaded[1].name }
    } else if (targetContext.slots[slot].id !== loaded[0].id) {
      targetContext.slots[slot] = { status: 'loading', id: loaded[0].id, name: loaded[0].name }
    }
  }
  const index = externalOpenQueue.indexOf(current)
  if (index >= 0) externalOpenQueue.splice(index, 1)
  activeExternalOpen = null
  sendExternalOpenView(owner)
  if (current.hostWindow && current.hostWindow !== owner) sendExternalOpenView(current.hostWindow)
  pumpExternalOpenQueue(targetWindow)
  return { ok: true }
})
handleViewerIPC('desktop:get-shell-status', () => queryShellIntegration())
const updateMemoryBudget = createMemoryPolicy()
let sampledAt = -Infinity, cachePixels = null
handleViewerIPC('desktop:cache-budget', async () => {
  if (process.platform !== 'win32' && process.platform !== 'linux') return null
  if (performance.now() - sampledAt >= 4000) {
    sampledAt = performance.now()
    try {
      const sample = await sampleSystemMemoryKB()
      cachePixels = sample ? updateMemoryBudget(sample) : null
    } catch (error) {
      cachePixels = null
      console.warn('Cannot sample PDF cache budget:', error.message)
    }
  }
  return cachePixels === null ? null : Math.floor(cachePixels / Math.max(1, windowOwners.size))
})
handleViewerIPC('desktop:set-shell-integration', (_owner, _event, value) => updateShellIntegration(value))
handleViewerIPC('desktop:open-default-apps', async () => {
  if (process.env.PDF_CROSS_PROBE_MOCK_REGISTRY === '1') {
    globalThis.__mockDefaultAppsOpened = (globalThis.__mockDefaultAppsOpened ?? 0) + 1
    return { ok: true }
  }
  if (process.platform !== 'win32') return { ok: false }
  await shell.openExternal('ms-settings:defaultapps')
  return { ok: true }
})
handleViewerIPC('desktop:restart-explorer', async () => {
  if (process.env.PDF_CROSS_PROBE_MOCK_REGISTRY === '1') {
    globalThis.__mockExplorerRestarted = (globalThis.__mockExplorerRestarted ?? 0) + 1
    return { ok: true }
  }
  if (process.platform !== 'win32') return { ok: false }
  await execFileAsync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    '$procs = @(Get-Process explorer -ErrorAction SilentlyContinue); foreach ($p in $procs) { Stop-Process -Id $p.Id -Force }; Start-Sleep -Milliseconds 400; if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process explorer.exe }',
  ], { windowsHide: true, timeout: 15000 })
  return { ok: true }
})
handleViewerIPC('desktop:new-window', () => { createMainWindow() })
handleViewerIPC('desktop:update-status', () => updater.getStatus())
handleViewerIPC('desktop:update-check', (_owner, _event, manual) => {
  if (!manual && process.env.PDF_CROSS_PROBE_MOCK_REGISTRY === '1') return updater.getStatus()
  return updater.check(manual === true)
})
handleViewerIPC('desktop:update-download', () => updater.download())
handleViewerIPC('desktop:update-cancel', () => updater.cancel())
handleViewerIPC('desktop:update-install', async () => {
  const saved = await Promise.all([...mainWindows].map(([window, context]) => flushProject(window, context)))
  if (saved.some(ok => !ok)) throw new Error('未能保存所有工程，暂不安装更新')
  return updater.install()
})
handleViewerIPC('desktop:update-page', (_owner, _event, target) => {
  if (target === undefined || target === null || target === 'latest') {
    return shell.openExternal(updater.releasePage)
  }
  if (typeof target === 'string' && /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(target)) {
    return shell.openExternal(`${releaseTagBase}${target}`)
  }
  throw new Error('Invalid update page target')
})

function verifyViewerOrToolSender(event) {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame || !viewerUrl(event.senderFrame.url)) {
    throw new Error('Untrusted request')
  }
  const url = new URL(event.senderFrame.url)
  const owner = windowOwners.get(event.sender.id)
  const context = owner && mainWindows.get(owner)
  if (context && url.searchParams.get('session') === context.sessionId) {
    return { kind: 'viewer', sessionId: context.sessionId }
  }
  const entry = toolWindows.get(event.sender.id)
  if (entry && url.searchParams.get('toolToken') === entry.token) {
    return { kind: 'tool', sessionId: entry.targetSession }
  }
  throw new Error('Untrusted request')
}

function createToolWindow(toolId, targetSession = '', projectBom = null) {
  if (closing || updater?.getStatus().phase === 'installing') throw new Error('Application update is in progress')
  const spec = toolSpecs.get(toolId)
  if (!spec) throw new Error('Invalid tool identifier')
  const safeSession = typeof targetSession === 'string' && /^[0-9a-f-]{1,64}$/i.test(targetSession) ? targetSession : ''
  const toolToken = randomUUID()
  const preload = path.join(__dirname, 'preload.cjs')
  const window = new BrowserWindow({
    width: spec.width,
    height: spec.height,
    minWidth: 720,
    minHeight: 520,
    title: `PDF Cross Probe · ${spec.title}`,
    icon: windowIcon, backgroundColor: '#eeeeee',
    show: false,
    webPreferences: { preload, nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
  })
  const id = window.webContents.id
  let windowClosing = false
  toolWindows.set(id, { window, token: toolToken, targetSession: safeSession, projectBom })
  secureWindow(window)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.once('ready-to-show', () => window.show())
  window.on('close', () => { windowClosing = true })
  window.on('closed', () => { toolWindows.delete(id) })
  const query = `tool=${encodeURIComponent(toolId)}${safeSession ? `&targetSession=${encodeURIComponent(safeSession)}` : ''}&toolToken=${toolToken}`
  void window.loadURL(`${origin}/index.html?${query}`).catch(error => {
    if (!closing && !windowClosing) console.error(`Unable to load tool window: ${error.message}`)
  })
  return window
}

function normalizeSystemAccentHex(raw) {
  if (typeof raw !== 'string') return null
  const cleaned = raw.trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(cleaned)) return null
  return `#${cleaned.slice(0, 6).toLowerCase()}`
}

function readSystemAccentColor() {
  try {
    if (typeof systemPreferences?.getAccentColor !== 'function') return null
    return normalizeSystemAccentHex(systemPreferences.getAccentColor())
  } catch {
    return null
  }
}

ipcMain.handle('desktop:accent-color', event => {
  verifyViewerOrToolSender(event)
  return readSystemAccentColor()
})
const validPrintPageSizes = new Set(['A4', 'A3', 'Letter', 'Legal'])
const builtinVirtualPdfPattern = /^(?:Microsoft Print to PDF|Microsoft XPS Document Writer)$/i
const silentPrintTimeoutMs = 20000
const printTempDir = path.join(os.tmpdir(), 'pdf-cross-probe-print')

function findSystemBrowserExecutable() {
  if (process.platform === 'win32') {
    const roots = [
      process.env['PROGRAMFILES(X86)'],
      process.env.PROGRAMFILES,
      process.env.LOCALAPPDATA,
    ].filter(Boolean)
    const relCandidates = [
      'Microsoft\\Edge\\Application\\msedge.exe',
      'Google\\Chrome\\Application\\chrome.exe',
    ]
    for (const rel of relCandidates) {
      for (const root of roots) {
        const candidate = path.join(root, rel)
        if (fs.existsSync(candidate)) return candidate
      }
    }
    return null
  }
  return null
}

async function openPdfInSystemBrowser(filePath) {
  if (process.platform === 'win32') {
    const browserExe = findSystemBrowserExecutable()
    if (browserExe) {
      const child = spawn(browserExe, [filePath], { detached: true, stdio: 'ignore', windowsHide: false })
      child.unref()
      return { ok: true, browser: path.basename(browserExe) }
    }
    // Avoid shell.openPath if PDF Cross Probe itself might be the default PDF handler; fall back to msedge URI launch.
    const child = spawn('cmd.exe', ['/c', 'start', '', 'msedge', filePath], { detached: true, stdio: 'ignore', windowsHide: true })
    child.unref()
    return { ok: true, browser: 'msedge' }
  }
  if (process.platform === 'darwin') {
    const child = spawn('open', ['-a', 'Preview', filePath], { detached: true, stdio: 'ignore' })
    child.unref()
    return { ok: true, browser: 'Preview' }
  }
  const child = spawn('xdg-open', [filePath], { detached: true, stdio: 'ignore' })
  child.unref()
  return { ok: true, browser: 'xdg-open' }
}

async function listAvailablePrinters(contents) {
  if (process.env.PDF_CROSS_PROBE_MOCK_REGISTRY === '1' && Array.isArray(globalThis.__mockPrinters)) {
    return globalThis.__mockPrinters
  }
  if (contents.isDestroyed() || typeof contents.getPrintersAsync !== 'function') return []
  try {
    const raw = await contents.getPrintersAsync()
    return raw
      .filter(item => item && typeof item.name === 'string' && item.name.trim() && !builtinVirtualPdfPattern.test(item.name.trim()))
      .map(item => ({
        name: item.name,
        displayName: typeof item.displayName === 'string' && item.displayName.trim() ? item.displayName.trim() : item.name,
        isDefault: Boolean(item.isDefault),
      }))
  } catch {
    return []
  }
}

function sanitizePdfFilename(rawName) {
  const base = typeof rawName === 'string' ? rawName.trim().replace(/\.pdf$/i, '') : ''
  const cleaned = base.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_').replace(/[. ]+$/g, '').slice(0, 120)
  return `${cleaned || 'print-output'}.pdf`
}

function normalizePdfPageRanges(rawRanges) {
  if (typeof rawRanges !== 'string') return ''
  const cleaned = rawRanges.replace(/[，、；;]/g, ',').replace(/[～~—–−]/g, '-').trim()
  return /^[0-9,\-\s]{1,200}$/.test(cleaned) ? cleaned : ''
}

function toElectronPrintRanges(pages) {
  if (!Array.isArray(pages) || !pages.length) return undefined
  const valid = pages.filter(n => typeof n === 'number' && Number.isInteger(n) && n >= 1)
  if (!valid.length) return undefined
  const ranges = []
  for (const page of valid) {
    const prev = ranges.at(-1)
    if (prev && prev.to + 1 === page - 1) prev.to = page - 1
    else ranges.push({ from: page - 1, to: page - 1 })
  }
  return ranges
}

ipcMain.handle('desktop:get-printers', event => {
  verifyViewerOrToolSender(event)
  return listAvailablePrinters(event.sender)
})

ipcMain.handle('desktop:print-preview-pdf', async (event, rawOptions) => {
  verifyViewerOrToolSender(event)
  const contents = event.sender
  if (contents.isDestroyed()) throw new Error('窗口已关闭')
  const opts = rawOptions && typeof rawOptions === 'object' ? rawOptions : {}
  const landscape = Boolean(opts.landscape === true)
  const pageSize = validPrintPageSizes.has(opts.pageSize) ? opts.pageSize : 'A4'
  const buf = await contents.printToPDF({ printBackground: true, landscape, pageSize })
  return new Uint8Array(buf)
})

ipcMain.handle('desktop:print', async (event, rawOptions) => {
  verifyViewerOrToolSender(event)
  const contents = event.sender
  if (contents.isDestroyed()) return { ok: false, error: '窗口已关闭' }
  const id = contents.id
  if (activePrintJobs.has(id)) return { ok: false, error: '当前窗口已有打印任务正在进行' }

  const opts = rawOptions && typeof rawOptions === 'object' ? rawOptions : {}
  const mode = opts.mode === 'browser-print' || opts.mode === 'save-pdf' || opts.mode === 'printer' || opts.mode === 'system-dialog'
    ? opts.mode
    : 'system-dialog'
  const landscape = Boolean(opts.landscape === true)
  const requestedPageSize = validPrintPageSizes.has(opts.pageSize) ? opts.pageSize : null
  const pdfPageSize = requestedPageSize ?? 'A4'
  const color = opts.color !== false
  const copies = Math.max(1, Math.min(99, Math.trunc(Number(opts.copies) || 1)))
  const pageRangesText = normalizePdfPageRanges(opts.pageRangesText)
  const pageNumbers = Array.isArray(opts.pageNumbers) ? opts.pageNumbers : undefined

  activePrintJobs.add(id)
  try {
    if (mode === 'browser-print') {
      const pdfBuffer = await contents.printToPDF({
        printBackground: true,
        landscape,
        pageSize: pdfPageSize,
        margins: { top: 0.2, bottom: 0.2, left: 0.2, right: 0.2 },
        ...(pageRangesText ? { pageRanges: pageRangesText } : {}),
      })
      if (contents.isDestroyed()) return { ok: false, cancelled: true }
      await fsPromises.mkdir(printTempDir, { recursive: true })
      const filename = `${Date.now()}-${sanitizePdfFilename(opts.suggestedName)}`
      const targetPath = (process.env.PDF_CROSS_PROBE_MOCK_REGISTRY === '1' && typeof globalThis.__mockBrowserPrintPath === 'string' && globalThis.__mockBrowserPrintPath)
        ? globalThis.__mockBrowserPrintPath
        : path.join(printTempDir, filename)
      await fsPromises.writeFile(targetPath, pdfBuffer)
      if (process.env.PDF_CROSS_PROBE_MOCK_REGISTRY === '1' && globalThis.__mockBrowserPrintPath) {
        return { ok: true, savedPath: targetPath }
      }
      await openPdfInSystemBrowser(targetPath)
      return { ok: true, savedPath: targetPath }
    }

    if (mode === 'save-pdf') {
      const parentWin = BrowserWindow.fromWebContents(contents)
      const defaultPath = sanitizePdfFilename(opts.suggestedName)
      let filePath = ''
      if (process.env.PDF_CROSS_PROBE_MOCK_REGISTRY === '1' && typeof globalThis.__mockSavePdfPath === 'string' && globalThis.__mockSavePdfPath) {
        filePath = globalThis.__mockSavePdfPath
      } else {
        const picked = await dialog.showSaveDialog(parentWin ?? undefined, {
          title: '保存打印 PDF',
          defaultPath,
          filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
        })
        if (picked.canceled || !picked.filePath) return { ok: false, cancelled: true }
        filePath = picked.filePath
      }
      if (contents.isDestroyed()) return { ok: false, cancelled: true }
      const pdfBuffer = await contents.printToPDF({
        printBackground: true,
        landscape,
        pageSize: pdfPageSize,
        margins: { top: 0.2, bottom: 0.2, left: 0.2, right: 0.2 },
        ...(pageRangesText ? { pageRanges: pageRangesText } : {}),
      })
      await fsPromises.writeFile(filePath, pdfBuffer)
      return { ok: true, savedPath: filePath }
    }

    let deviceName = ''
    let silent = false
    if (mode === 'printer') {
      const requestedDevice = typeof opts.deviceName === 'string' ? opts.deviceName.trim() : ''
      const available = await listAvailablePrinters(contents)
      const matched = available.find(item => item.name === requestedDevice)
      if (!matched) return { ok: false, error: '未找到所选打印机，请重新选择或改用另存为 PDF' }
      deviceName = matched.name
      silent = true
    }

    const printRanges = toElectronPrintRanges(pageNumbers)
    const printOptions = {
      silent,
      ...(deviceName ? { deviceName } : {}),
      printBackground: true,
      landscape,
      color,
      copies,
      margins: { marginType: 'default' },
      ...(requestedPageSize ? { pageSize: requestedPageSize } : { usePrinterDefaultPageSize: true }),
      ...(printRanges ? { pageRanges: printRanges } : {}),
    }
    return await new Promise(resolve => {
      let settled = false
      let timer = null
      const finish = result => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        contents.removeListener('destroyed', onDestroyed)
        resolve(result)
      }
      const onDestroyed = () => finish({ ok: false, cancelled: true })
      contents.once('destroyed', onDestroyed)
      if (silent) {
        timer = setTimeout(() => {
          finish({
            ok: false,
            error: '打印机长时间未响应（可能处于离线、需要刷卡/认证弹窗，或该驱动不支持后台直打）。请改用「另存为 PDF」或点击左下角「调用系统打印窗口…」。',
          })
        }, silentPrintTimeoutMs)
      }
      try {
        contents.print(printOptions, (success, failureReason) => {
          if (success) {
            finish({ ok: true })
            return
          }
          const reason = typeof failureReason === 'string' ? failureReason : ''
          if (/cancel/i.test(reason)) {
            finish({ ok: false, cancelled: true })
            return
          }
          finish({ ok: false, error: reason || '无法完成打印，请检查打印机状态，或改用「另存为 PDF」/「调用系统打印窗口…」' })
        })
      } catch (error) {
        finish({ ok: false, error: error instanceof Error && error.message ? error.message : '无法调起打印服务' })
      }
    })
  } catch (error) {
    return { ok: false, error: error instanceof Error && error.message ? error.message : '打印或导出 PDF 失败' }
  } finally {
    activePrintJobs.delete(id)
  }
})
function broadcastAccentColor(hintColor) {
  const normalized = normalizeSystemAccentHex(hintColor) ?? readSystemAccentColor()
  if (!normalized) return
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('desktop:accent-color-changed', normalized)
  }
}
if (typeof systemPreferences?.on === 'function') {
  systemPreferences.on('accent-color-changed', (_event, newColor) => broadcastAccentColor(newColor))
}
if (process.platform === 'darwin' && typeof systemPreferences?.subscribeNotification === 'function') {
  try {
    systemPreferences.subscribeNotification('AppleColorPreferencesChangedNotification', () => broadcastAccentColor())
  } catch {}
}

ipcMain.handle('desktop:open-tool-window', (event, toolId) => {
  const caller = verifyViewerOrToolSender(event)
  createToolWindow(String(toolId ?? ''), caller.sessionId)
  return { ok: true }
})
handleProject('open-bom', (owner, context, token) => {
  const ref = context.projectReferences.get(token)
  if (ref?.kind !== 'bom') throw new Error('未关联可访问的 BOM')
  createToolWindow('bom_check', context.sessionId, ref)
})
ipcMain.handle('desktop:project-read-bom', async event => {
  verifyViewerOrToolSender(event)
  const ref = toolWindows.get(event.sender.id)?.projectBom
  if (!ref) return null
  const file = await readReference(ref.path, 'bom', checkReadablePdf)
  if (file.sha256 !== ref.sha256) throw new Error('工程 BOM 内容已更换，请重新关联')
  return file
})
ipcMain.handle('desktop:focus-session', (event, requestedSession) => {
  const caller = verifyViewerOrToolSender(event)
  const targetSession = typeof requestedSession === 'string' && requestedSession ? requestedSession : caller.sessionId
  if (!targetSession) return { ok: false }
  for (const [window, context] of mainWindows.entries()) {
    if (context.sessionId === targetSession && !window.isDestroyed() && !context.closing) {
      if (window.isMinimized()) window.restore()
      window.focus()
      lastFocusedMainWindow = window
      return { ok: true }
    }
  }
  return { ok: false }
})

function createMainWindow(options = {}) {
  if (closing || updater?.getStatus().phase === 'installing') throw new Error('Application update is in progress')
  const sessionId = randomUUID(), preload = path.join(__dirname, 'preload.cjs')
  const window = new BrowserWindow({ width: 1440, height: 960, minWidth: 800, minHeight: 600,
    title: 'PDF Cross Probe', icon: windowIcon, backgroundColor: '#eeeeee', show: false,
    webPreferences: { preload, nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true } })
  const context = {
    sessionId,
    workspaceNumber: nextWorkspaceNumber++,
    ready: false,
    queue: [],
    children: new Set(),
    closing: false,
    initialColdStart: options.initialColdStart === true,
    slots: emptySlots(),
    projectReferences: new Map(),
    activeProject: null,
  }
  mainWindows.set(window, context)
  windowOwners.set(window.webContents.id, window)
  lastFocusedMainWindow = window
  window.on('focus', () => { lastFocusedMainWindow = window })
  secureWindow(window)
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (!viewerUrl(url)) return { action: 'deny' }
    const requested = new URL(url)
    if (requested.searchParams.get('panel') !== 'right' || requested.searchParams.get('session') !== sessionId) return { action: 'deny' }
    for (const child of context.children) {
      if (!child.isDestroyed()) { child.focus(); return { action: 'deny' } }
    }
    return { action: 'allow', overrideBrowserWindowOptions: { width: 1100, height: 850, minWidth: 640, minHeight: 480,
      title: 'PDF Cross Probe - B', icon: windowIcon, backgroundColor: '#eeeeee',
      webPreferences: { preload, nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true } } }
  })
  window.webContents.on('did-create-window', child => {
    context.children.add(child)
    const id = child.webContents.id
    windowOwners.set(id, window)
    child.on('focus', () => { lastFocusedMainWindow = window })
    secureWindow(child)
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    child.on('closed', () => {
      context.children.delete(child)
      windowOwners.delete(id)
      if (activeExternalOpen?.ready) sendExternalOpenView(activeExternalOpen.hostWindow)
    })
    if (activeExternalOpen?.ready) sendExternalOpenView(activeExternalOpen.hostWindow)
  })
  window.once('ready-to-show', () => window.show())
  window.on('close', event => {
    if (context.activeProject && !context.allowProjectClose && updater?.getStatus().phase !== 'installing') {
      event.preventDefault()
      if (context.confirmingProjectClose) return
      context.confirmingProjectClose = true
      void (async () => {
        try {
          const flushed = await flushProject(window, context)
          if (window.isDestroyed()) return
          if (!flushed) {
            const answer = await dialog.showMessageBox(window, { type: 'warning', buttons: ['继续编辑', '不保存并关闭'], defaultId: 0, cancelId: 0,
              message: '无法保存工程的最新查看位置或批注。' })
            if (answer.response !== 1) { closing = false; return }
          }
          context.allowProjectClose = true
          if (closing) app.quit()
          else window.close()
        } catch (error) { console.warn('Unable to finish saving project before close:', error); closing = false }
        finally { context.confirmingProjectClose = false }
      })()
      return
    }
    context.closing = true
    failDeliveriesForWindow(window)
    for (const child of context.children) if (!child.isDestroyed()) child.close()
  })
  window.webContents.on('render-process-gone', () => {
    failDeliveriesForWindow(window)
  })
  const id = window.webContents.id
  window.on('closed', () => {
    failDeliveriesForWindow(window)
    mainWindows.delete(window); windowOwners.delete(id)
    if (lastFocusedMainWindow === window) lastFocusedMainWindow = [...mainWindows.keys()].at(-1)
    if (activeExternalOpen) pumpExternalOpenQueue(lastFocusedMainWindow)
  })
  if (activeExternalOpen?.ready && activeExternalOpen.hostWindow && activeExternalOpen.hostWindow !== window) {
    sendExternalOpenView(activeExternalOpen.hostWindow)
  }
  void window.loadURL(`${origin}/index.html?session=${sessionId}`).catch(error => {
    if (!closing && !context.closing) console.error(`Unable to load the viewer: ${error.message}`)
  })
  return window
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return
  projectStore = createProjectStore(app.getPath('userData'))
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'windowMenu' },
    ]))
  }
  const root = path.join(app.getAppPath(), 'dist')
  protocol.handle('app', async request => {
    try {
      const url = new URL(request.url)
      if (url.hostname !== 'viewer' || request.method !== 'GET') return new Response(null, { status: 403 })
      const file = path.resolve(root, `.${decodeURIComponent(url.pathname)}`)
      const relative = path.relative(root, file)
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || relative.split(path.sep)[0].toLowerCase() === 'desktop') {
        return new Response(null, { status: 403 })
      }
      const body = await fsPromises.readFile(file)
      return new Response(body, { headers: {
        'Content-Type': contentTypes[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff',
      } })
    } catch { return new Response(null, { status: 404 }) }
  })
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(isClipboardPermission(permission, details?.requestingUrl || contents?.getURL() || ''))
  })
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    return isClipboardPermission(permission, requestingOrigin || details?.requestingUrl || contents?.getURL() || '')
  })
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    callback({ cancel: /^(https?|wss?|ftp):/i.test(details.url) })
  })
  const { createUpdater, createElectronFetch } = require(app.isPackaged ? path.join(app.getAppPath(), 'dist/desktop/updater.cjs') : './updater.cjs')
  const updateSession = session.fromPartition('updates')
  const helperFile = process.platform === 'win32' ? 'install-update.ps1' : 'install-update.sh'
  updater = createUpdater({ version: app.getVersion(), userData: app.getPath('userData'), executablePath: process.execPath,
    packaged: app.isPackaged, helperPath: path.join(__dirname, helperFile),
    fetch: createElectronFetch(net, updateSession),
    onStatus: status => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed() && !window.webContents.isDestroyed() && viewerUrl(window.webContents.getURL())) {
          window.webContents.send('desktop:update-state', status)
        }
      }
    },
    onInstall: () => setImmediate(() => app.quit()) })
  const startupArgs = [...process.argv.slice(app.isPackaged ? 1 : 2), ...earlyOpenFiles.splice(0)]
  appReady = true
  const hasStartupFiles = parseLaunchArgv(startupArgs, process.cwd()).files.length > 0
  const window = createMainWindow({ initialColdStart: hasStartupFiles })
  await enqueueLaunchFiles(startupArgs, process.cwd(), window)
}).catch(error => { if (!closing) { console.error(error); dialog.showErrorBox('PDF Cross Probe', String(error)) } app.quit() })

app.on('activate', () => {
  if (!appReady || closing || updater?.getStatus().phase === 'installing') return
  if (mainWindows.size === 0) createMainWindow()
})

app.on('before-quit', event => {
  const alreadyClosing = closing
  closing = true
  externalOpenQueue.length = 0
  activeExternalOpen = null
  if (!updater || updater.getStatus().phase === 'installing' || updateCleanupComplete) return
  event.preventDefault()
  if (alreadyClosing) return
  void updater.dispose().catch(() => {}).finally(() => {
    updateCleanupComplete = true
    app.quit()
  })
})
app.on('window-all-closed', () => app.quit())