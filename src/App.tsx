import { Fragment, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PasswordResponses } from 'pdfjs-dist'
import type { PDFDocumentLoadingTask } from 'pdfjs-dist'
import { Activity, ArrowLeftRight, ArrowUpCircle, Calculator, Check, CheckSquare, ChevronDown, ChevronLeft, ChevronRight, ClipboardCheck, Columns2, Cpu, Download, Eraser, ExternalLink, FileDiff, LayoutGrid, Monitor, MonitorUp, Moon, PanelLeftClose, PanelLeftOpen, Pencil, Plus, Printer, RefreshCw, Rows2, Search, Settings, Sparkles, Spotlight, Square, Sun, Thermometer, Trash2, Undo2, Wrench, X } from 'lucide-react'
import { FolderOpen } from 'lucide-react'
import ChecklistPanel from './ChecklistPanel'
import { normalizeChecklistItems } from './checklist'
import type { ChecklistItem } from './checklist'
import PdfPane from './PdfPane'
import OnboardingGuide from './OnboardingGuide'
import PrintDialog from './PrintDialog'
import type { DesktopPrintRequest, DesktopPrintResult, PrinterDeviceInfo, PrintPaperSize } from './PrintDialog'
import ReleaseNotes from './ReleaseNotes'
import type { ReleasePageTarget } from './releaseNotesParser'
import { decodeSidecar, decodeStrokes, editInk, emptyInk, maxSidecarBytes, storedStrokes } from './ink'
import type { InkAction, InkState, InkTool } from './ink'
import type { ColoredMatch, Navigation, PanePrintContext, PanePrintHandle, PasswordPrompt, TextSelection } from './PdfPane'
import { createPdfTask, getPageAnnotations, indexPage } from './pdf'
import type { DocumentSession, PageIndex } from './pdf'
import type { AnnotationSearchEntry } from './annotations'
import { AnnotationSearchIndex, DocumentSearchIndex, nextMatchIndex, searchCombined, splitKeywords } from './search'
import type { Match, SearchResult } from './search'
import { emptyViewHistory } from './reading'
import type { ReadingMode, ViewHistory, ViewSnapshot } from './reading'
import ReviewSidebar from './ReviewSidebar'
import type { ReviewTab } from './ReviewSidebar'
import RevisionCompare from './RevisionCompare'
import { downloadBlob } from './drawingCapture'
import type { FileReference, Project, ProjectBridge, ProjectInput, ProjectIssue, ProjectSlot } from './drawingProjects'
import { TOOL_DEFINITIONS } from './tools/registry.ts'
import type { ToolId } from './tools/registry.ts'
import { DEFAULT_THEME_STYLE, THEME_STYLES, applyDocumentTheme, getThemeStyleSwatch, normalizeHexColor, normalizeThemeMode, normalizeThemeStyle } from './themes.ts'
import type { ThemeMode, ThemeStyle } from './themes.ts'
import packageInfo from '../package.json'
import './App.css'

const toolIcons: Record<ToolId, typeof Wrench> = {
  bom_compare: FileDiff,
  bom_check: ClipboardCheck,
  resistor_divider: Calculator,
  resistor_color: Calculator,
  pcb_trace_via: Activity,
  smd_rc_calc: Cpu,
  peripheral_thermal: Thermometer,
}

const palette = ['#e33c41', '#14856d', '#1975d2', '#c27700', '#bc438f', '#5b64bc', '#008b9b', '#765629']
const settingsStorageKey = 'pdf-cross-probe:settings:v1'
type AppSettings = {
  theme: ThemeMode
  themeStyle: ThemeStyle
  darkPaper: boolean
  dimOpacity: number
  defaultDim: boolean
  defaultTolerant: boolean
  autoFitOnLoad: boolean
  annotationHoverPreview: boolean
  guideCompleted: boolean
  rememberLayout: boolean
  savedVertical: boolean
  savedSplits: { horizontal: number; vertical: number }
  defaultReadingMode: ReadingMode
  continuousMode: ReadingMode
  autoCheckUpdates: boolean
}
const defaultSettings: AppSettings = {
  theme: 'light',
  themeStyle: DEFAULT_THEME_STYLE,
  darkPaper: false,
  dimOpacity: 0.62,
  defaultDim: false,
  defaultTolerant: false,
  autoFitOnLoad: false,
  annotationHoverPreview: true,
  guideCompleted: false,
  rememberLayout: true,
  savedVertical: false,
  savedSplits: { horizontal: 50, vertical: 50 },
  defaultReadingMode: 'off',
  continuousMode: 'continuous-scroll',
  autoCheckUpdates: true,
}

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(settingsStorageKey)
    if (!raw) return defaultSettings
    const parsed = JSON.parse(raw) as Partial<AppSettings>
    return {
      theme: normalizeThemeMode(parsed.theme),
      themeStyle: normalizeThemeStyle(parsed.themeStyle),
      darkPaper: Boolean(parsed.darkPaper),
      dimOpacity: typeof parsed.dimOpacity === 'number' ? Math.max(0.25, Math.min(0.85, parsed.dimOpacity)) : 0.62,
      defaultDim: Boolean(parsed.defaultDim),
      defaultTolerant: Boolean(parsed.defaultTolerant),
      autoFitOnLoad: Boolean(parsed.autoFitOnLoad),
      annotationHoverPreview: parsed.annotationHoverPreview !== false,
      guideCompleted: Boolean(parsed.guideCompleted),
      rememberLayout: parsed.rememberLayout !== false,
      defaultReadingMode: parsed.defaultReadingMode === 'continuous-scroll' || parsed.defaultReadingMode === 'wheel-page' ? parsed.defaultReadingMode : 'off',
      continuousMode: parsed.continuousMode === 'wheel-page' ? 'wheel-page' : 'continuous-scroll',
      autoCheckUpdates: parsed.autoCheckUpdates !== false,
      savedVertical: Boolean(parsed.savedVertical),
      savedSplits: {
        horizontal: typeof parsed.savedSplits?.horizontal === 'number' ? Math.max(15, Math.min(85, parsed.savedSplits.horizontal)) : 50,
        vertical: typeof parsed.savedSplits?.vertical === 'number' ? Math.max(15, Math.min(85, parsed.savedSplits.vertical)) : 50,
      },
    }
  } catch { return defaultSettings }
}

type LaunchDeliveryOutcome = 'accepted' | 'cancelled' | 'slot-changed'
type LaunchPayload = {
  targetSlot: number | null
  files: ({ id?: string; name: string; bytes: Uint8Array } & Partial<FileReference>)[]
  error?: string
  deliveryId?: string
  expectedSlotIds?: string[]
}
type WorkspaceSlotSummary = { status: 'empty' | 'loading' | 'password' | 'ready'; id: string; name: string }
type WorkspaceSummary = {
  sessionId: string
  workspaceNumber: number
  isCurrent: boolean
  separated: boolean
  slots: WorkspaceSlotSummary[]
}
type ExternalOpenRequest = {
  requestId: string
  token: string
  files: { name: string }[]
  preferredSlot: 0 | 1 | null
  paired: boolean
  queueRemaining: number
  workspaces: WorkspaceSummary[]
}
type ExternalOpenDecision =
  | { requestId: string; token: string; action: 'cancel' }
  | {
      requestId: string
      token: string
      action: 'open'
      target: 'new' | { sessionId: string; expectedSlotIds: string[] }
      slot?: 0 | 1
    }
type ExternalOpenResult = { ok: boolean; reason?: string; message?: string; request?: ExternalOpenRequest | null }
type ExternalReplaceConfirm = {
  sessionId: string
  workspaceNumber: number
  slot: 0 | 1 | null
  expectedSlotIds: string[]
  replaced: { slotLabel: 'A' | 'B'; oldName: string; newName: string }[]
}
type ShellIntegrationPatch = boolean | {
  contextMenu?: boolean
  pdfAssociation?: boolean
  win11ClassicMenu?: boolean
}
type ShellIntegrationStatus = {
  supported: boolean
  enabled: boolean
  contextMenu?: boolean
  pdfAssociation?: boolean
  win11ClassicMenu?: boolean
  isWindows11?: boolean
  executablePath: string
  platform?: string
}
type UpdateStatus = { phase: string; currentVersion: string; version?: string; notes?: string; message?: string;
  progress?: number; received?: number; total?: number; releasePage?: string }
type DesktopBridge = ProjectBridge & {
  isDesktop: boolean
  getCacheBudget?: () => Promise<number | null>
  openNewWindow: () => Promise<void>
  getUpdateStatus: () => Promise<UpdateStatus>
  checkForUpdates: (manual?: boolean) => Promise<UpdateStatus>
  downloadUpdate: () => Promise<UpdateStatus>
  cancelUpdate: () => Promise<UpdateStatus>
  installUpdate: () => Promise<UpdateStatus>
  openUpdatePage: (target?: ReleasePageTarget) => Promise<void>
  onUpdateStatus: (callback: (value: UpdateStatus) => void) => () => void
  consumeLaunchQueue: () => Promise<LaunchPayload[]>
  ackLaunchDelivery?: (deliveryId: string, outcome: LaunchDeliveryOutcome) => Promise<void>
  onLaunchFiles: (callback: (payload: LaunchPayload) => void) => () => void
  reportWorkspaceState: (slots: WorkspaceSlotSummary[]) => Promise<void>
  getExternalOpenRequest: () => Promise<ExternalOpenRequest | null>
  resolveExternalOpen: (decision: ExternalOpenDecision) => Promise<ExternalOpenResult>
  onExternalOpenRequest: (callback: (request: ExternalOpenRequest | null) => void) => () => void
  getShellStatus: () => Promise<ShellIntegrationStatus>
  setShellIntegration: (value: ShellIntegrationPatch) => Promise<ShellIntegrationStatus>
  openDefaultApps?: () => Promise<{ ok: boolean }>
  restartExplorer?: () => Promise<{ ok: boolean }>
  openToolWindow?: (toolId: string) => Promise<{ ok: boolean } | void>
  focusSession?: (sessionId?: string) => Promise<{ ok: boolean }>
  getPrinters?: () => Promise<PrinterDeviceInfo[]>
  previewPrintPdf?: (options?: { landscape?: boolean; pageSize?: PrintPaperSize }) => Promise<Uint8Array>
  print?: (options?: DesktopPrintRequest) => Promise<DesktopPrintResult>
  getAccentColor?: () => Promise<string | null>
  onAccentColorChange?: (callback: (color: string) => void) => () => void
  isAutomatedTest?: boolean
}
declare global {
  interface Window { pdfCrossProbeDesktop?: DesktopBridge }
}

type Term = { id: string; value: string; color: string }
type DocumentInfo = { id: string; name: string; bytes: Uint8Array; password?: string }
type SharedState = { terms: Term[]; dim: boolean; tolerant: boolean[]; searchAnnotations?: boolean; checklist?: ChecklistItem[]; settings?: AppSettings }
type DocumentMetadata = { id: string; name: string; indexed: number; indexFailures?: number; annotationCount?: number; ready: boolean; waitingPassword?: boolean; texts: string[]; padReferenceBoundaries?: number[][]; annotations?: AnnotationSearchEntry[][] }
type LeftIndexUpdate = DocumentSession | Omit<DocumentMetadata, 'texts' | 'padReferenceBoundaries' | 'annotations'> | null
type LeftIndexDelta = { id: string; from: number; indexFailures?: number; annotationCount?: number; pages: { text: string; boundaries?: number[]; annotations?: AnnotationSearchEntry[] }[]; ready: boolean }

function termKey(value: string) {
  return value.normalize('NFKC').trim().toUpperCase()
}

