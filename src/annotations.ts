import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'

export type AnnotationField = {
  key: string
  value: string
}

export type PageAnnotation = {
  id: string
  kind: 'component-params' | 'note'
  subtype: string
  rect: [number, number, number, number]
  title: string
  fields: AnnotationField[]
  rawLines: string[]
  searchText: string
}

export type AnnotationSearchEntry = {
  id: string
  rect: [number, number, number, number]
  searchText: string
}

type RawPdfAnnotation = {
  id?: string
  subtype?: string
  rect?: number[] | Float32Array | null
  parentRect?: number[] | Float32Array | null
  popupRef?: string | null
  titleObj?: { str?: string } | null
  contentsObj?: { str?: string } | null
  richText?: { str?: string } | null
  alternativeText?: string | null
  fieldValue?: unknown
  readOnly?: boolean
  actions?: Map<string, string[] | string> | Record<string, string[] | string> | null
}

const reservedKeywords = new Set([
  'function', 'if', 'else', 'for', 'while', 'do', 'switch', 'case',
  'return', 'catch', 'typeof', 'delete', 'void', 'new', 'in', 'instanceof',
])

function isIdentStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36
}

function isIdentPart(code: number): boolean {
  return isIdentStart(code) || (code >= 48 && code <= 57)
}

function skipWhitespaceAndComments(script: string, from: number): number {
  let index = from
  while (index < script.length) {
    const code = script.charCodeAt(index)
    if (code === 32 || code === 9 || code === 10 || code === 13 || code === 12 || code === 11) {
      index++
      continue
    }
    if (code === 47 && script.charCodeAt(index + 1) === 47) {
      index += 2
      while (index < script.length && script.charCodeAt(index) !== 10 && script.charCodeAt(index) !== 13) index++
      continue
    }
    if (code === 47 && script.charCodeAt(index + 1) === 42) {
      const close = script.indexOf('*/', index + 2)
      index = close < 0 ? script.length : close + 2
      continue
    }
    break
  }
  return index
}

export function readJsStringLiteral(script: string, quoteIndex: number): { value: string; nextIndex: number } {
  const quote = script[quoteIndex]
  let out = ''
  let index = quoteIndex + 1
  while (index < script.length) {
    const ch = script[index]
    if (ch === quote) return { value: out, nextIndex: index + 1 }
    if (ch !== '\\') {
      out += ch
      index++
      continue
    }
    index++
    if (index >= script.length) break
    const esc = script[index]
    switch (esc) {
      case 'n': out += '\n'; index++; break
      case 'r': out += '\r'; index++; break
      case 't': out += '\t'; index++; break
      case 'b': out += '\b'; index++; break
      case 'f': out += '\f'; index++; break
      case 'v': out += '\v'; index++; break
      case '0': out += '\0'; index++; break
      case '\r':
        index += script[index + 1] === '\n' ? 2 : 1
        break
      case '\n':
      case '\u2028':
      case '\u2029':
        index++
        break
      case 'x': {
        const hex = script.slice(index + 1, index + 3)
        if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
          out += String.fromCharCode(Number.parseInt(hex, 16))
          index += 3
        } else {
          out += '\uFFFD'
          index = Math.min(script.length, index + 1 + hex.length)
        }
        break
      }
      case 'u': {
        if (script[index + 1] === '{') {
          const close = script.indexOf('}', index + 2)
          const hex = close < 0 ? script.slice(index + 2) : script.slice(index + 2, close)
          const parsed = /^[0-9A-Fa-f]{1,6}$/.test(hex) ? Number.parseInt(hex, 16) : Number.NaN
          out += Number.isInteger(parsed) && parsed >= 0 && parsed <= 0x10ffff ? String.fromCodePoint(parsed) : '\uFFFD'
          index = close < 0 ? script.length : close + 1
        } else {
          const hex = script.slice(index + 1, index + 5)
          if (/^[0-9A-Fa-f]{4}$/.test(hex)) {
            out += String.fromCharCode(Number.parseInt(hex, 16))
            index += 5
          } else {
            out += '\uFFFD'
            index = Math.min(script.length, index + 1 + hex.length)
          }
        }
        break
      }
      default:
        out += esc
        index++
        break
    }
  }
  return { value: out, nextIndex: script.length }
}

/**
 * Statically extracts zero-argument function calls (such as `ShowCompProps_<GUID>()`).
 * Never evaluates JavaScript.
 */
