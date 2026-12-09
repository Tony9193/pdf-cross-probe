import { useState } from 'react'
import type { ToolComponentProps } from './registry.ts'
import {
  I2C_SPEED_SPECS,
  LDO_PACKAGE_PRESETS,
  LED_COLOR_PRESETS,
  SMD_RESISTOR_PACKAGES,
  calcI2cPullup,
  calcLedResistor,
  calcThermalBudget,
  encodeSmdResistor,
  formatResistance,
  type I2cSpeedMode,
} from './hardwareCalcs.ts'

type ActiveTab = 'all' | 'i2c' | 'led' | 'thermal'

function parseNum(raw: string, fallback = 0): number {
  const n = Number.parseFloat(raw)
  return Number.isFinite(n) ? n : fallback
}

function fmt(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return '—'
  return Number(value.toFixed(digits)).toString()
}

const I2C_VDD_PRESETS = [1.2, 1.8, 2.5, 3.3, 5.0] as const
const I2C_CAP_PRESETS = [
  { pf: 35, label: '35pF (短线单芯片)' },
  { pf: 100, label: '100pF (常规板内)' },
  { pf: 200, label: '200pF (多从机)' },
  { pf: 350, label: '350pF (长走线/线束)' },
] as const

const LED_SUPPLY_PRESETS = [3.3, 5.0, 12, 24] as const
const LED_CURRENT_PRESETS = [1, 2, 5, 10, 20] as const

const LDO_VIN_PRESETS = [3.3, 5.0, 9.0, 12, 24] as const
const LDO_VOUT_PRESETS = [1.2, 1.8, 2.5, 3.3, 5.0] as const
const LDO_IOUT_PRESETS = [50, 150, 300, 500, 1000] as const
const LDO_TA_PRESETS = [25, 45, 60, 70, 85] as const

