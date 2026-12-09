export type CellValue = string | number

export type ParsedSheet = {
  name: string
  grid: CellValue[][]
}

export type ParsedWorkbook = {
  fileName: string
  fileSize: number
  sheets: ParsedSheet[]
}

export type SplitRefDesOptions = {
  expandRanges?: boolean
}

type ZipEntryMeta = {
  name: string
  compressionMethod: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
}

const EOCD_SIGNATURE = 0x06054b50
const ZIP64_EOCD_LOCATOR_SIGNATURE = 0x07064b50
const ZIP64_EOCD_SIGNATURE = 0x06064b50
const CENTRAL_FILE_HEADER_SIGNATURE = 0x02014b50
const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50
const OLE2_SIGNATURE_HI = 0xe011cfd0

const PlainCsvNumberPattern = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/
const CommaFormattedNumberPattern = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/
const PlainParseableNumberPattern = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/
const RefDesRangeTokenPattern =
  /^([A-Za-z_](?:[A-Za-z0-9_]*[A-Za-z_])?)(\d+)(?:\.\.|[~～–—-])([A-Za-z_](?:[A-Za-z0-9_]*[A-Za-z_])?)?(\d+)$/
const SpacedRefDesRangePattern =
  /(^|[\s,，;；、])([A-Za-z_](?:[A-Za-z0-9_]*[A-Za-z_])?\d+)[ \t]*(\.\.|[~～–—-])[ \t]*((?:[A-Za-z_](?:[A-Za-z0-9_]*[A-Za-z_])?)?\d+)(?=$|[\s,，;；、])/g

function toUint8Array(buffer: ArrayBuffer | Uint8Array): Uint8Array {
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
}

function readUint64LE(view: DataView, offset: number): number {
  const lo = view.getUint32(offset, true)
  const hi = view.getUint32(offset + 4, true)
  return hi * 0x100000000 + lo
}

function normalizeZipPath(rawPath: string): string {
  const parts = rawPath.replace(/\\/g, '/').split('/')
  const resolved: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      resolved.pop()
    } else {
      resolved.push(part)
    }
  }
  return resolved.join('/')
}

