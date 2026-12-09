import { useMemo, useState } from 'react'
import {
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Plus,
  Search,
  Sliders,
  X,
} from 'lucide-react'
import type { ToolComponentProps } from './registry.ts'
import {
  addCustomBuckPreset,
  filterBuckPresets,
  getAllBuckPresets,
  loadCustomBuckPresets,
  QUICK_VFB_FILTERS,
  removeCustomBuckPreset,
  type BuckPreset,
  type BuckPresetKind,
} from './buckPresets.ts'
import {
  calculateForwardDivider,
  formatCurrentUa,
  formatPowerMw,
  formatResistance,
  formatResistanceCompact,
  formatSignedPercent,
  formatVoltageDelta,
  OPTIMAL_RANGE_PRESETS,
  parseResistanceInput,
  QUICK_FIXED_RESISTOR_CHIPS,
  QUICK_VIN_VALUES,
  QUICK_VOUT_VALUES,
  solveFixedResistor,
  solveOptimalPair,
  type ComboResistorCandidate,
  type DividerTopology,
  type ResistorSeries,
  type ResistorSide,
} from './resistorDivider.ts'

export default function ResistorDividerTool(_props: ToolComponentProps) {
  // ---- Buck / LDO Presets State ----
  const [customPresets, setCustomPresets] = useState<BuckPreset[]>(() => loadCustomBuckPresets())
  const [presetExpanded, setPresetExpanded] = useState<boolean>(true)
  const [presetQuery, setPresetQuery] = useState<string>('')
  const [vfbQuickFilter, setVfbQuickFilter] = useState<number | null>(null)
  const [onlyCustomFilter, setOnlyCustomFilter] = useState<boolean>(false)
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>('silergy-sy8089a')

  // ---- Custom Chip Inline Form State ----
  const [showAddForm, setShowAddForm] = useState<boolean>(false)
  const [newPartNumber, setNewPartNumber] = useState<string>('')
  const [newBrand, setNewBrand] = useState<string>('')
  const [newKind, setNewKind] = useState<BuckPresetKind>('Buck')
  const [newVfb, setNewVfb] = useState<string>('0.6')
  const [newFixedSide, setNewFixedSide] = useState<'' | ResistorSide>('R2')
  const [newFixedOhmsText, setNewFixedOhmsText] = useState<string>('100k')
  const [newVinRange, setNewVinRange] = useState<string>('')
  const [newIoutMax, setNewIoutMax] = useState<string>('')
  const [newNote, setNewNote] = useState<string>('')
  const [formError, setFormError] = useState<string | null>(null)

  // ---- Calculator Shared State ----
  const [topology, setTopology] = useState<DividerTopology>('feedback')
  const [calcTab, setCalcTab] = useState<'fixed' | 'optimal' | 'forward'>('fixed')
  const [series, setSeries] = useState<ResistorSeries>('E96')
  const [voutInput, setVoutInput] = useState<string>('3.3')
  const [vfbInput, setVfbInput] = useState<string>('0.6')
  const [vinInput, setVinInput] = useState<string>('12')

  // ---- Tab 1: Fixed R1/R2 Solver State ----
  const [fixedSide, setFixedSide] = useState<ResistorSide>('R2')
  const [fixedResistorInput, setFixedResistorInput] = useState<string>('49.9k')

  // ---- Tab 2: Optimal Pair State ----
  const [optMinInput, setOptMinInput] = useState<string>('1k')
  const [optMaxInput, setOptMaxInput] = useState<string>('1M')

  // ---- Tab 3: Forward Divider (with Parallel Fine-Tune) State ----
  const [fwdR1aInput, setFwdR1aInput] = useState<string>('226k')
  const [fwdR1bInput, setFwdR1bInput] = useState<string>('')
  const [fwdR2aInput, setFwdR2aInput] = useState<string>('49.9k')
  const [fwdR2bInput, setFwdR2bInput] = useState<string>('')
  const [fwdNominalInput, setFwdNominalInput] = useState<string>('3.3')

  const allPresets = useMemo(() => getAllBuckPresets(customPresets), [customPresets])

  const filteredPresets = useMemo(() => {
    const base = onlyCustomFilter ? allPresets.filter(p => p.custom) : allPresets
    return filterBuckPresets(base, presetQuery, vfbQuickFilter)
  }, [allPresets, onlyCustomFilter, presetQuery, vfbQuickFilter])

  const selectedPreset = useMemo(
    () => allPresets.find(item => item.id === selectedPresetId) ?? null,
    [allPresets, selectedPresetId],
  )

  // ---- Parsed Inputs ----
  const vTargetNum = Number(voutInput.trim())
  const vRefOrInNum = Number((topology === 'feedback' ? vfbInput : vinInput).trim())
  const fixedOhmsParsed = parseResistanceInput(fixedResistorInput)

  const fixedResult = useMemo(() => {
    if (!voutInput.trim() || !(topology === 'feedback' ? vfbInput.trim() : vinInput.trim())) {
      return { ok: false as const, error: '请输入目标输出电压与基准/输入电压。' }
    }
    if (fixedOhmsParsed === null) {
      return {
        ok: false as const,
        error: `无法解析固定电阻“${fixedResistorInput}”，支持如 10k、4.7k、4k7、49.9kΩ、120R、1M 格式。`,
      }
    }
    return solveFixedResistor({
      topology,
      vTarget: vTargetNum,
      vRefOrIn: vRefOrInNum,
      fixedSide,
      fixedOhms: fixedOhmsParsed,
      series,
      singleLimit: 6,
      comboLimit: 4,
    })
  }, [
    fixedOhmsParsed,
    fixedResistorInput,
    fixedSide,
    series,
    topology,
    vRefOrInNum,
    vTargetNum,
    vfbInput,
    vinInput,
    voutInput,
  ])

  const optMinParsed = parseResistanceInput(optMinInput)
  const optMaxParsed = parseResistanceInput(optMaxInput)

  const optimalResult = useMemo(() => {
    if (!voutInput.trim() || !(topology === 'feedback' ? vfbInput.trim() : vinInput.trim())) {
      return { ok: false as const, error: '请输入目标输出电压与基准/输入电压。' }
    }
    if (optMinParsed === null || optMaxParsed === null) {
      return { ok: false as const, error: '请输入有效的阻值搜索下限与上限（如 1k ~ 1M）。' }
    }
    return solveOptimalPair({
      topology,
      vTarget: vTargetNum,
      vRefOrIn: vRefOrInNum,
      series,
      minOhms: optMinParsed,
      maxOhms: optMaxParsed,
      limit: 15,
    })
  }, [
    optMaxParsed,
    optMinParsed,
    series,
    topology,
    vRefOrInNum,
    vTargetNum,
    vfbInput,
    vinInput,
    voutInput,
  ])

  const fwdR1aParsed = parseResistanceInput(fwdR1aInput)
  const fwdR1bParsed = fwdR1bInput.trim() ? parseResistanceInput(fwdR1bInput) : null
  const fwdR2aParsed = parseResistanceInput(fwdR2aInput)
  const fwdR2bParsed = fwdR2bInput.trim() ? parseResistanceInput(fwdR2bInput) : null
  const fwdNominalParsed = fwdNominalInput.trim() ? Number(fwdNominalInput.trim()) : null

  const forwardResult = useMemo(() => {
    if (!(topology === 'feedback' ? vfbInput.trim() : vinInput.trim())) {
      return {
        ok: false as const,
        error: topology === 'feedback' ? '请输入芯片反馈基准电压 Vfb。' : '请输入分压输入电压 Vin。',
      }
    }
    if (fwdR1aParsed === null) {
      return { ok: false as const, error: '请输入有效的上分压主电阻 R1（如 100k、4k7、0R）。' }
    }
    if (fwdR1bInput.trim() && fwdR1bParsed === null) {
      return { ok: false as const, error: 'R1 并联电阻格式无效（不贴请留空）。' }
    }
    if (fwdR2aParsed === null) {
      return { ok: false as const, error: '请输入有效的下分压主电阻 R2（如 22.1k、10k）。' }
    }
    if (fwdR2bInput.trim() && fwdR2bParsed === null) {
      return { ok: false as const, error: 'R2 并联电阻格式无效（不贴请留空）。' }
    }
    return calculateForwardDivider({
      topology,
      vRefOrIn: vRefOrInNum,
      r1aOhms: fwdR1aParsed,
      r1bOhms: fwdR1bParsed,
      r2aOhms: fwdR2aParsed,
      r2bOhms: fwdR2bParsed,
      vNominal: fwdNominalParsed,
    })
  }, [
    fwdNominalParsed,
    fwdR1aParsed,
    fwdR1bInput,
    fwdR1bParsed,
    fwdR2aParsed,
    fwdR2bInput,
    fwdR2bParsed,
    topology,
    vRefOrInNum,
    vfbInput,
    vinInput,
  ])

  // ---- Handlers ----
  function handleApplyPreset(preset: BuckPreset) {
    setSelectedPresetId(preset.id)
    setTopology('feedback')
    setVfbInput(String(preset.vfb))
    if (preset.fixedSide) {
      setFixedSide(preset.fixedSide)
    }
    if (preset.recommendedFixedOhms !== undefined && preset.recommendedFixedOhms > 0) {
      setFixedResistorInput(formatResistanceCompact(preset.recommendedFixedOhms))
    }
  }

  function handleSaveCustomPreset() {
    const partNumber = newPartNumber.trim()
    const vfbVal = Number(newVfb.trim())
    if (!partNumber) {
      setFormError('请填写芯片型号（如 SY8089A、MP2315）。')
      return
    }
    if (!Number.isFinite(vfbVal) || vfbVal <= 0 || vfbVal > 30) {
      setFormError('请填写合理的基准电压 Vfb（0 < Vfb ≤ 30V）。')
      return
    }
    let parsedRecOhms: number | undefined
    if (newFixedSide && newFixedOhmsText.trim()) {
      const parsed = parseResistanceInput(newFixedOhmsText)
      if (parsed === null || parsed <= 0) {
        setFormError('推荐固定阻值格式无效，可填如 10k、49.9k、100k、120R，或留空。')
        return
      }
      parsedRecOhms = parsed
    }

    const updated = addCustomBuckPreset({
      partNumber,
      brand: newBrand.trim() || '自建芯片',
      kind: newKind,
      vfb: vfbVal,
      fixedSide: newFixedSide || undefined,
      recommendedFixedOhms: parsedRecOhms,
      vinRange: newVinRange.trim() || undefined,
      ioutMax: newIoutMax.trim() || undefined,
      note: newNote.trim() || '用户自定义录入芯片基准',
    })
    setCustomPresets(updated)
    setFormError(null)
    setShowAddForm(false)
    setNewPartNumber('')
    setNewNote('')

    if (updated.length > 0) {
      handleApplyPreset(updated[0])
    }
  }

  function handleDeleteCustomPreset(id: string) {
    const updated = removeCustomBuckPreset(id)
    setCustomPresets(updated)
    if (selectedPresetId === id) {
      setSelectedPresetId(null)
    }
  }

  function sendPairToForward(r1Ohms: number, r2Ohms: number, r1bOhms?: number, r2bOhms?: number) {
    setFwdR1aInput(formatResistanceCompact(r1Ohms))
    setFwdR1bInput(r1bOhms !== undefined ? formatResistanceCompact(r1bOhms) : '')
    setFwdR2aInput(formatResistanceCompact(r2Ohms))
    setFwdR2bInput(r2bOhms !== undefined ? formatResistanceCompact(r2bOhms) : '')
    if (voutInput.trim()) {
      setFwdNominalInput(voutInput.trim())
    }
    setCalcTab('forward')
  }

  function sendComboToForward(combo: ComboResistorCandidate) {
    if (combo.mode === 'parallel') {
      if (fixedSide === 'R2' && fixedOhmsParsed !== null) {
        sendPairToForward(combo.raOhms, fixedOhmsParsed, combo.rbOhms, undefined)
      } else if (fixedSide === 'R1' && fixedOhmsParsed !== null) {
        sendPairToForward(fixedOhmsParsed, combo.raOhms, undefined, combo.rbOhms)
      }
    } else {
      sendPairToForward(combo.r1Ohms, combo.r2Ohms)
    }
  }

  function getErrorBadgeClass(absPct: number): string {
    if (absPct <= 0.5) {
      return 'tool-tag tag-ok'
    }
    if (absPct <= 1.5) {
      return 'tool-tag tag-info'
    }
    if (absPct <= 3.0) {
      return 'tool-tag tag-warn'
    }
    return 'tool-tag tag-bad'
  }

  // Live schematic labels for zero confusion between R1 (upper) and R2 (lower)
  const schematicR1Text =
    calcTab === 'fixed'
      ? fixedSide === 'R1'
        ? `R1 (已知固定: ${fixedOhmsParsed !== null ? formatResistance(fixedOhmsParsed) : '?'})`
        : `R1 (待求上分压${fixedResult.ok && fixedResult.singles[0] ? ` ≈ ${fixedResult.singles[0].formatted}` : ''})`
      : calcTab === 'forward' && forwardResult.ok
        ? `R1_eq = ${forwardResult.r1EqFormatted}`
        : optimalResult.ok && optimalResult.candidates[0]
          ? `R1 推荐 = ${optimalResult.candidates[0].r1Formatted}`
          : 'R1 (上分压电阻)'

  const schematicR2Text =
    calcTab === 'fixed'
      ? fixedSide === 'R2'
        ? `R2 (已知固定: ${fixedOhmsParsed !== null ? formatResistance(fixedOhmsParsed) : '?'})`
        : `R2 (待求下分压${fixedResult.ok && fixedResult.singles[0] ? ` ≈ ${fixedResult.singles[0].formatted}` : ''})`
      : calcTab === 'forward' && forwardResult.ok
        ? `R2_eq = ${forwardResult.r2EqFormatted}`
        : optimalResult.ok && optimalResult.candidates[0]
          ? `R2 推荐 = ${optimalResult.candidates[0].r2Formatted}`
          : 'R2 (下分压电阻)'

  return (
    <div className="tool-page">
      {/* ==================== 1. 常用 Buck / LDO 芯片预设库面板 ==================== */}
      <section className="tool-panel">
        <div className="tool-panel-header" style={{ marginBottom: presetExpanded ? 10 : 0 }}>
          <div className="tool-row" style={{ gap: 8 }}>
            <Cpu size={16} style={{ color: 'var(--accent)' }} />
            <h2>常用电源芯片反馈基准库（Buck / 可调 LDO / Boost）</h2>
            <span className="tool-tag tag-info">{allPresets.length} 款预设</span>
            {customPresets.length > 0 && (
              <span className="tool-tag tag-purple">含自建 {customPresets.length} 款</span>
            )}
          </div>
          <div className="tool-row" style={{ gap: 8 }}>
            <button
              type="button"
              className={showAddForm ? 'tool-btn is-active' : 'tool-btn-primary'}
              style={{ height: 30, padding: '0 12px', fontSize: 12 }}
              onClick={() => {
                setPresetExpanded(true)
                setShowAddForm(prev => !prev)
                setFormError(null)
              }}
            >
              <Plus size={14} />
              录入常用芯片
            </button>
            <button
              type="button"
              className="tool-btn-sm"
              onClick={() => setPresetExpanded(prev => !prev)}
            >
              {presetExpanded ? (
                <>
                  <ChevronUp size={13} /> 收起预设库
                </>
              ) : (
                <>
                  <ChevronDown size={13} /> 展开预设库
                </>
              )}
            </button>
          </div>
        </div>

        {presetExpanded && (
          <>
            {/* Inline Custom Preset Form */}
            {showAddForm && (
              <div
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                  borderRadius: 9,
                  padding: '13px 14px',
                  marginBottom: 12,
                }}
              >
                <div
                  className="tool-row"
                  style={{ justifyContent: 'space-between', marginBottom: 10 }}
                >
                  <strong style={{ fontSize: 12.5 }}>
                    录入团队常用 Buck / LDO 芯片（自动保存在本机浏览器）
                  </strong>
                  <button
                    type="button"
                    className="tool-btn-sm"
                    onClick={() => {
                      setShowAddForm(false)
                      setFormError(null)
                    }}
                  >
                    <X size={13} /> 取消
                  </button>
                </div>

                <div className="tool-grid-4" style={{ marginBottom: 10 }}>
                  <div className="tool-field">
                    <label>芯片型号 *</label>
                    <input
                      type="text"
                      className="tool-input"
                      placeholder="如 SY8105 / MP2330"
                      value={newPartNumber}
                      onChange={e => setNewPartNumber(e.target.value)}
                    />
                  </div>
                  <div className="tool-field">
                    <label>品牌 / 厂商</label>
                    <input
                      type="text"
                      className="tool-input"
                      placeholder="如 Silergy / TI / MPS"
                      value={newBrand}
                      onChange={e => setNewBrand(e.target.value)}
                    />
                  </div>
                  <div className="tool-field">
                    <label>拓扑类型</label>
                    <select
                      className="tool-select"
                      value={newKind}
                      onChange={e => setNewKind(e.target.value as BuckPresetKind)}
                    >
                      <option value="Buck">Buck (降压)</option>
                      <option value="LDO">LDO (可调线性稳压)</option>
                      <option value="Boost">Boost (升压)</option>
                    </select>
                  </div>
                  <div className="tool-field">
                    <label>反馈基准 Vfb (V) *</label>
                    <input
                      type="number"
                      step="0.001"
                      className="tool-input mono"
                      placeholder="如 0.6 或 0.8"
                      value={newVfb}
                      onChange={e => setNewVfb(e.target.value)}
                    />
                  </div>
                </div>

                <div className="tool-grid-4" style={{ marginBottom: 10 }}>
                  <div className="tool-field">
                    <label>手册常用固定端</label>
                    <select
                      className="tool-select"
                      value={newFixedSide}
                      onChange={e => setNewFixedSide(e.target.value as '' | ResistorSide)}
                    >
                      <option value="R2">固定下分压 R2 求 R1</option>
                      <option value="R1">固定上分压 R1 求 R2</option>
                      <option value="">不指定固定端</option>
                    </select>
                  </div>
                  <div className="tool-field">
                    <label>推荐固定阻值</label>
                    <input
                      type="text"
                      className="tool-input mono"
                      placeholder="如 49.9k / 100k / 10k"
                      disabled={!newFixedSide}
                      value={newFixedOhmsText}
                      onChange={e => setNewFixedOhmsText(e.target.value)}
                    />
                  </div>
                  <div className="tool-field">
                    <label>输入电压范围（选填）</label>
                    <input
                      type="text"
                      className="tool-input"
                      placeholder="如 4.5~18V"
                      value={newVinRange}
                      onChange={e => setNewVinRange(e.target.value)}
                    />
                  </div>
                  <div className="tool-field">
                    <label>最大输出电流（选填）</label>
                    <input
                      type="text"
                      className="tool-input"
                      placeholder="如 3A"
                      value={newIoutMax}
                      onChange={e => setNewIoutMax(e.target.value)}
                    />
                  </div>
                </div>

                <div className="tool-row" style={{ alignItems: 'flex-end', gap: 10 }}>
                  <div className="tool-field" style={{ flex: 1 }}>
                    <label>规格书设计备注（选填，如 R2 上限、前馈电容 Cff 要求）</label>
                    <input
                      type="text"
                      className="tool-input"
                      placeholder="如 手册建议固定 R2=22.1kΩ，R1 并联 22pF 前馈电容"
                      value={newNote}
                      onChange={e => setNewNote(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="tool-btn-primary"
                    onClick={handleSaveCustomPreset}
                  >
                    <Check size={14} /> 保存并套用芯片
                  </button>
                </div>

                {formError && (
                  <div className="tool-banner is-bad" style={{ marginTop: 10, padding: '8px 12px' }}>
                    {formError}
                  </div>
                )}
              </div>
            )}

            {/* Search & Quick Vfb Filter Row */}
            <div className="tool-row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
              <div style={{ position: 'relative', flex: '1 1 280px', maxWidth: 420 }}>
                <Search
                  size={14}
                  style={{
                    position: 'absolute',
                    left: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--muted)',
                    pointerEvents: 'none',
                  }}
                />
                <input
                  type="text"
                  className="tool-input"
                  style={{ width: '100%', paddingLeft: 30 }}
                  placeholder="搜索芯片型号 / 品牌 / Vfb，如 SY8089、TPS562200、0.6V..."
                  value={presetQuery}
                  onChange={e => setPresetQuery(e.target.value)}
                />
              </div>

              <div className="tool-row" style={{ gap: 5 }}>
                <span className="tool-note" style={{ marginRight: 2 }}>
                  按 Vfb 筛选：
                </span>
                <button
                  type="button"
                  className={`tool-chip-btn ${vfbQuickFilter === null && !onlyCustomFilter ? 'is-active' : ''}`}
                  onClick={() => {
                    setVfbQuickFilter(null)
                    setOnlyCustomFilter(false)
                  }}
                >
                  全部
                </button>
                {QUICK_VFB_FILTERS.map(v => (
                  <button
                    key={v}
                    type="button"
                    className={`tool-chip-btn ${vfbQuickFilter === v ? 'is-active' : ''}`}
                    onClick={() =>
                      setVfbQuickFilter(prev => (prev === v ? null : v))
                    }
                  >
                    {v}V
                  </button>
                ))}
                {customPresets.length > 0 && (
                  <button
                    type="button"
                    className={`tool-chip-btn ${onlyCustomFilter ? 'is-active' : ''}`}
                    onClick={() => setOnlyCustomFilter(prev => !prev)}
                  >
                    自建 ({customPresets.length})
                  </button>
                )}
              </div>
            </div>

            {/* Compact Scrollable Preset Grid */}
            {filteredPresets.length === 0 ? (
              <div className="tool-empty" style={{ padding: '16px 12px' }}>
                未找到匹配的芯片预设，可点击右上角「录入常用芯片」添加。
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(225px, 1fr))',
                  gap: 8,
                  maxHeight: 220,
                  overflowY: 'auto',
                  padding: 2,
                }}
              >
                {filteredPresets.map(preset => {
                  const isSelected = preset.id === selectedPresetId && topology === 'feedback'
                  return (
                    <div
                      key={preset.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => handleApplyPreset(preset)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          handleApplyPreset(preset)
                        }
                      }}
                      style={{
                        textAlign: 'left',
                        padding: '8px 10px',
                        borderRadius: 8,
                        border: isSelected
                          ? '1.5px solid var(--accent)'
                          : '1px solid var(--border)',
                        background: isSelected ? 'var(--accent-soft)' : 'var(--surface-subtle)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                        position: 'relative',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                        }}
                      >
                        <strong
                          className="mono"
                          style={{
                            fontSize: 12.5,
                            color: isSelected ? 'var(--accent)' : 'var(--text)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {preset.partNumber}
                        </strong>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <span className="tool-tag tag-info mono">Vfb={preset.vfb}V</span>
                          {preset.custom && (
                            <button
                              type="button"
                              title="删除此自建芯片预设"
                              className="tool-btn-sm"
                              style={{
                                height: 19,
                                minWidth: 19,
                                padding: '0 3px',
                                color: '#c81e1e',
                              }}
                              onClick={e => {
                                e.stopPropagation()
                                handleDeleteCustomPreset(preset.id)
                              }}
                            >
                              <X size={11} />
                            </button>
                          )}
                        </div>
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          fontSize: 11,
                          color: 'var(--muted)',
                        }}
                      >
                        <span>
                          {preset.brand} · {preset.kind}
                          {preset.ioutMax ? ` · ${preset.ioutMax}` : ''}
                        </span>
                        {preset.fixedSide && preset.recommendedFixedOhms ? (
                          <span className="mono">
                            荐{preset.fixedSide}={formatResistanceCompact(preset.recommendedFixedOhms)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </>
        )}

        {/* Active Preset Datasheet Banner */}
        {selectedPreset && topology === 'feedback' && (
          <div
            className="tool-banner is-ok"
            style={{
              marginTop: 10,
              padding: '9px 13px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ flex: '1 1 420px', fontSize: 12.5 }}>
              <strong>
                当前套用：{selectedPreset.brand} {selectedPreset.partNumber}（{selectedPreset.kind}
                {selectedPreset.vinRange ? `，Vin ${selectedPreset.vinRange}` : ''}
                {selectedPreset.ioutMax ? `，${selectedPreset.ioutMax}` : ''}）
              </strong>
              <span style={{ marginLeft: 8 }} className="mono">
                Vfb = {selectedPreset.vfb} V
              </span>
              {selectedPreset.fixedSide && selectedPreset.recommendedFixedOhms ? (
                <span style={{ marginLeft: 8 }} className="mono">
                  | 推荐固定 {selectedPreset.fixedSide} ={' '}
                  {formatResistance(selectedPreset.recommendedFixedOhms)}
                </span>
              ) : null}
              <div style={{ marginTop: 2, opacity: 0.92 }}>手册要点：{selectedPreset.note}</div>
            </div>
            <button
              type="button"
              className="tool-btn-sm"
              onClick={() => setSelectedPresetId(null)}
            >
              取消芯片绑定
            </button>
          </div>
        )}
      </section>

      {/* ==================== 2. 拓扑切换 + 原理图定义（R1 上 / R2 下零歧义） ==================== */}
      <section className="tool-panel">
        <div className="tool-grid-2" style={{ alignItems: 'center' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="tool-row" style={{ justifyContent: 'space-between' }}>
              <span style={{ fontSize: 13, fontWeight: 650 }}>电路拓扑与电阻位号约定</span>
              <div className="tool-pills">
                <button
                  type="button"
                  className={`tool-pill ${topology === 'feedback' ? 'is-active' : ''}`}
                  onClick={() => setTopology('feedback')}
                >
                  Buck / LDO 反馈分压
                </button>
                <button
                  type="button"
                  className={`tool-pill ${topology === 'divider' ? 'is-active' : ''}`}
                  onClick={() => setTopology('divider')}
                >
                  普通电阻分压（ADC / 信号采样）
                </button>
              </div>
            </div>

            <div className="tool-note" style={{ fontSize: 12 }}>
              {topology === 'feedback' ? (
                <>
                  <strong>反馈拓扑约定：</strong>
                  <code className="mono">R1</code> 固定代表<strong>上分压电阻（Vout → FB）</strong>，
                  <code className="mono">R2</code> 固定代表<strong>下分压电阻（FB → GND）</strong>；满足{' '}
                  <strong className="mono">Vout = Vfb × (1 + R1 / R2)</strong>。
                </>
              ) : (
                <>
                  <strong>采样分压约定：</strong>
                  <code className="mono">R1</code> 固定代表<strong>上臂串联电阻（Vin → Vout）</strong>，
                  <code className="mono">R2</code> 固定代表<strong>下臂对地电阻（Vout → GND）</strong>；满足{' '}
                  <strong className="mono">Vout = Vin × R2 / (R1 + R2)</strong>。
                </>
              )}
            </div>

            <div
              className="mono"
              style={{
                padding: '7px 11px',
                borderRadius: 7,
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border)',
                fontSize: 12,
                overflowX: 'auto',
                whiteSpace: 'nowrap',
              }}
            >
              {topology === 'feedback'
                ? `Vout (${voutInput || '?'}V) ──[ R1 上分压 ]──┬──▶ FB (Vfb=${vfbInput || '?'}V)   |   └──[ R2 下分压 ]── GND`
                : `Vin (${vinInput || '?'}V) ──[ R1 上臂 ]──┬──▶ Vout (${voutInput || '?'}V)   |   └──[ R2 下臂 ]── GND`}
            </div>
          </div>

          {/* Crisp SVG Schematic Mini-Diagram */}
          <div
            style={{
              background: 'var(--surface-subtle)',
              border: '1px solid var(--border)',
              borderRadius: 9,
              padding: '8px 12px',
              display: 'flex',
              justifyContent: 'center',
            }}
          >
            <svg
              viewBox="0 0 430 128"
              style={{ width: '100%', maxWidth: 430, height: 118, display: 'block' }}
              aria-label="分压电阻拓扑示意图"
            >
              {/* Top node input line */}
              <circle cx="28" cy="24" r="4" fill="var(--accent)" />
              <text x="38" y="20" fontSize="12" fontWeight="700" fill="var(--accent)">
                {topology === 'feedback'
                  ? `Vout = ${voutInput || '?'} V`
                  : `Vin = ${vinInput || '?'} V`}
              </text>
              <line x1="32" y1="24" x2="176" y2="24" stroke="var(--text)" strokeWidth="1.8" />
              <line x1="176" y1="24" x2="176" y2="34" stroke="var(--text)" strokeWidth="1.8" />

              {/* R1 box */}
              <rect
                x="162"
                y="34"
                width="28"
                height="26"
                rx="3"
                fill="var(--surface)"
                stroke={
                  calcTab === 'fixed' && fixedSide === 'R1' ? 'var(--accent)' : 'var(--text)'
                }
                strokeWidth="2"
              />
              <text x="200" y="51" fontSize="11.5" fontWeight="600" fill="var(--text)">
                {schematicR1Text}
              </text>

              {/* Mid node (FB or Vout) */}
              <line x1="176" y1="60" x2="176" y2="76" stroke="var(--text)" strokeWidth="1.8" />
              <circle cx="176" cy="68" r="3.5" fill="var(--accent)" />
              <line x1="176" y1="68" x2="278" y2="68" stroke="var(--accent)" strokeWidth="1.8" />
              <polygon points="278,68 271,64 271,72" fill="var(--accent)" />
              <text x="284" y="72" fontSize="12" fontWeight="700" fill="var(--accent)">
                {topology === 'feedback'
                  ? `FB (${vfbInput || '?'} V)`
                  : `Vout (${calcTab === 'forward' && forwardResult.ok ? forwardResult.vout.toFixed(3) : voutInput || '?'} V)`}
              </text>

              {/* R2 box */}
              <rect
                x="162"
                y="76"
                width="28"
                height="26"
                rx="3"
                fill="var(--surface)"
                stroke={
                  calcTab === 'fixed' && fixedSide === 'R2' ? 'var(--accent)' : 'var(--text)'
                }
                strokeWidth="2"
              />
              <text x="200" y="93" fontSize="11.5" fontWeight="600" fill="var(--text)">
                {schematicR2Text}
              </text>

              {/* GND symbol */}
              <line x1="176" y1="102" x2="176" y2="113" stroke="var(--text)" strokeWidth="1.8" />
              <line x1="163" y1="113" x2="189" y2="113" stroke="var(--text)" strokeWidth="1.8" />
              <line x1="168" y1="118" x2="184" y2="118" stroke="var(--text)" strokeWidth="1.6" />
              <line x1="172" y1="123" x2="180" y2="123" stroke="var(--text)" strokeWidth="1.5" />
              <text x="132" y="120" fontSize="11" fill="var(--muted)">
                GND
              </text>
            </svg>
          </div>
        </div>
      </section>

      {/* ==================== 3. 三大计算模式面板 ==================== */}
      <section className="tool-panel">
        <div className="tool-tabs">
          <button
            type="button"
            className={`tool-tab ${calcTab === 'fixed' ? 'is-active' : ''}`}
            onClick={() => setCalcTab('fixed')}
          >
            1. 固定 R1 找 R2 / 固定 R2 找 R1
          </button>
          <button
            type="button"
            className={`tool-tab ${calcTab === 'optimal' ? 'is-active' : ''}`}
            onClick={() => setCalcTab('optimal')}
          >
            2. 双电阻自动寻优（R1 + R2）
          </button>
          <button
            type="button"
            className={`tool-tab ${calcTab === 'forward' ? 'is-active' : ''}`}
            onClick={() => setCalcTab('forward')}
          >
            3. 已知阻值正算电压（含并联微调位）
          </button>
        </div>

        {/* -------------------- TAB 1: 固定一端求另一端 -------------------- */}
        {calcTab === 'fixed' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {/* Prominent Toggle: Known R2 -> Find R1 vs Known R1 -> Find R2 */}
            <div
              className="tool-row"
              style={{
                justifyContent: 'space-between',
                background: 'var(--surface-subtle)',
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid var(--border)',
              }}
            >
              <div className="tool-row" style={{ gap: 8 }}>
                <ArrowRightLeft size={15} style={{ color: 'var(--accent)' }} />
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>求解方向：</span>
                <div className="tool-pills">
                  <button
                    type="button"
                    className={`tool-pill ${fixedSide === 'R2' ? 'is-active' : ''}`}
                    onClick={() => setFixedSide('R2')}
                  >
                    已知 R2 求 R1（常用固定下分压）
                  </button>
                  <button
                    type="button"
                    className={`tool-pill ${fixedSide === 'R1' ? 'is-active' : ''}`}
                    onClick={() => setFixedSide('R1')}
                  >
                    已知 R1 求 R2（常用固定上分压）
                  </button>
                </div>
              </div>

              <div className="tool-row" style={{ gap: 6 }}>
                <span className="tool-note">标准阻值库：</span>
                <div className="tool-pills">
                  <button
                    type="button"
                    className={`tool-pill ${series === 'E96' ? 'is-active' : ''}`}
                    onClick={() => setSeries('E96')}
                  >
                    E96 (1%)
                  </button>
                  <button
                    type="button"
                    className={`tool-pill ${series === 'E24+E96' ? 'is-active' : ''}`}
                    onClick={() => setSeries('E24+E96')}
                  >
                    E24+E96 (合并全库)
                  </button>
                  <button
                    type="button"
                    className={`tool-pill ${series === 'E24' ? 'is-active' : ''}`}
                    onClick={() => setSeries('E24')}
                  >
                    E24 (5%)
                  </button>
                </div>
              </div>
            </div>

            {/* Input Grid */}
            <div className="tool-grid-3">
              {/* Target Vout */}
              <div className="tool-field">
                <label>目标输出电压 Vout (V)</label>
                <input
                  type="number"
                  step="0.01"
                  className="tool-input mono"
                  value={voutInput}
                  onChange={e => setVoutInput(e.target.value)}
                  placeholder="如 3.3"
                />
                <div className="tool-row" style={{ gap: 4, marginTop: 2 }}>
                  {QUICK_VOUT_VALUES.map(v => (
                    <button
                      key={v}
                      type="button"
                      className={`tool-chip-btn ${Number(voutInput) === v ? 'is-active' : ''}`}
                      onClick={() => setVoutInput(String(v))}
                    >
                      {v.toFixed(v % 1 === 0 && v >= 10 ? 0 : 1)}V
                    </button>
                  ))}
                </div>
              </div>

              {/* Vfb or Vin */}
              {topology === 'feedback' ? (
                <div className="tool-field">
                  <label>芯片反馈基准电压 Vfb (V)</label>
                  <input
                    type="number"
                    step="0.001"
                    className="tool-input mono"
                    value={vfbInput}
                    onChange={e => {
                      setVfbInput(e.target.value)
                      setSelectedPresetId(null)
                    }}
                    placeholder="如 0.6 / 0.8"
                  />
                  <div className="tool-row" style={{ gap: 4, marginTop: 2 }}>
                    {QUICK_VFB_FILTERS.map(v => (
                      <button
                        key={v}
                        type="button"
                        className={`tool-chip-btn ${Math.abs(Number(vfbInput) - v) < 1e-6 ? 'is-active' : ''}`}
                        onClick={() => {
                          setVfbInput(String(v))
                          setSelectedPresetId(null)
                        }}
                      >
                        {v}V
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="tool-field">
                  <label>分压输入电压 Vin (V)</label>
                  <input
                    type="number"
                    step="0.1"
                    className="tool-input mono"
                    value={vinInput}
                    onChange={e => setVinInput(e.target.value)}
                    placeholder="如 12 / 24"
                  />
                  <div className="tool-row" style={{ gap: 4, marginTop: 2 }}>
                    {QUICK_VIN_VALUES.map(v => (
                      <button
                        key={v}
                        type="button"
                        className={`tool-chip-btn ${Number(vinInput) === v ? 'is-active' : ''}`}
                        onClick={() => setVinInput(String(v))}
                      >
                        {v}V
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Fixed Resistor Input */}
              <div className="tool-field">
                <label>
                  {fixedSide === 'R2'
                    ? '已知下分压电阻 R2（支持 10k / 4k7 / 49.9k）'
                    : '已知上分压电阻 R1（支持 100k / 40.2k / 120R）'}
                </label>
                <input
                  type="text"
                  className="tool-input mono"
                  value={fixedResistorInput}
                  onChange={e => setFixedResistorInput(e.target.value)}
                  placeholder="如 49.9k、10k、100k、4k7"
                />
                <div className="tool-row" style={{ gap: 4, marginTop: 2 }}>
                  {QUICK_FIXED_RESISTOR_CHIPS.map(chip => {
                    const chipOhms = parseResistanceInput(chip)
                    const active =
                      chipOhms !== null &&
                      fixedOhmsParsed !== null &&
                      Math.abs(chipOhms - fixedOhmsParsed) < 1e-6
                    return (
                      <button
                        key={chip}
                        type="button"
                        className={`tool-chip-btn ${active ? 'is-active' : ''}`}
                        onClick={() => setFixedResistorInput(chip)}
                      >
                        {chip}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Results Area */}
            {!fixedResult.ok ? (
              <div className="tool-banner is-bad">{fixedResult.error}</div>
            ) : (
              <>
                <div className="tool-stats-grid">
                  <div className="tool-stat-card is-accent">
                    <div className="stat-label">
                      理论精确待求 {fixedResult.targetSide}（{fixedResult.targetSide === 'R1' ? '上分压' : '下分压'}）
                    </div>
                    <div className="stat-value mono">{fixedResult.idealFormatted}</div>
                    <div className="stat-sub mono">
                      R1 / R2 理论比 = {fixedResult.idealRatioR1ToR2.toFixed(4)}
                    </div>
                  </div>

                  {fixedResult.singles[0] && (
                    <>
                      <div className="tool-stat-card is-ok">
                        <div className="stat-label">
                          最优单颗 {series} 标准 {fixedResult.targetSide}
                        </div>
                        <div className="stat-value mono">{fixedResult.singles[0].formatted}</div>
                        <div className="stat-sub mono">
                          实得 Vout = {fixedResult.singles[0].actualVout.toFixed(4)} V
                        </div>
                      </div>

                      <div
                        className={`tool-stat-card ${
                          Math.abs(fixedResult.singles[0].errorPercent) <= 1
                            ? 'is-ok'
                            : Math.abs(fixedResult.singles[0].errorPercent) <= 2.5
                              ? 'is-warn'
                              : 'is-bad'
                        }`}
                      >
                        <div className="stat-label">单颗选型输出偏差</div>
                        <div className="stat-value mono">
                          {formatSignedPercent(fixedResult.singles[0].errorPercent)}
                        </div>
                        <div className="stat-sub mono">
                          ΔV = {formatVoltageDelta(fixedResult.singles[0].errorVolts)}
                        </div>
                      </div>

                      <div
                        className={`tool-stat-card ${
                          fixedResult.singles[0].dividerCurrentUa < 2 ? 'is-warn' : ''
                        }`}
                      >
                        <div className="stat-label">分压支路偏置电流</div>
                        <div className="stat-value mono">
                          {formatCurrentUa(fixedResult.singles[0].dividerCurrentUa)}
                        </div>
                        <div className="stat-sub">
                          {fixedResult.singles[0].dividerCurrentUa < 2
                            ? '偏小 (<2µA)，注意 FB 漏电流误差'
                            : `总功耗 ${formatPowerMw(fixedResult.singles[0].powerR1Mw + fixedResult.singles[0].powerR2Mw)}`}
                        </div>
                      </div>
                    </>
                  )}

                  {fixedResult.combos[0] && (
                    <div className="tool-stat-card is-purple">
                      <div className="stat-label">
                        双阻{fixedResult.combos[0].mode === 'parallel' ? '并联' : '串联'}微调最优
                      </div>
                      <div className="stat-value mono" style={{ fontSize: 15.5 }}>
                        {fixedResult.combos[0].expression}
                      </div>
                      <div className="stat-sub mono">
                        Vout = {fixedResult.combos[0].actualVout.toFixed(4)} V (
                        {formatSignedPercent(fixedResult.combos[0].errorPercent)})
                      </div>
                    </div>
                  )}
                </div>

                {/* Single Standard Resistor Candidates Table */}
                <div>
                  <div className="tool-row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                    <h3>
                      单颗标准电阻就近选型（固定 {fixedResult.fixedSide} = {fixedResult.fixedFormatted}，求{' '}
                      {fixedResult.targetSide} · Top {fixedResult.singles.length}）
                    </h3>
                    <span className="tool-note">按 |实得 Vout - 目标 Vout| 升序排列</span>
                  </div>
                  <div className="tool-table-wrap">
                    <table className="tool-table">
                      <thead>
                        <tr>
                          <th>排序</th>
                          <th>推荐 {fixedResult.targetSide} 标准阻值</th>
                          <th>上分压 R1</th>
                          <th>下分压 R2</th>
                          <th>实得输出 Vout</th>
                          <th>电压偏差 ΔV</th>
                          <th>相对误差</th>
                          <th>分压电流</th>
                          <th>功耗 (R1 / R2)</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fixedResult.singles.map((row, idx) => (
                          <tr key={row.ohms}>
                            <td>
                              {idx === 0 ? (
                                <span className="tool-tag tag-ok">★ 首选</span>
                              ) : (
                                <span className="mono">#{idx + 1}</span>
                              )}
                            </td>
                            <td className="mono" style={{ fontWeight: 700 }}>
                              {row.formatted}
                            </td>
                            <td className="mono">{formatResistance(row.r1Ohms)}</td>
                            <td className="mono">{formatResistance(row.r2Ohms)}</td>
                            <td className="mono" style={{ fontWeight: 600 }}>
                              {row.actualVout.toFixed(4)} V
                            </td>
                            <td className="mono">{formatVoltageDelta(row.errorVolts)}</td>
                            <td>
                              <span className={getErrorBadgeClass(Math.abs(row.errorPercent))}>
                                {formatSignedPercent(row.errorPercent)}
                              </span>
                            </td>
                            <td className="mono">{formatCurrentUa(row.dividerCurrentUa)}</td>
                            <td className="mono">
                              {formatPowerMw(row.powerR1Mw)} / {formatPowerMw(row.powerR2Mw)}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="tool-btn-sm"
                                onClick={() => sendPairToForward(row.r1Ohms, row.r2Ohms)}
                              >
                                代入正算
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 2-Resistor Series / Parallel Combos Table */}
                {fixedResult.combos.length > 0 && (
                  <div>
                    <div
                      className="tool-row"
                      style={{ justifyContent: 'space-between', marginBottom: 8 }}
                    >
                      <h3>
                        双电阻串联（Ra + Rb）/ 并联（Ra // Rb）高精度微调方案（求{' '}
                        {fixedResult.targetSide} · Top {fixedResult.combos.length}）
                      </h3>
                      <span className="tool-note">
                        适合单颗阻值误差偏大或 PCB 预留并联焊盘微调场景
                      </span>
                    </div>
                    <div className="tool-table-wrap">
                      <table className="tool-table">
                        <thead>
                          <tr>
                            <th>组合方式</th>
                            <th>{fixedResult.targetSide} 双阻配比表达式</th>
                            <th>合成等效阻值</th>
                            <th>实得输出 Vout</th>
                            <th>电压偏差 ΔV</th>
                            <th>相对误差</th>
                            <th>操作</th>
                          </tr>
                        </thead>
                        <tbody>
                          {fixedResult.combos.map(combo => (
                            <tr key={`${combo.mode}-${combo.raOhms}-${combo.rbOhms}`}>
                              <td>
                                <span
                                  className={
                                    combo.mode === 'parallel'
                                      ? 'tool-tag tag-purple'
                                      : 'tool-tag tag-info'
                                  }
                                >
                                  {combo.mode === 'parallel' ? '并联 Ra // Rb' : '串联 Ra + Rb'}
                                </span>
                              </td>
                              <td className="mono" style={{ fontWeight: 700 }}>
                                {combo.expression}
                              </td>
                              <td className="mono">{combo.equivalentFormatted}</td>
                              <td className="mono" style={{ fontWeight: 600 }}>
                                {combo.actualVout.toFixed(4)} V
                              </td>
                              <td className="mono">{formatVoltageDelta(combo.errorVolts)}</td>
                              <td>
                                <span className={getErrorBadgeClass(Math.abs(combo.errorPercent))}>
                                  {formatSignedPercent(combo.errorPercent)}
                                </span>
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="tool-btn-sm"
                                  onClick={() => sendComboToForward(combo)}
                                >
                                  {combo.mode === 'parallel' ? '填入并联正算' : '代入正算'}
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* -------------------- TAB 2: 双电阻自动寻优 -------------------- */}
        {calcTab === 'optimal' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div
              className="tool-row"
              style={{
                justifyContent: 'space-between',
                background: 'var(--surface-subtle)',
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid var(--border)',
              }}
            >
              <div className="tool-row" style={{ gap: 6 }}>
                <Sliders size={15} style={{ color: 'var(--accent)' }} />
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>快捷阻抗区间：</span>
                {OPTIMAL_RANGE_PRESETS.map(preset => {
                  const active =
                    optMinInput.trim().toLowerCase() === preset.min.toLowerCase() &&
                    optMaxInput.trim().toLowerCase() === preset.max.toLowerCase()
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      className={`tool-chip-btn ${active ? 'is-active' : ''}`}
                      onClick={() => {
                        setOptMinInput(preset.min)
                        setOptMaxInput(preset.max)
                      }}
                    >
                      {preset.label}
                    </button>
                  )
                })}
              </div>

              <div className="tool-row" style={{ gap: 6 }}>
                <span className="tool-note">标准阻值库：</span>
                <div className="tool-pills">
                  <button
                    type="button"
                    className={`tool-pill ${series === 'E96' ? 'is-active' : ''}`}
                    onClick={() => setSeries('E96')}
                  >
                    E96 (1%)
                  </button>
                  <button
                    type="button"
                    className={`tool-pill ${series === 'E24+E96' ? 'is-active' : ''}`}
                    onClick={() => setSeries('E24+E96')}
                  >
                    E24+E96
                  </button>
                  <button
                    type="button"
                    className={`tool-pill ${series === 'E24' ? 'is-active' : ''}`}
                    onClick={() => setSeries('E24')}
                  >
                    E24 (5%)
                  </button>
                </div>
              </div>
            </div>

            <div className="tool-grid-4">
              <div className="tool-field">
                <label>目标输出电压 Vout (V)</label>
                <input
                  type="number"
                  step="0.01"
                  className="tool-input mono"
                  value={voutInput}
                  onChange={e => setVoutInput(e.target.value)}
                />
              </div>

              {topology === 'feedback' ? (
                <div className="tool-field">
                  <label>反馈基准电压 Vfb (V)</label>
                  <input
                    type="number"
                    step="0.001"
                    className="tool-input mono"
                    value={vfbInput}
                    onChange={e => {
                      setVfbInput(e.target.value)
                      setSelectedPresetId(null)
                    }}
                  />
                </div>
              ) : (
                <div className="tool-field">
                  <label>分压输入电压 Vin (V)</label>
                  <input
                    type="number"
                    step="0.1"
                    className="tool-input mono"
                    value={vinInput}
                    onChange={e => setVinInput(e.target.value)}
                  />
                </div>
              )}

              <div className="tool-field">
                <label>最小单颗阻值下限</label>
                <input
                  type="text"
                  className="tool-input mono"
                  value={optMinInput}
                  onChange={e => setOptMinInput(e.target.value)}
                  placeholder="如 1k 或 10k"
                />
              </div>

              <div className="tool-field">
                <label>最大单颗阻值上限</label>
                <input
                  type="text"
                  className="tool-input mono"
                  value={optMaxInput}
                  onChange={e => setOptMaxInput(e.target.value)}
                  placeholder="如 1M 或 200k"
                />
              </div>
            </div>

            {!optimalResult.ok ? (
              <div className="tool-banner is-bad">{optimalResult.error}</div>
            ) : (
              <div>
                <div
                  className="tool-row"
                  style={{ justifyContent: 'space-between', marginBottom: 8 }}
                >
                  <h3>
                    全局最优标准电阻配对 Top {optimalResult.candidates.length}（理论比 R1 / R2 ={' '}
                    {optimalResult.idealRatioR1ToR2.toFixed(4)}）
                  </h3>
                  <span className="tool-note">
                    同精度下优先推荐 10kΩ ~ 200kΩ 实用工程反馈阻抗区间
                  </span>
                </div>

                <div className="tool-table-wrap">
                  <table className="tool-table">
                    <thead>
                      <tr>
                        <th>排名</th>
                        <th>上分压 R1</th>
                        <th>下分压 R2</th>
                        <th>实得输出 Vout</th>
                        <th>电压偏差 ΔV</th>
                        <th>相对误差</th>
                        <th>分压电流</th>
                        <th>总静态功耗</th>
                        <th>快捷操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {optimalResult.candidates.map((row, index) => (
                        <tr key={`${row.r1}-${row.r2}`}>
                          <td>
                            {index === 0 ? (
                              <span className="tool-tag tag-ok">★ #1</span>
                            ) : (
                              <span className="mono">#{index + 1}</span>
                            )}
                          </td>
                          <td className="mono" style={{ fontWeight: 700 }}>
                            {row.r1Formatted}
                          </td>
                          <td className="mono" style={{ fontWeight: 700 }}>
                            {row.r2Formatted}
                          </td>
                          <td className="mono" style={{ fontWeight: 600 }}>
                            {row.actualVout.toFixed(4)} V
                          </td>
                          <td className="mono">{formatVoltageDelta(row.errorVolts)}</td>
                          <td>
                            <span className={getErrorBadgeClass(Math.abs(row.errorPercent))}>
                              {formatSignedPercent(row.errorPercent)}
                            </span>
                          </td>
                          <td className="mono">{formatCurrentUa(row.dividerCurrentUa)}</td>
                          <td className="mono">{formatPowerMw(row.totalPowerMw)}</td>
                          <td>
                            <div className="tool-row" style={{ gap: 6 }}>
                              <button
                                type="button"
                                className="tool-btn-sm"
                                onClick={() => {
                                  setFixedSide('R2')
                                  setFixedResistorInput(formatResistanceCompact(row.r2))
                                  setCalcTab('fixed')
                                }}
                              >
                                锁 R2 微调
                              </button>
                              <button
                                type="button"
                                className="tool-btn-sm"
                                onClick={() => sendPairToForward(row.r1, row.r2)}
                              >
                                代入正算
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* -------------------- TAB 3: 已知阻值正算电压（含并联微调位） -------------------- */}
        {calcTab === 'forward' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="tool-note">
              原理图审查 / 调板验算：支持上臂 <code className="mono">R1a // R1b</code> 与下臂{' '}
              <code className="mono">R2a // R2b</code> 双焊盘并联微调，未贴装（NC / DNP）的并联位留空即可。
            </div>

            <div className="tool-grid-3">
              {topology === 'feedback' ? (
                <div className="tool-field">
                  <label>芯片反馈基准电压 Vfb (V)</label>
                  <input
                    type="number"
                    step="0.001"
                    className="tool-input mono"
                    value={vfbInput}
                    onChange={e => {
                      setVfbInput(e.target.value)
                      setSelectedPresetId(null)
                    }}
                  />
                </div>
              ) : (
                <div className="tool-field">
                  <label>分压输入电压 Vin (V)</label>
                  <input
                    type="number"
                    step="0.1"
                    className="tool-input mono"
                    value={vinInput}
                    onChange={e => setVinInput(e.target.value)}
                  />
                </div>
              )}

              <div className="tool-field">
                <label>期望标称电压 Vout（选填，用于核对偏差）</label>
                <input
                  type="number"
                  step="0.01"
                  className="tool-input mono"
                  placeholder="如 3.3（留空则不对比）"
                  value={fwdNominalInput}
                  onChange={e => setFwdNominalInput(e.target.value)}
                />
              </div>

              <div className="tool-field" style={{ justifyContent: 'flex-end' }}>
                <div className="tool-row" style={{ gap: 8 }}>
                  <button
                    type="button"
                    className="tool-btn"
                    onClick={() => {
                      setFwdR1bInput('')
                      setFwdR2bInput('')
                    }}
                  >
                    清空并联微调位
                  </button>
                </div>
              </div>
            </div>

            <div className="tool-grid-4">
              <div className="tool-field">
                <label>上分压主电阻 R1a *</label>
                <input
                  type="text"
                  className="tool-input mono"
                  placeholder="如 226k / 100k / 0R"
                  value={fwdR1aInput}
                  onChange={e => setFwdR1aInput(e.target.value)}
                />
              </div>
              <div className="tool-field">
                <label>R1 并联微调位 R1b（NC 留空）</label>
                <input
                  type="text"
                  className="tool-input mono"
                  placeholder="不贴留空，如 1.5M"
                  value={fwdR1bInput}
                  onChange={e => setFwdR1bInput(e.target.value)}
                />
              </div>
              <div className="tool-field">
                <label>下分压主电阻 R2a *</label>
                <input
                  type="text"
                  className="tool-input mono"
                  placeholder="如 49.9k / 10k"
                  value={fwdR2aInput}
                  onChange={e => setFwdR2aInput(e.target.value)}
                />
              </div>
              <div className="tool-field">
                <label>R2 并联微调位 R2b（NC 留空）</label>
                <input
                  type="text"
                  className="tool-input mono"
                  placeholder="不贴留空，如 2.2M"
                  value={fwdR2bInput}
                  onChange={e => setFwdR2bInput(e.target.value)}
                />
              </div>
            </div>

            {!forwardResult.ok ? (
              <div className="tool-banner is-bad">{forwardResult.error}</div>
            ) : (
              <>
                <div className="tool-stats-grid">
                  <div className="tool-stat-card is-accent">
                    <div className="stat-label">正算实际输出电压 Vout</div>
                    <div className="stat-value mono">{forwardResult.vout.toFixed(4)} V</div>
                    <div className="stat-sub mono">
                      {forwardResult.errorPercent !== null && forwardResult.errorVolts !== null
                        ? `较标称 ${fwdNominalInput}V 偏差 ${formatSignedPercent(forwardResult.errorPercent)} (${formatVoltageDelta(forwardResult.errorVolts)})`
                        : `R1_eq / R2_eq = ${(forwardResult.r1EqOhms / forwardResult.r2EqOhms).toFixed(4)}`}
                    </div>
                  </div>

                  <div className="tool-stat-card">
                    <div className="stat-label">等效上电阻 R1_eq</div>
                    <div className="stat-value mono">{forwardResult.r1EqFormatted}</div>
                    <div className="stat-sub mono">
                      两端压降 {forwardResult.vAcrossR1.toFixed(3)} V
                    </div>
                  </div>

                  <div className="tool-stat-card">
                    <div className="stat-label">等效下电阻 R2_eq</div>
                    <div className="stat-value mono">{forwardResult.r2EqFormatted}</div>
                    <div className="stat-sub mono">
                      两端压降 {forwardResult.vAcrossR2.toFixed(3)} V
                    </div>
                  </div>

                  <div
                    className={`tool-stat-card ${
                      forwardResult.dividerCurrentUa < 2 ? 'is-warn' : 'is-ok'
                    }`}
                  >
                    <div className="stat-label">分压支路电流 I_div</div>
                    <div className="stat-value mono">
                      {formatCurrentUa(forwardResult.dividerCurrentUa)}
                    </div>
                    <div className="stat-sub">
                      {forwardResult.dividerCurrentUa < 2
                        ? '电流 < 2µA，易受 PCB 漏电/FB 偏置影响'
                        : '偏置电流充足，抗干扰良好'}
                    </div>
                  </div>

                  <div className="tool-stat-card is-purple">
                    <div className="stat-label">戴维南等效阻抗 (R1 // R2)</div>
                    <div className="stat-value mono">{forwardResult.theveninFormatted}</div>
                    <div className="stat-sub">ADC 采样源阻抗 / 环路注入参考</div>
                  </div>

                  <div className="tool-stat-card">
                    <div className="stat-label">分压网络总功耗</div>
                    <div className="stat-value mono">{formatPowerMw(forwardResult.totalPowerMw)}</div>
                    <div className="stat-sub">
                      {Math.max(
                        forwardResult.powerR1aMw,
                        forwardResult.powerR1bMw,
                        forwardResult.powerR2aMw,
                        forwardResult.powerR2bMw,
                      ) > 31.25
                        ? '单颗 > 31mW，建议核对 0603/0805 封装降额'
                        : '0402 (62.5mW) 封装功率裕量充足'}
                    </div>
                  </div>
                </div>

                {/* Per-resistor Power Breakdown Table */}
                <div className="tool-table-wrap">
                  <table className="tool-table">
                    <thead>
                      <tr>
                        <th>电阻支路</th>
                        <th>贴装阻值</th>
                        <th>承受电压</th>
                        <th>单颗功耗</th>
                        <th>0402 (62.5mW) 负载率</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>
                          <strong>R1a（上分压主电阻）</strong>
                        </td>
                        <td className="mono">
                          {fwdR1aParsed !== null ? formatResistance(fwdR1aParsed) : '—'}
                        </td>
                        <td className="mono">{forwardResult.vAcrossR1.toFixed(3)} V</td>
                        <td className="mono">{formatPowerMw(forwardResult.powerR1aMw)}</td>
                        <td className="mono">
                          {((forwardResult.powerR1aMw / 62.5) * 100).toFixed(2)}%
                        </td>
                      </tr>
                      {fwdR1bParsed !== null && (
                        <tr>
                          <td>R1b（上分压并联微调位）</td>
                          <td className="mono">{formatResistance(fwdR1bParsed)}</td>
                          <td className="mono">{forwardResult.vAcrossR1.toFixed(3)} V</td>
                          <td className="mono">{formatPowerMw(forwardResult.powerR1bMw)}</td>
                          <td className="mono">
                            {((forwardResult.powerR1bMw / 62.5) * 100).toFixed(2)}%
                          </td>
                        </tr>
                      )}
                      <tr>
                        <td>
                          <strong>R2a（下分压主电阻）</strong>
                        </td>
                        <td className="mono">
                          {fwdR2aParsed !== null ? formatResistance(fwdR2aParsed) : '—'}
                        </td>
                        <td className="mono">{forwardResult.vAcrossR2.toFixed(3)} V</td>
                        <td className="mono">{formatPowerMw(forwardResult.powerR2aMw)}</td>
                        <td className="mono">
                          {((forwardResult.powerR2aMw / 62.5) * 100).toFixed(2)}%
                        </td>
                      </tr>
                      {fwdR2bParsed !== null && (
                        <tr>
                          <td>R2b（下分压并联微调位）</td>
                          <td className="mono">{formatResistance(fwdR2bParsed)}</td>
                          <td className="mono">{forwardResult.vAcrossR2.toFixed(3)} V</td>
                          <td className="mono">{formatPowerMw(forwardResult.powerR2bMw)}</td>
                          <td className="mono">
                            {((forwardResult.powerR2bMw / 62.5) * 100).toFixed(2)}%
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  )
}