export function extractZeroArgCalls(script: string): string[] {
  const calls: string[] = []
  let index = 0
  let previousToken = ''
  while (index < script.length) {
    index = skipWhitespaceAndComments(script, index)
    if (index >= script.length) break
    const ch = script[index]
    if (ch === '"' || ch === "'") {
      index = readJsStringLiteral(script, index).nextIndex
      previousToken = ''
      continue
    }
    const code = script.charCodeAt(index)
    if (isIdentStart(code)) {
      let end = index + 1
      while (end < script.length && isIdentPart(script.charCodeAt(end))) end++
      const ident = script.slice(index, end)
      const prevChar = index > 0 ? script[index - 1] : ''
      const openParen = skipWhitespaceAndComments(script, end)
      if (
        prevChar !== '.' &&
        previousToken !== 'function' &&
        !reservedKeywords.has(ident) &&
        script[openParen] === '('
      ) {
        const closeParen = skipWhitespaceAndComments(script, openParen + 1)
        if (script[closeParen] === ')') {
          calls.push(ident)
          index = closeParen + 1
          previousToken = ''
          continue
        }
      }
      previousToken = ident
      index = end
      continue
    }
    previousToken = ''
    index++
  }
  return calls
}

function parsePopUpMenuArgs(script: string, openParenAfter: number): { items: string[]; endIndex: number } {
  const items: string[] = []
  let index = openParenAfter
  let depth = 0
  let plain = true
  let pending: string | null = null

  const flush = () => {
    if (pending !== null && plain) {
      const trimmed = pending.trim()
      if (trimmed !== '' && trimmed !== '-') items.push(pending)
    }
    pending = null
    plain = true
  }

  while (index < script.length) {
    index = skipWhitespaceAndComments(script, index)
    if (index >= script.length) break
    const ch = script[index]
    if (ch === '"' || ch === "'") {
      const { value, nextIndex } = readJsStringLiteral(script, index)
      if (pending !== null) plain = false
      else pending = value
      index = nextIndex
      continue
    }
    if (ch === '[') {
      flush()
      depth++
      index++
      continue
    }
    if (ch === '(' || ch === '{') {
      plain = false
      depth++
      index++
      continue
    }
    if (ch === ']') {
      flush()
      if (depth > 0) depth--
      index++
      continue
    }
    if (ch === '}') {
      if (depth > 0) depth--
      index++
      continue
    }
    if (ch === ')') {
      if (depth === 0) {
        flush()
        return { items, endIndex: index + 1 }
      }
      depth--
      index++
      continue
    }
    if (ch === ',') {
      flush()
      index++
      continue
    }
    plain = false
    index++
  }
  flush()
  return { items, endIndex: script.length }
}

function parsePopUpMenuExArgs(script: string, openParenAfter: number): { items: string[]; endIndex: number } {
  const items: string[] = []
  let index = openParenAfter
  let depth = 1
  while (index < script.length && depth > 0) {
    index = skipWhitespaceAndComments(script, index)
    if (index >= script.length) break
    const ch = script[index]
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++
      index++
      continue
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      depth--
      index++
      continue
    }
    if (ch === '"' || ch === "'") {
      const { value, nextIndex } = readJsStringLiteral(script, index)
      const colon = skipWhitespaceAndComments(script, nextIndex)
      if (value === 'cName' && script[colon] === ':') {
        const valPos = skipWhitespaceAndComments(script, colon + 1)
        if (script[valPos] === '"' || script[valPos] === "'") {
          const parsed = readJsStringLiteral(script, valPos)
          if (parsed.value.trim() && parsed.value.trim() !== '-') items.push(parsed.value)
          index = parsed.nextIndex
          continue
        }
      }
      index = nextIndex
      continue
    }
    if (isIdentStart(script.charCodeAt(index))) {
      let end = index + 1
      while (end < script.length && isIdentPart(script.charCodeAt(end))) end++
      const ident = script.slice(index, end)
      const colon = skipWhitespaceAndComments(script, end)
      if (ident === 'cName' && script[colon] === ':') {
        const valPos = skipWhitespaceAndComments(script, colon + 1)
        if (script[valPos] === '"' || script[valPos] === "'") {
          const parsed = readJsStringLiteral(script, valPos)
          if (parsed.value.trim() && parsed.value.trim() !== '-') items.push(parsed.value)
          index = parsed.nextIndex
          continue
        }
      }
      index = end
      continue
    }
    index++
  }
  return { items, endIndex: index }
}

/**
 * Statically extracts menu label strings from `app.popUpMenu(...)` / `app.popUpMenuEx(...)`
 * calls without executing any JavaScript.
 */
export function extractPopUpMenuItems(script: string): string[] {
  const results: string[] = []
  const pattern = /(?:^|[^A-Za-z0-9_$])(?:app\s*\.\s*)?(popUpMenuEx|popUpMenu)\b/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(script)) !== null) {
    const kind = match[1]
    const openParen = skipWhitespaceAndComments(script, match.index + match[0].length)
    if (script[openParen] !== '(') continue
    const parsed = kind === 'popUpMenuEx'
      ? parsePopUpMenuExArgs(script, openParen + 1)
      : parsePopUpMenuArgs(script, openParen + 1)
    results.push(...parsed.items)
    pattern.lastIndex = Math.max(pattern.lastIndex, parsed.endIndex)
  }
  return results
}

