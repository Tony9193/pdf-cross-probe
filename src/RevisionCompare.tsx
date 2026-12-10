import { useEffect, useMemo, useRef, useState } from 'react'
import type { DocumentSession } from './pdf'
import { comparePixels, drawingReferences } from './reviewDiff'
import { pixelSize, rasterCanvas, renderRasterLayer } from './reviewRaster'
import type { Box, RasterPage } from './reviewRaster'

const reset = { x: 0, y: 0, percent: 100, rotation: 0 }
const sortRefs = new Intl.Collator(undefined, { numeric: true })

export default function RevisionCompare({ old, next, budget, onClose }: {
  old: DocumentSession; next: DocumentSession; budget?: number; onClose: () => void
}) {
  const [a, setA] = useState(1), [b, setB] = useState<number | null>(null)
  const [adjust, setAdjust] = useState(reset)
  const [mode, setMode] = useState('diff'), [blue, setBlue] = useState(false)
  const [zoom, setZoom] = useState(1), [region, setRegion] = useState<Box | null>(null)
  const [geometry, setGeometry] = useState<Box | null>(null)
  const [status, setStatus] = useState('')
  const display = useRef<HTMLDivElement>(null), detail = useRef<HTMLDivElement>(null), scroll = useRef<HTMLDivElement>(null)
  const paired = b ?? (a <= next.pdf.numPages ? a : 0)
  const detailScale = region ? zoom * 2 : 2
  const aPages = old.indexed, bPages = next.indexed
  const differences = useMemo(() => {
    const left = drawingReferences(old.pages.slice(0, aPages)), right = drawingReferences(next.pages.slice(0, bPages))
    const diff = (base: Map<string, number[]>, other: Map<string, number[]>) =>
      [...base].filter(([value]) => !other.has(value)).sort(([x], [y]) => sortRefs.compare(x, y))
    return { added: diff(right.refs, left.refs), removed: diff(left.refs, right.refs),
      unavailable: left.unavailable + right.unavailable }
  }, [old.pages, next.pages, aPages, bPages])
  const ready = old.ready && next.ready
  const textAvailable = old.search.hasText && next.search.hasText

  useEffect(() => {
    if (!paired) { setStatus('新版没有同页号，请手动选择配对页。'); setGeometry(null); return }
    const abort = new AbortController()
    const { signal } = abort
    const buffers: HTMLCanvasElement[] = []
    const host = region ? detail.current : display.current
    if (!host) return
    if (!region) setGeometry(null)
    setStatus('正在比较…')
    void (async () => {
      const [pa, pb] = await Promise.all([old.pdf.getPage(a), next.pdf.getPage(paired)])
      signal.throwIfAborted()
      const va = pa.getViewport({ scale: 1 }), vb = pb.getViewport({ scale: adjust.percent / 100, rotation: (pb.rotate + adjust.rotation) % 360 })
      const left: RasterPage = { page: pa, rotation: pa.rotate, box: { x: 0, y: 0, width: va.width, height: va.height } }
      const right: RasterPage = { page: pb, rotation: vb.rotation, box: { x: adjust.x, y: adjust.y, width: vb.width, height: vb.height } }
      const x = Math.min(0, adjust.x), y = Math.min(0, adjust.y)
      const bounds = { x, y, width: Math.max(va.width, adjust.x + vb.width) - x, height: Math.max(va.height, adjust.y + vb.height) - y }
      const area = region ? { ...region, x: region.x + x, y: region.y + y } : bounds
      const size = pixelSize(area, detailScale, budget ? Math.min(6000000, Math.floor(budget / 3)) : undefined)
      async function draw(source: RasterPage, slot: number) {
        const surface = rasterCanvas(size.width, size.height)
        buffers.push(surface.canvas)
        await renderRasterLayer(surface.canvas, source, area, signal, slot)
        return surface
      }
      const first = await draw(mode === 'new' ? right : left, 0)
      let changes = ''
      if (mode === 'diff') {
        const second = await draw(right, 1)
        const before = first.context.getImageData(0, 0, size.width, size.height)
        const after = second.context.getImageData(0, 0, size.width, size.height)
        const changed = await comparePixels(before.data, after.data, blue, signal)
        signal.throwIfAborted()
        first.context.putImageData(before, 0, 0)
        second.canvas.width = second.canvas.height = 0
        changes = ` · ${changed.toLocaleString()} 个变化像素`
      }
      host.replaceChildren(first.canvas)
      if (!region) setGeometry(bounds)
      setStatus(`${region ? '视野细节' : '整页'} ${size.width} × ${size.height}${changes}`)
    })().catch(error => {
      if (!signal.aborted) setStatus(error instanceof Error ? error.message : '无法对比两版图纸')
    })
    return () => {
      abort.abort()
      host.replaceChildren()
      for (const canvas of buffers) canvas.width = canvas.height = 0
    }
  }, [old.pdf, next.pdf, a, paired, adjust, mode, blue, region, budget, detailScale])

  const change = (key: 'x' | 'y' | 'percent', value: number) => {
    setRegion(null)
    setAdjust(current => ({ ...current, [key]: Number.isFinite(value) ? Math.max(key === 'percent' ? 25 : -20000, Math.min(key === 'percent' ? 400 : 20000, value)) : current[key] }))
  }
  function refine() {
    const view = scroll.current
    if (!view || !geometry) return
    setRegion({ x: view.scrollLeft / zoom, y: view.scrollTop / zoom,
      width: Math.min(geometry.width - view.scrollLeft / zoom, view.clientWidth / zoom),
      height: Math.min(geometry.height - view.scrollTop / zoom, view.clientHeight / zoom) })
  }
  return <section className="revision-review" role="dialog" aria-modal="true" aria-label="版本对比">
    <header><strong>版本对比</strong> <span>A 旧版：{old.name} · B 新版：{next.name}</span><button onClick={onClose}>返回看图</button></header>
    <div className="revision-toolbar">
      <label>A 页 <input aria-label="旧版页码" type="number" min={1} max={old.pdf.numPages} value={a}
        onChange={event => { setRegion(null); setA(Math.max(1, Math.min(old.pdf.numPages, Math.trunc(Number(event.target.value)) || 1))) }} /></label>
      <label>B 页 <select aria-label="新版配对页" value={b ?? 0} onChange={event => { setRegion(null); setB(Number(event.target.value) || null) }}>
        <option value={0}>同页号{paired ? ` (${a})` : '（无配对）'}</option>
        {Array.from({ length: next.pdf.numPages }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
      </select></label>
      <label>B 横移 <input type="number" step={0.5} value={adjust.x} onChange={e => change('x', e.target.valueAsNumber)} /></label>
      <label>B 纵移 <input type="number" step={0.5} value={adjust.y} onChange={e => change('y', e.target.valueAsNumber)} /></label>
      <label>B 比例 % <input type="number" min={25} max={400} step={0.5} value={adjust.percent} onChange={e => change('percent', e.target.valueAsNumber)} /></label>
      <button onClick={() => { setRegion(null); setAdjust({ ...adjust, rotation: (adjust.rotation + 90) % 360 }) }}>旋转 B ({adjust.rotation}°)</button>
      <button onClick={() => { setRegion(null); setAdjust(reset) }}>复位对齐</button>
      <label>画面 <select value={mode} onChange={e => { setRegion(null); setMode(e.target.value) }}>
        <option value="diff">叠图</option><option value="old">仅 A</option><option value="new">仅 B（对齐后）</option>
      </select></label>
      <button onClick={() => { setRegion(null); setBlue(!blue) }}>{blue ? '红蓝' : '红绿'}</button>
      <label>查看缩放 <select value={zoom} onChange={e => { setRegion(null); setZoom(Number(e.target.value)) }}>
        {[0.25, 0.5, 1, 2, 4, 8, 16].map(value => <option key={value} value={value}>{value * 100}%</option>)}
      </select></label>
      <button disabled={!geometry} onClick={region ? () => setRegion(null) : refine}>{region ? '返回整页' : '重算当前视野'}</button>
    </div>
    <p role="status">{status} · 灰：未变 ／ 红：删除 ／ {blue ? '蓝' : '绿'}：新增 ／ 紫：同位置颜色变化</p>
    <div className="revision-body">
      <div className="revision-scroll" ref={scroll}>
        <div className="revision-image" ref={display} style={{ display: region ? 'none' : undefined,
          width: geometry ? geometry.width * zoom : undefined, height: geometry ? geometry.height * zoom : undefined }} />
        <div className="revision-image" ref={detail} style={{ display: region ? undefined : 'none', width: region ? region.width * zoom : undefined, height: region ? region.height * zoom : undefined }} />
      </div>
      <aside className="revision-refs">
        <h3>全文位号增删</h3>
        {!ready && <p role="status">正在索引：A {aPages}/{old.pdf.numPages}，B {bPages}/{next.pdf.numPages}</p>}
        {ready && !textAvailable && <p>至少一版无可提取文本，无法生成位号差集。</p>}
        {ready && textAvailable && <>
          {differences.unavailable > 0 && <p role="status">{differences.unavailable} 页无可提取文本；只显示已提取的结果。</p>}
          {([['新增', differences.added], ['删除', differences.removed]] as const).map(([title, rows]) =>
            <details key={title} open><summary>{title} {rows.length} 个</summary><ul>
              {rows.map(([ref, pages]) => <li key={ref}>{ref} · 第 {pages.join('、')} 页</li>)}</ul></details>)}
        </>}
        <small>只比较常见器件位号文本；搬动或改值请看叠图。</small>
      </aside>
    </div>
  </section>
}
