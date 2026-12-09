import {
  buildCsvContent,
  cellToNumber,
  cellToString,
  compareRefDes,
  downloadTextFile,
  parseSpreadsheetBuffer,
  parseSpreadsheetFile,
  splitRefDesignators,
  type CellValue,
  type ParsedSheet,
  type ParsedWorkbook,
} from './spreadsheet.ts'

export type BomColumnRole =
  | 'no'
  | 'pn'
  | 'name'
  | 'en'
  | 'spec'
  | 'ver'
  | 'brand'
  | 'mpn'
  | 'qty'
  | 'unit'
  | 'desig'
  | 'sub'
  | 'level'
  | 'remark'

export type BomColumnMap = Partial<Record<BomColumnRole, number>>

export type BomHeaderInfo = {
  row: number
  colmap: BomColumnMap
  score: number
}

export type BomItem = {
  row: number
  no: string
  level: string
  sub: string
  subFlag: boolean
  pn: string
  name: string
  en: string
  spec: string
  ver: string
  brand: string
  mpn: string
  qty: number
  unit: string
  desig: string[]
  remark: string
}

export type CompareKeyField = 'pn' | 'mpn' | 'name'
export type CompareKeyMode = 'auto' | CompareKeyField

export type CompareKeyPresence = Record<CompareKeyField, boolean>

export type BomStats = {
  rows: number
  keys: number
  desigs: number
  mainQty: number
  subQty: number
}

export type BomFieldPresence = {
  pn: boolean
  name: boolean
  en: boolean
  spec: boolean
  ver: boolean
  brand: boolean
  mpn: boolean
  qty: boolean
  unit: boolean
  desig: boolean
  level: boolean
  remark: boolean
}

export type BomModel = {
  items: BomItem[]
  main: BomItem[]
  sub: BomItem[]
  keyField: CompareKeyField
  stats: BomStats
  fields: BomFieldPresence
}

export type CompareBomOptions = {
  ignoreCase?: boolean
}

export type RowDiffKind = 'onlyA' | 'onlyB' | 'changed'

export type RowDiffGroup = {
  key: string
  displayKey: string
  kind: RowDiffKind
  sub: string
  subFlag: boolean
  aOnly: BomItem[]
  bOnly: BomItem[]
  changedFields: BomColumnRole[]
}

export type DesigDiffKind = 'new' | 'missing' | 'changed'

export type DesigDiffEntry = {
  desig: string
  kind: DesigDiffKind
  a: BomItem | null
  b: BomItem | null
  keysA: string[]
  keysB: string[]
}

export type QtyDiffKind = 'new' | 'del' | 'qty'

export type QtyDiffEntry = {
  key: string
  label: string
  name: string
  spec: string
  pn: string
  mpn: string
  brand: string
  unit: string
  a: number
  b: number
  delta: number
  kind: QtyDiffKind
  desigsA: string[]
  desigsB: string[]
  addedDesigs: string[]
  removedDesigs: string[]
}

export type MaterialAdjustmentEntry = {
  key: string
  label: string
  name: string
  spec: string
  pn: string
  mpn: string
  unit: string
  qtyA: number
  qtyB: number
  delta: number
  addedDesigs: string[]
  removedDesigs: string[]
}

export type AlternateChangeEntry = {
  side: 'onlyA' | 'onlyB'
  key: string
  pn: string
  mpn: string
  name: string
  spec: string
  brand: string
  sub: string
}

export type BomCompareResult = {
  keyField: CompareKeyField
  keyLabel: string
  sameFormat: boolean
  shared: BomColumnRole[]
  rowDiff: RowDiffGroup[]
  desigDiff: DesigDiffEntry[]
  qtyDiff: QtyDiffEntry[]
  refAdjustments: MaterialAdjustmentEntry[]
  alternateChanges: AlternateChangeEntry[]
  orderDiffers: boolean
  splitA: string[]
  splitB: string[]
  statsA: BomStats
  statsB: BomStats
}

export type ScoredBomSheet = {
  name: string
  grid: CellValue[][]
  header: BomHeaderInfo | null
}

export type LoadedBomWorkbook = {
  fileName: string
  fileSize: number
  sheets: ScoredBomSheet[]
  defaultSheetIndex: number
}

export const COMPARE_KEY_LABELS: Record<CompareKeyField, string> = {
  pn: '内部料号',
  mpn: '厂商料号',
  name: '名称',
}

export const BOM_ROLE_LABELS: Record<BomColumnRole, string> = {
  no: '序号',
  pn: '内部料号',
  name: '名称',
  en: '英文名称',
  spec: '规格描述',
  ver: '版本',
  brand: '厂商品牌',
  mpn: '厂商料号',
  qty: '用量',
  unit: '单位',
  desig: '位号',
  sub: '替代关系',
  level: '装配层级',
  remark: '备注',
}

type RoleMatchSpec = {
  exact: readonly string[]
  has: readonly string[]
  skip: readonly string[]
  weight: number
}

const ROLE_ORDER: readonly BomColumnRole[] = [
  'no',
  'pn',
  'mpn',
  'desig',
  'qty',
  'name',
  'en',
  'spec',
  'ver',
  'brand',
  'unit',
  'sub',
  'level',
  'remark',
]