function parseZipCentralDirectory(u8: Uint8Array): Map<string, ZipEntryMeta> {
  if (u8.byteLength < 22) {
    throw new Error('无效的压缩工作簿文件：文件长度过短')
  }

  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  const minEocdOffset = Math.max(0, u8.byteLength - 65558)
  let eocdOffset = -1
  let fallbackEocdOffset = -1

  for (let pos = u8.byteLength - 22; pos >= minEocdOffset; pos--) {
    if (view.getUint32(pos, true) === EOCD_SIGNATURE) {
      if (fallbackEocdOffset === -1) fallbackEocdOffset = pos
      const commentLen = view.getUint16(pos + 20, true)
      if (pos + 22 + commentLen === u8.byteLength) {
        eocdOffset = pos
        break
      }
    }
  }

  if (eocdOffset === -1) eocdOffset = fallbackEocdOffset
  if (eocdOffset === -1) {
    throw new Error('无法解析工作簿结构：未找到有效的 ZIP 目录尾记录')
  }

  let entryCount = view.getUint16(eocdOffset + 10, true)
  let cdSize = view.getUint32(eocdOffset + 12, true)
  let cdOffset = view.getUint32(eocdOffset + 16, true)

  if (
    (entryCount === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) &&
    eocdOffset >= 20 &&
    view.getUint32(eocdOffset - 20, true) === ZIP64_EOCD_LOCATOR_SIGNATURE
  ) {
    const zip64EocdOffset = readUint64LE(view, eocdOffset - 12)
    if (
      zip64EocdOffset >= 0 &&
      zip64EocdOffset + 56 <= u8.byteLength &&
      view.getUint32(zip64EocdOffset, true) === ZIP64_EOCD_SIGNATURE
    ) {
      entryCount = readUint64LE(view, zip64EocdOffset + 32)
      cdSize = readUint64LE(view, zip64EocdOffset + 40)
      cdOffset = readUint64LE(view, zip64EocdOffset + 48)
    }
  }

  if (cdOffset < 0 || cdOffset + cdSize > u8.byteLength) {
    throw new Error('无法解析工作簿结构：ZIP 中央目录偏移超出文件范围')
  }

  const utf8Decoder = new TextDecoder('utf-8')
  const entries = new Map<string, ZipEntryMeta>()
  let ptr = cdOffset
  const cdEnd = cdOffset + cdSize

  for (let i = 0; i < entryCount && ptr + 46 <= cdEnd; i++) {
    if (view.getUint32(ptr, true) !== CENTRAL_FILE_HEADER_SIGNATURE) {
      break
    }

    const compressionMethod = view.getUint16(ptr + 10, true)
    let compressedSize = view.getUint32(ptr + 20, true)
    let uncompressedSize = view.getUint32(ptr + 24, true)
    const nameLen = view.getUint16(ptr + 28, true)
    const extraLen = view.getUint16(ptr + 30, true)
    const commentLen = view.getUint16(ptr + 32, true)
    let localHeaderOffset = view.getUint32(ptr + 42, true)

    const nameEnd = ptr + 46 + nameLen
    const extraEnd = nameEnd + extraLen
    if (extraEnd + commentLen > u8.byteLength) break

    const rawName = utf8Decoder.decode(u8.subarray(ptr + 46, nameEnd))
    const normalizedName = normalizeZipPath(rawName)

    if (
      uncompressedSize === 0xffffffff ||
      compressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      let extraPtr = nameEnd
      while (extraPtr + 4 <= extraEnd) {
        const headerId = view.getUint16(extraPtr, true)
        const dataSize = view.getUint16(extraPtr + 2, true)
        let fieldPtr = extraPtr + 4
        const fieldEnd = fieldPtr + dataSize
        if (headerId === 0x0001 && fieldEnd <= extraEnd) {
          if (uncompressedSize === 0xffffffff && fieldPtr + 8 <= fieldEnd) {
            uncompressedSize = readUint64LE(view, fieldPtr)
            fieldPtr += 8
          }
          if (compressedSize === 0xffffffff && fieldPtr + 8 <= fieldEnd) {
            compressedSize = readUint64LE(view, fieldPtr)
            fieldPtr += 8
          }
          if (localHeaderOffset === 0xffffffff && fieldPtr + 8 <= fieldEnd) {
            localHeaderOffset = readUint64LE(view, fieldPtr)
          }
          break
        }
        extraPtr = fieldEnd
      }
    }

    if (normalizedName && !rawName.endsWith('/')) {
      entries.set(normalizedName, {
        name: normalizedName,
        compressionMethod,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      })
    }

    ptr = extraEnd + commentLen
  }

  return entries
}

