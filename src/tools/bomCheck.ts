import {
  buildCsvContent,
  cellToNumber,
  cellToString,
  compareRefDes,
  downloadTextFile,
  encodeColumnLetter,
  parseSpreadsheetBuffer,
  parseSpreadsheetFile,
  splitRefDesignators,
} from './spreadsheet.ts'
import type { CellValue, ParsedWorkbook } from './spreadsheet.ts'

export const ALL_SHEETS_VALUE = '__ALL__'

export type BomRowStatus = 'ok' | 'bad' | 'warn'

export type BomCheckHeader = {
  headerRow: number
  cRef: number
  cQty: number
  cSeq: number
  cPn: number
  cName: number
  cSpec: number
  cMpn: number
  cAlt: number
  cRemark: number
  totalRows: number
}

export type BomColumnBinding = {
  key: 'seq' | 'pn' | 'name' | 'spec' | 'mpn' | 'qty' | 'ref' | 'alt' | 'remark'
  label: string
  required: boolean
  colIndex: number
  colLetter: string
  headerTitle: string
}

export type BomSheetMeta = {
  sheet: string
  headerRow: number
  excelHeaderRow: number
  dataStartExcelRow: number
  scannedRowCount: number
  validRowCount: number
  altRowCount: number
  dnpRowCount: number
  columns: BomColumnBinding[]
}

export type BomCheckRow = {
  sheet: string
  excelRow: number
  seq: string
  pn: string
  name: string
  spec: string
  mpn: string
  altText: string
  remark: string
  qty: number | null
  refs: string[]
  uniqueRefCount: number
  status: BomRowStatus
  diff: string
  isAlt: boolean
  isDnp: boolean
  group: number
  refKey: string
}

export type BomRefDuplicateOccurrence = {
  excelRow: number
  seq: string
  pn: string
  mpn: string
  name: string
  refCount: number
  isAlt: boolean
}

export type BomRefDuplicate = {
  sheet: string
  ref: string
  count: number
  occurrences: BomRefDuplicateOccurrence[]
}

export type BomFieldDuplicateOccurrence = {
  excelRow: number
  seq: string
  pn: string
  name: string
  qty: number | null
  refCount: number
  isAlt: boolean
  isDnp: boolean
  group: number
  refs: string[]
}

export type BomFieldDuplicate = {
  sheet: string
  field: string
  mpn: string
  groupCount: number
  count: number
  reason: string
  occurrences: BomFieldDuplicateOccurrence[]
}

export type BomSanityWarningKind = 'category_mismatch' | 'package_conflict'

export type BomSanityWarning = {
  sheet: string
  excelRow: number
  seq: string
  pn: string
  mpn: string
  name: string
  spec: string
  kind: BomSanityWarningKind
  message: string
  refs: string[]
}

export type BomSheetCheckResult = {
  meta: BomSheetMeta
  rows: BomCheckRow[]
  dups: BomRefDuplicate[]
  fieldDups: BomFieldDuplicate[]
  sanityWarnings: BomSanityWarning[]
}

export type BomCheckSummary = {
  totalRows: number
  okRows: number
  badRows: number
  warnRows: number
  dupRefCount: number
  fieldDupCount: number
  sanityWarningCount: number
  issueTotalCount: number
}

export type BomCheckReport = {
  fileName: string
  requestedSheet: string
  effectiveSheet: string
  isMultiSheet: boolean
  hasValidBomSheet: boolean
  noticeMessage: string | null
  errorMessage: string | null
  skippedSheets: string[]
  metas: BomSheetMeta[]
  rows: BomCheckRow[]
  dups: BomRefDuplicate[]
  fieldDups: BomFieldDuplicate[]
  sanityWarnings: BomSanityWarning[]
  problemRefs: string[]
  summary: BomCheckSummary
}

type HeaderRole = BomColumnBinding['key']

const HEADER_SCAN_MAX_ROWS = 45

const PlaceholderCellPattern = /^(?:\/+|-+|—+|~+|n\/a|na|none|null|tbd|无|空|\*)$/i
const RefPlaceholderOnlyPattern = /^(?:\/+|-+|—+|~+|n\/a|na|none|null|无|空)$/i

const ExplicitAltCellPattern =
  /^(?:替代料?|替料?|次选料?|备选料?|二供|三供|副料|alt(?:ernate|ernative)?|sub(?:stitute)?|second(?:\s*source)?|2nd(?:\s*source)?|是|y|yes)$/i
const ExplicitPrimaryCellPattern =
  /^(?:主料?|首选|一供|main|primary|1st|否|n|no|0|无|\/+|-+)$/i
const InlineAltMarkerPattern =
  /(?<![不非禁无])(?:替代料|替料|二供|次选料)|(?<!\bno\s)(?<!\bnon[-\s])\b(?:alternate|alternative|substitute|second\s*source)\b/i

const ChineseDnpPattern = /(?:不贴装?|空贴|不上件|不焊接|不安装|免贴|预留不贴)/
const EnglishDnpTokenPattern =
  /(?:^|[\s,，;；/()（）【】[\]-])(?:DNP|DNS|N\/C|NM|DO\s*NOT\s*POPULATE|DO\s*NOT\s*STUFF|NOT\s*MOUNT(?:ED)?|NO\s*MOUNT)(?=$|[\s,，;；/()（）【】[\]-])/i