const ROLE_SPECS: Record<BomColumnRole, RoleMatchSpec> = {
  no: {
    exact: ['序号', '行号', '项次', 'No.', 'NO.', 'No', 'NO', 'Item', 'Line #', 'Item No.', 'Item#'],
    has: ['序号', '行号', '项次', 'Item No'],
    skip: [],
    weight: 0,
  },
  pn: {
    exact: [
      '料号',
      '物料编号',
      '物料编码',
      '编码',
      '内部料号',
      '物料号',
      '组件料号',
      'Material Code',
      'Material No.',
      'Material No',
      'Item Code',
      'Part Code',
    ],
    has: ['料号', '物料编号', '物料编码', '编码', 'Material Code', 'Item Code', 'Part Code'],
    skip: [
      '厂商',
      '供应商',
      '原厂',
      '制造商',
      '品牌',
      '替代',
      '物料分类',
      'Manufacturer',
      'Mfr',
      'Mfg',
      'Vendor',
      'Supplier',
      'Brand',
    ],
    weight: 2,
  },
  name: {
    exact: [
      '中文名称',
      '名称',
      '物料名称',
      '品名',
      '元件名称',
      'Name',
      'Comment',
      'Part Name',
      'Material Name',
      'Value',
    ],
    has: ['中文名称', '物料名称', '元件名称', '品名', '名称', 'Name', 'Comment'],
    skip: ['厂商', '供应商', '原厂', '制造商', '英', 'Vendor', 'Manufacturer', 'Mfr', 'Mfg', 'File', 'Sheet', 'Project', 'Company'],
    weight: 1,
  },
  en: {
    exact: ['英文名称', '英文名', 'English Name', 'English Description'],
    has: ['英文名称', '英文名', 'English Name'],
    skip: [],
    weight: 1,
  },
  spec: {
    exact: [
      '规格',
      '描述',
      '规格型号',
      '物料描述',
      '规格描述',
      'Spec',
      'Spec.',
      'Specification',
      'Specifications',
      'Description',
      'Desc',
      'Desc.',
    ],
    has: ['规格', '描述', 'Spec', 'Specification', 'Description'],
    skip: ['物料分类', 'Category', '英文'],
    weight: 1,
  },
  ver: {
    exact: ['版本', '版本号', 'Version', 'Rev.', 'Rev', 'Revision'],
    has: ['版本', 'Version', 'Revision', 'Rev.'],
    skip: [],
    weight: 1,
  },
  brand: {
    exact: [
      '厂商品牌',
      '品牌',
      '制造商',
      '原厂',
      '原厂品牌',
      '生产厂家',
      'Vendor',
      'Manufacturer',
      'Mfr',
      'Mfr.',
      'Mfg',
      'Mfg.',
      'Brand',
    ],
    has: ['厂商品牌', '品牌', '制造商', '生产厂家', 'Vendor', 'Manufacturer', 'Mfr', 'Brand'],
    skip: ['料号', '型号', '编码', '编号', 'P/N', 'PN', 'Part', 'MPN', 'Code', 'No'],
    weight: 1,
  },
  mpn: {
    exact: [
      '厂商料号',
      '厂商型号',
      '供应商料号',
      '原厂料号',
      '原厂型号',
      '制造商料号',
      'MPN',
      'M.P.N.',
      'Part No.',
      'PartNo',
      'Part Number',
      'Manufacturer P/N',
      'Manufacturer Part Number',
      'Manufacturer Part No.',
      'Mfg Part No.',
      'Mfg P/N',
      'Mfr P/N',
      'Mfr. P/N',
      'Mfr Part Number',
    ],
    has: [
      '厂商料号',
      '厂商型号',
      '供应商料号',
      '原厂料号',
      '原厂型号',
      '制造商料号',
      '品牌料号',
      'MPN',
      'Part No',
      'Part Number',
      'Mfr P/N',
      'Mfg P/N',
      'Mfg Part',
      'Mfr Part',
      'Mfr. Part',
      'Mfg. Part',
      'Manufacturer P/N',
      'Manufacturer Part',
      'Supplier Part',
    ],
    skip: [],
    weight: 2,
  },
  qty: {
    exact: ['用量', '数量', '单机用量', '标准用量', 'Qty', 'QTY', 'Qty.', 'Qnty', 'Quantity', 'Usage', 'Useage', 'Count'],
    has: ['用量', '数量', 'Qty', 'Qnty', 'Quantit', 'Usage', 'Useage', 'Count'],
    skip: ['位号数', '包装', '最小'],
    weight: 2,
  },
  unit: {
    exact: ['单位', '计量单位', '基本单位', 'Unit', 'Units', 'UOM'],
    has: ['单位', 'Unit', 'UOM'],
    skip: ['单价', 'Price'],
    weight: 0,
  },
  desig: {
    exact: [
      '位号',
      '参考设计',
      '位置号',
      '元件位号',
      '插件位置',
      '贴片位置',
      'RefDes',
      'Ref',
      'Ref.',
      'Reference',
      'Reference Designator',
      'Reference Designators',
      'Designator',
      'Designators',
      'Refs',
      'Location',
    ],
    has: ['位号', '参考设计', '位置号', 'RefDes', 'Designator', 'Reference'],
    skip: ['位号数', '数量', 'Count'],
    weight: 2,
  },
  sub: {
    exact: ['替代关系', '替代', '替代料', '是否替代', '主替代', '主/替', 'Alternate', 'Substitute', 'Sub', 'Alt', 'Alt.'],
    has: ['替代', '主/替', 'Alternate', 'Substitut'],
    skip: ['料号', '编码', '型号'],
    weight: 0,
  },
  level: {
    exact: ['装配层级', '层级', '等级', '阶层', 'BOM层级', 'Level', 'BOM Level'],
    has: ['层级', '等级', '阶层', 'Level'],
    skip: ['湿度', 'MSL', '环保', 'RoHS'],
    weight: 0,
  },
  remark: {
    exact: ['备注', '说明', '工程备注', 'BOM备注', 'Remark', 'Remarks', 'Note', 'Notes'],
    has: ['备注', '说明', 'Remark', 'Note'],
    skip: [],
    weight: 0,
  },
}

const AlternatePattern = /替代|替料|副料|备选|Alternate|Substitut|^Alt\.?$|^Sub\.?$|^2nd\b/i
const PrimaryExplicitPattern = /主料|主力|主件|Primary|Main/i

function normalizeHeaderCell(value: CellValue | undefined): string {
  return cellToString(value).replace(/\s+/g, ' ').trim()
}

function isExactRoleMatch(role: BomColumnRole, normalizedText: string): boolean {
  if (!normalizedText) return false
  const upper = normalizedText.toUpperCase()
  return ROLE_SPECS[role].exact.some(candidate => candidate.toUpperCase() === upper)
}

function isFuzzyRoleMatch(role: BomColumnRole, normalizedText: string): boolean {
  if (!normalizedText) return false
  if (isExactRoleMatch(role, normalizedText)) return true
  const spec = ROLE_SPECS[role]
  const upper = normalizedText.toUpperCase()
  if (spec.skip.some(skipWord => upper.includes(skipWord.toUpperCase()))) {
    return false
  }
  return spec.has.some(keyword => upper.includes(keyword.toUpperCase()))
}

export function cleanBomNumber(value: number): number {
  if (!Number.isFinite(value) || Math.abs(value) < 1e-12) return 0
  return Number(value.toPrecision(12))
}

export function formatBomNumber(value: number): string {
  return String(cleanBomNumber(value))
}