async function extractZipEntryBytes(u8: Uint8Array, entry: ZipEntryMeta): Promise<Uint8Array> {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  const localOffset = entry.localHeaderOffset
  if (localOffset < 0 || localOffset + 30 > u8.byteLength) {
    throw new Error(`工作簿内部条目偏移异常：${entry.name}`)
  }
  if (view.getUint32(localOffset, true) !== LOCAL_FILE_HEADER_SIGNATURE) {
    throw new Error(`工作簿内部条目头损坏：${entry.name}`)
  }

  const localNameLen = view.getUint16(localOffset + 26, true)
  const localExtraLen = view.getUint16(localOffset + 28, true)
  const dataOffset = localOffset + 30 + localNameLen + localExtraLen
  const dataEnd = dataOffset + entry.compressedSize

  if (dataOffset < 0 || dataEnd > u8.byteLength) {
    throw new Error(`工作簿内部条目数据越界：${entry.name}`)
  }

  const sliceCopy = u8.slice(dataOffset, dataEnd)

  if (entry.compressionMethod === 0) {
    return sliceCopy
  }

  if (entry.compressionMethod === 8) {
    if (sliceCopy.byteLength === 0) {
      return new Uint8Array(0)
    }
    if (typeof DecompressionStream !== 'function') {
      throw new Error('当前运行环境缺少 DecompressionStream，无法解压 .xlsx 工作簿')
    }
    const stream = new Blob([sliceCopy]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
    const ab = await new Response(stream).arrayBuffer()
    return new Uint8Array(ab)
  }

  throw new Error(`不支持的 ZIP 压缩算法（method=${entry.compressionMethod}）：${entry.name}`)
}

function unescapeXml(raw: string): string {
  if (!raw) return ''
  const withoutCdata = raw.includes('<![CDATA[')
    ? raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    : raw

  const decoded = withoutCdata.replace(
    /&(?:#(\d+)|#x([0-9a-fA-F]+)|(lt|gt|quot|apos|amp));/g,
    (match, decDigits?: string, hexDigits?: string, named?: string) => {
      if (decDigits !== undefined) {
        const codePoint = Number.parseInt(decDigits, 10)
        return codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match
      }
      if (hexDigits !== undefined) {
        const codePoint = Number.parseInt(hexDigits, 16)
        return codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match
      }
      switch (named) {
        case 'lt':
          return '<'
        case 'gt':
          return '>'
        case 'quot':
          return '"'
        case 'apos':
          return "'"
        case 'amp':
          return '&'
        default:
          return match
      }
    },
  )

  if (!decoded.includes('_x00')) {
    return decoded
  }

  return decoded
    .replace(/_x000[dD]_\n/g, '\n')
    .replace(/_x000[dDaA]_/g, '\n')
    .replace(/_x0009_/g, '\t')
}

const AttrPatternCache = new Map<string, RegExp>()

function getXmlAttr(attrText: string, attrName: string): string | undefined {
  let pattern = AttrPatternCache.get(attrName)
  if (!pattern) {
    const escaped = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    pattern = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)
    AttrPatternCache.set(attrName, pattern)
  }
  const match = pattern.exec(attrText)
  if (!match) return undefined
  return unescapeXml(match[1] ?? match[2] ?? '')
}

function extractTextRuns(xmlFragment: string): string {
  const withoutPhonetic = xmlFragment.replace(
    /<(?:[A-Za-z0-9_.-]+:)?rPh\b[\s\S]*?<\/(?:[A-Za-z0-9_.-]+:)?rPh>/g,
    '',
  )
  const textTagPattern =
    /<(?:[A-Za-z0-9_.-]+:)?t(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?t>)/g
  let result = ''
  let match: RegExpExecArray | null
  while ((match = textTagPattern.exec(withoutPhonetic)) !== null) {
    if (match[1] !== undefined) {
      result += unescapeXml(match[1])
    }
  }
  return result
}

function parseSharedStringsXml(xml: string): string[] {
  const strings: string[] = []
  const siPattern =
    /<(?:[A-Za-z0-9_.-]+:)?si(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?si>)/g
  let match: RegExpExecArray | null
  while ((match = siPattern.exec(xml)) !== null) {
    const inner = match[1]
    strings.push(inner === undefined ? '' : extractTextRuns(inner))
  }
  return strings
}

function parseRelationshipsXml(xml: string): Map<string, string> {
  const rels = new Map<string, string>()
  const relPattern = /<(?:[A-Za-z0-9_.-]+:)?Relationship\b([^>]*?)\/?>/g
  let match: RegExpExecArray | null
  while ((match = relPattern.exec(xml)) !== null) {
    const attrs = match[1] ?? ''
    const id = getXmlAttr(attrs, 'Id')
    const target = getXmlAttr(attrs, 'Target')
    if (id && target) {
      rels.set(id, target)
    }
  }
  return rels
}

function parseWorkbookSheetsXml(xml: string): Array<{ name: string; rId: string }> {
  const sheetsBlockMatch =
    /<(?:[A-Za-z0-9_.-]+:)?sheets(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?sheets>/.exec(xml)
  const scope = sheetsBlockMatch ? sheetsBlockMatch[1] : xml
  const sheets: Array<{ name: string; rId: string }> = []
  const sheetPattern = /<(?:[A-Za-z0-9_.-]+:)?sheet\b([^>]*?)\/?>/g
  let match: RegExpExecArray | null
  while ((match = sheetPattern.exec(scope)) !== null) {
    const attrs = match[1] ?? ''
    const name = getXmlAttr(attrs, 'name') ?? `Sheet${sheets.length + 1}`
    const rId = getXmlAttr(attrs, 'r:id') ?? getXmlAttr(attrs, 'id') ?? ''
    sheets.push({ name, rId })
  }
  return sheets
}

function cleanExcelNumericValue(num: number): number {
  if (!Number.isInteger(num) && Math.abs(num) > 0 && Math.abs(num) <= 1e12) {
    return Number(num.toPrecision(15))
  }
  return num
}

function parseWorksheetXml(xml: string, sharedStrings: readonly string[]): CellValue[][] {
  const sheetDataMatch =
    /<(?:[A-Za-z0-9_.-]+:)?sheetData(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?sheetData>)/.exec(
      xml,
    )
  const sheetDataBody = sheetDataMatch?.[1]
  if (!sheetDataBody) {
    return []
  }

  const sparseRows = new Map<number, Map<number, CellValue>>()
  let maxNonEmptyRow = -1
  let maxNonEmptyCol = -1
  let nextRowIndex = 0

  const rowPattern =
    /<(?:[A-Za-z0-9_.-]+:)?row\b([^>]*)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?row>)/g
  const cellPattern =
    /<(?:[A-Za-z0-9_.-]+:)?c\b([^>]*)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?c>)/g
  const valueTagPattern = /<(?:[A-Za-z0-9_.-]+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?v>/
  const inlineStrTagPattern =
    /<(?:[A-Za-z0-9_.-]+:)?is(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?is>/
  const cellCoordPattern = /^\$?([A-Za-z]+)\$?(\d+)$/

  let rowMatch: RegExpExecArray | null
  while ((rowMatch = rowPattern.exec(sheetDataBody)) !== null) {
    const rowAttrs = rowMatch[1] ?? ''
    const rowBody = rowMatch[2]
    const rowAttrR = getXmlAttr(rowAttrs, 'r')
    let rowIndex = nextRowIndex
    if (rowAttrR) {
      const parsedRow = Number.parseInt(rowAttrR, 10)
      if (Number.isFinite(parsedRow) && parsedRow >= 1) {
        rowIndex = parsedRow - 1
      }
    }
    nextRowIndex = rowIndex + 1

    if (!rowBody) continue

    let nextColIndex = 0
    cellPattern.lastIndex = 0
    let cellMatch: RegExpExecArray | null

    while ((cellMatch = cellPattern.exec(rowBody)) !== null) {
      const cellAttrs = cellMatch[1] ?? ''
      const cellBody = cellMatch[2] ?? ''
      const cellRef = getXmlAttr(cellAttrs, 'r')
      const cellType = getXmlAttr(cellAttrs, 't')

      let colIndex = nextColIndex
      if (cellRef) {
        const coordMatch = cellCoordPattern.exec(cellRef.trim())
        if (coordMatch) {
          const decodedCol = decodeColumnLetter(coordMatch[1])
          if (decodedCol >= 0) {
            colIndex = decodedCol
          }
          if (!rowAttrR) {
            const parsedCellRow = Number.parseInt(coordMatch[2], 10)
            if (Number.isFinite(parsedCellRow) && parsedCellRow >= 1) {
              rowIndex = parsedCellRow - 1
              nextRowIndex = Math.max(nextRowIndex, rowIndex + 1)
            }
          }
        }
      }
      nextColIndex = colIndex + 1

      if (!cellBody) continue

      let value: CellValue = ''
      if (cellType === 'inlineStr') {
        const isMatch = inlineStrTagPattern.exec(cellBody)
        value = extractTextRuns(isMatch ? isMatch[1] : cellBody)
      } else {
        const vMatch = valueTagPattern.exec(cellBody)
        const rawV = vMatch?.[1]
        if (rawV !== undefined) {
          if (cellType === 's') {
            const ssIndex = Number.parseInt(rawV.trim(), 10)
            value = Number.isFinite(ssIndex) && ssIndex >= 0 ? (sharedStrings[ssIndex] ?? '') : ''
          } else if (cellType === 'str' || cellType === 'd' || cellType === 'e') {
            value = unescapeXml(rawV)
          } else if (cellType === 'b') {
            const trimmed = rawV.trim().toLowerCase()
            value = trimmed === '1' || trimmed === 'true' ? 'TRUE' : trimmed ? 'FALSE' : ''
          } else {
            const trimmed = rawV.trim()
            if (trimmed !== '') {
              const num = Number(trimmed)
              value = Number.isFinite(num) ? cleanExcelNumericValue(num) : unescapeXml(rawV)
            }
          }
        }
      }

      if (value !== '') {
        let rowMap = sparseRows.get(rowIndex)
        if (!rowMap) {
          rowMap = new Map<number, CellValue>()
          sparseRows.set(rowIndex, rowMap)
        }
        rowMap.set(colIndex, value)
        if (rowIndex > maxNonEmptyRow) maxNonEmptyRow = rowIndex
        if (colIndex > maxNonEmptyCol) maxNonEmptyCol = colIndex
      }
    }
  }

  if (maxNonEmptyRow < 0 || maxNonEmptyCol < 0) {
    return []
  }

  const rowCount = maxNonEmptyRow + 1
  const colCount = maxNonEmptyCol + 1
  const grid: CellValue[][] = new Array(rowCount)

  for (let r = 0; r < rowCount; r++) {
    const row = new Array<CellValue>(colCount).fill('')
    const rowMap = sparseRows.get(r)
    if (rowMap) {
      for (const [c, val] of rowMap) {
        if (c >= 0 && c < colCount) {
          row[c] = val
        }
      }
    }
    grid[r] = row
  }

  return grid
}

async function parseXlsxWorkbook(
  u8: Uint8Array,
  fileName: string,
): Promise<ParsedWorkbook> {
  if (u8.byteLength >= 4) {
    const magicView = new DataView(u8.buffer, u8.byteOffset, 4)
    if (magicView.getUint32(0, true) === OLE2_SIGNATURE_HI) {
      throw new Error(
        '暂不支持旧版二进制 .xls 或受密码保护的加密工作簿，请在 Excel/WPS 中另存为普通 .xlsx 或 .csv 后重试',
      )
    }
  }

  const entries = parseZipCentralDirectory(u8)
  const lowerEntryLookup = new Map<string, ZipEntryMeta>()
  for (const [key, meta] of entries) {
    lowerEntryLookup.set(key.toLowerCase(), meta)
  }

  const findEntry = (candidatePath: string): ZipEntryMeta | undefined => {
    const normalized = normalizeZipPath(candidatePath)
    return entries.get(normalized) ?? lowerEntryLookup.get(normalized.toLowerCase())
  }

  const utf8Decoder = new TextDecoder('utf-8')
  const readEntryUtf8 = async (entry: ZipEntryMeta): Promise<string> => {
    const bytes = await extractZipEntryBytes(u8, entry)
    const text = utf8Decoder.decode(bytes)
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  }

  let workbookPath = 'xl/workbook.xml'
  let workbookEntry = findEntry(workbookPath)
  if (!workbookEntry) {
    const rootRelsEntry = findEntry('_rels/.rels')
    if (rootRelsEntry) {
      const rootRels = parseRelationshipsXml(await readEntryUtf8(rootRelsEntry))
      for (const target of rootRels.values()) {
        const candidate = findEntry(target)
        if (candidate && candidate.name.toLowerCase().endsWith('.xml')) {
          workbookEntry = candidate
          workbookPath = candidate.name
          break
        }
      }
    }
  }

  if (!workbookEntry) {
    throw new Error('无法解析工作簿：缺少 xl/workbook.xml')
  }

  const slashIdx = workbookPath.lastIndexOf('/')
  const workbookDir = slashIdx >= 0 ? workbookPath.slice(0, slashIdx) : ''
  const workbookBaseName = slashIdx >= 0 ? workbookPath.slice(slashIdx + 1) : workbookPath
  const workbookRelsPath = workbookDir
    ? `${workbookDir}/_rels/${workbookBaseName}.rels`
    : `_rels/${workbookBaseName}.rels`

  const resolveWorkbookTarget = (target: string): ZipEntryMeta | undefined => {
    const cleanTarget = target.replace(/\\/g, '/').trim()
    if (!cleanTarget) return undefined
    if (cleanTarget.startsWith('/')) {
      return findEntry(cleanTarget.slice(1))
    }
    const relativeCandidate = workbookDir ? `${workbookDir}/${cleanTarget}` : cleanTarget
    return findEntry(relativeCandidate) ?? findEntry(cleanTarget)
  }

  const workbookXml = await readEntryUtf8(workbookEntry)
  const sheetDefs = parseWorkbookSheetsXml(workbookXml)

  const workbookRelsEntry = findEntry(workbookRelsPath)
  const relMap = workbookRelsEntry
    ? parseRelationshipsXml(await readEntryUtf8(workbookRelsEntry))
    : new Map<string, string>()

  let sharedStringsEntry: ZipEntryMeta | undefined
  for (const target of relMap.values()) {
    if (target.toLowerCase().includes('sharedstrings')) {
      sharedStringsEntry = resolveWorkbookTarget(target)
      if (sharedStringsEntry) break
    }
  }
  if (!sharedStringsEntry) {
    sharedStringsEntry =
      findEntry(workbookDir ? `${workbookDir}/sharedStrings.xml` : 'sharedStrings.xml') ??
      findEntry('xl/sharedStrings.xml')
  }

  const sharedStrings = sharedStringsEntry
    ? parseSharedStringsXml(await readEntryUtf8(sharedStringsEntry))
    : []

  const sheets: ParsedSheet[] = []
  for (let i = 0; i < sheetDefs.length; i++) {
    const def = sheetDefs[i]
    const relTarget = def.rId ? relMap.get(def.rId) : undefined
    const sheetEntry =
      (relTarget ? resolveWorkbookTarget(relTarget) : undefined) ??
      findEntry(
        workbookDir ? `${workbookDir}/worksheets/sheet${i + 1}.xml` : `worksheets/sheet${i + 1}.xml`,
      ) ??
      findEntry(`xl/worksheets/sheet${i + 1}.xml`)

    if (!sheetEntry) continue
    const lowerTarget = sheetEntry.name.toLowerCase()
    if (lowerTarget.includes('/chartsheets/') || lowerTarget.includes('/dialogsheets/')) {
      continue
    }

    const sheetXml = await readEntryUtf8(sheetEntry)
    const grid = parseWorksheetXml(sheetXml, sharedStrings)
    sheets.push({ name: def.name, grid })
  }

  if (sheets.length === 0) {
    throw new Error('工作簿中未找到可读取的工作表')
  }

  return {
    fileName,
    fileSize: u8.byteLength,
    sheets,
  }
}

export function decodeTextBuffer(buffer: ArrayBuffer | Uint8Array): string {
  const u8 = toUint8Array(buffer)
  if (u8.byteLength === 0) return ''

  if (u8.byteLength >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) {
    const payload = u8.subarray(3)
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(payload)
    } catch {
      return new TextDecoder('utf-8').decode(payload)
    }
  }

  if (u8.byteLength >= 2 && u8[0] === 0xff && u8[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(u8.subarray(2))
  }

  if (u8.byteLength >= 2 && u8[0] === 0xfe && u8[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(u8.subarray(2))
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(u8)
  } catch {
    try {
      return new TextDecoder('gb18030').decode(u8)
    } catch {
      return new TextDecoder('utf-8').decode(u8)
    }
  }
}

function detectDelimiter(text: string): ',' | '\t' | ';' {
  let inQuotes = false
  let tabs = 0
  let commas = 0
  let semicolons = 0
  let sawNonWhitespace = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i++
      } else {
        inQuotes = !inQuotes
      }
      sawNonWhitespace = true
      continue
    }

    if (!inQuotes && (ch === '\n' || ch === '\r')) {
      if (sawNonWhitespace) break
      tabs = 0
      commas = 0
      semicolons = 0
      continue
    }

    if (!inQuotes) {
      if (ch === '\t') {
        tabs++
        sawNonWhitespace = true
      } else if (ch === ',') {
        commas++
        sawNonWhitespace = true
      } else if (ch === ';') {
        semicolons++
        sawNonWhitespace = true
      } else if (ch !== ' ') {
        sawNonWhitespace = true
      }
    }
  }

  if (tabs > 0 && tabs >= commas && tabs >= semicolons) return '\t'
  if (commas > 0 && commas >= semicolons) return ','
  if (semicolons > 0) return ';'
  return ','
}

