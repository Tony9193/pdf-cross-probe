import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { TextLayer } from 'pdfjs-dist'
import type { PDFPageProxy, RenderTask } from 'pdfjs-dist'
// Lucide names left/right mirror around a vertical axis `FlipVertical2`.
import { ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Copy, Ellipsis, FilePlus2, FlipVertical2, Hand, Lock, MessageSquareText, MousePointer2, Pin, RotateCw, Ruler, Scan, Search, SlidersHorizontal, X, ZoomIn, ZoomOut } from 'lucide-react'
import { getPageAnnotations, getPageText, indexPage } from './pdf'
import type { PageAnnotation } from './annotations'
import InkLayer from './InkLayer'
import type { InkAction, InkState, InkTool } from './ink'
import RulerLayer from './RulerLayer'
import type { RulerSegment } from './RulerLayer'
import { computeCalibrationFactor, formatRulerValue, measureRulerPoints } from './ruler'
import type { RulerUnit } from './ruler'
import type { DocumentSession, PageIndex } from './pdf'
import { keywordAt } from './search'
import type { Match } from './search'
import { emptyViewHistory, flowPage, pageLayout, stepViewHistory, visiblePages, wheelPage } from './reading'
import type { ReadingMode, ViewHistory, ViewSnapshot, WheelState } from './reading'
import { acquirePdfRenderSlot as acquireRenderSlot } from './renderQueue'
import { needsDetail, overlap } from './detailRegion'
import type { DetailRegion, Region } from './detailRegion'
import { captureDrawing, domBox, downloadBlob } from './drawingCapture'
import type { PrintViewportSlice } from './printDrawing'
import { intersectBoxes } from './reviewRaster'
import type { Box } from './reviewRaster'
import 'pdfjs-dist/web/pdf_viewer.css'

export type ColoredMatch = Match & { term: string; color: string }
export type Navigation = { id: string; documentId: string; term: string; match: Match; preservePosition?: boolean }
export type PanePrintContext = {
  pageNumber: number
  rotation: number
  viewportSlice: PrintViewportSlice | null
}
export type PanePrintHandle = {
  getPrintContext: () => PanePrintContext
}
export type PasswordPrompt = { id: string; name: string; incorrect: boolean; attempts: number }
export type TextSelection = { page: number; start: number; length: number }
type Rectangle = { left: number; top: number; width: number; height: number; term: string; color: string; start: number; length: number; annotationId?: string }
type ProjectedAnnotation = { item: PageAnnotation; left: number; top: number; width: number; height: number }
type ActiveAnnotationCard = {
  page: number
  annotation: PageAnnotation
  pinned: boolean
  anchor: { left: number; top: number; right: number; bottom: number }
}
type SharedAnnotationController = {
  active: boolean
  activeCard: { page: number; id: string; pinned: boolean } | null
  onHotspotEnter: (page: number, annotation: PageAnnotation, element: HTMLElement, clientX: number, clientY: number) => void
  onHotspotMove: (page: number, annotation: PageAnnotation, element: HTMLElement, clientX: number, clientY: number) => void
  onHotspotLeave: (page: number, annotation: PageAnnotation) => void
  onHotspotClick: (page: number, annotation: PageAnnotation, element: HTMLElement) => void
}
type SharedRulerController = {
  active: boolean
  unit: RulerUnit
  calibrationFactor: number
  segment: RulerSegment | null
  onChange: (next: RulerSegment | null) => void
}
const hoverSettleDelayMs = 450
const hoverMoveResetPx = 3
const maxScale = 32
const detailPixelBudget = 6000000
const maxCachedTextDivs = 30000
type OperationBounds = {
  length: number
  isEmpty(index: number): boolean
  minX(index: number): number; maxX(index: number): number
  minY(index: number): number; maxY(index: number): number
}
type PreparedPage = {
  key: string; index: PageIndex; divs: HTMLElement[]; buffer: HTMLCanvasElement
  layer: HTMLDivElement; width: number; height: number; page: PDFPageProxy; error: string; textReady: boolean
  raster: { precision?: DetailRegion & { buffer: HTMLCanvasElement } }
  bounds?: OperationBounds
}

function projectPdfRect(
  vp: ReturnType<PDFPageProxy['getViewport']>,
  rect: [number, number, number, number],
): { left: number; top: number; width: number; height: number } {
  const [vx1, vy1] = vp.convertToViewportPoint(rect[0], rect[1]) as [number, number]
  const [vx2, vy2] = vp.convertToViewportPoint(rect[2], rect[3]) as [number, number]
  return {
    left: Math.min(vx1, vx2),
    top: Math.min(vy1, vy2),
    width: Math.max(4, Math.abs(vx2 - vx1)),
    height: Math.max(4, Math.abs(vy2 - vy1)),
  }
}

function scheduleIdle(callback: () => void): { type: 'idle' | 'timeout'; handle: number } {
  if ('requestIdleCallback' in window) {
    return { type: 'idle', handle: window.requestIdleCallback(callback, { timeout: 1000 }) }
  }
  return { type: 'timeout', handle: globalThis.setTimeout(callback, 50) }
}

function cancelIdle(task: { type: 'idle' | 'timeout'; handle: number } | null) {
  if (!task) return
  if (task.type === 'idle' && 'cancelIdleCallback' in window) window.cancelIdleCallback(task.handle)
  else globalThis.clearTimeout(task.handle)
}

function preparePage(session: DocumentSession, pageNumber: number, rotation: number, slot: number, priority: () => number,
  onPreview?: (preview: PreparedPage) => void, maxItems?: number, previewPixels = 2000000,
  deferText?: () => boolean) {
  let cancelled = false, finished = false
  const abort = new AbortController()
  let renderTask: RenderTask | undefined
  let textLayer: TextLayer | undefined
  let buffer: HTMLCanvasElement | undefined
  let published = false
  const pageKey = `${session.id}:${pageNumber}:${rotation}`
  const promise = (async (): Promise<PreparedPage> => {
    const page = await session.pdf.getPage(pageNumber)
    if (cancelled) throw new Error('Page preparation cancelled')
    const effectiveRotation = (page.rotate + rotation) % 360
    const viewport = page.getViewport({ scale: 1, rotation: effectiveRotation })
    const ratio = Math.min(1, 8192 / viewport.width, 8192 / viewport.height, Math.sqrt(previewPixels / (viewport.width * viewport.height)))
    const release = await acquireRenderSlot(slot, priority, abort.signal)
    const recordOperations = !!onPreview && !deferText && !page.recordedBBoxes
    let bounds: OperationBounds | undefined
    try {
      abort.signal.throwIfAborted()
      buffer = document.createElement('canvas')
      buffer.width = Math.max(1, Math.floor(viewport.width * ratio))
      buffer.height = Math.max(1, Math.floor(viewport.height * ratio))
      renderTask = page.render({ canvas: buffer, viewport, recordOperations,
        transform: [buffer.width / viewport.width, 0, 0, buffer.height / viewport.height, 0, 0], background: '#ffffff' })
      try {
        await renderTask.promise
        if (recordOperations) bounds = page.recordedBBoxes
      } finally {
        // Keep bounds with this rotation's cached page, never on the document-wide proxy.
        if (recordOperations) page.recordedBBoxes = null
      }
    } finally { renderTask = undefined; release() }
    abort.signal.throwIfAborted()
    const emptyLayer = document.createElement('div')
    emptyLayer.className = 'textLayer'
    const base: PreparedPage = { key: pageKey, index: { text: '', segments: [] }, divs: [], buffer, bounds,
      layer: emptyLayer, width: viewport.width, height: viewport.height, page, error: '', textReady: false, raster: {} }
    if (onPreview) {
      published = true
      onPreview(base)
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      abort.signal.throwIfAborted()
      const textDeadline = performance.now() + 500
      while (deferText?.() && performance.now() < textDeadline) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        abort.signal.throwIfAborted()
      }
    }
    const unavailable = async () => {
      const annotations = await getPageAnnotations(page, session.pdf).catch(() => [])
      return {
        ...base,
        index: { text: '', segments: [], ...(annotations.length ? { annotations } : {}) },
        textReady: true,
        error: `第 ${pageNumber} 页无法提取文字，仅查看`,
      }
    }
    try {
      const existingIndex = session.pages[pageNumber - 1]
      if (existingIndex?.error) return await unavailable()
      const content = await getPageText(page)
      abort.signal.throwIfAborted()
      if (maxItems !== undefined && content.items.filter(item => 'str' in item).length > maxItems) {
        throw new Error('Prefetch skipped: exceeds text layer cache budget')
      }
      const stagingLayer = document.createElement('div')
      stagingLayer.className = 'textLayer'
      let smallestFont = 16
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue
        const height = Math.hypot(item.transform[2], item.transform[3])
        if (height > 0) smallestFont = Math.min(smallestFont, height)
      }
      // 先放大文字层再整体缩回页面尺寸，降低极小文字布局的精度损失。
      const textScale = Math.min(64, 2 ** Math.max(0, Math.ceil(Math.log2(16 / smallestFont))))
      stagingLayer.style.setProperty('--scale-factor', String(textScale))
      stagingLayer.style.setProperty('--total-scale-factor', String(textScale))
      stagingLayer.style.transform = `scale(${1 / textScale})`
      stagingLayer.style.transformOrigin = '0 0'
      textLayer = new TextLayer({ textContentSource: content, container: stagingLayer, viewport: page.getViewport({ scale: textScale, rotation: effectiveRotation }) })
      await textLayer.render()
      abort.signal.throwIfAborted()
      stagingLayer.style.width = `${viewport.width * textScale}px`
      stagingLayer.style.height = `${viewport.height * textScale}px`
      const index = session.pages[pageNumber - 1] ?? await indexPage(session.pdf, pageNumber, content)
      abort.signal.throwIfAborted()
      if (index.error) return await unavailable()
      // 命中偏移依赖索引段与文字层逐项对应；不一致时禁用文字层，避免错位。
      const aligned = index.segments.length === textLayer.textDivs.length && !index.segments.some((segment, position) => segment.text !== textLayer!.textContentItemsStr[position])
      const error = aligned ? '' : '文字索引与文字层不一致，本页仅查看，已停止高亮以避免错位'
      if (!aligned) stagingLayer.replaceChildren()
      return { ...base, index: aligned ? index : { text: '', segments: [], ...(index.annotations?.length ? { annotations: index.annotations } : {}) }, divs: aligned ? textLayer.textDivs : [],
        layer: stagingLayer, error, textReady: true }
    } catch (error) {
      if (cancelled || !onPreview) throw error
      console.warn('PDF text layer unavailable:', error)
      return await unavailable()
    }
  })().catch(error => {
    if (buffer && !published) buffer.width = buffer.height = 0
    throw error
  }).finally(() => { finished = true })
  return { promise, cancel() { if (!finished) { cancelled = true; abort.abort(); renderTask?.cancel(); textLayer?.cancel() } } }
}

type Props = {
  ink: InkState; inkTool: InkTool; onInk: (action: InkAction) => void; onExitInk?: () => void
  slot: number; session: DocumentSession | null; error: string; loading: boolean
  collapsed?: boolean; transitioning?: boolean
  dimOpacity?: number; autoFitOnLoad?: boolean; annotationHoverPreview?: boolean; rotationTrigger?: number; mirrorTrigger?: number; rulerTrigger?: number
  defaultReadingMode?: ReadingMode; continuousMode?: ReadingMode; restoreView?: ViewSnapshot | null
  embeddedPage?: number; sharedScroll?: RefObject<HTMLDivElement | null>; sharedScale?: number; sharedRotation?: number; sharedMirror?: boolean
  sharedAnnotationController?: SharedAnnotationController
  sharedRulerController?: SharedRulerController
  parentViewRevision?: number
  flowMotion?: RefObject<{ until: number; direction: number; fast: boolean }>
  neighborSide?: number
  offscreen?: boolean
  sharedCache?: RefObject<Map<string, PreparedPage>>; protectedKeys?: Set<string>; previewPixels?: number; precisionPixels?: number
  cachePixels?: number
  passwordPrompt?: PasswordPrompt | null
  matches: { byPage: Map<number, ColoredMatch[]>; count: number }; navigation: Navigation | null; dim: boolean; tolerant: boolean; samples: string[]
  onFile: (file: File) => void; onSample: (name: string) => void
  onActivate?: () => void
  onClose?: () => void
  onPasswordSubmit?: (password: string) => void; onPasswordCancel?: () => void
  onTerm: (term: string, selection: TextSelection) => void; onTolerant: (value: boolean) => void
  onSearchValue?: (term: string) => void
  onViewChange?: (documentId: string, page: number, view?: ViewSnapshot) => void
  active?: boolean
  viewHistory?: ViewHistory
  onViewHistory?: (history: ViewHistory) => void
  jump?: { id: string; documentId: string; page: number; point?: [number, number] }
  onTraceSelection?: (text: string) => void
  onSidecar?: (kind: 'save' | 'load') => void
  printHandleRef?: RefObject<PanePrintHandle | null>
}

