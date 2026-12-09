import { useState } from 'react'
import type { ToolComponentProps } from './registry.ts'
import {
  COPPER_WEIGHT_PRESETS,
  VIA_DRILL_PRESETS,
  calcMaxTraceCurrent,
  calcRequiredTraceWidth,
  calcViaCapacity,
  milToMm,
  mmToMil,
  type PcbLayerType,
} from './hardwareCalcs.ts'

type TraceCalcMode = 'current_to_width' | 'width_to_current'
type WidthUnit = 'mm' | 'mil'

function parseNum(raw: string, fallback = 0): number {
  const n = Number.parseFloat(raw)
  return Number.isFinite(n) ? n : fallback
}

function fmt(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return '—'
  return Number(value.toFixed(digits)).toString()
}

const CURRENT_PRESETS_A = [0.5, 1, 2, 3, 5, 10] as const
const WIDTH_PRESETS_MM = [0.15, 0.2, 0.3, 0.5, 1.0, 2.0] as const
const TEMP_RISE_PRESETS_C = [5, 10, 20, 30] as const
const SUPPLY_PRESETS_V = [1.8, 3.3, 5, 12, 24] as const
const PLATING_PRESETS_UM = [18, 20, 25] as const
const BOARD_THICKNESS_PRESETS_MM = [0.8, 1.0, 1.2, 1.6, 2.0] as const

