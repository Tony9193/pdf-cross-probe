import { TextLayer } from 'pdfjs-dist'
import type { PDFPageProxy } from 'pdfjs-dist'
import { inkWidth, noteFontSize, noteHeight, noteWidth } from './ink.ts'
import type { Stroke } from './ink.ts'
import { getPageText, indexPage } from './pdf.ts'
import type { DocumentSession } from './pdf.ts'
import { canvasPng, intersectBoxes, pixelSize, rasterCanvas, renderRasterLayer } from './reviewRaster.ts'
import type { Box } from './reviewRaster.ts'
import type { Match } from './search.ts'

export type PrintHighlightMatch = Match & { term: string; color: string }

export type PrintViewportSlice = {
  pages: { number: number; box: Box }[]
  area: Box
}

export type PrintRangeMode = 'current-page' | 'current-view' | 'custom-range' | 'all-pages'
export type PrintOrientation = 'auto' | 'landscape' | 'portrait'

export type RenderedPrintSheet = {
  url: string
  width: number
  height: number
  label: string
}

export function parsePageRange(raw: string, totalPages: number): { pages: number[]; error?: string } {
  if (!Number.isInteger(totalPages) || totalPages < 1) {
    return { pages: [], error: '当前文档没有可打印的页面' }
  }
  const normalized = raw
    .replace(/[，、；;]/g, ',')
    .replace(/[～~—–−]/g, '-')
    .trim()
  if (!normalized) {
    return { pages: [], error: '请输入页码范围，例如 1-3, 5' }
  }
  const tokens = normalized.split(',').map(part => part.trim())
  if (tokens.some(part => !part)) {
    return { pages: [], error: '页码范围格式无效，示例：1-3, 5' }
  }
  const seen = new Set<number>()
  const pages: number[] = []
  for (const token of tokens) {
    const single = /^\d+$/.exec(token)
    if (single) {
      const page = Number(single[0])
      if (page < 1 || page > totalPages) {
        return { pages: [], error: `页码须在 1～${totalPages} 之间` }
      }
      if (!seen.has(page)) {
        seen.add(page)
        pages.push(page)
      }
      continue
    }
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(token)
    if (!range) {
      return { pages: [], error: '页码范围格式无效，示例：1-3, 5' }
    }
    const start = Number(range[1])
    const end = Number(range[2])
    if (start < 1 || end < 1 || start > totalPages || end > totalPages) {
      return { pages: [], error: `页码须在 1～${totalPages} 之间` }
    }
    if (start > end) {
      return { pages: [], error: `起始页（${start}）不能大于结束页（${end}）` }
    }
    for (let page = start; page <= end; page++) {
      if (!seen.has(page)) {
        seen.add(page)
        pages.push(page)
      }
    }
  }
  return { pages }
}

export function resolvePrintLandscape(
  orientation: PrintOrientation,
  sheet?: { width: number; height: number } | null,
): boolean {
  if (orientation === 'landscape') return true
  if (orientation === 'portrait') return false
  return sheet ? sheet.width > sheet.height : false
}

export function revokePrintSheets(sheets: readonly RenderedPrintSheet[]) {
  for (const sheet of sheets) {
    if (sheet.url) URL.revokeObjectURL(sheet.url)
  }
}

function projectPdfRect(
  viewport: ReturnType<PDFPageProxy['getViewport']>,
  rect: [number, number, number, number],
): { left: number; top: number; width: number; height: number } {
  const [vx1, vy1] = viewport.convertToViewportPoint(rect[0], rect[1]) as [number, number]
  const [vx2, vy2] = viewport.convertToViewportPoint(rect[2], rect[3]) as [number, number]
  return {
    left: Math.min(vx1, vx2),
    top: Math.min(vy1, vy2),
    width: Math.max(4, Math.abs(vx2 - vx1)),
    height: Math.max(4, Math.abs(vy2 - vy1)),
  }
}

