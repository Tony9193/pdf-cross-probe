import { GlobalWorkerOptions, OPS, getDocument } from 'pdfjs-dist'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { extractPageAnnotations } from './annotations.ts'
import type { PageAnnotation } from './annotations.ts'
import { angleDistance, AnnotationSearchIndex, DocumentSearchIndex } from './search.ts'

const fallbackPublicPath = '../public/'
const assetBaseUrl = import.meta.env?.BASE_URL ?? new URL(/* @vite-ignore */ fallbackPublicPath, import.meta.url).href
GlobalWorkerOptions.workerSrc = `${assetBaseUrl}pdf-assets/pdf.worker.mjs`
type TextContent = Awaited<ReturnType<PDFPageProxy['getTextContent']>>

export type Segment = { start: number; text: string; padReferenceOffset?: number }
export type PageIndex = {
  text: string
  segments: Segment[]
  padReferenceBoundaries?: number[]
  annotations?: PageAnnotation[]
  error?: string
}
export type DocumentSession = {
  id: string
  name: string
  bytes: Uint8Array
  password?: string
  fingerprint?: string
  pdf: PDFDocumentProxy
  pages: PageIndex[]
  indexed: number
  indexFailures: number
  ready: boolean
  search: DocumentSearchIndex
  annotationSearch: AnnotationSearchIndex
  annotationCount: number
  markInitialRaster: () => void
}

export function createPdfTask(bytes: Uint8Array, password?: string, copyBytes = true) {
  if (!new TextDecoder().decode(bytes.subarray(0, 1024)).includes('%PDF-')) throw new Error('文件不是有效的 PDF')
  return getDocument({
    data: copyBytes ? bytes.slice() : bytes,
    password,
    cMapUrl: `${assetBaseUrl}pdf-assets/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assetBaseUrl}pdf-assets/standard_fonts/`,
    wasmUrl: `${assetBaseUrl}pdf-assets/wasm/`,
  })
}

export async function openPdf(bytes: Uint8Array, password?: string) {
  return createPdfTask(bytes, password).promise
}

function sharePending<K extends object, Args extends unknown[], V>(load: (key: K, ...args: Args) => Promise<V>) {
  const pending = new WeakMap<K, Promise<V>>()
  return (key: K, ...args: Args) => {
    const existing = pending.get(key)
    if (existing) return existing
    const request = load(key, ...args).finally(() => pending.delete(key))
    pending.set(key, request)
    return request
  }
}

export const getPageText = sharePending((page: PDFPageProxy) => page.getTextContent({ disableNormalization: true }))
export const getPageAnnotations = sharePending((page: PDFPageProxy, pdf: PDFDocumentProxy) => extractPageAnnotations(pdf, page))
const buildPendingIndex = sharePending(async (page: PDFPageProxy, pdf: PDFDocumentProxy, content?: TextContent) => {
  const [resolvedContent, annotations] = await Promise.all([
    content ?? getPageText(page),
    getPageAnnotations(page, pdf),
  ])
  const built = await buildPageIndex(page, resolvedContent)
  return annotations.length ? { ...built, annotations } : built
})

export async function indexPage(pdf: PDFDocumentProxy, pageNumber: number, content?: TextContent): Promise<PageIndex> {
  const page = await pdf.getPage(pageNumber)
  return buildPendingIndex(page, pdf, content)
}

async function buildPageIndex(page: PDFPageProxy, content: TextContent): Promise<PageIndex> {
  // 保留 PDF 原始文本，让搜索索引自行归一化并映射回文本位置。
  const padTagPattern = /^PAU(?:FB|TP|R|C|U|L|Q|D|J|F)[0-9]+$/i
  const candidates = new Set(content.items.flatMap(item =>
    'str' in item && padTagPattern.test(item.str.trim()) ? [item.str.trim().toUpperCase()] : []))
  const invisibleTags = new Set<string>()
  if (candidates.size >= 3) {
    try {
      const operators = await page.getOperatorList()
      const visibleTags = new Set<string>(), savedModes: number[] = []
      let mode = 0
      for (let index = 0; index < operators.fnArray.length; index++) {
        const operator = operators.fnArray[index], args = operators.argsArray[index] as unknown[] | null
        if (operator === OPS.save) savedModes.push(mode)
        else if (operator === OPS.restore) mode = savedModes.pop() ?? mode
        else if (operator === OPS.setTextRenderingMode && typeof args?.[0] === 'number') mode = args[0]
        else if (operator === OPS.showText && Array.isArray(args?.[0])) {
          const value = (args[0] as unknown[]).map(glyph => {
            if (typeof glyph !== 'object' || glyph === null || !('unicode' in glyph)) return ''
            return typeof glyph.unicode === 'string' ? glyph.unicode : ''
          }).join('').trim().toUpperCase()
          if (!candidates.has(value)) continue
          if (mode === 3) invisibleTags.add(value)
          else visibleTags.add(value)
        }
      }
      if (invisibleTags.size < 3) invisibleTags.clear()
      else for (const value of visibleTags) invisibleTags.delete(value)
    } catch { invisibleTags.clear() }
  }
  let text = ''
  const segments: Segment[] = []
  const padReferenceBoundaries: number[] = []
  let previous: { endX: number; endY: number; angle: number; hasEOL: boolean } | undefined
  for (const item of content.items) {
    if (!('str' in item)) continue
    const angle = Math.atan2(item.transform[1], item.transform[0])
    const height = Math.max(item.height, Math.hypot(item.transform[2], item.transform[3]), 1)
    if (previous && item.str) {
      const deltaX = item.transform[4] - previous.endX
      const deltaY = item.transform[5] - previous.endY
      // 按当前文字方向分解间距，使旋转文本也能判断片段是否相邻。
      const along = deltaX * Math.cos(angle) + deltaY * Math.sin(angle)
      const across = Math.abs(-deltaX * Math.sin(angle) + deltaY * Math.cos(angle))
      const adjacent = !previous.hasEOL && angleDistance(angle, previous.angle) < 0.05 &&
        across < height * 0.3 && along >= -height * 0.2 && along < height * 0.3
      // 非相邻片段插入分隔符，避免跨行或远距离文本被拼成一个搜索词。
      if (!adjacent && text && !/\s$/.test(text)) text += '\n'
    }
    const padReferenceOffset = invisibleTags.has(item.str.trim().toUpperCase())
      ? item.str.length - item.str.trimStart().length + 3 : undefined
    if (padReferenceOffset !== undefined) padReferenceBoundaries.push(text.length + padReferenceOffset)
    segments.push({ start: text.length, text: item.str, padReferenceOffset })
    text += item.str
    if (item.str) previous = {
      endX: item.transform[4] + Math.cos(angle) * item.width,
      endY: item.transform[5] + Math.sin(angle) * item.width,
      angle, hasEOL: item.hasEOL,
    }
  }
  return { text, segments, padReferenceBoundaries }
}