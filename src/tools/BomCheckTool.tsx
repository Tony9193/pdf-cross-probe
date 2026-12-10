import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Search,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react'
import type { ToolComponentProps } from './registry.ts'
import type { ParsedWorkbook } from './spreadsheet.ts'
import {
  ALL_SHEETS_VALUE,
  exportBomCheckCsv,
  formatBomNumber,
  formatFileSize,
  loadBomWorkbookFile,
  runWorkbookBomCheck,
} from './bomCheck.ts'
import type { BomCheckReport, BomRowStatus } from './bomCheck.ts'

const COLLAPSED_REF_LIMIT = 24

type FilterMode = 'problem' | 'all'

type RefTokenDisplayProps = {
  refs: readonly string[]
  hasTargetSession: boolean
  onProbeRefs: (refs: string[]) => void
}

function RefTokenDisplay({ refs, hasTargetSession, onProbeRefs }: RefTokenDisplayProps) {
  const [expanded, setExpanded] = useState(false)

  if (refs.length === 0) {
    return <span style={{ color: 'var(--muted)' }}>—</span>
  }

  const shouldTruncate = !expanded && refs.length > COLLAPSED_REF_LIMIT
  const visibleRefs = shouldTruncate ? refs.slice(0, COLLAPSED_REF_LIMIT) : refs
  const hiddenCount = refs.length - visibleRefs.length

  if (!hasTargetSession) {
    return (
      <div style={{ maxWidth: 460, wordBreak: 'break-word', lineHeight: 1.6 }}>
        <span className="mono" style={{ fontSize: 12 }}>
          {visibleRefs.join(' ')}
        </span>
        {shouldTruncate && (
          <button
            type="button"
            className="tool-btn-sm"
            style={{ marginLeft: 6 }}
            onClick={() => setExpanded(true)}
          >
            展开其余 {hiddenCount} 个
          </button>
        )}
        {expanded && refs.length > COLLAPSED_REF_LIMIT && (
          <button
            type="button"
            className="tool-btn-sm"
            style={{ marginLeft: 6 }}
            onClick={() => setExpanded(false)}
          >
            收起
          </button>
        )}
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, maxWidth: 480, alignItems: 'center' }}>
      {refs.length > 1 && (
        <button
          type="button"
          className="tool-btn-sm"
          title={`将该行全部 ${refs.length} 个位号推送至 PDF 图纸联动定位`}
          onClick={() => onProbeRefs([...refs])}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
        >
          <Crosshair size={11} />
          <span>整行定位</span>
        </button>
      )}
      {visibleRefs.map((ref, idx) => (
        <button
          key={`${ref}-${idx}`}
          type="button"
          className="tool-chip-btn"
          title={`点击在 PDF 图纸中定位 ${ref}`}
          onClick={() => onProbeRefs([ref])}
        >
          {ref}
        </button>
      ))}
      {shouldTruncate && (
        <button
          type="button"
          className="tool-btn-sm"
          onClick={() => setExpanded(true)}
        >
          +{hiddenCount} 展开
        </button>
      )}
      {expanded && refs.length > COLLAPSED_REF_LIMIT && (
        <button
          type="button"
          className="tool-btn-sm"
          onClick={() => setExpanded(false)}
        >
          收起
        </button>
      )}
    </div>
  )
}

function renderStatusBadge(status: BomRowStatus) {
  if (status === 'ok') {
    return <span className="tool-tag tag-ok">通过</span>
  }
  if (status === 'bad') {
    return <span className="tool-tag tag-bad">不匹配</span>
  }
  return <span className="tool-tag tag-warn">需确认</span>
}

