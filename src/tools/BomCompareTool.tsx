import { Fragment, useCallback, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent, MouseEvent } from 'react'
import {
  ArrowRightLeft,
  Check,
  Copy,
  Crosshair,
  Download,
  FileSpreadsheet,
  FileText,
  Play,
  Search,
  X,
} from 'lucide-react'
import type { ToolComponentProps } from './registry.ts'
import {
  BOM_ROLE_LABELS,
  buildBomModel,
  compareBomModels,
  detectCompareKeyPresence,
  downloadCompareDiffCsvFile,
  downloadEcnSummaryFile,
  formatBomNumber,
  generateEcnSummary,
  getBomItemKey,
  loadBomWorkbookFromFile,
  parseBomItems,
  resolveCompareKeySelection,
  type BomItem,
  type CompareKeyField,
  type CompareKeyMode,
  type DesigDiffEntry,
  type LoadedBomWorkbook,
  type QtyDiffEntry,
  type RowDiffGroup,
} from './bomCompare.ts'

type FileSide = 'A' | 'B'

type LoadedSideState = {
  workbook: LoadedBomWorkbook
  selectedSheetIndex: number
}

type ActiveTab = 'row' | 'desig' | 'qty'
type RowFilterKind = 'all' | 'a' | 'b' | 'changed'
type DesigFilterKind = 'all' | 'new' | 'missing' | 'changed'
type QtyFilterKind = 'all' | 'new' | 'del' | 'qty'

const ACCEPTED_FILE_RE = /\.(xlsx|xlsm|csv|tsv)$/i
const MAX_INLINE_REF_CHIPS = 24

function dash(value: string | undefined | null): string {
  const trimmed = (value ?? '').trim()
  return trimmed || '—'
}

type RefDesChipListProps = {
  refs: readonly string[]
  hasTargetSession: boolean
  onProbeRefs: (refs: string[]) => void
  prefixSign?: '+' | '-'
}

function RefDesChipList({
  refs,
  hasTargetSession,
  onProbeRefs,
  prefixSign,
}: RefDesChipListProps) {
  const [expanded, setExpanded] = useState(false)

  if (refs.length === 0) {
    return <span style={{ color: 'var(--muted)' }}>—</span>
  }

  const visibleRefs =
    expanded || refs.length <= MAX_INLINE_REF_CHIPS
      ? refs
      : refs.slice(0, MAX_INLINE_REF_CHIPS)
  const hiddenCount = refs.length - visibleRefs.length

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
      {visibleRefs.map(ref =>
        hasTargetSession ? (
          <button
            key={ref}
            type="button"
            className="tool-chip-btn"
            title={`点击在关联 PDF 图纸中定位 ${ref}`}
            onClick={() => onProbeRefs([ref])}
          >
            {prefixSign ?? ''}
            {ref}
          </button>
        ) : (
          <span
            key={ref}
            className="mono"
            style={{
              display: 'inline-block',
              fontSize: 11.5,
              padding: '1px 6px',
              borderRadius: 4,
              background: 'var(--surface-subtle)',
              border: '1px solid var(--border)',
            }}
          >
            {prefixSign ?? ''}
            {ref}
          </span>
        ),
      )}
      {hiddenCount > 0 && (
        <button
          type="button"
          className="tool-btn-sm"
          onClick={() => setExpanded(true)}
        >
          展开其余 {hiddenCount} 个
        </button>
      )}
      {expanded && refs.length > MAX_INLINE_REF_CHIPS && (
        <button
          type="button"
          className="tool-btn-sm"
          onClick={() => setExpanded(false)}
        >
          收起
        </button>
      )}
      {hasTargetSession && refs.length > 1 && (
        <button
          type="button"
          className="tool-btn-sm"
          title={`推送本组全部 ${refs.length} 个位号至 PDF 图纸`}
          onClick={() => onProbeRefs([...refs])}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
        >
          <Crosshair size={11} />
          <span>定位({refs.length})</span>
        </button>
      )}
    </div>
  )
}