function toCsvCellValue(raw: string, quoted: boolean): CellValue {
  if (quoted) return raw
  const trimmed = raw.trim()
  if (!trimmed) return ''

  if (PlainCsvNumberPattern.test(trimmed)) {
    const digitCount = trimmed.replace(/[-.]/g, '').length
    if (digitCount <= 15) {
      const num = Number(trimmed)
      if (Number.isFinite(num)) {
        return Object.is(num, -0) ? 0 : num
      }
    }
  }

  return raw
}

export function parseDelimitedText(
  text: string,
  delimiter?: ',' | '\t' | ';',
): CellValue[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  if (!source) return []

  const sep = delimiter ?? detectDelimiter(source)
  const rawRows: CellValue[][] = []
  let currentRow: CellValue[] = []
  let currentField = ''
  let fieldQuoted = false
  let inQuotes = false
  let atFieldStart = true

  for (let i = 0; i < source.length; i++) {
    const ch = source[i]

    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          currentField += '"'
          i++
        } else {
          inQuotes = false
        }
      } else if (ch === '\r') {
        if (source[i + 1] === '\n') i++
        currentField += '\n'
      } else {
        currentField += ch
      }
      continue
    }

    if (atFieldStart && ch === '"') {
      inQuotes = true
      fieldQuoted = true
      atFieldStart = false
      continue
    }

    if (ch === sep) {
      currentRow.push(toCsvCellValue(currentField, fieldQuoted))
      currentField = ''
      fieldQuoted = false
      atFieldStart = true
      continue
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && source[i + 1] === '\n') i++
      currentRow.push(toCsvCellValue(currentField, fieldQuoted))
      rawRows.push(currentRow)
      currentRow = []
      currentField = ''
      fieldQuoted = false
      atFieldStart = true
      continue
    }

    currentField += ch
    atFieldStart = false
  }

  if (currentField !== '' || fieldQuoted || currentRow.length > 0) {
    currentRow.push(toCsvCellValue(currentField, fieldQuoted))
    rawRows.push(currentRow)
  }

  while (rawRows.length > 0) {
    const lastRow = rawRows[rawRows.length - 1]
    const allEmpty = lastRow.every(cell => cell === '' || (typeof cell === 'string' && cell.trim() === ''))
    if (allEmpty) {
      rawRows.pop()
    } else {
      break
    }
  }

  if (rawRows.length === 0) return []

  let maxNonEmptyCol = -1
  for (const row of rawRows) {
    for (let c = row.length - 1; c >= 0; c--) {
      const val = row[c]
      if (val !== '' && !(typeof val === 'string' && val.trim() === '')) {
        if (c > maxNonEmptyCol) maxNonEmptyCol = c
        break
      }
    }
  }

  if (maxNonEmptyCol < 0) return []

  const colCount = maxNonEmptyCol + 1
  return rawRows.map(row => {
    if (row.length === colCount) return row
    if (row.length > colCount) return row.slice(0, colCount)
    const padded = row.slice()
    while (padded.length < colCount) padded.push('')
    return padded
  })
}

