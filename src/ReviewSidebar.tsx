import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { DocumentSession } from './pdf'
import type { Match } from './search'
import { pixelSize, rasterCanvas, renderRasterLayer } from './reviewRaster'

export type ReviewTab = 'search' | 'outline' | 'thumbnails' | 'nets' | 'checklist'
type Target = { page: number; point?: [number, number] }
type Outline = { title: string; target: Target | null; children: Outline[] }
type Catalog = { labels: string[]; outline: Outline[]; titles: Map<number, string>; unavailable: boolean }

const catalogs = new WeakMap<PDFDocumentProxy, Promise<Catalog>>()
function loadCatalog(pdf: PDFDocumentProxy) {
  const cached = catalogs.get(pdf)
  if (cached) return cached
  const task = (async () => {
    const [labels, outline] = await Promise.allSettled([pdf.getPageLabels(), pdf.getOutline()])
    const titles = new Map<number, string>()
    let remaining = 3000
    let unavailable = labels.status === 'rejected' || outline.status === 'rejected'
    async function visit(items: NonNullable<Awaited<ReturnType<PDFDocumentProxy['getOutline']>>>, depth = 0): Promise<Outline[]> {
      const result: Outline[] = []
      for (const item of items) {
        if (remaining-- <= 0 || depth > 30) { unavailable = true; break }
        let target: Target | null = null
        if (item.dest && !item.url && !item.unsafeUrl && !('action' in item && item.action)) {
          try {
            const dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest
            const ref: unknown = dest?.[0]
            let index = -1
            if (typeof ref === 'number' && Number.isInteger(ref)) index = ref
            else if (ref && typeof ref === 'object' && 'num' in ref && 'gen' in ref && typeof ref.num === 'number' && typeof ref.gen === 'number') {
              index = await pdf.getPageIndex({ num: ref.num, gen: ref.gen })
            }
            if (index >= 0 && index < pdf.numPages) {
              const x: unknown = dest?.[2], y: unknown = dest?.[3]
              target = { page: index + 1 }
              if (dest?.[1]?.name === 'XYZ' && typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)) target.point = [x, y]
              if (!titles.has(index + 1)) titles.set(index + 1, item.title)
            }
          } catch (error) { console.warn('PDF outline destination unavailable:', error) }
        }
        result.push({ title: item.title, target, children: await visit(item.items, depth + 1) })
      }
      return result
    }
    return { labels: labels.status === 'fulfilled' ? labels.value ?? [] : [],
      outline: outline.status === 'fulfilled' && outline.value ? await visit(outline.value) : [],
      titles, unavailable }
  })()
  catalogs.set(pdf, task)
  return task
}

function Thumbnail({ session, number, slot }: { session: DocumentSession; number: number; slot: number }) {
  const host = useRef<HTMLSpanElement>(null)
  const [error, setError] = useState(false)
  const pdf = session.pdf
  useEffect(() => {
    const element = host.current
    if (!element) return
    const abort = new AbortController()
    const surface: { canvas?: HTMLCanvasElement } = {}
    let started = false
    const observer = new IntersectionObserver(entries => {
      if (started || !entries.some(entry => entry.isIntersecting)) return
      started = true; observer.disconnect()
      void (async () => {
        const page = await pdf.getPage(number)
        abort.signal.throwIfAborted()
        const view = page.getViewport({ scale: 1 })
        const box = { x: 0, y: 0, width: view.width, height: view.height }
        const size = pixelSize(box, Math.min(128 / view.width, 94 / view.height), 128 * 94)
        const canvas = rasterCanvas(size.width, size.height).canvas
        surface.canvas = canvas
        await renderRasterLayer(canvas, { page, rotation: page.rotate, box }, box, abort.signal, slot, 3)
        element.replaceChildren(canvas)
      })().catch(issue => { if (!abort.signal.aborted) { console.warn('PDF thumbnail unavailable:', issue); setError(true) } })
    }, { root: element.closest('.review-list'), rootMargin: '110px' })
    observer.observe(element)
    return () => {
      observer.disconnect(); abort.abort()
      if (surface.canvas) surface.canvas.width = surface.canvas.height = 0
    }
  }, [pdf, number, slot])
  return <span ref={host} className="review-thumbnail">{error ? '无法预览' : null}</span>
}

