import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Download, Printer, RefreshCw, X } from 'lucide-react'
import type { InkState, Stroke } from './ink'
import type { DocumentSession } from './pdf'
import type { ColoredMatch, PanePrintContext } from './PdfPane'
import {
  parsePageRange,
  renderPrintPage,
  renderPrintSlice,
  resolvePrintLandscape,
  revokePrintSheets,
} from './printDrawing'
import type { PrintOrientation, PrintRangeMode, RenderedPrintSheet } from './printDrawing'

export type PrinterDeviceInfo = {
  name: string
  displayName: string
  isDefault?: boolean
}

export type PrintPaperSize = 'auto' | 'A4' | 'A3' | 'Letter' | 'Legal'

export type DesktopPrintRequest = {
  mode?: 'browser-print' | 'save-pdf' | 'printer' | 'system-dialog'
  deviceName?: string
  landscape?: boolean
  pageSize?: PrintPaperSize
  color?: boolean
  copies?: number
  suggestedName?: string
  pageRangesText?: string
  pageNumbers?: number[]
}

export type DesktopPrintResult = {
  ok: boolean
  cancelled?: boolean
  savedPath?: string
  error?: string
}

type PrintDialogProps = {
  availableSlots: readonly (0 | 1)[]
  initialSlot: 0 | 1
  contexts: readonly [PanePrintContext, PanePrintContext]
  documents: readonly (DocumentSession | null)[]
  ink: readonly InkState[]
  colored: readonly { byPage: Map<number, ColoredMatch[]>; count: number }[]
  cachePixels?: number
  onGetPrinters?: () => Promise<PrinterDeviceInfo[]>
  onPrintDesktop?: (options: DesktopPrintRequest) => Promise<DesktopPrintResult>
  onClose: () => void
}

export const BROWSER_PRINT_DESTINATION = '__browser_print__'
export const SAVE_AS_PDF_DESTINATION = '__save_pdf__'
const printPageStyleId = 'pdf-cross-probe-print-page-style'
const emptyStrokes: readonly Stroke[] = []

function setPrintPageStyle(config: { landscape: boolean; pageSize: PrintPaperSize } | null) {
  const existing = document.getElementById(printPageStyleId)
  if (config === null) {
    existing?.remove()
    delete document.documentElement.dataset.printMode
    return
  }
  document.documentElement.dataset.printMode = 'drawing'
  const style = existing ?? Object.assign(document.createElement('style'), { id: printPageStyleId })
  const sizeExpr = config.pageSize === 'auto'
    ? (config.landscape ? 'landscape' : 'portrait')
    : `${config.pageSize} ${config.landscape ? 'landscape' : 'portrait'}`
  style.textContent = `@media print { @page { size: ${sizeExpr}; margin: 6mm; } }`
  if (!existing) document.head.appendChild(style)
}

