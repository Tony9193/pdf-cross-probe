import type { PDFPageProxy } from 'pdfjs-dist'
import { acquirePdfRenderSlot } from './renderQueue.ts'

export type Box = { x: number; y: number; width: number; height: number }
export type RasterPage = { page: PDFPageProxy; rotation: number; box: Box }

export function intersectBoxes(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y)
  const width = Math.min(a.x + a.width, b.x + b.width) - x
  const height = Math.min(a.y + a.height, b.y + b.height) - y
  return width > 0 && height > 0 ? { x, y, width, height } : null
}

export function pixelSize({ width, height }: Pick<Box, 'width' | 'height'>, target: number, budget = 6000000) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new Error('没有可绘制的区域')
  const pixels = Math.max(1, Math.floor(budget))
  const ratio = Math.min(target, 8192 / width, 8192 / height, Math.sqrt(pixels / (width * height)))
  const outputWidth = Math.min(pixels, Math.max(1, Math.floor(width * ratio)))
  return { width: outputWidth, height: Math.min(Math.floor(pixels / outputWidth), Math.max(1, Math.floor(height * ratio))) }
}

export function rasterCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width; canvas.height = height
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!context) throw new Error('无法创建图纸画布')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, width, height)
  return { canvas, context }
}

export async function renderRasterLayer(canvas: HTMLCanvasElement, source: RasterPage, region: Box, signal: AbortSignal, slot: number, priority = 1) {
  if (!intersectBoxes(source.box, region)) return
  const release = await acquirePdfRenderSlot(slot, () => priority, signal)
  try {
    signal.throwIfAborted()
    const viewport = source.page.getViewport({ scale: 1, rotation: source.rotation })
    const sx = canvas.width / region.width, sy = canvas.height / region.height
    const task = source.page.render({ canvas, viewport, background: '#fff',
      transform: [source.box.width / viewport.width * sx, 0, 0, source.box.height / viewport.height * sy, (source.box.x - region.x) * sx, (source.box.y - region.y) * sy] })
    const cancel = () => task.cancel()
    signal.addEventListener('abort', cancel, { once: true })
    try { await task.promise; signal.throwIfAborted() } finally { signal.removeEventListener('abort', cancel) }
  } finally { release() }
}

export function canvasPng(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('无法生成 PNG')), 'image/png')
  })
}