export function detectBomHeader(grid: readonly (readonly CellValue[])[]): BomHeaderInfo | null {
  let best: (BomHeaderInfo & { hasDesig: boolean; roleCount: number }) | null = null
  const limit = Math.min(grid.length, 60)

  for (let rowIndex = 0; rowIndex < limit; rowIndex++) {
    const row = grid[rowIndex] ?? []
    if (row.length === 0) continue

    const colmap: BomColumnMap = {}
    const usedCols = new Set<number>()
    let score = 0

    // Pass 0: exact matches across all roles first; Pass 1: fuzzy substring matches
    for (const pass of [0, 1] as const) {
      for (const role of ROLE_ORDER) {
        if (colmap[role] !== undefined) continue
        for (let colIndex = 0; colIndex < row.length; colIndex++) {
          if (usedCols.has(colIndex)) continue
          const cellText = normalizeHeaderCell(row[colIndex])
          if (!cellText) continue
          const matched =
            pass === 0 ? isExactRoleMatch(role, cellText) : isFuzzyRoleMatch(role, cellText)
          if (matched) {
            colmap[role] = colIndex
            usedCols.add(colIndex)
            score += ROLE_SPECS[role].weight
            break
          }
        }
      }
    }

    const hasPn = colmap.pn !== undefined
    const hasMpn = colmap.mpn !== undefined
    const hasDesig = colmap.desig !== undefined
    const hasQty = colmap.qty !== undefined
    const roleCount = usedCols.size

    if (!(hasPn || hasMpn) || !(hasDesig || hasQty)) {
      continue
    }

    if (
      !best ||
      score > best.score ||
      (score === best.score && hasDesig && !best.hasDesig) ||
      (score === best.score && hasDesig === best.hasDesig && roleCount > best.roleCount)
    ) {
      best = { row: rowIndex, colmap, score, hasDesig, roleCount }
    }
  }

  if (!best) return null
  return {
    row: best.row,
    colmap: best.colmap,
    score: best.score,
  }
}

export function parseBomItems(
  grid: readonly (readonly CellValue[])[],
  header: BomHeaderInfo,
): BomItem[] {
  const { colmap } = header
  const hasCol = (role: BomColumnRole): boolean => colmap[role] !== undefined
  const getCell = (row: readonly CellValue[], role: BomColumnRole): CellValue | undefined => {
    const colIndex = colmap[role]
    return colIndex === undefined ? undefined : row[colIndex]
  }

  const drafts: Omit<BomItem, 'subFlag'>[] = []

  for (let i = header.row + 1; i < grid.length; i++) {
    const row = grid[i] ?? []
    const no = cellToString(getCell(row, 'no'))
    const level = cellToString(getCell(row, 'level'))
    const sub = cellToString(getCell(row, 'sub'))
    const pn = cellToString(getCell(row, 'pn'))
    const name = cellToString(getCell(row, 'name'))
    const en = cellToString(getCell(row, 'en'))
    const spec = cellToString(getCell(row, 'spec'))
    const ver = cellToString(getCell(row, 'ver'))
    const brand = cellToString(getCell(row, 'brand'))
    const mpn = cellToString(getCell(row, 'mpn'))
    const qty = cellToNumber(getCell(row, 'qty')) ?? 0
    const unit = cellToString(getCell(row, 'unit'))
    const desig = splitRefDesignators(cellToString(getCell(row, 'desig')))
    const remark = cellToString(getCell(row, 'remark'))

    const idCount = [pn, mpn, name, en, spec].filter(val => val !== '').length
    if (idCount === 0 || (desig.length === 0 && idCount < 2)) {
      continue
    }

    drafts.push({
      row: i + 1,
      no,
      level,
      sub,
      pn,
      name,
      en,
      spec,
      ver,
      brand,
      mpn,
      qty: cleanBomNumber(qty),
      unit,
      desig,
      remark,
    })
  }

  const hasPopulatedNoCol = hasCol('no') && drafts.some(item => item.no !== '')

  return drafts.map(item => {
    const explicitSub = hasCol('sub') && AlternatePattern.test(item.sub)
    const explicitPrimary =
      hasCol('sub') && PrimaryExplicitPattern.test(item.sub) && !explicitSub
    const inferredNoAlt =
      !explicitPrimary &&
      hasPopulatedNoCol &&
      item.no === '' &&
      (item.pn !== '' || item.mpn !== '')

    return {
      ...item,
      subFlag: explicitSub || inferredNoAlt,
    }
  })
}

export function getBomItemKey(item: BomItem, keyField: CompareKeyField): string {
  if (keyField === 'name') {
    return (item.name || item.en).trim()
  }
  return item[keyField].trim()
}

export function detectCompareKeyPresence(items: readonly BomItem[]): CompareKeyPresence {
  if (items.length === 0) {
    return { pn: false, mpn: false, name: false }
  }
  const total = items.length
  const ratio = (field: CompareKeyField): boolean =>
    items.filter(item => getBomItemKey(item, field) !== '').length / total >= 0.5

  return {
    pn: ratio('pn'),
    mpn: ratio('mpn'),
    name: ratio('name'),
  }
}

export function chooseCompareKey(
  itemsA: readonly BomItem[],
  itemsB: readonly BomItem[],
  manual: CompareKeyMode = 'auto',
): CompareKeyField {
  if (manual === 'pn' || manual === 'mpn' || manual === 'name') {
    return manual
  }
  const presA = detectCompareKeyPresence(itemsA)
  const presB = detectCompareKeyPresence(itemsB)
  if (presA.pn && presB.pn) return 'pn'
  if (presA.mpn && presB.mpn) return 'mpn'
  return 'name'
}

export function resolveCompareKeySelection(
  itemsA: readonly BomItem[],
  itemsB: readonly BomItem[],
  manual: CompareKeyMode = 'auto',
): { keyField: CompareKeyField; fallbackNote: string | null } {
  if (manual === 'auto') {
    return { keyField: chooseCompareKey(itemsA, itemsB, 'auto'), fallbackNote: null }
  }
  const presA = detectCompareKeyPresence(itemsA)
  const presB = detectCompareKeyPresence(itemsB)
  if (!presA[manual] || !presB[manual]) {
    const fallback = chooseCompareKey(itemsA, itemsB, 'auto')
    if (fallback !== manual) {
      return {
        keyField: fallback,
        fallbackNote: `所选比对键“${COMPARE_KEY_LABELS[manual]}”在某侧有效占比不足，已自动回退为“${COMPARE_KEY_LABELS[fallback]}”`,
      }
    }
  }
  return { keyField: manual, fallbackNote: null }
}