function OutlineTree({ items, onJump }: { items: Outline[]; onJump: (target: Target) => void }) {
  return <ul>{items.map((item, i) => <li key={i}>
    <button disabled={!item.target} title={item.target ? `第 ${item.target.page} 页` : '没有可用的本地目标'}
      onClick={() => item.target && onJump(item.target)}>{item.title || '未命名'}</button>
    {item.children.length > 0 && <OutlineTree items={item.children} onJump={onJump} />}
  </li>)}</ul>
}

export default function ReviewSidebar({ tab, slot, session, net, page, onNet, onJump, onHit }: {
  tab: Exclude<ReviewTab, 'search' | 'checklist'>; slot: number; session: DocumentSession | null; net: string; page?: number
  onNet: (value: string) => void; onJump: (target: Target) => void; onHit: (term: string, hits: Match[]) => void
}) {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [catalogError, setCatalogError] = useState(false)
  const [input, setInput] = useState({ query: net, text: net })
  const draft = input.query === net ? input.text : net
  const [chunk, setChunk] = useState(() => Math.floor(((page ?? 1) - 1) / 50))
  const pdf = session?.pdf
  useEffect(() => {
    if (!pdf) return
    let current = true
    void loadCatalog(pdf).then(result => { if (current) setCatalog(result) }).catch(error => {
      if (current) { console.warn('PDF page catalog unavailable:', error); setCatalogError(true) }
    })
    return () => { current = false }
  }, [pdf])
  if (!session) return <p className="empty-terms">请先在本窗口打开该栏的 PDF。</p>
  const label = (number: number) => catalog?.labels[number - 1] || `第 ${number} 页`
  const matches = net ? session.search.search(net, false, true).matches : []
  const hitsByPage = new Map<number, Match[]>()
  for (const hit of matches) {
    const hits = hitsByPage.get(hit.page)
    if (hits) hits.push(hit)
    else hitsByPage.set(hit.page, [hit])
  }
  return <>
    {tab === 'nets' && <form onSubmit={e => { e.preventDefault(); onNet(draft) }}>
      <input aria-label="完整网名" placeholder="例如 BL_LED+" value={draft} maxLength={128} onChange={e => setInput({ query: net, text: e.target.value })} />
      <button type="submit" className="search-command" disabled={!draft.trim()}>追踪完整网名</button>
    </form>}
    {(catalogError || catalog?.unavailable) && <small role="status">部分 PDF 目录信息不可用，未能读取的位置按页码显示。</small>}
    <div className="review-list">
      {tab === 'outline' && (catalog?.outline.length ? <OutlineTree items={catalog.outline} onJump={onJump} /> :
        <p className="empty-terms">{catalog || catalogError ? '没有可显示的书签，可用缩略图切页。' : '正在读取 PDF 书签…'}</p>)}
      {tab === 'thumbnails' && <>
        {session.pdf.numPages > 50 && <div className="review-tabs">
          <button disabled={chunk === 0} onClick={() => setChunk(chunk - 1)}>上一组</button>
          <button disabled={(chunk + 1) * 50 >= session.pdf.numPages} onClick={() => setChunk(chunk + 1)}>下一组</button>
        </div>}
        {Array.from({ length: Math.min(50, session.pdf.numPages - chunk * 50) }, (_, i) => chunk * 50 + i + 1).map(number =>
          <button className="review-page" key={number} aria-current={page === number ? 'page' : undefined} onClick={() => onJump({ page: number })}>
            <Thumbnail session={session} number={number} slot={slot} />{`${number} · ${label(number)}`}
          </button>)}
      </>}
      {tab === 'nets' && <>
        <p className="empty-terms">只追踪图面上的完整同名文本，不验证电气连通。</p>
        {net && <>
          {!session.ready && <p role="status">索引中 {session.indexed}/{session.pdf.numPages}，结果不完整。</p>}
          {session.ready && !session.search.hasText ? <p role="status">无可提取文本，无法追踪（本版不 OCR）。</p> :
            <p role="status">{net} · {matches.length} 处 / {hitsByPage.size} 页{session.pages.slice(0, session.indexed).some(item => !item.text.trim()) ? ' · 部分页无可提取文本' : ''}</p>}
          {[...hitsByPage].map(([number, hits]) => <button key={number} className="review-page" onClick={() => onHit(net, hits)}>
            {number} · {catalog?.titles.get(number) || label(number)} · {hits.length} 处
          </button>)}
        </>}
      </>}
    </div>
  </>
}
