import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import { ChevronLeft, ChevronRight, Download, Printer, RefreshCw, X } from 'lucide-react'
import { createPdfTask } from '../pdf.ts'
import { BROWSER_PRINT_DESTINATION, SAVE_AS_PDF_DESTINATION } from '../PrintDialog.tsx'
import type { DesktopPrintRequest, DesktopPrintResult, PrinterDeviceInfo, PrintPaperSize } from '../PrintDialog.tsx'
import { parsePageRange } from '../printDrawing.ts'
import { canvasPng, pixelSize, rasterCanvas, renderRasterLayer } from '../reviewRaster.ts'

type ToolPrintDialogProps = {
  title: string
  defaultLandscape: boolean
  onGetPrinters?: () => Promise<PrinterDeviceInfo[]>
  onPreviewPdf: (options: { landscape: boolean; pageSize: PrintPaperSize }) => Promise<Uint8Array>
  onPrintDesktop: (options: DesktopPrintRequest) => Promise<DesktopPrintResult>
  onClose: () => void
}

export default function ToolPrintDialog({
  title,
  defaultLandscape,
  onGetPrinters,
  onPreviewPdf,
  onPrintDesktop,
  onClose,
}: ToolPrintDialogProps) {
  const [printers, setPrinters] = useState<PrinterDeviceInfo[]>([])
  const [destination, setDestination] = useState<string>(BROWSER_PRINT_DESTINATION)
  const [loadingPrinters, setLoadingPrinters] = useState(false)

  const [landscape, setLandscape] = useState(defaultLandscape)
  const [pageSize, setPageSize] = useState<PrintPaperSize>('auto')
  const [colorMode, setColorMode] = useState<'color' | 'bw'>('color')
  const [copies, setCopies] = useState(1)
  const [rangeMode, setRangeMode] = useState<'all' | 'custom'>('all')
  const [customRange, setCustomRange] = useState('1')

  const [docProxy, setDocProxy] = useState<PDFDocumentProxy | null>(null)
  const [totalPages, setTotalPages] = useState(0)
  const [previewIndex, setPreviewIndex] = useState(0)
  const [previewUrl, setPreviewUrl] = useState('')
  const [previewLoading, setPreviewLoading] = useState(true)
  const [previewError, setPreviewError] = useState('')
  const [busy, setBusy] = useState(false)
  const [submitError, setSubmitError] = useState('')

  const previewUrlRef = useRef('')
  const docTaskRef = useRef<PDFDocumentLoadingTask | null>(null)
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
      // ignore
    } finally {
      setLoadingPrinters(false)
    }
  }, [onGetPrinters])

  useEffect(() => {
    void Promise.resolve().then(() => refreshPrinters(false))
  }, [refreshPrinters])

  useEffect(() => () => {
    void docTaskRef.current?.destroy().catch(() => {})
    docTaskRef.current = null
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current)
      previewUrlRef.current = ''
    }
  }, [])

  // Generate paginated PDF from current ToolWindow document whenever paper size or orientation changes.
  useEffect(() => {
    const abort = new AbortController()
    void (async () => {
      await Promise.resolve()
      if (abort.signal.aborted) return
      setPreviewLoading(true)
      setPreviewError('')
      try {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        if (abort.signal.aborted) return
        const bytes = await onPreviewPdf({ landscape, pageSize })
        if (abort.signal.aborted) return
        const task = createPdfTask(bytes, undefined, false)
        const pdf = await task.promise
        if (abort.signal.aborted) {
          await task.destroy().catch(() => {})
          return
        }
        const prevTask = docTaskRef.current
        docTaskRef.current = task
        setDocProxy(pdf)
        setTotalPages(pdf.numPages)
        setPreviewIndex(0)
        void prevTask?.destroy().catch(() => {})
      } catch (error) {
        if (abort.signal.aborted) return
        setPreviewLoading(false)
        setPreviewError(error instanceof Error && error.message ? error.message : '无法生成报告打印预览')
      }
    })()
    return () => abort.abort()
  }, [landscape, pageSize, onPreviewPdf])

  const parsedCustom = useMemo(() => {
    if (totalPages < 1) return { pages: [] as number[], error: '' }
    return parsePageRange(customRange, totalPages)
  }, [customRange, totalPages])

  const targetPages = useMemo(() => {
    if (totalPages < 1) return []
    if (rangeMode === 'all') return Array.from({ length: totalPages }, (_, idx) => idx + 1)
    return parsedCustom.pages
  }, [totalPages, rangeMode, parsedCustom.pages])

  const rangeError = rangeMode === 'custom' && totalPages > 0 ? (parsedCustom.error ?? '') : ''
  const clampedIndex = targetPages.length > 0 ? Math.min(previewIndex, targetPages.length - 1) : 0
  const currentPreviewPage = targetPages[clampedIndex] ?? null

  const stepPreview = useCallback((delta: number) => {
    if (targetPages.length <= 1) return
    setPreviewIndex(prev => {
      const base = Math.min(prev, targetPages.length - 1)
      return Math.max(0, Math.min(targetPages.length - 1, base + delta))
    })
  }, [targetPages.length])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        if (!busy) onClose()
        return
      }
      if (busy || targetPages.length <= 1) return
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
  }, [busy, onClose, targetPages.length, stepPreview])

  // Render the selected preview page from docProxy.
  useEffect(() => {
    if (!docProxy || currentPreviewPage === null || rangeError) return
    const abort = new AbortController()
    void (async () => {
      await Promise.resolve()
      if (abort.signal.aborted) return
      setPreviewLoading(true)
      try {
        const page = await docProxy.getPage(currentPreviewPage)
        abort.signal.throwIfAborted()
        const viewport = page.getViewport({ scale: 1 })
        const box = { x: 0, y: 0, width: viewport.width, height: viewport.height }
        const size = pixelSize(box, 1.8, 1800000)
        const { canvas } = rasterCanvas(size.width, size.height)
        try {
          await renderRasterLayer(canvas, { page, rotation: viewport.rotation, box }, box, abort.signal, 0, 1)
          const blob = await canvasPng(canvas)
          abort.signal.throwIfAborted()
          const nextUrl = URL.createObjectURL(blob)
          const prevUrl = previewUrlRef.current
          previewUrlRef.current = nextUrl
          setPreviewUrl(nextUrl)
          setPreviewLoading(false)
          if (prevUrl) URL.revokeObjectURL(prevUrl)
        } finally {
          canvas.width = canvas.height = 0
        }
      } catch (error) {
        if (abort.signal.aborted) return
        setPreviewLoading(false)
        setPreviewError(error instanceof Error && error.message ? error.message : '无法渲染该页预览')
      }
    })()
    return () => abort.abort()
  }, [docProxy, currentPreviewPage, rangeError])

  const isBrowserPrint = destination === BROWSER_PRINT_DESTINATION
  const isSavePdf = destination === SAVE_AS_PDF_DESTINATION
  const canSubmit = !busy && !rangeError && targetPages.length > 0

  async function executeToolPrint(forceSystemDialog = false) {
    if (!canSubmit) return
    setBusy(true)
    setSubmitError('')
    if (colorMode === 'bw') document.documentElement.dataset.toolPrintBw = 'true'
    try {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      const mode: DesktopPrintRequest['mode'] = forceSystemDialog
        ? 'system-dialog'
        : isBrowserPrint
          ? 'browser-print'
          : isSavePdf
            ? 'save-pdf'
            : 'printer'
      const sortedPages = [...targetPages].sort((a, b) => a - b)
      const result = await onPrintDesktop({
        mode,
        deviceName: mode === 'printer' ? destination : undefined,
        landscape,
        pageSize,
        color: colorMode === 'color',
        copies,
        suggestedName: title,
        ...(rangeMode === 'custom'
          ? {
              pageRangesText: sortedPages.join(','),
              pageNumbers: sortedPages,
            }
          : {}),
      })
      if (result.ok) {
        onClose()
        return
      }
      if (!result.cancelled && result.error) {
        setSubmitError(result.error)
      }
    } catch (error) {
      setSubmitError(error instanceof Error && error.message ? error.message : '打印报告失败')
    } finally {
      delete document.documentElement.dataset.toolPrintBw
      setBusy(false)
    }
  }

  return (
    <div className="tool-print-backdrop no-print" onClick={() => { if (!busy) onClose() }}>
      <div
        className="tool-print-modal"
        role="dialog"
        aria-modal="true"
        aria-label="打印报告"
        onClick={event => event.stopPropagation()}
      >
        <header className="tool-print-header">
          <div>
            <h2>打印工程报告</h2>
            <span>{title}{totalPages > 0 ? ` · 共 ${totalPages} 页` : ''}</span>
          </div>
          <button type="button" className="tool-btn" aria-label="关闭打印" onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        <form
          className="tool-print-form"
          onSubmit={event => {
            event.preventDefault()
            void executeToolPrint(false)
          }}
        >
          <div className="tool-print-grid">
            <div className="tool-print-controls">
              <div className="tool-print-section">
                <div className="tool-print-section-head">
                  <strong>打印机</strong>
                  <button
                    type="button"
                    className="tool-print-link"
                    disabled={busy || loadingPrinters}
                    onClick={() => void refreshPrinters(true)}
                  >
                    <RefreshCw size={12} />刷新
                  </button>
                </div>
                <select
                  className="tool-select"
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
              </div>

              <div className="tool-print-section">
                <strong>纸张与色彩</strong>
                <div className="tool-print-row">
                  <label>
                    <span>纸张尺寸</span>
                    <select
                      className="tool-select"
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
                    <span>方向</span>
                    <select
                      className="tool-select"
                      aria-label="纸张方向"
                      disabled={busy}
                      value={landscape ? 'landscape' : 'portrait'}
                      onChange={event => setLandscape(event.target.value === 'landscape')}
                    >
                      <option value="landscape">横向</option>
                      <option value="portrait">纵向</option>
                    </select>
                  </label>
                </div>
                <div className="tool-print-row">
                  <label>
                    <span>色彩</span>
                    <select
                      className="tool-select"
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
                        className="tool-input"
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

              <div className="tool-print-section">
                <strong>页码范围</strong>
                <div className="tool-print-row">
                  <button
                    type="button"
                    className={`tool-btn ${rangeMode === 'all' ? 'tool-btn-primary' : ''}`}
                    disabled={busy}
                    onClick={() => { setRangeMode('all'); setPreviewIndex(0) }}
                  >
                    全部页面{totalPages > 0 ? `（${totalPages} 页）` : ''}
                  </button>
                  <button
                    type="button"
                    className={`tool-btn ${rangeMode === 'custom' ? 'tool-btn-primary' : ''}`}
                    disabled={busy}
                    onClick={() => { setRangeMode('custom'); setPreviewIndex(0) }}
                  >
                    指定页码
                  </button>
                </div>
                {rangeMode === 'custom' && (
                  <input
                    className="tool-input"
                    type="text"
                    aria-label="指定打印页码范围"
                    placeholder={`例如：1-${Math.max(1, Math.min(3, totalPages || 1))}`}
                    disabled={busy}
                    value={customRange}
                    onChange={event => {
                      setCustomRange(event.target.value)
                      setPreviewIndex(0)
                    }}
                  />
                )}
              </div>
            </div>

            <div className="tool-print-preview">
              <div className="tool-print-pager" role="group" aria-label="打印预览翻页">
                <button
                  type="button"
                  className="tool-btn"
                  aria-label="预览上一页"
                  disabled={busy || targetPages.length <= 1 || clampedIndex <= 0}
                  onClick={() => stepPreview(-1)}
                >
                  <ChevronLeft size={15} />
                </button>
                {targetPages.length > 1 ? (
                  <select
                    className="tool-select"
                    aria-label="切换预览页"
                    disabled={busy}
                    value={clampedIndex}
                    onChange={event => setPreviewIndex(Number(event.target.value))}
                  >
                    {targetPages.map((pageNum, idx) => (
                      <option key={pageNum} value={idx}>
                        第 {pageNum} 页（{idx + 1} / {targetPages.length}）
                      </option>
                    ))}
                  </select>
                ) : (
                  <span>{currentPreviewPage ? `第 ${currentPreviewPage} 页（1 / 1）` : '正在分页…'}</span>
                )}
                <button
                  type="button"
                  className="tool-btn"
                  aria-label="预览下一页"
                  disabled={busy || targetPages.length <= 1 || clampedIndex >= targetPages.length - 1}
                  onClick={() => stepPreview(1)}
                >
                  <ChevronRight size={15} />
                </button>
              </div>

              <div
                className="tool-print-stage"
                onWheel={event => {
                  if (busy || targetPages.length <= 1 || Math.abs(event.deltaY) < 4) return
                  const now = performance.now()
                  if (now - wheelCooldownRef.current < 140) return
                  wheelCooldownRef.current = now
                  stepPreview(event.deltaY > 0 ? 1 : -1)
                }}
              >
                {rangeError ? (
                  <div role="alert" className="tool-banner is-bad">{rangeError}</div>
                ) : previewError ? (
                  <div role="alert" className="tool-banner is-bad">{previewError}</div>
                ) : previewUrl ? (
                  <img
                    className={`tool-print-img ${colorMode === 'bw' ? 'is-bw' : ''}`}
                    src={previewUrl}
                    alt={`第 ${currentPreviewPage ?? 1} 页打印预览`}
                  />
                ) : (
                  <span className="tool-note">正在生成多页报告预览…</span>
                )}
                {previewLoading && previewUrl && (
                  <span className="tool-print-updating">更新预览…</span>
                )}
              </div>
            </div>
          </div>

          {submitError && <div role="alert" className="tool-banner is-bad" style={{ margin: '0 16px 8px' }}>{submitError}</div>}

          <footer className="tool-print-footer">
            <button
              type="button"
              className="tool-print-link"
              disabled={!canSubmit}
              onClick={() => void executeToolPrint(true)}
            >
              调用系统打印窗口…
            </button>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="tool-btn" disabled={busy} onClick={onClose}>取消</button>
              <button type="submit" className="tool-btn tool-btn-primary" disabled={!canSubmit}>
                {isSavePdf ? <Download size={15} /> : <Printer size={15} />}
                <span>{isBrowserPrint ? '在浏览器中打印' : isSavePdf ? '保存 PDF' : '打印'}{targetPages.length > 0 ? `（${targetPages.length} 页）` : ''}</span>
              </button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  )
}
