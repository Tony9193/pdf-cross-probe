import type { PDFDocumentProxy } from 'pdfjs-dist'
import { inkWidth, noteFontSize, noteHeight, noteWidth } from './ink'
import type { Stroke } from './ink'
import { canvasPng, intersectBoxes, pixelSize, rasterCanvas, renderRasterLayer } from './reviewRaster'
import type { Box } from './reviewRaster'

export function domBox(element: Element): Box {
  const { x, y, width, height } = element.getBoundingClientRect()
  return { x, y, width, height }
}

export async function captureDrawing(pdf: PDFDocumentProxy, rotation: number, pages: { number: number; box: Box }[],
  area: Box, strokes: Stroke[], slot: number, signal: AbortSignal, budget?: number) {
  const size = pixelSize(area, 2, budget ? Math.min(6000000, budget) : undefined)
  const result = rasterCanvas(size.width, size.height)
  const sx = size.width / area.width, sy = size.height / area.height
  try {
    for (const { number, box } of pages) {
      const clip = intersectBoxes(area, box)
      if (!clip) continue
      const left = Math.round((clip.x - area.x) * sx), top = Math.round((clip.y - area.y) * sy)
      const width = Math.round((clip.x + clip.width - area.x) * sx) - left
      const height = Math.round((clip.y + clip.height - area.y) * sy) - top
      if (width < 1 || height < 1) continue
      const page = await pdf.getPage(number)
      signal.throwIfAborted()
      const viewport = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 })
      const { canvas, context } = rasterCanvas(width, height)
      try {
        await renderRasterLayer(canvas, { page, rotation: viewport.rotation, box }, clip, signal, slot)
        const x = box.width / viewport.width * width / clip.width, y = box.height / viewport.height * height / clip.height
        context.setTransform(x, 0, 0, y, (box.x - clip.x) * width / clip.width, (box.y - clip.y) * height / clip.height)
        context.transform(...viewport.transform as [number, number, number, number, number, number])
        context.lineCap = context.lineJoin = 'round'
        for (const stroke of strokes) {
          if (stroke.page !== number) continue
          context.strokeStyle = stroke.color
          context.lineWidth = inkWidth(stroke)
          context.globalAlpha = stroke.shape === 'highlight' ? 0.3 : 1
          if (stroke.shape === 'note' && stroke.text) {
            context.save()
            context.translate(...stroke.points[0]); context.scale(1, -1)
            context.fillStyle = '#fff6c2'; context.lineWidth = 1
            context.fillRect(0, 0, noteWidth(stroke.text), noteHeight)
            context.strokeRect(0, 0, noteWidth(stroke.text), noteHeight)
            context.fillStyle = '#20170c'; context.font = `${noteFontSize}px sans-serif`
            context.fillText(stroke.text, 5, 14)
            context.restore()
          } else context.stroke(new Path2D(stroke.path))
        }
        result.context.drawImage(canvas, left, top)
      } finally { canvas.width = canvas.height = 0 }
    }
    signal.throwIfAborted()
    const blob = await canvasPng(result.canvas)
    signal.throwIfAborted()
    return { blob, ...size }
  } finally { result.canvas.width = result.canvas.height = 0 }
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name; a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