export function splitFieldLine(line: string): AnnotationField | null {
  const cleaned = line.replace(/\r/g, '')
  const colon = cleaned.indexOf(':')
  if (colon <= 0 || colon > 64) return null
  if (cleaned.slice(colon, colon + 3) === '://') return null
  const key = cleaned.slice(0, colon).trim()
  if (!key || /[\n\t]/.test(key)) return null
  const value = cleaned.slice(colon + 1).trim()
  return { key, value }
}

function buildSearchText(title: string, kind: 'component-params' | 'note', fields: AnnotationField[], rawLines: string[]): string {
  const parts: string[] = []
  if (title.trim()) parts.push(title.trim())
  if (kind === 'component-params') {
    for (const field of fields) {
      if (field.value.trim()) parts.push(`${field.key}: ${field.value}`)
    }
  } else {
    for (const line of rawLines) {
      if (line.trim()) parts.push(line.trim())
    }
  }
  return parts.join('\n')
}

export function buildMenuAnnotation(
  id: string,
  subtype: string,
  rect: [number, number, number, number],
  items: string[],
  title = '',
): PageAnnotation | null {
  const expanded = items.flatMap(item => item.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n'))
    .filter(line => line.trim() !== '' && line.trim() !== '-')
  if (!expanded.length) return null
  const fields: AnnotationField[] = expanded.map(line => {
    const parsed = splitFieldLine(line)
    if (parsed) return parsed
    const trimmed = line.trim()
    if (/^(?:https?|ftp):\/\//i.test(trimmed)) return { key: '链接', value: trimmed }
    return { key: '说明', value: trimmed }
  })
  return {
    id,
    kind: 'component-params',
    subtype,
    rect,
    title: title.trim(),
    fields,
    rawLines: [],
    searchText: buildSearchText(title, 'component-params', fields, []),
  }
}

export function buildTextAnnotation(
  id: string,
  subtype: string,
  rect: [number, number, number, number],
  text: string,
  title = '',
): PageAnnotation | null {
  const normalized = text.replaceAll('\r\n', '\n').replaceAll('\r', '\n')
  const lines = normalized.split('\n')
  while (lines.length > 0 && !lines[0].trim()) lines.shift()
  while (lines.length > 0 && !lines.at(-1)!.trim()) lines.pop()
  if (!lines.length) return null
  const nonEmpty = lines.filter(line => line.trim().length > 0)
  const parsedPairs = nonEmpty.map(line => splitFieldLine(line))
  const validPairCount = parsedPairs.filter(Boolean).length
  const structured = nonEmpty.length >= 2 && validPairCount / nonEmpty.length >= 0.7
  if (structured) {
    const fields: AnnotationField[] = nonEmpty.map((line, idx) => parsedPairs[idx] ?? { key: '说明', value: line.trim() })
    return {
      id,
      kind: 'component-params',
      subtype,
      rect,
      title: title.trim(),
      fields,
      rawLines: [],
      searchText: buildSearchText(title, 'component-params', fields, []),
    }
  }
  return {
    id,
    kind: 'note',
    subtype,
    rect,
    title: title.trim(),
    fields: [],
    rawLines: lines,
    searchText: buildSearchText(title, 'note', [], lines),
  }
}

function normalizeRect(
  raw: number[] | Float32Array | null | undefined,
  allowPointExpansion = false,
): [number, number, number, number] | null {
  if (!raw || raw.length < 4) return null
  const [a, b, c, d] = [Number(raw[0]), Number(raw[1]), Number(raw[2]), Number(raw[3])]
  if (![a, b, c, d].every(Number.isFinite)) return null
  let x1 = Math.min(a, c), y1 = Math.min(b, d), x2 = Math.max(a, c), y2 = Math.max(b, d)
  if (x2 - x1 < 0.5 || y2 - y1 < 0.5) {
    if (!allowPointExpansion) return null
    const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2
    x1 = cx - 8; x2 = cx + 8; y1 = cy - 8; y2 = cy + 8
  }
  return [x1, y1, x2, y2]
}

function collectActionScripts(actions: RawPdfAnnotation['actions']): string[] {
  if (!actions) return []
  const scripts: string[] = []
  const entries = actions instanceof Map ? actions.entries() : Object.entries(actions)
  for (const [, value] of entries) {
    if (Array.isArray(value)) {
      for (const item of value) if (typeof item === 'string' && item.trim()) scripts.push(item)
    } else if (typeof value === 'string' && value.trim()) {
      scripts.push(value)
    }
  }
  return scripts
}

type DocumentJsMenuLookup = (fnName: string) => string[]

const documentJsCache = new WeakMap<PDFDocumentProxy, Promise<DocumentJsMenuLookup>>()

export function getDocumentJsMenuLookup(pdf: PDFDocumentProxy): Promise<DocumentJsMenuLookup> {
  const existing = documentJsCache.get(pdf)
  if (existing) return existing
  const promise = (async (): Promise<DocumentJsMenuLookup> => {
    let rawMap: Map<string, unknown> | null = null
    try {
      rawMap = (await pdf.getJSActions()) as Map<string, unknown> | null
    } catch {
      rawMap = null
    }
    if (!rawMap || !(rawMap instanceof Map) || rawMap.size === 0) {
      return () => []
    }
    const parsedCache = new Map<string, string[]>()
    return (fnName: string) => {
      const cached = parsedCache.get(fnName)
      if (cached !== undefined) return cached
      const rawEntry = rawMap!.get(fnName)
      const scripts = Array.isArray(rawEntry)
        ? rawEntry.filter((v): v is string => typeof v === 'string')
        : typeof rawEntry === 'string' ? [rawEntry] : []
      const items = scripts.flatMap(script => extractPopUpMenuItems(script))
      parsedCache.set(fnName, items)
      return items
    }
  })()
  documentJsCache.set(pdf, promise)
  return promise
}

export function normalizeRawAnnotations(
  rawAnnotations: readonly RawPdfAnnotation[],
  lookupNamedMenu: DocumentJsMenuLookup,
): PageAnnotation[] {
  const parentedPopupIds = new Set<string>()
  for (const annot of rawAnnotations) {
    if (annot.subtype !== 'Popup' && typeof annot.popupRef === 'string' && annot.popupRef) {
      parentedPopupIds.add(annot.popupRef)
    }
  }

  const extracted: { item: PageAnnotation; area: number; order: number }[] = []
  for (let index = 0; index < rawAnnotations.length; index++) {
    const annot = rawAnnotations[index]
    const subtype = typeof annot.subtype === 'string' ? annot.subtype : 'Annot'
    const id = typeof annot.id === 'string' && annot.id ? annot.id : `annot-${index}`
    if (subtype === 'Popup' && parentedPopupIds.has(id)) continue

    const rawRect = subtype === 'Popup' ? (annot.parentRect ?? annot.rect) : annot.rect
    const allowPoint = subtype === 'Text' || subtype === 'Caret' || subtype === 'Popup' || subtype === 'FileAttachment'
    const rect = normalizeRect(rawRect, allowPoint)
    if (!rect) continue

    const title = annot.titleObj?.str?.trim() ?? ''
    const scripts = collectActionScripts(annot.actions)
    let menuItems: string[] = []
    for (const script of scripts) {
      const inline = extractPopUpMenuItems(script)
      if (inline.length) menuItems.push(...inline)
      for (const called of extractZeroArgCalls(script)) {
        const named = lookupNamedMenu(called)
        if (named.length) menuItems.push(...named)
      }
    }

    let item: PageAnnotation | null = null
    if (menuItems.length > 0) {
      item = buildMenuAnnotation(id, subtype, rect, menuItems, title)
    } else if (subtype === 'Widget') {
      const altText = typeof annot.alternativeText === 'string' ? annot.alternativeText.trim() : ''
      const readOnlyVal = annot.readOnly && typeof annot.fieldValue === 'string' ? annot.fieldValue.trim() : ''
      const text = altText || readOnlyVal
      if (text) item = buildTextAnnotation(id, subtype, rect, text, title)
    } else if (subtype !== 'Link') {
      const text = annot.contentsObj?.str?.trim() || annot.richText?.str?.trim() || ''
      if (text) item = buildTextAnnotation(id, subtype, rect, text, title)
    }

    if (item) {
      const area = (rect[2] - rect[0]) * (rect[3] - rect[1])
      extracted.push({ item, area, order: index })
    }
  }

  // Sort larger rectangles first so smaller nested components render later (on top) for hit-testing.
  extracted.sort((a, b) => (b.area - a.area) || (a.order - b.order))
  return extracted.map(entry => entry.item)
}

export async function extractPageAnnotations(pdf: PDFDocumentProxy, page: PDFPageProxy): Promise<PageAnnotation[]> {
  try {
    const [rawAnnotations, lookupNamedMenu] = await Promise.all([
      page.getAnnotations({ intent: 'display' }) as Promise<RawPdfAnnotation[]>,
      getDocumentJsMenuLookup(pdf),
    ])
    if (!Array.isArray(rawAnnotations) || rawAnnotations.length === 0) return []
    return normalizeRawAnnotations(rawAnnotations, lookupNamedMenu)
  } catch (error) {
    console.warn(`PDF annotations unavailable on page ${page.pageNumber}:`, error)
    return []
  }
}