function deriveSheetNameFromFileName(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/, '')
  const withoutExt = base.replace(/\.[^.]+$/, '').trim()
  return withoutExt || 'Sheet1'
}

export async function parseSpreadsheetBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string,
): Promise<ParsedWorkbook> {
  const u8 = toUint8Array(buffer)
  const trimmedName = fileName.trim() || 'Workbook.xlsx'
  const lower = trimmedName.toLowerCase()

  if (lower.endsWith('.xls')) {
    throw new Error('暂不支持旧版二进制 .xls 格式，请在 Excel/WPS 中另存为 .xlsx 或 .csv 后重试')
  }

  if (lower.endsWith('.xlsx') || lower.endsWith('.xlsm')) {
    return parseXlsxWorkbook(u8, trimmedName)
  }

  if (lower.endsWith('.tsv')) {
    const text = decodeTextBuffer(u8)
    const grid = parseDelimitedText(text, '\t')
    return {
      fileName: trimmedName,
      fileSize: u8.byteLength,
      sheets: [{ name: deriveSheetNameFromFileName(trimmedName), grid }],
    }
  }

  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = decodeTextBuffer(u8)
    const grid = parseDelimitedText(text)
    return {
      fileName: trimmedName,
      fileSize: u8.byteLength,
      sheets: [{ name: deriveSheetNameFromFileName(trimmedName), grid }],
    }
  }

  throw new Error(`不支持的表格文件格式：${trimmedName}（支持 .xlsx、.xlsm、.csv、.tsv）`)
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedWorkbook> {
  const buffer = await file.arrayBuffer()
  return parseSpreadsheetBuffer(buffer, file.name)
}