export default function PrintDialog({
  availableSlots,
  initialSlot,
  contexts,
  documents,
  ink,
  colored,
  cachePixels,
  onGetPrinters,
  onPrintDesktop,
  onClose,
}: PrintDialogProps) {
  const validSlots = availableSlots.filter(slot => documents[slot] !== null)
  const [selectedSlot, setTargetSlot] = useState<0 | 1>(() =>
    documents[initialSlot] ? initialSlot : (validSlots[0] ?? 0),
  )
  const targetSlot: 0 | 1 = documents[selectedSlot] ? selectedSlot : (validSlots[0] ?? 0)
  const activeSession = documents[targetSlot]
  const activeContext = contexts[targetSlot]
  const [rangeMode, setRangeMode] = useState<PrintRangeMode>('current-page')
  const [customRange, setCustomRange] = useState(() => String(contexts[initialSlot]?.pageNumber ?? 1))
  const [orientation, setOrientation] = useState<PrintOrientation>('auto')
  const [pageSize, setPageSize] = useState<PrintPaperSize>('auto')
  const [colorMode, setColorMode] = useState<'color' | 'bw'>('color')
  const [copies, setCopies] = useState(1)
  const [includeInk, setIncludeInk] = useState(true)
  const [includeHighlights, setIncludeHighlights] = useState(false)

  const [printers, setPrinters] = useState<PrinterDeviceInfo[]>([])
  const [destination, setDestination] = useState<string>(BROWSER_PRINT_DESTINATION)
  const [loadingPrinters, setLoadingPrinters] = useState(false)

  const [previewIndex, setPreviewIndex] = useState(0)
  const [previewSheet, setPreviewSheet] = useState<RenderedPrintSheet | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState('')

  const [busy, setBusy] = useState(false)
  const [awaitingSystemDialog, setAwaitingSystemDialog] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [submitError, setSubmitError] = useState('')
  const [stageSheets, setStageSheets] = useState<RenderedPrintSheet[]>([])

  const previewRef = useRef<RenderedPrintSheet | null>(null)
  const stageRef = useRef<RenderedPrintSheet[]>([])
  const jobAbortRef = useRef<AbortController | null>(null)
  const wheelCooldownRef = useRef(0)

  const refreshPrinters = useCallback(async (preserveSelection = true) => {
    if (!onGetPrinters) return
    setLoadingPrinters(true)
    try {
      const list = await onGetPrinters()
      setPrinters(list)
      setDestination(prev => {
        if (preserveSelection && (prev === BROWSER_PRINT_DESTINATION || prev === SAVE_AS_PDF_DESTINATION || list.some(item => item.name === prev))) {
          return prev
        }
        return BROWSER_PRINT_DESTINATION
      })
    } catch {
      // keep existing list
    } finally {
      setLoadingPrinters(false)
    }
  }, [onGetPrinters])

  useEffect(() => {
    void Promise.resolve().then(() => refreshPrinters(false))
  }, [refreshPrinters])

  useEffect(() => {
    if (!validSlots.length) {
      jobAbortRef.current?.abort()
      onClose()
    }
  }, [validSlots.length, onClose])

  const parsedCustom = useMemo(() => {
    if (!activeSession) return { pages: [], error: '未选择有效图纸' }
    return parsePageRange(customRange, activeSession.pdf.numPages)
  }, [activeSession, customRange])

  const targetPages = useMemo<number[]>(() => {
    if (!activeSession) return []
    const total = activeSession.pdf.numPages
    const current = Math.max(1, Math.min(total, activeContext.pageNumber))
    if (rangeMode === 'current-page') return [current]
    if (rangeMode === 'all-pages') return Array.from({ length: total }, (_, idx) => idx + 1)
    if (rangeMode === 'custom-range') return parsedCustom.pages
    return []
  }, [activeSession, activeContext.pageNumber, rangeMode, parsedCustom.pages])

  const previewPageCount = rangeMode === 'current-view' ? (activeContext.viewportSlice ? 1 : 0) : targetPages.length
  const clampedPreviewIndex = previewPageCount > 0 ? Math.min(previewIndex, previewPageCount - 1) : 0
  const currentPreviewPage = rangeMode === 'current-view' ? null : (targetPages[clampedPreviewIndex] ?? null)

  const stepPreview = useCallback((delta: number) => {
    if (previewPageCount <= 1) return
    setPreviewIndex(prev => {
      const base = Math.min(prev, previewPageCount - 1)
      return Math.max(0, Math.min(previewPageCount - 1, base + delta))
    })
  }, [previewPageCount])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        if (busy) {
          jobAbortRef.current?.abort()
          if (awaitingSystemDialog) onClose()
          return
        }
        onClose()
        return
      }
      if (busy || previewPageCount <= 1) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) return
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault()
        stepPreview(-1)
      } else if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault()
        stepPreview(1)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [busy, awaitingSystemDialog, onClose, previewPageCount, stepPreview])

  useEffect(() => () => {
    jobAbortRef.current?.abort()
    if (previewRef.current) {
      revokePrintSheets([previewRef.current])
      previewRef.current = null
    }
    if (stageRef.current.length) {
      revokePrintSheets(stageRef.current)
      stageRef.current = []
    }
    setPrintPageStyle(null)
  }, [])

  const rangeValidationError = useMemo(() => {
    if (!activeSession) return '未载入可打印图纸'
    if (rangeMode === 'current-view' && !activeContext.viewportSlice) {
      return '该图纸面板当前已收起，无法截取可视区域，请改选页码范围或先展开面板'
    }
    if (rangeMode === 'custom-range' && parsedCustom.error) {
      return parsedCustom.error
    }
    return ''
  }, [activeSession, rangeMode, activeContext.viewportSlice, parsedCustom.error])

  const activeStrokes = ink[targetSlot]?.strokes ?? emptyStrokes
  const activeMatches = colored[targetSlot]
  const visiblePreviewSheet = rangeValidationError ? null : previewSheet

  useEffect(() => {
    if (!activeSession || rangeValidationError) {
      return
    }

    const abort = new AbortController()
    void (async () => {
      await Promise.resolve()
      if (abort.signal.aborted) return
      setPreviewLoading(true)
      setPreviewError('')
      try {
        const sheet =
          rangeMode === 'current-view' && activeContext.viewportSlice
            ? await renderPrintSlice({
                session: activeSession,
                slot: targetSlot,
                rotation: activeContext.rotation,
                pages: activeContext.viewportSlice.pages,
                area: activeContext.viewportSlice.area,
                label: '当前可视区域',
                strokes: activeStrokes,
                includeInk,
                matchesByPage: activeMatches?.byPage,
                includeHighlights,
                signal: abort.signal,
                targetScale: 1.5,
                budget: 1500000,
                priority: 1,
              })
            : currentPreviewPage !== null
              ? await renderPrintPage(currentPreviewPage, {
                  session: activeSession,
                  slot: targetSlot,
                  rotation: activeContext.rotation,
                  strokes: activeStrokes,
                  includeInk,
                  matchesByPage: activeMatches?.byPage,
                  includeHighlights,
                  signal: abort.signal,
                  targetScale: 1.5,
                  budget: 1500000,
                  priority: 1,
                })
              : (() => {
                  throw new Error('没有可预览的页面')
                })()
        if (abort.signal.aborted) {
          revokePrintSheets([sheet])
          return
        }
        const previous = previewRef.current
        previewRef.current = sheet
        setPreviewSheet(sheet)
        setPreviewLoading(false)
        if (previous) revokePrintSheets([previous])
      } catch (error) {
        if (abort.signal.aborted) return
        setPreviewLoading(false)
        setPreviewError(error instanceof Error && error.message ? error.message : '无法生成打印预览')
      }
    })()

    return () => abort.abort()
  }, [
    activeSession,
    targetSlot,
    activeContext.rotation,
    activeContext.viewportSlice,
    rangeMode,
    currentPreviewPage,
    activeStrokes,
    includeInk,
    activeMatches,
    includeHighlights,
    rangeValidationError,
  ])

  const effectiveLandscape = resolvePrintLandscape(orientation, visiblePreviewSheet)
  const targetSheetCount = previewPageCount
  const canSubmit = Boolean(activeSession && !busy && !rangeValidationError && targetSheetCount > 0)
  const isBrowserPrint = Boolean(onPrintDesktop) && destination === BROWSER_PRINT_DESTINATION
  const isSavePdf = Boolean(onPrintDesktop) && destination === SAVE_AS_PDF_DESTINATION

  function switchSlot(nextSlot: 0 | 1) {
    if (busy || nextSlot === targetSlot || !documents[nextSlot]) return
    setTargetSlot(nextSlot)
    setPreviewIndex(0)
    setSubmitError('')
    const nextCtx = contexts[nextSlot]
    if (rangeMode !== 'custom-range') {
      setCustomRange(String(nextCtx.pageNumber))
    }
    if (rangeMode === 'current-view' && !nextCtx.viewportSlice) {
      setRangeMode('current-page')
    }
  }

  function changeRangeMode(nextMode: PrintRangeMode) {
    setRangeMode(nextMode)
    setPreviewIndex(0)
    setSubmitError('')
  }

  async function executePrint(forceSystemDialog = false) {
    if (!activeSession || !canSubmit) return
    const abort = new AbortController()
    jobAbortRef.current = abort
    setBusy(true)
    setAwaitingSystemDialog(false)
    setSubmitError('')

    const pageBudget = cachePixels ? Math.min(6000000, Math.max(2000000, cachePixels)) : 6000000
    const created: RenderedPrintSheet[] = []

    try {
      if (rangeMode === 'current-view' && activeContext.viewportSlice) {
        setProgress({ done: 0, total: 1 })
        const sheet = await renderPrintSlice({
          session: activeSession,
          slot: targetSlot,
          rotation: activeContext.rotation,
          pages: activeContext.viewportSlice.pages,
          area: activeContext.viewportSlice.area,
          label: '当前可视区域',
          strokes: activeStrokes,
          includeInk,
          matchesByPage: activeMatches?.byPage,
          includeHighlights,
          signal: abort.signal,
          targetScale: 3,
          budget: pageBudget,
          priority: 0,
        })
        created.push(sheet)
        setProgress({ done: 1, total: 1 })
      } else {
        const total = targetPages.length
        setProgress({ done: 0, total })
        for (let idx = 0; idx < total; idx++) {
          abort.signal.throwIfAborted()
          const pageNum = targetPages[idx]
          const sheet = await renderPrintPage(pageNum, {
            session: activeSession,
            slot: targetSlot,
            rotation: activeContext.rotation,
            strokes: activeStrokes,
            includeInk,
            matchesByPage: activeMatches?.byPage,
            includeHighlights,
            signal: abort.signal,
            targetScale: 3,
            budget: pageBudget,
            priority: 0,
          })
          created.push(sheet)
          setProgress({ done: idx + 1, total })
          if (idx + 1 < total) {
            await new Promise<void>(resolve => window.setTimeout(resolve, 0))
          }
        }
      }

      abort.signal.throwIfAborted()
      const landscape = resolvePrintLandscape(orientation, created[0])
      stageRef.current = created
      setStageSheets(created)
      setPrintPageStyle({ landscape, pageSize })

      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      abort.signal.throwIfAborted()

      const images = Array.from(document.querySelectorAll<HTMLImageElement>('.print-stage img'))
      await Promise.all(images.map(img => img.decode().catch(() => {})))
      abort.signal.throwIfAborted()

      setAwaitingSystemDialog(true)
      if (onPrintDesktop) {
        const mode: DesktopPrintRequest['mode'] = forceSystemDialog
          ? 'system-dialog'
          : destination === BROWSER_PRINT_DESTINATION
            ? 'browser-print'
            : destination === SAVE_AS_PDF_DESTINATION
              ? 'save-pdf'
              : 'printer'
        const baseName = activeSession.name.replace(/\.pdf$/i, '')
        const result = await onPrintDesktop({
          mode,
          deviceName: mode === 'printer' ? destination : undefined,
          landscape,
          pageSize,
          color: colorMode === 'color',
          copies,
          suggestedName: `${baseName}-打印`,
        })
        if (result.ok) {
          onClose()
          return
        }
        if (!result.cancelled && result.error) {
          setSubmitError(result.error)
        }
      } else {
        await new Promise<void>(resolve => {
          const done = () => {
            window.removeEventListener('afterprint', done)
            resolve()
          }
          window.addEventListener('afterprint', done, { once: true })
          window.print()
          window.setTimeout(done, 250)
        })
        onClose()
      }
    } catch (error) {
      if (!abort.signal.aborted && !(error instanceof DOMException && error.name === 'AbortError')) {
        setSubmitError(error instanceof Error && error.message ? error.message : '准备打印页面失败')
      }
    } finally {
      setPrintPageStyle(null)
      stageRef.current = []
      setStageSheets([])
      revokePrintSheets(created)
      jobAbortRef.current = null
      setAwaitingSystemDialog(false)
      setProgress(null)
      setBusy(false)
    }
  }

  if (!activeSession) return null
  const strokeCount = activeStrokes.length
  const highlightCount = activeMatches?.count ?? 0

  return (
    <>
      <div className="modal-backdrop" onClick={() => { if (!busy) onClose() }}>
        <div
          className="settings-modal print-modal"
          role="dialog"
          aria-modal="true"
          aria-label="打印图纸"
          onClick={event => event.stopPropagation()}
        >
          <header className="modal-header">
            <div>
              <h2>打印图纸</h2>
              <span className="modal-subtitle">
                图纸 {targetSlot === 0 ? 'A' : 'B'} · {activeSession.name}
                {activeContext.rotation !== 0 ? ` · 已旋转 ${activeContext.rotation}°` : ''}
              </span>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="关闭打印"
              onClick={() => {
                jobAbortRef.current?.abort()
                onClose()
              }}
            >
              <X size={17} />
            </button>
          </header>

          <form
            className="print-modal-form"
            onSubmit={event => {
              event.preventDefault()
              void executePrint(false)
            }}
          >
            <div className="print-modal-grid">
              <div className="print-controls">
                {onPrintDesktop && (
                  <div className="setting-section">
                    <div className="print-section-head">
                      <h3>打印机</h3>
                      <button
                        type="button"
                        className="print-link-btn"
                        disabled={busy || loadingPrinters}
                        onClick={() => void refreshPrinters(true)}
                      >
                        <RefreshCw size={12} />刷新
                      </button>
                    </div>
                    <select
                      className="print-select"
                      aria-label="目标打印机"
                      disabled={busy}
                      value={destination}
                      onChange={event => setDestination(event.target.value)}
                    >
                      <option value={BROWSER_PRINT_DESTINATION}>用系统浏览器打开打印（推荐 · 完整 A4/A3 纸型与预览）</option>
                      <option value={SAVE_AS_PDF_DESTINATION}>另存为 PDF（高清导出）</option>
                      {printers.map(printer => (
                        <option key={printer.name} value={printer.name}>
                          直连打印机：{printer.displayName}{printer.isDefault ? '（默认）' : ''}
                        </option>
                      ))}
                    </select>
                    <div className="print-inline-fields">
                      <label>
                        <span>纸张尺寸</span>
                        <select
                          className="print-select"
                          aria-label="纸张尺寸"
                          disabled={busy}
                          value={pageSize}
                          onChange={event => setPageSize(event.target.value as PrintPaperSize)}
                        >
                          <option value="auto">打印机默认</option>
                          <option value="A4">A4</option>
                          <option value="A3">A3</option>
                          <option value="Letter">Letter</option>
                          <option value="Legal">Legal</option>
                        </select>
                      </label>
                      <label>
                        <span>色彩</span>
                        <select
                          className="print-select"
                          aria-label="打印色彩"
                          disabled={busy}
                          value={colorMode}
                          onChange={event => setColorMode(event.target.value as 'color' | 'bw')}
                        >
                          <option value="color">彩色</option>
                          <option value="bw">黑白</option>
                        </select>
                      </label>
                      {!isSavePdf && !isBrowserPrint && (
                        <label>
                          <span>份数</span>
                          <input
                            className="print-copies-input"
                            type="number"
                            aria-label="打印份数"
                            min={1}
                            max={99}
                            disabled={busy}
                            value={copies}
                            onChange={event => setCopies(Math.max(1, Math.min(99, Math.trunc(Number(event.target.value) || 1))))}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                )}

                {validSlots.length > 1 && (
                  <div className="setting-section">
                    <h3>目标图纸</h3>
                    <div className="print-slot-options" role="radiogroup" aria-label="打印目标图纸">
                      {validSlots.map(slot => {
                        const doc = documents[slot]
                        if (!doc) return null
                        const checked = targetSlot === slot
                        return (
                          <button
                            key={slot}
                            type="button"
                            role="radio"
                            aria-checked={checked}
                            disabled={busy}
                            className={`theme-card print-slot-card ${checked ? 'is-active' : ''}`}
                            onClick={() => switchSlot(slot)}
                          >
                            <span className={`doc-tag ${slot === 1 ? 'doc-tag-1' : ''}`}>{slot === 0 ? 'A' : 'B'}</span>
                            <span className="print-slot-name" title={doc.name}>{doc.name}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                <div className="setting-section">
                  <h3>打印范围</h3>
                  <div className="print-range-list" role="radiogroup" aria-label="打印范围">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={rangeMode === 'current-page'}
                      disabled={busy}
                      className={`print-range-option ${rangeMode === 'current-page' ? 'is-active' : ''}`}
                      onClick={() => changeRangeMode('current-page')}
                    >
                      <span>当前页</span>
                      <small>第 {activeContext.pageNumber} 页</small>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={rangeMode === 'current-view'}
                      disabled={busy || !activeContext.viewportSlice}
                      title={!activeContext.viewportSlice ? '当前图纸面板处于折叠状态，无法截取可视区域' : undefined}
                      className={`print-range-option ${rangeMode === 'current-view' ? 'is-active' : ''}`}
                      onClick={() => changeRangeMode('current-view')}
                    >
                      <span>当前可视区域</span>
                      <small>{activeContext.viewportSlice ? '按当前缩放与视野裁切' : '面板已折叠'}</small>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={rangeMode === 'custom-range'}
                      disabled={busy}
                      className={`print-range-option ${rangeMode === 'custom-range' ? 'is-active' : ''}`}
                      onClick={() => changeRangeMode('custom-range')}
                    >
                      <span>指定页码</span>
                      <small>支持 1-3, 5</small>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={rangeMode === 'all-pages'}
                      disabled={busy}
                      className={`print-range-option ${rangeMode === 'all-pages' ? 'is-active' : ''}`}
                      onClick={() => changeRangeMode('all-pages')}
                    >
                      <span>全部页面</span>
                      <small>共 {activeSession.pdf.numPages} 页</small>
                    </button>
                  </div>

                  {rangeMode === 'custom-range' && (
                    <div className="print-custom-range">
                      <input
                        type="text"
                        aria-label="指定打印页码范围"
                        placeholder={`例如：1-${Math.min(3, activeSession.pdf.numPages)}, ${activeSession.pdf.numPages}`}
                        disabled={busy}
                        value={customRange}
                        onChange={event => {
                          setCustomRange(event.target.value)
                          setPreviewIndex(0)
                        }}
                      />
                      {!parsedCustom.error && (
                        <span className="print-range-hint">已选 {parsedCustom.pages.length} 页</span>
                      )}
                    </div>
                  )}
                </div>

                <div className="setting-section">
                  <h3>纸张方向</h3>
                  <div className="theme-options" role="radiogroup" aria-label="纸张方向">
                    {([
                      ['auto', `自动（${effectiveLandscape ? '横向' : '纵向'}）`],
                      ['landscape', '横向'],
                      ['portrait', '纵向'],
                    ] as const).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={orientation === value}
                        disabled={busy}
                        className={`theme-card ${orientation === value ? 'is-active' : ''}`}
                        onClick={() => setOrientation(value)}
                      >
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="setting-section">
                  <h3>叠加内容</h3>
                  <label className="setting-toggle">
                    <div>
                      <strong>包含红笔批注</strong>
                      <span>{strokeCount > 0 ? `当前图纸共 ${strokeCount} 处批注笔迹/便签` : '打印自由笔、红框、箭头、荧光笔与文字便签'}</span>
                    </div>
                    <input
                      type="checkbox"
                      checked={includeInk}
                      disabled={busy}
                      onChange={event => setIncludeInk(event.target.checked)}
                    />
                  </label>
                  <label className="setting-toggle">
                    <div>
                      <strong>包含当前搜索高亮</strong>
                      <span>{highlightCount > 0 ? `当前图纸共 ${highlightCount} 处联动命中框` : '叠加当前关键词的彩色定位边框'}</span>
                    </div>
                    <input
                      type="checkbox"
                      checked={includeHighlights}
                      disabled={busy}
                      onChange={event => setIncludeHighlights(event.target.checked)}
                    />
                  </label>
                </div>
              </div>

              <div className="print-preview-panel">
                <div className="print-preview-toolbar" role="group" aria-label="打印预览翻页">
                  <button
                    type="button"
                    className="icon-button"
                    title="预览上一页 (← / PageUp)"
                    aria-label="预览上一页"
                    disabled={busy || previewPageCount <= 1 || clampedPreviewIndex <= 0}
                    onClick={() => stepPreview(-1)}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  {rangeMode !== 'current-view' && targetPages.length > 1 ? (
                    <select
                      className="print-preview-select"
                      aria-label="切换预览页"
                      disabled={busy}
                      value={clampedPreviewIndex}
                      onChange={event => setPreviewIndex(Number(event.target.value))}
                    >
                      {targetPages.map((pageNum, idx) => (
                        <option key={pageNum} value={idx}>
                          第 {pageNum} 页（{idx + 1} / {targetPages.length}）
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="print-preview-page-label">
                      {rangeMode === 'current-view'
                        ? '当前可视区域（1 / 1）'
                        : currentPreviewPage !== null
                          ? `第 ${currentPreviewPage} 页（1 / 1）`
                          : '暂无可预览页面'}
                    </span>
                  )}
                  <button
                    type="button"
                    className="icon-button"
                    title="预览下一页 (→ / PageDown)"
                    aria-label="预览下一页"
                    disabled={busy || previewPageCount <= 1 || clampedPreviewIndex >= previewPageCount - 1}
                    onClick={() => stepPreview(1)}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>

                <div
                  className="print-preview-stage"
                  onWheel={event => {
                    if (busy || previewPageCount <= 1 || Math.abs(event.deltaY) < 4) return
                    const now = performance.now()
                    if (now - wheelCooldownRef.current < 140) return
                    wheelCooldownRef.current = now
                    stepPreview(event.deltaY > 0 ? 1 : -1)
                  }}
                >
                  {rangeValidationError ? (
                    <p role="alert" className="error">{rangeValidationError}</p>
                  ) : previewError ? (
                    <p role="alert" className="error">{previewError}</p>
                  ) : visiblePreviewSheet ? (
                    <img
                      className={`print-preview-img ${colorMode === 'bw' ? 'is-bw' : ''}`}
                      src={visiblePreviewSheet.url}
                      alt={`${visiblePreviewSheet.label} 打印预览`}
                    />
                  ) : (
                    <span className="print-preview-placeholder">正在生成预览…</span>
                  )}
                  {previewLoading && visiblePreviewSheet && (
                    <span className="print-preview-updating">更新预览…</span>
                  )}
                </div>

                <div className="print-preview-meta">
                  <span>
                    {targetSheetCount > 1 ? `共将输出 ${targetSheetCount} 页（可滚轮或左右键翻页预览）` : '单页输出'}
                  </span>
                  <span>
                    {pageSize === 'auto' ? '默认纸张' : pageSize} · {effectiveLandscape ? '横向纸张' : '纵向纸张'}
                    {colorMode === 'bw' ? ' · 黑白' : ''}
                    {activeContext.rotation !== 0 ? ` · 旋转 ${activeContext.rotation}°` : ''}
                  </span>
                </div>
              </div>
            </div>

            {submitError && <div role="alert" className="error print-submit-error">{submitError}</div>}

            <div className="print-modal-footer">
              {busy ? (
                <div className="print-progress-row" role="status">
                  <span>
                    {awaitingSystemDialog
                      ? (isBrowserPrint ? '正在系统浏览器中打开打印预览…' : isSavePdf ? '正在保存 PDF 文档…' : '正在提交打印任务…')
                      : `正在渲染高清页面 ${progress?.done ?? 0} / ${progress?.total ?? 1}…`}
                  </span>
                  {progress && !awaitingSystemDialog && (
                    <progress aria-label="打印页面准备进度" value={progress.done} max={progress.total} />
                  )}
                  <button
                    type="button"
                    className="command"
                    onClick={() => {
                      jobAbortRef.current?.abort()
                      if (awaitingSystemDialog) onClose()
                    }}
                  >
                    {awaitingSystemDialog ? '取消等待' : '取消准备'}
                  </button>
                </div>
              ) : (
                <>
                  {onPrintDesktop && (
                    <button
                      type="button"
                      className="print-system-dialog-btn"
                      disabled={!canSubmit}
                      onClick={() => void executePrint(true)}
                    >
                      调用系统打印窗口…
                    </button>
                  )}
                  <div className="print-footer-actions">
                    <button type="button" className="command" onClick={onClose}>取消</button>
                    <button type="submit" className="search-command" disabled={!canSubmit}>
                      {isSavePdf ? <Download size={16} /> : <Printer size={16} />}
                      <span>
                        {isBrowserPrint ? '在浏览器中打印' : isSavePdf ? '保存 PDF' : '打印'}
                        {targetSheetCount > 0 ? `（${targetSheetCount} 页）` : ''}
                      </span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </form>
        </div>
      </div>

      {stageSheets.length > 0 &&
        createPortal(
          <div
            className="print-stage"
            aria-hidden="true"
            data-sheet-count={stageSheets.length}
            data-bw={colorMode === 'bw' ? 'true' : undefined}
          >
            {stageSheets.map((sheet, index) => (
              <div className="print-sheet" key={`${sheet.label}-${index}`}>
                <img src={sheet.url} alt="" decoding="sync" />
              </div>
            ))}
          </div>,
          document.body,
        )}
    </>
  )
}