const StandaloneNcTokenPattern =
  /(?:^|[\s,，;；/()（）【】[\]-])NC(?=$|[\s,，;；/()（）【】[\]-])/i
const PureDnpCellPattern =
  /^(?:NC|N\/C|DNP|DNS|NM|不贴装?|空贴|不上件)$/i

const ImperialPackagePattern =
  /(?<![0-9])(01005|0201|0402|0603|0805|1206|1210|2010|2512)(?![0-9])/g

const RefPrefixRPattern = /^R(?:N|P|T|V)?\d/i
const RefPrefixCPattern = /^C\d/i
const RefPrefixLOrFbPattern = /^(?:L|FB)\d/i

export async function loadBomWorkbookFile(file: File): Promise<ParsedWorkbook> {
  return parseSpreadsheetFile(file)
}

export async function loadBomWorkbookBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string,
): Promise<ParsedWorkbook> {
  return parseSpreadsheetBuffer(buffer, fileName)
}

export function formatBomNumber(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '-'
  if (Number.isInteger(value)) return String(value)
  return String(Number(value.toPrecision(12)))
}

function normalizeHeaderCell(raw: string): { compact: string; base: string } | null {
  const collapsed = raw.replace(/\s+/g, ' ').trim()
  if (!collapsed || collapsed.length > 48) return null
  const compact = collapsed
    .toLowerCase()
    .replace(/[\s_*#：:]/g, '')
  if (!compact) return null
  const base = compact
    .replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]|【[^】]*】/g, '')
    .trim()
  return { compact, base: base || compact }
}