export function buildBomModel(
  items: readonly BomItem[],
  keyField: CompareKeyField,
  header?: BomHeaderInfo | null,
): BomModel {
  const copy = items.slice()
  const main = copy.filter(item => !item.subFlag)
  const sub = copy.filter(item => item.subFlag)

  const uniqueKeys = new Set<string>()
  const uniqueDesigs = new Set<string>()
  for (const item of copy) {
    const k = getBomItemKey(item, keyField)
    if (k !== '') uniqueKeys.add(k)
    for (const d of item.desig) {
      uniqueDesigs.add(d)
    }
  }

  const total = copy.length || 1
  const hasStringField = (getter: (item: BomItem) => string): boolean =>
    copy.length > 0 && copy.filter(item => getter(item).trim() !== '').length >= total / 2

  const hasQtyField =
    header?.colmap.qty !== undefined
      ? copy.length > 0
      : copy.length > 0 && copy.filter(item => item.qty !== 0).length >= total / 2

  const hasDesigField =
    header?.colmap.desig !== undefined
      ? copy.some(item => item.desig.length > 0)
      : copy.filter(item => item.desig.length > 0).length > 0

  return {
    items: copy,
    main,
    sub,
    keyField,
    stats: {
      rows: copy.length,
      keys: uniqueKeys.size,
      desigs: uniqueDesigs.size,
      mainQty: cleanBomNumber(main.reduce((sum, item) => sum + item.qty, 0)),
      subQty: cleanBomNumber(sub.reduce((sum, item) => sum + item.qty, 0)),
    },
    fields: {
      pn: hasStringField(it => it.pn),
      name: hasStringField(it => it.name || it.en),
      en: hasStringField(it => it.en),
      spec: hasStringField(it => it.spec),
      ver: hasStringField(it => it.ver),
      brand: hasStringField(it => it.brand),
      mpn: hasStringField(it => it.mpn),
      qty: hasQtyField,
      unit: hasStringField(it => it.unit),
      desig: hasDesigField,
      level: hasStringField(it => it.level),
      remark: hasStringField(it => it.remark),
    },
  }
}

const SAME_FORMAT_POOL: readonly BomColumnRole[] = [
  'pn',
  'level',
  'name',
  'en',
  'spec',
  'ver',
  'brand',
  'mpn',
  'qty',
  'unit',
  'desig',
  'remark',
]

const CROSS_FORMAT_POOL: readonly BomColumnRole[] = [
  'level',
  'spec',
  'ver',
  'brand',
  'mpn',
  'qty',
  'unit',
  'desig',
  'remark',
]

function serializeRoleValue(
  item: BomItem,
  role: BomColumnRole,
  fold: (raw: string) => string,
): string {
  switch (role) {
    case 'qty':
      return formatBomNumber(item.qty)
    case 'desig':
      return item.desig
        .map(d => fold(d))
        .sort(compareRefDes)
        .join(' ')
    case 'name':
      return fold(item.name || item.en)
    case 'no':
      return fold(item.no)
    case 'pn':
      return fold(item.pn)
    case 'en':
      return fold(item.en)
    case 'spec':
      return fold(item.spec)
    case 'ver':
      return fold(item.ver)
    case 'brand':
      return fold(item.brand)
    case 'mpn':
      return fold(item.mpn)
    case 'unit':
      return fold(item.unit)
    case 'sub':
      return fold(item.sub)
    case 'level':
      return fold(item.level)
    case 'remark':
      return fold(item.remark)
  }
}

function hasModelField(model: BomModel, role: BomColumnRole): boolean {
  switch (role) {
    case 'pn':
      return model.fields.pn
    case 'name':
      return model.fields.name
    case 'en':
      return model.fields.en
    case 'spec':
      return model.fields.spec
    case 'ver':
      return model.fields.ver
    case 'brand':
      return model.fields.brand
    case 'mpn':
      return model.fields.mpn
    case 'qty':
      return model.fields.qty
    case 'unit':
      return model.fields.unit
    case 'desig':
      return model.fields.desig
    case 'level':
      return model.fields.level
    case 'remark':
      return model.fields.remark
    default:
      return false
  }
}