export default function BomCheckTool({ hasTargetSession, onProbeRefs }: ToolComponentProps) {
  const [workbook, setWorkbook] = useState<ParsedWorkbook | null>(null)
  const [projectFile, setProjectFile] = useState<File | null>(null)
  const [selectedSheet, setSelectedSheet] = useState<string>(ALL_SHEETS_VALUE)
  const [recheckNonce, setRecheckNonce] = useState<number>(0)
  const [autoSwitchNotice, setAutoSwitchNotice] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState<boolean>(false)
  const [isDragOver, setIsDragOver] = useState<boolean>(false)
  const [filterMode, setFilterMode] = useState<FilterMode>('problem')
  const [searchQuery, setSearchQuery] = useState<string>('')

  const fileInputRef = useRef<HTMLInputElement>(null)
  const dragDepthRef = useRef<number>(0)

  useEffect(() => {
    const read = window.pdfCrossProbeDesktop?.readProjectBom
    if (!read) return
    let active = true
    void read().then(file => {
      if (active && file) setProjectFile(new File([new Uint8Array(file.bytes)], file.name))
    }).catch(error => { if (active) setLoadError(`无法读取工程 BOM：${error instanceof Error ? error.message : String(error)}`) })
    return () => { active = false }
  }, [])

  const report: BomCheckReport | null = useMemo(() => {
    if (!workbook) return null
    void recheckNonce
    return runWorkbookBomCheck(workbook, selectedSheet)
  }, [workbook, selectedSheet, recheckNonce])

  const filteredRows = useMemo(() => {
    if (!report) return []
    const q = searchQuery.trim().toLowerCase()
    return report.rows.filter(row => {
      if (filterMode === 'problem' && row.status === 'ok') {
        return false
      }
      if (!q) return true
      if (String(row.excelRow).includes(q)) return true
      if (row.sheet.toLowerCase().includes(q)) return true
      if (row.pn.toLowerCase().includes(q)) return true
      if (row.mpn.toLowerCase().includes(q)) return true
      if (row.name.toLowerCase().includes(q)) return true
      if (row.spec.toLowerCase().includes(q)) return true
      if (row.diff.toLowerCase().includes(q)) return true
      return row.refs.some(ref => ref.toLowerCase().includes(q))
    })
  }, [report, filterMode, searchQuery])

  async function handleFileSelected(file: File) {
    setIsLoading(true)
    setLoadError(null)
    setAutoSwitchNotice(null)
    try {
      const parsed = await loadBomWorkbookFile(file)
      setWorkbook(parsed)
      setSelectedSheet(ALL_SHEETS_VALUE)
      setFilterMode('problem')
      setSearchQuery('')
      setRecheckNonce(n => n + 1)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setLoadError(`文件解析失败：${message}`)
    } finally {
      setIsLoading(false)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (file) {
      void handleFileSelected(file)
    }
  }

  function handleSheetChange(nextSheet: string) {
    if (!workbook) {
      setSelectedSheet(nextSheet)
      return
    }
    const probe = runWorkbookBomCheck(workbook, nextSheet)
    if (probe.noticeMessage && probe.effectiveSheet !== nextSheet) {
      setAutoSwitchNotice(probe.noticeMessage)
      setSelectedSheet(probe.effectiveSheet)
    } else {
      setAutoSwitchNotice(null)
      setSelectedSheet(nextSheet)
    }
  }

  function handleRecheck() {
    if (!workbook) return
    setAutoSwitchNotice(null)
    setRecheckNonce(n => n + 1)
  }

  function handleClearWorkbook() {
    setWorkbook(null)
    setSelectedSheet(ALL_SHEETS_VALUE)
    setAutoSwitchNotice(null)
    setLoadError(null)
    setSearchQuery('')
    setFilterMode('problem')
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    event.stopPropagation()
    dragDepthRef.current += 1
    setIsDragOver(true)
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    event.stopPropagation()
    if (!isDragOver) setIsDragOver(true)
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    event.stopPropagation()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) {
      setIsDragOver(false)
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    event.stopPropagation()
    dragDepthRef.current = 0
    setIsDragOver(false)
    const file = event.dataTransfer.files?.[0]
    if (file) {
      void handleFileSelected(file)
    }
  }

  const problemRowCount = report ? report.summary.badRows + report.summary.warnRows : 0
  const activeNotice = autoSwitchNotice ?? report?.noticeMessage ?? null
  const activeError = loadError ?? report?.errorMessage ?? null

  return (
    <div className="tool-page">
      <div className="tool-intro">
        本地离线解析 BOM 表格（<strong>.xlsx / .xlsm / .csv / .tsv</strong>），自动识别多工作表表头、展开连续位号区间（如{' '}
        <span className="mono">R1-R4</span>），逐行核对<strong>用量与位号数量</strong>、识别{' '}
        <strong>PLM 替代料豁免</strong>与 <strong>DNP / NC / 不贴</strong> 标记，并排查<strong>跨行异常重复位号</strong>、
        <strong>跨主料组重复厂商料号</strong>及<strong>阻容感品类 / 封装防呆冲突</strong>。
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xlsm,.csv,.tsv"
        hidden
        onChange={handleInputChange}
      />
      {projectFile && <button type="button" className="tool-btn" disabled={isLoading} onClick={() => {
        const file = projectFile
        setProjectFile(null)
        void handleFileSelected(file)
      }}>检查工程 BOM：{projectFile.name}</button>}

      {/* Dropzone */}
      <div
        className={[
          'tool-dropzone',
          isDragOver ? 'is-dragover' : '',
          workbook ? 'is-loaded' : '',
          activeError ? 'is-error' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        role={workbook ? undefined : 'button'}
        tabIndex={workbook ? undefined : 0}
        aria-label="选择或拖入 BOM 表格文件"
        onClick={() => {
          if (!workbook && !isLoading) {
            fileInputRef.current?.click()
          }
        }}
        onKeyDown={event => {
          if (!workbook && !isLoading && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault()
            fileInputRef.current?.click()
          }
        }}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {workbook ? (
          <>
            <span className="tool-dropzone-chip">已载入 BOM</span>
            <button
              type="button"
              className="tool-dropzone-clear"
              title="移除当前 BOM 文件"
              aria-label="移除当前 BOM 文件"
              onClick={event => {
                event.stopPropagation()
                handleClearWorkbook()
              }}
            >
              <X size={15} />
            </button>

            <div
              className="tool-row"
              style={{ justifyContent: 'space-between', marginTop: 10, textAlign: 'left', gap: 12 }}
            >
              <div className="tool-row" style={{ gap: 10, minWidth: 0 }}>
                <FileSpreadsheet size={22} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 650, fontSize: 14, wordBreak: 'break-all' }}>
                    {workbook.fileName}
                  </div>
                  <div className="tool-note">
                    文件大小 {formatFileSize(workbook.fileSize)} · 共 {workbook.sheets.length} 个工作表 · 可直接拖入新文件替换
                  </div>
                </div>
              </div>

              <div className="tool-row" style={{ gap: 8 }}>
                <select
                  className="tool-select"
                  aria-label="选择要核对的工作表"
                  value={selectedSheet}
                  onChange={event => handleSheetChange(event.target.value)}
                >
                  <option value={ALL_SHEETS_VALUE}>全部 Sheet（自动识别 BOM 表）</option>
                  {workbook.sheets.map(sheet => (
                    <option key={sheet.name} value={sheet.name}>
                      {sheet.name}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  className="tool-btn"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isLoading}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                >
                  <Upload size={14} />
                  <span>更换文件</span>
                </button>

                <button
                  type="button"
                  className="tool-btn"
                  onClick={handleRecheck}
                  disabled={isLoading}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                >
                  <RefreshCw size={14} />
                  <span>重新核对</span>
                </button>

                <button
                  type="button"
                  className="tool-btn-primary"
                  onClick={() => {
                    if (report && report.hasValidBomSheet) {
                      exportBomCheckCsv(report, workbook.fileName)
                    }
                  }}
                  disabled={!report || !report.hasValidBomSheet}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <Download size={14} />
                  <span>导出问题清单 (CSV)</span>
                </button>

                {hasTargetSession && report && report.problemRefs.length > 0 && (
                  <button
                    type="button"
                    className="tool-btn-primary"
                    title="将所有不匹配、异常重复及防呆预警涉及的位号一键推送至关联 PDF 图纸高亮定位"
                    onClick={() => onProbeRefs(report.problemRefs)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    <Crosshair size={14} />
                    <span>推送问题位号至图纸 ({report.problemRefs.length})</span>
                  </button>
                )}
              </div>
            </div>
          </>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
            <Upload size={28} style={{ color: 'var(--accent)' }} />
            <div style={{ fontSize: 15, fontWeight: 650 }}>
              {isLoading ? '正在解析工作簿…' : '将 BOM 表格拖到这里，或点击选择文件'}
            </div>
            <div className="tool-note">
              支持 <span className="mono">.xlsx / .xlsm / .csv / .tsv</span> · 100% 本机离线解析，自动识别表头、位号列与用量列
            </div>
          </div>
        )}
      </div>

      {/* Notices & Errors */}
      {activeError && (
        <div className="tool-banner is-bad" role="alert">
          <div className="tool-row" style={{ gap: 8 }}>
            <AlertTriangle size={16} style={{ flexShrink: 0 }} />
            <span>{activeError}</span>
          </div>
        </div>
      )}

      {activeNotice && !activeError && (
        <div className="tool-banner is-warn" role="status">
          <div className="tool-row" style={{ gap: 8 }}>
            <AlertTriangle size={16} style={{ flexShrink: 0 }} />
            <span>{activeNotice}</span>
          </div>
        </div>
      )}

      {/* Results */}
      {report && report.hasValidBomSheet && (
        <>
          {/* Recognition Metadata Panel */}
          <section className="tool-panel" aria-label="识别结果">
            <div className="tool-panel-header">
              <h2>识别结果</h2>
              <div className="tool-row" style={{ gap: 8 }}>
                {report.summary.issueTotalCount === 0 ? (
                  <span className="tool-tag tag-ok" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <CheckCircle2 size={12} />
                    体检全部通过
                  </span>
                ) : (
                  <span className="tool-tag tag-warn" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <ShieldAlert size={12} />
                    共发现 {report.summary.issueTotalCount} 项待核查条目
                  </span>
                )}
                <span className="tool-tag tag-info">
                  已核对 {report.metas.length} 个 BOM 表
                </span>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {report.metas.map(meta => (
                <div
                  key={meta.sheet}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: 12.5,
                    lineHeight: 1.75,
                  }}
                >
                  <div className="tool-row" style={{ gap: 8, marginBottom: 4 }}>
                    <strong style={{ fontSize: 13 }}>Sheet「{meta.sheet}」</strong>
                    <span className="tool-tag tag-info">
                      表头行：Excel 第 {meta.excelHeaderRow} 行
                    </span>
                    <span className="tool-note">
                      数据自第 {meta.dataStartExcelRow} 行起扫描 {meta.scannedRowCount} 行 · 有效物料{' '}
                      <strong style={{ color: 'var(--text)' }}>{meta.validRowCount}</strong> 行
                      {meta.altRowCount > 0 ? `（含替代料 ${meta.altRowCount} 行）` : ''}
                      {meta.dnpRowCount > 0 ? ` · DNP/不贴 ${meta.dnpRowCount} 行` : ''}
                    </span>
                  </div>

                  <div className="tool-row" style={{ gap: 6 }}>
                    {meta.columns.map(col =>
                      col.colIndex >= 0 ? (
                        <span
                          key={col.key}
                          className="tool-tag tag-ok"
                          title={`原始列名：${col.headerTitle}`}
                        >
                          {col.label} → <span className="mono" style={{ marginLeft: 3 }}>{col.colLetter}</span> 列
                          {col.headerTitle && col.headerTitle !== col.label ? ` (${col.headerTitle})` : ''}
                        </span>
                      ) : (
                        <span key={col.key} className="tool-tag tag-muted">
                          {col.label}：未找到
                        </span>
                      ),
                    )}
                  </div>
                </div>
              ))}

              {report.skippedSheets.length > 0 && (
                <div className="tool-note">
                  未识别到 BOM 表头、已自动跳过的 Sheet：
                  {report.skippedSheets.map(name => `「${name}」`).join('、')}
                </div>
              )}
            </div>
          </section>

          {/* 6 Summary Stat Cards */}
          <section className="tool-stats-grid" aria-label="体检统计概览">
            <div className="tool-stat-card">
              <div className="stat-label">数据行总数</div>
              <div className="stat-value">{report.summary.totalRows}</div>
              <div className="stat-sub">
                {report.metas.length} 个工作表有效物料行
              </div>
            </div>

            <div className="tool-stat-card is-ok">
              <div className="stat-label">核对通过</div>
              <div className="stat-value">{report.summary.okRows}</div>
              <div className="stat-sub">用量与位号数量严格一致</div>
            </div>

            <div className={`tool-stat-card ${report.summary.badRows > 0 ? 'is-bad' : ''}`}>
              <div className="stat-label">用量不匹配</div>
              <div className="stat-value">{report.summary.badRows}</div>
              <div className="stat-sub">位号数 ≠ 用量 / 用量缺失</div>
            </div>

            <div className={`tool-stat-card ${report.summary.warnRows > 0 ? 'is-warn' : ''}`}>
              <div className="stat-label">需人工确认</div>
              <div className="stat-value">{report.summary.warnRows}</div>
              <div className="stat-sub">整板辅料无位号 / DNP 不贴</div>
            </div>

            <div className={`tool-stat-card ${report.summary.dupRefCount > 0 ? 'is-purple' : ''}`}>
              <div className="stat-label">异常重复位号</div>
              <div className="stat-value">{report.summary.dupRefCount}</div>
              <div className="stat-sub">已豁免主替料同组重复</div>
            </div>

            <div
              className={`tool-stat-card ${
                report.summary.fieldDupCount + report.summary.sanityWarningCount > 0 ? 'is-warn' : ''
              }`}
            >
              <div className="stat-label">重复料号 / 防呆预警</div>
              <div className="stat-value">
                {report.summary.fieldDupCount} / {report.summary.sanityWarningCount}
              </div>
              <div className="stat-sub">
                跨组重复料号 {report.summary.fieldDupCount} · 品类/封装 {report.summary.sanityWarningCount}
              </div>
            </div>
          </section>

          {/* Panel 1: Row-by-Row Verification Details */}
          <section className="tool-panel" aria-label="逐行核对明细">
            <div className="tool-panel-header">
              <div className="tool-row" style={{ gap: 10 }}>
                <h3>逐行核对明细</h3>
                <div className="tool-pills" role="group" aria-label="明细筛选">
                  <button
                    type="button"
                    className={`tool-pill ${filterMode === 'problem' ? 'is-active' : ''}`}
                    aria-pressed={filterMode === 'problem'}
                    onClick={() => setFilterMode('problem')}
                  >
                    只看问题 ({problemRowCount})
                  </button>
                  <button
                    type="button"
                    className={`tool-pill ${filterMode === 'all' ? 'is-active' : ''}`}
                    aria-pressed={filterMode === 'all'}
                    onClick={() => setFilterMode('all')}
                  >
                    显示全部 ({report.rows.length})
                  </button>
                </div>
              </div>

              <div className="tool-row" style={{ gap: 8 }}>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <Search
                    size={13}
                    style={{
                      position: 'absolute',
                      left: 9,
                      color: 'var(--muted)',
                      pointerEvents: 'none',
                    }}
                  />
                  <input
                    type="search"
                    className="tool-input"
                    style={{ paddingLeft: 28, width: 240 }}
                    placeholder="搜索位号 / 料号 / 名称 / 行号…"
                    aria-label="搜索明细行"
                    value={searchQuery}
                    onChange={event => setSearchQuery(event.target.value)}
                  />
                </div>
              </div>
            </div>

            {filteredRows.length === 0 ? (
              <div className="tool-empty">
                {searchQuery.trim()
                  ? '没有匹配当前搜索条件的 BOM 行。'
                  : '全部核对通过，未发现任何用量不匹配或需人工确认的行。'}
              </div>
            ) : (
              <div className="tool-table-wrap">
                <table className="tool-table">
                  <thead>
                    <tr>
                      {report.isMultiSheet && <th>Sheet</th>}
                      <th>状态</th>
                      <th>Excel行号</th>
                      <th>序号</th>
                      <th>料号 / 厂商料号</th>
                      <th>中文名称 / 规格</th>
                      <th>用量</th>
                      <th>位号数量</th>
                      <th>差异说明</th>
                      <th>位号{hasTargetSession ? '（点击联动定位）' : ''}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map(row => (
                      <tr
                        key={`${row.sheet}-${row.excelRow}`}
                        className={row.status === 'bad' ? 'row-only-a' : undefined}
                      >
                        {report.isMultiSheet && <td className="mono">{row.sheet}</td>}
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <div className="tool-row" style={{ gap: 4 }}>
                            {renderStatusBadge(row.status)}
                            {row.isAlt && <span className="tool-tag tag-muted">替代</span>}
                            {row.isDnp && <span className="tool-tag tag-purple">DNP</span>}
                          </div>
                        </td>
                        <td className="mono">{row.excelRow}</td>
                        <td className="mono">{row.seq || '—'}</td>
                        <td className="mono" style={{ minWidth: 120 }}>
                          <div>{row.pn || '—'}</div>
                          {row.mpn && (
                            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
                              MPN: {row.mpn}
                            </div>
                          )}
                        </td>
                        <td style={{ minWidth: 160, maxWidth: 260 }}>
                          <div>{row.name || '—'}</div>
                          {row.spec && (
                            <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 2 }}>
                              {row.spec}
                            </div>
                          )}
                          {row.remark && (
                            <div style={{ fontSize: 11, color: 'var(--accent)', marginTop: 2 }}>
                              备注：{row.remark}
                            </div>
                          )}
                        </td>
                        <td className="mono">{formatBomNumber(row.qty)}</td>
                        <td className="mono">{row.refs.length}</td>
                        <td style={{ minWidth: 170 }}>
                          {row.diff ? (
                            <span>{row.diff}</span>
                          ) : (
                            <span style={{ color: 'var(--muted)' }}>—</span>
                          )}
                        </td>
                        <td>
                          <RefTokenDisplay
                            refs={row.refs}
                            hasTargetSession={hasTargetSession}
                            onProbeRefs={onProbeRefs}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Panel 2: Cross-Row Duplicate RefDes Detection */}
          <section className="tool-panel" aria-label="跨行重复位号检测">
            <div className="tool-panel-header">
              <h3>跨行重复位号检测</h3>
              <span className={`tool-tag ${report.dups.length > 0 ? 'tag-purple' : 'tag-ok'}`}>
                {report.dups.length > 0 ? `发现 ${report.dups.length} 个异常重复位号` : '无异常重复'}
              </span>
            </div>

            <div className="tool-note" style={{ marginBottom: 10 }}>
              主料行与替代料行归属同一主料组或拥有完全一致的归一化位号集合属于 PLM BOM 正常结构（已自动豁免，不计入错误）；
              下表仅列出<strong>非替代料关系的跨行冲突或单行内重复位号</strong>，请重点核查。
            </div>

            {report.dups.length === 0 ? (
              <div className="tool-empty">未发现异常重复位号。</div>
            ) : (
              <div className="tool-table-wrap">
                <table className="tool-table">
                  <thead>
                    <tr>
                      {report.isMultiSheet && <th>Sheet</th>}
                      <th>重复位号</th>
                      <th>图纸联动</th>
                      <th>出现次数</th>
                      <th>出现位置（Excel行号 / 料号 / 该行位号数）</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.dups.map(dup => (
                      <tr key={`${dup.sheet}-${dup.ref}`}>
                        {report.isMultiSheet && <td className="mono">{dup.sheet}</td>}
                        <td className="mono" style={{ fontWeight: 700 }}>
                          <span className="tool-tag tag-purple" style={{ fontSize: 12 }}>
                            {dup.ref}
                          </span>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <button
                            type="button"
                            className="tool-btn-sm"
                            disabled={!hasTargetSession}
                            title={
                              hasTargetSession
                                ? `在关联 PDF 图纸中定位位号 ${dup.ref}`
                                : '从 PDF 主工作区打开本工具后可一键联动定位图纸'
                            }
                            onClick={() => onProbeRefs([dup.ref])}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                          >
                            <Crosshair size={12} />
                            <span>定位图纸</span>
                          </button>
                        </td>
                        <td className="mono">{dup.count}</td>
                        <td style={{ lineHeight: 1.65 }}>
                          {dup.occurrences.map((occ, idx) => (
                            <span key={`${occ.excelRow}-${idx}`}>
                              {idx > 0 ? '；' : ''}
                              <span className="mono">行 {occ.excelRow}</span>（
                              <span className="mono">{occ.pn || occ.mpn || '?'}</span>
                              {occ.name ? ` · ${occ.name}` : ''}
                              {occ.isAlt ? ' · 替代料' : ''}，共 {occ.refCount} 个位号）
                            </span>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Panel 3: Cross-Primary-Group Duplicate MPN */}
          <section className="tool-panel" aria-label="跨行重复厂商料号检测">
            <div className="tool-panel-header">
              <h3>跨行重复厂商料号检测</h3>
              <span className={`tool-tag ${report.fieldDups.length > 0 ? 'tag-warn' : 'tag-ok'}`}>
                {report.fieldDups.length > 0
                  ? `发现 ${report.fieldDups.length} 组拆行重复型号`
                  : '无跨组重复'}
              </span>
            </div>

            <div className="tool-note" style={{ marginBottom: 10 }}>
              检测「厂商料号 / MPN」：同一厂商料号跨<strong>多个不同主料组</strong>出现即提示拆行录入（建议在 PLM 中合并行项）；
              仅在同一主料及其替代料组内部重复属于正常结构，不计入问题。
            </div>

            {report.fieldDups.length === 0 ? (
              <div className="tool-empty">未发现跨主料组重复的厂商料号。</div>
            ) : (
              <div className="tool-table-wrap">
                <table className="tool-table">
                  <thead>
                    <tr>
                      {report.isMultiSheet && <th>Sheet</th>}
                      <th>厂商料号 (MPN)</th>
                      <th>跨主料组 / 行数</th>
                      <th>出现位置（Excel行号 / 料号）与合并建议</th>
                      {hasTargetSession && <th>联动定位</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {report.fieldDups.map(fdup => {
                      const mergedRefs = Array.from(
                        new Set(fdup.occurrences.flatMap(item => item.refs)),
                      )
                      return (
                        <tr key={`${fdup.sheet}-${fdup.mpn}`}>
                          {report.isMultiSheet && <td className="mono">{fdup.sheet}</td>}
                          <td className="mono" style={{ fontWeight: 650 }}>
                            {fdup.mpn}
                          </td>
                          <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                            {fdup.groupCount} 组 / {fdup.count} 行
                          </td>
                          <td style={{ lineHeight: 1.65 }}>
                            <div style={{ color: 'var(--muted)', fontSize: 11.5, marginBottom: 3 }}>
                              {fdup.reason}
                            </div>
                            <div>
                              {fdup.occurrences.map((occ, idx) => (
                                <span key={`${occ.excelRow}-${idx}`}>
                                  {idx > 0 ? '；' : ''}
                                  <span className="mono">行 {occ.excelRow}</span>（
                                  <span className="mono">{occ.pn || '无内码'}</span>
                                  {occ.isAlt ? '，替代料' : ''}
                                  {occ.isDnp ? '，DNP' : ''}
                                  ，用量 {formatBomNumber(occ.qty)}）
                                </span>
                              ))}
                            </div>
                          </td>
                          {hasTargetSession && (
                            <td style={{ whiteSpace: 'nowrap' }}>
                              {mergedRefs.length > 0 ? (
                                <button
                                  type="button"
                                  className="tool-btn-sm"
                                  onClick={() => onProbeRefs(mergedRefs)}
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                                >
                                  <Crosshair size={12} />
                                  <span>定位位号 ({mergedRefs.length})</span>
                                </button>
                              ) : (
                                <span style={{ color: 'var(--muted)' }}>—</span>
                              )}
                            </td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Panel 4: Hardware Category & Package Footprint Sanity Warnings */}
          <section className="tool-panel" aria-label="器件品类与封装一致性防呆预警">
            <div className="tool-panel-header">
              <h3>器件品类 / 封装一致性防呆预警</h3>
              <span
                className={`tool-tag ${report.sanityWarnings.length > 0 ? 'tag-bad' : 'tag-ok'}`}
              >
                {report.sanityWarnings.length > 0
                  ? `发现 ${report.sanityWarnings.length} 条防呆预警`
                  : '无防呆异常'}
              </span>
            </div>

            <div className="tool-note" style={{ marginBottom: 10 }}>
              自动校验位号前缀（<span className="mono">R / C / L / FB</span>，排除连接器{' '}
              <span className="mono">CN/CON</span> 等）与物料名称规格描述是否错挂异类器件，并核查名称与规格中的英制贴片封装（
              <span className="mono">01005 ~ 2512</span>）是否冲突。
            </div>

            {report.sanityWarnings.length === 0 ? (
              <div className="tool-empty">未发现器件品类或贴片封装一致性防呆异常。</div>
            ) : (
              <div className="tool-table-wrap">
                <table className="tool-table">
                  <thead>
                    <tr>
                      {report.isMultiSheet && <th>Sheet</th>}
                      <th>预警类型</th>
                      <th>Excel行号</th>
                      <th>料号</th>
                      <th>中文名称</th>
                      <th>规格描述</th>
                      <th>防呆预警详情</th>
                      <th>位号{hasTargetSession ? '（点击联动定位）' : ''}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.sanityWarnings.map((warning, idx) => (
                      <tr key={`${warning.sheet}-${warning.excelRow}-${warning.kind}-${idx}`}>
                        {report.isMultiSheet && <td className="mono">{warning.sheet}</td>}
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {warning.kind === 'category_mismatch' ? (
                            <span className="tool-tag tag-bad">品类错配</span>
                          ) : (
                            <span className="tool-tag tag-warn">封装冲突</span>
                          )}
                        </td>
                        <td className="mono">{warning.excelRow}</td>
                        <td className="mono">{warning.pn || warning.mpn || '—'}</td>
                        <td>{warning.name || '—'}</td>
                        <td>{warning.spec || '—'}</td>
                        <td style={{ fontWeight: 600 }}>{warning.message}</td>
                        <td>
                          <RefTokenDisplay
                            refs={warning.refs}
                            hasTargetSession={hasTargetSession}
                            onProbeRefs={onProbeRefs}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