function scoreHeaderRole(role: HeaderRole, compact: string, base: string): number {
  switch (role) {
    case 'ref': {
      if (
        compact.includes('数量') ||
        compact.includes('个数') ||
        compact.includes('统计') ||
        compact.includes('count') ||
        compact.includes('qty')
      ) {
        return 0
      }
      if (
        base === '位号' ||
        base === '元件位号' ||
        base === '器件位号' ||
        base === '贴片位号' ||
        base === '插件位号' ||
        base === 'pcb位号' ||
        base === '原理图位号' ||
        base === '位置号' ||
        base === '元件位置' ||
        base === '安装位置' ||
        base === '参考设计' ||
        base === '参考设计符' ||
        base === '参考标号' ||
        base === 'refdes' ||
        base === 'refs' ||
        base === 'ref' ||
        base === 'reference' ||
        base === 'references' ||
        base === 'designator' ||
        base === 'designators' ||
        base === 'referencedesignator' ||
        base === 'referencedesignators' ||
        base === 'refdesignator' ||
        base === 'partreference'
      ) {
        return 3
      }
      if (
        base.includes('位号') ||
        base.includes('参考设计') ||
        base.includes('位置号') ||
        base.includes('refdes') ||
        base.includes('designator')
      ) {
        return 2
      }
      return 0
    }

    case 'qty': {
      if (
        compact.includes('位号') ||
        compact.includes('包装') ||
        compact.includes('库存') ||
        compact.includes('订单') ||
        compact.includes('采购') ||
        compact.includes('最小') ||
        compact.includes('损耗') ||
        compact.includes('备品')
      ) {
        return 0
      }
      if (
        base === '用量' ||
        base === '单机用量' ||
        base === '单板用量' ||
        base === '标准用量' ||
        base === '单位用量' ||
        base === '基本用量' ||
        base === '数量' ||
        base === '元件数量' ||
        base === '器件数量' ||
        base === '贴装数量' ||
        base === 'qty' ||
        base === 'qty.' ||
        base === "q'ty" ||
        base === 'quantity' ||
        base === 'usage'
      ) {
        return 3
      }
      if (
        base.endsWith('用量') ||
        base.startsWith('用量') ||
        base.endsWith('数量') ||
        base.startsWith('qty') ||
        base.startsWith('quantity') ||
        base === 'usage'
      ) {
        return 2
      }
      return 0
    }

    case 'seq': {
      if (
        base === '序号' ||
        base === '项次' ||
        base === '行号' ||
        base === '编号' ||
        base === 'no' ||
        base === 'no.' ||
        base === 'item' ||
        base === 'itemno' ||
        base === 'itemno.' ||
        base === 'index' ||
        base === 'sn' ||
        base === 's/n'
      ) {
        return 3
      }
      return 0
    }

    case 'mpn': {
      if (
        base === '厂商料号' ||
        base === '制造商料号' ||
        base === '原厂料号' ||
        base === '生产商料号' ||
        base === '厂家料号' ||
        base === '供应商料号' ||
        base === '厂商型号' ||
        base === '制造商型号' ||
        base === '原厂型号' ||
        base === '厂家型号' ||
        base === 'mpn' ||
        base === 'mfrp/n' ||
        base === 'mfr.p/n' ||
        base === 'mfgp/n' ||
        base === 'mfg.p/n' ||
        base === 'mfrpn' ||
        base === 'mfgpn' ||
        base === 'manufacturerp/n' ||
        base === 'manufacturerpn' ||
        base === 'manufacturerpartnumber' ||
        base === 'manufacturerpartno' ||
        base === 'manufacturerpartno.' ||
        base === 'mfrpartnumber' ||
        base === 'mfgpartnumber' ||
        base === 'partnumber' ||
        base === 'partno' ||
        base === 'partno.'
      ) {
        return 3
      }
      if (
        base === '型号' ||
        base === '器件型号' ||
        base === '元件型号' ||
        base.includes('厂商料号') ||
        base.includes('制造商料号') ||
        base.includes('原厂料号') ||
        base.includes('厂商型号') ||
        base.includes('manufacturerp') ||
        base.includes('mpn')
      ) {
        return 2
      }
      return 0
    }

    case 'pn': {
      if (
        compact.includes('厂商') ||
        compact.includes('制造商') ||
        compact.includes('原厂') ||
        compact.includes('厂家') ||
        compact.includes('供应商') ||
        compact.includes('客户') ||
        compact.includes('manufacturer') ||
        compact.includes('mfr') ||
        compact.includes('mfg')
      ) {
        return 0
      }
      if (
        base === '料号' ||
        base === '物料号' ||
        base === '物料编号' ||
        base === '物料编码' ||
        base === '内部料号' ||
        base === '公司料号' ||
        base === '主料号' ||
        base === '子件编码' ||
        base === '子件料号' ||
        base === '元件编码' ||
        base === 'erp编码' ||
        base === 'plm编码' ||
        base === 'sap编码' ||
        base === 'materialcode' ||
        base === 'materialno' ||
        base === 'materialid' ||
        base === 'itemcode' ||
        base === 'itemnumber' ||
        base === 'partcode' ||
        base === 'internalpn' ||
        base === 'internalp/n'
      ) {
        return 3
      }
      if (
        base === 'pn' ||
        base === 'p/n' ||
        base.includes('物料编') ||
        base.includes('物料号') ||
        base.endsWith('料号') ||
        base.includes('materialcode')
      ) {
        return 2
      }
      return 0
    }

    case 'name': {
      if (
        compact.includes('厂商') ||
        compact.includes('制造商') ||
        compact.includes('供应商') ||
        compact.includes('品牌') ||
        compact.includes('项目') ||
        compact.includes('客户') ||
        compact.includes('封装')
      ) {
        return 0
      }
      if (
        base === '中文名称' ||
        base === '名称' ||
        base === '物料名称' ||
        base === '品名' ||
        base === '元件名称' ||
        base === '器件名称' ||
        base === '子件名称' ||
        base === 'name' ||
        base === 'partname' ||
        base === 'materialname' ||
        base === 'itemname' ||
        base === 'comment' ||
        base === 'comments'
      ) {
        return 3
      }
      if (base.endsWith('名称') || base === '品名规格') {
        return 2
      }
      return 0
    }

    case 'spec': {
      if (
        base === '规格' ||
        base === '规格型号' ||
        base === '规格描述' ||
        base === '物料描述' ||
        base === '描述' ||
        base === '详细描述' ||
        base === '技术规格' ||
        base === '参数描述' ||
        base === 'spec' ||
        base === 'specs' ||
        base === 'specification' ||
        base === 'specifications' ||
        base === 'description' ||
        base === 'desc' ||
        base === 'partdescription' ||
        base === 'materialdescription'
      ) {
        return 3
      }
      if (
        base.includes('规格') ||
        base.includes('描述') ||
        base.includes('specification') ||
        base.includes('description')
      ) {
        return 2
      }
      return 0
    }

    case 'alt': {
      if (
        base === '替代' ||
        base === '替代料' ||
        base === '替代关系' ||
        base === '主替' ||
        base === '主/替' ||
        base === '主替关系' ||
        base === '主替标识' ||
        base === '主料/替代料' ||
        base === '是否替代' ||
        base === '是否替代料' ||
        base === '替代标识' ||
        base === 'alternate' ||
        base === 'alt' ||
        base === 'substitute' ||
        base === 'main/alt' ||
        base === 'primary/alt' ||
        base === 'secondsource'
      ) {
        return 3
      }
      if (
        base.includes('替代') ||
        base.includes('主替') ||
        base.includes('alternate') ||
        base.includes('substitute')
      ) {
        return 2
      }
      return 0
    }

    case 'remark': {
      if (
        base === '备注' ||
        base === '说明' ||
        base === '贴装说明' ||
        base === '贴片说明' ||
        base === '工程备注' ||
        base === '工艺备注' ||
        base === '不贴说明' ||
        base === 'remark' ||
        base === 'remarks' ||
        base === 'note' ||
        base === 'notes' ||
        base === 'memo' ||
        base === 'dnp'
      ) {
        return 3
      }
      if (base.includes('备注') || base.includes('remark')) {
        return 2
      }
      return 0
    }
  }
}

const ROLE_PRIORITY_ORDER: readonly HeaderRole[] = [
  'ref',
  'qty',
  'mpn',
  'pn',
  'seq',
  'name',
  'spec',
  'alt',
  'remark',
]