async function measurePageHighlightBoxes(
  session: DocumentSession,
  page: PDFPageProxy,
  pageNumber: number,
  effectiveRotation: number,
  pageMatches: readonly PrintHighlightMatch[],
  signal: AbortSignal,
): Promise<{ left: number; top: number; width: number; height: number; color: string }[]> {
  if (!pageMatches.length || typeof document === 'undefined') return []
  const viewport = page.getViewport({ scale: 1, rotation: effectiveRotation })
  const results: { left: number; top: number; width: number; height: number; color: string }[] = []
  const textMatches: PrintHighlightMatch[] = []

  for (const match of pageMatches) {
    if (match.annotationRect) {
      results.push({ ...projectPdfRect(viewport, match.annotationRect), color: match.color })
    } else {
      textMatches.push(match)
    }
  }
  if (!textMatches.length) return results

  const existingIndex = session.pages[pageNumber - 1]
  if (existingIndex?.error) return results

  const content = await getPageText(page)
  signal.throwIfAborted()
  const index = existingIndex ?? await indexPage(session.pdf, pageNumber, content)
  signal.throwIfAborted()
  if (index.error || !index.segments.length) return results

  let smallestFont = 16
  for (const item of content.items) {
    if (!('str' in item) || !item.str.trim()) continue
    const height = Math.hypot(item.transform[2], item.transform[3])
    if (height > 0) smallestFont = Math.min(smallestFont, height)
  }
  const textScale = Math.min(64, 2 ** Math.max(0, Math.ceil(Math.log2(16 / smallestFont))))

  const host = document.createElement('div')
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${viewport.width}px;height:${viewport.height}px;visibility:hidden;pointer-events:none;overflow:visible;`
  const scaler = document.createElement('div')
  scaler.style.cssText = `position:relative;width:${viewport.width * textScale}px;height:${viewport.height * textScale}px;transform:scale(${1 / textScale});transform-origin:0 0;`
  const stagingLayer = document.createElement('div')
  stagingLayer.className = 'textLayer'
  stagingLayer.style.setProperty('--scale-factor', String(textScale))
  stagingLayer.style.setProperty('--total-scale-factor', String(textScale))
  stagingLayer.style.setProperty('--scale-round-x', '1px')
  stagingLayer.style.setProperty('--scale-round-y', '1px')
  scaler.appendChild(stagingLayer)
  host.appendChild(scaler)
  document.body.appendChild(host)

  let textLayer: TextLayer | undefined
  const onAbort = () => textLayer?.cancel()
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    textLayer = new TextLayer({
      textContentSource: content,
      container: stagingLayer,
      viewport: page.getViewport({ scale: textScale, rotation: effectiveRotation }),
    })
    await textLayer.render()
    signal.throwIfAborted()

    const aligned =
      index.segments.length === textLayer.textDivs.length &&
      !index.segments.some((segment, pos) => segment.text !== textLayer!.textContentItemsStr[pos])
    if (!aligned) return results

    const origin = host.getBoundingClientRect()
    const segments = index.segments
    for (const match of textMatches) {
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
        const node = textLayer.textDivs[segmentIndex]?.firstChild
        if (!node || node.nodeType !== Node.TEXT_NODE) continue
        const boxes = start === 0 && end === segment.text.length
          ? [textLayer.textDivs[segmentIndex].getBoundingClientRect()]
          : (() => {
            const range = document.createRange()
            range.setStart(node, start)
            range.setEnd(node, end)
            return range.getClientRects()
          })()
        for (const rect of boxes) {
          if (!rect.width || !rect.height) continue
          left = Math.min(left, rect.left)
          top = Math.min(top, rect.top)
          right = Math.max(right, rect.right)
          bottom = Math.max(bottom, rect.bottom)
        }
      }
      if (left !== Infinity) {
        results.push({
          left: left - origin.left,
          top: top - origin.top,
          width: right - left,
          height: bottom - top,
          color: match.color,
        })
      }
    }
    return results
  } finally {
    signal.removeEventListener('abort', onAbort)
    host.remove()
  }
}

export type RenderPrintSliceOptions = {
  session: DocumentSession
  slot: number
  rotation: number
  pages: { number: number; box: Box }[]
  area: Box
  label: string
  strokes: readonly Stroke[]
  includeInk: boolean
  matchesByPage?: ReadonlyMap<number, readonly PrintHighlightMatch[]>
  includeHighlights: boolean
  signal: AbortSignal
  targetScale?: number
  budget?: number
  priority?: number
}

export async function renderPrintSlice(options: RenderPrintSliceOptions): Promise<RenderedPrintSheet> {
  const {
    session,
    slot,
    rotation,
    pages,
    area,
    label,
    strokes,
    includeInk,
    matchesByPage,
    includeHighlights,
    signal,
    targetScale = 3,
    budget,
    priority = 1,
  } = options
  const effectiveBudget = budget ? Math.min(6000000, budget) : 6000000
  const size = pixelSize(area, targetScale, effectiveBudget)
  const result = rasterCanvas(size.width, size.height)
  const sx = size.width / area.width
  const sy = size.height / area.height

  try {
    for (const { number, box } of pages) {
      const clip = intersectBoxes(area, box)
      if (!clip) continue
      const left = Math.round((clip.x - area.x) * sx)
      const top = Math.round((clip.y - area.y) * sy)
      const width = Math.round((clip.x + clip.width - area.x) * sx) - left
      const height = Math.round((clip.y + clip.height - area.y) * sy) - top
      if (width < 1 || height < 1) continue

      const page = await session.pdf.getPage(number)
      signal.throwIfAborted()
      const effectiveRotation = (page.rotate + rotation) % 360
      const viewport = page.getViewport({ scale: 1, rotation: effectiveRotation })
      const { canvas, context } = rasterCanvas(width, height)
      try {
        await renderRasterLayer(canvas, { page, rotation: viewport.rotation, box }, clip, signal, slot, priority)
        const ux = (box.width / viewport.width) * (width / clip.width)
        const uy = (box.height / viewport.height) * (height / clip.height)
        const ox = (box.x - clip.x) * (width / clip.width)
        const oy = (box.y - clip.y) * (height / clip.height)

        if (includeHighlights) {
          const pageMatches = matchesByPage?.get(number) ?? []
          if (pageMatches.length) {
            const hitBoxes = await measurePageHighlightBoxes(session, page, number, effectiveRotation, pageMatches, signal)
            context.save()
            context.setTransform(ux, 0, 0, uy, ox, oy)
            for (const hit of hitBoxes) {
              context.globalAlpha = 0.22
              context.fillStyle = hit.color
              context.fillRect(hit.left, hit.top, hit.width, hit.height)
              context.globalAlpha = 1
              context.strokeStyle = hit.color
              context.lineWidth = Math.max(1.1, 1.8 / Math.max(Math.min(ux, uy), 0.05))
              context.strokeRect(hit.left, hit.top, hit.width, hit.height)
            }
            context.restore()
          }
        }

        if (includeInk) {
          const pageStrokes = strokes.filter(stroke => stroke.page === number)
          if (pageStrokes.length) {
            context.save()
            context.setTransform(ux, 0, 0, uy, ox, oy)
            context.transform(...(viewport.transform as [number, number, number, number, number, number]))
            context.lineCap = context.lineJoin = 'round'
            for (const stroke of pageStrokes) {
              context.strokeStyle = stroke.color
              context.lineWidth = inkWidth(stroke)
              context.globalAlpha = stroke.shape === 'highlight' ? 0.3 : 1
              if (stroke.shape === 'note' && stroke.text) {
                context.save()
                context.globalAlpha = 1
                context.translate(...stroke.points[0])
                context.scale(1, -1)
                context.fillStyle = '#fff6c2'
                context.lineWidth = 1
                context.fillRect(0, 0, noteWidth(stroke.text), noteHeight)
                context.strokeRect(0, 0, noteWidth(stroke.text), noteHeight)
                context.fillStyle = '#20170c'
                context.font = `${noteFontSize}px sans-serif`
                context.fillText(stroke.text, 5, 14)
                context.restore()
              } else {
                context.stroke(new Path2D(stroke.path))
              }
            }
            context.restore()
          }
        }

        result.context.drawImage(canvas, left, top)
      } finally {
        canvas.width = canvas.height = 0
      }
    }
    signal.throwIfAborted()
    const blob = await canvasPng(result.canvas)
    signal.throwIfAborted()
    return {
      url: URL.createObjectURL(blob),
      width: size.width,
      height: size.height,
      label,
    }
  } finally {
    result.canvas.width = result.canvas.height = 0
  }
}

export async function renderPrintPage(
  pageNumber: number,
  options: Omit<RenderPrintSliceOptions, 'pages' | 'area' | 'label'>,
): Promise<RenderedPrintSheet> {
  const page = await options.session.pdf.getPage(pageNumber)
  options.signal.throwIfAborted()
  const effectiveRotation = (page.rotate + options.rotation) % 360
  const viewport = page.getViewport({ scale: 1, rotation: effectiveRotation })
  const box: Box = { x: 0, y: 0, width: viewport.width, height: viewport.height }
  return renderPrintSlice({
    ...options,
    pages: [{ number: pageNumber, box }],
    area: box,
    label: `第 ${pageNumber} 页`,
  })
}