export default function PcbTraceViaTool(_props: ToolComponentProps) {
  const [mode, setMode] = useState<TraceCalcMode>('current_to_width')
  const [layer, setLayer] = useState<PcbLayerType>('external')
  const [copperOzStr, setCopperOzStr] = useState('1')
  const [currentAStr, setCurrentAStr] = useState('2')
  const [widthInputStr, setWidthInputStr] = useState('0.5')
  const [widthUnit, setWidthUnit] = useState<WidthUnit>('mm')
  const [testCurrentAStr, setTestCurrentAStr] = useState('')
  const [tempRiseCStr, setTempRiseCStr] = useState('10')
  const [ambientCStr, setAmbientCStr] = useState('25')
  const [lengthMmStr, setLengthMmStr] = useState('50')
  const [supplyVStr, setSupplyVStr] = useState('3.3')

  // Via calculator state
  const [viaDrillStr, setViaDrillStr] = useState('0.3')
  const [viaPlatingUmStr, setViaPlatingUmStr] = useState('20')
  const [boardThicknessStr, setBoardThicknessStr] = useState('1.6')
  const [viaTempRiseStr, setViaTempRiseStr] = useState('10')
  const [viaTargetCurrentStr, setViaTargetCurrentStr] = useState('3')

  const copperOz = parseNum(copperOzStr, 0)
  const currentA = parseNum(currentAStr, 0)
  const rawWidthVal = parseNum(widthInputStr, 0)
  const widthMm = widthUnit === 'mm' ? rawWidthVal : milToMm(rawWidthVal)
  const testCurrentTrimmed = testCurrentAStr.trim()
  const testCurrentA = testCurrentTrimmed === '' ? undefined : parseNum(testCurrentTrimmed, 0)
  const tempRiseC = parseNum(tempRiseCStr, 0)
  const ambientC = parseNum(ambientCStr, 25)
  const lengthMm = parseNum(lengthMmStr, 0)
  const supplyV = supplyVStr.trim() === '' ? undefined : parseNum(supplyVStr, 0)

  const handleWidthUnitChange = (nextUnit: WidthUnit) => {
    if (nextUnit === widthUnit) return
    const val = parseNum(widthInputStr, 0)
    if (val > 0) {
      const converted = nextUnit === 'mil' ? mmToMil(val) : milToMm(val)
      setWidthInputStr(fmt(converted, nextUnit === 'mil' ? 1 : 3))
    }
    setWidthUnit(nextUnit)
  }

  const reqResult = calcRequiredTraceWidth({
    currentA,
    tempRiseC,
    copperOz,
    layer,
    lengthMm,
    ambientC,
    supplyV,
  })
  const reqOppositeResult = calcRequiredTraceWidth({
    currentA,
    tempRiseC,
    copperOz,
    layer: layer === 'external' ? 'internal' : 'external',
    lengthMm,
    ambientC,
    supplyV,
  })

  const maxResult = calcMaxTraceCurrent({
    widthMm,
    tempRiseC,
    copperOz,
    layer,
    lengthMm,
    ambientC,
    testCurrentA,
    supplyV,
  })
  const maxOppositeResult = calcMaxTraceCurrent({
    widthMm,
    tempRiseC,
    copperOz,
    layer: layer === 'external' ? 'internal' : 'external',
    lengthMm,
    ambientC,
    testCurrentA,
    supplyV,
  })

  const activeDropMv = mode === 'current_to_width' ? reqResult.voltageDropMv : maxResult.voltageDropMv
  const activeDropPct = mode === 'current_to_width' ? reqResult.voltageDropPct : maxResult.voltageDropPct
  const activeLossMw = mode === 'current_to_width' ? reqResult.powerLossMw : maxResult.powerLossMw
  const activeResMohms = mode === 'current_to_width' ? reqResult.resistanceMohms : maxResult.resistanceMohms
  const activeAreaMm2 = mode === 'current_to_width' ? reqResult.areaMm2 : maxResult.areaMm2
  const activeAreaMil2 = mode === 'current_to_width' ? reqResult.areaMil2 : maxResult.areaMil2
  const activeOpTempC = mode === 'current_to_width' ? reqResult.operatingTempC : maxResult.operatingTempC
  const traceValid = mode === 'current_to_width' ? reqResult.valid : maxResult.valid

  const dropStatusClass =
    activeDropPct === null
      ? ''
      : activeDropPct > 5
        ? 'is-bad'
        : activeDropPct > 2
          ? 'is-warn'
          : 'is-ok'

  const viaResult = calcViaCapacity({
    drillMm: parseNum(viaDrillStr, 0),
    platingUm: parseNum(viaPlatingUmStr, 20),
    boardThicknessMm: parseNum(boardThicknessStr, 1.6),
    tempRiseC: parseNum(viaTempRiseStr, 10),
    targetCurrentA: parseNum(viaTargetCurrentStr, 0),
    ambientC,
    supplyV,
  })

  return (
    <div className="tool-page">
      <p className="tool-intro">
        基于 <strong>IPC-2221 / IPC-2152 经验载流模型</strong> 与铜箔温度修正电阻率（
        <span className="mono">ρ20 = 1.724×10⁻⁸ Ω·m, α = 0.00393 /°C</span>
        ），实时双向计算内外层走线宽度、最大安全电流、直流压降与换层并联过孔数量。
      </p>

      {/* Panel 1: Trace Width & Current */}
      <section className="tool-panel">
        <div className="tool-panel-header">
          <h2>1. PCB 走线宽度 ⇄ 载流能力与直流压降</h2>
          <div className="tool-row">
            <div className="tool-pills" role="group" aria-label="计算方向">
              <button
                type="button"
                className={`tool-pill ${mode === 'current_to_width' ? 'is-active' : ''}`}
                aria-pressed={mode === 'current_to_width'}
                onClick={() => setMode('current_to_width')}
              >
                已知电流 → 求线宽
              </button>
              <button
                type="button"
                className={`tool-pill ${mode === 'width_to_current' ? 'is-active' : ''}`}
                aria-pressed={mode === 'width_to_current'}
                onClick={() => setMode('width_to_current')}
              >
                已知线宽 → 求载流
              </button>
            </div>

            <div className="tool-pills" role="group" aria-label="走线所在层">
              <button
                type="button"
                className={`tool-pill ${layer === 'external' ? 'is-active' : ''}`}
                aria-pressed={layer === 'external'}
                onClick={() => setLayer('external')}
              >
                外层走线 (Top/Bot)
              </button>
              <button
                type="button"
                className={`tool-pill ${layer === 'internal' ? 'is-active' : ''}`}
                aria-pressed={layer === 'internal'}
                onClick={() => setLayer('internal')}
              >
                内层走线 (Internal)
              </button>
            </div>
          </div>
        </div>

        <div className="tool-grid-3">
          {/* Copper Weight */}
          <div className="tool-field">
            <label htmlFor="pcb-copper-oz">
              铜箔厚度 (oz) — 约 {copperOz > 0 ? `${fmt(copperOz * 34.79, 1)} µm / ${fmt(copperOz * 1.378, 2)} mil` : '—'}
            </label>
            <input
              id="pcb-copper-oz"
              type="number"
              step="any"
              min="0.1"
              className="tool-input mono"
              value={copperOzStr}
              onChange={e => setCopperOzStr(e.target.value)}
            />
            <div className="tool-row" style={{ gap: 5 }}>
              {COPPER_WEIGHT_PRESETS.map(p => (
                <button
                  key={p.oz}
                  type="button"
                  title={`${p.hint} (~${p.umApprox} µm)`}
                  className={`tool-chip-btn ${Math.abs(copperOz - p.oz) < 0.005 ? 'is-active' : ''}`}
                  onClick={() => setCopperOzStr(String(p.oz))}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Current or Width primary input */}
          {mode === 'current_to_width' ? (
            <div className="tool-field">
              <label htmlFor="pcb-target-current">目标持续电流 I (A)</label>
              <input
                id="pcb-target-current"
                type="number"
                step="any"
                min="0.01"
                className="tool-input mono"
                value={currentAStr}
                onChange={e => setCurrentAStr(e.target.value)}
              />
              <div className="tool-row" style={{ gap: 5 }}>
                {CURRENT_PRESETS_A.map(val => (
                  <button
                    key={val}
                    type="button"
                    className={`tool-chip-btn ${Math.abs(currentA - val) < 1e-4 ? 'is-active' : ''}`}
                    onClick={() => setCurrentAStr(String(val))}
                  >
                    {val}A
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="tool-field">
              <label htmlFor="pcb-trace-width">
                走线宽度 W ({widthUnit}) — {widthMm > 0 ? (widthUnit === 'mm' ? `${fmt(mmToMil(widthMm), 1)} mil` : `${fmt(widthMm, 3)} mm`) : '—'}
              </label>
              <div className="tool-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                <input
                  id="pcb-trace-width"
                  type="number"
                  step="any"
                  min="0.02"
                  className="tool-input mono"
                  style={{ flex: 1, minWidth: 0 }}
                  value={widthInputStr}
                  onChange={e => setWidthInputStr(e.target.value)}
                />
                <div className="tool-pills">
                  <button
                    type="button"
                    className={`tool-pill ${widthUnit === 'mm' ? 'is-active' : ''}`}
                    onClick={() => handleWidthUnitChange('mm')}
                  >
                    mm
                  </button>
                  <button
                    type="button"
                    className={`tool-pill ${widthUnit === 'mil' ? 'is-active' : ''}`}
                    onClick={() => handleWidthUnitChange('mil')}
                  >
                    mil
                  </button>
                </div>
              </div>
              <div className="tool-row" style={{ gap: 5 }}>
                {WIDTH_PRESETS_MM.map(mm => {
                  const displayVal = widthUnit === 'mm' ? mm : Number(mmToMil(mm).toFixed(1))
                  return (
                    <button
                      key={mm}
                      type="button"
                      className={`tool-chip-btn ${Math.abs(widthMm - mm) < 0.004 ? 'is-active' : ''}`}
                      onClick={() => setWidthInputStr(String(displayVal))}
                    >
                      {widthUnit === 'mm' ? `${mm}mm` : `${displayVal}mil`}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* Allowed Temperature Rise */}
          <div className="tool-field">
            <label htmlFor="pcb-temp-rise">允许温升 ΔT (°C)</label>
            <input
              id="pcb-temp-rise"
              type="number"
              step="any"
              min="1"
              className="tool-input mono"
              value={tempRiseCStr}
              onChange={e => setTempRiseCStr(e.target.value)}
            />
            <div className="tool-row" style={{ gap: 5 }}>
              {TEMP_RISE_PRESETS_C.map(dt => (
                <button
                  key={dt}
                  type="button"
                  className={`tool-chip-btn ${Math.abs(tempRiseC - dt) < 0.01 ? 'is-active' : ''}`}
                  onClick={() => setTempRiseCStr(String(dt))}
                >
                  {dt}°C
                </button>
              ))}
            </div>
          </div>

          {/* Trace Length */}
          <div className="tool-field">
            <label htmlFor="pcb-trace-length">走线总长度 L (mm，单程或含回流路径)</label>
            <input
              id="pcb-trace-length"
              type="number"
              step="any"
              min="0"
              className="tool-input mono"
              value={lengthMmStr}
              onChange={e => setLengthMmStr(e.target.value)}
            />
          </div>

          {/* Ambient Temp */}
          <div className="tool-field">
            <label htmlFor="pcb-ambient-c">机壳内环境温度 Ta (°C)</label>
            <input
              id="pcb-ambient-c"
              type="number"
              step="any"
              className="tool-input mono"
              value={ambientCStr}
              onChange={e => setAmbientCStr(e.target.value)}
            />
          </div>

          {/* Supply Voltage (for % drop) or Test Current */}
          <div className="tool-field">
            <label htmlFor="pcb-supply-v">供电基准电压 Vcc (V，选填算压降百分比)</label>
            <input
              id="pcb-supply-v"
              type="number"
              step="any"
              min="0"
              placeholder="如 3.3 / 5.0"
              className="tool-input mono"
              value={supplyVStr}
              onChange={e => setSupplyVStr(e.target.value)}
            />
            <div className="tool-row" style={{ gap: 5 }}>
              {SUPPLY_PRESETS_V.map(v => (
                <button
                  key={v}
                  type="button"
                  className={`tool-chip-btn ${supplyV !== undefined && Math.abs(supplyV - v) < 0.01 ? 'is-active' : ''}`}
                  onClick={() => setSupplyVStr(String(v))}
                >
                  {v}V
                </button>
              ))}
            </div>
          </div>

          {mode === 'width_to_current' && (
            <div className="tool-field">
              <label htmlFor="pcb-test-current">实测/工作电流 I_load (A，选填算实际压降；留空按最大安全电流算)</label>
              <input
                id="pcb-test-current"
                type="number"
                step="any"
                min="0"
                placeholder={`默认按 Imax ≈ ${fmt(maxResult.maxCurrentA, 2)} A`}
                className="tool-input mono"
                value={testCurrentAStr}
                onChange={e => setTestCurrentAStr(e.target.value)}
              />
            </div>
          )}
        </div>

        {/* Trace Results */}
        <div style={{ marginTop: 14 }}>
          {!traceValid ? (
            <div className="tool-banner is-bad">请输入大于 0 的铜厚、电流/线宽及允许温升参数。</div>
          ) : (
            <>
              <div className="tool-stats-grid">
                {mode === 'current_to_width' ? (
                  <>
                    <div className="tool-stat-card is-accent">
                      <div className="stat-label">
                        建议最小线宽 ({layer === 'external' ? '外层' : '内层'})
                      </div>
                      <div className="stat-value mono">{fmt(reqResult.widthMm, 3)} mm</div>
                      <div className="stat-sub mono">{fmt(reqResult.widthMil, 1)} mil</div>
                    </div>
                    <div className="tool-stat-card">
                      <div className="stat-label">
                        对比：{layer === 'external' ? '若改走内层需' : '若改走外层仅需'}
                      </div>
                      <div className="stat-value mono">{fmt(reqOppositeResult.widthMm, 3)} mm</div>
                      <div className="stat-sub mono">{fmt(reqOppositeResult.widthMil, 1)} mil</div>
                    </div>
                  </>
                ) : (
                  <>
                    <div
                      className={`tool-stat-card ${
                        testCurrentA !== undefined && testCurrentA > maxResult.maxCurrentA
                          ? 'is-bad'
                          : 'is-accent'
                      }`}
                    >
                      <div className="stat-label">
                        最大允许载流 ({layer === 'external' ? '外层' : '内层'} ΔT={fmt(tempRiseC, 0)}°C)
                      </div>
                      <div className="stat-value mono">{fmt(maxResult.maxCurrentA, 2)} A</div>
                      <div className="stat-sub">
                        {testCurrentA !== undefined
                          ? `按 ${fmt(testCurrentA, 2)}A 估算温升 ≈ ${fmt(maxResult.estTempRiseAtTestCurrentC, 1)} °C`
                          : `铜皮工作温度 ${fmt(activeOpTempC, 1)} °C`}
                      </div>
                    </div>
                    <div className="tool-stat-card">
                      <div className="stat-label">
                        对比：{layer === 'external' ? '同线宽内层载流' : '同线宽外层载流'}
                      </div>
                      <div className="stat-value mono">{fmt(maxOppositeResult.maxCurrentA, 2)} A</div>
                      <div className="stat-sub">内层散热受基材包裹约为外层 50%</div>
                    </div>
                  </>
                )}

                <div className="tool-stat-card">
                  <div className="stat-label">走线直流电阻 (@{fmt(activeOpTempC, 0)}°C)</div>
                  <div className="stat-value mono">{fmt(activeResMohms, 2)} mΩ</div>
                  <div className="stat-sub mono">
                    L = {fmt(lengthMm, 1)} mm | 截面 {fmt(activeAreaMil2, 1)} mil² ({fmt(activeAreaMm2, 4)} mm²)
                  </div>
                </div>

                <div className={`tool-stat-card ${dropStatusClass}`}>
                  <div className="stat-label">走线直流压降 ΔV</div>
                  <div className="stat-value mono">{fmt(activeDropMv, 1)} mV</div>
                  <div className="stat-sub mono">
                    {activeDropPct !== null
                      ? `占 ${supplyV}V 供电 ${fmt(activeDropPct, 2)}% ${activeDropPct > 3 ? '(偏大)' : '(良好)'}`
                      : '未设基准电压'}
                  </div>
                </div>

                <div className="tool-stat-card">
                  <div className="stat-label">走线铜损发热 P_loss</div>
                  <div className="stat-value mono">{fmt(activeLossMw, 1)} mW</div>
                  <div className="stat-sub">注意回流地平面狭窄处会产生额外压降</div>
                </div>
              </div>

              {/* Multi-temp-rise quick comparison table */}
              <div className="tool-table-wrap" style={{ marginTop: 12 }}>
                <table className="tool-table">
                  <thead>
                    <tr>
                      <th>温升档位 ΔT</th>
                      <th>铜皮终温 (Ta+ΔT)</th>
                      {mode === 'current_to_width' ? (
                        <>
                          <th>外层最小线宽</th>
                          <th>内层最小线宽</th>
                          <th>当前层压降 (L={fmt(lengthMm, 0)}mm)</th>
                        </>
                      ) : (
                        <>
                          <th>外层允许载流</th>
                          <th>内层允许载流</th>
                          <th>当前层满载压降 (L={fmt(lengthMm, 0)}mm)</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {TEMP_RISE_PRESETS_C.map(dt => {
                      if (mode === 'current_to_width') {
                        const ext = calcRequiredTraceWidth({
                          currentA,
                          tempRiseC: dt,
                          copperOz,
                          layer: 'external',
                          lengthMm,
                          ambientC,
                          supplyV,
                        })
                        const int = calcRequiredTraceWidth({
                          currentA,
                          tempRiseC: dt,
                          copperOz,
                          layer: 'internal',
                          lengthMm,
                          ambientC,
                          supplyV,
                        })
                        const cur = layer === 'external' ? ext : int
                        return (
                          <tr key={dt}>
                            <td className="mono">
                              ΔT = {dt} °C{' '}
                              {Math.abs(tempRiseC - dt) < 0.01 && (
                                <span className="tool-tag tag-info">当前</span>
                              )}
                            </td>
                            <td className="mono">{fmt(ambientC + dt, 0)} °C</td>
                            <td className="mono">
                              {fmt(ext.widthMm, 3)} mm ({fmt(ext.widthMil, 1)} mil)
                            </td>
                            <td className="mono">
                              {fmt(int.widthMm, 3)} mm ({fmt(int.widthMil, 1)} mil)
                            </td>
                            <td className="mono">
                              {fmt(cur.voltageDropMv, 1)} mV
                              {cur.voltageDropPct !== null ? ` (${fmt(cur.voltageDropPct, 2)}%)` : ''}
                            </td>
                          </tr>
                        )
                      }
                      const ext = calcMaxTraceCurrent({
                        widthMm,
                        tempRiseC: dt,
                        copperOz,
                        layer: 'external',
                        lengthMm,
                        ambientC,
                        supplyV,
                      })
                      const int = calcMaxTraceCurrent({
                        widthMm,
                        tempRiseC: dt,
                        copperOz,
                        layer: 'internal',
                        lengthMm,
                        ambientC,
                        supplyV,
                      })
                      const cur = layer === 'external' ? ext : int
                      return (
                        <tr key={dt}>
                          <td className="mono">
                            ΔT = {dt} °C{' '}
                            {Math.abs(tempRiseC - dt) < 0.01 && (
                              <span className="tool-tag tag-info">当前</span>
                            )}
                          </td>
                          <td className="mono">{fmt(ambientC + dt, 0)} °C</td>
                          <td className="mono">{fmt(ext.maxCurrentA, 2)} A</td>
                          <td className="mono">{fmt(int.maxCurrentA, 2)} A</td>
                          <td className="mono">
                            {fmt(cur.voltageDropMv, 1)} mV
                            {cur.voltageDropPct !== null ? ` (${fmt(cur.voltageDropPct, 2)}%)` : ''}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Panel 2: Via Capacity & Parallel Array */}
      <section className="tool-panel">
        <div className="tool-panel-header">
          <h2>2. 过孔 (Via) 载流能力、寄生电阻电感与并联打孔数建议</h2>
          <span className="tool-tag tag-info">含 25% 工程降额裕量</span>
        </div>

        <div className="tool-grid-3">
          <div className="tool-field">
            <label htmlFor="via-drill-mm">过孔钻孔直径 d (mm，电镀前 CNC 刀径)</label>
            <input
              id="via-drill-mm"
              type="number"
              step="any"
              min="0.1"
              className="tool-input mono"
              value={viaDrillStr}
              onChange={e => setViaDrillStr(e.target.value)}
            />
            <div className="tool-row" style={{ gap: 5 }}>
              {VIA_DRILL_PRESETS.map(p => (
                <button
                  key={p.drillMm}
                  type="button"
                  title={`${p.label} (${p.hint})`}
                  className={`tool-chip-btn ${Math.abs(parseNum(viaDrillStr) - p.drillMm) < 0.004 ? 'is-active' : ''}`}
                  onClick={() => setViaDrillStr(String(p.drillMm))}
                >
                  {p.drillMm}mm
                </button>
              ))}
            </div>
          </div>

          <div className="tool-field">
            <label htmlFor="via-plating-um">孔壁沉铜电镀厚度 (µm，板厂常规 18~25µm)</label>
            <input
              id="via-plating-um"
              type="number"
              step="any"
              min="5"
              className="tool-input mono"
              value={viaPlatingUmStr}
              onChange={e => setViaPlatingUmStr(e.target.value)}
            />
            <div className="tool-row" style={{ gap: 5 }}>
              {PLATING_PRESETS_UM.map(um => (
                <button
                  key={um}
                  type="button"
                  className={`tool-chip-btn ${Math.abs(parseNum(viaPlatingUmStr) - um) < 0.1 ? 'is-active' : ''}`}
                  onClick={() => setViaPlatingUmStr(String(um))}
                >
                  {um}µm
                </button>
              ))}
            </div>
          </div>

          <div className="tool-field">
            <label htmlFor="via-board-h">PCB 板厚 / 过孔有效穿层长度 h (mm)</label>
            <input
              id="via-board-h"
              type="number"
              step="any"
              min="0.1"
              className="tool-input mono"
              value={boardThicknessStr}
              onChange={e => setBoardThicknessStr(e.target.value)}
            />
            <div className="tool-row" style={{ gap: 5 }}>
              {BOARD_THICKNESS_PRESETS_MM.map(h => (
                <button
                  key={h}
                  type="button"
                  className={`tool-chip-btn ${Math.abs(parseNum(boardThicknessStr) - h) < 0.01 ? 'is-active' : ''}`}
                  onClick={() => setBoardThicknessStr(String(h))}
                >
                  {h}mm
                </button>
              ))}
            </div>
          </div>

          <div className="tool-field">
            <label htmlFor="via-target-a">换层目标总电流 I_total (A)</label>
            <input
              id="via-target-a"
              type="number"
              step="any"
              min="0"
              className="tool-input mono"
              value={viaTargetCurrentStr}
              onChange={e => setViaTargetCurrentStr(e.target.value)}
            />
            <div className="tool-row" style={{ gap: 5 }}>
              {CURRENT_PRESETS_A.map(a => (
                <button
                  key={a}
                  type="button"
                  className={`tool-chip-btn ${Math.abs(parseNum(viaTargetCurrentStr) - a) < 1e-4 ? 'is-active' : ''}`}
                  onClick={() => setViaTargetCurrentStr(String(a))}
                >
                  {a}A
                </button>
              ))}
            </div>
          </div>

          <div className="tool-field">
            <label htmlFor="via-dt">过孔允许温升 ΔT (°C)</label>
            <input
              id="via-dt"
              type="number"
              step="any"
              min="1"
              className="tool-input mono"
              value={viaTempRiseStr}
              onChange={e => setViaTempRiseStr(e.target.value)}
            />
          </div>
        </div>

        <div style={{ marginTop: 14 }}>
          {!viaResult.valid ? (
            <div className="tool-banner is-bad">{viaResult.error}</div>
          ) : (
            <>
              <div className="tool-stats-grid">
                <div className="tool-stat-card is-accent">
                  <div className="stat-label">推荐并联过孔数 (≥1.25× 裕量)</div>
                  <div className="stat-value mono">{viaResult.recommendedVias} 颗</div>
                  <div className="stat-sub mono">
                    单孔分担 {fmt(viaResult.currentPerViaA, 2)} A (负荷率 {fmt(viaResult.utilizationPct, 0)}%)
                  </div>
                </div>

                <div className="tool-stat-card is-ok">
                  <div className="stat-label">单颗过孔额定载流</div>
                  <div className="stat-value mono">{fmt(viaResult.singleViaMaxA, 2)} A</div>
                  <div className="stat-sub mono">
                    成品内孔 ≈ {fmt(viaResult.finishedHoleMm, 2)} mm | 桶壁 {fmt(viaResult.areaMil2, 1)} mil²
                  </div>
                </div>

                <div className="tool-stat-card">
                  <div className="stat-label">单孔 / 并联直流电阻</div>
                  <div className="stat-value mono">
                    {fmt(viaResult.singleViaResistanceMohms, 2)} / {fmt(viaResult.parallelResistanceMohms, 3)} mΩ
                  </div>
                  <div className="stat-sub mono">
                    并联压降 {fmt(viaResult.parallelVoltageDropMv, 2)} mV | 功耗 {fmt(viaResult.parallelPowerLossMw, 2)} mW
                  </div>
                </div>

                <div className="tool-stat-card is-purple">
                  <div className="stat-label">单孔寄生电感 L_via</div>
                  <div className="stat-value mono">{fmt(viaResult.lViaNh, 2)} nH</div>
                  <div className="stat-sub">去耦电容焊盘建议紧贴打 ≥2 颗过孔降低回路电感</div>
                </div>
              </div>

              <p className="tool-note" style={{ marginTop: 10 }}>
                Layout 工程提示：大电流换层时切勿将所有过孔排在与电流垂直的单排直线上（会截断参考平面引发“电流拥挤效应”），建议采用交错矩阵排列并保证铺铜连接颈宽充足。
              </p>
            </>
          )}
        </div>
      </section>
    </div>
  )
}