export function findBomCheckHeader(
  grid: readonly (readonly CellValue[])[],
): BomCheckHeader | null {
  const maxRows = Math.min(grid.length, HEADER_SCAN_MAX_ROWS)

  for (let r = 0; r < maxRows; r++) {
    const row = grid[r]
    if (!row || row.length < 2) continue

    const normalizedCols: Array<{ col: number; compact: string; base: string }> = []
    for (let c = 0; c < row.length; c++) {
      const norm = normalizeHeaderCell(cellToString(row[c]))
      if (norm) {
        normalizedCols.push({ col: c, ...norm })
      }
    }
    if (normalizedCols.length < 2) continue

    const assigned: Record<HeaderRole, number> = {
      ref: -1,
      qty: -1,
      seq: -1,
      pn: -1,
      name: -1,
      spec: -1,
      mpn: -1,
      alt: -1,
      remark: -1,
    }
    const usedCols = new Set<number>()

    for (const targetScore of [3, 2]) {
      for (const role of ROLE_PRIORITY_ORDER) {
        if (assigned[role] >= 0) continue
        for (const item of normalizedCols) {
          if (usedCols.has(item.col)) continue
          const score = scoreHeaderRole(role, item.compact, item.base)
          if (score >= targetScore) {
            assigned[role] = item.col
            usedCols.add(item.col)
            break
          }
        }
      }
    }

    if (assigned.ref >= 0 && assigned.qty >= 0 && assigned.ref !== assigned.qty) {
      return {
        headerRow: r,
        cRef: assigned.ref,
        cQty: assigned.qty,
        cSeq: assigned.seq,
        cPn: assigned.pn,
        cName: assigned.name,
        cSpec: assigned.spec,
        cMpn: assigned.mpn,
        cAlt: assigned.alt,
        cRemark: assigned.remark,
        totalRows: grid.length,
      }
    }
  }

  return null
}

function buildColumnBindings(
  header: BomCheckHeader,
  headerRowCells: readonly CellValue[],
): BomColumnBinding[] {
  const defs: Array<{ key: HeaderRole; label: string; required: boolean; colIndex: number }> = [
    { key: 'seq', label: '序号', required: false, colIndex: header.cSeq },
    { key: 'pn', label: '料号', required: false, colIndex: header.cPn },
    { key: 'name', label: '中文名称', required: false, colIndex: header.cName },
    { key: 'spec', label: '规格描述', required: false, colIndex: header.cSpec },
    { key: 'mpn', label: '厂商料号', required: false, colIndex: header.cMpn },
    { key: 'qty', label: '用量', required: true, colIndex: header.cQty },
    { key: 'ref', label: '位号', required: true, colIndex: header.cRef },
    { key: 'alt', label: '替代关系', required: false, colIndex: header.cAlt },
    { key: 'remark', label: '备注', required: false, colIndex: header.cRemark },
  ]

  return defs.map(def => ({
    key: def.key,
    label: def.label,
    required: def.required,
    colIndex: def.colIndex,
    colLetter: def.colIndex >= 0 ? encodeColumnLetter(def.colIndex) : '',
    headerTitle: def.colIndex >= 0 ? cellToString(headerRowCells[def.colIndex]) : '',
  }))
}

function isAlternateRow(params: {
  hasSeqCol: boolean
  seqRaw: string
  altRaw: string
  remark: string
  name: string
  pn: string
  mpn: string
}): boolean {
  const { hasSeqCol, seqRaw, altRaw, remark, name, pn, mpn } = params

  if (altRaw) {
    const cleanAlt = altRaw.trim()
    if (ExplicitPrimaryCellPattern.test(cleanAlt)) {
      return false
    }
    if (ExplicitAltCellPattern.test(cleanAlt) || InlineAltMarkerPattern.test(cleanAlt)) {
      return true
    }
  }

  if (seqRaw && (ExplicitAltCellPattern.test(seqRaw) || InlineAltMarkerPattern.test(seqRaw))) {
    return true
  }

  if (InlineAltMarkerPattern.test(remark) || InlineAltMarkerPattern.test(name)) {
    return true
  }

  if (hasSeqCol && seqRaw === '' && Boolean(pn || mpn)) {
    return true
  }

  return false
}

function detectDnpMarker(params: {
  remark: string
  spec: string
  name: string
  qtyCellRaw: string
}): { isDnp: boolean; qtyCellSaysDnp: boolean } {
  const { remark, spec, name, qtyCellRaw } = params
  const qtyCellSaysDnp = Boolean(qtyCellRaw && PureDnpCellPattern.test(qtyCellRaw))
  if (qtyCellSaysDnp) {
    return { isDnp: true, qtyCellSaysDnp: true }
  }

  const fields = [remark, spec, name]
  for (const text of fields) {
    if (!text) continue
    if (
      ChineseDnpPattern.test(text) ||
      EnglishDnpTokenPattern.test(text) ||
      StandaloneNcTokenPattern.test(text)
    ) {
      return { isDnp: true, qtyCellSaysDnp: false }
    }
  }

  return { isDnp: false, qtyCellSaysDnp: false }
}

function hasCapacitorDescription(text: string): boolean {
  if (/晶振|晶体|谐振器|\b(?:XTAL|CRYSTAL|ESD|TVS|DIODE|MOSFET|LDO|BUCK)\b/i.test(text)) {
    return false
  }
  const cleaned = text.replace(/(?:寄生|负载|结|输入|输出)电容/g, '')
  return /电容|\b(?:CAP|CAPS|CAPACITOR|CAPACITORS|MLCC)\b/i.test(cleaned)
}

function hasResistorDescription(text: string): boolean {
  const cleaned = text.replace(/(?:直流|串联|等效|导通|绝缘|接触|内|热)电阻/g, '')
  return /电阻|排阻|\b(?:RES|RESISTOR|RESISTORS)\b/i.test(cleaned)
}

