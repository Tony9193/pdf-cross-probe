import { useState } from 'react'
import type { ToolComponentProps } from './registry.ts'
import {
  EIA96_VALUES,
  RC_SCENARIO_PRESETS,
  calcRcFilter,
  decodeSmdCapacitor,
  decodeSmdResistor,
  encodeSmdCapacitor,
  encodeSmdResistor,
  formatCapacitancePf,
  formatFrequencyHz,
  formatResistance,
  formatTimeSeconds,
} from './hardwareCalcs.ts'

type ResUnit = 'mohm' | 'ohm' | 'kohm' | 'Mohm'
type CapUnit = 'pf' | 'nf' | 'uf'
type FreqUnit = 'hz' | 'khz' | 'mhz'

function parseNum(raw: string, fallback = 0): number {
  const n = Number.parseFloat(raw)
  return Number.isFinite(n) ? n : fallback
}

function fmt(value: number, digits = 3): string {
  if (!Number.isFinite(value)) return '—'
  return Number(value.toFixed(digits)).toString()
}

const RES_DECODE_EXAMPLES = [
  '000',
  '4R7',
  'R022',
  '2K2',
  '103',
  '4991',
  '01A',
  '01C',
  '47B',
  '68X',
  '10R',
] as const

const CAP_DECODE_EXAMPLES = [
  '104',
  '225',
  '106',
  '470',
  '100',
  '4R7',
  '0R5',
  '104K',
  '4N7',
] as const

const REVERSE_RES_CHIPS: readonly { label: string; val: number; unit: ResUnit }[] = [
  { label: '0Ω', val: 0, unit: 'ohm' },
  { label: '22mΩ', val: 22, unit: 'mohm' },
  { label: '4.7Ω', val: 4.7, unit: 'ohm' },
  { label: '49.9Ω', val: 49.9, unit: 'ohm' },
  { label: '100Ω', val: 100, unit: 'ohm' },
  { label: '3.01kΩ', val: 3.01, unit: 'kohm' },
  { label: '4.99kΩ', val: 4.99, unit: 'kohm' },
  { label: '10kΩ', val: 10, unit: 'kohm' },
] as const

const EIA96_MULTIPLIER_SUMMARY = [
  { letter: 'Z', mult: '×0.001' },
  { letter: 'Y / R', mult: '×0.01' },
  { letter: 'X / S', mult: '×0.1' },
  { letter: 'A', mult: '×1' },
  { letter: 'B / H', mult: '×10' },
  { letter: 'C', mult: '×100' },
  { letter: 'D', mult: '×1,000' },
  { letter: 'E', mult: '×10,000' },
  { letter: 'F', mult: '×100,000' },
] as const