export function compareBomModels(
  modelA: BomModel,
  modelB: BomModel,
  options: CompareBomOptions = {},
): BomCompareResult {
  const ignoreCase = Boolean(options.ignoreCase)
  const fold = (raw: string): string => {
    const trimmed = raw.trim()
    return ignoreCase ? trimmed.toUpperCase() : trimmed
  }

  const keyField = modelA.keyField
  const sameFormat = modelA.fields.pn === modelB.fields.pn
  const candidatePool = sameFormat ? SAME_FORMAT_POOL : CROSS_FORMAT_POOL

  const shared: BomColumnRole[] = []
  for (const role of candidatePool) {
    if (hasModelField(modelA, role) && hasModelField(modelB, role) && !shared.includes(role)) {
      shared.push(role)
    }
  }

  const sharedWithoutDesig = shared.filter(role => role !== 'desig')
  const buildRecordSignature = (item: BomItem): string => {
    const parts: string[] = [item.subFlag ? '1' : '0']
    for (const role of sharedWithoutDesig) {
      parts.push(serializeRoleValue(item, role, fold))
    }
    parts.push(serializeRoleValue(item, 'desig', fold))
    return parts.join('\u0001')
  }

  // 1. Row-level multiset diff grouped by compareKey
  const groups = new Map<string, { key: string; displayKey: string; a: BomItem[]; b: BomItem[] }>()
  const addGroupItem = (side: 'a' | 'b', item: BomItem) => {
    const rawKey = getBomItemKey(item, keyField)
    const foldedKey = fold(rawKey)
    let group = groups.get(foldedKey)
    if (!group) {
      group = { key: foldedKey, displayKey: rawKey || foldedKey, a: [], b: [] }
      groups.set(foldedKey, group)
    } else if (!group.displayKey && rawKey) {
      group.displayKey = rawKey
    }
    group[side].push(item)
  }

  for (const item of modelA.items) addGroupItem('a', item)
  for (const item of modelB.items) addGroupItem('b', item)

  const rowDiff: RowDiffGroup[] = []
  const alternateChanges: AlternateChangeEntry[] = []

  for (const group of groups.values()) {
    const countSigs = (list: readonly BomItem[]): Map<string, number> => {
      const counts = new Map<string, number>()
      for (const item of list) {
        const sig = buildRecordSignature(item)
        counts.set(sig, (counts.get(sig) ?? 0) + 1)
      }
      return counts
    }

    const poolA = countSigs(group.a)
    const poolB = countSigs(group.b)
    const takenA = new Map<string, number>()
    const takenB = new Map<string, number>()
    const aOnly: BomItem[] = []
    const bOnly: BomItem[] = []

    for (const item of group.a) {
      const sig = buildRecordSignature(item)
      const used = takenA.get(sig) ?? 0
      if (used < (poolB.get(sig) ?? 0)) {
        takenA.set(sig, used + 1)
      } else {
        aOnly.push(item)
      }
    }

    for (const item of group.b) {
      const sig = buildRecordSignature(item)
      const used = takenB.get(sig) ?? 0
      if (used < (poolA.get(sig) ?? 0)) {
        takenB.set(sig, used + 1)
      } else {
        bOnly.push(item)
      }
    }

    if (aOnly.length > 0 || bOnly.length > 0) {
      const kind: RowDiffKind =
        aOnly.length > 0 && bOnly.length === 0
          ? 'onlyA'
          : aOnly.length === 0 && bOnly.length > 0
            ? 'onlyB'
            : 'changed'

      const changedFields: BomColumnRole[] = []
      if (kind === 'changed') {
        const checkRoles: readonly BomColumnRole[] = shared.includes('desig')
          ? shared
          : [...shared, 'desig']
        for (const role of checkRoles) {
          const valsA = new Set(aOnly.map(it => serializeRoleValue(it, role, fold)))
          const valsB = new Set(bOnly.map(it => serializeRoleValue(it, role, fold)))
          const sameVals =
            valsA.size === valsB.size && [...valsA].every(v => valsB.has(v))
          if (!sameVals) {
            changedFields.push(role)
          }
        }
      }

      const sample = aOnly[0] ?? bOnly[0]
      rowDiff.push({
        key: group.key,
        displayKey: group.displayKey || group.key,
        kind,
        sub: sample ? sample.sub : '',
        subFlag: sample ? sample.subFlag : false,
        aOnly,
        bOnly,
        changedFields,
      })

      for (const altItem of aOnly) {
        if (altItem.subFlag) {
          alternateChanges.push({
            side: 'onlyA',
            key: group.displayKey || group.key,
            pn: altItem.pn,
            mpn: altItem.mpn,
            name: altItem.name || altItem.en,
            spec: altItem.spec,
            brand: altItem.brand,
            sub: altItem.sub || '替代料',
          })
        }
      }
      for (const altItem of bOnly) {
        if (altItem.subFlag) {
          alternateChanges.push({
            side: 'onlyB',
            key: group.displayKey || group.key,
            pn: altItem.pn,
            mpn: altItem.mpn,
            name: altItem.name || altItem.en,
            spec: altItem.spec,
            brand: altItem.brand,
            sub: altItem.sub || '替代料',
          })
        }
      }
    }
  }

  // 2. RefDes ownership diff
  type DesigBucket = {
    displayDesig: string
    foldedKeys: Set<string>
    displayKeys: string[]
    info: BomItem
  }

  const buildDesigMap = (model: BomModel): Map<string, DesigBucket> => {
    const map = new Map<string, DesigBucket>()
    // Map primary rows first so alternate rows repeating parent RefDes do not cause false swap diffs
    for (const item of model.main) {
      const rawKey = getBomItemKey(item, keyField)
      const foldedKey = fold(rawKey)
      for (const rawDesig of item.desig) {
        const foldedDesig = fold(rawDesig)
        let bucket = map.get(foldedDesig)
        if (!bucket) {
          bucket = {
            displayDesig: rawDesig,
            foldedKeys: new Set([foldedKey]),
            displayKeys: rawKey ? [rawKey] : [foldedKey],
            info: item,
          }
          map.set(foldedDesig, bucket)
        } else if (!bucket.foldedKeys.has(foldedKey)) {
          bucket.foldedKeys.add(foldedKey)
          bucket.displayKeys.push(rawKey || foldedKey)
        }
      }
    }
    for (const item of model.sub) {
      const rawKey = getBomItemKey(item, keyField)
      const foldedKey = fold(rawKey)
      for (const rawDesig of item.desig) {
        const foldedDesig = fold(rawDesig)
        if (!map.has(foldedDesig)) {
          map.set(foldedDesig, {
            displayDesig: rawDesig,
            foldedKeys: new Set([foldedKey]),
            displayKeys: rawKey ? [rawKey] : [foldedKey],
            info: item,
          })
        }
      }
    }
    return map
  }

  const desigMapA = buildDesigMap(modelA)
  const desigMapB = buildDesigMap(modelB)
  const allFoldedDesigs = new Set<string>([...desigMapA.keys(), ...desigMapB.keys()])
  const desigDiff: DesigDiffEntry[] = []

  for (const foldedDesig of allFoldedDesigs) {
    const sideA = desigMapA.get(foldedDesig)
    const sideB = desigMapB.get(foldedDesig)
    const sigA = sideA ? [...sideA.foldedKeys].sort().join('\u0001') : null
    const sigB = sideB ? [...sideB.foldedKeys].sort().join('\u0001') : null

    if (sigA !== sigB) {
      const kind: DesigDiffKind = !sideA ? 'new' : !sideB ? 'missing' : 'changed'
      desigDiff.push({
        desig: (sideB ?? sideA)?.displayDesig ?? foldedDesig,
        kind,
        a: sideA ? sideA.info : null,
        b: sideB ? sideB.info : null,
        keysA: sideA ? sideA.displayKeys.slice() : [],
        keysB: sideB ? sideB.displayKeys.slice() : [],
      })
    }
  }

  desigDiff.sort((left, right) => compareRefDes(left.desig, right.desig))

  // 3. Primary material quantity diff + RefDes adjustment tracking
  type PrimaryAgg = {
    key: string
    label: string
    qty: number
    rows: number
    name: string
    spec: string
    pn: string
    mpn: string
    brand: string
    unit: string
    desigMap: Map<string, string>
  }

  const aggregatePrimary = (model: BomModel): Map<string, PrimaryAgg> => {
    const agg = new Map<string, PrimaryAgg>()
    for (const item of model.main) {
      const rawKey = getBomItemKey(item, keyField)
      const foldedKey = fold(rawKey)
      let entry = agg.get(foldedKey)
      if (!entry) {
        entry = {
          key: foldedKey,
          label: rawKey || foldedKey,
          qty: 0,
          rows: 0,
          name: item.name || item.en,
          spec: item.spec,
          pn: item.pn,
          mpn: item.mpn,
          brand: item.brand,
          unit: item.unit,
          desigMap: new Map<string, string>(),
        }
        agg.set(foldedKey, entry)
      } else {
        if (!entry.name && (item.name || item.en)) entry.name = item.name || item.en
        if (!entry.spec && item.spec) entry.spec = item.spec
        if (!entry.pn && item.pn) entry.pn = item.pn
        if (!entry.mpn && item.mpn) entry.mpn = item.mpn
        if (!entry.brand && item.brand) entry.brand = item.brand
        if (!entry.unit && item.unit) entry.unit = item.unit
      }
      entry.qty = cleanBomNumber(entry.qty + item.qty)
      entry.rows += 1
      for (const d of item.desig) {
        const fd = fold(d)
        if (!entry.desigMap.has(fd)) {
          entry.desigMap.set(fd, d)
        }
      }
    }
    return agg
  }

  const primaryA = aggregatePrimary(modelA)
  const primaryB = aggregatePrimary(modelB)
  const allPrimaryKeys = new Set<string>([...primaryA.keys(), ...primaryB.keys()])

  const qtyDiff: QtyDiffEntry[] = []
  const refAdjustments: MaterialAdjustmentEntry[] = []

  for (const k of allPrimaryKeys) {
    const a = primaryA.get(k)
    const b = primaryB.get(k)
    const qtyA = a ? a.qty : 0
    const qtyB = b ? b.qty : 0
    const delta = cleanBomNumber(qtyB - qtyA)
    const ref = b ?? a
    if (!ref) continue

    const desigsA = a ? [...a.desigMap.values()].sort(compareRefDes) : []
    const desigsB = b ? [...b.desigMap.values()].sort(compareRefDes) : []

    const addedDesigs: string[] = []
    const removedDesigs: string[] = []
    if (a && b) {
      for (const [fd, display] of b.desigMap) {
        if (!a.desigMap.has(fd)) addedDesigs.push(display)
      }
      for (const [fd, display] of a.desigMap) {
        if (!b.desigMap.has(fd)) removedDesigs.push(display)
      }
      addedDesigs.sort(compareRefDes)
      removedDesigs.sort(compareRefDes)
    }

    if (qtyA !== qtyB) {
      const kind: QtyDiffKind = !a ? 'new' : !b ? 'del' : 'qty'
      qtyDiff.push({
        key: k,
        label: ref.label || k,
        name: b?.name || a?.name || '',
        spec: b?.spec || a?.spec || '',
        pn: b?.pn || a?.pn || '',
        mpn: b?.mpn || a?.mpn || '',
        brand: b?.brand || a?.brand || '',
        unit: b?.unit || a?.unit || '',
        a: qtyA,
        b: qtyB,
        delta,
        kind,
        desigsA,
        desigsB,
        addedDesigs: !a ? desigsB : addedDesigs,
        removedDesigs: !b ? desigsA : removedDesigs,
      })
    }

    if (a && b && (qtyA !== qtyB || addedDesigs.length > 0 || removedDesigs.length > 0)) {
      refAdjustments.push({
        key: k,
        label: b.label || a.label || k,
        name: b.name || a.name || '',
        spec: b.spec || a.spec || '',
        pn: b.pn || a.pn || '',
        mpn: b.mpn || a.mpn || '',
        unit: b.unit || a.unit || '',
        qtyA,
        qtyB,
        delta,
        addedDesigs,
        removedDesigs,
      })
    }
  }

  const kindRank: Record<QtyDiffKind, number> = { new: 0, del: 1, qty: 2 }
  qtyDiff.sort((x, y) => {
    if (kindRank[x.kind] !== kindRank[y.kind]) {
      return kindRank[x.kind] - kindRank[y.kind]
    }
    return compareRefDes(x.label, y.label)
  })

  refAdjustments.sort((x, y) => compareRefDes(x.label, y.label))

  // Order & split-row detection
  const sequenceOf = (model: BomModel): string =>
    model.items
      .map(item => `${fold(getBomItemKey(item, keyField))}\u0002${item.subFlag ? 1 : 0}`)
      .join('\n')

  const orderDiffers = sequenceOf(modelA) !== sequenceOf(modelB)
  const collectSplits = (agg: Map<string, PrimaryAgg>): string[] =>
    [...agg.values()]
      .filter(entry => entry.rows > 1)
      .map(entry => entry.label || entry.key)
      .sort(compareRefDes)

  return {
    keyField,
    keyLabel: COMPARE_KEY_LABELS[keyField],
    sameFormat,
    shared,
    rowDiff,
    desigDiff,
    qtyDiff,
    refAdjustments,
    alternateChanges,
    orderDiffers,
    splitA: collectSplits(primaryA),
    splitB: collectSplits(primaryB),
    statsA: modelA.stats,
    statsB: modelB.stats,
  }
}