export default function BomCompareTool({
  hasTargetSession,
  onProbeRefs,
}: ToolComponentProps) {
  const [sideA, setSideA] = useState<LoadedSideState | null>(null)
  const [sideB, setSideB] = useState<LoadedSideState | null>(null)
  const [loadingA, setLoadingA] = useState(false)
  const [loadingB, setLoadingB] = useState(false)
  const [dragOverA, setDragOverA] = useState(false)
  const [dragOverB, setDragOverB] = useState(false)
  const [errorA, setErrorA] = useState<string | null>(null)
  const [errorB, setErrorB] = useState<string | null>(null)
  const [globalError, setGlobalError] = useState<string | null>(null)

  const [keyMode, setKeyMode] = useState<CompareKeyMode>('auto')
  const [ignoreCase, setIgnoreCase] = useState(false)
  const [hasCompared, setHasCompared] = useState(false)

  const [activeTab, setActiveTab] = useState<ActiveTab>('row')
  const [rowSearch, setRowSearch] = useState('')
  const [rowFilter, setRowFilter] = useState<RowFilterKind>('all')
  const [desigSearch, setDesigSearch] = useState('')
  const [desigFilter, setDesigFilter] = useState<DesigFilterKind>('all')
  const [qtySearch, setQtySearch] = useState('')
  const [qtyFilter, setQtyFilter] = useState<QtyFilterKind>('all')

  const [showEcnPanel, setShowEcnPanel] = useState(false)
  const [ecnCopied, setEcnCopied] = useState(false)

  const inputARef = useRef<HTMLInputElement>(null)
  const inputBRef = useRef<HTMLInputElement>(null)
  const resultSectionRef = useRef<HTMLDivElement>(null)
  const copyTimerRef = useRef<number>(0)

  const parsedA = useMemo(() => {
    if (!sideA) return null
    const sheet = sideA.workbook.sheets[sideA.selectedSheetIndex]
    if (!sheet?.header) return null
    const items = parseBomItems(sheet.grid, sheet.header)
    const presence = detectCompareKeyPresence(items)
    const uniqueRefCount = new Set(items.flatMap(it => it.desig)).size
    const altRowCount = items.filter(it => it.subFlag).length
    return {
      sheet,
      header: sheet.header,
      items,
      presence,
      uniqueRefCount,
      altRowCount,
    }
  }, [sideA])

  const parsedB = useMemo(() => {
    if (!sideB) return null
    const sheet = sideB.workbook.sheets[sideB.selectedSheetIndex]
    if (!sheet?.header) return null
    const items = parseBomItems(sheet.grid, sheet.header)
    const presence = detectCompareKeyPresence(items)
    const uniqueRefCount = new Set(items.flatMap(it => it.desig)).size
    const altRowCount = items.filter(it => it.subFlag).length
    return {
      sheet,
      header: sheet.header,
      items,
      presence,
      uniqueRefCount,
      altRowCount,
    }
  }, [sideB])

  const readyToCompare = Boolean(parsedA && parsedB)

  const comparisonOutcome = useMemo(() => {
    if (!hasCompared || !parsedA || !parsedB) return null
    const resolved = resolveCompareKeySelection(parsedA.items, parsedB.items, keyMode)
    const modelA = buildBomModel(parsedA.items, resolved.keyField, parsedA.header)
    const modelB = buildBomModel(parsedB.items, resolved.keyField, parsedB.header)
    const result = compareBomModels(modelA, modelB, { ignoreCase })
    return {
      result,
      fallbackNote: resolved.fallbackNote,
    }
  }, [hasCompared, ignoreCase, keyMode, parsedA, parsedB])

  const ecnSummaryText = useMemo(() => {
    if (!comparisonOutcome) return ''
    return generateEcnSummary(
      comparisonOutcome.result,
      sideA?.workbook.fileName ?? '文件 A',
      sideB?.workbook.fileName ?? '文件 B',
    )
  }, [comparisonOutcome, sideA?.workbook.fileName, sideB?.workbook.fileName])

  const handleLoadFile = useCallback(
    async (side: FileSide, file: File) => {
      setGlobalError(null)
      const setSideError = side === 'A' ? setErrorA : setErrorB
      const setSideLoading = side === 'A' ? setLoadingA : setLoadingB
      const setSideData = side === 'A' ? setSideA : setSideB

      if (!ACCEPTED_FILE_RE.test(file.name)) {
        setSideError(`不支持的文件类型：${file.name}（请选择 .xlsx、.xlsm、.csv 或 .tsv）`)
        return
      }

      setSideError(null)
      setSideLoading(true)
      try {
        const workbook = await loadBomWorkbookFromFile(file)
        const nextState: LoadedSideState = {
          workbook,
          selectedSheetIndex: workbook.defaultSheetIndex,
        }
        setSideData(nextState)
        const otherLoaded = side === 'A' ? Boolean(sideB) : Boolean(sideA)
        if (otherLoaded) {
          setHasCompared(true)
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        setSideError(`解析失败：${msg}`)
      } finally {
        setSideLoading(false)
      }
    },
    [sideA, sideB],
  )

  const handleClearSide = (side: FileSide, event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (side === 'A') {
      setSideA(null)
      setErrorA(null)
    } else {
      setSideB(null)
      setErrorB(null)
    }
    setHasCompared(false)
    setShowEcnPanel(false)
    setGlobalError(null)
  }

  const handleSwapSides = () => {
    setSideA(sideB)
    setSideB(sideA)
    setErrorA(errorB)
    setErrorB(errorA)
  }

  const handleRunCompare = () => {
    if (!readyToCompare) return
    setGlobalError(null)
    setHasCompared(true)
    requestAnimationFrame(() => {
      resultSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  const handleCopyEcn = async () => {
    if (!ecnSummaryText) return
    try {
      await navigator.clipboard.writeText(ecnSummaryText)
      window.clearTimeout(copyTimerRef.current)
      setEcnCopied(true)
      copyTimerRef.current = window.setTimeout(() => setEcnCopied(false), 2200)
    } catch {
      setGlobalError('浏览器剪贴板写入受限，请直接全选文本框复制或点击“下载 .txt”')
    }
  }

  // Filtered tab data
  const filteredRowDiff = useMemo(() => {
    if (!comparisonOutcome) {
      return {
        groups: [] as Array<{
          group: RowDiffGroup
          aRows: BomItem[]
          bRows: BomItem[]
        }>,
        shownRows: 0,
        totalRows: 0,
      }
    }

    const q = rowSearch.trim().toLowerCase()
    const keyField = comparisonOutcome.result.keyField
    let totalRows = 0
    let shownRows = 0
    const groups: Array<{
      group: RowDiffGroup
      aRows: BomItem[]
      bRows: BomItem[]
    }> = []

    const matchesQuery = (item: BomItem, groupKey: string): boolean => {
      if (!q) return true
      const haystack = [
        groupKey,
        getBomItemKey(item, keyField),
        item.pn,
        item.mpn,
        item.name,
        item.en,
        item.spec,
        item.brand,
        item.ver,
        item.sub,
        item.remark,
        item.desig.join(' '),
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(q)
    }

    for (const group of comparisonOutcome.result.rowDiff) {
      totalRows += group.aOnly.length + group.bOnly.length

      if (rowFilter === 'changed' && group.kind !== 'changed') {
        continue
      }

      const aRows =
        rowFilter === 'b'
          ? []
          : group.aOnly.filter(item => matchesQuery(item, group.displayKey))
      const bRows =
        rowFilter === 'a'
          ? []
          : group.bOnly.filter(item => matchesQuery(item, group.displayKey))

      if (aRows.length > 0 || bRows.length > 0) {
        shownRows += aRows.length + bRows.length
        groups.push({ group, aRows, bRows })
      }
    }

    return { groups, shownRows, totalRows }
  }, [comparisonOutcome, rowFilter, rowSearch])

  const filteredDesigDiff = useMemo((): DesigDiffEntry[] => {
    if (!comparisonOutcome) return []
    const q = desigSearch.trim().toLowerCase()
    const keyField = comparisonOutcome.result.keyField

    return comparisonOutcome.result.desigDiff.filter(entry => {
      if (desigFilter !== 'all' && entry.kind !== desigFilter) return false
      if (!q) return true
      const parts = [
        entry.desig,
        ...entry.keysA,
        ...entry.keysB,
        entry.a ? getBomItemKey(entry.a, keyField) : '',
        entry.a?.pn ?? '',
        entry.a?.mpn ?? '',
        entry.a?.name ?? '',
        entry.a?.en ?? '',
        entry.a?.spec ?? '',
        entry.b ? getBomItemKey(entry.b, keyField) : '',
        entry.b?.pn ?? '',
        entry.b?.mpn ?? '',
        entry.b?.name ?? '',
        entry.b?.en ?? '',
        entry.b?.spec ?? '',
      ]
      return parts.join(' ').toLowerCase().includes(q)
    })
  }, [comparisonOutcome, desigFilter, desigSearch])

  const filteredQtyDiff = useMemo((): QtyDiffEntry[] => {
    if (!comparisonOutcome) return []
    const q = qtySearch.trim().toLowerCase()
    return comparisonOutcome.result.qtyDiff.filter(entry => {
      if (qtyFilter !== 'all' && entry.kind !== qtyFilter) return false
      if (!q) return true
      const haystack = [
        entry.label,
        entry.pn,
        entry.mpn,
        entry.name,
        entry.spec,
        entry.brand,
        entry.addedDesigs.join(' '),
        entry.removedDesigs.join(' '),
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(q)
    })
  }, [comparisonOutcome, qtyFilter, qtySearch])

  const renderDropzone = (side: FileSide) => {
    const isSideA = side === 'A'
    const loaded = isSideA ? sideA : sideB
    const parsed = isSideA ? parsedA : parsedB
    const loading = isSideA ? loadingA : loadingB
    const dragOver = isSideA ? dragOverA : dragOverB
    const errorMsg = isSideA ? errorA : errorB
    const inputRef = isSideA ? inputARef : inputBRef
    const setDragOver = isSideA ? setDragOverA : setDragOverB
    const setSideState = isSideA ? setSideA : setSideB

    const chipTitle = isSideA ? '文件 A · 基准 / 旧版 / PLM' : '文件 B · 对比 / 新版 / CAD'

    const onZoneClick = (event: MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement
      if (
        target.tagName === 'SELECT' ||
        target.tagName === 'OPTION' ||
        target.closest('button') ||
        target.closest('select')
      ) {
        return
      }
      if (!loaded) {
        inputRef.current?.click()
      }
    }

    const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0]
      if (file) {
        void handleLoadFile(side, file)
      }
      event.target.value = ''
    }

    const onDragOver = (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault()
      setDragOver(true)
    }

    const onDragLeave = () => {
      setDragOver(false)
    }

    const onDrop = (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault()
      setDragOver(false)
      const file = event.dataTransfer.files?.[0]
      if (file) {
        void handleLoadFile(side, file)
      }
    }

    const availableKeyLabels: string[] = []
    if (parsed) {
      if (parsed.presence.pn) availableKeyLabels.push('内部料号')
      if (parsed.presence.mpn) availableKeyLabels.push('厂商料号')
      if (parsed.presence.name) availableKeyLabels.push('名称')
    }

    const classNames = [
      'tool-dropzone',
      dragOver ? 'is-dragover' : '',
      loaded ? 'is-loaded' : '',
      errorMsg ? 'is-error' : '',
    ]
      .filter(Boolean)
      .join(' ')

    return (
      <div
        className={classNames}
        onClick={onZoneClick}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <span className="tool-dropzone-chip">{chipTitle}</span>
        {loaded && (
          <button
            type="button"
            className="tool-dropzone-clear"
            title={`移除文件 ${side}`}
            aria-label={`移除文件 ${side}`}
            onClick={e => handleClearSide(side, e)}
          >
            <X size={15} />
          </button>
        )}
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xlsm,.csv,.tsv"
          style={{ display: 'none' }}
          onChange={onFileChange}
        />

        {loading ? (
          <div style={{ padding: '14px 0', color: 'var(--muted)', fontSize: 13 }}>
            正在离线解析表格数据…
          </div>
        ) : loaded && parsed ? (
          <div
            style={{
              marginTop: 8,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <div style={{ fontSize: 13.5, fontWeight: 650, wordBreak: 'break-all' }}>
              {loaded.workbook.fileName}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
              {(loaded.workbook.fileSize / 1024).toFixed(1)} KB · 共 {loaded.workbook.sheets.length}{' '}
              个工作表
            </div>

            <div
              className="tool-row"
              style={{ justifyContent: 'center', width: '100%', gap: 6 }}
              onClick={e => e.stopPropagation()}
            >
              <label
                htmlFor={`bom-sheet-select-${side}`}
                style={{ fontSize: 12, color: 'var(--muted)' }}
              >
                工作表
              </label>
              <select
                id={`bom-sheet-select-${side}`}
                className="tool-select"
                style={{ maxWidth: 280 }}
                value={loaded.selectedSheetIndex}
                onChange={e => {
                  const nextIndex = Number(e.target.value)
                  setSideState(prev =>
                    prev ? { ...prev, selectedSheetIndex: nextIndex } : prev,
                  )
                }}
              >
                {loaded.workbook.sheets.map((sh, idx) => (
                  <option key={`${sh.name}-${idx}`} value={idx} disabled={!sh.header}>
                    {sh.name}
                    {sh.header ? `（表头 ${sh.header.score} 分）` : '（未识别表头）'}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="tool-btn-sm"
                onClick={() => inputRef.current?.click()}
              >
                更换文件
              </button>
            </div>

            <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.6 }}>
              已解析 <strong style={{ color: 'var(--text)' }}>{parsed.items.length}</strong> 行物料
              {parsed.altRowCount > 0 ? `（含 ${parsed.altRowCount} 行替代料）` : ''} ·{' '}
              <strong style={{ color: 'var(--text)' }}>{parsed.uniqueRefCount}</strong> 个位号
              <br />
              可用比对键：{availableKeyLabels.length > 0 ? availableKeyLabels.join(' / ') : '—'}
            </div>
          </div>
        ) : (
          <div
            style={{
              marginTop: 8,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <FileSpreadsheet size={28} style={{ color: 'var(--muted)', opacity: 0.75 }} />
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>
              拖入 BOM 表格至此处，或点击选择文件
            </div>
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
              支持 .xlsx / .xlsm / .csv / .tsv · 自动识别中英文表头
            </div>
          </div>
        )}

        {errorMsg && (
          <div
            style={{
              marginTop: 10,
              fontSize: 12,
              color: '#c81e1e',
              wordBreak: 'break-word',
            }}
          >
            {errorMsg}
          </div>
        )}
      </div>
    )
  }

  const renderPartCell = (item: BomItem | null, keyField: CompareKeyField, emptyLabel: string) => {
    if (!item) {
      return <span className="tool-tag tag-muted">{emptyLabel}</span>
    }
    const primaryKey = getBomItemKey(item, keyField)
    const subtitle = [
      keyField !== 'pn' && item.pn ? `料号: ${item.pn}` : '',
      keyField !== 'mpn' && item.mpn ? `MPN: ${item.mpn}` : '',
      item.name || item.en,
      item.spec && item.spec !== item.name ? item.spec : '',
    ]
      .filter(Boolean)
      .join(' · ')

    return (
      <div>
        <div className="mono" style={{ fontWeight: 600 }}>
          {dash(primaryKey)}
        </div>
        {subtitle && (
          <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 2 }}>{subtitle}</div>
        )}
      </div>
    )
  }

  const res = comparisonOutcome?.result ?? null
  const nRow = res?.rowDiff.length ?? 0
  const nDesig = res?.desigDiff.length ?? 0
  const nQty = res?.qtyDiff.length ?? 0
  const totalDiffCount = nRow + nDesig + nQty

  return (
    <div className="tool-page">
      <p className="tool-intro">
        拖入两份 BOM 文件（支持 <strong>.xlsx / .xlsm / .csv / .tsv</strong>），自动识别中英文表头（料号、厂商型号、位号区间、用量、替代关系），支持{' '}
        <strong>内部 PLM 模板 × EDA/CAD 导出格式跨格式直接核对</strong>，一键生成结构化{' '}
        <strong>ECN 工程变更摘要</strong>，并可将变更位号联动定位至 PDF 原理图/装配图。
      </p>

      <div className="tool-grid-2">
        {renderDropzone('A')}
        {renderDropzone('B')}
      </div>

      <div className="tool-panel">
        <div className="tool-row" style={{ justifyContent: 'space-between', gap: 12 }}>
          <div className="tool-row" style={{ gap: 12 }}>
            <button
              type="button"
              className="tool-btn-primary"
              disabled={!readyToCompare}
              onClick={handleRunCompare}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Play size={14} />
              <span>开始比对</span>
            </button>

            {(sideA || sideB) && (
              <button
                type="button"
                className="tool-btn"
                title="互换文件 A 与文件 B 的基准/新版顺序"
                onClick={handleSwapSides}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
              >
                <ArrowRightLeft size={14} />
                <span>互换 A / B</span>
              </button>
            )}

            <label
              className="tool-row"
              style={{ gap: 6, fontSize: 12.5, color: 'var(--muted)' }}
            >
              <span>比对键</span>
              <select
                className="tool-select"
                value={keyMode}
                onChange={e => setKeyMode(e.target.value as CompareKeyMode)}
              >
                <option value="auto">自动</option>
                <option value="pn">内部料号</option>
                <option value="mpn">厂商料号</option>
                <option value="name">名称</option>
              </select>
            </label>

            <label
              className="tool-row"
              style={{ gap: 6, fontSize: 12.5, color: 'var(--text)', cursor: 'pointer' }}
            >
              <input
                type="checkbox"
                checked={ignoreCase}
                onChange={e => setIgnoreCase(e.target.checked)}
                style={{ accentColor: 'var(--accent)' }}
              />
              <span>忽略大小写差异</span>
            </label>
          </div>

          {res && (
            <div className="tool-row" style={{ gap: 8 }}>
              <button
                type="button"
                className="tool-btn"
                onClick={() =>
                  downloadCompareDiffCsvFile(
                    res,
                    sideA?.workbook.fileName ?? 'FileA',
                    sideB?.workbook.fileName ?? 'FileB',
                  )
                }
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
              >
                <Download size={14} />
                <span>导出差异 CSV</span>
              </button>

              <button
                type="button"
                className="tool-btn"
                aria-pressed={showEcnPanel}
                onClick={() => setShowEcnPanel(prev => !prev)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
              >
                <FileText size={14} />
                <span>生成 ECN 变更摘要</span>
              </button>

              {hasTargetSession && res.desigDiff.length > 0 && (
                <button
                  type="button"
                  className="tool-btn-primary"
                  onClick={() => onProbeRefs(res.desigDiff.map(item => item.desig))}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <Crosshair size={14} />
                  <span>推送全部变更位号至图纸 ({res.desigDiff.length})</span>
                </button>
              )}
            </div>
          )}
        </div>

        <div className="tool-note" style={{ marginTop: 10 }}>
          {!readyToCompare
            ? '提示：请先载入文件 A 与文件 B；自动模式下双侧均有内部料号时按“内部料号”比对，否则自动采用“厂商料号”（适配 PLM × CAD 核对）。'
            : '两份 BOM 已就绪：切换工作表、比对键或大小写选项后会自动实时刷新比对结果。'}
        </div>
      </div>

      {globalError && <div className="tool-banner is-bad">{globalError}</div>}
      {comparisonOutcome?.fallbackNote && (
        <div className="tool-banner is-warn">{comparisonOutcome.fallbackNote}</div>
      )}

      {res && showEcnPanel && (
        <div className="tool-panel">
          <div className="tool-panel-header">
            <div>
              <h2>ECN 工程变更摘要</h2>
              <span className="tool-note">
                已按“新增物料 / 删除物料 / 用量与位号调整 / 同位号换料”整理，可直接复制粘贴至 ECN 申请单或评审邮件
              </span>
            </div>
            <div className="tool-row" style={{ gap: 8 }}>
              <button
                type="button"
                className="tool-btn-primary"
                onClick={() => void handleCopyEcn()}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
              >
                {ecnCopied ? <Check size={14} /> : <Copy size={14} />}
                <span>{ecnCopied ? '已复制到剪贴板' : '复制摘要文本'}</span>
              </button>
              <button
                type="button"
                className="tool-btn"
                onClick={() =>
                  downloadEcnSummaryFile(
                    ecnSummaryText,
                    sideA?.workbook.fileName ?? 'FileA',
                    sideB?.workbook.fileName ?? 'FileB',
                  )
                }
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
              >
                <Download size={14} />
                <span>下载 .txt</span>
              </button>
              <button
                type="button"
                className="tool-btn"
                onClick={() => setShowEcnPanel(false)}
                title="收起摘要面板"
              >
                收起
              </button>
            </div>
          </div>
          <textarea
            className="tool-textarea mono"
            readOnly
            rows={14}
            style={{ width: '100%', fontSize: 12 }}
            value={ecnSummaryText}
          />
        </div>
      )}

      {res && (
        <div
          ref={resultSectionRef}
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          {/* Summary Banner */}
          {totalDiffCount === 0 ? (
            <div className="tool-banner is-ok">
              <div style={{ fontWeight: 650, fontSize: 14 }}>
                ✔ 两份 BOM 物料内容完全一致 · 比对键：{res.keyLabel}（{res.shared.length} 个共有字段参与行比对）
              </div>
              {res.orderDiffers && (
                <div style={{ marginTop: 4, fontSize: 12, opacity: 0.9 }}>
                  注：行排列顺序存在差异，但物料行内容、位号归属及主料用量完全一致。
                </div>
              )}
            </div>
          ) : (
            <div className="tool-banner is-warn">
              <div style={{ fontWeight: 650, fontSize: 14 }}>
                共发现 {nRow} 组行差异 · {nDesig} 个位号变更 · {nQty} 项用量变化
              </div>
              <div style={{ marginTop: 5, fontSize: 12, color: 'var(--text)', opacity: 0.88 }}>
                {[
                  `比对键：${res.keyLabel}（${res.shared.length} 个共有字段参与行比对${
                    !res.sameFormat ? '，跨格式已自动忽略名称列语义差异' : ''
                  }）`,
                  res.orderDiffers ? '行排列顺序存在差异（不影响实质核对）' : '',
                  res.splitA.length > 0 ? `文件 A 存在同键拆行：${res.splitA.join('、')}` : '',
                  res.splitB.length > 0 ? `文件 B 存在同键拆行：${res.splitB.join('、')}` : '',
                ]
                  .filter(Boolean)
                  .join('；')}
              </div>
            </div>
          )}

          {/* 8 Stat Cards */}
          <div className="tool-stats-grid">
            <div
              className={`tool-stat-card ${
                res.statsA.rows !== res.statsB.rows ? 'is-warn' : 'is-ok'
              }`}
            >
              <div className="stat-label">物料行数</div>
              <div className="stat-value">
                {res.statsA.rows} <span style={{ fontSize: 13, fontWeight: 500 }}>→ {res.statsB.rows}</span>
              </div>
              <div className="stat-sub">A 基准 → B 新版</div>
            </div>

            <div
              className={`tool-stat-card ${
                res.statsA.keys !== res.statsB.keys ? 'is-warn' : 'is-ok'
              }`}
            >
              <div className="stat-label">唯一料号/型号</div>
              <div className="stat-value">
                {res.statsA.keys} <span style={{ fontSize: 13, fontWeight: 500 }}>→ {res.statsB.keys}</span>
              </div>
              <div className="stat-sub">按{res.keyLabel}去重</div>
            </div>

            <div
              className={`tool-stat-card ${
                res.statsA.desigs !== res.statsB.desigs ? 'is-warn' : 'is-ok'
              }`}
            >
              <div className="stat-label">位号数</div>
              <div className="stat-value">
                {res.statsA.desigs}{' '}
                <span style={{ fontSize: 13, fontWeight: 500 }}>→ {res.statsB.desigs}</span>
              </div>
              <div className="stat-sub">展开位号区间后统计</div>
            </div>

            <div
              className={`tool-stat-card ${
                res.statsA.mainQty !== res.statsB.mainQty ? 'is-warn' : 'is-ok'
              }`}
            >
              <div className="stat-label">主料用量</div>
              <div className="stat-value">
                {formatBomNumber(res.statsA.mainQty)}{' '}
                <span style={{ fontSize: 13, fontWeight: 500 }}>
                  → {formatBomNumber(res.statsB.mainQty)}
                </span>
              </div>
              <div className="stat-sub">不含替代料行</div>
            </div>

            <div
              className={`tool-stat-card ${
                res.statsA.subQty !== res.statsB.subQty ? 'is-warn' : 'is-ok'
              }`}
            >
              <div className="stat-label">替代料用量</div>
              <div className="stat-value">
                {formatBomNumber(res.statsA.subQty)}{' '}
                <span style={{ fontSize: 13, fontWeight: 500 }}>
                  → {formatBomNumber(res.statsB.subQty)}
                </span>
              </div>
              <div className="stat-sub">替代行用量合计</div>
            </div>

            <div className={`tool-stat-card ${nRow > 0 ? 'is-warn' : 'is-ok'}`}>
              <div className="stat-label">行差异</div>
              <div className="stat-value">{nRow}</div>
              <div className="stat-sub">{nRow > 0 ? '组物料行不一致' : '无差异'}</div>
            </div>

            <div className={`tool-stat-card ${nDesig > 0 ? 'is-warn' : 'is-ok'}`}>
              <div className="stat-label">位号变更</div>
              <div className="stat-value">{nDesig}</div>
              <div className="stat-sub">{nDesig > 0 ? '个位号新增/缺失/换料' : '无差异'}</div>
            </div>

            <div className={`tool-stat-card ${nQty > 0 ? 'is-warn' : 'is-ok'}`}>
              <div className="stat-label">用量变化</div>
              <div className="stat-value">{nQty}</div>
              <div className="stat-sub">{nQty > 0 ? '项主料数量增减' : '无差异'}</div>
            </div>
          </div>

          {/* 3-Dimension Diff Tabs */}
          <div className="tool-panel">
            <div className="tool-tabs" role="tablist" aria-label="BOM 差异核对维度">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'row'}
                className={`tool-tab ${activeTab === 'row' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('row')}
              >
                <span>行差异 </span>
                <span className={`tool-tab-count ${nRow === 0 ? 'is-zero' : ''}`}>{nRow}</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'desig'}
                className={`tool-tab ${activeTab === 'desig' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('desig')}
              >
                <span>位号差异 </span>
                <span className={`tool-tab-count ${nDesig === 0 ? 'is-zero' : ''}`}>{nDesig}</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'qty'}
                className={`tool-tab ${activeTab === 'qty' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('qty')}
              >
                <span>用量变化 </span>
                <span className={`tool-tab-count ${nQty === 0 ? 'is-zero' : ''}`}>{nQty}</span>
              </button>
            </div>

            {/* TAB 1: ROW DIFF */}
            {activeTab === 'row' && (
              <div>
                {nRow === 0 ? (
                  <div className="tool-empty">该维度无差异：两份 BOM 所有共有字段物料行完全匹配</div>
                ) : (
                  <>
                    <div
                      className="tool-row"
                      style={{ marginBottom: 10, justifyContent: 'space-between' }}
                    >
                      <div className="tool-row" style={{ gap: 8, flex: '1 1 auto' }}>
                        <div style={{ position: 'relative', flex: '0 1 300px', minWidth: 200 }}>
                          <Search
                            size={14}
                            style={{
                              position: 'absolute',
                              left: 9,
                              top: '50%',
                              transform: 'translateY(-50%)',
                              color: 'var(--muted)',
                              pointerEvents: 'none',
                            }}
                          />
                          <input
                            type="text"
                            className="tool-input"
                            style={{ width: '100%', paddingLeft: 28 }}
                            placeholder="搜索 料号 / 型号 / 位号 / 规格 / 品牌…"
                            value={rowSearch}
                            onChange={e => setRowSearch(e.target.value)}
                          />
                        </div>

                        <select
                          className="tool-select"
                          value={rowFilter}
                          onChange={e => setRowFilter(e.target.value as RowFilterKind)}
                        >
                          <option value="all">全部来源</option>
                          <option value="a">仅文件 A</option>
                          <option value="b">仅文件 B</option>
                          <option value="changed">字段变更 / 拆行</option>
                        </select>
                      </div>

                      <span className="tool-note">
                        显示 {filteredRowDiff.shownRows} / {filteredRowDiff.totalRows} 行（
                        {filteredRowDiff.groups.length} 组）
                      </span>
                    </div>

                    {filteredRowDiff.groups.length === 0 ? (
                      <div className="tool-empty">没有符合当前筛选条件的行差异记录</div>
                    ) : (
                      <div className="tool-table-wrap">
                        <table className="tool-table">
                          <thead>
                            <tr>
                              <th>来源</th>
                              <th>{res.keyLabel}</th>
                              <th>名称</th>
                              <th style={{ textAlign: 'center' }}>用量</th>
                              <th>位号{hasTargetSession ? '（点击定位图纸）' : ''}</th>
                              <th>规格描述</th>
                              <th>厂商料号</th>
                              <th>版本</th>
                              <th>厂商品牌</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredRowDiff.groups.map(({ group, aRows, bRows }) => (
                              <Fragment key={group.key || group.displayKey}>
                                <tr className="row-group-head">
                                  <td colSpan={9}>
                                    <div className="tool-row" style={{ gap: 8 }}>
                                      <span className="mono">{dash(group.displayKey)}</span>
                                      {group.kind === 'onlyA' && (
                                        <span className="tool-tag tag-bad">A 独有（B 无此行）</span>
                                      )}
                                      {group.kind === 'onlyB' && (
                                        <span className="tool-tag tag-ok">B 独有（A 无此行）</span>
                                      )}
                                      {group.kind === 'changed' && (
                                        <span className="tool-tag tag-warn">字段变更 / 拆行</span>
                                      )}
                                      {group.changedFields.length > 0 && (
                                        <span className="tool-tag tag-info">
                                          变更字段：
                                          {group.changedFields
                                            .map(role => BOM_ROLE_LABELS[role])
                                            .join('、')}
                                        </span>
                                      )}
                                      {(group.subFlag || group.sub) && (
                                        <span className="tool-tag tag-purple">
                                          {group.sub || '替代料'}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                                {aRows.map((item, idx) => (
                                  <tr
                                    key={`a-${item.row}-${idx}`}
                                    className="row-only-a"
                                  >
                                    <td>
                                      <span className="tool-tag tag-bad">仅 A</span>
                                      {item.subFlag && (
                                        <span
                                          className="tool-tag tag-muted"
                                          style={{ marginLeft: 4 }}
                                        >
                                          替
                                        </span>
                                      )}
                                    </td>
                                    <td className="mono">{dash(getBomItemKey(item, res.keyField))}</td>
                                    <td>{dash(item.name || item.en)}</td>
                                    <td className="mono" style={{ textAlign: 'center' }}>
                                      {formatBomNumber(item.qty)}
                                    </td>
                                    <td style={{ minWidth: 180 }}>
                                      <RefDesChipList
                                        refs={item.desig}
                                        hasTargetSession={hasTargetSession}
                                        onProbeRefs={onProbeRefs}
                                      />
                                    </td>
                                    <td style={{ minWidth: 160, wordBreak: 'break-word' }}>
                                      {dash(item.spec)}
                                    </td>
                                    <td className="mono">{dash(item.mpn)}</td>
                                    <td>{dash(item.ver)}</td>
                                    <td>{dash(item.brand)}</td>
                                  </tr>
                                ))}
                                {bRows.map((item, idx) => (
                                  <tr
                                    key={`b-${item.row}-${idx}`}
                                    className="row-only-b"
                                  >
                                    <td>
                                      <span className="tool-tag tag-ok">仅 B</span>
                                      {item.subFlag && (
                                        <span
                                          className="tool-tag tag-muted"
                                          style={{ marginLeft: 4 }}
                                        >
                                          替
                                        </span>
                                      )}
                                    </td>
                                    <td className="mono">{dash(getBomItemKey(item, res.keyField))}</td>
                                    <td>{dash(item.name || item.en)}</td>
                                    <td className="mono" style={{ textAlign: 'center' }}>
                                      {formatBomNumber(item.qty)}
                                    </td>
                                    <td style={{ minWidth: 180 }}>
                                      <RefDesChipList
                                        refs={item.desig}
                                        hasTargetSession={hasTargetSession}
                                        onProbeRefs={onProbeRefs}
                                      />
                                    </td>
                                    <td style={{ minWidth: 160, wordBreak: 'break-word' }}>
                                      {dash(item.spec)}
                                    </td>
                                    <td className="mono">{dash(item.mpn)}</td>
                                    <td>{dash(item.ver)}</td>
                                    <td>{dash(item.brand)}</td>
                                  </tr>
                                ))}
                              </Fragment>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* TAB 2: DESIG DIFF */}
            {activeTab === 'desig' && (
              <div>
                {nDesig === 0 ? (
                  <div className="tool-empty">该维度无差异：所有元件位号的归属物料完全一致</div>
                ) : (
                  <>
                    <div
                      className="tool-row"
                      style={{ marginBottom: 10, justifyContent: 'space-between' }}
                    >
                      <div className="tool-row" style={{ gap: 8, flex: '1 1 auto' }}>
                        <div style={{ position: 'relative', flex: '0 1 300px', minWidth: 200 }}>
                          <Search
                            size={14}
                            style={{
                              position: 'absolute',
                              left: 9,
                              top: '50%',
                              transform: 'translateY(-50%)',
                              color: 'var(--muted)',
                              pointerEvents: 'none',
                            }}
                          />
                          <input
                            type="text"
                            className="tool-input"
                            style={{ width: '100%', paddingLeft: 28 }}
                            placeholder="搜索 位号 / 料号 / 型号 / 名称 / 规格…"
                            value={desigSearch}
                            onChange={e => setDesigSearch(e.target.value)}
                          />
                        </div>

                        <select
                          className="tool-select"
                          value={desigFilter}
                          onChange={e => setDesigFilter(e.target.value as DesigFilterKind)}
                        >
                          <option value="all">全部类型</option>
                          <option value="new">B 新增</option>
                          <option value="missing">B 缺失</option>
                          <option value="changed">归属变更</option>
                        </select>

                        {hasTargetSession &&
                          filteredDesigDiff.length > 0 &&
                          filteredDesigDiff.length < res.desigDiff.length && (
                            <button
                              type="button"
                              className="tool-btn-sm"
                              onClick={() =>
                                onProbeRefs(filteredDesigDiff.map(entry => entry.desig))
                              }
                              style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                            >
                              <Crosshair size={12} />
                              <span>定位筛选结果 ({filteredDesigDiff.length})</span>
                            </button>
                          )}
                      </div>

                      <span className="tool-note">
                        显示 {filteredDesigDiff.length} / {res.desigDiff.length} 个位号
                      </span>
                    </div>

                    {filteredDesigDiff.length === 0 ? (
                      <div className="tool-empty">没有符合当前筛选条件的位号差异记录</div>
                    ) : (
                      <div className="tool-table-wrap">
                        <table className="tool-table">
                          <thead>
                            <tr>
                              <th>位号</th>
                              <th>变更类型</th>
                              <th>文件 A 归属物料</th>
                              <th>文件 B 归属物料</th>
                              {hasTargetSession && <th style={{ width: 84 }}>图纸联动</th>}
                            </tr>
                          </thead>
                          <tbody>
                            {filteredDesigDiff.map(entry => (
                              <tr key={entry.desig}>
                                <td className="mono" style={{ fontWeight: 650 }}>
                                  {hasTargetSession ? (
                                    <button
                                      type="button"
                                      className="tool-chip-btn"
                                      title={`点击在关联 PDF 图纸中定位 ${entry.desig}`}
                                      onClick={() => onProbeRefs([entry.desig])}
                                    >
                                      {entry.desig}
                                    </button>
                                  ) : (
                                    entry.desig
                                  )}
                                </td>
                                <td>
                                  {entry.kind === 'new' && (
                                    <span className="tool-tag tag-ok">B 新增</span>
                                  )}
                                  {entry.kind === 'missing' && (
                                    <span className="tool-tag tag-bad">B 缺失</span>
                                  )}
                                  {entry.kind === 'changed' && (
                                    <span className="tool-tag tag-warn">归属变更</span>
                                  )}
                                </td>
                                <td>
                                  {renderPartCell(entry.a, res.keyField, '（A 无此位号）')}
                                </td>
                                <td>
                                  {renderPartCell(entry.b, res.keyField, '（B 无此位号）')}
                                </td>
                                {hasTargetSession && (
                                  <td>
                                    <button
                                      type="button"
                                      className="tool-btn-sm"
                                      title={`在 PDF 图纸中定位位号 ${entry.desig}`}
                                      onClick={() => onProbeRefs([entry.desig])}
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 4,
                                      }}
                                    >
                                      <Crosshair size={12} />
                                      <span>定位</span>
                                    </button>
                                  </td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* TAB 3: QTY DIFF */}
            {activeTab === 'qty' && (
              <div>
                {nQty === 0 ? (
                  <div className="tool-empty">该维度无差异：所有主料汇总数量完全一致</div>
                ) : (
                  <>
                    <div
                      className="tool-row"
                      style={{ marginBottom: 10, justifyContent: 'space-between' }}
                    >
                      <div className="tool-row" style={{ gap: 8, flex: '1 1 auto' }}>
                        <div style={{ position: 'relative', flex: '0 1 300px', minWidth: 200 }}>
                          <Search
                            size={14}
                            style={{
                              position: 'absolute',
                              left: 9,
                              top: '50%',
                              transform: 'translateY(-50%)',
                              color: 'var(--muted)',
                              pointerEvents: 'none',
                            }}
                          />
                          <input
                            type="text"
                            className="tool-input"
                            style={{ width: '100%', paddingLeft: 28 }}
                            placeholder="搜索 料号 / 型号 / 名称 / 规格 / 位号…"
                            value={qtySearch}
                            onChange={e => setQtySearch(e.target.value)}
                          />
                        </div>

                        <select
                          className="tool-select"
                          value={qtyFilter}
                          onChange={e => setQtyFilter(e.target.value as QtyFilterKind)}
                        >
                          <option value="all">全部类型</option>
                          <option value="new">B 新增</option>
                          <option value="del">B 已删</option>
                          <option value="qty">数量变化</option>
                        </select>
                      </div>

                      <span className="tool-note">
                        显示 {filteredQtyDiff.length} / {res.qtyDiff.length} 项
                      </span>
                    </div>

                    {filteredQtyDiff.length === 0 ? (
                      <div className="tool-empty">没有符合当前筛选条件的用量差异记录</div>
                    ) : (
                      <div className="tool-table-wrap">
                        <table className="tool-table">
                          <thead>
                            <tr>
                              <th>{res.keyLabel}</th>
                              <th>名称 / 规格描述</th>
                              <th style={{ textAlign: 'center' }}>A 用量</th>
                              <th style={{ textAlign: 'center' }}>B 用量</th>
                              <th>变化</th>
                              <th>关联位号变动</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredQtyDiff.map(entry => (
                              <tr key={entry.key}>
                                <td className="mono" style={{ fontWeight: 600 }}>
                                  {dash(entry.label)}
                                </td>
                                <td>
                                  <div>{dash(entry.name || entry.spec)}</div>
                                  {entry.name && entry.spec && entry.spec !== entry.name && (
                                    <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                                      {entry.spec}
                                    </div>
                                  )}
                                  {res.keyField !== 'mpn' && entry.mpn && (
                                    <div className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
                                      MPN: {entry.mpn}
                                    </div>
                                  )}
                                </td>
                                <td className="mono" style={{ textAlign: 'center' }}>
                                  {formatBomNumber(entry.a)}
                                </td>
                                <td className="mono" style={{ textAlign: 'center' }}>
                                  {formatBomNumber(entry.b)}
                                </td>
                                <td>
                                  {entry.kind === 'new' && (
                                    <span className="tool-tag tag-ok">
                                      B 新增 (+{formatBomNumber(entry.b)})
                                    </span>
                                  )}
                                  {entry.kind === 'del' && (
                                    <span className="tool-tag tag-bad">
                                      B 已删 (-{formatBomNumber(entry.a)})
                                    </span>
                                  )}
                                  {entry.kind === 'qty' && (
                                    <span className="tool-tag tag-warn">
                                      {entry.delta > 0
                                        ? `+${formatBomNumber(entry.delta)}`
                                        : formatBomNumber(entry.delta)}
                                    </span>
                                  )}
                                </td>
                                <td style={{ minWidth: 200 }}>
                                  {entry.addedDesigs.length === 0 &&
                                  entry.removedDesigs.length === 0 ? (
                                    <span style={{ color: 'var(--muted)' }}>—</span>
                                  ) : (
                                    <div
                                      style={{
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: 4,
                                      }}
                                    >
                                      {entry.addedDesigs.length > 0 && (
                                        <RefDesChipList
                                          refs={entry.addedDesigs}
                                          hasTargetSession={hasTargetSession}
                                          onProbeRefs={onProbeRefs}
                                          prefixSign="+"
                                        />
                                      )}
                                      {entry.removedDesigs.length > 0 && (
                                        <RefDesChipList
                                          refs={entry.removedDesigs}
                                          hasTargetSession={hasTargetSession}
                                          onProbeRefs={onProbeRefs}
                                          prefixSign="-"
                                        />
                                      )}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="tool-note" style={{ textAlign: 'center' }}>
        全部解析与比对均在本机离线完成，BOM 文件不会被上传 · 行差异按“比对键 + 替代关系”分组逐行核对共有字段 · 主料用量自动剔除替代料行
      </div>
    </div>
  )
}