function hasChipResistorDescription(text: string): boolean {
  const cleaned = text.replace(/(?:直流|串联|等效|导通|绝缘|接触|内|热)电阻/g, '')
  return /(?:贴片|厚膜|薄膜|合金|采样|分流|精密)电阻|排阻|\b(?:CHIP\s*RES(?:ISTOR)?|SMD\s*RES(?:ISTOR)?|RESISTOR)\b/i.test(
    cleaned,
  )
}

function hasInductorOrBeadDescription(text: string): boolean {
  return /电感|磁珠|扼流圈|\b(?:IND|INDUCTOR|INDUCTORS|BEAD|BEADS|FERRITE\s*BEAD)\b/i.test(text)
}

function extractImperialPackages(text: string): string[] {
  if (!text) return []
  const found: string[] = []
  ImperialPackagePattern.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = ImperialPackagePattern.exec(text)) !== null) {
    const pkg = match[1]
    const nextChar = text[match.index + pkg.length] ?? ''
    if (pkg === '2010' && nextChar === '年') continue
    if (!found.includes(pkg)) {
      found.push(pkg)
    }
  }
  return found
}

function checkRowSanity(row: BomCheckRow): BomSanityWarning[] {
  const warnings: BomSanityWarning[] = []
  const combined = `${row.name} ${row.spec}`.trim()

  if (row.refs.length > 0 && combined) {
    const allR = row.refs.every(ref => RefPrefixRPattern.test(ref))
    const allC = !allR && row.refs.every(ref => RefPrefixCPattern.test(ref))
    const allLOrFb = !allR && !allC && row.refs.every(ref => RefPrefixLOrFbPattern.test(ref))

    if (allR) {
      if (hasCapacitorDescription(combined) && !hasResistorDescription(combined)) {
        warnings.push({
          sheet: row.sheet,
          excelRow: row.excelRow,
          seq: row.seq,
          pn: row.pn,
          mpn: row.mpn,
          name: row.name,
          spec: row.spec,
          kind: 'category_mismatch',
          message: 'R 位号疑似挂载电容物料',
          refs: row.refs,
        })
      }
    } else if (allC) {
      if (
        (hasResistorDescription(combined) || hasInductorOrBeadDescription(combined)) &&
        !hasCapacitorDescription(combined)
      ) {
        warnings.push({
          sheet: row.sheet,
          excelRow: row.excelRow,
          seq: row.seq,
          pn: row.pn,
          mpn: row.mpn,
          name: row.name,
          spec: row.spec,
          kind: 'category_mismatch',
          message: 'C 位号疑似挂载电阻/电感物料',
          refs: row.refs,
        })
      }
    } else if (allLOrFb) {
      if (
        (hasCapacitorDescription(combined) || hasChipResistorDescription(combined)) &&
        !hasInductorOrBeadDescription(combined)
      ) {
        warnings.push({
          sheet: row.sheet,
          excelRow: row.excelRow,
          seq: row.seq,
          pn: row.pn,
          mpn: row.mpn,
          name: row.name,
          spec: row.spec,
          kind: 'category_mismatch',
          message: 'L/FB 位号疑似挂载阻容物料',
          refs: row.refs,
        })
      }
    }
  }

  if (row.name && row.spec) {
    const namePkgs = extractImperialPackages(row.name)
    const specPkgs = extractImperialPackages(row.spec)
    if (namePkgs.length === 1 && specPkgs.length >= 1) {
      const pkgA = namePkgs[0]
      if (!specPkgs.includes(pkgA)) {
        const pkgB = specPkgs[0]
        warnings.push({
          sheet: row.sheet,
          excelRow: row.excelRow,
          seq: row.seq,
          pn: row.pn,
          mpn: row.mpn,
          name: row.name,
          spec: row.spec,
          kind: 'package_conflict',
          message: `名称封装 (${pkgA}) 与规格封装 (${pkgB}) 不一致`,
          refs: row.refs,
        })
      }
    }
  }

  return warnings
}