export default function SmdRcCalcTool(_props: ToolComponentProps) {
  // Resistor silkscreen decode & encode
  const [resCode, setResCode] = useState('68X')
  const [revResValStr, setRevResValStr] = useState('10')
  const [revResUnit, setRevResUnit] = useState<ResUnit>('kohm')
  const [showEiaTable, setShowEiaTable] = useState(false)

  // Capacitor code decode & unit convert
  const [capCode, setCapCode] = useState('104')
  const [revCapValStr, setRevCapValStr] = useState('100')
  const [revCapUnit, setRevCapUnit] = useState<CapUnit>('nf')

  // First-order RC filter & reset delay
  const [rcRStr, setRcRStr] = useState('10')
  const [rcRUnit, setRcRUnit] = useState<'ohm' | 'kohm' | 'mohm'>('kohm')
  const [rcCStr, setRcCStr] = useState('100')
  const [rcCUnit, setRcCUnit] = useState<CapUnit>('nf')
  const [vStepStr, setVStepStr] = useState('3.3')
  const [vThresholdStr, setVThresholdStr] = useState('2.0')
  const [testFreqStr, setTestFreqStr] = useState('')
  const [testFreqUnit, setTestFreqUnit] = useState<FreqUnit>('khz')

  const resDecoded = decodeSmdResistor(resCode)

  const revResMult =
    revResUnit === 'mohm' ? 1e-3 : revResUnit === 'ohm' ? 1 : revResUnit === 'kohm' ? 1e3 : 1e6
  const revResOhms = parseNum(revResValStr, -1) * revResMult
  const resEncoded = encodeSmdResistor(revResOhms)

  const capDecoded = decodeSmdCapacitor(capCode)
  const revCapMultPf = revCapUnit === 'pf' ? 1 : revCapUnit === 'nf' ? 1e3 : 1e6
  const revCapPf = parseNum(revCapValStr, 0) * revCapMultPf
  const capEncoded = encodeSmdCapacitor(revCapPf)

  const rcResistanceOhms =
    parseNum(rcRStr, 0) * (rcRUnit === 'ohm' ? 1 : rcRUnit === 'kohm' ? 1e3 : 1e6)
  const rcCapacitanceFarads =
    parseNum(rcCStr, 0) * (rcCUnit === 'pf' ? 1e-12 : rcCUnit === 'nf' ? 1e-9 : 1e-6)
  const vStep = parseNum(vStepStr, 0)
  const vThreshold = parseNum(vThresholdStr, 0)
  const testFreqHz =
    testFreqStr.trim() === ''
      ? undefined
      : parseNum(testFreqStr, 0) *
        (testFreqUnit === 'hz' ? 1 : testFreqUnit === 'khz' ? 1e3 : 1e6)

  const rcResult = calcRcFilter(
    rcResistanceOhms,
    rcCapacitanceFarads,
    vStep > 0 ? vStep : undefined,
    vThreshold > 0 ? vThreshold : undefined,
    testFreqHz,
  )

  return (
    <div className="tool-page">
      <p className="tool-intro">
        支持 <strong>EIA-96 精密电阻代码 (01A~96F)</strong>、<strong>3/4 位数字丝印</strong>、
        <strong>R/K/M/L 小数点采样电阻丝印</strong> 双向互查，电容 3 位 pF 码换算，以及一阶{' '}
        <strong>RC 低通截止频率 / MCU 上电复位阈值延时</strong> 速算。
      </p>

      {/* Top 2-column: SMD Resistor & SMD Capacitor */}
      <div className="tool-grid-2">
        {/* Left: SMD Resistor */}
        <section className="tool-panel">
          <div className="tool-panel-header">
            <h2>1. 贴片电阻丝印解码 ⇄ 反查</h2>
            <button
              type="button"
              className="tool-btn-sm"
              onClick={() => setShowEiaTable(prev => !prev)}
            >
              {showEiaTable ? '收起 EIA-96 速查表' : '查看 EIA-96 速查表'}
            </button>
          </div>

          <div className="tool-field">
            <label htmlFor="smd-res-code">输入电阻本体丝印 (不区分大小写)</label>
            <div className="tool-row" style={{ gap: 10, flexWrap: 'nowrap' }}>
              <input
                id="smd-res-code"
                type="text"
                className="tool-input mono"
                style={{ flex: 1, fontSize: 14, fontWeight: 600 }}
                placeholder="如 103, 4991, 4R7, R022, 01C, 68X"
                value={resCode}
                onChange={e => setResCode(e.target.value)}
              />
              {/* Simulated SMD resistor chip preview */}
              <div
                aria-hidden="true"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  height: 33,
                  borderRadius: 5,
                  overflow: 'hidden',
                  border: '1px solid var(--border)',
                  flexShrink: 0,
                }}
              >
                <span style={{ width: 9, height: '100%', background: '#c7cfd4' }} />
                <span
                  className="mono"
                  style={{
                    padding: '0 12px',
                    height: '100%',
                    display: 'grid',
                    placeItems: 'center',
                    background: '#1c2124',
                    color: '#f8fafc',
                    fontWeight: 700,
                    fontSize: 13,
                    letterSpacing: '0.06em',
                    minWidth: 58,
                  }}
                >
                  {resCode.trim().toUpperCase() || '---'}
                </span>
                <span style={{ width: 9, height: '100%', background: '#c7cfd4' }} />
              </div>
            </div>
            <div className="tool-row" style={{ gap: 5 }}>
              {RES_DECODE_EXAMPLES.map(ex => (
                <button
                  key={ex}
                  type="button"
                  className={`tool-chip-btn ${resCode.trim().toUpperCase() === ex ? 'is-active' : ''}`}
                  onClick={() => setResCode(ex)}
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>

          <div style={{ marginTop: 12 }}>
            {!resDecoded.valid ? (
              <div className="tool-banner is-bad">{resDecoded.error}</div>
            ) : (
              <>
                <div className="tool-stats-grid">
                  <div className="tool-stat-card is-accent">
                    <div className="stat-label">解码标称阻值</div>
                    <div className="stat-value mono">{resDecoded.formatted}</div>
                    <div className="stat-sub mono">{resDecoded.ohms} Ω</div>
                  </div>
                  <div className="tool-stat-card">
                    <div className="stat-label">编码规则与典型公差</div>
                    <div className="stat-value" style={{ fontSize: 14.5 }}>
                      {resDecoded.scheme.toUpperCase()}
                    </div>
                    <div className="stat-sub">{resDecoded.tolerance}</div>
                  </div>
                </div>

                <p className="tool-note" style={{ marginTop: 8 }}>
                  解析过程：<span className="mono">{resDecoded.formula}</span>
                </p>

                {resDecoded.alternate ? (
                  <div className="tool-banner is-warn" style={{ marginTop: 8 }}>
                    <strong>双义丝印预警：</strong> {resDecoded.alternate.note}（备选解读：{' '}
                    <strong className="mono">{resDecoded.alternate.formatted}</strong>）
                  </div>
                ) : resDecoded.note ? (
                  <div className="tool-banner" style={{ marginTop: 8 }}>
                    {resDecoded.note}
                  </div>
                ) : null}
              </>
            )}
          </div>

          {/* Reverse Lookup */}
          <div
            style={{
              marginTop: 14,
              paddingTop: 12,
              borderTop: '1px dashed var(--border)',
            }}
          >
            <div className="tool-field">
              <label htmlFor="smd-res-rev">已知目标阻值 → 反查标准丝印编码</label>
              <div className="tool-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                <input
                  id="smd-res-rev"
                  type="number"
                  step="any"
                  min="0"
                  className="tool-input mono"
                  style={{ flex: 1, minWidth: 0 }}
                  value={revResValStr}
                  onChange={e => setRevResValStr(e.target.value)}
                />
                <select
                  aria-label="电阻单位"
                  className="tool-select mono"
                  value={revResUnit}
                  onChange={e => setRevResUnit(e.target.value as ResUnit)}
                >
                  <option value="mohm">mΩ</option>
                  <option value="ohm">Ω</option>
                  <option value="kohm">kΩ</option>
                  <option value="Mohm">MΩ</option>
                </select>
              </div>
              <div className="tool-row" style={{ gap: 5 }}>
                {REVERSE_RES_CHIPS.map(c => (
                  <button
                    key={c.label}
                    type="button"
                    className="tool-chip-btn"
                    onClick={() => {
                      setRevResValStr(String(c.val))
                      setRevResUnit(c.unit)
                    }}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="tool-grid-4" style={{ marginTop: 10 }}>
              <div className="tool-stat-card">
                <div className="stat-label">3位码 (5%)</div>
                <div className="stat-value mono" style={{ fontSize: 16 }}>
                  {resEncoded.code3Digit ?? '—'}
                </div>
              </div>
              <div className="tool-stat-card">
                <div className="stat-label">4位码 (1%)</div>
                <div className="stat-value mono" style={{ fontSize: 16 }}>
                  {resEncoded.code4Digit ?? '—'}
                </div>
              </div>
              <div className="tool-stat-card is-purple">
                <div className="stat-label">EIA-96 (0603)</div>
                <div className="stat-value mono" style={{ fontSize: 16 }}>
                  {resEncoded.codeEia96 ?? '非E96值'}
                </div>
              </div>
              <div className="tool-stat-card">
                <div className="stat-label">小数点直标</div>
                <div className="stat-value mono" style={{ fontSize: 16 }}>
                  {resEncoded.codeRadix ?? '—'}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Right: SMD Capacitor */}
        <section className="tool-panel">
          <div className="tool-panel-header">
            <h2>2. 电容容值代码解码 & pF / nF / µF 互算</h2>
            <span className="tool-tag tag-muted">1 µF = 1,000 nF = 10⁶ pF</span>
          </div>

          <div className="tool-field">
            <label htmlFor="smd-cap-code">输入电容容值代码 (支持 104 / 470 / 4R7 / 104K / 4N7)</label>
            <input
              id="smd-cap-code"
              type="text"
              className="tool-input mono"
              style={{ fontSize: 14, fontWeight: 600 }}
              value={capCode}
              onChange={e => setCapCode(e.target.value)}
            />
            <div className="tool-row" style={{ gap: 5 }}>
              {CAP_DECODE_EXAMPLES.map(ex => (
                <button
                  key={ex}
                  type="button"
                  className={`tool-chip-btn ${capCode.trim().toUpperCase() === ex ? 'is-active' : ''}`}
                  onClick={() => setCapCode(ex)}
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>

          <div style={{ marginTop: 12 }}>
            {!capDecoded.valid ? (
              <div className="tool-banner is-bad">{capDecoded.error}</div>
            ) : (
              <>
                <div className="tool-grid-3">
                  <div className="tool-stat-card is-accent">
                    <div className="stat-label">皮法 (pF)</div>
                    <div className="stat-value mono" style={{ fontSize: 16.5 }}>
                      {capDecoded.pf} pF
                    </div>
                  </div>
                  <div className="tool-stat-card is-ok">
                    <div className="stat-label">纳法 (nF)</div>
                    <div className="stat-value mono" style={{ fontSize: 16.5 }}>
                      {capDecoded.nf} nF
                    </div>
                  </div>
                  <div className="tool-stat-card is-purple">
                    <div className="stat-label">微法 (µF)</div>
                    <div className="stat-value mono" style={{ fontSize: 16.5 }}>
                      {capDecoded.uf} µF
                    </div>
                  </div>
                </div>

                <p className="tool-note" style={{ marginTop: 8 }}>
                  解析算式：<span className="mono">{capDecoded.formula}</span>
                  {capDecoded.tolerance ? ` | 误差档位：${capDecoded.tolerance}` : ''}
                </p>

                {capDecoded.note && (
                  <div className="tool-banner is-warn" style={{ marginTop: 8 }}>
                    {capDecoded.note}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Capacitor unit converter + reverse code */}
          <div
            style={{
              marginTop: 14,
              paddingTop: 12,
              borderTop: '1px dashed var(--border)',
            }}
          >
            <div className="tool-field">
              <label htmlFor="smd-cap-rev">任意容值快速换算 & 反查 3 位编码</label>
              <div className="tool-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                <input
                  id="smd-cap-rev"
                  type="number"
                  step="any"
                  min="0"
                  className="tool-input mono"
                  style={{ flex: 1, minWidth: 0 }}
                  value={revCapValStr}
                  onChange={e => setRevCapValStr(e.target.value)}
                />
                <select
                  aria-label="电容单位"
                  className="tool-select mono"
                  value={revCapUnit}
                  onChange={e => setRevCapUnit(e.target.value as CapUnit)}
                >
                  <option value="pf">pF</option>
                  <option value="nf">nF</option>
                  <option value="uf">µF</option>
                </select>
              </div>
            </div>

            {revCapPf > 0 && (
              <div className="tool-stats-grid" style={{ marginTop: 10 }}>
                <div className="tool-stat-card">
                  <div className="stat-label">三单位对照</div>
                  <div className="stat-value mono" style={{ fontSize: 14 }}>
                    {formatCapacitancePf(revCapPf)}
                  </div>
                  <div className="stat-sub mono">
                    {fmt(revCapPf, 2)} pF = {fmt(revCapPf / 1e3, 4)} nF = {fmt(revCapPf / 1e6, 6)} µF
                  </div>
                </div>
                <div className="tool-stat-card">
                  <div className="stat-label">对应电容代码</div>
                  <div className="stat-value mono" style={{ fontSize: 16 }}>
                    {capEncoded.code3Digit ?? capEncoded.codeRDecimal ?? '非标准2位有效数'}
                  </div>
                  <div className="stat-sub">可用于规格书料号后缀核对 (如 C0603C104K...)</div>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Collapsible EIA-96 Reference Table */}
      {showEiaTable && (
        <section className="tool-panel">
          <div className="tool-panel-header">
            <h3>EIA-96 精密 1% 电阻代码全表 (点击任意代码可直接带入上方解码器)</h3>
            <div className="tool-row" style={{ gap: 6 }}>
              {EIA96_MULTIPLIER_SUMMARY.map(item => (
                <span key={item.letter} className="tool-tag tag-purple mono">
                  {item.letter}: {item.mult}
                </span>
              ))}
            </div>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(88px, 1fr))',
              gap: 5,
            }}
          >
            {EIA96_VALUES.map((val, idx) => {
              const codeDigits = String(idx + 1).padStart(2, '0')
              return (
                <button
                  key={codeDigits}
                  type="button"
                  className="tool-btn-sm mono"
                  style={{ justifyContent: 'space-between', padding: '0 7px' }}
                  title={`点击填入 ${codeDigits}C (${formatResistance(val * 100)})`}
                  onClick={() => setResCode(`${codeDigits}C`)}
                >
                  <span style={{ color: 'var(--accent)', fontWeight: 700 }}>{codeDigits}</span>
                  <span>{val}</span>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {/* Panel 3: First-order RC Filter & MCU Reset Delay */}
      <section className="tool-panel">
        <div className="tool-panel-header">
          <h2>3. 一阶 RC 滤波截止频率 / 时间常数 τ / MCU 复位阈值延时速算</h2>
          <div className="tool-row" style={{ gap: 6 }}>
            {RC_SCENARIO_PRESETS.map(preset => (
              <button
                key={preset.label}
                type="button"
                title={preset.hint}
                className="tool-btn-sm"
                onClick={() => {
                  setRcRStr(String(preset.rValue))
                  setRcRUnit(preset.rUnit)
                  setRcCStr(String(preset.cValue))
                  setRcCUnit(preset.cUnit)
                  setVStepStr(String(preset.vStep))
                  setVThresholdStr(String(preset.vThreshold))
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="tool-grid-4">
          <div className="tool-field">
            <label htmlFor="rc-r-val">电阻 R</label>
            <div className="tool-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
              <input
                id="rc-r-val"
                type="number"
                step="any"
                min="0.001"
                className="tool-input mono"
                style={{ flex: 1, minWidth: 0 }}
                value={rcRStr}
                onChange={e => setRcRStr(e.target.value)}
              />
              <select
                aria-label="RC电阻单位"
                className="tool-select mono"
                value={rcRUnit}
                onChange={e => setRcRUnit(e.target.value as 'ohm' | 'kohm' | 'mohm')}
              >
                <option value="ohm">Ω</option>
                <option value="kohm">kΩ</option>
                <option value="mohm">MΩ</option>
              </select>
            </div>
            <div className="tool-row" style={{ gap: 4 }}>
              {[
                { l: '100Ω', v: 100, u: 'ohm' as const },
                { l: '1k', v: 1, u: 'kohm' as const },
                { l: '4.7k', v: 4.7, u: 'kohm' as const },
                { l: '10k', v: 10, u: 'kohm' as const },
                { l: '100k', v: 100, u: 'kohm' as const },
              ].map(item => (
                <button
                  key={item.l}
                  type="button"
                  className="tool-chip-btn"
                  onClick={() => {
                    setRcRStr(String(item.v))
                    setRcRUnit(item.u)
                  }}
                >
                  {item.l}
                </button>
              ))}
            </div>
          </div>

          <div className="tool-field">
            <label htmlFor="rc-c-val">电容 C</label>
            <div className="tool-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
              <input
                id="rc-c-val"
                type="number"
                step="any"
                min="0.001"
                className="tool-input mono"
                style={{ flex: 1, minWidth: 0 }}
                value={rcCStr}
                onChange={e => setRcCStr(e.target.value)}
              />
              <select
                aria-label="RC电容单位"
                className="tool-select mono"
                value={rcCUnit}
                onChange={e => setRcCUnit(e.target.value as CapUnit)}
              >
                <option value="pf">pF</option>
                <option value="nf">nF</option>
                <option value="uf">µF</option>
              </select>
            </div>
            <div className="tool-row" style={{ gap: 4 }}>
              {[
                { l: '100pF', v: 100, u: 'pf' as const },
                { l: '1nF', v: 1, u: 'nf' as const },
                { l: '10nF', v: 10, u: 'nf' as const },
                { l: '100nF', v: 100, u: 'nf' as const },
                { l: '1µF', v: 1, u: 'uf' as const },
                { l: '10µF', v: 10, u: 'uf' as const },
              ].map(item => (
                <button
                  key={item.l}
                  type="button"
                  className="tool-chip-btn"
                  onClick={() => {
                    setRcCStr(String(item.v))
                    setRcCUnit(item.u)
                  }}
                >
                  {item.l}
                </button>
              ))}
            </div>
          </div>

          <div className="tool-field">
            <label htmlFor="rc-vstep">阶跃电压 V_step / 翻转阈值 V_th (V)</label>
            <div className="tool-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
              <input
                id="rc-vstep"
                type="number"
                step="any"
                min="0"
                title="阶跃目标电压 V_step (V)"
                placeholder="Vcc"
                className="tool-input mono"
                style={{ width: '50%' }}
                value={vStepStr}
                onChange={e => setVStepStr(e.target.value)}
              />
              <input
                id="rc-vth"
                type="number"
                step="any"
                min="0"
                title="翻转阈值电压 V_th (V)"
                placeholder="V_th"
                className="tool-input mono"
                style={{ width: '50%' }}
                value={vThresholdStr}
                onChange={e => setVThresholdStr(e.target.value)}
              />
            </div>
            {vStep > 0 && (
              <div className="tool-row" style={{ gap: 4 }}>
                {[
                  { l: '0.5·Vcc', k: 0.5 },
                  { l: '0.63·Vcc', k: 0.632 },
                  { l: '0.7·Vcc (VIH)', k: 0.7 },
                ].map(item => (
                  <button
                    key={item.l}
                    type="button"
                    className="tool-chip-btn"
                    onClick={() => setVThresholdStr(fmt(vStep * item.k, 2))}
                  >
                    {item.l}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="tool-field">
            <label htmlFor="rc-ftest">观测频点 f_test (选填算容抗与衰减)</label>
            <div className="tool-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
              <input
                id="rc-ftest"
                type="number"
                step="any"
                min="0"
                placeholder="默认取 fc"
                className="tool-input mono"
                style={{ flex: 1, minWidth: 0 }}
                value={testFreqStr}
                onChange={e => setTestFreqStr(e.target.value)}
              />
              <select
                aria-label="测试频率单位"
                className="tool-select mono"
                value={testFreqUnit}
                onChange={e => setTestFreqUnit(e.target.value as FreqUnit)}
              >
                <option value="hz">Hz</option>
                <option value="khz">kHz</option>
                <option value="mhz">MHz</option>
              </select>
            </div>
          </div>
        </div>

        <div style={{ marginTop: 14 }}>
          {!rcResult.valid ? (
            <div className="tool-banner is-bad">请输入大于 0 的电阻 R 与电容 C 数值。</div>
          ) : (
            <div className="tool-stats-grid">
              <div className="tool-stat-card is-accent">
                <div className="stat-label">-3dB 截止频率 fc</div>
                <div className="stat-value mono">{formatFrequencyHz(rcResult.cutoffHz)}</div>
                <div className="stat-sub mono">fc = 1 / (2π·R·C)</div>
              </div>

              <div className="tool-stat-card">
                <div className="stat-label">时间常数 τ = R·C</div>
                <div className="stat-value mono">{formatTimeSeconds(rcResult.tauSeconds)}</div>
                <div className="stat-sub mono">63.2% 充电：{formatTimeSeconds(rcResult.t63Seconds)}</div>
              </div>

              <div className="tool-stat-card">
                <div className="stat-label">10% → 90% 上升时间 tr</div>
                <div className="stat-value mono">
                  {formatTimeSeconds(rcResult.riseTime10To90Seconds)}
                </div>
                <div className="stat-sub mono">tr ≈ 2.1972 × τ</div>
              </div>

              <div className="tool-stat-card is-ok">
                <div className="stat-label">
                  充电至阈值延时 ({vThreshold > 0 && vStep > 0 ? `0 → ${vThreshold}V` : '需 0 < Vth < Vstep'})
                </div>
                <div className="stat-value mono">
                  {rcResult.timeToThresholdSeconds !== null
                    ? formatTimeSeconds(rcResult.timeToThresholdSeconds)
                    : '—'}
                </div>
                <div className="stat-sub mono">
                  {rcResult.dischargeTimeToThresholdSeconds !== null
                    ? `掉电放电至 ${vThreshold}V：${formatTimeSeconds(rcResult.dischargeTimeToThresholdSeconds)}`
                    : '适合评估 NRST 上电复位脉宽'}
                </div>
              </div>

              <div className="tool-stat-card">
                <div className="stat-label">95% / 99% 稳态建立时间</div>
                <div className="stat-value mono" style={{ fontSize: 15.5 }}>
                  {formatTimeSeconds(rcResult.t95Seconds)} / {formatTimeSeconds(rcResult.t99Seconds)}
                </div>
                <div className="stat-sub mono">3τ (95%) | 4.605τ (99%)</div>
              </div>

              <div className="tool-stat-card is-purple">
                <div className="stat-label">
                  容抗 Xc (@ {formatFrequencyHz(rcResult.testFreqHz)})
                </div>
                <div className="stat-value mono">{formatResistance(rcResult.xcAtTestFreqOhms)}</div>
                <div className="stat-sub mono">
                  增益 {fmt(rcResult.attenuationDbAtTestFreq, 2)} dB | 相移{' '}
                  {fmt(rcResult.phaseShiftDegAtTestFreq, 1)}°
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