export function encodeColumnLetter(colIndex: number): string {
  const n = Math.trunc(colIndex)
  if (!Number.isFinite(colIndex) || n < 0) return ''
  let result = ''
  let current = n
  while (current >= 0) {
    result = String.fromCharCode(65 + (current % 26)) + result
    current = Math.floor(current / 26) - 1
  }
  return result
}

export function decodeColumnLetter(letters: string): number {
  const clean = letters.trim().replace(/\$/g, '').toUpperCase()
  if (!clean || !/^[A-Z]+$/.test(clean)) return -1
  let index = 0
  for (let i = 0; i < clean.length; i++) {
    index = index * 26 + (clean.charCodeAt(i) - 64)
  }
  return index - 1
}

export function cellToString(value: CellValue | undefined | null): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : ''
  }
  return value.trim()
}

export function cellToNumber(value: CellValue | undefined | null): number | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  const trimmed = value.trim()
  if (!trimmed) return null

  const normalized = CommaFormattedNumberPattern.test(trimmed)
    ? trimmed.replace(/,/g, '')
    : trimmed

  if (!PlainParseableNumberPattern.test(normalized)) {
    return null
  }

  const num = Number(normalized)
  return Number.isFinite(num) ? (Object.is(num, -0) ? 0 : num) : null
}