async function fingerprintPdf(bytes: Uint8Array) {
  const data = bytes as Uint8Array<ArrayBuffer>
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

function PageLinks({ counts, term, onPage }: { counts: Map<number, number>; term: string; onPage: (page: number) => void }) {
  const [offset, setOffset] = useState(0)
  const size = 40
  const start = Math.min(offset, Math.max(0, Math.ceil(counts.size / size) - 1) * size)
  if (!counts.size) return null
  return <div className="page-links">
    {start > 0 && <button type="button" onClick={() => setOffset(start - size)}>上一组</button>}
    {Array.from(counts).slice(start, start + size).map(([page, count]) => <button type="button" key={page} title={`${term} · 第 ${page} 页`} onClick={() => onPage(page)}>p.{page}<span>{count}</span></button>)}
    {start + size < counts.size && <button type="button" onClick={() => setOffset(start + size)}>下一组</button>}
  </div>
}
type RemoteDocument = { id: string; name: string; indexed: number; indexFailures?: number; annotationCount?: number; ready: boolean; waitingPassword?: boolean; search: DocumentSearchIndex; annotationSearch: AnnotationSearchIndex }
type MatchPosition = { documentId: string; index: number; mode: SearchResult['mode'] }
type FocusTarget = { slot: number; termId: string; position: MatchPosition; navigation: Navigation; active?: boolean }

function App() {
  const [windowCachePixels, setWindowCachePixels] = useState<number | null>(null)
  useEffect(() => {
    const readBudget = window.pdfCrossProbeDesktop?.getCacheBudget
    if (!readBudget) return
    let active = true, timer = 0
    const sample = async () => {
      try {
        const pixels = await readBudget()
        if (active) setWindowCachePixels(pixels)
      } catch (error) {
        if (active) { console.warn('PDF cache budget unavailable:', error); setWindowCachePixels(null) }
      } finally { if (active) timer = window.setTimeout(sample, 5000) }
    }
    void sample()
    return () => { active = false; clearTimeout(timer) }
  }, [])
  const detached = new URLSearchParams(location.search).get('panel') === 'right'
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings())
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  const [systemAccent, setSystemAccent] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(() => {
    if (detached) return false
    const params = new URLSearchParams(location.search)
    if (params.get('guide') === '1') return !settings.guideCompleted
    return !settings.guideCompleted && !navigator.webdriver && !window.pdfCrossProbeDesktop?.isAutomatedTest
  })
  const [guideHoverChoice, setGuideHoverChoice] = useState(() => settings.annotationHoverPreview)
  const [toolboxOpen, setToolboxOpen] = useState(false)
  const [viewMenuOpen, setViewMenuOpen] = useState(false)
  const toolboxMenuRef = useRef<HTMLDivElement>(null)
  const viewMenuRef = useRef<HTMLDivElement>(null)
  const appHeaderRef = useRef<HTMLElement>(null)
  const headerActionsRef = useRef<HTMLDivElement>(null)
  const sessionIdRef = useRef('')
  const [updateOpen, setUpdateOpen] = useState(false)
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>({ phase: 'idle', currentVersion: packageInfo.version })
  const [shellStatus, setShellStatus] = useState<ShellIntegrationStatus | null>(null)
  const isApplePlatform = useMemo(() => /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent), [])
  const modKeyLabel = isApplePlatform ? '⌘' : 'Ctrl'
  const [shellBusy, setShellBusy] = useState(false)
  const [shellError, setShellError] = useState('')
  const [explorerRestartPending, setExplorerRestartPending] = useState(false)
  const [externalRequest, setExternalRequest] = useState<ExternalOpenRequest | null>(null)
  const [externalConfirm, setExternalConfirm] = useState<ExternalReplaceConfirm | null>(null)
  const [externalNotice, setExternalNotice] = useState('')
  const [externalSubmitting, setExternalSubmitting] = useState(false)
  const externalRequestRef = useRef<ExternalOpenRequest | null>(null)
  externalRequestRef.current = externalRequest
  const externalConfirmRef = useRef<ExternalReplaceConfirm | null>(null)
  externalConfirmRef.current = externalConfirm
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [swapped, setSwapped] = useState(false)
  const [activeSlot, setActiveSlot] = useState<0 | 1>(0)
  const activeSlotRef = useRef<0 | 1>(0)
  activeSlotRef.current = activeSlot
  const [rotationTriggers, setRotationTriggers] = useState([0, 0])
  const [mirrorTriggers, setMirrorTriggers] = useState([0, 0])
  const [rulerTriggers, setRulerTriggers] = useState([0, 0])
  const [checklist, setChecklist] = useState<ChecklistItem[]>(() => {
    try {
      const sid = new URLSearchParams(location.search).get('session')
      if (!sid) return []
      const raw = sessionStorage.getItem(`pdf-cross-probe:checklist:${sid}`)
      return raw ? normalizeChecklistItems(JSON.parse(raw)) : []
    } catch { return [] }
  })
  const checklistRef = useRef(checklist)
  checklistRef.current = checklist
  const searchInputRef = useRef<HTMLTextAreaElement>(null)
  const activeTermIdRef = useRef<string | null>(null)
  const [documents, setDocuments] = useState<(DocumentSession | null)[]>([null, null])
  const [ink, setInk] = useState(() => [emptyInk(''), emptyInk('')])
  const [histories, setHistories] = useState<ViewHistory[]>([emptyViewHistory, emptyViewHistory])
  const historiesRef = useRef(histories)
  historiesRef.current = histories
  const [jumps, setJumps] = useState<(NonNullable<Parameters<typeof PdfPane>[0]['jump']> | null)[]>([null, null])
  const [reviewTab, setReviewTab] = useState<ReviewTab>('search')
  const [netTerms, setNetTerms] = useState(['', ''])
  const [compareOpen, setCompareOpen] = useState(false)
  const panePrintRef0 = useRef<PanePrintHandle | null>(null)
  const panePrintRef1 = useRef<PanePrintHandle | null>(null)
  const panePrintRefs = [panePrintRef0, panePrintRef1] as const
  const [printSession, setPrintSession] = useState<{
    availableSlots: (0 | 1)[]
    initialSlot: 0 | 1
    contexts: [PanePrintContext, PanePrintContext]
  } | null>(null)
  const sidecarInput = useRef<HTMLInputElement>(null)
  const sidecarSlot = useRef(0)
  const projectRef = useRef<Project | null>(null)
  const [project, setProject] = useState<Project | null>(null)
  const [projectOpen, setProjectOpen] = useState(false)
  const [projectList, setProjectList] = useState<Pick<Project, 'id' | 'name'>[]>([])
  const [projectName, setProjectName] = useState('')
  const [projectIssue, setProjectIssue] = useState<{ id: string; issues: ProjectIssue[] } | null>(null)
  const projectFiles = useRef<({ id: string; source: FileReference } | null)[]>([null, null])
  const deferredProjectSlots = useRef<({ id: string; slot: ProjectSlot } | null)[]>([null, null])
  const projectBom = useRef<FileReference | null>(null)
  const [projectBomName, setProjectBomName] = useState('')
  const busyProject = useRef(false)
  const [projectBusy, setProjectBusy] = useState(false)
  const [projectMessage, setProjectMessage] = useState('')
  const savedProjectState = useRef('')
  const projectWrite = useRef<Promise<unknown>>(Promise.resolve())
  const projectTimer = useRef(0)
  const inkRef = useRef(ink)
  const [inkTool, setInkTool] = useState<InkTool>({ mode: 'read', color: '#e33c41', width: 2 })
  const inkToolRef = useRef(inkTool)
  inkToolRef.current = inkTool
  const exitInk = () => setInkTool(t => t.mode === 'read' ? t : { ...t, mode: 'read' })
  function setSlotInk(slot: number, next: InkState) {
    inkRef.current = inkRef.current.map((s, i) => i === slot ? next : s)
    setInk(inkRef.current)
    scheduleProjectSave()
  }
  function applyInk(slot: number, id: string, action: InkAction, notify: boolean) {
    const state = inkRef.current[slot]
    if (!id || state.id !== id) return
    setSlotInk(slot, editInk(state, action))
    if (notify && slot === 1) channel.current?.postMessage({ type: 'ink', id, action })
  }
  function confirmDiscard(slots: number[]) {
    const names = slots.filter(s => inkRef.current[s].strokes.length).map(s => s === 0 ? 'A' : 'B')
    return !names.length || window.confirm(`替换或关闭文档 ${names.join('、')} 将移除当前批注。继续？`)
  }
  const [remoteLeft, setRemoteLeft] = useState<RemoteDocument | null>(null)
  const remoteLeftRef = useRef(remoteLeft)
  const tasksRef = useRef<(PDFDocumentLoadingTask | null)[]>([null, null])
  const passwordCallbacks = useRef<(((password: string | Error) => void) | null)[]>([null, null])
  const passwordsRef = useRef<(string | undefined)[]>([undefined, undefined])
  const passwordAttempts = useRef([0, 0])
  const queuedPasswords = useRef<string[][]>([[], []])
  const pendingFilesRef = useRef<(DocumentInfo | null)[]>([null, null])
  const readRequests = useRef(['', ''])
  const pendingFocus = useRef<FocusTarget[]>([])
  const pendingSourceRef = useRef<{ documentId: string; slot: number; termId: string; selection: TextSelection } | null>(null)
  const viewsRef = useRef<(ViewSnapshot | null)[]>([null, null])
  const [errors, setErrors] = useState(['', '']), [loading, setLoading] = useState([false, false])
  const loadingRef = useRef(loading)
  loadingRef.current = loading
  const [passwordPrompts, setPasswordPrompts] = useState<(PasswordPrompt | null)[]>([null, null])
  const passwordPromptsRef = useRef(passwordPrompts)
  passwordPromptsRef.current = passwordPrompts
  const [terms, setTerms] = useState<Term[]>([]), [input, setInput] = useState('')
  const [tolerant, setTolerant] = useState(() => [settings.defaultTolerant, settings.defaultTolerant])
  const [searchAnnotations, setSearchAnnotations] = useState(false)
  const [dim, setDim] = useState(() => settings.defaultDim)
  const previousTolerance = useRef(tolerant)
  const previousSearchAnnotations = useRef(searchAnnotations)
  const [vertical, setVertical] = useState(() => settings.rememberLayout ? settings.savedVertical : false), [separated, setSeparated] = useState(false)
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 650px)').matches)
  const [splitSizes, setSplitSizes] = useState(() => settings.rememberLayout ? settings.savedSplits : { horizontal: 50, vertical: 50 })
  const [collapsedPane, setCollapsedPane] = useState<0 | 1 | null>(null)
  const [dragSplit, setDragSplit] = useState<number | null>(null)
  const [dragHint, setDragHint] = useState<0 | 1 | null>(null)
  const [transitioningSlot, setTransitioningSlot] = useState<0 | 1 | null>(null)
  const transitionTimerRef = useRef(0)
  const dividerDragRef = useRef<{ pointerId: number; originSplit: number; finalSplit: number; axis: 'horizontal' | 'vertical'; fromCollapsed: 0 | 1 | null; startX: number; startY: number; moved: boolean } | null>(null)
  const leftIndexRef = useRef<LeftIndexUpdate>(null)
  const indexReceiver = useRef(false)
  const resyncPending = useRef(false)
  const suppressTabClickRef = useRef(false)
  const panesRef = useRef<HTMLDivElement>(null)
  const [navigation, setNavigation] = useState<(Navigation | null)[]>([null, null])
  const [positions, setPositions] = useState<Record<string, MatchPosition>>({})
  const positionsRef = useRef(positions), navigationRef = useRef(navigation)
  positionsRef.current = positions; navigationRef.current = navigation
  const [samples, setSamples] = useState<string[]>([]), [connectionError, setConnectionError] = useState('')
  const documentsRef = useRef(documents), revisions = useRef([0, 0]), termsRef = useRef(terms)
  const statsDocuments = [detached ? remoteLeft : documents[0], documents[1]]
  const statsRef = useRef(statsDocuments)
  statsRef.current = statsDocuments
  const channel = useRef<BroadcastChannel | null>(null), childWindow = useRef<Window | null>(null)
  const stateRef = useRef<SharedState>({ terms, dim, tolerant, searchAnnotations, checklist, settings }), colorCounter = useRef(0)
  documentsRef.current = documents; termsRef.current = terms; stateRef.current = { terms, dim, tolerant, searchAnnotations, checklist, settings }

  const resolvedTheme = settings.theme === 'system' ? (systemDark ? 'dark' : 'light') : settings.theme
  useLayoutEffect(() => {
    applyDocumentTheme(resolvedTheme, settings.themeStyle, systemAccent)
    if (settings.darkPaper) document.documentElement.dataset.darkPaper = 'true'
    else delete document.documentElement.dataset.darkPaper
  }, [resolvedTheme, settings.themeStyle, systemAccent, settings.darkPaper])

  useEffect(() => {
    const desktop = window.pdfCrossProbeDesktop
    if (!desktop?.getAccentColor) return
    let active = true
    void desktop.getAccentColor().then(color => {
      if (active) setSystemAccent(normalizeHexColor(color))
    }).catch(() => {})
    const offAccent = desktop.onAccentColorChange?.(color => {
      if (active) setSystemAccent(normalizeHexColor(color))
    })
    return () => { active = false; offAccent?.() }
  }, [])

  useEffect(() => {
    try { localStorage.setItem(settingsStorageKey, JSON.stringify(settings)) } catch { /* ignore storage errors */ }
  }, [settings])

  useEffect(() => {
    const query = window.matchMedia('(max-width: 650px)')
    const update = () => setNarrow(query.matches)
    query.addEventListener('change', update)
    const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')
    const updateDark = () => setSystemDark(darkQuery.matches)
    darkQuery.addEventListener('change', updateDark)
    const onStorage = (event: StorageEvent) => {
      if (event.key === settingsStorageKey) {
        const next = loadSettings()
        stateRef.current = { ...stateRef.current, settings: next }
        setSettings(next)
      }
    }
    window.addEventListener('storage', onStorage)
    return () => {
      query.removeEventListener('change', update)
      darkQuery.removeEventListener('change', updateDark)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  useEffect(() => {
    if (!toolboxOpen && !viewMenuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (toolboxOpen && toolboxMenuRef.current && !toolboxMenuRef.current.contains(event.target as Node)) {
        setToolboxOpen(false)
      }
      if (viewMenuOpen && viewMenuRef.current && !viewMenuRef.current.contains(event.target as Node)) {
        setViewMenuOpen(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [toolboxOpen, viewMenuOpen])

  function updateChecklist(next: ChecklistItem[], notify = true) {
    const normalized = normalizeChecklistItems(next)
    checklistRef.current = normalized
    setChecklist(normalized)
    try {
      if (sessionIdRef.current) {
        sessionStorage.setItem(`pdf-cross-probe:checklist:${sessionIdRef.current}`, JSON.stringify(normalized))
      }
    } catch { /* ignore storage errors */ }
    if (notify) {
      channel.current?.postMessage({ type: 'checklist', checklist: normalized })
      scheduleProjectSave()
    }
  }

  function searchResult(session: DocumentSession | RemoteDocument, term: Term, slot: number): SearchResult {
    const result = searchCombined(
      session.search,
      session.annotationSearch,
      term.value,
      stateRef.current.tolerant[slot],
      Boolean(stateRef.current.searchAnnotations),
    )
    // 索引尚未完成时不能判定全文没有精确命中，避免过早回退到容错结果。
    return !session.ready && !stateRef.current.tolerant[slot] && result.mode === 'tolerant' ? { mode: 'exact', matches: [] } : result
  }

  const results = useMemo(() => statsDocuments.map((session, slot) => {
    const values = new Map<string, SearchResult>()
    if (session) for (const term of terms) values.set(term.id, searchResult(session, term, slot))
    return values
  }), [documents, remoteLeft, terms, tolerant, searchAnnotations])
  const { colored, pageCounts } = useMemo(() => {
    const colored = results.map(() => ({ byPage: new Map<number, ColoredMatch[]>(), count: 0 }))
    const pageCounts = results.map((result, slot) => new Map(terms.map(term => {
      const counts = new Map<number, number>()
      for (const match of result.get(term.id)?.matches ?? []) {
        counts.set(match.page, (counts.get(match.page) ?? 0) + 1)
        const group = colored[slot].byPage.get(match.page) ?? []
        if (!group.length) colored[slot].byPage.set(match.page, group)
        group.push({ ...match, term: term.value, color: term.color })
        colored[slot].count++
      }
      return [term.id, counts]
    })))
    for (const [slot, term] of netTerms.entries()) {
      if (reviewTab !== 'nets' || !term) continue
      for (const match of documents[slot]?.search.search(term, false, true).matches ?? []) {
        const group = colored[slot].byPage.get(match.page) ?? []
        if (!group.length) colored[slot].byPage.set(match.page, group)
        group.push({ ...match, term, color: '#027f84' })
        colored[slot].count++
      }
    }
    return { colored, pageCounts }
  }, [results, terms, reviewTab, netTerms, documents])

  function traceNet(slot: number, value: string) {
    const term = termKey(value)
    if (!term || !/^[A-Z0-9_+./#~[\]-]{1,128}$/.test(term)) {
      setConnectionError('请选中或输入一个完整网名')
      return
    }
    setConnectionError('')
    setSidebarCollapsed(false); setReviewTab('nets'); setActiveSlot(slot === 0 ? 0 : 1)
    setNetTerms(current => current.map((item, i) => i === slot ? term : item))
  }

  function locateNet(slot: number, term: string, hits: Match[]) {
    const document = documents[slot]
    if (!document || !hits.length) return
    changeCollapsed(null)
    const previous = navigationRef.current[slot]
    const index = previous?.documentId === document.id && previous.term === term && previous.match.page === hits[0].page
      ? hits.findIndex(hit => hit.start === previous.match.start) + 1 : 0
    const next = { id: crypto.randomUUID(), documentId: document.id, match: hits[index % hits.length], term }
    navigationRef.current = navigationRef.current.map((item, i) => i === slot ? next : item)
    setNavigation(navigationRef.current)
  }

  function applySlotHistory(slot: number, history: ViewHistory, broadcastHistory = true) {
    setHistories(current => current.map((item, i) => i === slot ? history : item))
    if (slot === 1 && broadcastHistory) channel.current?.postMessage({ type: 'view-history', history })
  }

  function sidecar(slot: number, kind: 'save' | 'load') {
    const document = documentsRef.current[slot]
    if (!document?.fingerprint) return
    setConnectionError('')
    if (kind === 'load') { sidecarSlot.current = slot; sidecarInput.current?.click(); return }
    const blob = new Blob([JSON.stringify({ schema: 1, sha256: document.fingerprint, strokes: storedStrokes(inkRef.current[slot].strokes) })], { type: 'application/json' })
    if (blob.size > maxSidecarBytes) { setConnectionError('批注超过 4 MiB，无法导出'); return }
    downloadBlob(blob, `${document.name}.annotations.json`)
  }

  function nameError(error: unknown) { return error instanceof Error ? error.message : String(error) }

  function updateProject(value: Project | null) {
    projectRef.current = value
    setProject(value)
  }

  function setBom(value: FileReference | null) {
    projectBom.current = value
    setProjectBomName(value?.name ?? '')
    scheduleProjectSave()
  }

  function captureProject(name: string, asNew: boolean): ProjectInput {
    const previous = asNew ? null : projectRef.current
    const slots = documentsRef.current.map((document, i) => {
      const deferred = deferredProjectSlots.current[i]
      if (!asNew && deferred && !document) return deferred.slot
      if (loadingRef.current[i] || passwordPromptsRef.current[i]) throw new Error('请等本次打开完成或解锁后再保存工程')
      if (!document) return null
      const file = projectFiles.current[i]
      if (!file || file.id !== document.id) throw new Error(`文档 ${i === 0 ? 'A' : 'B'} 无本机文件引用。请从「工程」重新打开 PDF。`)
      const view = viewsRef.current[i]
      return { token: file.source.token, sha256: file.source.sha256,
        view: view?.documentId === document.id ? { page: view.page, scale: view.scale, rotation: view.rotation, mode: view.mode,
          x: view.x, y: view.y, unscaledY: view.unscaledY, ...(view.mirror ? { mirror: true } : {}) } : null,
        strokes: storedStrokes(inkRef.current[i].id === document.id ? inkRef.current[i].strokes : []) }
    })
    return {
      id: previous?.id ?? null,
      revision: previous?.revision ?? 0,
      name,
      slots,
      bom: projectBom.current?.token ?? null,
      checklist: checklistRef.current,
    }
  }

  function saveProject(name?: string) {
    clearTimeout(projectTimer.current)
    const work = projectWrite.current.then(async () => {
      const desktop = window.pdfCrossProbeDesktop
      const title = name ?? projectRef.current?.name
      if (!desktop?.saveProject || !title) return
      const candidate = captureProject(title, name !== undefined)
      if (!name && candidate.slots.every(slot => slot === null)) return
      const signature = JSON.stringify({ name: title, slots: candidate.slots, bom: candidate.bom, checklist: candidate.checklist })
      if (!name && signature === savedProjectState.current) return
      const saved = await desktop.saveProject(candidate)
      savedProjectState.current = signature
      updateProject(saved)
      setProjectMessage('')
    })
    projectWrite.current = work.catch(error => { setProjectMessage(`工程保存失败：${nameError(error)}`) })
    return work
  }

  function scheduleProjectSave() {
    if (detached || !projectRef.current || busyProject.current) return
    clearTimeout(projectTimer.current)
    projectTimer.current = window.setTimeout(() => { void saveProject().catch(error => console.warn('Project auto-save failed:', error)) }, 350)
  }

  async function projectOperation(run: () => Promise<void>) {
    if (busyProject.current) return
    busyProject.current = true
    clearTimeout(projectTimer.current)
    setProjectBusy(true); setProjectMessage('')
    try { await run() } catch (error) { setProjectMessage(nameError(error)) }
    finally { busyProject.current = false; setProjectBusy(false); scheduleProjectSave() }
  }

  async function showProjects() {
    setProjectOpen(true)
    await projectOperation(async () => { setProjectList(await window.pdfCrossProbeDesktop?.listProjects?.() ?? []) })
  }

  async function deleteSavedProject(item: Pick<Project, 'id' | 'name'>) {
    const remove = window.pdfCrossProbeDesktop?.deleteProject
    if (!remove || busyProject.current) return
    if (!window.confirm(`删除工程「${item.name}」？此操作会移除已保存的批注和查看位置，不会删除 PDF 或 BOM 原文件。`)) return
    await projectOperation(async () => {
      await projectWrite.current
      await remove(item.id)
      if (projectRef.current?.id === item.id) {
        updateProject(null)
        savedProjectState.current = ''
      }
      if (projectIssue?.id === item.id) setProjectIssue(null)
      setProjectList(items => items.filter(project => project.id !== item.id))
    })
  }

  async function restoreProject(id: string, issue?: ProjectIssue) {
    await projectOperation(async () => {
      const desktop = window.pdfCrossProbeDesktop
      if (!desktop?.openProject) return
      if (projectRef.current) await saveProject()
      if (!projectRef.current && !confirmDiscard([0, 1])) return
      let relink
      if (issue) {
        const selection = issue.key === 'bom' ? await desktop.selectProjectFile?.('bom') : await desktop.selectProjectFile?.('pdf')
        if (!selection) return
        relink = { key: issue.key, token: selection.token }
      }
      const opened = await desktop.openProject(id, relink)
      if ('cancelled' in opened) return
      if ('issues' in opened) { setProjectIssue({ id, issues: opened.issues }); return }
      const verifiedStrokes = opened.slots.map(file => file ? decodeStrokes(file.strokes, Number.MAX_SAFE_INTEGER) : [])
      if (separated) restore()
      exitInk()
      setProjectIssue(null); setCompareOpen(false)
      updateProject(opened.project)
      setBom(opened.bom)
      updateChecklist(opened.checklist ?? [], true)
      savedProjectState.current = ''
      for (const [i, file] of opened.slots.entries()) {
        closeDocument(i, false)
        if (!file) continue
        const docId = crypto.randomUUID()
        deferredProjectSlots.current[i] = { id: docId, slot: { token: file.token, sha256: file.sha256, view: file.view, strokes: file.strokes } }
        viewsRef.current[i] = file.view ? { ...file.view, documentId: docId } : null
        setSlotInk(i, { ...emptyInk(docId), strokes: verifiedStrokes[i] })
        void loadDocument(i, file.name, file.bytes, docId, undefined, file)
      }
      setProjectOpen(false)
    })
  }

  const flushProject = useEffectEvent(async (token: string) => {
    const desktop = window.pdfCrossProbeDesktop
    let success = false
    try {
      if (busyProject.current) throw new Error('仍在切换工程')
      await saveProject()
      success = true
    } catch (error) { console.warn('Project close flush failed:', error) }
    await desktop?.ackProjectFlush?.(token, success)
  })

  useEffect(() => {
    if (detached) return
    return window.pdfCrossProbeDesktop?.onProjectFlush?.(token => {
      void flushProject(token).catch(error => setProjectMessage(`无法确认工程保存：${nameError(error)}`))
    })
  }, [detached])

  async function importSidecar(slot: number, file: File) {
    const document = documentsRef.current[slot]
    if (!document?.fingerprint) return
    try {
      if (file.size > maxSidecarBytes) throw new Error('批注文件超过 4 MiB')
      const strokes = decodeSidecar(await file.text(), document.fingerprint, document.pdf.numPages)
      if (documentsRef.current[slot]?.id !== document.id) throw new Error('图纸已变更，请重新导入')
      if (inkRef.current[slot].strokes.length && !window.confirm('用 JSON 中的批注替换当前批注？')) return
      const state = { ...emptyInk(document.id), strokes }
      setSlotInk(slot, state)
      if (slot === 1) channel.current?.postMessage({ type: 'ink-replace', state })
      setConnectionError('')
    } catch (error) { setConnectionError(error instanceof Error ? error.message : '无法读取批注 JSON') }
  }

  function canApplyFocus(document: DocumentSession | RemoteDocument | null, target: FocusTarget) {
    if (document?.id !== target.position.documentId) return false
    if (target.position.mode === 'tolerant' && !stateRef.current.tolerant[target.slot] && !document.ready) return false
    return document.ready || document.indexed >= target.navigation.match.page
  }

  function applyFocus(targets: FocusTarget[]) {
    const next = [...navigationRef.current]
    const updated = { ...positionsRef.current }
    for (const target of targets) {
      if (!termsRef.current.some(term => term.id === target.termId)) continue
      pendingFocus.current = pendingFocus.current.filter(value => value.slot !== target.slot || value.termId !== target.termId)
      const document = statsRef.current[target.slot]
      // 跨窗口定位可能先于文档及目标页索引到达；按文档 ID 与页进度暂存，就绪后再应用。
      if (!canApplyFocus(document, target)) {
        pendingFocus.current.push(target)
        continue
      }
      if (target.active !== false) next[target.slot] = target.navigation
      updated[`${target.slot}:${target.termId}`] = target.position
    }
    navigationRef.current = next; positionsRef.current = updated
    setNavigation(next); setPositions(updated)
  }

  function locate(termId: string, page?: number, onlySlot?: number, direction?: number, source?: { slot: number; selection: TextSelection }): FocusTarget[] {
    const term = termsRef.current.find(value => value.id === termId)
    if (!term) return []
    const operation = crypto.randomUUID()
    const targets: FocusTarget[] = []
    for (const slot of [0, 1]) {
      if (onlySlot !== undefined && onlySlot !== slot) continue
      const session = statsRef.current[slot]
      if (!session) continue
      const result = searchResult(session, term, slot)
      const previous = positionsRef.current[`${slot}:${termId}`]
      let current = previous?.documentId === session.id && previous.mode === result.mode ? previous.index : -1
      if (page !== undefined && (viewsRef.current[slot]?.documentId !== session.id || viewsRef.current[slot]?.page !== page || navigationRef.current[slot]?.term !== term.value)) current = -1
      const index = source?.slot === slot ? result.matches.findIndex(match => !match.annotationId && match.page === source.selection.page && match.start === source.selection.start && match.length === source.selection.length)
        : direction === undefined ? nextMatchIndex(result.matches, -1, 1, page) : nextMatchIndex(result.matches, current, direction, page)
      if (index < 0) continue
      targets.push({ slot, termId, position: { documentId: session.id, index, mode: result.mode },
        navigation: { id: operation, documentId: session.id, term: term.value, match: result.matches[index], preservePosition: source?.slot === slot } })
    }
    applyFocus(targets)
    return targets
  }

  function changeCollapsed(next: 0 | 1 | null) {
    setCollapsedPane(previous => {
      if (previous === next) return previous
      const affected = next ?? previous
      if (affected !== null) {
        window.clearTimeout(transitionTimerRef.current)
        setTransitioningSlot(affected)
        transitionTimerRef.current = window.setTimeout(() => setTransitioningSlot(null), 340)
      }
      return next
    })
  }

  function sendFocus(termId: string, page?: number, slot?: number, direction?: number) {
    activeTermIdRef.current = termId
    if (slot !== undefined && collapsedPane === slot) changeCollapsed(null)
    const targets = locate(termId, page, slot, direction)
    channel.current?.postMessage({ type: 'focus', targets })
  }

  function setKeywordState(next: Term[]) {
    const allowed = new Set(next.map(term => term.id))
    if (activeTermIdRef.current && !allowed.has(activeTermIdRef.current)) activeTermIdRef.current = next.at(-1)?.id ?? null
    if (pendingSourceRef.current && !allowed.has(pendingSourceRef.current.termId)) pendingSourceRef.current = null
    const updated = Object.fromEntries(Object.entries(positionsRef.current).filter(([key]) => allowed.has(key.slice(key.indexOf(':') + 1))))
    const navigation = navigationRef.current.map(value => value && next.some(term => termKey(term.value) === termKey(value.term)) ? value : null)
    pendingFocus.current = pendingFocus.current.filter(target => allowed.has(target.termId))
    termsRef.current = next; positionsRef.current = updated; navigationRef.current = navigation
    stateRef.current = { ...stateRef.current, terms: next }
    setTerms(next); setPositions(updated); setNavigation(navigation)
  }

  function snapshotFocus(): FocusTarget[] {
    return Object.entries(positionsRef.current).flatMap(([key, position]) => {
      const separator = key.indexOf(':')
      const slot = Number(key.slice(0, separator)), termId = key.slice(separator + 1)
      const term = termsRef.current.find(value => value.id === termId), session = statsRef.current[slot]
      if (!term || session?.id !== position.documentId) return []
      const result = searchResult(session, term, slot), match = result.matches[position.index]
      if (!match || result.mode !== position.mode) return []
      const current = navigationRef.current[slot]
      const active = current?.term === term.value && current.match.page === match.page && current.match.start === match.start && current.match.length === match.length && current.match.annotationId === match.annotationId
      return [{ slot, termId, position, active, navigation: active ? { ...current!, preservePosition: false } : { id: crypto.randomUUID(), documentId: session.id, term: term.value, match } }]
    })
  }

  function broadcast(state: SharedState, targets?: FocusTarget[]) { channel.current?.postMessage({ type: 'state', state, targets }) }
  function updateSettings(patch: Partial<AppSettings>) {
    setSettings(current => {
      const next = { ...current, ...patch, savedSplits: patch.savedSplits ?? current.savedSplits }
      stateRef.current = { ...stateRef.current, settings: next }
      channel.current?.postMessage({ type: 'settings', settings: next })
      return next
    })
  }
  function completeGuide(hoverEnabled: boolean) {
    updateSettings({ annotationHoverPreview: hoverEnabled, guideCompleted: true })
    setGuideOpen(false)
  }
  function addTerms(values: string[], source?: { slot: number; selection: TextSelection }) {
    const next = [...termsRef.current]
    for (const value of values) {
      if (!next.some(term => termKey(term.value) === termKey(value))) next.push({ id: crypto.randomUUID(), value, color: palette[colorCounter.current++ % palette.length] })
    }
    setKeywordState(next)
    const lastValue = values.at(-1)
    const focus = lastValue ? next.find(term => termKey(term.value) === termKey(lastValue))?.id ?? null : null
    activeTermIdRef.current = focus
    if (focus && source) {
      const sourceSession = statsRef.current[source.slot]
      pendingSourceRef.current = sourceSession && !sourceSession.ready && sourceSession.indexed < source.selection.page
        ? { documentId: sourceSession.id, slot: source.slot, termId: focus, selection: source.selection }
        : null
    } else pendingSourceRef.current = null
    const targets = focus ? locate(focus, undefined, undefined, undefined, source) : []
    broadcast({ ...stateRef.current, terms: next }, targets)
  }

  function toAnnotationEntries(page: PageIndex): AnnotationSearchEntry[] {
    return (page.annotations ?? []).map(item => ({ id: item.id, rect: item.rect, searchText: item.searchText }))
  }

  function metadata(session: DocumentSession): DocumentMetadata {
    const pages = session.pages.slice(0, session.indexed)
    return { id: session.id, name: session.name, indexed: session.indexed, indexFailures: session.indexFailures, annotationCount: session.annotationCount, ready: session.ready,
      texts: pages.map(page => page.text), padReferenceBoundaries: pages.map(page => page.padReferenceBoundaries ?? []), annotations: pages.map(toAnnotationEntries) }
  }

  function leftSnapshot(value = leftIndexRef.current): DocumentMetadata | null {
    return value && ('pdf' in value ? metadata(value) : { ...value, texts: [] })
  }

  function publishLeft(value: LeftIndexUpdate) {
    const previous = leftIndexRef.current
    leftIndexRef.current = value
    if (!indexReceiver.current) return
    if (value && 'pdf' in value && previous?.id === value.id && !('waitingPassword' in previous && previous.waitingPassword)) {
      const from = previous.indexed
      const delta: LeftIndexDelta = { id: value.id, from, indexFailures: value.indexFailures, annotationCount: value.annotationCount, ready: value.ready,
        pages: value.pages.slice(from, value.indexed).map(page => ({ text: page.text, boundaries: page.padReferenceBoundaries, annotations: toAnnotationEntries(page) })) }
      channel.current?.postMessage({ type: 'left-delta', delta })
    } else channel.current?.postMessage({ type: 'left-index', left: leftSnapshot(value) })
  }

  function receiveLeft(value: DocumentMetadata | null) {
    if (!detached) return
    resyncPending.current = false
    const current = remoteLeftRef.current
    if (!value) {
      remoteLeftRef.current = null; statsRef.current = [null, documentsRef.current[1]]; setRemoteLeft(null)
      return
    }
    if (current?.id === value.id && current.indexed > value.indexed) return
    const search = current?.id === value.id ? current.search : new DocumentSearchIndex()
    const annotationSearch = current?.id === value.id ? current.annotationSearch : new AnnotationSearchIndex()
    const start = current?.id === value.id ? current.indexed : 0
    for (const [index, text] of value.texts.slice(start).entries()) {
      search.append(text, value.padReferenceBoundaries?.[start + index])
      annotationSearch.append(value.annotations?.[start + index] ?? [])
    }
    const next = { id: value.id, name: value.name, indexed: value.indexed, indexFailures: value.indexFailures, annotationCount: value.annotationCount ?? 0, ready: value.ready, waitingPassword: value.waitingPassword, search, annotationSearch }
    remoteLeftRef.current = next
    statsRef.current = [next, documentsRef.current[1]]
    setRemoteLeft(next)
  }

  function receiveLeftDelta(delta: LeftIndexDelta) {
    if (!detached) return
    const current = remoteLeftRef.current
    if (!current || current.id !== delta.id || current.indexed !== delta.from || !delta.pages.length || current.ready) {
      if (!resyncPending.current) {
        resyncPending.current = true
        channel.current?.postMessage({ type: 'left-resync' })
      }
      return
    }
    for (const page of delta.pages) {
      current.search.append(page.text, page.boundaries)
      current.annotationSearch.append(page.annotations ?? [])
    }
    const next = { ...current, indexed: delta.from + delta.pages.length, indexFailures: delta.indexFailures ?? current.indexFailures, annotationCount: delta.annotationCount ?? current.annotationCount, ready: delta.ready }
    remoteLeftRef.current = next; statsRef.current = [next, documentsRef.current[1]]
    setRemoteLeft(next)
  }

  async function loadDocument(slot: number, name: string, bytes: Uint8Array, id: string = crypto.randomUUID(), initialPassword?: string, source?: FileReference, localFile?: File) {
    if (detached && slot === 0) return
    setCompareOpen(false)
    // 异步加载或索引完成时用版本号排除已被新文件或取消操作替代的任务。
    if (inkRef.current[slot].id !== id) {
      setSlotInk(slot, emptyInk(id))
      applySlotHistory(slot, emptyViewHistory, false)
    }
    const revision = ++revisions.current[slot]
    if (deferredProjectSlots.current[slot]?.id !== id) deferredProjectSlots.current[slot] = null
    projectFiles.current[slot] = source ? { id, source } : null
    readRequests.current[slot] = id
    const previous = tasksRef.current[slot]
    tasksRef.current[slot] = null
    passwordCallbacks.current[slot] = null
    passwordsRef.current[slot] = initialPassword
    queuedPasswords.current[slot] = []
    const keepBytes = slot === 1 && !detached
    pendingFilesRef.current[slot] = { id, name, bytes: keepBytes ? bytes : new Uint8Array(0), password: initialPassword }
    setPasswordPrompts(value => value.map((item, index) => index === slot ? null : item))
    let task: PDFDocumentLoadingTask | null = null
    documentsRef.current = documentsRef.current.map((item, index) => index === slot ? null : item)
    setDocuments(value => value.map((item, index) => index === slot ? null : item))
    const nextNavigation = navigationRef.current.map((item, index) => index === slot ? null : item)
    navigationRef.current = nextNavigation; setNavigation(nextNavigation)
    setLoading(value => value.map((item, index) => index === slot ? true : item))
    setErrors(value => value.map((item, index) => index === slot ? '' : item))
    if (slot === 0) publishLeft({ id, name, indexed: 0, ready: false })
    try {
      await previous?.destroy()
      if (revisions.current[slot] !== revision) return
      if (!name.toLowerCase().endsWith('.pdf')) throw new Error('仅支持 PDF 文件')
      const fingerprint = source ? Promise.resolve(source.sha256) : fingerprintPdf(bytes).catch(error => {
        console.warn('Unable to fingerprint PDF for project and sidecar saving:', error)
        return undefined
      })
      const register = window.pdfCrossProbeDesktop?.registerProjectPdf
      if (localFile && register) void fingerprint.then(async sha256 => {
        if (!sha256 || revisions.current[slot] !== revision) return
        const token = await register(localFile, sha256)
        if (!token || revisions.current[slot] !== revision) return
        const reference = { token, sha256, name }
        projectFiles.current[slot] = { id, source: reference }
        if (slot === 1) channel.current?.postMessage({ type: 'project-source', id, reference })
        scheduleProjectSave()
      }).catch(error => console.warn('Unable to register local PDF for project saving:', error))
      task = createPdfTask(bytes, initialPassword, keepBytes)
      tasksRef.current[slot] = task
      passwordAttempts.current[slot] = 0
      task.onPassword = (updatePassword: (password: string | Error) => void, reason: number) => {
        if (revisions.current[slot] !== revision) return
        if (queuedPasswords.current[slot].length > 0) {
          const queued = queuedPasswords.current[slot].shift()!
          passwordsRef.current[slot] = queued
          updatePassword(queued)
          return
        }
        const attempts = ++passwordAttempts.current[slot]
        passwordCallbacks.current[slot] = updatePassword
        passwordsRef.current[slot] = undefined
        if (pendingFilesRef.current[slot]?.id === id) {
          pendingFilesRef.current[slot] = { id, name, bytes: keepBytes ? bytes : new Uint8Array(0) }
        }
        const incorrect = reason === PasswordResponses.INCORRECT_PASSWORD
        setLoading(value => value.map((item, index) => index === slot ? false : item))
        setErrors(value => value.map((item, index) => index === slot ? '' : item))
        setPasswordPrompts(value => value.map((item, index) => index === slot ? { id, name, incorrect, attempts } : item))
        if (slot === 0) publishLeft({ id, name, indexed: 0, ready: false, waitingPassword: true })
      }
      const [pdf, digest] = await Promise.all([task.promise, fingerprint])
      if (revisions.current[slot] !== revision) { await pdf.loadingTask.destroy(); return }
      const restored = deferredProjectSlots.current[slot]
      if (restored?.id === id) {
        decodeStrokes(restored.slot.strokes, pdf.numPages)
        if (restored.slot.view && restored.slot.view.page > pdf.numPages) throw new Error('保存的工程页码超出当前 PDF 范围')
        deferredProjectSlots.current[slot] = null
      }
      passwordCallbacks.current[slot] = null
      pendingFilesRef.current[slot] = null
      setPasswordPrompts(value => value.map((item, index) => index === slot ? null : item))
      if (slot === 0) publishLeft({ id, name, indexed: 0, ready: false, waitingPassword: false })
      let markInitialRaster: () => void = () => {}
      const initialRaster = new Promise<void>(resolve => { markInitialRaster = resolve })
      const retainedBytes = keepBytes ? bytes : new Uint8Array(0)
      const session: DocumentSession = { id, name, bytes: retainedBytes, fingerprint: digest, password: passwordsRef.current[slot], pdf, pages: [], indexed: 0, indexFailures: 0, ready: false,
        search: new DocumentSearchIndex(), annotationSearch: new AnnotationSearchIndex(), annotationCount: 0, markInitialRaster }
      setDocuments(value => value.map((item, index) => index === slot ? session : item))
      setLoading(value => value.map((item, index) => index === slot ? false : item))
      scheduleProjectSave()
      // Avoid contending with the first raster on the parser worker. Hidden or failed panes must still index.
      let timeout = 0
      await Promise.race([initialRaster, new Promise<void>(resolve => { timeout = window.setTimeout(resolve, 1800) })])
      clearTimeout(timeout)
      await new Promise<void>(resolve => setTimeout(resolve, 0))
      for (let page = 1; page <= pdf.numPages; page++) {
        if (revisions.current[slot] !== revision) return
        let indexedPage: PageIndex
        try { indexedPage = await indexPage(pdf, page) }
        catch (error) {
          if (revisions.current[slot] !== revision) return
          console.warn(`PDF text index failed on page ${page}:`, error)
          const fallbackAnnotations = await pdf.getPage(page).then(proxy => getPageAnnotations(proxy, pdf)).catch(() => [])
          indexedPage = { text: '', segments: [], ...(fallbackAnnotations.length ? { annotations: fallbackAnnotations } : {}), error: `第 ${page} 页无法提取文字，仅查看` }
          session.indexFailures++
        }
        if (revisions.current[slot] !== revision) return
        session.pages.push(indexedPage); session.indexed = page
        session.search.append(indexedPage.text, indexedPage.padReferenceBoundaries)
        const annotationEntries = toAnnotationEntries(indexedPage)
        session.annotationCount += annotationEntries.length
        session.annotationSearch.append(annotationEntries)
        if (page % 3 === 0 || page === pdf.numPages) {
          // The loader only appends pages; indexed marks the published prefix for this snapshot.
          const snapshot = { ...session, ready: page === pdf.numPages }
          setDocuments(value => value.map((item, index) => index === slot ? snapshot : item))
          if (slot === 0) publishLeft(snapshot)
          if (!snapshot.ready) await new Promise<void>(resolve => setTimeout(resolve, 0))
        }
      }
    } catch (error) {
      if (task) {
        await task.destroy().catch(() => {})
        if (tasksRef.current[slot] === task) tasksRef.current[slot] = null
      }
      if (revisions.current[slot] === revision) {
        passwordCallbacks.current[slot] = null
        pendingFilesRef.current[slot] = null
        setPasswordPrompts(value => value.map((item, index) => index === slot ? null : item))
        setErrors(value => value.map((item, index) => index === slot ? error instanceof Error ? error.message : String(error) : item))
        setDocuments(value => value.map((item, index) => index === slot ? null : item))
        if (slot === 0) publishLeft(null)
      }
    } finally {
      if (revisions.current[slot] === revision) setLoading(value => value.map((item, index) => index === slot ? false : item))
    }
  }

  function submitPassword(slot: number, password: string, notify = true) {
    passwordsRef.current[slot] = password
    if (pendingFilesRef.current[slot]) pendingFilesRef.current[slot] = { ...pendingFilesRef.current[slot]!, password }
    if (slot === 1 && notify && readRequests.current[1]) channel.current?.postMessage({ type: 'password', id: readRequests.current[1], password })
    const callback = passwordCallbacks.current[slot]
    if (!callback) {
      queuedPasswords.current[slot].push(password)
      return
    }
    passwordCallbacks.current[slot] = null
    setPasswordPrompts(value => value.map((item, index) => index === slot ? null : item))
    setErrors(value => value.map((item, index) => index === slot ? '' : item))
    setLoading(value => value.map((item, index) => index === slot ? true : item))
    if (slot === 0 && readRequests.current[0]) {
      const pendingName = pendingFilesRef.current[0]?.name ?? ''
      publishLeft({ id: readRequests.current[0], name: pendingName, indexed: 0, ready: false, waitingPassword: false })
    }
    callback(password)
  }

  function cancelPassword(slot: number, notify = true) {
    const id = readRequests.current[slot]
    revisions.current[slot]++
    readRequests.current[slot] = ''
    passwordCallbacks.current[slot] = null
    passwordsRef.current[slot] = undefined
    queuedPasswords.current[slot] = []
    pendingFilesRef.current[slot] = null
    const currentTask = tasksRef.current[slot]
    tasksRef.current[slot] = null
    setPasswordPrompts(value => value.map((item, index) => index === slot ? null : item))
    setLoading(value => value.map((item, index) => index === slot ? false : item))
    setErrors(value => value.map((item, index) => index === slot ? '' : item))
    if (slot === 0) publishLeft(null)
    if (slot === 1 && notify && id) channel.current?.postMessage({ type: 'cancel-file', id })
    void currentTask?.destroy().catch(() => {})
  }

  function closeDocument(slot: number, notify = true) {
    if (notify && !confirmDiscard([slot])) return
    setCompareOpen(false)
    projectFiles.current[slot] = null
    deferredProjectSlots.current[slot] = null
    setSlotInk(slot, emptyInk(''))
    applySlotHistory(slot, emptyViewHistory, false)
    const id = documentsRef.current[slot]?.id ?? readRequests.current[slot]
    cancelPassword(slot, false)
    documentsRef.current = documentsRef.current.map((value, index) => index === slot ? null : value)
    setDocuments(documentsRef.current)
    navigationRef.current = navigationRef.current.map((value, index) => index === slot ? null : value)
    setNavigation(navigationRef.current)
    positionsRef.current = Object.fromEntries(Object.entries(positionsRef.current).filter(([key]) => !key.startsWith(`${slot}:`)))
    setPositions(positionsRef.current)
    pendingFocus.current = pendingFocus.current.filter(value => value.slot !== slot)
    if (pendingSourceRef.current?.slot === slot) pendingSourceRef.current = null
    viewsRef.current[slot] = null
    if (notify && slot === 1) channel.current?.postMessage({ type: 'close-file', id })
    scheduleProjectSave()
  }

  function openNewWindow() {
    if (window.pdfCrossProbeDesktop) { void window.pdfCrossProbeDesktop.openNewWindow(); return }
    const url = new URL(location.href)
    url.searchParams.delete('panel'); url.searchParams.set('session', crypto.randomUUID())
    window.open(url.href, '_blank')
  }

  function launchToolWindow(toolId: ToolId) {
    setToolboxOpen(false)
    if (window.pdfCrossProbeDesktop?.openToolWindow) {
      void window.pdfCrossProbeDesktop.openToolWindow(toolId).catch(error => {
        setConnectionError(error instanceof Error ? error.message : String(error))
      })
      return
    }
    const url = new URL(location.href)
    url.search = ''
    url.searchParams.set('tool', toolId)
    if (sessionIdRef.current) url.searchParams.set('targetSession', sessionIdRef.current)
    const opened = window.open(url.toString(), '_blank')
    if (!opened) setConnectionError('工具窗口未打开，请允许弹出窗口后重试')
  }

  async function loadBytesToSlot(slot: 0 | 1, name: string, bytes: Uint8Array, id: string = crypto.randomUUID(), source?: FileReference) {
    readRequests.current[slot] = id
    if (slot === 1) channel.current?.postMessage({ type: 'file', file: { id, name, bytes, source } })
    await loadDocument(slot, name, bytes, id, undefined, source)
  }

  function applyExternalOpenRequest(next: ExternalOpenRequest | null) {
    const previous = externalRequestRef.current
    if (!next) {
      setExternalRequest(null)
      setExternalConfirm(null)
      setExternalNotice('')
      setExternalSubmitting(false)
      return
    }
    if (!previous || previous.requestId !== next.requestId) {
      setExternalRequest(next)
      setExternalConfirm(null)
      setExternalNotice('')
      setExternalSubmitting(false)
      return
    }
    const confirm = externalConfirmRef.current
    if (confirm) {
      const target = next.workspaces.find(item => item.sessionId === confirm.sessionId)
      if (!target) {
        setExternalConfirm(null)
        setExternalNotice('所选工作区已关闭，请重新选择打开位置')
      } else {
        const affected = confirm.slot === null ? [0, 1] : [confirm.slot]
        const changed = affected.some(index => (target.slots[index].status === 'empty' ? '' : target.slots[index].id) !== confirm.expectedSlotIds[index])
        if (changed) {
          setExternalConfirm(null)
          setExternalNotice('目标面板的图纸已发生变化，请确认最新状态后再操作')
        }
      }
    }
    setExternalRequest(next)
  }

  async function cancelExternalOpen() {
    const current = externalRequestRef.current
    const desktop = window.pdfCrossProbeDesktop
    if (!current || !desktop || externalSubmitting) return
    setExternalSubmitting(true)
    try {
      await desktop.resolveExternalOpen({ requestId: current.requestId, token: current.token, action: 'cancel' })
    } finally {
      setExternalSubmitting(false)
    }
  }

  async function submitExternalOpen(target: 'new' | { sessionId: string; expectedSlotIds: string[] }, slot: 0 | 1 | null) {
    const current = externalRequestRef.current
    const desktop = window.pdfCrossProbeDesktop
    if (!current || !desktop || externalSubmitting) return
    setExternalSubmitting(true)
    setExternalNotice('')
    try {
      const result = await desktop.resolveExternalOpen({
        requestId: current.requestId,
        token: current.token,
        action: 'open',
        target,
        ...(slot === null ? {} : { slot }),
      })
      if (!result.ok) {
        setExternalConfirm(null)
        if (result.request !== undefined) setExternalRequest(result.request)
        if (result.reason === 'read-error') {
          setExternalRequest(null)
          if (result.message) setConnectionError(result.message)
        } else if (result.message) {
          setExternalNotice(result.message)
        }
      }
    } catch (error) {
      setExternalNotice(error instanceof Error ? error.message : String(error))
    } finally {
      setExternalSubmitting(false)
    }
  }

  function chooseWorkspaceTarget(workspace: WorkspaceSummary, slot: 0 | 1 | null) {
    const current = externalRequestRef.current
    if (!current || externalSubmitting) return
    const affectedSlots = slot === null ? ([0, 1] as const) : ([slot] as const)
    const expectedSlotIds = workspace.slots.map(item => item.status === 'empty' ? '' : item.id)
    const replaced = affectedSlots.flatMap((slotIndex, idx) => {
      const existing = workspace.slots[slotIndex]
      if (existing.status === 'empty') return []
      const incoming = slot === null ? current.files[idx]?.name ?? '' : current.files[0]?.name ?? ''
      return [{ slotLabel: (slotIndex === 0 ? 'A' : 'B') as 'A' | 'B', oldName: existing.name || '未命名图纸', newName: incoming }]
    })
    if (replaced.length > 0) {
      setExternalNotice('')
      setExternalConfirm({
        sessionId: workspace.sessionId,
        workspaceNumber: workspace.workspaceNumber,
        slot,
        expectedSlotIds,
        replaced,
      })
      return
    }
    void submitExternalOpen({ sessionId: workspace.sessionId, expectedSlotIds }, slot)
  }

  function slotStatusText(slot: WorkspaceSlotSummary) {
    if (slot.status === 'empty') return '空'
    if (slot.status === 'password') return `${slot.name}（等待密码）`
    if (slot.status === 'loading') return `${slot.name}（加载中）`
    return slot.name
  }

  function currentWorkspaceSlots(): WorkspaceSlotSummary[] {
    return ([0, 1] as const).map(slot => {
      const doc = documentsRef.current[slot]
      if (doc) return { status: 'ready', id: doc.id, name: doc.name }
      const prompt = passwordPromptsRef.current[slot]
      if (prompt) return { status: 'password', id: prompt.id, name: prompt.name }
      if (loadingRef.current[slot] && pendingFilesRef.current[slot]) {
        return { status: 'loading', id: pendingFilesRef.current[slot]!.id, name: pendingFilesRef.current[slot]!.name }
      }
      return { status: 'empty', id: '', name: '' }
    })
  }

  const handleLaunchPayload = useEffectEvent((payload: LaunchPayload) => {
    const desktop = window.pdfCrossProbeDesktop
    const ack = (outcome: LaunchDeliveryOutcome) => {
      if (payload.deliveryId) void desktop?.ackLaunchDelivery?.(payload.deliveryId, outcome).catch(() => {})
    }
    if (payload.error) { setConnectionError(payload.error); ack('cancelled'); return }
    if (detached || busyProject.current || !payload?.files?.length) { ack('cancelled'); return }
    const launch = (slot: 0 | 1, file: LaunchPayload['files'][number]) => loadBytesToSlot(slot, file.name, file.bytes, file.id,
      file.token && file.sha256 ? { token: file.token, sha256: file.sha256, name: file.name } : undefined)
    const affectedSlots = payload.targetSlot === 0 || payload.targetSlot === 1
      ? [payload.targetSlot]
      : payload.files.length >= 2 ? [0, 1] : [0]
    if (payload.expectedSlotIds) {
      const liveSlots = currentWorkspaceSlots()
      const mismatch = affectedSlots.some(index => (liveSlots[index].status === 'empty' ? '' : liveSlots[index].id) !== String(payload.expectedSlotIds?.[index] ?? ''))
      if (mismatch) {
        void desktop?.reportWorkspaceState(liveSlots).catch(() => {})
        ack('slot-changed')
        return
      }
    }
    if (!confirmDiscard(affectedSlots)) {
      void desktop?.reportWorkspaceState(currentWorkspaceSlots()).catch(() => {})
      ack('cancelled')
      return
    }
    setConnectionError('')
    ack('accepted')
    if (payload.targetSlot === 0 || payload.targetSlot === 1) {
      const target = payload.targetSlot
      if (collapsedPane === target) changeCollapsed(null)
      void launch(target, payload.files[0])
      return
    }
    if (payload.files.length >= 2) {
      changeCollapsed(null)
      void launch(0, payload.files[0])
      void launch(1, payload.files[1])
      return
    }
    if (collapsedPane === 0) changeCollapsed(null)
    void launch(0, payload.files[0])
  })

  async function loadFile(slot: number, file: File) {
    if (busyProject.current) return
    const id = crypto.randomUUID(); readRequests.current[slot] = id
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (readRequests.current[slot] !== id) return
      if (!confirmDiscard([slot])) { readRequests.current[slot] = documentsRef.current[slot]?.id ?? id; return }
      if (slot === 1) channel.current?.postMessage({ type: 'file', file: { id, name: file.name, bytes } })
      await loadDocument(slot, file.name, bytes, id, undefined, undefined, file)
    } catch (error) {
      if (readRequests.current[slot] !== id) return
      cancelPassword(slot)
      setErrors(value => value.map((item, index) => index === slot ? (error instanceof Error ? error.message : String(error)) : item))
    }
  }
  async function loadSample(slot: number, name: string) {
    const id = crypto.randomUUID(); readRequests.current[slot] = id
    try {
      const response = await fetch(`/__samples/${encodeURIComponent(name)}`)
      if (!response.ok) throw new Error('样本读取失败')
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (readRequests.current[slot] !== id) return
      if (!confirmDiscard([slot])) { readRequests.current[slot] = documentsRef.current[slot]?.id ?? id; return }
      if (slot === 1) channel.current?.postMessage({ type: 'file', file: { id, name, bytes } })
      await loadDocument(slot, name, bytes, id)
    } catch (error) {
      if (readRequests.current[slot] !== id) return
      cancelPassword(slot)
      setErrors(value => value.map((item, index) => index === slot ? (error instanceof Error ? error.message : String(error)) : item))
    }
  }

  const handleProbeTerms = useEffectEvent((rawTerms: string[]) => {
    const cleaned = splitKeywords(rawTerms.join('\n'))
    if (!cleaned.length) return
    setSidebarCollapsed(false)
    addTerms(cleaned)
  })

  useEffect(() => {
    const id = new URLSearchParams(location.search).get('session') ?? crypto.randomUUID()
    sessionIdRef.current = id
    const url = new URL(location.href); url.searchParams.set('session', id); history.replaceState(null, '', url)
    const communication = new BroadcastChannel(`pdf-probe:${id}`); channel.current = communication
    communication.onmessage = event => {
      const message = event.data
      if (message.type === 'ready' && !detached) {
        indexReceiver.current = true
        setSeparated(true)
        const right = documentsRef.current[1]
        const rightFile: DocumentInfo | null = right ? { id: right.id, name: right.name, bytes: right.bytes, password: right.password } : pendingFilesRef.current[1]
        communication.postMessage({ type: 'state', state: { ...stateRef.current, settings: settingsRef.current }, left: leftSnapshot(), right: rightFile, rightInk: inkRef.current[1], rightView: viewsRef.current[1], rightHistory: historiesRef.current[1], rightSource: projectFiles.current[1]?.source, targets: snapshotFocus() })
      } else if (message.type === 'state') {
        const state = message.state as SharedState
        setKeywordState(state.terms); stateRef.current = state
        if (state.settings) setSettings(state.settings)
        if (state.checklist) updateChecklist(state.checklist, false)
        if ('left' in message) {
          previousTolerance.current = state.tolerant
          previousSearchAnnotations.current = Boolean(state.searchAnnotations)
        }
        colorCounter.current = Math.max(colorCounter.current, state.terms.length)
        setDim(state.dim); setTolerant(state.tolerant); setSearchAnnotations(Boolean(state.searchAnnotations))
        if ('left' in message) receiveLeft(message.left)
        if (message.rightView) viewsRef.current[1] = message.rightView
        if (message.right && message.rightInk?.id === message.right.id) setSlotInk(1, message.rightInk)
        if (message.right) void loadDocument(1, message.right.name, new Uint8Array(message.right.bytes), message.right.id, message.right.password, message.rightSource)
        if (message.rightHistory) applySlotHistory(1, message.rightHistory, false)
        if (message.targets) applyFocus(message.targets)
        else if (message.focus) locate(message.focus)
      } else if (message.type === 'settings' && message.settings) {
        setSettings(message.settings)
      } else if (message.type === 'checklist' && Array.isArray(message.checklist)) {
        updateChecklist(message.checklist, false)
      } else if (message.type === 'file') void loadDocument(1, message.file.name, new Uint8Array(message.file.bytes), message.file.id, message.file.password, message.file.source)
      else if (message.type === 'password' && readRequests.current[1] === message.id) submitPassword(1, message.password, false)
      else if (message.type === 'cancel-file' && readRequests.current[1] === message.id) cancelPassword(1, false)
      else if (message.type === 'close-file' && (documentsRef.current[1]?.id ?? readRequests.current[1]) === message.id) closeDocument(1, false)
      else if (message.type === 'ink') applyInk(1, message.id, message.action, false)
      else if (message.type === 'ink-replace' && message.state?.id === inkRef.current[1].id) setSlotInk(1, message.state)
      else if (message.type === 'view-history') applySlotHistory(1, message.history, false)
      else if (message.type === 'project-source' && readRequests.current[1] === message.id) {
        projectFiles.current[1] = { id: message.id, source: message.reference }; scheduleProjectSave()
      }
      else if (message.type === 'left-index') receiveLeft(message.left)
      else if (message.type === 'left-delta') receiveLeftDelta(message.delta)
      else if (message.type === 'left-resync' && !detached && indexReceiver.current) communication.postMessage({ type: 'left-index', left: leftSnapshot() })
      else if (message.type === 'view' && (message.slot === 0 || message.slot === 1)) {
        if (message.view?.documentId === documentsRef.current[message.slot]?.id) {
          viewsRef.current[message.slot] = message.view; scheduleProjectSave()
        }
      }
      else if (message.type === 'closed' && !detached) { indexReceiver.current = false; childWindow.current = null; setSeparated(false) }
      else if (message.type === 'restore' && detached) window.close()
      else if (message.type === 'focus') {
        if (message.targets) applyFocus(message.targets)
        else locate(message.termId, message.page, message.slot)
      } else if (message.type === 'probe-terms' && !detached && Array.isArray(message.terms)) {
        handleProbeTerms(message.terms.filter((item: unknown): item is string => typeof item === 'string'))
      }
    }
    if (detached) communication.postMessage({ type: 'ready' })
    const unload = () => communication.postMessage({ type: detached ? 'closed' : 'restore' })
    window.addEventListener('beforeunload', unload)
    if (import.meta.env.DEV) void fetch('/__samples').then(response => response.ok ? response.json() : []).then(setSamples).catch(() => {})
    return () => { window.removeEventListener('beforeunload', unload); communication.close() }
  }, [])

  useEffect(() => {
    const desktop = window.pdfCrossProbeDesktop
    if (!desktop || detached) return
    void desktop.getShellStatus().then(setShellStatus).catch(() => {})
    void desktop.consumeLaunchQueue().then(batches => {
      for (const batch of batches) handleLaunchPayload(batch)
    }).catch(() => {})
    void desktop.getExternalOpenRequest().then(request => applyExternalOpenRequest(request)).catch(() => {})
    const offLaunch = desktop.onLaunchFiles(payload => handleLaunchPayload(payload))
    const offExternal = desktop.onExternalOpenRequest(request => applyExternalOpenRequest(request))
    return () => { offLaunch(); offExternal() }
  }, [])

  useEffect(() => {
    const desktop = window.pdfCrossProbeDesktop
    if (!desktop || detached) return
    const slots: WorkspaceSlotSummary[] = ([0, 1] as const).map(slot => {
      if (documents[slot]) return { status: 'ready', id: documents[slot]!.id, name: documents[slot]!.name }
      if (passwordPrompts[slot]) return { status: 'password', id: passwordPrompts[slot]!.id, name: passwordPrompts[slot]!.name }
      if (loading[slot] && pendingFilesRef.current[slot]) {
        return { status: 'loading', id: pendingFilesRef.current[slot]!.id, name: pendingFilesRef.current[slot]!.name }
      }
      return { status: 'empty', id: '', name: '' }
    })
    void desktop.reportWorkspaceState(slots).catch(() => {})
  }, [
    documents[0]?.id, documents[0]?.name, documents[0]?.ready,
    documents[1]?.id, documents[1]?.name, documents[1]?.ready,
    loading[0], loading[1],
    passwordPrompts[0]?.id, passwordPrompts[0]?.name,
    passwordPrompts[1]?.id, passwordPrompts[1]?.name,
  ])

  useEffect(() => {
    const desktop = window.pdfCrossProbeDesktop
    if (!desktop) return
    void desktop.getUpdateStatus().then(setUpdateStatus).catch(() => {})
    const unsubscribe = desktop.onUpdateStatus(setUpdateStatus)
    const timer = settings.autoCheckUpdates ? window.setTimeout(() => {
      void desktop.checkForUpdates(false).then(setUpdateStatus).catch(() => {})
    }, 3000) : 0
    return () => { clearTimeout(timer); unsubscribe() }
  }, [settings.autoCheckUpdates])

  function launchPrintDialog() {
    if (printSession || externalRequest || updateOpen || compareOpen || projectOpen || guideOpen) return
    const availableSlots = (detached ? [1] : separated ? [0] : [0, 1]) as (0 | 1)[]
    const loadedSlots = availableSlots.filter(slot => documents[slot] !== null)
    if (!loadedSlots.length) return
    setToolboxOpen(false)
    setViewMenuOpen(false)
    setSettingsOpen(false)
    exitInk()
    const targetSlot = (!visibleSlots.includes(activeSlot) || activeCollapsed === activeSlot
      ? (visibleSlots.find(slot => slot !== activeCollapsed) ?? firstSlot)
      : activeSlot) as 0 | 1
    const initialSlot = documents[targetSlot] && availableSlots.includes(targetSlot) ? targetSlot : loadedSlots[0]
    const readContext = (slot: 0 | 1): PanePrintContext =>
      panePrintRefs[slot].current?.getPrintContext() ?? {
        pageNumber: viewsRef.current[slot]?.page ?? 1,
        rotation: viewsRef.current[slot]?.rotation ?? 0,
        viewportSlice: null,
      }
    setPrintSession({
      availableSlots,
      initialSlot,
      contexts: [readContext(0), readContext(1)],
    })
  }
  const openPrintDialog = useEffectEvent(launchPrintDialog)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'p') {
        event.preventDefault()
        openPrintDialog()
        return
      }
      const target = event.target as HTMLElement | null
      const editable = Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable))
      if (printSession) return
      if (compareOpen || projectOpen) {
        if (event.key === 'Escape') {
          event.preventDefault()
          if (compareOpen) setCompareOpen(false)
          else if (!busyProject.current) setProjectOpen(false)
        }
        return
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.shiftKey && event.key.toLowerCase() === 'n') {
        event.preventDefault()
        openNewWindow()
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        setReviewTab('search')
        setSidebarCollapsed(false)
        window.setTimeout(() => { searchInputRef.current?.focus(); searchInputRef.current?.select() }, 20)
        return
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        const lower = event.key.toLowerCase()
        if (lower === 'k') {
          event.preventDefault()
          setReviewTab('checklist')
          setSidebarCollapsed(false)
          return
        }
        if (lower === 's' && !detached && !separated) {
          event.preventDefault()
          setSwapped(value => !value)
          return
        }
        if (lower === 'v' && !detached && !separated && !narrow) {
          event.preventDefault()
          changeCollapsed(null)
          setVertical(prev => {
            const next = !prev
            persistSplits(splitSizes, next)
            return next
          })
          return
        }
      }
      if (event.key === 'Escape') {
        if (guideOpen && !externalRequestRef.current) { event.preventDefault(); completeGuide(guideHoverChoice); return }
        if (viewMenuOpen) { event.preventDefault(); setViewMenuOpen(false); return }
        if (toolboxOpen) { event.preventDefault(); setToolboxOpen(false); return }
        if (updateOpen) { event.preventDefault(); setUpdateOpen(false); return }
        if (settingsOpen) { event.preventDefault(); setSettingsOpen(false); return }
        if (externalConfirmRef.current) { event.preventDefault(); setExternalConfirm(null); return }
        if (externalRequestRef.current) { event.preventDefault(); void cancelExternalOpen(); return }
        if (inkToolRef.current.mode !== 'read') { event.preventDefault(); setInkTool(t => ({ ...t, mode: 'read' })); return }
      }
      if (event.key === 'F3' && termsRef.current.length > 0) {
        event.preventDefault()
        const termId = activeTermIdRef.current && termsRef.current.some(t => t.id === activeTermIdRef.current)
          ? activeTermIdRef.current : termsRef.current.at(-1)!.id
        sendFocus(termId, undefined, undefined, event.shiftKey ? -1 : 1)
        return
      }
      if (!editable && !event.ctrlKey && !event.metaKey && !event.altKey && !settingsOpen && !updateOpen && !externalRequestRef.current) {
        const lower = event.key.toLowerCase()
        if (lower === 'r' || lower === 'h' || lower === 'm') {
          const slot = detached ? 1 : separated ? 0 : collapsedPane !== null ? ((1 - collapsedPane) as 0 | 1) : activeSlotRef.current
          if (!documentsRef.current[slot]) return
          event.preventDefault()
          if (lower === 'r') setRotationTriggers(current => current.map((v, idx) => idx === slot ? v + 1 : v))
          else if (lower === 'h') setMirrorTriggers(current => current.map((v, idx) => idx === slot ? v + 1 : v))
          else setRulerTriggers(current => current.map((v, idx) => idx === slot ? v + 1 : v))
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [guideOpen, guideHoverChoice, viewMenuOpen, toolboxOpen, settingsOpen, externalRequest?.requestId, externalConfirm, updateOpen, externalSubmitting, separated, narrow, splitSizes, collapsedPane, compareOpen, projectOpen, printSession])

  useEffect(() => {
    const annotModeChanged = previousSearchAnnotations.current !== searchAnnotations
    for (const slot of [0, 1]) {
      if (previousTolerance.current[slot] === tolerant[slot] && !annotModeChanged) continue
      const active = termsRef.current.find(term => term.value === navigationRef.current[slot]?.term) ?? termsRef.current.at(-1)
      const session = statsRef.current[slot]
      if (active && session?.ready) {
        const updated = { ...positionsRef.current }
        for (const key of Object.keys(updated)) if (key.startsWith(`${slot}:`)) delete updated[key]
        positionsRef.current = updated; setPositions(updated)
        locate(active.id, undefined, slot)
      }
    }
    previousTolerance.current = tolerant
    previousSearchAnnotations.current = searchAnnotations
    const readyTargets = pendingFocus.current.filter(target => canApplyFocus(statsRef.current[target.slot], target))
    if (readyTargets.length) applyFocus(readyTargets)
    const activeId = (activeTermIdRef.current && termsRef.current.some(t => t.id === activeTermIdRef.current))
      ? activeTermIdRef.current : termsRef.current.at(-1)?.id
    const activeTerm = activeId ? termsRef.current.find(t => t.id === activeId) : undefined
    if (activeId && activeTerm) for (const slot of [0, 1]) {
      const session = statsRef.current[slot]
      const positioned = positionsRef.current[`${slot}:${activeId}`]
      if (session?.ready && positioned?.documentId !== session.id &&
        (navigationRef.current[slot]?.documentId !== session.id || navigationRef.current[slot]?.term !== activeTerm.value)) {
        const deferredSource = pendingSourceRef.current?.documentId === session.id &&
          pendingSourceRef.current.slot === slot && pendingSourceRef.current.termId === activeId
          ? { slot, selection: pendingSourceRef.current.selection } : undefined
        if (deferredSource) pendingSourceRef.current = null
        locate(activeId, undefined, slot, undefined, deferredSource)
      }
    }
  }, [documents[0]?.id, documents[0]?.indexed, documents[0]?.ready, documents[1]?.id, documents[1]?.indexed, documents[1]?.ready, remoteLeft?.id, remoteLeft?.indexed, remoteLeft?.ready, tolerant, searchAnnotations])

  useEffect(() => () => {
    window.clearTimeout(transitionTimerRef.current)
    for (const slot of [0, 1]) {
      revisions.current[slot]++
      readRequests.current[slot] = ''
      void tasksRef.current[slot]?.destroy().catch(() => {})
      tasksRef.current[slot] = null
    }
  }, [])

  useEffect(() => {
    if (detached || !separated) return
    const timer = window.setInterval(() => {
      if (childWindow.current?.closed) { indexReceiver.current = false; childWindow.current = null; setSeparated(false) }
    }, 500)
    return () => clearInterval(timer)
  }, [detached, separated])
  function separate() {
    setCollapsedPane(null); setDragSplit(null); setDragHint(null)
    if (childWindow.current && !childWindow.current.closed) {
      childWindow.current.focus()
      setConnectionError('')
      return
    }
    const url = new URL(location.href); url.searchParams.set('panel', 'right')
    const opened = window.open(url.href, '_blank')
    if (opened) {
      childWindow.current = opened
      setConnectionError('')
    } else {
      setConnectionError('新窗口未打开，请允许弹出窗口后重试')
    }
  }
  function restore() {
    setCollapsedPane(null); setDragSplit(null); setDragHint(null)
    indexReceiver.current = false
    channel.current?.postMessage({ type: 'restore' }); childWindow.current?.close(); childWindow.current = null; setSeparated(false)
  }
  const visibleSlots = detached ? [1] : separated ? [0] : swapped ? [1, 0] : [0, 1]
  const firstSlot = visibleSlots[0] as 0 | 1
  const secondSlot = (visibleSlots[1] ?? 1) as 0 | 1
  const stacked = vertical || narrow
  const splitAxis = stacked ? 'vertical' : 'horizontal'
  const split = splitSizes[splitAxis]
  const activeCollapsed = visibleSlots.length === 2 ? collapsedPane : null
  const reviewSlot = !visibleSlots.includes(activeSlot) || activeCollapsed === activeSlot ? (visibleSlots.find(slot => slot !== activeCollapsed) ?? firstSlot) : activeSlot
  const comparing = Boolean(compareOpen && documents[0] && documents[1] && !separated && !detached)
  const visualSplit = activeCollapsed === firstSlot ? 0 : activeCollapsed === secondSlot ? 100 : (dragSplit ?? split)
  const panesAnimated = dragSplit === null || activeCollapsed !== null
  const persistSplits = (nextSplits: { horizontal: number; vertical: number }, nextVertical = vertical) => {
    if (!settingsRef.current.rememberLayout) return
    setSettings(current => ({ ...current, savedVertical: nextVertical, savedSplits: nextSplits }))
  }
  const resizeSplit = (value: number) => {
    changeCollapsed(null)
    const clamped = Math.max(15, Math.min(85, value))
    setSplitSizes(current => {
      const next = { ...current, [splitAxis]: clamped }
      persistSplits(next)
      return next
    })
  }
  const startDividerDrag = (event: React.PointerEvent<HTMLElement>, fromCollapsed: 0 | 1 | null = null) => {
    if (event.button !== 0) return
    if (fromCollapsed === null) event.currentTarget.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    dividerDragRef.current = { pointerId: event.pointerId, originSplit: split, finalSplit: split, axis: splitAxis, fromCollapsed, startX: event.clientX, startY: event.clientY, moved: false }
  }
  const moveDivider = (event: React.PointerEvent<HTMLElement>) => {
    const drag = dividerDragRef.current
    if (!drag || drag.pointerId !== event.pointerId || !panesRef.current) return
    const bounds = panesRef.current.getBoundingClientRect()
    const length = stacked ? bounds.height : bounds.width
    if (length <= 20) return
    const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY)
    if (!drag.moved) {
      if (distance < (drag.fromCollapsed !== null ? 6 : 1)) return
      drag.moved = true
      if (drag.fromCollapsed !== null) suppressTabClickRef.current = true
    }
    const coordinate = Math.max(0, Math.min(length, stacked ? event.clientY - bounds.top : event.clientX - bounds.left))
    const edgePx = Math.min(56, Math.max(24, length * 0.06))
    const releasePx = edgePx + 20
    const raw = drag.fromCollapsed !== null ? (coordinate / length) * 100 : ((coordinate - 5) / (length - 10)) * 100
    const clampedRaw = Math.max(0, Math.min(100, raw))
    const rememberSplit = (value: number) => {
      drag.finalSplit = value
      setSplitSizes(current => current[drag.axis] === value ? current : { ...current, [drag.axis]: value })
    }
    if (drag.fromCollapsed !== null) {
      const isStartEdge = drag.fromCollapsed === firstSlot
      const edgeDist = isStartEdge ? coordinate : length - coordinate
      if (edgeDist <= 14) {
        changeCollapsed(drag.fromCollapsed); setDragSplit(null); setDragHint(null)
        return
      }
      if (edgeDist > releasePx) drag.fromCollapsed = null
      setCollapsedPane(null); setDragSplit(clampedRaw)
      setDragHint(clampedRaw < 15 ? firstSlot : clampedRaw > 85 ? secondSlot : null)
      if (edgeDist > edgePx) rememberSplit(Math.max(15, Math.min(85, clampedRaw)))
      return
    }
    if (collapsedPane === firstSlot) {
      if (coordinate > releasePx) {
        const nextVal = Math.max(15, Math.min(85, clampedRaw))
        changeCollapsed(null); setDragSplit(clampedRaw); setDragHint(null)
        rememberSplit(nextVal)
      }
      return
    }
    if (collapsedPane === secondSlot) {
      if (length - coordinate > releasePx) {
        const nextVal = Math.max(15, Math.min(85, clampedRaw))
        changeCollapsed(null); setDragSplit(clampedRaw); setDragHint(null)
        rememberSplit(nextVal)
      }
      return
    }
    if (coordinate <= edgePx) {
      setDragHint(null); setDragSplit(null)
      rememberSplit(drag.originSplit)
      changeCollapsed(firstSlot)
    } else if (length - coordinate <= edgePx) {
      setDragHint(null); setDragSplit(null)
      rememberSplit(drag.originSplit)
      changeCollapsed(secondSlot)
    } else {
      const nextVal = Math.max(15, Math.min(85, clampedRaw))
      setDragSplit(clampedRaw)
      setDragHint(clampedRaw < 15 ? firstSlot : clampedRaw > 85 ? secondSlot : null)
      rememberSplit(nextVal)
    }
  }
  const stopDividerDrag = (event: React.PointerEvent<HTMLElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    const drag = dividerDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dividerDragRef.current = null
    if (event.type === 'pointerup' && drag.moved && drag.fromCollapsed !== null && panesRef.current) {
      const bounds = panesRef.current.getBoundingClientRect()
      const length = stacked ? bounds.height : bounds.width
      const coordinate = Math.max(0, Math.min(length, stacked ? event.clientY - bounds.top : event.clientX - bounds.left))
      const edgePx = Math.min(56, Math.max(24, length * 0.06))
      const isStartEdge = drag.fromCollapsed === firstSlot
      const edgeDist = isStartEdge ? coordinate : length - coordinate
      if (edgeDist <= edgePx) {
        drag.finalSplit = drag.originSplit
        changeCollapsed(drag.fromCollapsed)
      } else {
        const percent = Math.max(15, Math.min(85, (coordinate / length) * 100))
        drag.finalSplit = percent
        changeCollapsed(null)
      }
    }
    if (drag.moved) {
      const next = { ...splitSizes, [drag.axis]: event.type === 'pointerup' ? drag.finalSplit : drag.originSplit }
      if (next[drag.axis] !== splitSizes[drag.axis]) setSplitSizes(next)
      if (event.type === 'pointerup') persistSplits(next)
      else if (drag.fromCollapsed !== null) changeCollapsed(drag.fromCollapsed)
    }
    setDragSplit(null); setDragHint(null)
  }
  async function toggleShellIntegration(patch: ShellIntegrationPatch) {
    const desktop = window.pdfCrossProbeDesktop
    if (!desktop || shellBusy) return
    setShellBusy(true)
    setShellError('')
    try {
      const updated = await desktop.setShellIntegration(patch)
      setShellStatus(updated)
      if (typeof patch === 'object' && typeof patch.win11ClassicMenu === 'boolean') {
        setExplorerRestartPending(true)
      }
    } catch (error) {
      setShellError(error instanceof Error && error.message ? `无法更新系统右键关联：${error.message}` : '无法更新系统右键关联，可能受系统策略限制')
    } finally {
      setShellBusy(false)
    }
  }
  async function handleRestartExplorer() {
    const restart = window.pdfCrossProbeDesktop?.restartExplorer
    if (!restart || shellBusy) return
    if (!window.confirm('重启 Windows 资源管理器会让任务栏和已打开的文件夹窗口短暂刷新（约 1 秒），是否立即重启使一级右键菜单生效？')) return
    setShellBusy(true)
    setShellError('')
    try {
      await restart()
      setExplorerRestartPending(false)
    } catch (error) {
      setShellError(error instanceof Error && error.message ? `无法重启资源管理器：${error.message}` : '无法重启资源管理器，请手动在任务管理器中重启')
    } finally {
      setShellBusy(false)
    }
  }
  const noText = (slot: number) => statsDocuments[slot]?.ready && !statsDocuments[slot]?.search.hasText && !(searchAnnotations && statsDocuments[slot]?.annotationSearch.hasContent)
  const totalAnnotations = (statsDocuments[0]?.annotationCount ?? 0) + (statsDocuments[1]?.annotationCount ?? 0)
  const interactiveSlots = visibleSlots.filter(s => activeCollapsed !== s)
  const hasVisibleDocument = interactiveSlots.some(s => documents[s] !== null)
  let undoSlot: number | null = null
  let undoSeq = -1
  for (const s of interactiveSlots) {
    const lastSeq = ink[s].history.at(-1)?.seq
    if (lastSeq !== undefined && (lastSeq > undoSeq || (lastSeq === undoSeq && s === activeSlot))) {
      undoSeq = lastSeq
      undoSlot = s
    }
  }
  useEffect(() => {
    if (!hasVisibleDocument && inkToolRef.current.mode !== 'read') {
      setInkTool(t => ({ ...t, mode: 'read' }))
    }
  }, [hasVisibleDocument])

  useLayoutEffect(() => {
    const header = appHeaderRef.current
    const actions = headerActionsRef.current
    if (!header || !actions) return
    const fit = () => {
      header.classList.remove('is-compact', 'is-ultra-compact')
      if (actions.scrollWidth > actions.clientWidth + 1 || header.scrollWidth > header.clientWidth + 1) {
        header.classList.add('is-compact')
        if (actions.scrollWidth > actions.clientWidth + 1 || header.scrollWidth > header.clientWidth + 1) {
          header.classList.add('is-ultra-compact')
        }
      }
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(header)
    return () => observer.disconnect()
  }, [inkTool.mode, inkTool.shape, project?.name, detached, separated, narrow, updateStatus.phase])

  return <main className="app-shell">
    <header className="app-header" ref={appHeaderRef} inert={comparing || projectOpen || Boolean(printSession) || undefined}>
      <div className="brand">
        <button className="icon-button sidebar-toggle" title={sidebarCollapsed ? `展开搜索栏 (${modKeyLabel}+F)` : '收起搜索栏'} aria-label={sidebarCollapsed ? '展开搜索栏' : '收起搜索栏'} aria-pressed={!sidebarCollapsed} onClick={() => setSidebarCollapsed(value => !value)}>
          {sidebarCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
        </button>
        <img className="brand-badge" src="./app-icon.png" alt="" draggable={false} />
        <div><h1>PDF 联动查看器</h1><span>Cross Probe · v{packageInfo.version}</span></div>
      </div>
      <div className="header-actions" ref={headerActionsRef}>
        <button className="command icon-command" title={`打印 (${modKeyLabel}+P)`} aria-label="打印" disabled={!hasVisibleDocument}
          onClick={launchPrintDialog}><Printer size={16} /><span>打印</span></button>
        {inkTool.mode === 'read' ? (
          <button className="command icon-command" title="临时画笔" aria-label="临时画笔" aria-pressed={false} disabled={!hasVisibleDocument}
            onClick={() => setInkTool(t => ({ ...t, mode: 'draw' }))}><Pencil size={16} /><span>画笔</span></button>
        ) : (
          <div className="ink-toolbar" role="toolbar" aria-label="临时画笔工具">
            <button className="ink-button" title="自由画笔" aria-label="临时画笔" aria-pressed={inkTool.mode === 'draw'}
              onClick={() => setInkTool(t => ({ ...t, mode: t.mode === 'draw' && (!t.shape || t.shape === 'pen') ? 'read' : 'draw', shape: 'pen' }))}><Pencil size={15} /><span>画笔</span></button>
            <select aria-label="批注形状" value={inkTool.shape ?? 'pen'} onChange={event => {
              const shape = event.target.value
              if (shape === 'pen' || shape === 'rect' || shape === 'arrow' || shape === 'highlight' || shape === 'note') setInkTool(t => ({ ...t, mode: 'draw', shape }))
            }}><option value="pen">自由笔</option><option value="rect">红框</option><option value="arrow">箭头</option>
              <option value="highlight">荧光笔</option><option value="note">文字便签</option></select>
            {inkTool.mode === 'draw' && inkTool.shape === 'note' && <input className="ink-note" aria-label="便签文字" maxLength={160}
              value={inkTool.text ?? ''} placeholder="输入文字后点图面" onChange={event => setInkTool(t => ({ ...t, text: event.target.value }))} />}
            <input className="ink-color" aria-label="画笔颜色" title="画笔颜色" type="color" value={inkTool.color}
              onChange={e => setInkTool(t => ({ ...t, mode: 'draw', color: e.target.value }))} />
            <select className="ink-width" aria-label="画笔粗细" title="画笔粗细" value={inkTool.width}
              onChange={e => setInkTool(t => ({ ...t, mode: 'draw', width: Number(e.target.value) }))}>
              <option value="1">细</option><option value="2">中</option><option value="4">粗</option>
            </select>
            <button className="ink-button" title="擦除笔迹（点击或拖动）" aria-pressed={inkTool.mode === 'erase'}
              onClick={() => setInkTool(t => ({ ...t, mode: t.mode === 'erase' ? 'draw' : 'erase' }))}><Eraser size={15} /><span>橡皮</span></button>
            <button className="ink-button" title="撤销笔迹" aria-label="撤销笔迹" disabled={undoSlot === null}
              onClick={() => { if (undoSlot !== null) applyInk(undoSlot, documents[undoSlot]?.id ?? '', 'undo', true) }}><Undo2 size={15} /><span>撤销</span></button>
            <button className="ink-button ink-exit" title="退出画笔 (Esc)" aria-label="退出画笔" onClick={exitInk}><X size={15} /></button>
          </div>
        )}
        {!detached && !separated && <button className="command icon-command" title="版本对比：A 旧版，B 新版" aria-label="版本对比" disabled={!documents[0] || !documents[1]} onClick={() => { exitInk(); setCompareOpen(true) }}>
          <FileDiff size={16} /><span>版本对比</span></button>}
        {!detached && window.pdfCrossProbeDesktop?.listProjects && <button className="command icon-command" title={project ? `工程：${project.name}` : '本机工程'}
          aria-label="本机工程" onClick={() => void showProjects()}><FolderOpen size={16} /><span>{project ? `工程：${project.name}` : '工程'}</span></button>}
        <div className="segmented"><button title="色块描边" aria-pressed={!dim} onClick={() => { setDim(false); broadcast({ ...stateRef.current, dim: false }) }}><Square size={17} /></button><button title="PADS 高亮模式" aria-pressed={dim} onClick={() => { setDim(true); broadcast({ ...stateRef.current, dim: true }) }}><Spotlight size={17} /></button></div>
        {!detached && separated && <button className="command icon-command" title="恢复双栏" aria-label="恢复双栏" onClick={restore}><MonitorUp size={16} /><span>恢复双栏</span></button>}
        <div className="toolbox-menu-anchor" ref={viewMenuRef}>
          <button
            type="button"
            className="command icon-command"
            title="视图、分屏与窗口菜单"
            aria-label="视图与窗口"
            aria-haspopup="menu"
            aria-expanded={viewMenuOpen}
            aria-pressed={viewMenuOpen}
            onClick={() => { setToolboxOpen(false); setViewMenuOpen(value => !value) }}
          >
            <LayoutGrid size={16} />
            <span>视图</span>
            <ChevronDown size={13} />
          </button>
          {viewMenuOpen && (
            <div className="header-submenu" role="menu" aria-label="视图与窗口菜单">
              <button
                type="button"
                role="menuitem"
                aria-pressed={reviewTab === 'checklist' && !sidebarCollapsed}
                onClick={() => {
                  setViewMenuOpen(false)
                  setReviewTab('checklist')
                  setSidebarCollapsed(false)
                }}
              >
                <CheckSquare size={15} />
                <span>打勾核对栏{checklist.length > 0 ? `（${checklist.filter(i => i.checked).length}/${checklist.length}）` : ''}</span>
                <kbd>Alt+K</kbd>
              </button>
              {!detached && !separated && (
                <button
                  type="button"
                  role="menuitem"
                  title="互换 A/B 面板位置"
                  aria-pressed={swapped}
                  onClick={() => {
                    setViewMenuOpen(false)
                    setSwapped(value => !value)
                  }}
                >
                  <ArrowLeftRight size={15} />
                  <span>互换 A/B 面板位置</span>
                  <kbd>Alt+S</kbd>
                </button>
              )}
              {!detached && !separated && !narrow && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    title="左右分屏"
                    aria-pressed={!vertical}
                    onClick={() => {
                      setViewMenuOpen(false)
                      changeCollapsed(null)
                      setVertical(false)
                      persistSplits(splitSizes, false)
                    }}
                  >
                    <Columns2 size={15} />
                    <span>左右分屏</span>
                    <kbd>Alt+V</kbd>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    title="上下分屏"
                    aria-pressed={vertical}
                    onClick={() => {
                      setViewMenuOpen(false)
                      changeCollapsed(null)
                      setVertical(true)
                      persistSplits(splitSizes, true)
                    }}
                  >
                    <Rows2 size={15} />
                    <span>上下分屏</span>
                    <kbd>Alt+V</kbd>
                  </button>
                </>
              )}
              {!detached && (
                <button
                  type="button"
                  role="menuitem"
                  aria-label={separated ? '恢复双栏' : '双屏窗口'}
                  onClick={() => {
                    setViewMenuOpen(false)
                    if (separated) restore()
                    else separate()
                  }}
                >
                  <MonitorUp size={15} />
                  <span>{separated ? '恢复双栏' : '双屏窗口'}</span>
                </button>
              )}
              <hr className="submenu-sep" />
              <button
                type="button"
                role="menuitem"
                aria-label="新建窗口"
                onClick={() => {
                  setViewMenuOpen(false)
                  openNewWindow()
                }}
              >
                <Plus size={15} />
                <span>新建窗口</span>
                <kbd>{modKeyLabel}+Shift+N</kbd>
              </button>
            </div>
          )}
        </div>
        <div className="toolbox-menu-anchor" ref={toolboxMenuRef}>
          <button type="button" className="icon-button toolbox-trigger" title="工程小工具" aria-label="工程小工具"
            aria-haspopup="dialog" aria-expanded={toolboxOpen} aria-pressed={toolboxOpen}
            onClick={() => { setViewMenuOpen(false); setToolboxOpen(value => !value) }}>
            <Wrench size={16} />
          </button>
          {toolboxOpen && <div className="toolbox-popover" role="dialog" aria-label="选择工程小工具">
            <div className="toolbox-popover-header">
              <strong>工程小工具</strong>
              <span>点击新开独立窗口 · 纯本机运行</span>
            </div>
            <div className="toolbox-popover-body">
              {(['bom', 'calc'] as const).map(category => {
                const items = TOOL_DEFINITIONS.filter(item => item.category === category)
                if (!items.length) return null
                return <div className="toolbox-group" key={category}>
                  <div className="toolbox-group-label">{items[0].categoryLabel}</div>
                  <div className="toolbox-group-list">
                    {items.map(def => {
                      const Icon = toolIcons[def.id]
                      return <button key={def.id} type="button" className="toolbox-item" onClick={() => launchToolWindow(def.id)}>
                        <span className="toolbox-item-icon" aria-hidden="true"><Icon size={16} /></span>
                        <span className="toolbox-item-text">
                          <span className="toolbox-item-title-row">
                            <strong>{def.title}</strong>
                            <ExternalLink size={13} className="toolbox-item-ext" />
                          </span>
                          <span className="toolbox-item-sub">{def.subtitle}</span>
                        </span>
                      </button>
                    })}
                  </div>
                </div>
              })}
            </div>
          </div>}
        </div>
        <button className="command icon-command" title="偏好设置" aria-label="偏好设置" aria-expanded={settingsOpen} onClick={() => { setToolboxOpen(false); setViewMenuOpen(false); setSettingsOpen(true) }}><Settings size={16} /><span>设置</span></button>
        {['available', 'downloading', 'verifying', 'ready'].includes(updateStatus.phase) && <button className="command update-badge" onClick={() => setUpdateOpen(true)}><ArrowUpCircle size={16} />更新 v{updateStatus.version}</button>}
      </div>
    </header>
    {connectionError && <div className="error" role="alert">{connectionError}</div>}
    {projectMessage && !projectOpen && <div role="alert" className="error">{projectMessage}</div>}
    <input type="file" ref={sidecarInput} accept=".json,application/json" hidden onChange={event => {
      const file = event.currentTarget.files?.[0]
      if (file) void importSidecar(sidecarSlot.current, file)
      event.currentTarget.value = ''
    }} />
    <div className="workspace" inert={comparing || projectOpen || undefined}><aside className={`search-sidebar ${sidebarCollapsed ? 'is-collapsed' : ''}`} inert={sidebarCollapsed || undefined}>
      <div className="review-tabs" aria-label="侧栏视图">
        {([['search', '搜索'], ['outline', '目录'], ['thumbnails', '缩略图'], ['nets', '网络'], ['checklist', '打勾']] as const).map(([tab, label]) =>
          <button key={tab} aria-pressed={reviewTab === tab} onClick={() => setReviewTab(tab)}>
            {label}
            {tab === 'checklist' && checklist.length > 0 && (
              <small className="tab-mini-badge">{checklist.filter(item => item.checked).length}/{checklist.length}</small>
            )}
          </button>)}
      </div>
      {reviewTab === 'checklist' ? (
        <ChecklistPanel
          items={checklist}
          searchTerms={terms.map(t => t.value)}
          activeLabel={
            (activeTermIdRef.current ? terms.find(t => t.id === activeTermIdRef.current)?.value : terms.at(-1)?.value) ?? null
          }
          hitSummary={label => {
            const existing = terms.find(t => termKey(t.value) === termKey(label))
            const countFor = (slot: 0 | 1) => {
              const doc = statsDocuments[slot]
              if (!doc) return 0
              if (existing) return results[slot].get(existing.id)?.matches.length ?? 0
              return searchCombined(doc.search, searchAnnotations ? doc.annotationSearch : undefined, label, tolerant[slot]).matches.length
            }
            return { a: countFor(0), b: countFor(1) }
          }}
          onChange={next => updateChecklist(next, true)}
          onLocate={label => {
            const existing = termsRef.current.find(t => termKey(t.value) === termKey(label))
            if (existing) {
              const step = activeTermIdRef.current === existing.id ? 1 : undefined
              sendFocus(existing.id, undefined, undefined, step)
            } else {
              addTerms([label])
            }
          }}
        />
      ) : reviewTab !== 'search' ? <>
        <div className="review-tabs" aria-label="浏览文档">
          {visibleSlots.map(slot => <button key={slot} aria-pressed={reviewSlot === slot} onClick={() => { changeCollapsed(null); setActiveSlot(slot === 0 ? 0 : 1) }}>{slot === 0 ? '文档 A' : '文档 B'}</button>)}
        </div>
        <ReviewSidebar key={`${reviewSlot}:${documents[reviewSlot]?.id ?? ''}`} tab={reviewTab} slot={reviewSlot} session={documents[reviewSlot]}
          page={viewsRef.current[reviewSlot]?.page} net={netTerms[reviewSlot]} onNet={term => traceNet(reviewSlot, term)}
          onHit={(term, hits) => locateNet(reviewSlot, term, hits)} onJump={target => {
            const document = documents[reviewSlot]
            if (document) setJumps(current => current.map((item, i) => i === reviewSlot ? { ...target, id: crypto.randomUUID(), documentId: document.id } : item))
          }} />
      </> : <>
      <div className="sidebar-title"><h2>联动搜索</h2><span className="term-count-pill">{terms.length} 个关键词</span></div>
      <form onSubmit={event => { event.preventDefault(); addTerms(splitKeywords(input)); setInput('') }}>
        <textarea ref={searchInputRef} aria-label="关键词" placeholder={'每行输入位号或网络名\n例如：R3501 / VDD_IO'} value={input}
          onKeyDown={event => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && input.trim()) {
              event.preventDefault()
              addTerms(splitKeywords(input))
              setInput('')
            }
          }}
          onChange={event => setInput(event.target.value)} />
        <label className="search-annot-toggle" title="同时检索 PDF 元件注释与批注中的隐藏参数（如内部料号、封装、容值）">
          <input type="checkbox" checked={searchAnnotations} onChange={event => {
            const checked = event.target.checked
            stateRef.current = { ...stateRef.current, searchAnnotations: checked }
            setSearchAnnotations(checked)
            broadcast({ ...stateRef.current, searchAnnotations: checked })
          }} />
          <span>含元件注释</span>
          {totalAnnotations > 0 && <small title={`已索引 ${totalAnnotations} 处元件注释/批注`}>{totalAnnotations}</small>}
        </label>
        <button className="search-command" type="submit" disabled={!input.trim()}><Search size={15} />追加高亮</button>
      </form>
      <div className="results-heading"><h2>命中清单</h2><button title="清空关键词" disabled={!terms.length} onClick={() => { setKeywordState([]); broadcast({ ...stateRef.current, terms: [] }) }}><Trash2 size={15} /></button></div>
      <div className="term-list">{terms.length === 0 ? <div className="empty-terms">点击图纸上的位号/网络名，或在上方输入关键词开始双图联动定位</div> : terms.map(term => <section className="term-result" key={term.id}>
        <div className="term-heading"><button className="term-name" onClick={() => sendFocus(term.id)}><span className="swatch" style={{ background: term.color }} /><strong>{term.value}</strong></button>
          <button className="term-remove" title={`删除 ${term.value}`} onClick={() => { const next = termsRef.current.filter(value => value.id !== term.id); setKeywordState(next); broadcast({ ...stateRef.current, terms: next }) }}><X size={14} /></button></div>
        {[0, 1].map(slot => {
          const result = results[slot].get(term.id), counts = pageCounts[slot].get(term.id)!
          const position = positions[`${slot}:${term.id}`]
          const current = position?.documentId === statsDocuments[slot]?.id && position?.mode === result?.mode && result?.matches[position.index] ? position.index : -1
          const waitingPwd = passwordPrompts[slot] !== null || (slot === 0 && detached && remoteLeft?.waitingPassword)
          return <div className="document-result" key={slot}><div><b className={`doc-tag doc-tag-${slot}`}>{slot === 0 ? 'A' : 'B'}</b><span>{waitingPwd ? '等待密码' : !statsDocuments[slot] ? '未加载' : !statsDocuments[slot]?.ready ? `${result?.matches.length ?? 0} 处 · 索引中` : noText(slot) ? '仅查看' : result?.matches.length ? `${result.matches.length} 处` : statsDocuments[slot]?.indexFailures ? `未命中 · ${statsDocuments[slot]!.indexFailures} 页无文字` : '未命中'}</span>
            {result?.mode === 'tolerant' && !!result.matches.length && !noText(slot) && <small>容错</small>}</div>
            {!!result?.matches.length && <div className="match-navigation">
              <button title={`${term.value} · 文档 ${slot === 0 ? 'A' : 'B'} · 上一处`} onClick={() => sendFocus(term.id, undefined, slot, -1)}><ChevronLeft size={14} /></button>
              <span data-position={`${slot}:${term.value}`}>{current < 0 ? '未定位' : `${current + 1} / ${result.matches.length}`}</span>
              <button title={`${term.value} · 文档 ${slot === 0 ? 'A' : 'B'} · 下一处`} onClick={() => sendFocus(term.id, undefined, slot, 1)}><ChevronRight size={14} /></button>
            </div>}
            <PageLinks counts={counts} term={term.value} onPage={page => sendFocus(term.id, page, slot, 1)} />
          </div>
        })}
      </section>)}</div>
      <footer className="sidebar-footer"><span>PDF.js · {import.meta.env.DEV ? '开发验证版' : '离线引擎'}</span><span>{modKeyLabel}+F 搜索 · F3 跳处</span></footer>
      </>}
    </aside>
    <div ref={panesRef} className={`panes ${stacked ? 'vertical' : ''} ${visibleSlots.length === 1 ? 'single' : ''} ${panesAnimated ? 'panes-animated' : ''}`}
      style={visibleSlots.length === 2 ? (stacked
        ? { gridTemplateRows: `${visualSplit}fr ${activeCollapsed !== null ? 0 : 10}px ${100 - visualSplit}fr` }
        : { gridTemplateColumns: `${visualSplit}fr ${activeCollapsed !== null ? 0 : 10}px ${100 - visualSplit}fr` }) : undefined}>
      {visibleSlots.map((slot, index) => <Fragment key={slot}>{index === 1 && <div
        className={`pane-divider ${activeCollapsed !== null ? 'is-hidden' : ''} ${dragHint !== null ? 'collapse-hint' : ''}`}
        role="separator" tabIndex={activeCollapsed !== null ? -1 : 0} inert={activeCollapsed !== null || undefined}
        aria-label="调整文档面板大小" aria-orientation={stacked ? 'horizontal' : 'vertical'} aria-valuemin={15} aria-valuemax={85} aria-valuenow={Math.round(split)}
        title="拖动调整大小（拖到底可收起面板），双击重置" onPointerDown={event => startDividerDrag(event)}
        onPointerMove={moveDivider} onPointerUp={stopDividerDrag} onPointerCancel={stopDividerDrag}
        onDoubleClick={() => resizeSplit(50)} onKeyDown={event => {
          const decrease = stacked ? 'ArrowUp' : 'ArrowLeft', increase = stacked ? 'ArrowDown' : 'ArrowRight'
          if (event.key === decrease || event.key === increase) { event.preventDefault(); resizeSplit(split + (event.key === increase ? 2 : -2)) }
          else if (event.key === 'Home') { event.preventDefault(); resizeSplit(15) }
          else if (event.key === 'End') { event.preventDefault(); resizeSplit(85) }
        }}><span /></div>}<PdfPane slot={slot} session={documents[slot]} error={errors[slot]} loading={loading[slot]}
         ink={ink[slot]} inkTool={inkTool} onInk={action => applyInk(slot, documents[slot]?.id ?? '', action, true)} onExitInk={exitInk}
        cachePixels={windowCachePixels === null ? undefined : Math.floor(windowCachePixels / visibleSlots.length)}
        collapsed={activeCollapsed === slot} transitioning={transitioningSlot === slot}
        dimOpacity={settings.dimOpacity} autoFitOnLoad={settings.autoFitOnLoad} annotationHoverPreview={settings.annotationHoverPreview}
        rotationTrigger={rotationTriggers[slot]} mirrorTrigger={mirrorTriggers[slot]} rulerTrigger={rulerTriggers[slot]}
        defaultReadingMode={settings.defaultReadingMode} continuousMode={settings.continuousMode} restoreView={viewsRef.current[slot]}
        passwordPrompt={passwordPrompts[slot]} matches={colored[slot]} navigation={navigation[slot]} dim={dim} tolerant={tolerant[slot]} samples={samples}
        onActivate={() => setActiveSlot(slot as 0 | 1)}
        onFile={file => void loadFile(slot, file)} onSample={name => void loadSample(slot, name)}
        onClose={() => closeDocument(slot)}
        onPasswordSubmit={password => submitPassword(slot, password)} onPasswordCancel={() => cancelPassword(slot)}
        onTerm={(value, selection) => reviewTab === 'nets' && !sidebarCollapsed ? traceNet(slot, value) : addTerms([value], { slot, selection })}
        onSearchValue={value => { setSidebarCollapsed(false); setReviewTab('search'); addTerms([value]) }}
        active={reviewSlot === slot && !comparing} viewHistory={histories[slot]} onViewHistory={history => applySlotHistory(slot, history)}
        jump={jumps[slot] ?? undefined} onTraceSelection={text => traceNet(slot, text)} onSidecar={kind => sidecar(slot, kind)}
        printHandleRef={panePrintRefs[slot as 0 | 1]}
        onViewChange={(_documentId, _page, view) => { if (view) { viewsRef.current[slot] = view; channel.current?.postMessage({ type: 'view', slot, view }); scheduleProjectSave() } }}
        onTolerant={value => { const next = tolerant.map((item, index) => index === slot ? value : item); setTolerant(next); broadcast({ ...stateRef.current, tolerant: next }) }} /></Fragment>)}
      {visibleSlots.length === 2 && ([0, 1] as const).map(slot => {
        const visible = activeCollapsed === slot
        const isStartEdge = slot === firstSlot
        const label = `展开文档 ${slot === 0 ? 'A' : 'B'}`
        return <button key={`expand-${slot}`} type="button"
          className={`pane-collapse-tab ${isStartEdge ? 'edge-start' : 'edge-end'} ${visible ? 'is-visible' : ''}`}
          aria-label={label} title={`${label}（点击展开或向内拖动）`} inert={!visible || undefined}
          onPointerDown={event => startDividerDrag(event, slot)} onPointerMove={moveDivider} onPointerUp={stopDividerDrag} onPointerCancel={stopDividerDrag}
          onClick={() => { if (suppressTabClickRef.current) { suppressTabClickRef.current = false; return } changeCollapsed(null) }}>
          <svg className="collapse-triangle" width="11" height="12" viewBox="0 0 12 14" aria-hidden="true">
            <path d="M9.5 2.2L2.5 7L9.5 11.8Z" fill="currentColor" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          </svg>
        </button>
      })}
    </div></div>
    {projectOpen && <div className="modal-backdrop" onClick={() => { if (!projectBusy) setProjectOpen(false) }}>
      <section className="project-dialog" role="dialog" aria-modal="true" aria-label="本机工程" onClick={event => event.stopPropagation()}>
        <header><h2>本机工程</h2><button aria-label="关闭工程面板" disabled={projectBusy} onClick={() => setProjectOpen(false)}><X size={17} /></button></header>
        <p>仅保存本机文件引用、批注及查看位置，不复制文件，也不保存密码。</p>
        {project && <p>当前工程：<strong>{project.name}</strong></p>}
        {projectMessage && <p role="alert" className="error">{projectMessage}</p>}
        {projectBusy && <p role="status">正在处理工程…</p>}
        <div className="project-files">
          {([0, 1] as const).map(slot => <button key={slot} disabled={projectBusy} onClick={() => void projectOperation(async () => {
            const file = await window.pdfCrossProbeDesktop?.selectProjectFile?.('pdf')
            if (!file || !confirmDiscard([slot])) return
            changeCollapsed(null)
            void loadBytesToSlot(slot, file.name, file.bytes, undefined, file)
            setProjectOpen(false)
          })}>选择本机 PDF · {slot === 0 ? 'A' : 'B'}</button>)}
          <button disabled={projectBusy} onClick={() => void projectOperation(async () => {
            const file = await window.pdfCrossProbeDesktop?.selectProjectFile?.('bom')
            if (file) { setBom(file); if (projectRef.current) await saveProject() }
          })}>关联 BOM</button>
          {projectBomName && <><span>{projectBomName}</span>
            <button disabled={projectBusy} onClick={() => void projectOperation(async () => { if (projectBom.current) await window.pdfCrossProbeDesktop?.openProjectBom?.(projectBom.current.token) })}>在 BOM 体检中打开</button>
            <button disabled={projectBusy} onClick={() => setBom(null)}>取消关联</button></>}
        </div>
        <form onSubmit={event => {
          event.preventDefault()
          void projectOperation(async () => {
            if (projectRef.current) await saveProject()
            await saveProject(projectName.trim())
            setProjectName('')
            setProjectList(await window.pdfCrossProbeDesktop?.listProjects?.() ?? [])
          })
        }}>
          <input aria-label="工程名称" maxLength={80} placeholder="命名当前工程" value={projectName} onChange={event => setProjectName(event.target.value)} />
          <button className="search-command" type="submit" disabled={projectBusy || !projectName.trim() || !documents.some(Boolean)}>保存为工程</button>
        </form>
        <div className="project-list">
          {projectList.map(item => <div className="project-row" key={item.id}>
            <button className="review-page" disabled={projectBusy}
              onClick={() => void restoreProject(item.id)}>{item.name}{item.id === project?.id ? '（当前）' : ''}</button>
            <button className="project-delete" type="button" disabled={projectBusy} aria-label={`删除工程：${item.name}`} title="删除工程"
              onClick={() => void deleteSavedProject(item)}><X size={16} aria-hidden="true" /></button>
          </div>)}
          {!projectList.length && <small>尚无已保存的工程。</small>}
        </div>
        {projectIssue && <div className="project-issues" role="status">
          <strong>工程尚未打开，原窗口内容已保留。</strong>
          {projectIssue.issues.map(issue => <p key={issue.key}><span>{issue.name} · {issue.message}</span>
            <button disabled={projectBusy} onClick={() => void restoreProject(projectIssue.id, issue)}>重新定位 {issue.key === 'bom' ? 'BOM' : issue.key === 0 ? 'A' : 'B'}</button></p>)}
          <button disabled={projectBusy} onClick={() => void restoreProject(projectIssue.id)}>重试打开</button>
        </div>}
      </section>
    </div>}
    {settingsOpen && <div className="modal-backdrop" onClick={() => setSettingsOpen(false)}>
      <div className="settings-modal" role="dialog" aria-modal="true" aria-label="偏好设置" onClick={event => event.stopPropagation()}>
        <header className="modal-header">
          <div><h2>偏好设置</h2><span>定制外观主题、看图体验与系统右键打开行为</span></div>
          <button className="icon-button" aria-label="关闭设置" onClick={() => setSettingsOpen(false)}><X size={17} /></button>
        </header>
        <div className="modal-body">
          <section className="setting-section">
            <h3>外观主题</h3>
            <div className="theme-options" role="radiogroup" aria-label="外观主题">
              {([
                ['light', '浅色清爽', Sun],
                ['dark', '暗黑 CAD', Moon],
                ['system', '跟随系统', Monitor],
              ] as const).map(([value, label, Icon]) => (
                <button key={value} type="button" role="radio" aria-checked={settings.theme === value}
                  className={`theme-card ${settings.theme === value ? 'is-active' : ''}`}
                  onClick={() => updateSettings({ theme: value })}>
                  <Icon size={16} /><span>{label}</span>
                </button>
              ))}
            </div>
            <h3>界面风格</h3>
            <div className="style-options" role="radiogroup" aria-label="界面风格">
              {THEME_STYLES.map(styleDef => {
                const swatch = getThemeStyleSwatch(styleDef, resolvedTheme, systemAccent)
                const active = settings.themeStyle === styleDef.id
                const badgeText = styleDef.id === 'material_you' && systemAccent ? '跟随系统色' : styleDef.badge
                return (
                  <button key={styleDef.id} type="button" role="radio" aria-checked={active}
                    className={`style-card ${active ? 'is-active' : ''}`}
                    onClick={() => updateSettings({ themeStyle: styleDef.id })}>
                    <span className="style-preview" data-preview={styleDef.id} aria-hidden="true" style={{
                      '--preview-bg': swatch.bg,
                      '--preview-surface': swatch.surface,
                      '--preview-accent': swatch.accent,
                      '--preview-border': swatch.border,
                    } as React.CSSProperties}>
                      <span className="style-preview-top"><span className="style-preview-dot" /></span>
                      <span className="style-preview-body">
                        <span className="style-preview-side" />
                        <span className="style-preview-main"><span className="style-preview-pill" /></span>
                      </span>
                    </span>
                    <span className="style-card-meta">
                      <span className="style-card-title">
                        <strong>{styleDef.name}</strong>
                        <span className="style-card-badge">{badgeText}</span>
                      </span>
                      <span className="style-card-desc">{styleDef.description}</span>
                    </span>
                    {active && <Check size={15} className="style-card-check" aria-hidden="true" />}
                  </button>
                )
              })}
            </div>
          </section>
          <section className="setting-section">
            <h3>看图与高亮偏好</h3>
            <label className="setting-toggle">
              <div><strong>图纸护眼暗底模式</strong><span>将白底 PDF 图纸转为柔和深灰/黑底并保留红蓝等彩色区分；搜索框、红笔批注、截图与打印仍保持清晰原色</span></div>
              <input type="checkbox" aria-label="图纸护眼暗底模式" checked={settings.darkPaper} onChange={event => updateSettings({ darkPaper: event.target.checked })} />
            </label>
            <div className="setting-row setting-column">
              <label htmlFor="reading-mode">阅读模式</label>
              <select id="reading-mode" aria-label="阅读模式" value={settings.defaultReadingMode}
                onChange={event => updateSettings({
                  defaultReadingMode: event.target.value as ReadingMode,
                  ...(event.target.value === 'off' ? {} : { continuousMode: event.target.value as ReadingMode }),
                })}>
                <option value="off">不翻页</option>
                <option value="continuous-scroll">多页滚动</option>
                <option value="wheel-page">单页</option>
              </select>
            </div>
            <div className="setting-row">
              <div><strong>聚光灯遮罩浓度</strong><span>调节 PADS 聚光灯模式下非命中区域的变暗程度</span></div>
              <div className="slider-control">
                <input type="range" aria-label="聚光灯遮罩浓度" min={25} max={85} step={1}
                  value={Math.round(settings.dimOpacity * 100)}
                  onChange={event => updateSettings({ dimOpacity: Number(event.target.value) / 100 })} />
                <span>{Math.round(settings.dimOpacity * 100)}%</span>
              </div>
            </div>
            <label className="setting-toggle">
              <div><strong>默认开启 PADS 聚光灯模式</strong><span>启动应用时默认使用聚光灯高亮</span></div>
              <input type="checkbox" checked={settings.defaultDim} onChange={event => {
                const checked = event.target.checked
                updateSettings({ defaultDim: checked })
                setDim(checked); broadcast({ ...stateRef.current, dim: checked })
              }} />
            </label>
            <label className="setting-toggle">
              <div><strong>默认开启强制容错匹配</strong><span>启动时对 A / B 面板默认勾选子串容错</span></div>
              <input type="checkbox" checked={settings.defaultTolerant} onChange={event => {
                const checked = event.target.checked
                updateSettings({ defaultTolerant: checked })
                const next = [checked, checked]
                setTolerant(next); broadcast({ ...stateRef.current, tolerant: next })
              }} />
            </label>
            <label className="setting-toggle">
              <div><strong>元件注释开启悬停预览</strong><span>在「查看元件注释」模式下，鼠标在元件框停稳约 0.45 秒自动预览；关闭后仅点击元件才弹出</span></div>
              <input type="checkbox" checked={settings.annotationHoverPreview} onChange={event => updateSettings({ annotationHoverPreview: event.target.checked })} />
            </label>
            <label className="setting-toggle">
              <div><strong>打开 PDF 时自动整页适配</strong><span>加载新图纸后自动缩放到完整显示第 1 页</span></div>
              <input type="checkbox" checked={settings.autoFitOnLoad} onChange={event => updateSettings({ autoFitOnLoad: event.target.checked })} />
            </label>
            <label className="setting-toggle">
              <div><strong>记忆分屏布局与比例</strong><span>下次启动时自动恢复上次的分屏方向与拖拽比例</span></div>
              <input type="checkbox" checked={settings.rememberLayout} onChange={event => updateSettings({ rememberLayout: event.target.checked, savedVertical: vertical, savedSplits: splitSizes })} />
            </label>
          </section>
          <section className="setting-section">
            <h3>外部打开与系统集成</h3>
            <div className="setting-row">
              <div><strong>从资源管理器打开 PDF 时每次选择工作区</strong><span>跨平台支持 Windows / macOS / Linux：可选新建独立 A/B 工作区，或放入已有工作区的 A/B；若目标已有图纸，会先显示原文件名并确认替换</span></div>
            </div>
            {shellStatus?.supported && <div className="shell-integration-card">
              <div className="shell-info">
                <strong><ExternalLink size={15} />{shellStatus.platform === 'linux' ? 'Linux 桌面入口与「打开方式」关联' : 'Windows 右键菜单与 PDF 文件关联'}</strong>
                <span>{shellStatus.platform === 'linux'
                  ? '无需管理员权限，一键写入当前登录用户的个人桌面关联配置（支持直接打开 / 作为 A 图打开 / 作为 B 图打开及系统「打开方式」列表）。'
                  : '无需管理员权限（仅写入当前登录用户的个人配置区）：支持独立开关 PDF 置顶右键菜单、是否关联 .pdf 文件类型，以及 Windows 11 一级右键菜单直显。'}</span>
              </div>
              <div className="shell-actions">
                <span className={`shell-status-badge ${shellStatus.enabled ? 'is-enabled' : ''}`}>
                  {shellStatus.enabled
                    ? <><Check size={13} />{shellStatus.contextMenu && !shellStatus.pdfAssociation
                      ? '已启用右键菜单（未关联 PDF）'
                      : !shellStatus.contextMenu && shellStatus.pdfAssociation
                        ? '已关联 PDF 文件（未加右键项）'
                        : '已启用系统右键关联'}</>
                    : '未注册系统关联'}
                </span>
                <button type="button" className={shellStatus.enabled ? 'command' : 'search-command'} disabled={shellBusy}
                  onClick={() => void toggleShellIntegration(!shellStatus.enabled)}>
                  {shellStatus.enabled ? '取消右键与关联' : '注册右键与打开方式'}
                </button>
              </div>
              {shellStatus.platform !== 'linux' && (
                <div className="shell-sub-options">
                  <label className="setting-toggle">
                    <div>
                      <strong>PDF 右键快捷菜单（直接打开 / 作为 A 图 / 作为 B 图）</strong>
                      <span>在 PDF 右键菜单置顶显示三项快捷入口，可单独启用而不改变双击默认阅读器</span>
                    </div>
                    <input
                      type="checkbox"
                      aria-label="PDF 右键快捷菜单"
                      disabled={shellBusy}
                      checked={shellStatus.contextMenu ?? shellStatus.enabled}
                      onChange={event => void toggleShellIntegration({ contextMenu: event.target.checked })}
                    />
                  </label>
                  <label className="setting-toggle">
                    <div>
                      <strong>关联 .pdf 文件类型（加入一级「打开方式」与默认应用候选）</strong>
                      <span>开启后在 Win11 右键一级「打开方式」中直接可选本程序；设为系统默认后双击或右键首行「打开」即可直达</span>
                    </div>
                    <input
                      type="checkbox"
                      aria-label="关联 .pdf 文件类型"
                      disabled={shellBusy}
                      checked={shellStatus.pdfAssociation ?? shellStatus.enabled}
                      onChange={event => void toggleShellIntegration({ pdfAssociation: event.target.checked })}
                    />
                  </label>
                  {(shellStatus.pdfAssociation ?? shellStatus.enabled) && window.pdfCrossProbeDesktop?.openDefaultApps && (
                    <div className="shell-inline-action">
                      <span>如需双击 `.pdf` 直接由本程序打开，可在系统设置中确认一次默认 PDF 应用：</span>
                      <button
                        type="button"
                        className="command"
                        disabled={shellBusy}
                        onClick={() => void window.pdfCrossProbeDesktop?.openDefaultApps?.().catch(() => {})}
                      >
                        <ExternalLink size={14} />系统默认应用设置
                      </button>
                    </div>
                  )}
                  {shellStatus.isWindows11 && (
                    <label className="setting-toggle">
                      <div>
                        <strong>Windows 11 一级右键菜单直显（免点“显示更多选项”）</strong>
                        <span>Windows 11 默认将未带应用商店证书的绿色便携软件菜单折叠进二级菜单；开启后在当前登录用户的个人配置区启用完整一级右键菜单（资源管理器全局生效，随时可恢复）</span>
                      </div>
                      <input
                        type="checkbox"
                        aria-label="Windows 11 一级右键菜单直显"
                        disabled={shellBusy}
                        checked={Boolean(shellStatus.win11ClassicMenu)}
                        onChange={event => void toggleShellIntegration({ win11ClassicMenu: event.target.checked })}
                      />
                    </label>
                  )}
                  {explorerRestartPending && window.pdfCrossProbeDesktop?.restartExplorer && (
                    <div className="shell-inline-action">
                      <span>Windows 11 一级右键菜单配置已写入，重启资源管理器或重新登录后生效：</span>
                      <button type="button" className="command" disabled={shellBusy} onClick={() => void handleRestartExplorer()}>
                        <RefreshCw size={14} />立即重启资源管理器生效
                      </button>
                    </div>
                  )}
                </div>
              )}
              {shellError && <div role="alert" className="error">{shellError}</div>}
            </div>}
            {shellStatus && !shellStatus.supported && shellStatus.platform === 'darwin' && <div className="setting-row">
              <div><strong>macOS 访达（Finder）与程序坞集成</strong><span>将应用放入「应用程序」目录后，系统会自动识别 PDF「打开方式」，也支持直接将 PDF 拖到程序坞图标打开</span></div>
            </div>}
          </section>
          <section className="setting-section shortcut-section">
            {window.pdfCrossProbeDesktop && <><h3>软件更新</h3>
              <label className="setting-toggle"><strong>自动检查 GitHub 更新</strong>
                <input type="checkbox" checked={settings.autoCheckUpdates} onChange={event => updateSettings({ autoCheckUpdates: event.target.checked })} />
              </label>
              <div className="update-row"><span>当前版本 v{updateStatus.currentVersion}</span>
                <button className="command" disabled={['checking', 'downloading', 'verifying', 'installing'].includes(updateStatus.phase)}
                  onClick={() => { setUpdateOpen(true); void window.pdfCrossProbeDesktop?.checkForUpdates(true).then(setUpdateStatus) }}><RefreshCw size={15} />检查更新</button>
              </div>
            </>}
            <h3>全局快捷键</h3>
            <div className="shortcut-grid">
              <div><kbd>{modKeyLabel} + F</kbd><span>聚焦关键词搜索框</span></div>
              <div><kbd>{modKeyLabel} + P</kbd><span>打印图纸或工具报告</span></div>
              <div><kbd>F3 / Shift+F3</kbd><span>下一处 / 上一处命中</span></div>
              <div><kbd>R / H</kbd><span>旋转 90° / 水平镜像图纸</span></div>
              <div><kbd>M</kbd><span>开启图面标尺测距 (mm/mil)</span></div>
              <div><kbd>Alt + K</kbd><span>打开焊接/调试「打勾」栏</span></div>
              <div><kbd>Alt + S / V</kbd><span>互换 A/B / 切换分屏方向</span></div>
              <div><kbd>{modKeyLabel} + 滚轮</kbd><span>以鼠标为中心缩放图纸</span></div>
            </div>
            <div className="update-row">
              <span>新功能使用引导</span>
              <button type="button" className="command" onClick={() => {
                setSettingsOpen(false)
                setGuideHoverChoice(settings.annotationHoverPreview)
                setGuideOpen(true)
              }}><Sparkles size={14} />重新查看引导</button>
            </div>
          </section>
        </div>
      </div>
    </div>}
    {guideOpen && !externalRequest && (
      <OnboardingGuide
        version={packageInfo.version}
        hoverChoice={guideHoverChoice}
        onHoverChoiceChange={setGuideHoverChoice}
        onComplete={completeGuide}
        layoutKey={`${sidebarCollapsed}-${swapped}-${vertical}-${collapsedPane}`}
      />
    )}
    {updateOpen && <div className="modal-backdrop" onClick={() => setUpdateOpen(false)}>
      <div className="settings-modal" role="dialog" aria-modal="true" aria-label="软件更新" onClick={event => event.stopPropagation()}>
        <header className="modal-header"><h2>软件更新</h2><button aria-label="关闭更新" onClick={() => setUpdateOpen(false)}><X size={17} /></button></header>
        <div className="modal-body">
          <p>当前版本 v{updateStatus.currentVersion}{updateStatus.version && updateStatus.version !== updateStatus.currentVersion ? ` · 新版本 v${updateStatus.version}` : ''}</p>
          {updateStatus.phase === 'checking' && <p role="status">正在检查更新</p>}
          {updateStatus.notes && <ReleaseNotes notes={updateStatus.notes}
            onOpenRelease={window.pdfCrossProbeDesktop ? target => void window.pdfCrossProbeDesktop?.openUpdatePage(target) : undefined} />}
          {updateStatus.message && <p role="status">{updateStatus.message}</p>}
          {['downloading', 'verifying'].includes(updateStatus.phase) && <><progress aria-label="更新下载进度" value={updateStatus.progress ?? 0} max={100} />
            <span>{updateStatus.phase === 'verifying' ? '正在校验签名和文件' : `${updateStatus.progress ?? 0}%`}</span>
            <button className="command" onClick={() => void window.pdfCrossProbeDesktop?.cancelUpdate()}>取消下载</button></>}
          {updateStatus.phase === 'available' && <button className="search-command" onClick={() => void window.pdfCrossProbeDesktop?.downloadUpdate().then(setUpdateStatus)}><Download size={16} />下载更新</button>}
          {updateStatus.phase === 'ready' && <><p>安装将关闭所有查看器窗口。原图不会修改，加密图纸需重新输入密码。</p>
            <button className="search-command" onClick={() => {
              if (window.confirm('关闭所有查看器窗口并重启安装更新？')) void window.pdfCrossProbeDesktop?.installUpdate().then(setUpdateStatus)
                .catch(error => { setUpdateOpen(false); setConnectionError(nameError(error)) })
            }}><RefreshCw size={16} />重启全部窗口并安装</button></>}
          {updateStatus.phase === 'error' && <button className="command" onClick={() => void window.pdfCrossProbeDesktop?.checkForUpdates(true).then(setUpdateStatus)}><RefreshCw size={16} />重试检查</button>}
          <button className="command" onClick={() => void window.pdfCrossProbeDesktop?.openUpdatePage()}><ExternalLink size={16} />GitHub 手动下载</button>
        </div>
      </div>
    </div>}
    {externalRequest && <div className="modal-backdrop">
      <div className="settings-modal external-open-modal" role="dialog" aria-modal="true" aria-label="选择打开位置" onClick={event => event.stopPropagation()}>
        <header className="modal-header">
          <div className="external-open-heading">
            <h2>{externalConfirm ? '确认替换已有图纸' : '选择打开位置'}</h2>
            <span className="external-file-summary" title={externalRequest.files.map(item => item.name).join(' · ')}>
              {externalRequest.paired
                ? `A：${externalRequest.files[0]?.name} · B：${externalRequest.files[1]?.name}`
                : externalRequest.files[0]?.name}
              {externalRequest.preferredSlot !== null ? ` · 右键指定 ${externalRequest.preferredSlot === 0 ? 'A' : 'B'}` : ''}
              {externalRequest.queueRemaining > 0 ? ` · 还有 ${externalRequest.queueRemaining} 份待选择` : ''}
            </span>
          </div>
          <button className="icon-button" aria-label="取消外部打开" disabled={externalSubmitting} onClick={() => void cancelExternalOpen()}><X size={17} /></button>
        </header>
        {externalNotice && <div role="alert" className="error external-open-notice">{externalNotice}</div>}
        <div className="modal-body external-open-body">
          {externalConfirm ? <>
            <p className="replace-confirm-lead">工作区 {externalConfirm.workspaceNumber} 的目标位置已有图纸，确认后将替换：</p>
            <div className="replace-confirm-list">
              {externalConfirm.replaced.map(item => <div key={item.slotLabel} className="replace-confirm-item">
                <span className={`doc-tag ${item.slotLabel === 'B' ? 'doc-tag-1' : ''}`}>{item.slotLabel}</span>
                <div className="replace-confirm-names">
                  <div title={item.oldName}><strong>原图纸：</strong><span>{item.oldName}</span></div>
                  <div title={item.newName}><strong>新图纸：</strong><span>{item.newName}</span></div>
                </div>
              </div>)}
            </div>
            <div className="external-confirm-actions">
              <button type="button" className="command" disabled={externalSubmitting} onClick={() => setExternalConfirm(null)}>返回重选</button>
              <button type="button" autoFocus className="search-command" disabled={externalSubmitting}
                onClick={() => void submitExternalOpen({ sessionId: externalConfirm.sessionId, expectedSlotIds: externalConfirm.expectedSlotIds }, externalConfirm.slot)}>确认替换</button>
            </div>
          </> : <>
            <div className="workspace-card is-new" data-workspace-target="new">
              <div className="workspace-card-info">
                <strong><Plus size={15} />新建独立工作区</strong>
                <span>创建独立的 A/B 查看窗口，与已有工作区的搜索和定位互不影响</span>
              </div>
              <div className="workspace-card-actions">
                {externalRequest.paired ? (
                  <button type="button" autoFocus className="search-command" disabled={externalSubmitting}
                    onClick={() => void submitExternalOpen('new', null)}>新建工作区并载入 A + B</button>
                ) : <>
                  <button type="button" autoFocus={externalRequest.preferredSlot !== 1}
                    className={externalRequest.preferredSlot === 1 ? 'command' : 'search-command'} disabled={externalSubmitting}
                    onClick={() => void submitExternalOpen('new', 0)}>新建工作区 · 放入 A</button>
                  <button type="button" autoFocus={externalRequest.preferredSlot === 1}
                    className={externalRequest.preferredSlot === 1 ? 'search-command' : 'command'} disabled={externalSubmitting}
                    onClick={() => void submitExternalOpen('new', 1)}>新建工作区 · 放入 B</button>
                </>}
              </div>
            </div>
            {externalRequest.workspaces.length > 0 && <div className="setting-section">
              <h3>放入已有工作区</h3>
              <div className="workspace-list">
                {externalRequest.workspaces.map(workspace => <div key={workspace.sessionId} className="workspace-card"
                  data-workspace-number={workspace.workspaceNumber} data-workspace-session={workspace.sessionId}>
                  <div className="workspace-card-top">
                    <strong>工作区 {workspace.workspaceNumber}</strong>
                    <div className="workspace-badges">
                      {workspace.isCurrent && <span className="workspace-badge">当前窗口</span>}
                      {workspace.separated && <span className="workspace-badge">双屏 B 已分离</span>}
                    </div>
                  </div>
                  <div className="workspace-slots">
                    <div className="workspace-slot-line" title={slotStatusText(workspace.slots[0])}>
                      <span className="doc-tag">A</span>
                      <span className={workspace.slots[0].status === 'empty' ? 'is-empty' : ''}>{slotStatusText(workspace.slots[0])}</span>
                    </div>
                    <div className="workspace-slot-line" title={slotStatusText(workspace.slots[1])}>
                      <span className="doc-tag doc-tag-1">B</span>
                      <span className={workspace.slots[1].status === 'empty' ? 'is-empty' : ''}>{slotStatusText(workspace.slots[1])}</span>
                    </div>
                  </div>
                  <div className="workspace-card-actions">
                    {externalRequest.paired ? (
                      <button type="button" className="command" aria-label={`工作区 ${workspace.workspaceNumber} 载入 A 和 B`} disabled={externalSubmitting}
                        onClick={() => chooseWorkspaceTarget(workspace, null)}>
                        {workspace.slots[0].status === 'empty' && workspace.slots[1].status === 'empty' ? '载入 A + B（空）' : '载入 A + B（替换确认）'}
                      </button>
                    ) : <>
                      <button type="button" className={externalRequest.preferredSlot === 0 ? 'search-command' : 'command'}
                        aria-label={`工作区 ${workspace.workspaceNumber} ${workspace.slots[0].status === 'empty' ? '放入 A' : '替换 A'}`}
                        disabled={externalSubmitting} onClick={() => chooseWorkspaceTarget(workspace, 0)}>
                        {workspace.slots[0].status === 'empty' ? '放入 A（空）' : '替换 A'}
                      </button>
                      <button type="button" className={externalRequest.preferredSlot === 1 ? 'search-command' : 'command'}
                        aria-label={`工作区 ${workspace.workspaceNumber} ${workspace.slots[1].status === 'empty' ? '放入 B' : '替换 B'}`}
                        disabled={externalSubmitting} onClick={() => chooseWorkspaceTarget(workspace, 1)}>
                        {workspace.slots[1].status === 'empty' ? '放入 B（空）' : '替换 B'}
                      </button>
                    </>}
                  </div>
                </div>)}
              </div>
            </div>}
            <div className="external-open-footer">
              <button type="button" className="command" disabled={externalSubmitting} onClick={() => void cancelExternalOpen()}>取消本次打开</button>
            </div>
          </>}
        </div>
      </div>
    </div>}
    {comparing && documents[0] && documents[1] && <RevisionCompare old={documents[0]} next={documents[1]}
      budget={windowCachePixels ?? undefined} onClose={() => setCompareOpen(false)} />}
    {printSession && (
      <PrintDialog
        availableSlots={printSession.availableSlots}
        initialSlot={printSession.initialSlot}
        contexts={printSession.contexts}
        documents={documents}
        ink={ink}
        colored={colored}
        cachePixels={windowCachePixels ?? undefined}
        onGetPrinters={window.pdfCrossProbeDesktop?.getPrinters ? () => window.pdfCrossProbeDesktop!.getPrinters!() : undefined}
        onPrintDesktop={window.pdfCrossProbeDesktop?.print ? opts => window.pdfCrossProbeDesktop!.print!(opts) : undefined}
        onClose={() => setPrintSession(null)}
      />
    )}
  </main>
}
export default App