export function checkBomSheet(
  sheetName: string,
  grid: readonly (readonly CellValue[])[],
  header: BomCheckHeader,
): BomSheetCheckResult {
  const rows: BomCheckRow[] = []
  let currentGroup = 0
  let altRowCount = 0
  let dnpRowCount = 0

  for (let r = header.headerRow + 1; r < grid.length; r++) {
    const rowCells = grid[r] ?? []
    const excelRow = r + 1

    const seqRaw = header.cSeq >= 0 ? cellToString(rowCells[header.cSeq]) : ''
    const pn = header.cPn >= 0 ? cellToString(rowCells[header.cPn]) : ''
    const name = header.cName >= 0 ? cellToString(rowCells[header.cName]) : ''
    const spec = header.cSpec >= 0 ? cellToString(rowCells[header.cSpec]) : ''
    const mpn = header.cMpn >= 0 ? cellToString(rowCells[header.cMpn]) : ''
    const altText = header.cAlt >= 0 ? cellToString(rowCells[header.cAlt]) : ''
    const remark = header.cRemark >= 0 ? cellToString(rowCells[header.cRemark]) : ''
    const qtyCellRaw = header.cQty >= 0 ? cellToString(rowCells[header.cQty]) : ''
    const qty = header.cQty >= 0 ? cellToNumber(rowCells[header.cQty]) : null
    const refRaw = header.cRef >= 0 ? cellToString(rowCells[header.cRef]) : ''

    const refs = RefPlaceholderOnlyPattern.test(refRaw) ? [] : splitRefDesignators(refRaw)

    if (refs.length === 0 && (qty === null || qty === 0) && !pn && !mpn && !name) {
      continue
    }

    const isAlt = isAlternateRow({
      hasSeqCol: header.cSeq >= 0,
      seqRaw,
      altRaw: altText,
      remark,
      name,
      pn,
      mpn,
    })

    if (!isAlt) {
      currentGroup = excelRow
    } else if (currentGroup === 0) {
      currentGroup = excelRow
    }

    if (isAlt) altRowCount++

    const { isDnp, qtyCellSaysDnp } = detectDnpMarker({
      remark,
      spec,
      name,
      qtyCellRaw,
    })
    if (isDnp) dnpRowCount++

    const normalizedUpperSet = new Set(refs.map(ref => ref.trim().toUpperCase()))
    const uniqueRefCount = normalizedUpperSet.size
    const sortedNormalizedRefs = Array.from(normalizedUpperSet).sort(compareRefDes)
    const refKey = sortedNormalizedRefs.join(' ')

    let status: BomRowStatus
    let diff = ''

    if (uniqueRefCount < refs.length) {
      status = 'bad'
      diff = `行内存在重复位号（共填 ${refs.length} 个，去重后 ${uniqueRefCount} 个）`
    } else if ((qty === 0 || (qty === null && qtyCellSaysDnp)) && refs.length > 0 && isDnp) {
      status = 'warn'
      diff = `已标记 DNP/NC/不贴：用量=${qty === null ? qtyCellRaw : '0'}，保留 ${refs.length} 个预留位号（请人工确认）`
    } else if (refs.length === 0) {
      if (qty !== null && qty > 0) {
        status = 'warn'
        diff = `无位号但用量=${formatBomNumber(qty)}（整板件/辅料请人工确认）`
      } else {
        status = 'ok'
        if (isDnp) {
          diff = '已标记 DNP/NC/不贴（用量=0，无位号）'
        } else if (isAlt) {
          diff = '替代料行（共用主料组位号）'
        }
      }
    } else if (qty === null) {
      status = 'bad'
      diff = `有 ${refs.length} 个位号但用量为空`
    } else if (Math.abs(qty - refs.length) > 1e-9) {
      status = 'bad'
      const delta = formatBomNumber(Math.abs(qty - refs.length))
      diff = `用量 ${formatBomNumber(qty)} ≠ 位号数 ${refs.length}（差 ${delta}）`
    } else if (isDnp && qty > 0) {
      status = 'warn'
      diff = `备注/规格含 DNP/NC/不贴 标记，但用量=${formatBomNumber(qty)} > 0（请确认是否误计入贴装）`
    } else {
      status = 'ok'
    }

    rows.push({
      sheet: sheetName,
      excelRow,
      seq: seqRaw || (isAlt ? '(替代料)' : ''),
      pn,
      name,
      spec,
      mpn,
      altText,
      remark,
      qty,
      refs,
      uniqueRefCount,
      status,
      diff,
      isAlt,
      isDnp,
      group: currentGroup,
      refKey,
    })
  }

  // 2. Cross-Row (and Intra-Row) Duplicate RefDes Detection
  const refMap = new Map<string, { canonical: string; rows: BomCheckRow[] }>()
  for (const row of rows) {
    for (const rawRef of row.refs) {
      const trimmed = rawRef.trim()
      if (!trimmed) continue
      const upper = trimmed.toUpperCase()
      let entry = refMap.get(upper)
      if (!entry) {
        entry = { canonical: trimmed, rows: [] }
        refMap.set(upper, entry)
      }
      entry.rows.push(row)
    }
  }

  const dups: BomRefDuplicate[] = []
  for (const entry of refMap.values()) {
    const list = entry.rows
    if (list.length < 2) continue

    const distinctExcelRows = new Set(list.map(item => item.excelRow))
    const hasIntraRowDuplicate = distinctExcelRows.size < list.length

    if (!hasIntraRowDuplicate) {
      const distinctGroups = new Set(list.map(item => item.group))
      const sameGroup = distinctGroups.size === 1
      const sameRefSet = list.every(item => item.refKey === list[0].refKey)
      if (sameGroup || sameRefSet) {
        continue
      }
    }

    dups.push({
      sheet: sheetName,
      ref: entry.canonical,
      count: list.length,
      occurrences: list.map(item => ({
        excelRow: item.excelRow,
        seq: item.seq,
        pn: item.pn,
        mpn: item.mpn,
        name: item.name,
        refCount: item.refs.length,
        isAlt: item.isAlt,
      })),
    })
  }
  dups.sort((a, b) => b.count - a.count || compareRefDes(a.ref, b.ref))

  // 3. Cross-Primary-Group Duplicate Manufacturer Part Number
  const fieldDups: BomFieldDuplicate[] = []
  if (header.cMpn >= 0) {
    const mpnMap = new Map<string, { displayMpn: string; rows: BomCheckRow[] }>()
    for (const row of rows) {
      const cleanMpn = row.mpn.trim()
      if (!cleanMpn || PlaceholderCellPattern.test(cleanMpn)) continue
      const upperMpn = cleanMpn.toUpperCase()
      let entry = mpnMap.get(upperMpn)
      if (!entry) {
        entry = { displayMpn: cleanMpn, rows: [] }
        mpnMap.set(upperMpn, entry)
      }
      entry.rows.push(row)
    }

    for (const entry of mpnMap.values()) {
      if (entry.rows.length < 2) continue
      const groups = new Set(entry.rows.map(item => item.group))
      if (groups.size <= 1) continue

      fieldDups.push({
        sheet: sheetName,
        field: '厂商料号',
        mpn: entry.displayMpn,
        groupCount: groups.size,
        count: entry.rows.length,
        reason: '同一厂商料号跨多个主料组拆行录入，建议在 PLM 中合并',
        occurrences: entry.rows.map(item => ({
          excelRow: item.excelRow,
          seq: item.seq,
          pn: item.pn,
          name: item.name,
          qty: item.qty,
          refCount: item.refs.length,
          isAlt: item.isAlt,
          isDnp: item.isDnp,
          group: item.group,
          refs: item.refs,
        })),
      })
    }
    fieldDups.sort((a, b) => b.count - a.count || a.mpn.localeCompare(b.mpn))
  }

  // 4. Hardware Category & Package Footprint Sanity Warnings
  const sanityWarnings: BomSanityWarning[] = []
  for (const row of rows) {
    const rowWarnings = checkRowSanity(row)
    for (const w of rowWarnings) {
      sanityWarnings.push(w)
    }
  }

  const headerRowCells = grid[header.headerRow] ?? []
  const scannedRowCount = Math.max(0, grid.length - (header.headerRow + 1))

  const meta: BomSheetMeta = {
    sheet: sheetName,
    headerRow: header.headerRow,
    excelHeaderRow: header.headerRow + 1,
    dataStartExcelRow: header.headerRow + 2,
    scannedRowCount,
    validRowCount: rows.length,
    altRowCount,
    dnpRowCount,
    columns: buildColumnBindings(header, headerRowCells),
  }

  return {
    meta,
    rows,
    dups,
    fieldDups,
    sanityWarnings,
  }
}