function tryExpandRefDesRangeToken(token: string): string[] | null {
  const match = RefDesRangeTokenPattern.exec(token)
  if (!match) return null

  const leftPrefix = match[1]
  const startDigits = match[2]
  const rightPrefix = match[3]
  const endDigits = match[4]

  if (rightPrefix !== undefined && rightPrefix.toUpperCase() !== leftPrefix.toUpperCase()) {
    return null
  }

  const start = Number.parseInt(startDigits, 10)
  const end = Number.parseInt(endDigits, 10)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 500) {
    return null
  }

  const preserveZeroPad = startDigits.length > 1 && startDigits.startsWith('0')
  const padWidth = preserveZeroPad ? startDigits.length : 0

  const expanded: string[] = []
  for (let num = start; num <= end; num++) {
    const suffix = padWidth > 0 ? String(num).padStart(padWidth, '0') : String(num)
    expanded.push(`${leftPrefix}${suffix}`)
  }
  return expanded
}

export function splitRefDesignators(raw: string, options?: SplitRefDesOptions): string[] {
  if (!raw) return []
  const expandRanges = options?.expandRanges ?? true

  const source = expandRanges
    ? raw.replace(SpacedRefDesRangePattern, (full, lead: string, left: string, op: string, right: string) => {
        const candidate = `${left}${op}${right}`
        return tryExpandRefDesRangeToken(candidate) ? `${lead}${candidate}` : full
      })
    : raw

  const rawTokens = source.split(/[\s,，;；、]+/)
  const result: string[] = []

  for (const rawToken of rawTokens) {
    const token = rawToken.trim()
    if (!token) continue
    if (expandRanges) {
      const expanded = tryExpandRefDesRangeToken(token)
      if (expanded) {
        for (const item of expanded) result.push(item)
        continue
      }
    }
    result.push(token)
  }

  return result
}

