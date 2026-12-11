import { useState } from 'react'
import { formatResistance } from './hardwareCalcs.ts'
import { calculateResistorBands, RESISTOR_COLORS, resistorBandOptions, resistorBandRoles } from './resistorColor.ts'
import type { BandRole } from './resistorColor.ts'

const bandLabels: Record<BandRole, string> = {
  first: '有效数字 1',
  second: '有效数字 2',
  third: '有效数字 3',
  multiplier: '倍率',
  tolerance: '误差',
  temperature: '温度系数',
}

export default function ResistorColorTool() {
  const [count, setCount] = useState(4)
  const [bands, setBands] = useState<Record<BandRole, string>>({
    first: 'yellow', second: 'violet', third: 'black',
    multiplier: 'red', tolerance: 'gold', temperature: 'brown',
  })
  const roles = resistorBandRoles(count)
  const colors = roles.map(role => bands[role])
  const { ohms, tolerance, temperature } = calculateResistorBands(colors)
  const resistance = ohms >= 1e9 ? `${ohms / 1e9} GΩ` : formatResistance(ohms)

  return <>
    <section className="tool-panel" aria-label="色环输入">
      <div className="tool-row">
        <div className="tool-field">
          <label htmlFor="resistor-band-count">色环数量</label>
          <select className="tool-select" id="resistor-band-count" value={count} onChange={event => setCount(Number(event.target.value))}>
            {[3, 4, 5, 6].map(value => <option key={value} value={value}>{value} 环</option>)}
          </select>
        </div>
        <p className="tool-intro">从靠近电阻端部的第一环开始，按顺序选色。误差环通常与前面的色环距离较大。</p>
      </div>
      <svg className="resistor-preview" viewBox="0 0 300 76" aria-hidden="true">
        <path d="M8 38H292" stroke="#828992" strokeWidth="5" strokeLinecap="round" />
        <rect x="36" y="12" width="228" height="52" rx="18" fill="#e2c698" stroke="#9c7d52" />
        {roles.map((role, index) => <rect key={role} x={52 + index * 32 + (role === 'tolerance' || role === 'temperature' ? 12 : 0)}
          y="13" width="13" height="50" fill={RESISTOR_COLORS.find(color => color.id === colors[index])?.hex} />)}
      </svg>
      <div className="tool-grid-3">
        {roles.map((role, index) => <div key={role} className="tool-field">
          <label htmlFor={`resistor-band-${role}`}>第 {index + 1} 环 · {bandLabels[role]}</label>
          <select className="tool-select" id={`resistor-band-${role}`} value={bands[role]}
            onChange={event => setBands({ ...bands, [role]: event.target.value })}>
            {resistorBandOptions(role).map(color => <option key={color.id} value={color.id}>{color.label}</option>)}
          </select>
        </div>)}
      </div>
    </section>
    <div className="tool-stats-grid" role="status" aria-label="色环计算结果">
      <div className="tool-stat-card is-accent"><div className="stat-label">标称阻值</div><div className="stat-value">{resistance}</div></div>
      <div className="tool-stat-card"><div className="stat-label">允许误差</div><div className="stat-value">±{tolerance}%</div>
        {count === 3 && <div className="stat-sub">无误差环</div>}</div>
      {temperature !== null && <div className="tool-stat-card">
        <div className="stat-label">温度系数</div><div className="stat-value">±{temperature} ppm/°C</div>
      </div>}
    </div>
    <p className="tool-intro">按 IEC 60062 色环规则计算；特殊标记请以器件数据手册为准。</p>
  </>
}