function collectProblemRefs(
  rows: readonly BomCheckRow[],
  dups: readonly BomRefDuplicate[],
  sanityWarnings: readonly BomSanityWarning[],
): string[] {
  const seen = new Map<string, string>()
  const addRef = (raw: string) => {
    const trimmed = raw.trim()
    if (!trimmed) return
    const upper = trimmed.toUpperCase()
    if (!seen.has(upper)) {
      seen.set(upper, trimmed)
    }
  }

  for (const row of rows) {
    if (row.status !== 'ok') {
      for (const ref of row.refs) addRef(ref)
    }
  }
  for (const dup of dups) {
    addRef(dup.ref)
  }
  for (const warning of sanityWarnings) {
    for (const ref of warning.refs) addRef(ref)
  }

  return Array.from(seen.values()).sort(compareRefDes)
}

export function runWorkbookBomCheck(
  workbook: ParsedWorkbook,
  selectedSheet: string = ALL_SHEETS_VALUE,
): BomCheckReport {
  const emptySummary: BomCheckSummary = {
    totalRows: 0,
    okRows: 0,
    badRows: 0,
    warnRows: 0,
    dupRefCount: 0,
    fieldDupCount: 0,
    sanityWarningCount: 0,
    issueTotalCount: 0,
  }

  const targets: Array<{ name: string; grid: readonly (readonly CellValue[])[]; header: BomCheckHeader }> = []
  let effectiveSheet = selectedSheet
  let noticeMessage: string | null = null
  const skippedSheets: string[] = []

  if (selectedSheet === ALL_SHEETS_VALUE) {
    for (const sheet of workbook.sheets) {
      const header = findBomCheckHeader(sheet.grid)
      if (header) {
        targets.push({ name: sheet.name, grid: sheet.grid, header })
      } else {
        skippedSheets.push(sheet.name)
      }
    }
  } else {
    const chosen = workbook.sheets.find(sheet => sheet.name === selectedSheet)
    const chosenHeader = chosen ? findBomCheckHeader(chosen.grid) : null

    if (chosen && chosenHeader) {
      targets.push({ name: chosen.name, grid: chosen.grid, header: chosenHeader })
      effectiveSheet = chosen.name
    } else {
      for (const candidate of workbook.sheets) {
        if (candidate.name === selectedSheet) continue
        const fallbackHeader = findBomCheckHeader(candidate.grid)
        if (fallbackHeader) {
          targets.push({ name: candidate.name, grid: candidate.grid, header: fallbackHeader })
          effectiveSheet = candidate.name
          noticeMessage = `所选 Sheet「${selectedSheet}」未识别到 BOM 表头，已自动切换到「${candidate.name}」。`
          break
        }
      }
    }
  }

  if (targets.length === 0) {
    return {
      fileName: workbook.fileName,
      requestedSheet: selectedSheet,
      effectiveSheet,
      isMultiSheet: false,
      hasValidBomSheet: false,
      noticeMessage: null,
      errorMessage:
        '所有 Sheet 中均未找到同时包含「位号」与「用量 / 数量」的表头行，请确认所选文件是否为标准 BOM 表格。',
      skippedSheets,
      metas: [],
      rows: [],
      dups: [],
      fieldDups: [],
      sanityWarnings: [],
      problemRefs: [],
      summary: emptySummary,
    }
  }

  const metas: BomSheetMeta[] = []
  const rows: BomCheckRow[] = []
  const dups: BomRefDuplicate[] = []
  const fieldDups: BomFieldDuplicate[] = []
  const sanityWarnings: BomSanityWarning[] = []

  for (const target of targets) {
    const sheetRes = checkBomSheet(target.name, target.grid, target.header)
    metas.push(sheetRes.meta)
    rows.push(...sheetRes.rows)
    dups.push(...sheetRes.dups)
    fieldDups.push(...sheetRes.fieldDups)
    sanityWarnings.push(...sheetRes.sanityWarnings)
  }

  let okRows = 0
  let badRows = 0
  let warnRows = 0
  for (const row of rows) {
    if (row.status === 'ok') okRows++
    else if (row.status === 'bad') badRows++
    else warnRows++
  }

  const problemRefs = collectProblemRefs(rows, dups, sanityWarnings)
  const summary: BomCheckSummary = {
    totalRows: rows.length,
    okRows,
    badRows,
    warnRows,
    dupRefCount: dups.length,
    fieldDupCount: fieldDups.length,
    sanityWarningCount: sanityWarnings.length,
    issueTotalCount:
      badRows + warnRows + dups.length + fieldDups.length + sanityWarnings.length,
  }

  return {
    fileName: workbook.fileName,
    requestedSheet: selectedSheet,
    effectiveSheet,
    isMultiSheet: targets.length > 1,
    hasValidBomSheet: true,
    noticeMessage,
    errorMessage: null,
    skippedSheets,
    metas,
    rows,
    dups,
    fieldDups,
    sanityWarnings,
    problemRefs,
    summary,
  }
}