export function compareRefDes(a: string, b: string): number {
  const left = a.trim()
  const right = b.trim()
  if (left === right) return 0

  const chunksA = left.match(/\d+|\D+/g) ?? []
  const chunksB = right.match(/\d+|\D+/g) ?? []
  const len = Math.min(chunksA.length, chunksB.length)

  for (let i = 0; i < len; i++) {
    const ca = chunksA[i]
    const cb = chunksB[i]
    const aIsDigits = ca.charCodeAt(0) >= 48 && ca.charCodeAt(0) <= 57
    const bIsDigits = cb.charCodeAt(0) >= 48 && cb.charCodeAt(0) <= 57

    if (aIsDigits && bIsDigits) {
      const na = ca.replace(/^0+/, '') || '0'
      const nb = cb.replace(/^0+/, '') || '0'
      if (na.length !== nb.length) return na.length - nb.length
      if (na !== nb) return na < nb ? -1 : 1
      if (ca.length !== cb.length) return ca.length - cb.length
    } else {
      const ua = ca.toUpperCase()
      const ub = cb.toUpperCase()
      if (ua !== ub) return ua < ub ? -1 : 1
    }
  }

  if (chunksA.length !== chunksB.length) {
    return chunksA.length - chunksB.length
  }

  return left < right ? -1 : 1
}

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return ''
  const str = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : value
  if (!str) return ''
  if (
    str.includes(',') ||
    str.includes('"') ||
    str.includes('\n') ||
    str.includes('\r') ||
    str !== str.trim()
  ) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export function buildCsvContent(
  headers: readonly string[],
  rows: readonly (readonly (string | number | null | undefined)[])[],
): string {
  const lines: string[] = [headers.map(escapeCsvCell).join(',')]
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','))
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = 'text/csv;charset=utf-8',
): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 1000)
}