function describeMaterialBrief(parts: {
  name?: string
  spec?: string
  pn?: string
  mpn?: string
  keyField: CompareKeyField
}): string {
  const tokens: string[] = []
  if (parts.keyField !== 'pn' && parts.pn) tokens.push(`料号:${parts.pn}`)
  if (parts.keyField !== 'mpn' && parts.mpn) tokens.push(`MPN:${parts.mpn}`)
  if (parts.name) tokens.push(parts.name)
  if (parts.spec && parts.spec !== parts.name) tokens.push(parts.spec)
  return tokens.length > 0 ? tokens.join(' / ') : '无规格描述'
}

function describeBomItemForSwap(item: BomItem, keyField: CompareKeyField): string {
  const keyVal = getBomItemKey(item, keyField) || item.pn || item.mpn || item.name || '未知物料'
  const extra: string[] = []
  if (keyField !== 'mpn' && item.mpn && item.mpn !== keyVal) extra.push(item.mpn)
  if (item.spec) extra.push(item.spec)
  else if (item.name && item.name !== keyVal) extra.push(item.name)
  return extra.length > 0 ? `${keyVal}（${extra.join(' · ')}）` : keyVal
}

export function generateEcnSummary(
  result: BomCompareResult,
  fileNameA: string,
  fileNameB: string,
): string {
  const labelA = fileNameA.trim() || '文件 A（基准 BOM）'
  const labelB = fileNameB.trim() || '文件 B（新版 BOM）'
  const newMaterials = result.qtyDiff.filter(item => item.kind === 'new')
  const deletedMaterials = result.qtyDiff.filter(item => item.kind === 'del')
  const adjustments = result.refAdjustments
  const swappedRefs = result.desigDiff.filter(item => item.kind === 'changed')

  const sharedLabels =
    result.shared.length > 0
      ? result.shared.map(role => BOM_ROLE_LABELS[role]).join('、')
      : '仅主键与位号'

  const lines: string[] = [
    '【ECN 工程变更 BOM 比对摘要】',
    `基准文件 (A)：${labelA}`,
    `新版文件 (B)：${labelB}`,
    `比对主键：${result.keyLabel}（共有比对字段：${sharedLabels}${!result.sameFormat ? '；跨格式已自动忽略名称列差异' : ''}）`,
    `规模统计：物料行 ${result.statsA.rows} → ${result.statsB.rows} 行 | 唯一${result.keyLabel} ${result.statsA.keys} → ${result.statsB.keys} 种 | 位号总数 ${result.statsA.desigs} → ${result.statsB.desigs} 个 | 主料总用量 ${formatBomNumber(result.statsA.mainQty)} → ${formatBomNumber(result.statsB.mainQty)}`,
    `变更汇总：新增主料 ${newMaterials.length} 项 | 删除主料 ${deletedMaterials.length} 项 | 用量/位号调整 ${adjustments.length} 项 | 同位号换料 ${swappedRefs.length} 处 | 行级差异 ${result.rowDiff.length} 组`,
  ]

  const isIdentical =
    result.rowDiff.length === 0 &&
    result.desigDiff.length === 0 &&
    result.qtyDiff.length === 0

  if (isIdentical) {
    lines.push('核对结论：两份 BOM 的物料内容、位号归属及主料用量完全一致，无工程物料变更。')
  }

  lines.push('')
  lines.push(`1) 新增物料清单（共 ${newMaterials.length} 项）`)
  if (newMaterials.length === 0) {
    lines.push('   - （无）')
  } else {
    newMaterials.forEach((item, idx) => {
      const desc = describeMaterialBrief({
        name: item.name,
        spec: item.spec,
        pn: item.pn,
        mpn: item.mpn,
        keyField: result.keyField,
      })
      const unitSuffix = item.unit ? ` ${item.unit}` : ''
      const refText = item.desigsB.length > 0 ? item.desigsB.join(', ') : '无位号'
      lines.push(
        `   ${idx + 1}. ${item.label} | ${desc} | 用量：${formatBomNumber(item.b)}${unitSuffix} | 位号：${refText}`,
      )
    })
  }

  lines.push('')
  lines.push(`2) 删除物料清单（共 ${deletedMaterials.length} 项）`)
  if (deletedMaterials.length === 0) {
    lines.push('   - （无）')
  } else {
    deletedMaterials.forEach((item, idx) => {
      const desc = describeMaterialBrief({
        name: item.name,
        spec: item.spec,
        pn: item.pn,
        mpn: item.mpn,
        keyField: result.keyField,
      })
      const unitSuffix = item.unit ? ` ${item.unit}` : ''
      const refText = item.desigsA.length > 0 ? item.desigsA.join(', ') : '无位号'
      lines.push(
        `   ${idx + 1}. ${item.label} | ${desc} | 原用量：${formatBomNumber(item.a)}${unitSuffix} | 原位号：${refText}`,
      )
    })
  }

  lines.push('')
  lines.push(`3) 用量及位号增减调整明细（共 ${adjustments.length} 项）`)
  if (adjustments.length === 0) {
    lines.push('   - （无）')
  } else {
    adjustments.forEach((item, idx) => {
      const desc = describeMaterialBrief({
        name: item.name,
        spec: item.spec,
        pn: item.pn,
        mpn: item.mpn,
        keyField: result.keyField,
      })
      const deltaStr =
        item.delta > 0
          ? `+${formatBomNumber(item.delta)}`
          : item.delta < 0
            ? formatBomNumber(item.delta)
            : '0'
      const unitSuffix = item.unit ? ` ${item.unit}` : ''
      const details: string[] = [
        `用量 ${formatBomNumber(item.qtyA)} → ${formatBomNumber(item.qtyB)}${unitSuffix}（${deltaStr}）`,
      ]
      if (item.addedDesigs.length > 0) {
        details.push(`新增位号 [${item.addedDesigs.join(', ')}]`)
      }
      if (item.removedDesigs.length > 0) {
        details.push(`移除位号 [${item.removedDesigs.join(', ')}]`)
      }
      lines.push(`   ${idx + 1}. ${item.label}（${desc}）：${details.join('，')}`)
    })
  }

  lines.push('')
  lines.push(`4) 同位号换料明细（共 ${swappedRefs.length} 处）`)
  if (swappedRefs.length === 0) {
    lines.push('   - （无）')
  } else {
    swappedRefs.forEach((entry, idx) => {
      const fromStr = entry.a
        ? describeBomItemForSwap(entry.a, result.keyField)
        : entry.keysA.join(', ') || '（无）'
      const toStr = entry.b
        ? describeBomItemForSwap(entry.b, result.keyField)
        : entry.keysB.join(', ') || '（无）'
      lines.push(`   ${idx + 1}. ${entry.desig}: ${fromStr} → ${toStr}`)
    })
  }

  if (result.alternateChanges.length > 0) {
    lines.push('')
    lines.push(`5) 替代料行变更补充（共 ${result.alternateChanges.length} 条）`)
    result.alternateChanges.forEach((alt, idx) => {
      const tag = alt.side === 'onlyB' ? '新增替代行' : '移除替代行'
      const idText = [alt.pn, alt.mpn, alt.brand, alt.spec || alt.name]
        .filter(Boolean)
        .join(' / ')
      lines.push(`   ${idx + 1}. [${tag}] ${alt.key}：${idText || alt.sub}`)
    })
  }

  return `${lines.join('\n')}\n`
}