export default function PeripheralThermalTool(_props: ToolComponentProps) {
  const [activeTab, setActiveTab] = useState<ActiveTab>('all')

  // 1. I2C Pull-up state
  const [i2cSpeed, setI2cSpeed] = useState<I2cSpeedMode>('fast_400k')
  const [i2cVddStr, setI2cVddStr] = useState('3.3')
  const [i2cCapPfStr, setI2cCapPfStr] = useState('100')
  const [i2cIolStr, setI2cIolStr] = useState('')
  const [i2cVolStr, setI2cVolStr] = useState('')

  // 2. LED Current-limit state
  const [ledSupplyVStr, setLedSupplyVStr] = useState('5')
  const [ledVfStr, setLedVfStr] = useState('2.0')
  const [ledTargetMaStr, setLedTargetMaStr] = useState('5')
  const [ledCountStr, setLedCountStr] = useState('1')

  // 3. LDO Thermal state
  const [ldoVinStr, setLdoVinStr] = useState('5.0')
  const [ldoVoutStr, setLdoVoutStr] = useState('3.3')
  const [ldoIoutMaStr, setLdoIoutMaStr] = useState('300')
  const [ldoIqMaStr, setLdoIqMaStr] = useState('0.5')
  const [ldoAmbientCStr, setLdoAmbientCStr] = useState('45')
  const [ldoThetaJaStr, setLdoThetaJaStr] = useState('65')
  const [ldoMaxTjCStr, setLdoMaxTjCStr] = useState('125')

  const i2cVdd = parseNum(i2cVddStr, 0)
  const i2cSpec = I2C_SPEED_SPECS[i2cSpeed]
  const i2cResult = calcI2cPullup({
    vdd: i2cVdd,
    busCapPf: parseNum(i2cCapPfStr, 0),
    speedMode: i2cSpeed,
    iolMa: i2cIolStr.trim() === '' ? undefined : parseNum(i2cIolStr, 0),
    volMax: i2cVolStr.trim() === '' ? undefined : parseNum(i2cVolStr, 0),
  })

  const ledResult = calcLedResistor({
    supplyV: parseNum(ledSupplyVStr, 0),
    ledVf: parseNum(ledVfStr, 0),
    targetCurrentMa: parseNum(ledTargetMaStr, 0),
    ledCount: parseNum(ledCountStr, 1),
  })
  const ledResCodes = ledResult.valid ? encodeSmdResistor(ledResult.recommendedE24Ohms) : {}

  const thermalResult = calcThermalBudget({
    vin: parseNum(ldoVinStr, 0),
    vout: parseNum(ldoVoutStr, 0),
    ioutMa: parseNum(ldoIoutMaStr, 0),
    iqMa: parseNum(ldoIqMaStr, 0),
    ambientC: parseNum(ldoAmbientCStr, 25),
    thetaJa: parseNum(ldoThetaJaStr, 0),
    maxTjC: parseNum(ldoMaxTjCStr, 125),
  })

  const showI2c = activeTab === 'all' || activeTab === 'i2c'
  const showLed = activeTab === 'all' || activeTab === 'led'
  const showThermal = activeTab === 'all' || activeTab === 'thermal'

  return (
    <div className="tool-page">
      <div className="tool-row" style={{ justifyContent: 'space-between' }}>
        <p className="tool-intro" style={{ flex: 1, minWidth: 260 }}>
          硬件原理图外围参数防呆三合一：依 <strong>NXP UM10204 规范</strong> 计算 I2C 上拉阻值窗口，按{' '}
          <strong>50% 功率降额准则</strong> 优选 LED 限流电阻封装，并核算 LDO 线性稳压器热阻温升与最高结温{' '}
          <strong className="mono">Tj</strong>。
        </p>
        <div className="tool-pills" role="tablist" aria-label="计算模块筛选">
          <button
            type="button"
            className={`tool-pill ${activeTab === 'all' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('all')}
          >
            全部展开
          </button>
          <button
            type="button"
            className={`tool-pill ${activeTab === 'i2c' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('i2c')}
          >
            I2C 上拉
          </button>
          <button
            type="button"
            className={`tool-pill ${activeTab === 'led' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('led')}
          >
            LED 限流封装
          </button>
          <button
            type="button"
            className={`tool-pill ${activeTab === 'thermal' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('thermal')}
          >
            LDO 结温热阻
          </button>
        </div>
      </div>

      {/* Section 1: I2C Pull-Up */}
      {showI2c && (
        <section className="tool-panel">
          <div className="tool-panel-header">
            <h2>1. I2C 总线上拉电阻区间速算 (NXP UM10204)</h2>
            <div className="tool-pills" role="group" aria-label="I2C 速率模式">
              {(Object.keys(I2C_SPEED_SPECS) as I2cSpeedMode[]).map(mode => (
                <button
                  key={mode}
                  type="button"
                  className={`tool-pill ${i2cSpeed === mode ? 'is-active' : ''}`}
                  aria-pressed={i2cSpeed === mode}
                  onClick={() => setI2cSpeed(mode)}
                >
                  {I2C_SPEED_SPECS[mode].label}
                </button>
              ))}
            </div>
          </div>

          <div className="tool-grid-4">
            <div className="tool-field">
              <label htmlFor="i2c-vdd">上拉电源电压 VDD (V)</label>
              <input
                id="i2c-vdd"
                type="number"
                step="any"
                min="0.8"
                className="tool-input mono"
                value={i2cVddStr}
                onChange={e => setI2cVddStr(e.target.value)}
              />
              <div className="tool-row" style={{ gap: 4 }}>
                {I2C_VDD_PRESETS.map(v => (
                  <button
                    key={v}
                    type="button"
                    className={`tool-chip-btn ${Math.abs(i2cVdd - v) < 0.01 ? 'is-active' : ''}`}
                    onClick={() => setI2cVddStr(String(v))}
                  >
                    {v}V
                  </button>
                ))}
              </div>
            </div>

            <div className="tool-field">
              <label htmlFor="i2c-cb">总线等效总电容 Cb (pF，含走线+引脚+ESD管)</label>
              <input
                id="i2c-cb"
                type="number"
                step="any"
                min="1"
                className="tool-input mono"
                value={i2cCapPfStr}
                onChange={e => setI2cCapPfStr(e.target.value)}
              />
              <div className="tool-row" style={{ gap: 4 }}>
                {I2C_CAP_PRESETS.map(p => (
                  <button
                    key={p.pf}
                    type="button"
                    title={p.label}
                    className={`tool-chip-btn ${Math.abs(parseNum(i2cCapPfStr) - p.pf) < 0.5 ? 'is-active' : ''}`}
                    onClick={() => setI2cCapPfStr(String(p.pf))}
                  >
                    {p.pf}pF
                  </button>
                ))}
              </div>
            </div>

            <div className="tool-field">
              <label htmlFor="i2c-iol">驱动灌电流能力 IOL (mA，选填)</label>
              <input
                id="i2c-iol"
                type="number"
                step="any"
                min="0.5"
                placeholder={`规范默认 ${i2cSpec.defaultIolMa} mA`}
                className="tool-input mono"
                value={i2cIolStr}
                onChange={e => setI2cIolStr(e.target.value)}
              />
            </div>

            <div className="tool-field">
              <label htmlFor="i2c-vol">低电平上限 VOL_max (V，选填)</label>
              <input
                id="i2c-vol"
                type="number"
                step="any"
                min="0.05"
                placeholder={`规范默认 ${fmt(i2cVdd > 2 ? 0.4 : Math.max(0, 0.2 * i2cVdd), 2)} V`}
                className="tool-input mono"
                value={i2cVolStr}
                onChange={e => setI2cVolStr(e.target.value)}
              />
            </div>
          </div>

          <div style={{ marginTop: 14 }}>
            {!i2cResult.valid ? (
              <div className="tool-banner is-bad">请输入有效的上拉电压 VDD（需大于 VOL_max）及正数总线电容 Cb。</div>
            ) : (
              <>
                <div className="tool-stats-grid">
                  <div className={`tool-stat-card ${i2cResult.validRange && !i2cResult.busCapExceedsSpec ? 'is-accent' : 'is-bad'}`}>
                    <div className="stat-label">推荐优选 E24 阻值</div>
                    <div className="stat-value mono">
                      {i2cResult.recommendedStandardOhms !== null
                        ? formatResistance(i2cResult.recommendedStandardOhms)
                        : '无解'}
                    </div>
                    <div className="stat-sub mono">
                      {i2cResult.actualRiseTimeNs !== null
                        ? `tr ≈ ${fmt(i2cResult.actualRiseTimeNs, 0)} ns (上限 ${i2cResult.trMaxNs} ns)`
                        : 'Rp_min > Rp_max'}
                    </div>
                  </div>

                  <div className="tool-stat-card">
                    <div className="stat-label">最小阻值下限 Rp(min)</div>
                    <div className="stat-value mono">{formatResistance(i2cResult.rpMinOhms)}</div>
                    <div className="stat-sub mono">
                      防 VOL 超 {fmt(i2cResult.appliedVolMax, 2)}V (@IOL={i2cResult.appliedIolMa}mA)
                    </div>
                  </div>

                  <div className="tool-stat-card">
                    <div className="stat-label">最大阻值上限 Rp(max)</div>
                    <div className="stat-value mono">{formatResistance(i2cResult.rpMaxOhms)}</div>
                    <div className="stat-sub mono">
                      防上升沿超 {i2cResult.trMaxNs} ns (0.3→0.7 VDD)
                    </div>
                  </div>

                  <div className="tool-stat-card">
                    <div className="stat-label">推荐值拉低灌电流</div>
                    <div className="stat-value mono">
                      {i2cResult.sinkCurrentAtRecommendedMa !== null
                        ? `${fmt(i2cResult.sinkCurrentAtRecommendedMa, 2)} mA`
                        : '—'}
                    </div>
                    <div className="stat-sub mono">
                      最大允许电容 Cb(max) ≈ {fmt(i2cResult.maxBusCapPf, 0)} pF
                    </div>
                  </div>
                </div>

                {!i2cResult.validRange ? (
                  <div className="tool-banner is-bad" style={{ marginTop: 10 }}>
                    <strong>阻值窗口冲突 (Rp_min &gt; Rp_max)：</strong> 当前总线电容（{i2cCapPfStr} pF）过大，满足{' '}
                    {i2cSpec.trMaxNs} ns 上升时间所需的强上拉电阻会超出端口 {i2cResult.appliedIolMa} mA 灌电流能力！建议：选用超低结电容
                    TVS/ESD 管、缩短走线、使用 I2C 缓冲中继器（如 PCA9515/TCA9517）分段隔离电容，或降速至 100kHz。
                  </div>
                ) : i2cResult.busCapExceedsSpec ? (
                  <div className="tool-banner is-warn" style={{ marginTop: 10 }}>
                    <strong>超出规范电容上限提示：</strong> 虽然数学上存在可用阻值，但当前 Cb 超出了 UM10204 规定的{' '}
                    {i2cResult.specMaxBusCapPf} pF 上限，建议增加 I2C 总线缓冲器以保证高低温可靠性。
                  </div>
                ) : i2cResult.candidateStandardOhms.length > 0 ? (
                  <div className="tool-row" style={{ marginTop: 10, gap: 6 }}>
                    <span className="tool-note">区间内全部合规 E24 阻值：</span>
                    {i2cResult.candidateStandardOhms.map(r => {
                      const trNs = 0.8473 * r * (parseNum(i2cCapPfStr, 0) * 1e-12) * 1e9
                      const isRec = r === i2cResult.recommendedStandardOhms
                      return (
                        <span
                          key={r}
                          className={`tool-tag mono ${isRec ? 'tag-ok' : 'tag-muted'}`}
                          title={`上升时间 ≈ ${fmt(trNs, 0)} ns，拉低电流 ≈ ${fmt((i2cVdd / r) * 1000, 2)} mA`}
                        >
                          {formatResistance(r)} ({fmt(trNs, 0)}ns)
                        </span>
                      )
                    })}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </section>
      )}

      {/* Section 2: LED Current-Limit & Package Derating */}
      {showLed && (
        <section className="tool-panel">
          <div className="tool-panel-header">
            <h2>2. LED / 光耦限流电阻 & 50% 功率降额封装选型</h2>
            <div className="tool-row" style={{ gap: 5 }}>
              {LED_COLOR_PRESETS.map(p => (
                <button
                  key={p.label}
                  type="button"
                  className={`tool-btn-sm ${Math.abs(parseNum(ledVfStr) - p.vf) < 0.02 ? 'is-active' : ''}`}
                  onClick={() => {
                    setLedVfStr(String(p.vf))
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="tool-grid-4">
            <div className="tool-field">
              <label htmlFor="led-vs">供电电压 Vs (V)</label>
              <input
                id="led-vs"
                type="number"
                step="any"
                min="0.5"
                className="tool-input mono"
                value={ledSupplyVStr}
                onChange={e => setLedSupplyVStr(e.target.value)}
              />
              <div className="tool-row" style={{ gap: 4 }}>
                {LED_SUPPLY_PRESETS.map(v => (
                  <button
                    key={v}
                    type="button"
                    className={`tool-chip-btn ${Math.abs(parseNum(ledSupplyVStr) - v) < 0.01 ? 'is-active' : ''}`}
                    onClick={() => setLedSupplyVStr(String(v))}
                  >
                    {v}V
                  </button>
                ))}
              </div>
            </div>

            <div className="tool-field">
              <label htmlFor="led-vf">单颗正向压降 Vf (V)</label>
              <input
                id="led-vf"
                type="number"
                step="any"
                min="0.2"
                className="tool-input mono"
                value={ledVfStr}
                onChange={e => setLedVfStr(e.target.value)}
              />
            </div>

            <div className="tool-field">
              <label htmlFor="led-if">目标驱动电流 If (mA)</label>
              <input
                id="led-if"
                type="number"
                step="any"
                min="0.1"
                className="tool-input mono"
                value={ledTargetMaStr}
                onChange={e => setLedTargetMaStr(e.target.value)}
              />
              <div className="tool-row" style={{ gap: 4 }}>
                {LED_CURRENT_PRESETS.map(ma => (
                  <button
                    key={ma}
                    type="button"
                    className={`tool-chip-btn ${Math.abs(parseNum(ledTargetMaStr) - ma) < 0.01 ? 'is-active' : ''}`}
                    onClick={() => setLedTargetMaStr(String(ma))}
                  >
                    {ma}mA
                  </button>
                ))}
              </div>
            </div>

            <div className="tool-field">
              <label htmlFor="led-count">串联颗数 N (颗)</label>
              <input
                id="led-count"
                type="number"
                step="1"
                min="1"
                max="50"
                className="tool-input mono"
                value={ledCountStr}
                onChange={e => setLedCountStr(e.target.value)}
              />
            </div>
          </div>

          <div style={{ marginTop: 14 }}>
            {!ledResult.valid ? (
              <div className="tool-banner is-bad">{ledResult.error}</div>
            ) : (
              <>
                <div className="tool-stats-grid">
                  <div className="tool-stat-card is-accent">
                    <div className="stat-label">推荐 E24 限流电阻</div>
                    <div className="stat-value mono">
                      {formatResistance(ledResult.recommendedE24Ohms)}
                    </div>
                    <div className="stat-sub mono">
                      理论 {formatResistance(ledResult.idealOhms)} | 丝印{' '}
                      {ledResCodes.code3Digit ?? ledResCodes.code4Digit ?? '—'}
                    </div>
                  </div>

                  <div className="tool-stat-card">
                    <div className="stat-label">实际工作电流 If</div>
                    <div className="stat-value mono">{fmt(ledResult.actualMa, 2)} mA</div>
                    <div className="stat-sub mono">
                      电阻压差 {fmt(ledResult.headroomV, 2)} V (总 Vf={fmt(ledResult.totalVf, 2)}V)
                    </div>
                  </div>

                  <div className={`tool-stat-card ${ledResult.exceedsSingle2512Derated ? 'is-bad' : 'is-ok'}`}>
                    <div className="stat-label">电阻实际发热功耗 P_R</div>
                    <div className="stat-value mono">{fmt(ledResult.powerMw, 1)} mW</div>
                    <div className="stat-sub mono">
                      LED 发光功率 {fmt(ledResult.ledPowerMw, 1)} mW (效率 {fmt(ledResult.efficiencyPct, 0)}%)
                    </div>
                  </div>

                  <div className={`tool-stat-card ${ledResult.exceedsSingle2512Derated ? 'is-bad' : 'is-purple'}`}>
                    <div className="stat-label">推荐最小封装 (50% 功率降额)</div>
                    <div className="stat-value" style={{ fontSize: 16 }}>
                      {ledResult.recommendedPackage}
                    </div>
                    <div className="stat-sub mono">
                      {ledResult.packageDeratedMaxMw !== null
                        ? `50% 降额安全上限 ${ledResult.packageDeratedMaxMw} mW`
                        : '建议多颗分摊功耗或改恒流驱动'}
                    </div>
                  </div>
                </div>

                {/* Package derating matrix */}
                <div className="tool-row" style={{ marginTop: 10, gap: 6 }}>
                  <span className="tool-note">各封装 50% 降额核查：</span>
                  {SMD_RESISTOR_PACKAGES.map(pkg => {
                    const pass50 = ledResult.powerMw <= pkg.derated50Mw
                    const pass100 = ledResult.powerMw <= pkg.ratedMw
                    const cls = pass50 ? 'tag-ok' : pass100 ? 'tag-warn' : 'tag-bad'
                    const statusTxt = pass50 ? '安全' : pass100 ? '超50%降额' : '过载禁选'
                    return (
                      <span
                        key={pkg.size}
                        className={`tool-tag mono ${cls}`}
                        title={`额定 ${pkg.ratedMw}mW，50%降额上限 ${pkg.derated50Mw}mW`}
                      >
                        {pkg.size} (≤{pkg.derated50Mw}mW): {statusTxt}
                      </span>
                    )
                  })}
                </div>
              </>
            )}
          </div>
        </section>
      )}

      {/* Section 3: LDO Thermal Budget */}
      {showThermal && (
        <section className="tool-panel">
          <div className="tool-panel-header">
            <h2>3. LDO 线性稳压器功耗、温升与最高结温 Tj 速算</h2>
            <span className="tool-tag tag-info">Tj = Ta + Pd × θJA</span>
          </div>

          <div className="tool-field" style={{ marginBottom: 12 }}>
            <span className="field-label">常用封装热阻 θJA 典型值一键带入 (JEDEC 标准板估算，实际取决于敷铜面积与散热过孔)</span>
            <div className="tool-row" style={{ gap: 6 }}>
              {LDO_PACKAGE_PRESETS.map(pkg => (
                <button
                  key={pkg.label}
                  type="button"
                  title={pkg.hint}
                  className={`tool-chip-btn ${Math.abs(parseNum(ldoThetaJaStr) - pkg.thetaJa) < 0.5 ? 'is-active' : ''}`}
                  onClick={() => setLdoThetaJaStr(String(pkg.thetaJa))}
                >
                  {pkg.label}
                </button>
              ))}
            </div>
          </div>

          <div className="tool-grid-3">
            <div className="tool-field">
              <label htmlFor="ldo-vin">输入电压 Vin (V)</label>
              <input
                id="ldo-vin"
                type="number"
                step="any"
                min="0.5"
                className="tool-input mono"
                value={ldoVinStr}
                onChange={e => setLdoVinStr(e.target.value)}
              />
              <div className="tool-row" style={{ gap: 4 }}>
                {LDO_VIN_PRESETS.map(v => (
                  <button
                    key={v}
                    type="button"
                    className={`tool-chip-btn ${Math.abs(parseNum(ldoVinStr) - v) < 0.01 ? 'is-active' : ''}`}
                    onClick={() => setLdoVinStr(String(v))}
                  >
                    {v}V
                  </button>
                ))}
              </div>
            </div>

            <div className="tool-field">
              <label htmlFor="ldo-vout">输出电压 Vout (V)</label>
              <input
                id="ldo-vout"
                type="number"
                step="any"
                min="0"
                className="tool-input mono"
                value={ldoVoutStr}
                onChange={e => setLdoVoutStr(e.target.value)}
              />
              <div className="tool-row" style={{ gap: 4 }}>
                {LDO_VOUT_PRESETS.map(v => (
                  <button
                    key={v}
                    type="button"
                    className={`tool-chip-btn ${Math.abs(parseNum(ldoVoutStr) - v) < 0.01 ? 'is-active' : ''}`}
                    onClick={() => setLdoVoutStr(String(v))}
                  >
                    {v}V
                  </button>
                ))}
              </div>
            </div>

            <div className="tool-field">
              <label htmlFor="ldo-iout">负载输出电流 Iout (mA)</label>
              <input
                id="ldo-iout"
                type="number"
                step="any"
                min="0"
                className="tool-input mono"
                value={ldoIoutMaStr}
                onChange={e => setLdoIoutMaStr(e.target.value)}
              />
              <div className="tool-row" style={{ gap: 4 }}>
                {LDO_IOUT_PRESETS.map(ma => (
                  <button
                    key={ma}
                    type="button"
                    className={`tool-chip-btn ${Math.abs(parseNum(ldoIoutMaStr) - ma) < 0.1 ? 'is-active' : ''}`}
                    onClick={() => setLdoIoutMaStr(String(ma))}
                  >
                    {ma}mA
                  </button>
                ))}
              </div>
            </div>

            <div className="tool-field">
              <label htmlFor="ldo-theta">结到环境热阻 θJA (°C/W)</label>
              <input
                id="ldo-theta"
                type="number"
                step="any"
                min="1"
                className="tool-input mono"
                value={ldoThetaJaStr}
                onChange={e => setLdoThetaJaStr(e.target.value)}
              />
            </div>

            <div className="tool-field">
              <label htmlFor="ldo-ta">机壳内最高环温 Ta (°C)</label>
              <input
                id="ldo-ta"
                type="number"
                step="any"
                className="tool-input mono"
                value={ldoAmbientCStr}
                onChange={e => setLdoAmbientCStr(e.target.value)}
              />
              <div className="tool-row" style={{ gap: 4 }}>
                {LDO_TA_PRESETS.map(ta => (
                  <button
                    key={ta}
                    type="button"
                    className={`tool-chip-btn ${Math.abs(parseNum(ldoAmbientCStr) - ta) < 0.1 ? 'is-active' : ''}`}
                    onClick={() => setLdoAmbientCStr(String(ta))}
                  >
                    {ta}°C
                  </button>
                ))}
              </div>
            </div>

            <div className="tool-field">
              <label htmlFor="ldo-iq">静态电流 Iq (mA) / 允许最高结温 Tj_max (°C)</label>
              <div className="tool-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                <input
                  id="ldo-iq"
                  type="number"
                  step="any"
                  min="0"
                  title="芯片自身静态电流 Iq (mA)"
                  placeholder="Iq(mA)"
                  className="tool-input mono"
                  style={{ width: '48%' }}
                  value={ldoIqMaStr}
                  onChange={e => setLdoIqMaStr(e.target.value)}
                />
                <input
                  id="ldo-tjmax"
                  type="number"
                  step="any"
                  min="50"
                  title="规格书最大允许结温 Tj_max (°C)"
                  placeholder="Tj_max"
                  className="tool-input mono"
                  style={{ width: '52%' }}
                  value={ldoMaxTjCStr}
                  onChange={e => setLdoMaxTjCStr(e.target.value)}
                />
              </div>
              <div className="tool-row" style={{ gap: 4 }}>
                {[125, 150].map(tj => (
                  <button
                    key={tj}
                    type="button"
                    className={`tool-chip-btn ${Math.abs(parseNum(ldoMaxTjCStr) - tj) < 0.1 ? 'is-active' : ''}`}
                    onClick={() => setLdoMaxTjCStr(String(tj))}
                  >
                    Tj≤{tj}°C
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div style={{ marginTop: 14 }}>
            {!thermalResult.valid ? (
              <div className="tool-banner is-bad">{thermalResult.error}</div>
            ) : (
              <>
                <div className="tool-stats-grid">
                  <div className={`tool-stat-card is-${thermalResult.status}`}>
                    <div className="stat-label">估算芯片结温 Tj</div>
                    <div className="stat-value mono">{fmt(thermalResult.tjC, 1)} °C</div>
                    <div className="stat-sub mono">
                      上限 {thermalResult.maxTjC} °C | 温升 +{fmt(thermalResult.tempRiseC, 1)} °C
                    </div>
                  </div>

                  <div className={`tool-stat-card is-${thermalResult.status}`}>
                    <div className="stat-label">热安全裕量 (Tj_max - Tj)</div>
                    <div className="stat-value mono">
                      {thermalResult.marginC >= 0 ? `+${fmt(thermalResult.marginC, 1)}` : fmt(thermalResult.marginC, 1)} °C
                    </div>
                    <div className="stat-sub">
                      {thermalResult.status === 'ok'
                        ? '热设计安全裕量充足 (≥20°C)'
                        : thermalResult.status === 'warn'
                          ? '接近结温上限，建议加强敷铜散热'
                          : '超出最高结温！将触发过温关断或损坏'}
                    </div>
                  </div>

                  <div className="tool-stat-card">
                    <div className="stat-label">LDO 耗散功率 Pd</div>
                    <div className="stat-value mono">{fmt(thermalResult.pdWatts, 3)} W</div>
                    <div className="stat-sub mono">
                      {fmt(thermalResult.pdMw, 0)} mW | 压差 ΔV = {fmt(thermalResult.dropoutV, 2)} V
                    </div>
                  </div>

                  <div className="tool-stat-card is-accent">
                    <div className="stat-label">当前散热最大极限电流</div>
                    <div className="stat-value mono">
                      {thermalResult.maxSafeCurrentMa !== null
                        ? `${fmt(thermalResult.maxSafeCurrentMa, 0)} mA`
                        : '—'}
                    </div>
                    <div className="stat-sub mono">
                      最大允许功耗 {fmt(thermalResult.maxSafePdWatts, 2)} W (@Ta={ldoAmbientCStr}°C)
                    </div>
                  </div>
                </div>

                {thermalResult.dropoutV > 0 && thermalResult.dropoutV < 0.3 && (
                  <div className="tool-banner is-warn" style={{ marginTop: 10 }}>
                    <strong>低压差提醒：</strong> 当前输入输出压差仅{' '}
                    <span className="mono">{fmt(thermalResult.dropoutV * 1000, 0)} mV</span>，请核对 LDO 规格书在该电流下的最大低压差{' '}
                    <span className="mono">V_dropout</span>（例如传统 1117 需 ≥1.1V~1.3V，低压差 CMOS LDO 通常需 ≥150~300mV），否则无法稳压！
                  </div>
                )}

                {thermalResult.status === 'bad' && (
                  <div className="tool-banner is-bad" style={{ marginTop: 10 }}>
                    <strong>过热风险整改建议：</strong> 估算结温已达{' '}
                    <span className="mono">{fmt(thermalResult.tjC, 1)} °C</span>，超出允许上限！建议：① 改用同步降压{' '}
                    <strong>DC-DC Buck</strong> 替代高压差 LDO；② 换用底部带裸露焊盘的封装（如 QFN/DFN EP 或 TO-252）并打满散热过孔连接内层地平面；③ 若输入电压固定，可在 Vin 前端串联大封装功率电阻分担一部分发热。
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