export function buildBomCheckCsv(report: BomCheckReport): string {
  const headers = [
    'Sheet',
    '问题类型',
    'Excel行号',
    '序号',
    '料号',
    '厂商料号',
    '中文名称',
    '规格描述',
    '用量',
    '位号数量',
    '问题描述',
    '涉及位号',
  ]

  const csvRows: Array<Array<string | number | null | undefined>> = []

  for (const row of report.rows) {
    if (row.status === 'ok') continue
    csvRows.push([
      row.sheet,
      row.status === 'bad' ? '用量不匹配' : '需人工确认',
      row.excelRow,
      row.seq,
      row.pn,
      row.mpn,
      row.name,
      row.spec,
      row.qty === null ? '' : formatBomNumber(row.qty),
      row.refs.length,
      row.diff,
      row.refs.join(' '),
    ])
  }

  for (const dup of report.dups) {
    const rowLocs = dup.occurrences.map(item => item.excelRow).join(' / ')
    const pns = dup.occurrences.map(item => item.pn || '-').join(' / ')
    const mpns = dup.occurrences.map(item => item.mpn || '-').join(' / ')
    const names = dup.occurrences.map(item => item.name || '-').join(' / ')
    const detail = `非替代料结构异常重复 ${dup.count} 次：${dup.occurrences
      .map(item => `行${item.excelRow}(${item.pn || '?'}, ${item.refCount}个位号)`)
      .join('；')}`

    csvRows.push([
      dup.sheet,
      '异常重复位号',
      rowLocs,
      '',
      pns,
      mpns,
      names,
      '',
      '',
      dup.count,
      detail,
      dup.ref,
    ])
  }

  for (const fdup of report.fieldDups) {
    const rowLocs = fdup.occurrences.map(item => item.excelRow).join(' / ')
    const pns = fdup.occurrences.map(item => item.pn || '-').join(' / ')
    const firstName = fdup.occurrences.find(item => item.name)?.name ?? ''
    const allRefs = Array.from(new Set(fdup.occurrences.flatMap(item => item.refs))).sort(
      compareRefDes,
    )
    const detail = `${fdup.reason}（跨 ${fdup.groupCount} 个主料组、共 ${fdup.count} 行：${fdup.occurrences
      .map(item => `行${item.excelRow}(${item.pn || '?'}${item.isAlt ? ',替代料' : ''})`)
      .join('；')}）`

    csvRows.push([
      fdup.sheet,
      '重复厂商料号',
      rowLocs,
      '',
      pns,
      fdup.mpn,
      firstName,
      '',
      '',
      fdup.count,
      detail,
      allRefs.join(' '),
    ])
  }

  for (const warning of report.sanityWarnings) {
    csvRows.push([
      warning.sheet,
      warning.kind === 'category_mismatch' ? '品类防呆预警' : '封装一致性预警',
      warning.excelRow,
      warning.seq,
      warning.pn,
      warning.mpn,
      warning.name,
      warning.spec,
      '',
      warning.refs.length,
      warning.message,
      warning.refs.join(' '),
    ])
  }

  return buildCsvContent(headers, csvRows)
}

export function exportBomCheckCsv(report: BomCheckReport, sourceFileName?: string): void {
  const rawName = (sourceFileName ?? report.fileName ?? '').trim()
  const baseName = rawName.replace(/\.(?:xlsx|xlsm|xls|csv|tsv|txt)$/i, '') || 'BOM'
  const csvContent = buildBomCheckCsv(report)
  downloadTextFile(`BOM核对问题清单_${baseName}.csv`, csvContent)
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