export function buildCompareDiffCsv(result: BomCompareResult): string {
  const headers = [
    '差异维度',
    '变更类型',
    `主键/位号（${result.keyLabel}）`,
    '文件A归属/原值',
    '文件B归属/新值',
    '数量/差值',
    '主替属性',
    '内部料号',
    '厂商料号',
    '名称',
    '规格描述',
    '厂商品牌',
    '版本',
    '单位',
    '位号明细/说明',
    '备注',
  ]

  const rows: (string | number)[][] = []

  // 1. Row diffs
  for (const group of result.rowDiff) {
    const groupTypeLabel =
      group.kind === 'onlyA'
        ? 'A 独有行'
        : group.kind === 'onlyB'
          ? 'B 独有行'
          : '字段变更/拆行'

    for (const item of group.aOnly) {
      rows.push([
        '行差异',
        `${groupTypeLabel}（仅文件 A）`,
        group.displayKey,
        getBomItemKey(item, result.keyField),
        '',
        cleanBomNumber(item.qty),
        item.subFlag ? item.sub || '替代料' : '主料',
        item.pn,
        item.mpn,
        item.name || item.en,
        item.spec,
        item.brand,
        item.ver,
        item.unit,
        item.desig.join(' '),
        item.remark,
      ])
    }

    for (const item of group.bOnly) {
      rows.push([
        '行差异',
        `${groupTypeLabel}（仅文件 B）`,
        group.displayKey,
        '',
        getBomItemKey(item, result.keyField),
        cleanBomNumber(item.qty),
        item.subFlag ? item.sub || '替代料' : '主料',
        item.pn,
        item.mpn,
        item.name || item.en,
        item.spec,
        item.brand,
        item.ver,
        item.unit,
        item.desig.join(' '),
        item.remark,
      ])
    }
  }

  // 2. RefDes diffs
  for (const d of result.desigDiff) {
    const kindText =
      d.kind === 'new' ? 'B 新增位号' : d.kind === 'missing' ? 'B 缺失位号' : '位号归属变更'
    const aText = d.a
      ? `${getBomItemKey(d.a, result.keyField)} ${d.a.name || d.a.en || d.a.spec}`.trim()
      : '（A 无此位号）'
    const bText = d.b
      ? `${getBomItemKey(d.b, result.keyField)} ${d.b.name || d.b.en || d.b.spec}`.trim()
      : '（B 无此位号）'
    const refItem = d.b ?? d.a

    rows.push([
      '位号差异',
      kindText,
      d.desig,
      aText,
      bText,
      '',
      refItem?.subFlag ? refItem.sub || '替代料' : '主料',
      d.b?.pn || d.a?.pn || '',
      d.b?.mpn || d.a?.mpn || '',
      d.b?.name || d.b?.en || d.a?.name || d.a?.en || '',
      d.b?.spec || d.a?.spec || '',
      d.b?.brand || d.a?.brand || '',
      d.b?.ver || d.a?.ver || '',
      d.b?.unit || d.a?.unit || '',
      d.desig,
      d.b?.remark || d.a?.remark || '',
    ])
  }

  // 3. Primary quantity diffs
  for (const q of result.qtyDiff) {
    const kindText =
      q.kind === 'new' ? 'B 新增主料' : q.kind === 'del' ? 'B 已删主料' : '主料数量变化'
    const deltaText = q.delta > 0 ? `+${formatBomNumber(q.delta)}` : formatBomNumber(q.delta)
    const refNoteParts: string[] = []
    if (q.kind === 'new' && q.desigsB.length > 0) {
      refNoteParts.push(`新增位号: ${q.desigsB.join(' ')}`)
    } else if (q.kind === 'del' && q.desigsA.length > 0) {
      refNoteParts.push(`原位号: ${q.desigsA.join(' ')}`)
    } else {
      if (q.addedDesigs.length > 0) refNoteParts.push(`+${q.addedDesigs.join(' ')}`)
      if (q.removedDesigs.length > 0) refNoteParts.push(`-${q.removedDesigs.join(' ')}`)
    }

    rows.push([
      '用量变化',
      kindText,
      q.label,
      cleanBomNumber(q.a),
      cleanBomNumber(q.b),
      deltaText,
      '主料汇总',
      q.pn,
      q.mpn,
      q.name,
      q.spec,
      q.brand,
      '',
      q.unit,
      refNoteParts.join('；'),
      '',
    ])
  }

  return buildCsvContent(headers, rows)
}