export default function PdfPane(props: Props) {
  const { slot, session, matches, navigation, dim, inkTool: tool } = props
  const [localPageNumber, setPageNumber] = useState(1)
  const [localScale, setScale] = useState(1)
  const [localRotation, setRotation] = useState(0)
  const [localMirror, setMirror] = useState(false)
  const pageNumber = props.embeddedPage ?? localPageNumber
  const scale = props.sharedScale ?? localScale, rotation = props.sharedRotation ?? localRotation
  const mirror = props.sharedMirror ?? localMirror
  const [readingMode, setReadingMode] = useState<ReadingMode>(props.defaultReadingMode ?? 'off')
  const [metadata, setPageMetadata] = useState<{ id: string; estimate?: PDFPageProxy; pages: (PDFPageProxy | undefined)[] }>({ id: '', pages: [] })
  const pageMetadata = metadata.id === session?.id ? metadata.pages : undefined
  const [visible, setVisible] = useState<number[]>([1])
  const flowMotion = useRef({ until: 0, direction: 1, fast: false })
  const [fastDirection, setFastDirection] = useState(0)
  const selectedPages = useRef(new Set<number>())
  const [selectionPages, setSelectionPages] = useState<number[]>([])
  const pendingView = useRef<ViewSnapshot | null>(null)
  const lastView = useRef<ViewSnapshot | null>(null)
  const pendingEdge = useRef<'top' | 'bottom' | null>(null)
  const wheelState = useRef<WheelState>({ time: 0, direction: 0, amount: 0, locked: false })
  const [rectangles, setRectangles] = useState<Rectangle[]>([])
  const [rendered, setRendered] = useState<PreparedPage | null>(null)
  const [password, setPassword] = useState('')
  const [pageDraft, setPageDraft] = useState<{ value: string; base: number } | null>(null)
  const [zoomDraft, setZoomDraft] = useState<{ value: string; base: number } | null>(null)
  const pendingAutoFit = useRef('')
  const localCache = useRef(new Map<string, PreparedPage>())
  const pageCache = props.sharedCache ?? localCache
  const oversizedPrefetchKeys = useRef(new Set<string>())
  const backgroundJobs = useRef(new Set<ReturnType<typeof preparePage>>())
  const committedPage = useRef<PreparedPage | null>(null)
  const activeKey = useRef('')
  const [renderError, setRenderError] = useState('')
  const [busy, setBusy] = useState(false)
  const [detailBusy, setDetailBusy] = useState(false)
  const [viewRevision, setViewRevision] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [handTool, setHandTool] = useState(false)
  const [annotationMode, setAnnotationMode] = useState(false)
  const [rulerMode, setRulerMode] = useState(false)
  const [rulerUnit, setRulerUnit] = useState<RulerUnit>('mm')
  const [rulerScaleFactor, setRulerScaleFactor] = useState(1)
  const [rulerSegment, setRulerSegment] = useState<RulerSegment | null>(null)
  const [calibrating, setCalibrating] = useState(false)
  const [calibrationInput, setCalibrationInput] = useState('')
  const [calibrationError, setCalibrationError] = useState('')
  const [activeCard, setActiveCard] = useState<ActiveAnnotationCard | null>(null)
  const [captureArea, setCaptureArea] = useState<(Box & { left: number; top: number }) | null>(null)
  const captureStart = useRef<{ x: number; y: number } | null>(null)
  const captureJob = useRef<AbortController | null>(null)
  const [captureBusy, setCaptureBusy] = useState(false)
  const [captureMessage, setCaptureMessage] = useState('')
  const [captureFallback, setCaptureFallback] = useState<Blob | null>(null)
  const [moreTools, setMoreTools] = useState(false)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const moreToolsButton = useRef<HTMLButtonElement>(null)
  const actionsMenuRef = useRef<HTMLDetailsElement>(null)
  const activeCardRef = useRef<ActiveAnnotationCard | null>(null)
  activeCardRef.current = activeCard
  const [showEmptyFields, setShowEmptyFields] = useState(false)
  const [copiedTag, setCopiedTag] = useState('')
  const copiedTimerRef = useRef(0)
  const [cardPosition, setCardPosition] = useState<{ left: number; top: number; maxHeight: number }>({ left: 16, top: 64, maxHeight: 340 })
  const hoverTimerRef = useRef(0)
  const hoverStateRef = useRef<{ page: number; id: string; x: number; y: number } | null>(null)
  const [panning, setPanning] = useState(false)
  const paneRef = useRef<HTMLElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const localScrollRef = useRef<HTMLDivElement>(null)
  const scrollRef = props.sharedScroll ?? localScrollRef
  const paperRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const detailRef = useRef<HTMLCanvasElement>(null)
  const layerRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const lastNavigation = useRef('')
  const seenNavigation = useRef('')
  const [readyNavigation, setReadyNavigation] = useState('')
  const seenJump = useRef('')
  const seenRotationTrigger = useRef(props.rotationTrigger ?? 0)
  const seenMirrorTrigger = useRef(props.mirrorTrigger ?? 0)
  const seenRulerTrigger = useRef(props.rulerTrigger ?? 0)
  const pointerStart = useRef<{ x: number; y: number } | null>(null)
  const committedKey = useRef('')
  const committedBuffer = useRef<HTMLCanvasElement | null>(null)
  const displayedScale = useRef(1)
  const detailRegion = useRef<DetailRegion | null>(null)
  const detailLatency = useRef(65)
  const detailAfter = useRef(0)
  const requestedScale = useRef(scale)
  requestedScale.current = scale
  const queuedScale = useRef(scale)
  const wheelFrame = useRef(0)
  const zoomAnchor = useRef<{ x: number; y: number; screenX: number; screenY: number } | null>(null)
  const committedFlow = useRef<{ documentId: string; scale: number; rotation: number; mode: ReadingMode; layout: ReturnType<typeof pageLayout> }>({
    documentId: '', scale, rotation, mode: readingMode, layout: [],
  })
  const activeZoom = useRef<{
    documentId: string; mode: ReadingMode; rotation: number; page: number
    x: number; y: number; unscaledY: number; screenX: number; screenY: number
    committed: boolean; clamped: boolean; scrollLeft: number; scrollTop: number
  } | null>(null)
  const panStart = useRef<{ pointerId: number; x: number; y: number; left: number; top: number } | null>(null)
  const suppressClick = useRef(false)
  const wasCollapsed = useRef(Boolean(props.collapsed))
  const expandingUntil = useRef(0)
  useLayoutEffect(() => {
    if (wasCollapsed.current && !props.collapsed) expandingUntil.current = performance.now() + 360
    wasCollapsed.current = Boolean(props.collapsed)
  }, [props.collapsed])

  useEffect(() => {
    setCaptureArea(null); setCaptureMessage(''); setCaptureFallback(null); setCaptureBusy(false)
    setMoreTools(false)
    actionsMenuRef.current?.removeAttribute('open')
    setRulerMode(false); setRulerSegment(null); setRulerScaleFactor(1); setCalibrating(false); setCalibrationInput(''); setCalibrationError('')
    return () => { captureJob.current?.abort(); captureJob.current = null; captureStart.current = null }
  }, [session?.id])

  useEffect(() => {
    if (props.embeddedPage) return
    const closeDetailsOutside = (event: PointerEvent) => {
      const details = actionsMenuRef.current
      if (details?.hasAttribute('open') && event.target instanceof Node && !details.contains(event.target)) {
        details.removeAttribute('open')
      }
    }
    const closeDetailsEscape = (event: KeyboardEvent) => {
      const details = actionsMenuRef.current
      if (event.key !== 'Escape' || !details?.hasAttribute('open') || props.collapsed) return
      event.preventDefault(); event.stopImmediatePropagation()
      details.removeAttribute('open')
      details.querySelector('summary')?.focus()
    }
    document.addEventListener('pointerdown', closeDetailsOutside)
    window.addEventListener('keydown', closeDetailsEscape, true)
    return () => {
      document.removeEventListener('pointerdown', closeDetailsOutside)
      window.removeEventListener('keydown', closeDetailsEscape, true)
    }
  }, [props.embeddedPage, props.collapsed])

  useEffect(() => {
    if (tool.mode !== 'read' && rulerMode) {
      setRulerMode(false)
      setCalibrating(false)
    }
  }, [tool.mode, rulerMode])

  useEffect(() => {
    if (!moreTools) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !toolbarRef.current?.contains(event.target)) setMoreTools(false)
    }
    const closeWithEscape = (event: KeyboardEvent) => {
      const button = moreToolsButton.current
      if (event.key !== 'Escape' || !button?.getClientRects().length || props.collapsed) return
      event.preventDefault(); event.stopImmediatePropagation()
      setMoreTools(false); button.focus()
    }
    document.addEventListener('pointerdown', closeOutside)
    window.addEventListener('keydown', closeWithEscape, true)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      window.removeEventListener('keydown', closeWithEscape, true)
    }
  }, [moreTools, props.collapsed])

  useEffect(() => {
    if (!captureArea) return
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault(); event.stopImmediatePropagation()
      setCaptureArea(null); captureStart.current = null
    }
    window.addEventListener('keydown', cancel, true)
    return () => window.removeEventListener('keydown', cancel, true)
  }, [captureArea])

  function captureViewportSlice(selection?: Box): PrintViewportSlice | null {
    const scroll = scrollRef.current
    if (!session || !scroll || props.collapsed || scroll.clientWidth < 1 || scroll.clientHeight < 1) return null
    const origin = domBox(scroll)
    const view = { ...origin, width: scroll.clientWidth, height: scroll.clientHeight }
    const papers = Array.from(scroll.querySelectorAll<HTMLElement>(readingMode === 'continuous-scroll' ? '.page-slot[data-flow-page]' : '.paper[data-page]'))
    const pages = papers.map(element => ({ number: Number(element.dataset.flowPage ?? element.dataset.page), box: domBox(element) }))
    const range = selection ? intersectBoxes(view, selection) : view
    const slices = range ? pages.flatMap(({ box }) => intersectBoxes(box, range) ?? []) : []
    if (!slices.length) return null
    const x = Math.min(...slices.map(box => box.x)), y = Math.min(...slices.map(box => box.y))
    const area = {
      x,
      y,
      width: Math.max(...slices.map(box => box.x + box.width)) - x,
      height: Math.max(...slices.map(box => box.y + box.height)) - y,
    }
    return { pages, area }
  }

  useImperativeHandle(props.embeddedPage ? undefined : props.printHandleRef, () => ({
    getPrintContext: () => ({
      pageNumber,
      rotation,
      viewportSlice: captureViewportSlice(),
    }),
  }))

  function screenshot(selection?: Box) {
    if (!session || captureJob.current) return
    const slice = captureViewportSlice(selection)
    if (!slice) { setCaptureMessage('选区内没有可复制的图面'); return }
    const { pages, area } = slice
    const abort = new AbortController()
    captureJob.current = abort
    setCaptureBusy(true); setCaptureMessage('正在生成 PNG…'); setCaptureFallback(null)
    const image = captureDrawing(session.pdf, rotation, pages, area, props.ink.strokes, slot, abort.signal, props.cachePixels)
    let write: Promise<{ ok: boolean; error?: unknown }>
    try {
      write = navigator.clipboard.write([new ClipboardItem({ 'image/png': image.then(value => value.blob) })])
        .then(() => ({ ok: true }), error => ({ ok: false, error }))
    } catch (error) { write = Promise.resolve({ ok: false, error }) }
    void image.then(async value => {
      const result = await write
      if (abort.signal.aborted) return
      if (!result.ok) {
        console.warn('PNG clipboard write failed:', result.error)
        setCaptureFallback(value.blob)
      }
      setCaptureMessage(`${result.ok ? '已复制' : '无法写入剪贴板，可另存 PNG'} · ${value.width} × ${value.height}`)
    }, error => {
      if (!abort.signal.aborted) setCaptureMessage(error instanceof Error ? error.message : '无法生成 PNG')
    }).finally(() => {
      if (captureJob.current === abort) { captureJob.current = null; setCaptureBusy(false) }
    })
  }

  const sizes = useMemo(() => {
    if (!pageMetadata || !metadata.estimate || readingMode !== 'continuous-scroll') return []
    const size = (page: PDFPageProxy) => page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 })
    const estimate = size(metadata.estimate)
    return Array.from({ length: pageMetadata.length }, (_, i) => pageMetadata[i] ? size(pageMetadata[i]!) : estimate)
  }, [pageMetadata, metadata.estimate, readingMode, rotation])
  const layout = useMemo(() => pageLayout(sizes, scale), [sizes, scale])
  const flowWidth = useMemo(() => layout.reduce((width, page) => Math.max(width, page.width), 0), [layout])
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const cacheLimit = props.cachePixels === undefined ? detailPixelBudget : Math.floor(props.cachePixels / 2)
  const pageLimit = props.cachePixels === undefined ? 3 : Math.min(7, Math.max(1, Math.floor(cacheLimit / 2000000)))
  const first = visible[0], last = visible.at(-1)!, count = session?.pdf.numPages ?? 1
  const neighbors = fastDirection > 0 && last < count - 1 ? [last + 1, last + 2] :
    fastDirection < 0 && first > 2 ? [first - 1, first - 2] : [Math.max(1, first - 1), Math.min(count, last + 1)]
  const mountedPages = [...new Set([...visible, ...selectionPages, ...(pageLimit < 2 ? [] : neighbors)])].sort((a, b) => a - b)
  const protectedKeys = new Set(mountedPages.map(number => `${session?.id}:${number}:${rotation}`))
  const cachePolicy = useRef({ cacheLimit, pageLimit, protectedKeys: props.protectedKeys ?? protectedKeys })
  cachePolicy.current = { cacheLimit, pageLimit, protectedKeys: props.protectedKeys ??
    (readingMode === 'continuous-scroll' ? protectedKeys : new Set<string>()) }

  function captureView(): ViewSnapshot | null {
    const scroll = scrollRef.current
    if (!session || !scroll) return null
    const style = getComputedStyle(scroll)
    const paddingLeft = Number.parseFloat(style.paddingLeft) || 0
    const paddingTop = Number.parseFloat(style.paddingTop) || 0
    if (readingMode === 'continuous-scroll') {
      const committed = committedFlow.current.documentId === session.id && committedFlow.current.mode === 'continuous-scroll' && committedFlow.current.layout.length
        ? committedFlow.current
        : { scale, rotation, layout: layoutRef.current }
      const rawFlowX = scroll.scrollLeft + scroll.clientWidth / 2 - paddingLeft
      const flowY = scroll.scrollTop + scroll.clientHeight / 2 - paddingTop
      const target = flowPage(committed.layout, flowY) ?? committed.layout[pageNumber - 1]
      const page = (target ? pageMetadata?.[target.page - 1] : pageMetadata?.[pageNumber - 1]) ?? committedPage.current?.page ?? metadata.estimate
      if (!page) return null
      const pageTop = target?.top ?? 0
      const rawLocalY = flowY - pageTop
      const clampedY = target ? Math.max(0, Math.min(target.height, rawLocalY)) : rawLocalY
      const unscaledY = rawLocalY - clampedY
      const viewport = page.getViewport({ scale: committed.scale, rotation: (page.rotate + committed.rotation) % 360 })
      const flowX = mirror ? (target?.width ?? viewport.width) - rawFlowX : rawFlowX
      const point = viewport.convertToPdfPoint(flowX, clampedY)
      return {
        documentId: session.id, page: target?.page ?? pageNumber, scale: committed.scale, rotation: committed.rotation,
        mode: readingMode, x: point[0], y: point[1], unscaledY, navigationId: navigation?.id,
        ...(mirror ? { mirror: true } : {}),
      }
    }
    const page = committedPage.current?.key === `${session.id}:${pageNumber}:${rotation}` ? committedPage.current.page : pageMetadata?.[pageNumber - 1]
    if (!page) return null
    const activeScale = committedPage.current?.key === `${session.id}:${pageNumber}:${rotation}` ? displayedScale.current : scale
    const viewport = page.getViewport({ scale: activeScale, rotation: (page.rotate + rotation) % 360 })
    const rawX = scroll.scrollLeft + scroll.clientWidth / 2 - paddingLeft
    const point = viewport.convertToPdfPoint(
      mirror ? viewport.width - rawX : rawX,
      scroll.scrollTop + scroll.clientHeight / 2 - paddingTop,
    )
    return {
      documentId: session.id,
      page: pageNumber,
      scale: activeScale,
      rotation,
      mode: readingMode,
      x: point[0],
      y: point[1],
      navigationId: navigation?.id,
      ...(mirror ? { mirror: true } : {}),
    }
  }

  const reportView = useEffectEvent(() => {
    if (props.embeddedPage || props.collapsed || !session || pendingView.current) return
    const view = captureView()
    if (view) lastView.current = view
    props.onViewChange?.(session.id, pageNumber, view ?? undefined)
  })

  function releaseUnpublishedCommitted(old: PreparedPage | null, keepKey?: string) {
    // The preview and its text-ready cache entry share the same raster.
    if (!old || old.key === keepKey || pageCache.current.get(old.key)?.buffer === old.buffer) return
    old.buffer.width = 0; old.buffer.height = 0; old.layer.replaceChildren()
    if (old.raster.precision) { old.raster.precision.buffer.width = 0; old.raster.precision.buffer.height = 0; old.raster.precision = undefined }
  }

  function clearHoverTimer() {
    if (hoverTimerRef.current) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = 0
    }
    hoverStateRef.current = null
  }

  function measureHotspotAnchor(element: HTMLElement) {
    const pane = paneRef.current
    const box = element.getBoundingClientRect()
    if (!pane) return { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
    const origin = pane.getBoundingClientRect()
    return {
      left: box.left - origin.left,
      top: box.top - origin.top,
      right: box.right - origin.left,
      bottom: box.bottom - origin.top,
    }
  }

  function scheduleHoverPreview(targetPage: number, annotation: PageAnnotation, element: HTMLElement, clientX: number, clientY: number) {
    if (props.annotationHoverPreview === false || activeCardRef.current?.pinned) return
    clearHoverTimer()
    hoverStateRef.current = { page: targetPage, id: annotation.id, x: clientX, y: clientY }
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = 0
      if (props.annotationHoverPreview === false || activeCardRef.current?.pinned || !element.isConnected) return
      setShowEmptyFields(false)
      setCopiedTag('')
      setActiveCard({ page: targetPage, annotation, pinned: false, anchor: measureHotspotAnchor(element) })
    }, hoverSettleDelayMs)
  }

  const effectiveAnnotationMode = props.sharedAnnotationController
    ? props.sharedAnnotationController.active
    : (annotationMode && tool.mode === 'read' && !handTool && !rulerMode && Boolean(session))

  const effectiveRulerMode = props.sharedRulerController
    ? props.sharedRulerController.active
    : (rulerMode && tool.mode === 'read' && !handTool && Boolean(session))

  const rulerController: SharedRulerController = props.sharedRulerController ?? {
    active: effectiveRulerMode,
    unit: rulerUnit,
    calibrationFactor: rulerScaleFactor,
    segment: rulerSegment,
    onChange: setRulerSegment,
  }

  const annotationController: SharedAnnotationController = props.sharedAnnotationController ?? {
    active: effectiveAnnotationMode,
    activeCard: activeCard ? { page: activeCard.page, id: activeCard.annotation.id, pinned: activeCard.pinned } : null,
    onHotspotEnter(targetPage, annotation, element, clientX, clientY) {
      scheduleHoverPreview(targetPage, annotation, element, clientX, clientY)
    },
    onHotspotMove(targetPage, annotation, element, clientX, clientY) {
      if (activeCardRef.current?.pinned) return
      if (activeCardRef.current?.page === targetPage && activeCardRef.current.annotation.id === annotation.id) return
      const pending = hoverStateRef.current
      if (!pending || pending.page !== targetPage || pending.id !== annotation.id || Math.hypot(clientX - pending.x, clientY - pending.y) > hoverMoveResetPx) {
        scheduleHoverPreview(targetPage, annotation, element, clientX, clientY)
      }
    },
    onHotspotLeave(targetPage, annotation) {
      if (hoverStateRef.current?.page === targetPage && hoverStateRef.current.id === annotation.id) clearHoverTimer()
      const current = activeCardRef.current
      if (current && !current.pinned && current.page === targetPage && current.annotation.id === annotation.id) {
        setActiveCard(null)
      }
    },
    onHotspotClick(targetPage, annotation, element) {
      if (suppressClick.current) return
      clearHoverTimer()
      const current = activeCardRef.current
      if (current?.pinned && current.page === targetPage && current.annotation.id === annotation.id) {
        setActiveCard(null)
        return
      }
      if (current?.annotation.id !== annotation.id || current?.page !== targetPage) {
        setShowEmptyFields(false)
        setCopiedTag('')
      }
      setActiveCard({ page: targetPage, annotation, pinned: true, anchor: measureHotspotAnchor(element) })
    },
  }

  function changeReadingMode(mode: ReadingMode) {
    if (mode === readingMode) return
    clearHoverTimer(); setActiveCard(null)
    activeZoom.current = null; zoomAnchor.current = null
    pendingView.current = captureView()
    if (pendingView.current) pendingView.current.mode = mode
    if (layerRef.current && committedPage.current) committedPage.current.layer.replaceChildren(...layerRef.current.childNodes)
    releaseUnpublishedCommitted(committedPage.current)
    committedPage.current = null; committedKey.current = ''; committedBuffer.current = null
    setRendered(null)
    setBusy(false); setDetailBusy(false)
    setReadingMode(mode)
  }

  function recordJump() {
    const view = pendingView.current ?? captureView()
    if (!view) return
    const history = props.viewHistory ?? emptyViewHistory
    props.onViewHistory?.({ past: [...history.past.filter(item => item.documentId === view.documentId).slice(-99), view], future: [] })
  }

  function restoreSnapshot(view: ViewSnapshot) {
    changeReadingMode(view.mode)
    pendingAutoFit.current = ''
    cancelAnimationFrame(wheelFrame.current); wheelFrame.current = 0
    activeZoom.current = null; zoomAnchor.current = null
    pendingEdge.current = null; pendingView.current = view
    lastNavigation.current = navigation?.id ?? ''
    setReadyNavigation('')
    queuedScale.current = view.scale
    setScale(view.scale); setRotation(view.rotation); setMirror(Boolean(view.mirror)); setPageNumber(view.page); setVisible([view.page])
    setViewRevision(value => value + 1)
  }

  function stepHistory(direction: -1 | 1) {
    const current = pendingView.current ?? captureView()
    const step = current && stepViewHistory(props.viewHistory ?? emptyViewHistory, current, direction)
    if (!step) return false
    props.onViewHistory?.(step.history)
    restoreSnapshot(step.target)
    return true
  }

  const handleHistoryKey = useEffectEvent((event: KeyboardEvent) => {
    if (!props.active || props.collapsed || tool.mode !== 'read' || event.defaultPrevented ||
      document.querySelector('.modal-backdrop, .guide-spotlight-overlay, .toolbox-popover') ||
      (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"]'))) return
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && stepHistory(event.key === 'ArrowLeft' ? -1 : 1)) event.preventDefault()
  })
  useEffect(() => {
    if (props.embeddedPage) return
    const listener = (event: KeyboardEvent) => handleHistoryKey(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [props.embeddedPage])

  function goToPage(number: number, edge: 'top' | 'bottom' = 'top', remember = true) {
    const next = Math.max(1, Math.min(session?.pdf.numPages ?? 1, number))
    if (remember && next !== pageNumber) recordJump()
    clearHoverTimer()
    if (readingMode !== 'continuous-scroll' && next !== pageNumber) setActiveCard(null)
    pendingView.current = null; activeZoom.current = null; zoomAnchor.current = null
    if (readingMode === 'continuous-scroll') {
      const target = layoutRef.current[next - 1]
      if (target && scrollRef.current) scrollRef.current.scrollTop = target.top
      setVisible([next])
    } else pendingEdge.current = edge
    setPageNumber(next)
  }

  function changeScale(value: number) {
    pendingAutoFit.current = ''
    cancelAnimationFrame(wheelFrame.current); wheelFrame.current = 0
    activeZoom.current = null; zoomAnchor.current = null
    queuedScale.current = value
    if (readingMode === 'continuous-scroll' && value !== scale) pendingView.current = captureView()
    setScale(value)
  }

  useEffect(() => {
    for (const job of backgroundJobs.current) job.cancel()
    backgroundJobs.current.clear()
    releaseUnpublishedCommitted(committedPage.current)
    for (const entry of props.embeddedPage ? [] : pageCache.current.values()) {
      entry.buffer.width = 0; entry.buffer.height = 0; entry.layer.replaceChildren()
      if (entry.raster.precision) { entry.raster.precision.buffer.width = 0; entry.raster.precision.buffer.height = 0 }
    }
    if (!props.embeddedPage) pageCache.current.clear()
    if (!props.embeddedPage) setPageMetadata({ id: '', pages: [] })
    oversizedPrefetchKeys.current.clear()
    committedPage.current = null; committedKey.current = ''; committedBuffer.current = null
    detailRegion.current = null; displayedScale.current = 1
    contentRef.current?.replaceChildren()
    if (detailRef.current) { detailRef.current.width = 0; detailRef.current.height = 0; detailRef.current.style.display = 'none' }
    layerRef.current?.replaceChildren()
    const view = props.restoreView?.documentId === session?.id ? props.restoreView ?? null : null
    pendingView.current = view
    lastView.current = view
    setPageDraft(null); setZoomDraft(null)
    if (!props.embeddedPage) {
      setVisible([view?.page ?? 1]); selectedPages.current.clear(); setSelectionPages([])
    }
    setPageNumber(view?.page ?? 1)
    const initialScale = view?.scale ?? 1, initialRotation = view?.rotation ?? 0, initialMode = view?.mode ?? readingMode
    queuedScale.current = initialScale
    setScale(initialScale); setRotation(initialRotation); setMirror(Boolean(view?.mirror))
    if (view) setReadingMode(view.mode)
    setRectangles(previous => previous.length ? [] : previous); setRendered(null)
    clearHoverTimer(); setActiveCard(null); setShowEmptyFields(false); setCopiedTag('')
    setBusy(false); setDetailBusy(false); setRenderError(''); setPanning(false)
    panStart.current = null; pointerStart.current = null; zoomAnchor.current = null; activeZoom.current = null
    committedFlow.current = { documentId: session?.id ?? '', scale: initialScale, rotation: initialRotation, mode: initialMode, layout: [] }
    lastNavigation.current = view?.navigationId ?? ''
    pendingAutoFit.current = ''
    if (!props.embeddedPage) scrollRef.current?.scrollTo(0, 0)
    if (session && props.autoFitOnLoad && !view && !props.embeddedPage) {
      if (props.collapsed || (scrollRef.current?.clientWidth ?? 0) < 1) pendingAutoFit.current = session.id
      else void fitPage(1, 0)
    }
  }, [session?.id])

  useEffect(() => {
    if (!session || props.embeddedPage || pendingAutoFit.current !== session.id || props.collapsed) return
    if (performance.now() < expandingUntil.current || (scrollRef.current?.clientWidth ?? 0) < 1) return
    pendingAutoFit.current = ''
    void fitPage(pageNumber, rotation)
  }, [props.collapsed, viewRevision, session?.id, pageNumber, rotation])

  function toggleMirror() {
    if (!session) return
    activeZoom.current = null; zoomAnchor.current = null
    if (!props.embeddedPage) {
      const view = captureView()
      if (view) {
        view.mirror = !mirror
        pendingView.current = view
      }
    }
    setMirror(value => !value)
  }

  function toggleRuler(force?: boolean) {
    if (!session) return
    const next = force ?? !rulerMode
    setRulerMode(next)
    setCalibrating(false)
    setCalibrationError('')
    if (next) {
      if (tool.mode !== 'read') props.onExitInk?.()
      if (handTool) setHandTool(false)
      if (annotationMode) {
        clearHoverTimer()
        setActiveCard(null)
        setAnnotationMode(false)
      }
    }
  }

  useLayoutEffect(() => {
    const next = props.rotationTrigger ?? 0
    if (next === seenRotationTrigger.current) return
    seenRotationTrigger.current = next
    if (!next || !session) return
    activeZoom.current = null; zoomAnchor.current = null
    if (!props.embeddedPage) pendingView.current = captureView()
    setRotation(value => (value + 90) % 360)
  }, [props.rotationTrigger, session])

  useLayoutEffect(() => {
    const next = props.mirrorTrigger ?? 0
    if (next === seenMirrorTrigger.current) return
    seenMirrorTrigger.current = next
    if (!next || !session) return
    toggleMirror()
  }, [props.mirrorTrigger, session])

  useLayoutEffect(() => {
    const next = props.rulerTrigger ?? 0
    if (next === seenRulerTrigger.current) return
    seenRulerTrigger.current = next
    if (!next || !session) return
    toggleRuler()
  }, [props.rulerTrigger, session])

  useLayoutEffect(() => {
    if (props.embeddedPage || !navigation || navigation.documentId !== session?.id || seenNavigation.current === navigation.id) return
    seenNavigation.current = navigation.id
    if (lastNavigation.current === navigation.id || navigation.preservePosition) return
    recordJump()
    if (navigation.match.page !== pageNumber) goToPage(navigation.match.page, 'top', false)
    setReadyNavigation(navigation.id)
    setViewRevision(value => value + 1)
  }, [navigation, session?.id])

  useEffect(() => {
    const jump = props.jump
    if (props.embeddedPage || !jump || jump.documentId !== session?.id || seenJump.current === jump.id) return
    seenJump.current = jump.id
    if (jump.point && session) {
      recordJump()
      restoreSnapshot({ documentId: session.id, page: jump.page, scale, rotation, mirror, mode: readingMode, x: jump.point[0], y: jump.point[1], screenY: 0 })
    } else goToPage(jump.page)
  }, [props.jump, session?.id])

  useEffect(() => {
    reportView()
  }, [session?.id, pageNumber, scale, rotation, mirror, readingMode, rendered])

  useEffect(() => {
    if (!props.embeddedPage) changeReadingMode(props.defaultReadingMode ?? 'off')
  }, [props.defaultReadingMode])

  const metadataTarget = useRef(pageNumber)
  metadataTarget.current = pendingView.current?.page ?? pageNumber
  useEffect(() => {
    if (!session || props.embeddedPage || readingMode !== 'continuous-scroll') return
    if (metadata.id === session.id && metadata.pages.length === session.pdf.numPages && metadata.pages.every(Boolean)) return
    let cancelled = false
    const pages = new Array<PDFPageProxy | undefined>(session.pdf.numPages)
    const visited = new Set<number>()
    let estimate: PDFPageProxy | undefined, cursor = 1
    async function read(number: number) {
      visited.add(number)
      try {
        const page = await session!.pdf.getPage(number)
        pages[number - 1] = page
        estimate ??= page
      } catch (error) {
        if (!cancelled) console.warn(`PDF page geometry unavailable on page ${number}:`, error)
      }
    }
    void (async () => {
      while (!cancelled && visited.size < pages.length) {
        const target = metadataTarget.current
        if (!visited.has(target) && target >= 1 && target <= pages.length) {
          await read(target)
          if (!cancelled && estimate) setPageMetadata({ id: session.id, estimate, pages: [...pages] })
        }
        const batchSize = Math.max(16, Math.ceil(cursor / 12))
        for (let n = 0; !cancelled && n < batchSize && cursor <= pages.length; cursor++) {
          if (visited.has(cursor)) continue
          await read(cursor); n++
        }
        if (!cancelled && estimate) setPageMetadata({ id: session.id, estimate, pages: [...pages] })
        if (!cancelled && cursor <= pages.length) await new Promise<void>(resolve => setTimeout(resolve, 0))
      }
    })()
    return () => { cancelled = true }
  }, [session?.id, props.embeddedPage, readingMode])

  useLayoutEffect(() => {
    const layer = layerRef.current
    return () => {
      if (layer && committedPage.current) committedPage.current.layer.replaceChildren(...layer.childNodes)
      releaseUnpublishedCommitted(committedPage.current)
    }
  }, [session?.id, readingMode])

  useEffect(() => () => {
    for (const job of backgroundJobs.current) job.cancel()
    backgroundJobs.current.clear()
    if (!props.sharedCache) {
      for (const entry of localCache.current.values()) {
        entry.buffer.width = 0; entry.buffer.height = 0; entry.layer.replaceChildren()
        if (entry.raster.precision) { entry.raster.precision.buffer.width = 0; entry.raster.precision.buffer.height = 0 }
      }
      localCache.current.clear()
    }
    releaseUnpublishedCommitted(committedPage.current)
    committedPage.current = null; committedKey.current = ''; committedBuffer.current = null
  }, [props.sharedCache])

  useEffect(() => {
    if (props.embeddedPage || (!activeCard && !effectiveAnnotationMode && !effectiveRulerMode)) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || props.collapsed) return
      if (document.querySelector('.modal-backdrop, .guide-spotlight-overlay, .toolbox-popover')) return
      if (calibrating) {
        event.preventDefault()
        event.stopPropagation()
        setCalibrating(false)
        setCalibrationError('')
        return
      }
      if (effectiveRulerMode) {
        event.preventDefault()
        event.stopPropagation()
        if (rulerSegment?.pendingSecondClick) {
          setRulerSegment(null)
        } else {
          setRulerMode(false)
          setRulerSegment(null)
        }
        return
      }
      if (activeCardRef.current) {
        event.preventDefault()
        event.stopPropagation()
        clearHoverTimer()
        setActiveCard(null)
        return
      }
      if (effectiveAnnotationMode) {
        event.preventDefault()
        event.stopPropagation()
        clearHoverTimer()
        setAnnotationMode(false)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [props.embeddedPage, activeCard, effectiveAnnotationMode, effectiveRulerMode, calibrating, rulerSegment?.pendingSecondClick, props.collapsed])

  useEffect(() => {
    if (props.annotationHoverPreview !== false) return
    clearHoverTimer()
    if (activeCardRef.current && !activeCardRef.current.pinned) setActiveCard(null)
  }, [props.annotationHoverPreview])

  useEffect(() => () => {
    clearHoverTimer()
    window.clearTimeout(copiedTimerRef.current)
  }, [])

  useLayoutEffect(() => {
    if (props.embeddedPage || !activeCard || !paneRef.current || !scrollRef.current) return
    const pane = paneRef.current
    const scroll = scrollRef.current
    const paneRect = pane.getBoundingClientRect()
    const scrollRect = scroll.getBoundingClientRect()
    const minLeft = scrollRect.left - paneRect.left + 10
    const maxRight = scrollRect.left - paneRect.left + scroll.clientWidth - 10
    const minTop = scrollRect.top - paneRect.top + 10
    const maxBottom = scrollRect.top - paneRect.top + scroll.clientHeight - 10

    let anchor = activeCard.anchor
    const liveHotspot = scroll.querySelector<HTMLElement>(`.paper[data-page="${activeCard.page}"] .annot-hotspot[data-annot-id="${CSS.escape(activeCard.annotation.id)}"]`)
    if (liveHotspot) {
      anchor = measureHotspotAnchor(liveHotspot)
    }
    const cardWidth = cardRef.current?.offsetWidth || 356
    const cardHeight = cardRef.current?.offsetHeight || 220
    const maxHeight = Math.max(140, Math.floor(maxBottom - minTop))

    let left = anchor.right + 10
    if (left + cardWidth > maxRight) {
      if (anchor.left - 10 - cardWidth >= minLeft) left = anchor.left - 10 - cardWidth
      else left = Math.max(minLeft, Math.min(maxRight - cardWidth, anchor.left))
    }
    left = Math.max(minLeft, left)

    const effectiveHeight = Math.min(cardHeight, maxHeight)
    const top = Math.max(minTop, Math.min(Math.max(minTop, maxBottom - effectiveHeight), anchor.top))
    setCardPosition(prev => (
      Math.abs(prev.left - left) < 0.5 &&
      Math.abs(prev.top - top) < 0.5 &&
      Math.abs(prev.maxHeight - maxHeight) < 0.5
        ? prev
        : { left, top, maxHeight }
    ))
  }, [props.embeddedPage, activeCard, showEmptyFields, scale, rotation, pageNumber, viewRevision])

  useEffect(() => {
    setPassword('')
    if (props.passwordPrompt) passwordRef.current?.focus()
  }, [props.passwordPrompt?.id, props.passwordPrompt?.attempts])

  const renderKey = `${session?.id}:${pageNumber}:${rotation}`
  activeKey.current = renderKey
  const isOffscreen = Boolean(props.collapsed || props.offscreen)
  const offscreenRef = useRef(isOffscreen)
  offscreenRef.current = isOffscreen
  const neighborSide = useRef(props.neighborSide)
  neighborSide.current = props.neighborSide
  const needsText = useRef(false)
  needsText.current = !!navigation || !!matches.byPage.get(pageNumber)?.length || effectiveAnnotationMode
  const direction = useRef({ page: pageNumber, step: 1 })
  if (direction.current.page !== pageNumber) {
    direction.current = { page: pageNumber, step: Math.sign(pageNumber - direction.current.page) }
  }

  function trimCache(newKey?: string) {
    const cache = pageCache.current
    const policy = cachePolicy.current
    const protectedKey = (key: string) => key === activeKey.current || key === committedKey.current ||
      policy.protectedKeys.has(key) || cache.get(key)?.buffer.isConnected
    const overBudget = () => cache.size > policy.pageLimit || [...cache.values()].reduce((total, item) => total + item.buffer.width * item.buffer.height, 0) > policy.cacheLimit || [...cache.values()].reduce((total, item) => total + item.divs.length, 0) > maxCachedTextDivs
    while (overBudget()) {
      const victim = [...cache.keys()].find(key => !protectedKey(key))
      if (!victim) break
      if (victim === newKey) oversizedPrefetchKeys.current.add(newKey)
      const removed = cache.get(victim)!
      cache.delete(victim)
      removed.buffer.width = 0; removed.buffer.height = 0; removed.layer.replaceChildren()
      if (removed.raster.precision) { removed.raster.precision.buffer.width = 0; removed.raster.precision.buffer.height = 0 }
    }
    let precisionPixels = [...cache.values()].reduce((sum, item) => sum + (item.raster.precision ? item.raster.precision.buffer.width * item.raster.precision.buffer.height : 0), 0)
    for (const item of cache.values()) {
      if (precisionPixels <= policy.cacheLimit) break
      if (!item.raster.precision || (policy.cacheLimit > 0 && protectedKey(item.key))) continue
      const { buffer } = item.raster.precision
      precisionPixels -= buffer.width * buffer.height
      buffer.width = buffer.height = 0
      item.raster.precision = undefined
    }
    if (paperRef.current) {
      paperRef.current.dataset.cachedPrecisionPixels = String(precisionPixels)
      paperRef.current.dataset.cachedPages = String(cache.size)
      paperRef.current.dataset.cachedPixels = String([...cache.values()].reduce((total, item) => total + item.buffer.width * item.buffer.height, 0))
    }
  }
  function cachePage(entry: PreparedPage) {
    pageCache.current.delete(entry.key); pageCache.current.set(entry.key, entry)
    trimCache(entry.key)
  }
  useEffect(() => {
    oversizedPrefetchKeys.current.clear()
    trimCache()
  }, [cacheLimit])

  useEffect(() => {
    let cancelled = false
    for (const job of backgroundJobs.current) job.cancel()
    backgroundJobs.current.clear()
    if (!session || !contentRef.current || !layerRef.current || !paperRef.current) return
    const cached = pageCache.current.get(renderKey)
    if (cached) {
      cachePage(cached); setRendered(cached); setRenderError(cached.error); setBusy(false)
      return
    }
    if (!props.embeddedPage) setBusy(true)
    setRenderError('')
    const motion = props.flowMotion
    const priority = () => {
      if (!offscreenRef.current) return 0
      if (!motion || performance.now() >= motion.current.until) return 2
      return neighborSide.current === motion.current.direction ? 2 : 3
    }
    const job = preparePage(session, pageNumber, rotation, slot, priority,
      preview => { if (!cancelled) setRendered(preview) }, undefined, props.previewPixels,
      motion ? () => (offscreenRef.current || motion.current.fast) && performance.now() < motion.current.until &&
        !needsText.current && getSelection()?.isCollapsed === true : undefined)
    void job.promise.then(entry => {
      if (cancelled) return
      cachePage(entry); setRendered(entry); setRenderError(entry.error)
    }).catch(error => { if (!cancelled) setRenderError(error instanceof Error ? error.message : String(error)) })
      .finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true; job.cancel() }
  }, [session?.id, pageNumber, rotation, renderKey, readingMode])

  useEffect(() => {
    if (pageLimit < 2 || isOffscreen || props.embeddedPage || readingMode === 'continuous-scroll' || !session || busy || detailBusy || rendered?.key !== renderKey || !rendered.textReady) return
    let cancelled = false
    let idle: { type: 'idle' | 'timeout'; handle: number } | null = null
    const timer = window.setTimeout(() => {
      idle = scheduleIdle(() => {
        void (async () => {
          const step = direction.current.step
          for (const adjacent of [pageNumber + step, pageNumber - step, ...(pageLimit > 3 ? [pageNumber + step * 2, pageNumber - step * 2] : [])]) {
            if (cancelled || adjacent < 1 || adjacent > session.pdf.numPages) continue
            const key = `${session.id}:${adjacent}:${rotation}`
            if (oversizedPrefetchKeys.current.has(key)) continue
            const cached = pageCache.current.get(key)
            if (cached) { cachePage(cached); continue }
            const remainingDivBudget = maxCachedTextDivs - rendered.divs.length
            if (remainingDivBudget <= 0) break
            // Reserve room for the incoming preview before allocating its staging canvas.
            const previewBudget = props.cachePixels === undefined ? 2000000 : Math.min(2000000,
              cacheLimit - [...pageCache.current.values()].reduce((sum, item) => sum + item.buffer.width * item.buffer.height, 0))
            if (previewBudget < 1) break
            const job = preparePage(session, adjacent, rotation, slot, () => 3, undefined, remainingDivBudget, previewBudget)
            backgroundJobs.current.add(job)
            try {
              const entry = await job.promise
              if (!cancelled) cachePage(entry)
            } catch (error) {
              if (error instanceof Error && error.message.startsWith('Prefetch skipped:')) oversizedPrefetchKeys.current.add(key)
              if (cancelled) break
            } finally { backgroundJobs.current.delete(job) }
          }
        })()
      })
    }, 350)
    const jobs = backgroundJobs.current
    return () => {
      cancelled = true; clearTimeout(timer); cancelIdle(idle)
      for (const job of jobs) job.cancel()
      jobs.clear()
    }
  }, [session?.id, rendered, pageNumber, rotation, renderKey, busy, detailBusy, readingMode, pageLimit, cacheLimit, isOffscreen])

  useLayoutEffect(() => {
    if (!rendered || rendered.key !== renderKey || !paperRef.current) return
    const canvas = rendered.buffer, layer = layerRef.current, paper = paperRef.current
    const content = contentRef.current, scroll = scrollRef.current
    if (!layer || !content || !scroll) return
    const pageChanged = committedKey.current !== rendered.key
    if (pageChanged || committedBuffer.current !== rendered.buffer) {
      canvas.className = 'base-canvas'
      content.replaceChildren(canvas)
      canvas.style.width = `${rendered.width}px`; canvas.style.height = `${rendered.height}px`
      content.style.width = `${rendered.width}px`; content.style.height = `${rendered.height}px`
      committedBuffer.current = rendered.buffer
      session?.markInitialRaster()
      detailRegion.current = null
      if (detailRef.current) detailRef.current.style.display = 'none'
      const precision = rendered.raster.precision, detail = detailRef.current
      if (precision?.scale === scale && precision.dpr === (window.devicePixelRatio || 1) && precision.buffer.width && detail) {
        detail.width = precision.buffer.width; detail.height = precision.buffer.height
        detail.getContext('2d', { alpha: false })!.drawImage(precision.buffer, 0, 0)
        detail.style.left = `${precision.left}px`; detail.style.top = `${precision.top}px`
        detail.style.width = `${precision.width}px`; detail.style.height = `${precision.height}px`
        detail.style.display = 'block'; detail.dataset.scale = String(scale)
        detailRegion.current = precision
      }
    }
    if (pageChanged || committedPage.current?.layer !== rendered.layer) {
      if (committedPage.current) committedPage.current.layer.replaceChildren(...layer.childNodes)
      if (pageChanged) releaseUnpublishedCommitted(committedPage.current, rendered.key)
      layer.style.cssText = rendered.layer.style.cssText
      layer.replaceChildren(...rendered.layer.childNodes)
    }
    committedKey.current = rendered.key
    committedPage.current = rendered
    paper.dataset.renderedPage = String(rendered.page.pageNumber)
    paper.dataset.renderPhase = rendered.textReady ? 'ready' : 'preview'
    const textScale = Number.parseFloat(layer.style.getPropertyValue('--total-scale-factor')) || 1
    layer.style.width = `${rendered.width * textScale}px`
    layer.style.height = `${rendered.height * textScale}px`
    layer.style.transform = `scale(${scale / textScale})`
    layer.style.transformOrigin = '0 0'
    const paddingLeft = Number.parseFloat(getComputedStyle(scroll).paddingLeft)
    const paddingTop = Number.parseFloat(getComputedStyle(scroll).paddingTop)
    const anchor = zoomAnchor.current
    // 锚点使用未缩放的页面坐标；缩放后恢复滚动位置，使鼠标下的内容（或视图中心）不跳动。
    const centerX = anchor?.x ?? (scroll.scrollLeft + scroll.clientWidth / 2 - paddingLeft) / displayedScale.current
    const centerY = anchor?.y ?? (scroll.scrollTop + scroll.clientHeight / 2 - paddingTop) / displayedScale.current
    paper.style.width = `${rendered.width * scale}px`; paper.style.height = `${rendered.height * scale}px`
    content.style.transform = `scale(${scale})`
    const previousDetail = detailRegion.current
    if (previousDetail && detailRef.current) {
      const factor = scale / previousDetail.scale
      detailRef.current.style.left = `${previousDetail.left * factor}px`
      detailRef.current.style.top = `${previousDetail.top * factor}px`
      detailRef.current.style.width = `${previousDetail.width * factor}px`
      detailRef.current.style.height = `${previousDetail.height * factor}px`
    }
    if (!props.embeddedPage && !pageChanged && displayedScale.current !== scale && !pendingView.current) {
      const desiredLeft = centerX * scale + paddingLeft - (anchor?.screenX ?? scroll.clientWidth / 2)
      const desiredTop = centerY * scale + paddingTop - (anchor?.screenY ?? scroll.clientHeight / 2)
      scroll.scrollTo({ left: Math.max(0, desiredLeft), top: Math.max(0, desiredTop), behavior: 'instant' })
      if (activeZoom.current && anchor) {
        activeZoom.current.committed = true
        activeZoom.current.scrollLeft = scroll.scrollLeft
        activeZoom.current.scrollTop = scroll.scrollTop
        activeZoom.current.clamped = Math.abs(scroll.scrollLeft - desiredLeft) > 1.5 || Math.abs(scroll.scrollTop - desiredTop) > 1.5
      }
    }
    zoomAnchor.current = null
    displayedScale.current = scale
    queuedScale.current = scale
    if (!props.embeddedPage && pendingEdge.current) {
      scroll.scrollTop = pendingEdge.current === 'bottom' ? scroll.scrollHeight : 0
      pendingEdge.current = null
    }
  }, [rendered, pageNumber, renderKey, scale])

  useLayoutEffect(() => {
    const pageMatches = matches.byPage.get(pageNumber)
    if (!rendered?.textReady || rendered.key !== renderKey || !paperRef.current || !pageMatches?.length) {
      setRectangles(previous => previous.length ? [] : previous)
      return
    }
    const origin = paperRef.current.getBoundingClientRect()
    const measuredScale = displayedScale.current
    const next: Rectangle[] = []
    const segments = rendered.index.segments
    let annotViewport: ReturnType<PDFPageProxy['getViewport']> | null = null
    for (const match of pageMatches) {
      if (match.annotationRect) {
        annotViewport ??= rendered.page.getViewport({ scale: 1, rotation: (rendered.page.rotate + rotation) % 360 })
        next.push({ ...match, ...projectPdfRect(annotViewport, match.annotationRect) })
        continue
      }
      let low = 0, high = segments.length
      while (low < high) {
        const mid = (low + high) >>> 1
        if (segments[mid].start + segments[mid].text.length <= match.start) low = mid + 1
        else high = mid
      }
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
      for (let segmentIndex = low; segmentIndex < segments.length; segmentIndex++) {
        const segment = segments[segmentIndex]
        if (segment.start >= match.start + match.length) break
        const start = Math.max(match.start, segment.start) - segment.start
        const end = Math.min(match.start + match.length, segment.start + segment.text.length) - segment.start
        if (end <= start) continue
        const node = rendered.divs[segmentIndex]?.firstChild
        if (!node || node.nodeType !== Node.TEXT_NODE) continue
        const boxes = start === 0 && end === segment.text.length ? [rendered.divs[segmentIndex].getBoundingClientRect()] : (() => {
          const range = document.createRange()
          range.setStart(node, start); range.setEnd(node, end)
          return range.getClientRects()
        })()
        for (const rect of boxes) {
          if (!rect.width || !rect.height) continue
          left = Math.min(left, rect.left); top = Math.min(top, rect.top)
          right = Math.max(right, rect.right); bottom = Math.max(bottom, rect.bottom)
        }
      }
      if (left !== Infinity) {
        const localLeft = mirror ? (origin.right - right) / measuredScale : (left - origin.left) / measuredScale
        next.push({
          ...match,
          left: localLeft,
          top: (top - origin.top) / measuredScale,
          width: (right - left) / measuredScale,
          height: (bottom - top) / measuredScale,
        })
      }
    }
    setRectangles(next)
  }, [rendered, matches, pageNumber, renderKey, rotation, mirror])

  useLayoutEffect(() => {
    if (props.embeddedPage) return
    const scroll = scrollRef.current
    if (session && scroll && pendingView.current && pendingView.current.documentId === session.id) {
      const view = pendingView.current
      const page = pageMetadata?.[view.page - 1] ?? (rendered?.key === renderKey && rendered.page.pageNumber === view.page ? rendered.page : undefined)
      const ready = Boolean(page) && (readingMode === 'continuous-scroll'
        ? Boolean(layout[view.page - 1])
        : rendered?.key === renderKey && rendered.page.pageNumber === view.page)
      if (ready && page) {
        const vp = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 })
        const point = vp.convertToViewportPoint(view.x, view.y)
        const style = getComputedStyle(scroll)
        const paddingLeft = Number.parseFloat(style.paddingLeft) || 0
        const paddingTop = Number.parseFloat(style.paddingTop) || 0
        const visualX = mirror ? vp.width - point[0] : point[0]
        const desiredLeft = visualX + paddingLeft - (view.screenX ?? scroll.clientWidth / 2)
        const desiredTop = point[1] + (readingMode === 'continuous-scroll' ? layout[view.page - 1].top : 0) +
          (view.unscaledY ?? 0) + paddingTop - (view.screenY ?? scroll.clientHeight / 2)
        scroll.scrollTo({ left: Math.max(0, desiredLeft), top: Math.max(0, desiredTop), behavior: 'instant' })
        pendingView.current = null
        queuedScale.current = scale
        if (activeZoom.current && !activeZoom.current.committed) {
          activeZoom.current.committed = true
          activeZoom.current.scrollLeft = scroll.scrollLeft
          activeZoom.current.scrollTop = scroll.scrollTop
          activeZoom.current.clamped = Math.abs(scroll.scrollLeft - desiredLeft) > 1.5 || Math.abs(scroll.scrollTop - desiredTop) > 1.5
        }
        if (readingMode === 'continuous-scroll' && layout.length) {
          const pages = visiblePages(layout, scroll.scrollTop, scroll.clientHeight)
          if (pages.length) {
            setVisible(previous => previous.join(',') === pages.join(',') ? previous : pages)
            const center = scroll.scrollTop + scroll.clientHeight / 2
            const current = flowPage(layout, center)
            if (current) setPageNumber(previous => previous === current.page ? previous : current.page)
          }
        }
        committedFlow.current = { documentId: session.id, scale, rotation, mode: readingMode, layout }
        reportView()
        return
      }
    }
    if (session) {
      const old = committedFlow.current
      if (scroll && readingMode === 'continuous-scroll' && old.layout !== layout && layout.length && !pendingView.current) {
        if (old.documentId === session.id && old.mode === readingMode && old.scale === scale && old.rotation === rotation && old.layout.length) {
          const padding = Number.parseFloat(getComputedStyle(scroll).paddingTop) || 0
          const y = scroll.scrollTop + scroll.clientHeight / 2 - padding
          const anchor = flowPage(old.layout, y)
          const replacement = layout[anchor.page - 1]
          const local = y - anchor.top
          const adjusted = local >= anchor.height ? replacement.height + local - anchor.height : local * replacement.height / anchor.height
          scroll.scrollTop += replacement.top + adjusted - y
        } else if (!old.layout.length && pageNumber > 1) {
          scroll.scrollTop = layout[pageNumber - 1]?.top ?? 0
        }
      }
      if (!wheelFrame.current) queuedScale.current = scale
      committedFlow.current = { documentId: session.id, scale, rotation, mode: readingMode, layout }
    }
  }, [session?.id, readingMode, pageMetadata, layout, scale, rotation, mirror, rendered, renderKey, viewRevision])

  useLayoutEffect(() => {
    if (!navigation || navigation.documentId !== session?.id || navigation.match.page !== pageNumber || lastNavigation.current === navigation.id) return
    if (!props.embeddedPage && readyNavigation !== navigation.id) return
    if (navigation.preservePosition) { lastNavigation.current = navigation.id; return }
    const scroll = scrollRef.current
    if (props.collapsed || !scroll || scroll.clientWidth < 1 || scroll.clientHeight < 1) return
    const target = rectangles.find(rect => rect.start === navigation.match.start && rect.length === navigation.match.length && rect.annotationId === navigation.match.annotationId && rect.term === navigation.term)
    if (!target) return
    const paddingLeft = Number.parseFloat(getComputedStyle(scroll).paddingLeft)
    const paddingTop = Number.parseFloat(getComputedStyle(scroll).paddingTop)
    const pageOffset = props.embeddedPage ? (paperRef.current?.getBoundingClientRect().top ?? 0) - scroll.getBoundingClientRect().top + scroll.scrollTop : paddingTop
    const unscaledPageWidth = rendered?.width ?? 0
    const visualCenterX = mirror && unscaledPageWidth > 0
      ? unscaledPageWidth - (target.left + target.width / 2)
      : target.left + target.width / 2
    activeZoom.current = null
    scroll.scrollTo({
      left: Math.max(0, visualCenterX * scale + paddingLeft - scroll.clientWidth / 2),
      top: Math.max(0, (target.top + target.height / 2) * scale + pageOffset - scroll.clientHeight / 2), behavior: 'instant',
    })
    if (performance.now() >= expandingUntil.current) lastNavigation.current = navigation.id
  }, [rectangles, navigation, pageNumber, session?.id, props.collapsed, viewRevision, props.parentViewRevision, readyNavigation, mirror, rendered?.width])

  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll || props.embeddedPage) return
    let frame = 0, reportTimer = 0, directionTimer = 0
    const invalidate = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (readingMode === 'continuous-scroll') {
          const pages = visiblePages(layoutRef.current, scroll.scrollTop, scroll.clientHeight)
          if (pages.length) {
            setVisible(previous => previous.join(',') === pages.join(',') ? previous : pages)
            const center = scroll.scrollTop + scroll.clientHeight / 2
            const current = flowPage(layoutRef.current, center)
            if (current && !pendingView.current) setPageNumber(current.page)
          }
        }
      })
    }
    let previousTop = scroll.scrollTop
    setFastDirection(0)
    const onScroll = () => {
      clearHoverTimer()
      if (activeCardRef.current && !activeCardRef.current.pinned) setActiveCard(null)
      if (readingMode === 'continuous-scroll') {
        const delta = scroll.scrollTop - previousTop
        if (delta) {
          const fast = Math.abs(delta) > scroll.clientHeight * 0.12
          flowMotion.current = { until: performance.now() + 180, direction: Math.sign(delta), fast }
          setFastDirection(fast ? Math.sign(delta) : 0)
          clearTimeout(directionTimer)
          if (fast) directionTimer = window.setTimeout(() => setFastDirection(0), 180)
        }
        previousTop = scroll.scrollTop
        invalidate()
      }
      if (!reportTimer) reportTimer = window.setTimeout(() => {
        reportTimer = 0
        if (activeCardRef.current || pendingAutoFit.current || navigation) setViewRevision(value => value + 1)
        reportView()
      }, 120)
    }
    const onSelection = () => {
      const selection = getSelection()
      if (!selection?.toString()) {
        if (selectedPages.current.size) { selectedPages.current.clear(); setSelectionPages([]) }
        return
      }
      if (!scroll.contains(selection.anchorNode) && !scroll.contains(selection.focusNode)) {
        if (selectedPages.current.size) { selectedPages.current.clear(); setSelectionPages([]) }
        return
      }
      for (const element of scroll.querySelectorAll<HTMLElement>('.paper')) {
        if (selection.containsNode(element, true)) selectedPages.current.add(Number(element.dataset.page))
      }
      setSelectionPages([...selectedPages.current])
    }
    scroll.addEventListener('scroll', onScroll, { passive: true })
    document.addEventListener('selectionchange', onSelection)
    let width = scroll.offsetWidth, height = scroll.offsetHeight
    const observer = new ResizeObserver(() => {
      if (scroll.offsetWidth !== width || scroll.offsetHeight !== height) {
        activeZoom.current = null
        if (!pendingView.current) pendingView.current = lastView.current
        width = scroll.offsetWidth; height = scroll.offsetHeight
      }
      invalidate(); onScroll()
    })
    observer.observe(scroll)
    invalidate()
    return () => { clearTimeout(directionTimer); clearTimeout(reportTimer); cancelAnimationFrame(frame); observer.disconnect(); scroll.removeEventListener('scroll', onScroll); document.removeEventListener('selectionchange', onSelection) }
  }, [readingMode, session?.id, layout, navigation])

  const handleWheel = useEffectEvent((event: WheelEvent) => {
    const scroll = scrollRef.current
    if (!scroll || !session || !event.deltaY) return
    if (!(event.ctrlKey || event.metaKey)) {
      if (readingMode !== 'wheel-page' || Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey || getSelection()?.toString()) return
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroll.clientHeight : 1)
      const atEdge = delta > 0 ? scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2 : scroll.scrollTop <= 2
      const next = wheelPage(wheelState.current, delta, performance.now(), atEdge, committedKey.current !== renderKey)
      wheelState.current = next.state
      if (next.turn && pageNumber + next.turn >= 1 && pageNumber + next.turn <= session.pdf.numPages) {
        event.preventDefault(); goToPage(pageNumber + next.turn, next.turn < 0 ? 'bottom' : 'top')
      }
      return
    }
    event.preventDefault()
    const bounds = scroll.getBoundingClientRect()
    const screenX = event.clientX - bounds.left - scroll.clientLeft
    const screenY = event.clientY - bounds.top - scroll.clientTop
    const style = getComputedStyle(scroll)
    const paddingLeft = Number.parseFloat(style.paddingLeft) || 0
    const paddingTop = Number.parseFloat(style.paddingTop) || 0
    const committedScale = readingMode === 'continuous-scroll'
      ? (committedFlow.current.documentId === session.id && committedFlow.current.mode === 'continuous-scroll' ? committedFlow.current.scale : scale)
      : (committedPage.current?.key === renderKey ? displayedScale.current : scale)
    const nextScale = Math.max(0.1, Math.min(maxScale, queuedScale.current * (event.deltaY < 0 ? 1.15 : 1 / 1.15)))
    if (Math.abs(nextScale - committedScale) < 1e-9) {
      queuedScale.current = committedScale
      pendingView.current = null; zoomAnchor.current = null; activeZoom.current = null
      cancelAnimationFrame(wheelFrame.current); wheelFrame.current = 0
      return
    }
    const previousZoom = activeZoom.current
    const canReuse = Boolean(previousZoom &&
      previousZoom.documentId === session.id &&
      previousZoom.mode === readingMode &&
      previousZoom.rotation === rotation &&
      (readingMode === 'continuous-scroll' || previousZoom.page === pageNumber) &&
      Math.hypot(screenX - previousZoom.screenX, screenY - previousZoom.screenY) < 1 &&
      (!previousZoom.committed || (!previousZoom.clamped &&
        Math.abs(scroll.scrollLeft - previousZoom.scrollLeft) <= 1.5 &&
        Math.abs(scroll.scrollTop - previousZoom.scrollTop) <= 1.5)))

    if (readingMode === 'continuous-scroll') {
      const committed = committedFlow.current.documentId === session.id && committedFlow.current.mode === 'continuous-scroll' && committedFlow.current.layout.length
        ? committedFlow.current
        : { scale: committedScale, rotation, layout: layoutRef.current }
      if (canReuse && previousZoom) {
        previousZoom.committed = false
        pendingView.current = {
          documentId: session.id, page: previousZoom.page, scale: committed.scale, rotation: committed.rotation, mirror,
          mode: readingMode, x: previousZoom.x, y: previousZoom.y, unscaledY: previousZoom.unscaledY, screenX, screenY,
        }
      } else {
        const rawFlowX = scroll.scrollLeft + screenX - paddingLeft
        const flowY = scroll.scrollTop + screenY - paddingTop
        const target = flowPage(committed.layout, flowY) ?? committed.layout[pageNumber - 1]
        const page = target && pageMetadata?.[target.page - 1]
        if (page) {
          const rawLocalY = flowY - target.top
          const clampedY = Math.max(0, Math.min(target.height, rawLocalY))
          const unscaledY = rawLocalY - clampedY
          const flowX = mirror ? target.width - rawFlowX : rawFlowX
          const point = page.getViewport({ scale: committed.scale, rotation: (page.rotate + committed.rotation) % 360 }).convertToPdfPoint(flowX, clampedY)
          activeZoom.current = {
            documentId: session.id, mode: readingMode, rotation: committed.rotation, page: target.page,
            x: point[0], y: point[1], unscaledY, screenX, screenY,
            committed: false, clamped: false, scrollLeft: scroll.scrollLeft, scrollTop: scroll.scrollTop,
          }
          pendingView.current = {
            documentId: session.id, page: target.page, scale: committed.scale, rotation: committed.rotation, mirror,
            mode: readingMode, x: point[0], y: point[1], unscaledY, screenX, screenY,
          }
        }
      }
      zoomAnchor.current = null
    } else if (canReuse && previousZoom) {
      previousZoom.committed = false
      zoomAnchor.current = { x: previousZoom.x, y: previousZoom.y, screenX, screenY }
    } else {
      const x = (scroll.scrollLeft + screenX - paddingLeft) / committedScale
      const y = (scroll.scrollTop + screenY - paddingTop) / committedScale
      activeZoom.current = {
        documentId: session.id, mode: readingMode, rotation, page: pageNumber,
        x, y, unscaledY: 0, screenX, screenY,
        committed: false, clamped: false, scrollLeft: scroll.scrollLeft, scrollTop: scroll.scrollTop,
      }
      zoomAnchor.current = { x, y, screenX, screenY }
    }
    queuedScale.current = nextScale
    detailAfter.current = performance.now() + 140
    if (!wheelFrame.current) wheelFrame.current = requestAnimationFrame(() => {
      wheelFrame.current = 0
      setScale(queuedScale.current)
    })
  })

  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll || props.embeddedPage) return
    const listener = (event: WheelEvent) => handleWheel(event)
    scroll.addEventListener('wheel', listener, { passive: false })
    return () => {
      scroll.removeEventListener('wheel', listener)
      cancelAnimationFrame(wheelFrame.current); wheelFrame.current = 0
    }
  }, [props.embeddedPage, session?.id, rotation, readingMode])

  const graphics = rendered?.key === renderKey ? rendered : null
  useEffect(() => {
    if (!graphics || isOffscreen) { setDetailBusy(false); return }
    const rendered = graphics
    const scroll = scrollRef.current, paper = paperRef.current
    if (!scroll || !paper) return
    let cancelled = false
    const abort = new AbortController()
    let dirty = false, running = false, timer = 0, refillTimer = 0, refill = false
    let task: RenderTask | undefined
    let stale = false, lastCancel = -Infinity
    let drawingRegion: Region | undefined
    let previousTop = scroll.scrollTop, previousLeft = scroll.scrollLeft, previousTime = performance.now()
    let velocityX = 0, velocityY = 0
    const pageWidth = rendered.width * scale, pageHeight = rendered.height * scale
    const nativePreview = props.embeddedPage && pageWidth === rendered.buffer.width && pageHeight === rendered.buffer.height
    function currentVisible(): Region | null {
      if (!scroll || !paper || !scroll.clientWidth || !scroll.clientHeight) return null
      const area = scroll.getBoundingClientRect(), origin = paper.getBoundingClientRect()
      const screenLeft = Math.max(0, area.left + scroll.clientLeft - origin.left)
      const top = Math.max(0, area.top + scroll.clientTop - origin.top)
      const width = Math.min(pageWidth, area.left + scroll.clientLeft + scroll.clientWidth - origin.left) - screenLeft
      const height = Math.min(pageHeight, area.top + scroll.clientTop + scroll.clientHeight - origin.top) - top
      const left = mirror ? Math.max(0, pageWidth - (screenLeft + width)) : screenLeft
      return width >= 1 && height >= 1 ? { left, top, width, height } : null
    }
    const schedule = (initialDelay = 0) => {
      if (!running && !timer) timer = window.setTimeout(draw, Math.max(initialDelay, detailAfter.current - performance.now()))
    }
    const request = (initialDelay = 0) => {
      if (cancelled) return
      const now = performance.now(), elapsed = Math.max(1, now - previousTime)
      velocityX = (scroll.scrollLeft - previousLeft) / elapsed
      velocityY = (scroll.scrollTop - previousTop) / elapsed
      previousLeft = scroll.scrollLeft; previousTop = scroll.scrollTop; previousTime = now
      if (task && drawingRegion && !stale && now - lastCancel >= 120) {
        const visible = currentVisible()
        if (!visible || !overlap(drawingRegion, visible)) {
          stale = true
          lastCancel = now
          task.cancel()
        }
      }
      dirty = true; refill = false
      schedule(initialDelay)
      clearTimeout(refillTimer)
      refillTimer = window.setTimeout(() => {
        refill = true; dirty = true
        velocityX = velocityY = 0
        schedule()
      }, 120)
    }
    const onMovement = () => request()
    const draw = async () => {
      timer = 0
      if (cancelled) return
      if (performance.now() < detailAfter.current - 1) { schedule(); return }
      dirty = false; running = true
      let release
      let buffer: HTMLCanvasElement | undefined
      let retained = false
      const started = performance.now()
      try {
        if (nativePreview && window.devicePixelRatio === 1) {
          if (detailRef.current) detailRef.current.style.display = 'none'
          detailRegion.current = null
          return
        }
        const dpr = window.devicePixelRatio || 1
        const lookAhead = Math.min(300, detailLatency.current + 45)
        const bias = (velocity: number, size: number) => performance.now() - previousTime > 200 ? 0 :
          Math.max(-size * 0.6, Math.min(size * 0.6, velocity * lookAhead))
        const localVelocityX = mirror ? -velocityX : velocityX
        const aheadX = bias(localVelocityX, scroll.clientWidth), aheadY = bias(velocityY, scroll.clientHeight)
        const visible = currentVisible()
        if (!visible || !needsDetail(detailRegion.current, visible, pageWidth, pageHeight, scale, dpr, aheadX, aheadY, refill)) return
        release = await acquireRenderSlot(slot, () => 1, abort.signal)
        if (cancelled || requestedScale.current !== scale) return
        const detail = detailRef.current
        if (!detail) return
        const actual = currentVisible()
        const ax = bias(mirror ? -velocityX : velocityX, scroll.clientWidth), ay = bias(velocityY, scroll.clientHeight)
        if (!actual || !needsDetail(detailRegion.current, actual, pageWidth, pageHeight, scale, dpr, ax, ay, refill)) return
        const padX = scroll.clientWidth * 0.35, padY = scroll.clientHeight * 0.35
        const left = Math.max(0, Math.floor((actual.left - padX + Math.min(0, ax)) * dpr) / dpr)
        const top = Math.max(0, Math.floor((actual.top - padY + Math.min(0, ay)) * dpr) / dpr)
        const right = Math.min(pageWidth, Math.ceil((actual.left + actual.width + padX + Math.max(0, ax)) * dpr) / dpr)
        const bottom = Math.min(pageHeight, Math.ceil((actual.top + actual.height + padY + Math.max(0, ay)) * dpr) / dpr)
        const width = right - left, height = bottom - top
        const region = { left, top, width, height, scale, dpr }
        const ratio = Math.min(dpr, 2, 8192 / width, 8192 / height, Math.sqrt((props.precisionPixels ?? detailPixelBudget) / (width * height)))
        buffer = document.createElement('canvas')
        buffer.width = Math.max(1, Math.floor(width * ratio)); buffer.height = Math.max(1, Math.floor(height * ratio))
        const effectiveRotation = (rendered.page.rotate + rotation) % 360
        const sx = buffer.width / width, sy = buffer.height / height
        const bounds = rendered.bounds
        // PDF.js records operation bounds in 1/256-page units. Include one extra unit at each edge.
        const x0 = left / pageWidth - 1 / 256, x1 = right / pageWidth + 1 / 256
        const y0 = top / pageHeight - 1 / 256, y1 = bottom / pageHeight + 1 / 256
        const busyTimer = props.embeddedPage ? 0 : window.setTimeout(() => { if (!cancelled) setDetailBusy(true) }, 80)
        try {
          stale = false
          drawingRegion = region
          task = rendered.page.render({ canvas: buffer, viewport: rendered.page.getViewport({ scale, rotation: effectiveRotation }),
            operationsFilter: bounds && scale > 1 ? (i, list) => bounds.length !== list.fnArray.length ||
              (!bounds.isEmpty(i) && bounds.minX(i) <= x1 && bounds.maxX(i) >= x0 &&
                bounds.minY(i) <= y1 && bounds.maxY(i) >= y0) : undefined,
            transform: [sx, 0, 0, sy, -left * sx, -top * sy], background: '#ffffff' })
          await task.promise
        } catch (error) {
          if (stale && error instanceof Error && error.name === 'RenderingCancelledException') return
          throw error
        } finally { task = undefined; drawingRegion = undefined; clearTimeout(busyTimer) }
        if (cancelled || requestedScale.current !== scale || activeKey.current !== renderKey) return
        const latest = currentVisible(), previousRegion = detailRegion.current
        if (!latest || overlap(region, latest) === 0 ||
          (!previousRegion && (Math.abs(latest.left - actual.left) > actual.width * 0.35 ||
            Math.abs(latest.top - actual.top) > actual.height * 0.35)) ||
          (previousRegion?.scale === scale && overlap(region, latest) + 1 < overlap(previousRegion, latest))) return
        detailLatency.current = Math.min(500, detailLatency.current * 0.75 + (performance.now() - started) * 0.25)
        detail.width = buffer.width; detail.height = buffer.height
        detail.getContext('2d', { alpha: false })!.drawImage(buffer, 0, 0)
        detail.style.left = `${left}px`; detail.style.top = `${top}px`
        detail.style.width = `${width}px`; detail.style.height = `${height}px`
        detail.style.display = 'block'
        detail.dataset.scale = String(scale)
        detailRegion.current = region
        if (cachePolicy.current.cacheLimit > 0) {
          const previous = rendered.raster.precision
          rendered.raster.precision = { ...region, buffer }
          retained = true
          if (previous) { previous.buffer.width = 0; previous.buffer.height = 0 }
          trimCache()
        }
      } catch (error) {
        if (!cancelled) setRenderError(error instanceof Error ? error.message : String(error))
      } finally {
        if (buffer && !retained) buffer.width = buffer.height = 0
        release?.()
        running = false
        if (!cancelled) {
          if (!props.embeddedPage) setDetailBusy(false)
          if (dirty) schedule()
        }
      }
    }
    scroll.addEventListener('scroll', onMovement, { passive: true })
    const observer = new ResizeObserver(onMovement)
    observer.observe(scroll)
    window.addEventListener('resize', onMovement)
    let dprMedia: MediaQueryList | null = null
    const watchDpr = () => {
      dprMedia?.removeEventListener('change', onDprChange)
      dprMedia = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
      dprMedia.addEventListener('change', onDprChange)
    }
    function onDprChange() { watchDpr(); onMovement() }
    watchDpr()
    request(40)
    return () => { cancelled = true; abort.abort(); clearTimeout(timer); clearTimeout(refillTimer); task?.cancel(); observer.disconnect(); dprMedia?.removeEventListener('change', onDprChange); window.removeEventListener('resize', onMovement); scroll.removeEventListener('scroll', onMovement) }
  }, [graphics?.buffer, renderKey, scale, rotation, mirror, props.precisionPixels, isOffscreen])

  async function fitPage(targetPage = pageNumber, targetRotation = rotation, preserveCenter = false) {
    if (!session || !scrollRef.current) return
    const scroll = scrollRef.current
    const key = activeKey.current
    const style = getComputedStyle(scroll)
    const padX = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0)
    const padY = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0)
    let page: PDFPageProxy
    try { page = await session.pdf.getPage(targetPage) }
    catch (error) {
      if (activeKey.current === key) console.warn(`PDF page geometry unavailable on page ${targetPage}:`, error)
      return
    }
    if (activeKey.current !== key || scrollRef.current !== scroll) return
    cancelAnimationFrame(wheelFrame.current); wheelFrame.current = 0
    const viewport = page.getViewport({ scale: 1, rotation: (page.rotate + targetRotation) % 360 })
    const next = Math.max(0.1, Math.min(maxScale, Math.max(1, scroll.clientWidth - padX) / viewport.width,
      Math.max(1, scroll.clientHeight - padY) / viewport.height))
    activeZoom.current = null; zoomAnchor.current = null
    queuedScale.current = next
    if (preserveCenter && readingMode === 'continuous-scroll' && next !== scale) pendingView.current = captureView()
    setScale(next)
  }

  function clickText(event: React.MouseEvent) {
    const start = pointerStart.current
    if (event.detail > 1 || suppressClick.current || handTool || !start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5 || !rendered || rendered.key !== renderKey) return
    if (window.getSelection()?.toString()) return
    const target = (event.target as HTMLElement).closest('span')
    const segmentIndex = rendered.divs.findIndex(div => div === target)
    const segment = rendered.index.segments[segmentIndex]
    if (!segment?.text.trim()) return
    const node = target?.firstChild
    if (!node || node.nodeType !== Node.TEXT_NODE) return
    if (segment.padReferenceOffset !== undefined) {
      const reference = segment.text.slice(segment.padReferenceOffset).trimEnd()
      props.onTerm(reference, { page: pageNumber, start: segment.start + segment.padReferenceOffset, length: reference.length })
      return
    }
    const caret = document.caretPositionFromPoint?.(event.clientX, event.clientY)
    let localOffset: number | null = caret?.offsetNode === node ? caret.offset : null
    if (localOffset === null) {
      // 浏览器无法给出当前文字节点的光标位置时，按字符矩形命中；距离不唯一则不猜测。
      const candidates: { offset: number; distance: number }[] = []
      for (let offset = 0; offset < segment.text.length; offset++) {
        const range = document.createRange()
        range.setStart(node, offset); range.setEnd(node, offset + 1)
        for (const rect of range.getClientRects()) {
          if (event.clientX < rect.left - 0.5 || event.clientX > rect.right + 0.5 || event.clientY < rect.top - 0.5 || event.clientY > rect.bottom + 0.5) continue
          candidates.push({ offset, distance: Math.hypot(event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2) })
        }
      }
      candidates.sort((first, second) => first.distance - second.distance)
      if (!candidates.length || (candidates[1] && Math.abs(candidates[1].distance - candidates[0].distance) < 0.1)) return
      localOffset = candidates[0].offset
    }
    let offset = segment.start + localOffset
    let token = keywordAt(rendered.index.text, offset)
    if (!token && localOffset > 0) {
      const previousCharacter = document.createRange()
      previousCharacter.setStart(node, localOffset - 1); previousCharacter.setEnd(node, localOffset)
      const inside = [...previousCharacter.getClientRects()].some(rect => event.clientX >= rect.left - 0.5 && event.clientX <= rect.right + 0.5 && event.clientY >= rect.top - 0.5 && event.clientY <= rect.bottom + 0.5)
      if (inside) { offset--; token = keywordAt(rendered.index.text, offset) }
    }
    if (token) {
      let tokenStart = offset
      while (tokenStart > 0 && keywordAt(rendered.index.text, tokenStart - 1) === token) tokenStart--
      props.onTerm(token, { page: pageNumber, start: tokenStart, length: token.length })
    }
  }

  const projectedAnnotations = useMemo((): ProjectedAnnotation[] => {
    if (!rendered || rendered.key !== renderKey || !rendered.index.annotations?.length) return []
    const vp = rendered.page.getViewport({ scale: 1, rotation: (rendered.page.rotate + rotation) % 360 })
    return rendered.index.annotations.map(item => ({ item, ...projectPdfRect(vp, item.rect) }))
  }, [rendered, renderKey, rotation])

  const currentPageAnnotationCount = rendered?.key === renderKey
    ? (rendered.index.annotations?.length ?? 0)
    : (session?.pages[pageNumber - 1]?.annotations?.length ?? 0)

  async function copyAnnotationText(tag: string, value: string) {
    try {
      await navigator.clipboard.writeText(value)
      window.clearTimeout(copiedTimerRef.current)
      setCopiedTag(tag)
      copiedTimerRef.current = window.setTimeout(() => setCopiedTag(''), 1500)
    } catch { /* ignore clipboard errors */ }
  }

  const paper = <div className={`paper ${mirror ? 'is-mirrored' : ''}`} ref={paperRef} data-page={pageNumber}>
    <div className="page-content" ref={contentRef} />
    <canvas ref={detailRef} className="detail-canvas" style={{ display: 'none' }} />
    <div ref={layerRef} className="textLayer" onPointerDown={event => { pointerStart.current = { x: event.clientX, y: event.clientY } }} onClick={clickText} />
    {dim && rectangles.length > 0 && <svg className="dim-layer" width="100%" height="100%">
      <defs><mask id={`mask-${slot}-${pageNumber}`}><rect width="100%" height="100%" fill="white" />
        {rectangles.map((rect, index) => <rect key={index} x={rect.left * scale - 2} y={rect.top * scale - 2} width={rect.width * scale + 4} height={rect.height * scale + 4} fill="black" />)}
      </mask></defs><rect width="100%" height="100%" fill={`rgba(0,0,0,${props.dimOpacity ?? 0.62})`} mask={`url(#mask-${slot}-${pageNumber})`} />
    </svg>}
    <div className="highlight-layer">{rectangles.map((rect, index) => <div key={index} data-term={rect.term}
      data-start={rect.start} data-length={rect.length} data-annotation-hit={rect.annotationId}
      className={`hit-rectangle ${navigation?.match.page === pageNumber && navigation?.match.start === rect.start && navigation?.match.length === rect.length && navigation?.match.annotationId === rect.annotationId && navigation?.term === rect.term ? 'current-hit' : ''}`}
      style={{ left: rect.left * scale, top: rect.top * scale, width: rect.width * scale, height: rect.height * scale, borderColor: rect.color, background: `${rect.color}30` }} />)}</div>
    {annotationController.active && projectedAnnotations.length > 0 && <div className="annotation-layer" data-annotation-count={projectedAnnotations.length}>
      {projectedAnnotations.map(({ item, left, top, width, height }) => {
        const isCurrentCard = annotationController.activeCard?.page === pageNumber && annotationController.activeCard.id === item.id
        const isPinnedCard = Boolean(isCurrentCard && annotationController.activeCard?.pinned)
        const isSearchHit = navigation?.match.page === pageNumber && navigation?.match.annotationId === item.id
        return <button
          key={item.id}
          type="button"
          className={`annot-hotspot ${isCurrentCard ? 'is-active' : ''} ${isPinnedCard ? 'is-pinned' : ''} ${isSearchHit ? 'is-search-hit' : ''}`}
          data-annot-id={item.id}
          aria-label={item.title ? `元件注释 ${item.title}` : item.kind === 'component-params' ? '查看元件参数' : '查看图纸批注'}
          aria-expanded={isCurrentCard}
          style={{ left: left * scale, top: top * scale, width: width * scale, height: height * scale }}
          onPointerEnter={event => annotationController.onHotspotEnter(pageNumber, item, event.currentTarget, event.clientX, event.clientY)}
          onPointerMove={event => annotationController.onHotspotMove(pageNumber, item, event.currentTarget, event.clientX, event.clientY)}
          onPointerLeave={() => annotationController.onHotspotLeave(pageNumber, item)}
          onClick={event => {
            event.stopPropagation()
            annotationController.onHotspotClick(pageNumber, item, event.currentTarget)
          }}
        />
      })}
    </div>}
    {session && rendered?.key === renderKey && (tool.mode !== 'read' || props.ink.strokes.length > 0) &&
      <InkLayer key={renderKey} page={rendered.page} rotation={rotation} mirror={mirror} tool={tool} strokes={props.ink.strokes} edit={props.onInk} />}
    {session && rendered?.key === renderKey && (rulerController.active || rulerController.segment?.page === pageNumber) && (
      <RulerLayer
        page={rendered.page}
        scale={scale}
        rotation={rotation}
        mirror={mirror}
        active={rulerController.active}
        unit={rulerController.unit}
        calibrationFactor={rulerController.calibrationFactor}
        segment={rulerController.segment}
        onChange={rulerController.onChange}
      />
    )}
  </div>
  if (props.embeddedPage) return paper

  const cardAnnotation = activeCard?.annotation ?? null
  const nonEmptyFields = cardAnnotation?.fields.filter(field => field.value.trim().length > 0) ?? []
  const emptyFieldCount = cardAnnotation ? cardAnnotation.fields.length - nonEmptyFields.length : 0
  const displayedFields = cardAnnotation
    ? (showEmptyFields || nonEmptyFields.length === 0 ? cardAnnotation.fields : nonEmptyFields)
    : []
  const copyAllPayload = cardAnnotation
    ? (cardAnnotation.kind === 'component-params'
        ? displayedFields.map(field => `${field.key}: ${field.value}`).join('\n')
        : cardAnnotation.rawLines.join('\n'))
    : ''

  const activeMeasurement = rulerSegment ? measureRulerPoints(rulerSegment.start, rulerSegment.end, rulerUnit, rulerScaleFactor) : null

  return <section ref={paneRef} className={`pdf-pane ${dragging ? 'drop-active' : ''} ${props.collapsed ? 'is-collapsed' : ''} ${props.transitioning ? 'is-transitioning' : ''}`}
    data-slot={slot} data-rotation={rotation} data-mirror={mirror ? 'on' : 'off'} inert={props.collapsed || undefined}
    data-reading-mode={readingMode} data-annotation-mode={effectiveAnnotationMode ? 'on' : 'off'} data-ruler-mode={effectiveRulerMode ? 'on' : 'off'}
    onPointerDownCapture={() => props.onActivate?.()}
    onMouseDown={event => {
      if (tool.mode === 'read' && (event.button === 3 || event.button === 4) &&
        !(event.target instanceof HTMLElement && event.target.closest('input,textarea,select,[contenteditable="true"]')) &&
        !document.querySelector('.modal-backdrop, .guide-spotlight-overlay, .toolbox-popover') &&
        stepHistory(event.button === 3 ? -1 : 1)) event.preventDefault()
    }}
    onDragOver={event => { event.preventDefault(); setDragging(true) }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false) }}
    onDrop={event => { event.preventDefault(); setDragging(false); const file = event.dataTransfer.files[0]; if (file) props.onFile(file) }}>
    <header className="pane-header"><span className="slot-label">{slot === 0 ? 'A' : 'B'}</span>
      <strong title={session?.name ?? props.passwordPrompt?.name}>{session?.name ?? props.passwordPrompt?.name ?? (slot === 0 ? '原理图' : '位号 / 丝印 / 走线图')}</strong>
      <button title="打开 PDF" onClick={() => fileRef.current?.click()}><FilePlus2 size={17} /><span>打开 PDF</span></button>
      {(session || props.passwordPrompt || props.loading) && <button title="关闭图纸" aria-label={`关闭文档 ${slot === 0 ? 'A' : 'B'}`} onClick={props.onClose}><X size={16} /></button>}
      <input ref={fileRef} type="file" accept="application/pdf,.pdf" hidden onChange={event => {
        const file = event.target.files?.[0]; if (file) props.onFile(file); event.target.value = ''
      }} />
    </header>
    <div className="pane-toolbar" ref={toolbarRef}>
      <button className="pane-page-step" title="上一页" disabled={!session || pageNumber <= 1} onClick={() => goToPage(pageNumber - 1)}><ChevronLeft size={17} /></button>
      <input aria-label={`文档 ${slot === 0 ? 'A' : 'B'} 页码`} type="number" min={1} max={session?.pdf.numPages ?? 1} disabled={!session}
        value={pageDraft?.base === pageNumber ? pageDraft.value : pageNumber}
        onChange={event => {
          const raw = event.target.value, parsed = Number(raw)
          if (raw.trim() !== '' && Number.isInteger(parsed) && parsed >= 1 && parsed <= (session?.pdf.numPages ?? 1)) {
            setPageDraft({ value: raw, base: parsed }); goToPage(parsed)
          } else setPageDraft({ value: raw, base: pageNumber })
        }}
        onBlur={() => {
          if (pageDraft && pageDraft.base === pageNumber && pageDraft.value.trim() !== '' && Number.isFinite(Number(pageDraft.value))) {
            goToPage(Math.round(Number(pageDraft.value)))
          }
          setPageDraft(null)
        }}
        onKeyDown={event => {
          if (event.key === 'Enter') event.currentTarget.blur()
          else if (event.key === 'Escape') { setPageDraft(null); event.currentTarget.blur() }
        }} />
      <span className="pane-page-total" title={`共 ${session?.pdf.numPages ?? 0} 页`}>/ {session?.pdf.numPages ?? 0}</span>
      <button className="pane-page-step" title="下一页" disabled={!session || pageNumber >= session.pdf.numPages} onClick={() => goToPage(pageNumber + 1)}><ChevronRight size={17} /></button>
      <button title="整页适配" disabled={!session} onClick={() => void fitPage(pageNumber, rotation, true)}><Scan size={17} /></button>
      <button className="pane-more-toggle" ref={moreToolsButton} type="button" title="更多图纸工具" aria-label={`文档 ${slot === 0 ? 'A' : 'B'} 更多工具`}
        aria-expanded={moreTools} aria-controls={`pane-more-${slot}`}
        onPointerDown={event => event.preventDefault()} onClick={() => setMoreTools(value => !value)}><Ellipsis size={18} /></button>
      <div id={`pane-more-${slot}`} className={`pane-more-panel ${moreTools ? 'is-open' : ''}`}>
      <i /><button title="缩小" disabled={!session || scale <= 0.1} onClick={() => changeScale(Math.max(0.1, scale / 1.25))}><ZoomOut size={17} /></button>
      <input className="zoom-value" aria-label={`文档 ${slot === 0 ? 'A' : 'B'} 缩放百分比`} title="缩放百分比" type="number" min={10} max={maxScale * 100} step={10} disabled={!session}
        value={zoomDraft?.base === Math.round(scale * 100) ? zoomDraft.value : Math.round(scale * 100)}
        onChange={event => {
          const raw = event.target.value, parsed = Number(raw)
          if (raw.trim() !== '' && Number.isFinite(parsed) && parsed >= 10 && parsed <= maxScale * 100) {
            const nextScale = parsed / 100
            setZoomDraft({ value: raw, base: Math.round(nextScale * 100) }); changeScale(nextScale)
          } else setZoomDraft({ value: raw, base: Math.round(scale * 100) })
        }}
        onBlur={() => {
          const currentPct = Math.round(scale * 100)
          if (zoomDraft && zoomDraft.base === currentPct && zoomDraft.value.trim() !== '' && Number.isFinite(Number(zoomDraft.value))) {
            changeScale(Math.max(0.1, Math.min(maxScale, Number(zoomDraft.value) / 100)))
          }
          setZoomDraft(null)
        }}
        onKeyDown={event => {
          if (event.key === 'Enter') event.currentTarget.blur()
          else if (event.key === 'Escape') { setZoomDraft(null); event.currentTarget.blur() }
        }} /><span>%</span>
      <button title="放大" disabled={!session || scale >= maxScale} onClick={() => changeScale(Math.min(maxScale, scale * 1.25))}><ZoomIn size={17} /></button>
      <i /><button title="顺时针旋转 90°" aria-label={`文档 ${slot === 0 ? 'A' : 'B'} 顺时针旋转 90°`} disabled={!session} onClick={() => { activeZoom.current = null; zoomAnchor.current = null; pendingView.current = captureView(); setRotation(value => (value + 90) % 360) }}><RotateCw size={17} /></button>
      <button title="水平镜像翻转 (H)" aria-label={`文档 ${slot === 0 ? 'A' : 'B'} 水平镜像`} aria-pressed={mirror} disabled={!session} onClick={toggleMirror}><FlipVertical2 size={17} /></button>
      <button title={handTool ? '文字选择' : '抓手平移'} aria-pressed={handTool && tool.mode === 'read'} onClick={() => {
        if (tool.mode !== 'read') props.onExitInk?.()
        setHandTool(value => {
          const next = !value
          if (next) { clearHoverTimer(); setActiveCard(null); setAnnotationMode(false); setRulerMode(false) }
          return next
        })
      }}>{handTool ? <MousePointer2 size={17} /> : <Hand size={17} />}</button>
      <button type="button" className="annot-mode-btn"
        title={effectiveAnnotationMode ? '退出元件注释查看 (Esc)' : currentPageAnnotationCount > 0 ? `查看元件注释（本页 ${currentPageAnnotationCount} 处）` : '查看元件注释'}
        aria-label={`文档 ${slot === 0 ? 'A' : 'B'} 元件注释`}
        aria-pressed={effectiveAnnotationMode}
        disabled={!session}
        onClick={() => {
          const next = !effectiveAnnotationMode
          if (next) {
            if (tool.mode !== 'read') props.onExitInk?.()
            if (handTool) setHandTool(false)
            if (rulerMode) setRulerMode(false)
          } else {
            clearHoverTimer()
            setActiveCard(null)
          }
          setAnnotationMode(next)
        }}>
        <MessageSquareText size={16} />
        {currentPageAnnotationCount > 0 && <span className="annot-count-badge">{currentPageAnnotationCount > 99 ? '99+' : currentPageAnnotationCount}</span>}
      </button>
      <details ref={actionsMenuRef} className="drawing-actions">
        <summary title="批注与截图" aria-label={`文档 ${slot === 0 ? 'A' : 'B'} 辅助与截图`}>
          <SlidersHorizontal size={16} aria-hidden="true" /><span>辅助与截图</span>
        </summary>
        <div className="pane-submenu">
          <button type="button" disabled={!session} aria-pressed={effectiveRulerMode} onClick={() => {
            actionsMenuRef.current?.removeAttribute('open')
            setMoreTools(false)
            toggleRuler()
          }}><Ruler size={15} /><span>标尺测距 (mm / mil)</span><kbd>M</kbd></button>
          <button type="button" aria-label={`文档 ${slot === 0 ? 'A' : 'B'} 连续阅读`} aria-pressed={readingMode !== 'off'} disabled={!session}
            onClick={() => {
              actionsMenuRef.current?.removeAttribute('open')
              changeReadingMode(readingMode === 'off' ? props.continuousMode ?? 'continuous-scroll' : 'off')
            }}><BookOpen size={15} /><span>连续阅读模式</span></button>
          <button type="button" disabled={!props.viewHistory?.past.length} onClick={() => {
            actionsMenuRef.current?.removeAttribute('open')
            stepHistory(-1)
          }}><ArrowLeft size={15} /><span>后退视图</span><kbd>Alt+←</kbd></button>
          <button type="button" disabled={!props.viewHistory?.future.length} onClick={() => {
            actionsMenuRef.current?.removeAttribute('open')
            stepHistory(1)
          }}><ArrowRight size={15} /><span>前进视图</span><kbd>Alt+→</kbd></button>
          {session && <button type="button" onPointerDown={event => event.preventDefault()}
            onClick={() => {
              actionsMenuRef.current?.removeAttribute('open')
              setMoreTools(false)
              const selection = window.getSelection()
              if (selection?.anchorNode && selection.focusNode && scrollRef.current?.contains(selection.anchorNode) &&
                scrollRef.current.contains(selection.focusNode)) props.onTraceSelection?.(selection.toString())
              else props.onTraceSelection?.('')
            }}><Search size={15} /><span>追踪所选网名</span></button>}
          <label className="submenu-toggle" title="强制容错">
            <span>强制容错匹配</span>
            <input type="checkbox" aria-label="强制容错" checked={props.tolerant} onChange={event => props.onTolerant(event.target.checked)} />
          </label>
          <hr className="submenu-sep" />
          <button type="button" disabled={!session || captureBusy} onClick={() => {
            actionsMenuRef.current?.removeAttribute('open')
            setMoreTools(false)
            screenshot()
          }}>复制带批注截图</button>
          <button type="button" disabled={!session || captureBusy} onClick={() => {
            if (!scrollRef.current || !paneRef.current) return
            const { x, y } = domBox(scrollRef.current)
            const pane = domBox(paneRef.current)
            actionsMenuRef.current?.removeAttribute('open')
            setMoreTools(false)
            clearHoverTimer(); setActiveCard(null)
            props.onExitInk?.()
            setRulerMode(false)
            setCaptureArea({ x, y, left: x - pane.x, top: y - pane.y, width: scrollRef.current.clientWidth, height: scrollRef.current.clientHeight })
          }}>框选并复制</button>
          <button type="button" disabled={!session?.fingerprint} onClick={() => {
            actionsMenuRef.current?.removeAttribute('open')
            setMoreTools(false)
            props.onSidecar?.('save')
          }}>导出批注 JSON</button>
          <button type="button" disabled={!session?.fingerprint} onClick={() => {
            actionsMenuRef.current?.removeAttribute('open')
            setMoreTools(false)
            props.onSidecar?.('load')
          }}>导入批注 JSON</button>
        </div>
      </details>
      </div>
    </div>
    {props.samples.length > 0 && <div className="sample-bar"><select aria-label={`文档 ${slot === 0 ? 'A' : 'B'} 样本`} value="" onChange={event => props.onSample(event.target.value)}>
      <option value="">本机验证样本</option>{props.samples.map(name => <option key={name}>{name}</option>)}
    </select></div>}
    {(props.error || renderError) && <div role="alert" className="error">{props.error || renderError}</div>}
    {captureMessage && <div className="capture-status" role="status">{captureMessage}{captureFallback &&
      <button onClick={() => downloadBlob(captureFallback, `${session?.name ?? 'drawing'}.png`)}>另存 PNG</button>}</div>}
    {(effectiveRulerMode || rulerSegment) && session && (
      <div className="ruler-hud" role="region" aria-label={`文档 ${slot === 0 ? 'A' : 'B'} 标尺测距`}>
        <Ruler size={14} className="ruler-hud-icon" />
        <span className="ruler-hud-readout">
          {activeMeasurement
            ? <><strong>{formatRulerValue(activeMeasurement.distance, rulerUnit)}</strong>
                <small>ΔX {formatRulerValue(activeMeasurement.dx, rulerUnit)} · ΔY {formatRulerValue(activeMeasurement.dy, rulerUnit)}</small></>
            : '点击或拖动图面两点测距'}
        </span>
        <div className="segmented ruler-unit-switch" role="group" aria-label="标尺单位">
          <button type="button" aria-pressed={rulerUnit === 'mm'} onClick={() => setRulerUnit('mm')}>mm</button>
          <button type="button" aria-pressed={rulerUnit === 'mil'} onClick={() => setRulerUnit('mil')}>mil</button>
        </div>
        {!calibrating ? (
          <button
            type="button"
            className="ruler-hud-btn"
            disabled={!activeMeasurement || activeMeasurement.distancePt < 0.05}
            title="以当前测量的线段长度输入已知物理尺寸，校准非 1:1 图纸的比例尺"
            onClick={() => {
              if (!activeMeasurement) return
              setCalibrationInput(rulerUnit === 'mm' ? activeMeasurement.distance.toFixed(2) : activeMeasurement.distance.toFixed(1))
              setCalibrationError('')
              setCalibrating(true)
            }}
          >
            {Math.abs(rulerScaleFactor - 1) > 0.0005 ? `比例 ${rulerScaleFactor.toFixed(3)}×（校准）` : '1:1 校准'}
          </button>
        ) : (
          <form
            className="ruler-calibrate-form"
            onSubmit={event => {
              event.preventDefault()
              if (!activeMeasurement) return
              const res = computeCalibrationFactor(activeMeasurement.distancePt, calibrationInput, rulerUnit)
              if (res.error) {
                setCalibrationError(res.error)
                return
              }
              setRulerScaleFactor(res.factor)
              setCalibrationError('')
              setCalibrating(false)
            }}
          >
            <input
              type="number"
              step="any"
              min="0.001"
              aria-label="校准实际长度"
              placeholder={`实际 ${rulerUnit}`}
              value={calibrationInput}
              onChange={event => setCalibrationInput(event.target.value)}
            />
            <span>{rulerUnit}</span>
            <button type="submit" className="ruler-hud-btn is-primary">确定</button>
            <button type="button" className="ruler-hud-btn" onClick={() => { setCalibrating(false); setCalibrationError('') }}>取消</button>
          </form>
        )}
        {Math.abs(rulerScaleFactor - 1) > 0.0005 && !calibrating && (
          <button type="button" className="ruler-hud-btn" onClick={() => setRulerScaleFactor(1)}>恢复 1:1</button>
        )}
        {rulerSegment && (
          <button type="button" className="ruler-hud-btn" onClick={() => { setRulerSegment(null); setCalibrating(false); setCalibrationError('') }}>清除</button>
        )}
        <button type="button" className="ruler-hud-btn" aria-label="退出标尺测距" title="退出标尺测距 (Esc)" onClick={() => { setRulerMode(false); setRulerSegment(null); setCalibrating(false); setCalibrationError('') }}>
          <X size={14} />
        </button>
        {calibrationError && <span role="alert" className="ruler-cal-error">{calibrationError}</span>}
      </div>
    )}
    <div className={`pdf-scroll ${handTool && tool.mode === 'read' ? 'hand-tool' : ''} ${panning ? 'is-panning' : ''}`} ref={scrollRef}
      onPointerDownCapture={event => {
        flowMotion.current.until = 0
        suppressClick.current = false
        if (event.button !== 1 && !(handTool && tool.mode === 'read' && event.button === 0)) return
        event.preventDefault()
        activeZoom.current = null
        window.getSelection()?.removeAllRanges()
        const scroll = event.currentTarget
        panStart.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: scroll.scrollLeft, top: scroll.scrollTop }
        suppressClick.current = true; setPanning(true)
        scroll.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => {
        const start = panStart.current
        if (!start || start.pointerId !== event.pointerId) return
        event.currentTarget.scrollTo({ left: start.left + start.x - event.clientX,
          top: start.top + start.y - event.clientY, behavior: 'instant' })
      }}
      onPointerUp={event => {
        if (panStart.current?.pointerId !== event.pointerId) return
        panStart.current = null; setPanning(false)
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      }}
      onPointerCancel={() => { panStart.current = null; setPanning(false) }}
      onLostPointerCapture={() => { panStart.current = null; setPanning(false) }}
      onAuxClick={event => { if (event.button === 1) event.preventDefault() }}
      onClick={event => {
        if (suppressClick.current || !activeCardRef.current?.pinned) return
        if (!(event.target as HTMLElement).closest('.annot-hotspot')) {
          setActiveCard(null)
        }
      }}>
      {!session ? (props.passwordPrompt ? <div className="empty-pane">
        <form className="password-card" autoComplete="off" onSubmit={event => {
          event.preventDefault()
          if (password) props.onPasswordSubmit?.(password)
        }}>
          <Lock size={34} />
          <h2>PDF 受密码保护</h2>
          <p className="password-file" title={props.passwordPrompt.name}>{props.passwordPrompt.name}</p>
          {props.passwordPrompt.incorrect && <div role="alert" className="error">密码错误，请重新输入</div>}
          <input ref={passwordRef} type="password" aria-label={`文档 ${slot === 0 ? 'A' : 'B'} 密码`}
            placeholder="请输入打开密码" autoComplete="off" value={password} onChange={event => setPassword(event.target.value)} autoFocus />
          <div className="password-actions">
            <button type="button" onClick={() => props.onPasswordCancel?.()}>取消</button>
            <button type="submit" className="search-command" disabled={!password}>解锁打开</button>
          </div>
        </form>
      </div> : <div className="empty-pane"><FilePlus2 size={40} /><h2>{props.loading ? '正在打开 PDF' : '尚未打开 PDF'}</h2></div>) :
        readingMode === 'continuous-scroll' ? <div className="page-flow" style={{ width: flowWidth, height: (layout.at(-1)?.top ?? 0) + (layout.at(-1)?.height ?? 0) + 20 }}>
          {mountedPages.map(number => layout[number - 1]).filter(Boolean).map(page => <div key={page.page} className="page-slot" data-flow-page={page.page} style={{ width: page.width, height: page.height, top: page.top }}>
            <PdfPane {...props} embeddedPage={page.page} sharedScroll={scrollRef}
              sharedScale={scale} sharedRotation={rotation} sharedMirror={mirror} sharedCache={pageCache} protectedKeys={protectedKeys}
              sharedAnnotationController={annotationController}
              sharedRulerController={rulerController}
              parentViewRevision={viewRevision} flowMotion={flowMotion}
              neighborSide={page.page < visible[0] ? -1 : 1}
              offscreen={!visible.includes(page.page)}
              previewPixels={Math.floor(6000000 / Math.max(3, mountedPages.length))}
              precisionPixels={Math.floor(detailPixelBudget / Math.max(1, visible.length))}
              navigation={navigation?.match.page === page.page && (readyNavigation === navigation.id || navigation.preservePosition) ? navigation : null} />
          </div>)}
        </div> : paper}
    </div>
    {captureArea && <div className="capture-selector"
      style={{ left: captureArea.left, top: captureArea.top, width: captureArea.width, height: captureArea.height }}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return
        event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId)
        captureStart.current = { x: event.clientX, y: event.clientY }
      }}
      onPointerMove={event => {
        const from = captureStart.current
        if (!from) return
        const x = Math.min(from.x, event.clientX) - captureArea.x, y = Math.min(from.y, event.clientY) - captureArea.y
        const box = event.currentTarget.firstElementChild
        box?.setAttribute('style', `left:${x}px;top:${y}px;width:${Math.abs(from.x - event.clientX)}px;height:${Math.abs(from.y - event.clientY)}px`)
      }}
      onPointerUp={event => {
        const from = captureStart.current
        captureStart.current = null; setCaptureArea(null)
        if (!from) return
        screenshot({ x: Math.min(from.x, event.clientX), y: Math.min(from.y, event.clientY),
          width: Math.abs(from.x - event.clientX), height: Math.abs(from.y - event.clientY) })
      }}
      onPointerCancel={() => { captureStart.current = null; setCaptureArea(null) }}><span /><strong>拖动框选图面 · Esc 取消</strong></div>}
    {activeCard && cardAnnotation && effectiveAnnotationMode && <div
      ref={cardRef}
      className={`annot-card ${activeCard.pinned ? 'is-pinned' : 'is-preview'}`}
      role="dialog"
      aria-label={cardAnnotation.title ? `元件参数 ${cardAnnotation.title}` : cardAnnotation.kind === 'component-params' ? '元件参数详情' : '图纸批注详情'}
      data-pinned={activeCard.pinned ? 'true' : 'false'}
      style={{ left: cardPosition.left, top: cardPosition.top, maxHeight: cardPosition.maxHeight }}>
      <header className="annot-card-header">
        <div className="annot-card-title">
          <MessageSquareText size={14} className="annot-card-icon" />
          <strong>{cardAnnotation.title ? `${cardAnnotation.kind === 'component-params' ? '元件参数' : '批注'} · ${cardAnnotation.title}` : (cardAnnotation.kind === 'component-params' ? '元件参数' : '图纸批注')}</strong>
          <span className={`annot-pin-badge ${activeCard.pinned ? 'is-pinned' : ''}`}>
            {activeCard.pinned ? <><Pin size={11} />已固定</> : '点击元件固定'}
          </span>
        </div>
        {activeCard.pinned && <div className="annot-card-header-actions">
          {copyAllPayload && <button type="button" className="annot-mini-btn" aria-label="复制全部参数" title="复制当前展示的全部内容"
            onClick={() => void copyAnnotationText('__all__', copyAllPayload)}>
            {copiedTag === '__all__' ? <><Check size={12} /><span>已复制</span></> : <><Copy size={12} /><span>复制全部</span></>}
          </button>}
          <button type="button" className="annot-close-btn" aria-label="关闭注释卡片" title="关闭 (Esc)"
            onClick={() => setActiveCard(null)}><X size={14} /></button>
        </div>}
      </header>
      <div className="annot-card-body">
        {cardAnnotation.kind === 'component-params' ? (
          <div className="annot-field-list">
            {displayedFields.map((field, idx) => {
              const hasValue = field.value.trim().length > 0
              const rowTag = `row-${idx}`
              return <div key={`${field.key}-${idx}`} className={`annot-field-row ${hasValue ? '' : 'is-empty'}`}>
                <span className="annot-field-key" title={field.key}>{field.key}</span>
                <span className="annot-field-val">{hasValue ? field.value : '—'}</span>
                {activeCard.pinned && hasValue && <span className="annot-row-actions">
                  <button type="button" className="annot-row-btn" aria-label={`复制 ${field.key}`} title={`复制 ${field.key}`}
                    onClick={() => void copyAnnotationText(rowTag, field.value)}>
                    {copiedTag === rowTag ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                  {props.onSearchValue && <button type="button" className="annot-row-btn" aria-label={`搜索 ${field.key}`} title={`将「${field.value}」加入左侧联动搜索`}
                    onClick={() => props.onSearchValue?.(field.value)}>
                    <Search size={12} />
                  </button>}
                </span>}
              </div>
            })}
          </div>
        ) : (
          <div className="annot-note-text">{cardAnnotation.rawLines.join('\n')}</div>
        )}
      </div>
      {cardAnnotation.kind === 'component-params' && emptyFieldCount > 0 && nonEmptyFields.length > 0 && (
        <footer className="annot-card-footer">
          {activeCard.pinned ? (
            <button type="button" className="annot-empty-toggle" onClick={() => setShowEmptyFields(v => !v)}>
              {showEmptyFields ? <><ChevronUp size={13} />隐藏空字段</> : <><ChevronDown size={13} />显示空字段 ({emptyFieldCount})</>}
            </button>
          ) : (
            <span className="annot-preview-hint">已折叠 {emptyFieldCount} 项空字段 · 点击元件可复制或展开</span>
          )}
        </footer>
      )}
    </div>}
    <footer className="pane-status"><span className={busy || detailBusy || props.loading || props.passwordPrompt || (session && !session.ready) ? 'status-dot working' : 'status-dot'} />
      <span>{busy ? '渲染中' : detailBusy ? '精绘中' : props.passwordPrompt ? '等待输入密码' : session ? session.ready ? session.indexFailures ? `文字索引完成 · ${session.indexFailures} 页无法提取文字` : session.search.hasText ? `文字索引完成 · ${session.pdf.numPages} 页` : '无可提取文字 · 仅查看' : `索引中 ${session.indexed}/${session.pdf.numPages}` : '未加载'}</span>
      <span>{session?.ready ? `${matches.count} 处命中` : ''}</span>
    </footer>
  </section>
}