function scoreParsedWorkbook(workbook: ParsedWorkbook): LoadedBomWorkbook {
  const scored: ScoredBomSheet[] = workbook.sheets.map((sheet: ParsedSheet) => ({
    name: sheet.name,
    grid: sheet.grid,
    header: detectBomHeader(sheet.grid),
  }))

  let bestIndex = -1
  for (let i = 0; i < scored.length; i++) {
    const header = scored[i].header
    if (!header) continue
    if (bestIndex < 0 || header.score > (scored[bestIndex].header?.score ?? -1)) {
      bestIndex = i
    }
  }

  if (bestIndex < 0) {
    throw new Error('未在任何工作表中识别到有效的 BOM 表头（需包含“料号/厂商料号”与“位号/用量”列）')
  }

  return {
    fileName: workbook.fileName,
    fileSize: workbook.fileSize,
    sheets: scored,
    defaultSheetIndex: bestIndex,
  }
}

export async function loadBomWorkbookFromBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string,
): Promise<LoadedBomWorkbook> {
  const workbook = await parseSpreadsheetBuffer(buffer, fileName)
  return scoreParsedWorkbook(workbook)
}

export async function loadBomWorkbookFromFile(file: File): Promise<LoadedBomWorkbook> {
  const workbook = await parseSpreadsheetFile(file)
  return scoreParsedWorkbook(workbook)
}

export function downloadCompareDiffCsvFile(
  result: BomCompareResult,
  fileNameA: string,
  fileNameB: string,
): void {
  const stem = (raw: string, fallback: string): string =>
    raw.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim() || fallback
  const safeName = `BOM差异对比_${stem(fileNameA, 'A')}_vs_${stem(fileNameB, 'B')}.csv`.replace(
    /[<>:"/\\|?*]+/g,
    '_',
  )
  const csv = buildCompareDiffCsv(result)
  downloadTextFile(safeName, csv, 'text/csv;charset=utf-8')
}

export function downloadEcnSummaryFile(
  summaryText: string,
  fileNameA: string,
  fileNameB: string,
): void {
  const stem = (raw: string, fallback: string): string =>
    raw.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim() || fallback
  const safeName = `ECN变更摘要_${stem(fileNameA, 'A')}_vs_${stem(fileNameB, 'B')}.txt`.replace(
    /[<>:"/\\|?*]+/g,
    '_',
  )
  downloadTextFile(safeName, summaryText, 'text/plain;charset=utf-8')
}
