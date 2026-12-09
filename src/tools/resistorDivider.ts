export type ResistorSeries = 'E24' | 'E96' | 'E24+E96'
export type DividerTopology = 'feedback' | 'divider'
export type ResistorSide = 'R1' | 'R2'

export const E24_BASE: readonly number[] = [
  1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0,
  3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1,
] as const

export const QUICK_VOUT_VALUES: readonly number[] = [
  1.0, 1.2, 1.5, 1.8, 2.5, 3.3, 5.0, 12,
] as const

export const QUICK_VIN_VALUES: readonly number[] = [
  3.3, 5.0, 12, 24, 36, 48,
] as const

export const QUICK_FIXED_RESISTOR_CHIPS: readonly string[] = [
  '10k',
  '22.1k',
  '33k',
  '49.9k',
  '100k',
  '200k',
  '1k',
  '120R',
  '240R',
] as const

export const OPTIMAL_RANGE_PRESETS: readonly {
  label: string
  min: string
  max: string
}[] = [
  { label: '1k ~ 1M (默认通用)', min: '1k', max: '1M' },
  { label: '10k ~ 200k (Buck 推荐阻抗)', min: '10k', max: '200k' },
  { label: '4.7k ~ 100k (高抗扰)', min: '4.7k', max: '100k' },
  { label: '100R ~ 10k (LDO / 低阻)', min: '100R', max: '10k' },
] as const

export const E96_BASE: readonly number[] = [
  1.00, 1.02, 1.05, 1.07, 1.10, 1.13, 1.15, 1.18, 1.21, 1.24, 1.27, 1.30,
  1.33, 1.37, 1.40, 1.43, 1.47, 1.50, 1.54, 1.58, 1.62, 1.65, 1.69, 1.74,
  1.78, 1.82, 1.87, 1.91, 1.96, 2.00, 2.05, 2.10, 2.15, 2.21, 2.26, 2.32,
  2.37, 2.43, 2.49, 2.55, 2.61, 2.67, 2.74, 2.80, 2.87, 2.94, 3.01, 3.09,
  3.16, 3.24, 3.32, 3.40, 3.48, 3.57, 3.65, 3.74, 3.83, 3.92, 4.02, 4.12,
  4.22, 4.32, 4.42, 4.53, 4.64, 4.75, 4.87, 4.99, 5.11, 5.23, 5.36, 5.49,
  5.62, 5.76, 5.90, 6.04, 6.19, 6.34, 6.49, 6.65, 6.81, 6.98, 7.15, 7.32,
  7.50, 7.68, 7.87, 8.06, 8.25, 8.45, 8.66, 8.87, 9.09, 9.31, 9.53, 9.76,
] as const

export type SingleResistorCandidate = {
  ohms: number
  formatted: string
  r1Ohms: number
  r2Ohms: number
  actualVout: number
  errorVolts: number
  errorPercent: number
  dividerCurrentUa: number
  powerR1Mw: number
  powerR2Mw: number
  theveninOhms: number
}

export type ComboResistorCandidate = {
  mode: 'series' | 'parallel'
  raOhms: number
  rbOhms: number
  raFormatted: string
  rbFormatted: string
  equivalentOhms: number
  equivalentFormatted: string
  expression: string
  r1Ohms: number
  r2Ohms: number
  actualVout: number
  errorVolts: number
  errorPercent: number
  dividerCurrentUa: number
  powerR1Mw: number
  powerR2Mw: number
}

export type SolveFixedResistorInput = {
  topology: DividerTopology
  vTarget: number
  vRefOrIn: number
  fixedSide: ResistorSide
  fixedOhms: number
  series: ResistorSeries
  singleLimit?: number
  comboLimit?: number
}

export type SolveFixedResistorResult =
  | {
      ok: true
      targetSide: ResistorSide
      fixedSide: ResistorSide
      fixedOhms: number
      fixedFormatted: string
      idealOhms: number
      idealFormatted: string
      idealRatioR1ToR2: number
      zeroJumperDirect: boolean
      singles: SingleResistorCandidate[]
      combos: ComboResistorCandidate[]
    }
  | {
      ok: false
      error: string
    }

export type OptimalPairCandidate = {
  r1: number
  r2: number
  r1Formatted: string
  r2Formatted: string
  actualVout: number
  errorVolts: number
  errorPercent: number
  dividerCurrentUa: number
  powerR1Mw: number
  powerR2Mw: number
  totalPowerMw: number
}

export type SolveOptimalPairInput = {
  topology: DividerTopology
  vTarget: number
  vRefOrIn: number
  series: ResistorSeries
  minOhms?: number
  maxOhms?: number
  limit?: number
}

export type SolveOptimalPairResult =
  | {
      ok: true
      idealRatioR1ToR2: number
      candidates: OptimalPairCandidate[]
    }
  | {
      ok: false
      error: string
    }

export type ForwardDividerInput = {
  topology: DividerTopology
  vRefOrIn: number
  r1aOhms: number
  r1bOhms?: number | null
  r2aOhms: number
  r2bOhms?: number | null
  vNominal?: number | null
}

export type ForwardDividerResult =
  | {
      ok: true
      r1EqOhms: number
      r1EqFormatted: string
      r2EqOhms: number
      r2EqFormatted: string
      vout: number
      vAcrossR1: number
      vAcrossR2: number
      dividerCurrentUa: number
      theveninOhms: number
      theveninFormatted: string
      powerR1aMw: number
      powerR1bMw: number
      powerR2aMw: number
      powerR2bMw: number
      totalPowerMw: number
      errorVolts: number | null
      errorPercent: number | null
    }
  | {
      ok: false
      error: string
    }

function getSeriesMantissas(series: ResistorSeries): number[] {
  if (series === 'E24') {
    return [...E24_BASE]
  }
  if (series === 'E96') {
    return [...E96_BASE]
  }
  const merged = new Set<number>()
  for (const v of E24_BASE) {
    merged.add(Math.round(v * 100) / 100)
  }
  for (const v of E96_BASE) {
    merged.add(Math.round(v * 100) / 100)
  }
  return [...merged].sort((a, b) => a - b)
}

export function generateStandardResistors(
  series: ResistorSeries,
  minOhms = 1,
  maxOhms = 10_000_000,
): number[] {
  if (!Number.isFinite(minOhms) || !Number.isFinite(maxOhms) || maxOhms <= 0 || minOhms > maxOhms) {
    return []
  }
  const safeMin = Math.max(minOhms, 0.01)
  const mantissas = getSeriesMantissas(series)
  const minExp = Math.floor(Math.log10(safeMin)) - 1
  const maxExp = Math.ceil(Math.log10(maxOhms)) + 1
  const values: number[] = []
  const seen = new Set<number>()

  for (let exp = minExp; exp <= maxExp; exp++) {
    const scale = 10 ** exp
    for (const m of mantissas) {
      // Scale integer centi-mantissa to avoid binary float artifacts like 49900.00000000001
      const scaled =
        exp >= 2
          ? Math.round(m * 100) * 10 ** (exp - 2)
          : Number((m * scale).toPrecision(8))
      if (scaled >= minOhms - 1e-9 && scaled <= maxOhms + 1e-9 && !seen.has(scaled)) {
        seen.add(scaled)
        values.push(scaled)
      }
    }
  }

  values.sort((a, b) => a - b)
  return values
}

function formatSignificant(value: number, maxDecimals: number): string {
  const rounded = Number(value.toFixed(maxDecimals))
  return String(rounded)
}

export function formatResistance(ohms: number): string {
  if (!Number.isFinite(ohms) || ohms < 0) {
    return '—'
  }
  if (ohms === 0) {
    return '0 Ω'
  }
  if (ohms >= 1_000_000) {
    return `${formatSignificant(ohms / 1_000_000, 4)} MΩ`
  }
  if (ohms >= 1_000) {
    return `${formatSignificant(ohms / 1_000, 4)} kΩ`
  }
  return `${formatSignificant(ohms, 3)} Ω`
}

export function formatResistanceCompact(ohms: number): string {
  if (!Number.isFinite(ohms) || ohms < 0) {
    return ''
  }
  if (ohms === 0) {
    return '0R'
  }
  if (ohms >= 1_000_000) {
    return `${formatSignificant(ohms / 1_000_000, 4)}M`
  }
  if (ohms >= 1_000) {
    return `${formatSignificant(ohms / 1_000, 4)}k`
  }
  return `${formatSignificant(ohms, 3)}R`
}

export function formatSignedPercent(pct: number): string {
  if (!Number.isFinite(pct)) {
    return '—'
  }
  if (Math.abs(pct) < 0.00005) {
    return '0.00%'
  }
  const sign = pct > 0 ? '+' : ''
  return `${sign}${pct.toFixed(2)}%`
}

export function formatVoltageDelta(volts: number): string {
  if (!Number.isFinite(volts)) {
    return '—'
  }
  if (Math.abs(volts) < 0.00005) {
    return '0.0 mV'
  }
  const sign = volts > 0 ? '+' : ''
  if (Math.abs(volts) < 1) {
    return `${sign}${(volts * 1000).toFixed(1)} mV`
  }
  return `${sign}${volts.toFixed(4)} V`
}

export function formatCurrentUa(ua: number): string {
  if (!Number.isFinite(ua) || ua < 0) {
    return '—'
  }
  if (ua >= 1_000) {
    return `${(ua / 1_000).toFixed(2)} mA`
  }
  return `${ua.toFixed(2)} µA`
}

export function formatPowerMw(mw: number): string {
  if (!Number.isFinite(mw) || mw < 0) {
    return '—'
  }
  if (mw === 0) {
    return '0 mW'
  }
  if (mw < 0.01) {
    return `${(mw * 1_000).toFixed(2)} µW`
  }
  return `${mw.toFixed(3)} mW`
}

export function parseResistanceInput(raw: string): number | null {
  if (typeof raw !== 'string') {
    return null
  }
  let cleaned = raw
    .trim()
    .replace(/[\s_,]/g, '')
    .replace(/(?:ohms?|Ω|ω)$/i, '')

  if (!cleaned) {
    return null
  }

  // Handle milliohm explicit suffix (e.g. "100mR")
  const milliohmMatch = /^(\d+(?:\.\d+)?)m[rR]$/i.exec(cleaned)
  if (milliohmMatch && cleaned.includes('m')) {
    const val = Number(milliohmMatch[1]) * 1e-3
    return Number.isFinite(val) && val >= 0 ? val : null
  }

  // Normalize "meg" suffix to "M"
  cleaned = cleaned.replace(/meg$/i, 'M')

  // Radix-letter engineering format: 4k7, 4R7, 22k1, 1M05, 0R47
  const radixMatch = /^(\d+)([rRkKmMgG])(\d+)$/.exec(cleaned)
  if (radixMatch) {
    const [, intPart, unitChar, fracPart] = radixMatch
    const base = Number(`${intPart}.${fracPart}`)
    const mult = unitMultiplier(unitChar)
    if (!Number.isFinite(base) || mult === null) {
      return null
    }
    return Number((base * mult).toPrecision(12))
  }

  // Standard number + optional unit suffix: 10k, 22.1K, 100R, 1.05M, 49900
  const suffixMatch = /^(\d+(?:\.\d+)?|\.\d+)([rRkKmMgG])?$/.exec(cleaned)
  if (!suffixMatch) {
    return null
  }
  const numPart = Number(suffixMatch[1])
  const unitChar = suffixMatch[2]
  if (!Number.isFinite(numPart) || numPart < 0) {
    return null
  }
  if (!unitChar) {
    return numPart
  }
  const mult = unitMultiplier(unitChar)
  if (mult === null) {
    return null
  }
  return Number((numPart * mult).toPrecision(12))
}

function unitMultiplier(unit: string): number | null {
  switch (unit) {
    case 'r':
    case 'R':
      return 1
    case 'k':
    case 'K':
      return 1_000
    case 'm':
    case 'M':
      return 1_000_000
    case 'g':
    case 'G':
      return 1_000_000_000
    default:
      return null
  }
}

function computeDividerMetrics(
  topology: DividerTopology,
  vRefOrIn: number,
  vTarget: number,
  r1Ohms: number,
  r2Ohms: number,
): {
  actualVout: number
  errorVolts: number
  errorPercent: number
  dividerCurrentUa: number
  powerR1Mw: number
  powerR2Mw: number
  theveninOhms: number
} {
  const actualVout =
    topology === 'feedback'
      ? vRefOrIn * (1 + r1Ohms / r2Ohms)
      : vRefOrIn * (r2Ohms / (r1Ohms + r2Ohms))

  const vR1 = topology === 'feedback' ? actualVout - vRefOrIn : vRefOrIn - actualVout
  const vR2 = topology === 'feedback' ? vRefOrIn : actualVout
  const dividerCurrentA =
    topology === 'feedback' ? vRefOrIn / r2Ohms : vRefOrIn / (r1Ohms + r2Ohms)

  const powerR1Mw = r1Ohms > 0 ? ((vR1 * vR1) / r1Ohms) * 1_000 : 0
  const powerR2Mw = r2Ohms > 0 ? ((vR2 * vR2) / r2Ohms) * 1_000 : 0
  const theveninOhms = r1Ohms + r2Ohms > 0 ? (r1Ohms * r2Ohms) / (r1Ohms + r2Ohms) : 0
  const errorVolts = actualVout - vTarget
  const errorPercent = vTarget !== 0 ? (errorVolts / vTarget) * 100 : 0

  return {
    actualVout,
    errorVolts,
    errorPercent,
    dividerCurrentUa: dividerCurrentA * 1_000_000,
    powerR1Mw,
    powerR2Mw,
    theveninOhms,
  }
}

function lowerBound(sorted: readonly number[], target: number): number {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (sorted[mid] < target) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  return lo
}

function buildSingleCandidate(
  topology: DividerTopology,
  vRefOrIn: number,
  vTarget: number,
  fixedSide: ResistorSide,
  fixedOhms: number,
  candidateOhms: number,
): SingleResistorCandidate {
  const r1Ohms = fixedSide === 'R1' ? fixedOhms : candidateOhms
  const r2Ohms = fixedSide === 'R2' ? fixedOhms : candidateOhms
  const metrics = computeDividerMetrics(topology, vRefOrIn, vTarget, r1Ohms, r2Ohms)
  return {
    ohms: candidateOhms,
    formatted: formatResistance(candidateOhms),
    r1Ohms,
    r2Ohms,
    ...metrics,
  }
}

function findTwoResistorCombos(
  topology: DividerTopology,
  vRefOrIn: number,
  vTarget: number,
  fixedSide: ResistorSide,
  fixedOhms: number,
  idealOhms: number,
  standards: readonly number[],
  comboLimit: number,
): ComboResistorCandidate[] {
  if (idealOhms <= 0 || standards.length === 0 || comboLimit <= 0) {
    return []
  }

  const candidates: ComboResistorCandidate[] = []
  const seenKeys = new Set<string>()

  const pushCombo = (mode: 'series' | 'parallel', ra: number, rb: number) => {
    const first = mode === 'series' ? Math.max(ra, rb) : Math.min(ra, rb)
    const second = mode === 'series' ? Math.min(ra, rb) : Math.max(ra, rb)
    const key = `${mode}:${first}:${second}`
    if (seenKeys.has(key)) {
      return
    }
    seenKeys.add(key)

    const eqOhms = mode === 'series' ? first + second : (first * second) / (first + second)
    const r1Ohms = fixedSide === 'R1' ? fixedOhms : eqOhms
    const r2Ohms = fixedSide === 'R2' ? fixedOhms : eqOhms
    const metrics = computeDividerMetrics(topology, vRefOrIn, vTarget, r1Ohms, r2Ohms)
    const raFormatted = formatResistance(first)
    const rbFormatted = formatResistance(second)

    candidates.push({
      mode,
      raOhms: first,
      rbOhms: second,
      raFormatted,
      rbFormatted,
      equivalentOhms: eqOhms,
      equivalentFormatted: formatResistance(eqOhms),
      expression:
        mode === 'series' ? `${raFormatted} + ${rbFormatted}` : `${raFormatted} // ${rbFormatted}`,
      r1Ohms,
      r2Ohms,
      actualVout: metrics.actualVout,
      errorVolts: metrics.errorVolts,
      errorPercent: metrics.errorPercent,
      dividerCurrentUa: metrics.dividerCurrentUa,
      powerR1Mw: metrics.powerR1Mw,
      powerR2Mw: metrics.powerR2Mw,
    })
  }

  // 1. Series: Ra + Rb ≈ idealOhms, with idealOhms * 0.5 <= Ra < idealOhms and Rb >= Ra / 200
  const seriesStart = lowerBound(standards, idealOhms * 0.49)
  const seriesEnd = lowerBound(standards, idealOhms)
  for (let i = seriesStart; i <= seriesEnd && i < standards.length; i++) {
    const ra = standards[i]
    if (ra >= idealOhms) {
      break
    }
    const neededRb = idealOhms - ra
    if (neededRb < ra / 200) {
      continue
    }
    const idx = lowerBound(standards, neededRb)
    for (let k = Math.max(0, idx - 1); k <= Math.min(standards.length - 1, idx + 1); k++) {
      const rb = standards[k]
      if (rb <= ra && rb >= ra / 200) {
        pushCombo('series', ra, rb)
      }
    }
  }

  // 2. Parallel: (Ra * Rb) / (Ra + Rb) ≈ idealOhms, with idealOhms < Ra <= 2 * idealOhms and Rb <= Ra * 200
  const parStart = lowerBound(standards, idealOhms)
  const parEnd = lowerBound(standards, idealOhms * 2.02)
  for (let i = parStart; i <= parEnd && i < standards.length; i++) {
    const ra = standards[i]
    if (ra <= idealOhms) {
      continue
    }
    if (ra > idealOhms * 2.02) {
      break
    }
    const neededRb = (ra * idealOhms) / (ra - idealOhms)
    if (neededRb > ra * 200) {
      continue
    }
    const idx = lowerBound(standards, neededRb)
    for (let k = Math.max(0, idx - 1); k <= Math.min(standards.length - 1, idx + 1); k++) {
      const rb = standards[k]
      if (rb >= ra && rb <= ra * 200) {
        pushCombo('parallel', ra, rb)
      }
    }
  }

  candidates.sort((a, b) => {
    const errDiff = Math.abs(a.errorVolts) - Math.abs(b.errorVolts)
    if (Math.abs(errDiff) > 1e-9) {
      return errDiff
    }
    const ratioA = Math.max(a.raOhms, a.rbOhms) / Math.min(a.raOhms, a.rbOhms)
    const ratioB = Math.max(b.raOhms, b.rbOhms) / Math.min(b.raOhms, b.rbOhms)
    return ratioA - ratioB
  })

  return candidates.slice(0, comboLimit)
}

export function solveFixedResistor(input: SolveFixedResistorInput): SolveFixedResistorResult {
  const {
    topology,
    vTarget,
    vRefOrIn,
    fixedSide,
    fixedOhms,
    series,
    singleLimit = 6,
    comboLimit = 4,
  } = input

  if (!Number.isFinite(vTarget) || !Number.isFinite(vRefOrIn) || !Number.isFinite(fixedOhms)) {
    return { ok: false, error: '请输入有效的电压与固定电阻数值。' }
  }
  if (fixedOhms <= 0) {
    return { ok: false, error: '已知固定端电阻必须大于 0 Ω。' }
  }

  const targetSide: ResistorSide = fixedSide === 'R1' ? 'R2' : 'R1'

  if (topology === 'feedback') {
    if (vRefOrIn <= 0) {
      return { ok: false, error: '芯片反馈基准电压 Vfb 必须大于 0 V。' }
    }
    if (vTarget < vRefOrIn - 1e-9) {
      return {
        ok: false,
        error: `Buck / LDO 反馈模式下，输出电压 Vout (${vTarget}V) 不能低于芯片基准电压 Vfb (${vRefOrIn}V)。`,
      }
    }

    // Special physical case: Vout == Vfb => R1 = 0Ω direct feedback
    if (Math.abs(vTarget - vRefOrIn) <= 1e-9) {
      if (fixedSide === 'R1') {
        return {
          ok: false,
          error: '当 Vout = Vfb 时无需分压（FB 直接连 Vout，即 R1 = 0 Ω、R2 不贴），无法在固定非零 R1 下求解有限 R2。',
        }
      }
      const zeroSingle = buildSingleCandidate(topology, vRefOrIn, vTarget, 'R2', fixedOhms, 0)
      return {
        ok: true,
        targetSide: 'R1',
        fixedSide: 'R2',
        fixedOhms,
        fixedFormatted: formatResistance(fixedOhms),
        idealOhms: 0,
        idealFormatted: '0 Ω (0R 直连)',
        idealRatioR1ToR2: 0,
        zeroJumperDirect: true,
        singles: [zeroSingle],
        combos: [],
      }
    }
  } else {
    if (vRefOrIn <= 0) {
      return { ok: false, error: '分压输入电压 Vin 必须大于 0 V。' }
    }
    if (vTarget <= 0 || vTarget >= vRefOrIn) {
      return {
        ok: false,
        error: `普通电阻分压模式下，输出电压 Vout (${vTarget}V) 必须满足 0 < Vout < Vin (${vRefOrIn}V)。`,
      }
    }
  }

  const idealRatioR1ToR2 =
    topology === 'feedback' ? vTarget / vRefOrIn - 1 : (vRefOrIn - vTarget) / vTarget

  const idealOhms =
    fixedSide === 'R2' ? fixedOhms * idealRatioR1ToR2 : fixedOhms / idealRatioR1ToR2

  const minSearch = Math.min(1, Math.max(0.1, idealOhms * 0.1))
  const maxSearch = Math.max(10_000_000, idealOhms * 10)
  const standards = generateStandardResistors(series, minSearch, maxSearch)

  const idx = lowerBound(standards, idealOhms)
  const windowStart = Math.max(0, idx - Math.max(singleLimit, 10))
  const windowEnd = Math.min(standards.length - 1, idx + Math.max(singleLimit, 10))
  const singlePool: SingleResistorCandidate[] = []

  for (let i = windowStart; i <= windowEnd; i++) {
    singlePool.push(
      buildSingleCandidate(topology, vRefOrIn, vTarget, fixedSide, fixedOhms, standards[i]),
    )
  }

  singlePool.sort((a, b) => {
    const vDiff = Math.abs(a.actualVout - vTarget) - Math.abs(b.actualVout - vTarget)
    if (Math.abs(vDiff) > 1e-12) {
      return vDiff
    }
    return Math.abs(a.ohms - idealOhms) - Math.abs(b.ohms - idealOhms)
  })

  const singles = singlePool.slice(0, singleLimit)
  const combos = findTwoResistorCombos(
    topology,
    vRefOrIn,
    vTarget,
    fixedSide,
    fixedOhms,
    idealOhms,
    standards,
    comboLimit,
  )

  return {
    ok: true,
    targetSide,
    fixedSide,
    fixedOhms,
    fixedFormatted: formatResistance(fixedOhms),
    idealOhms,
    idealFormatted: formatResistance(idealOhms),
    idealRatioR1ToR2,
    zeroJumperDirect: false,
    singles,
    combos,
  }
}

function practicalImpedancePenalty(r1: number, r2: number): number {
  let penalty = 0
  // Prefer R2 inside [10kΩ, 200kΩ], sweet spot around 33kΩ~49.9kΩ
  if (r2 < 10_000) {
    penalty += Math.log10(10_000 / r2) * 2.5
  } else if (r2 > 200_000) {
    penalty += Math.log10(r2 / 200_000) * 2.5
  }
  if (r1 < 10_000) {
    penalty += Math.log10(10_000 / r1) * 1.5
  } else if (r1 > 470_000) {
    penalty += Math.log10(r1 / 470_000) * 1.8
  }
  const geoMean = Math.sqrt(r1 * r2)
  penalty += Math.abs(Math.log10(geoMean / 47_000)) * 0.35
  return penalty
}

export function solveOptimalPair(input: SolveOptimalPairInput): SolveOptimalPairResult {
  const {
    topology,
    vTarget,
    vRefOrIn,
    series,
    minOhms = 1_000,
    maxOhms = 1_000_000,
    limit = 15,
  } = input

  if (!Number.isFinite(vTarget) || !Number.isFinite(vRefOrIn)) {
    return { ok: false, error: '请输入有效的目标电压与基准/输入电压。' }
  }
  if (!Number.isFinite(minOhms) || !Number.isFinite(maxOhms) || minOhms <= 0 || minOhms >= maxOhms) {
    return { ok: false, error: '阻值搜索区间无效，请确保最小阻值大于 0 且小于最大阻值。' }
  }

  if (topology === 'feedback') {
    if (vRefOrIn <= 0) {
      return { ok: false, error: '芯片反馈基准电压 Vfb 必须大于 0 V。' }
    }
    if (vTarget <= vRefOrIn) {
      return {
        ok: false,
        error:
          vTarget === vRefOrIn
            ? '当 Vout = Vfb 时直接将 FB 短接至 Vout（R1 = 0 Ω、R2 不贴）即可，无需双电阻分压。'
            : `Buck / LDO 反馈模式下，Vout (${vTarget}V) 必须大于 Vfb (${vRefOrIn}V)。`,
      }
    }
  } else {
    if (vRefOrIn <= 0 || vTarget <= 0 || vTarget >= vRefOrIn) {
      return {
        ok: false,
        error: `普通电阻分压模式下，必须满足 0 < Vout (${vTarget}V) < Vin (${vRefOrIn}V)。`,
      }
    }
  }

  const idealRatioR1ToR2 =
    topology === 'feedback' ? vTarget / vRefOrIn - 1 : (vRefOrIn - vTarget) / vTarget

  const standards = generateStandardResistors(series, minOhms, maxOhms)
  if (standards.length === 0) {
    return { ok: false, error: '所选阻值范围内没有可用的标准电阻值，请放宽上下限。' }
  }

  const pool: OptimalPairCandidate[] = []

  for (let j = 0; j < standards.length; j++) {
    const r2 = standards[j]
    const idealR1 = r2 * idealRatioR1ToR2
    const idx = lowerBound(standards, idealR1)
    const start = Math.max(0, idx - 2)
    const end = Math.min(standards.length - 1, idx + 2)

    for (let i = start; i <= end; i++) {
      const r1 = standards[i]
      const metrics = computeDividerMetrics(topology, vRefOrIn, vTarget, r1, r2)
      pool.push({
        r1,
        r2,
        r1Formatted: formatResistance(r1),
        r2Formatted: formatResistance(r2),
        actualVout: metrics.actualVout,
        errorVolts: metrics.errorVolts,
        errorPercent: metrics.errorPercent,
        dividerCurrentUa: metrics.dividerCurrentUa,
        powerR1Mw: metrics.powerR1Mw,
        powerR2Mw: metrics.powerR2Mw,
        totalPowerMw: metrics.powerR1Mw + metrics.powerR2Mw,
      })
    }
  }

  pool.sort((a, b) => {
    const errDiff = Math.abs(a.errorPercent) - Math.abs(b.errorPercent)
    if (Math.abs(errDiff) > 1e-9) {
      return errDiff
    }
    return practicalImpedancePenalty(a.r1, a.r2) - practicalImpedancePenalty(b.r1, b.r2)
  })

  return {
    ok: true,
    idealRatioR1ToR2,
    candidates: pool.slice(0, Math.max(1, limit)),
  }
}

function parallelEquivalent(ra: number, rb?: number | null): number {
  if (rb === null || rb === undefined) {
    return ra
  }
  if (ra === 0 || rb === 0) {
    return 0
  }
  return (ra * rb) / (ra + rb)
}

export function calculateForwardDivider(input: ForwardDividerInput): ForwardDividerResult {
  const { topology, vRefOrIn, r1aOhms, r1bOhms, r2aOhms, r2bOhms, vNominal } = input

  if (!Number.isFinite(vRefOrIn) || vRefOrIn <= 0) {
    return {
      ok: false,
      error: topology === 'feedback' ? '反馈基准电压 Vfb 必须大于 0 V。' : '输入电压 Vin 必须大于 0 V。',
    }
  }
  if (!Number.isFinite(r1aOhms) || r1aOhms < 0) {
    return { ok: false, error: '上分压主电阻 R1 必须为大于或等于 0 的有效阻值。' }
  }
  if (r1bOhms !== null && r1bOhms !== undefined && (!Number.isFinite(r1bOhms) || r1bOhms < 0)) {
    return { ok: false, error: 'R1 并联微调电阻必须大于或等于 0 Ω（不贴请留空）。' }
  }
  if (!Number.isFinite(r2aOhms) || r2aOhms <= 0) {
    return { ok: false, error: '下分压主电阻 R2 必须大于 0 Ω。' }
  }
  if (r2bOhms !== null && r2bOhms !== undefined && (!Number.isFinite(r2bOhms) || r2bOhms <= 0)) {
    return { ok: false, error: 'R2 并联微调电阻必须大于 0 Ω（不贴请留空）。' }
  }

  const r1EqOhms = parallelEquivalent(r1aOhms, r1bOhms)
  const r2EqOhms = parallelEquivalent(r2aOhms, r2bOhms)

  if (r2EqOhms <= 0) {
    return { ok: false, error: '等效下分压电阻 R2_eq 必须大于 0 Ω。' }
  }

  const vout =
    topology === 'feedback'
      ? vRefOrIn * (1 + r1EqOhms / r2EqOhms)
      : vRefOrIn * (r2EqOhms / (r1EqOhms + r2EqOhms))

  const vAcrossR1 = topology === 'feedback' ? vout - vRefOrIn : vRefOrIn - vout
  const vAcrossR2 = topology === 'feedback' ? vRefOrIn : vout
  const dividerCurrentA =
    topology === 'feedback' ? vRefOrIn / r2EqOhms : vRefOrIn / (r1EqOhms + r2EqOhms)

  const powerR1aMw = r1aOhms > 0 && r1EqOhms > 0 ? ((vAcrossR1 * vAcrossR1) / r1aOhms) * 1_000 : 0
  const powerR1bMw =
    r1bOhms !== null && r1bOhms !== undefined && r1bOhms > 0 && r1EqOhms > 0
      ? ((vAcrossR1 * vAcrossR1) / r1bOhms) * 1_000
      : 0
  const powerR2aMw = ((vAcrossR2 * vAcrossR2) / r2aOhms) * 1_000
  const powerR2bMw =
    r2bOhms !== null && r2bOhms !== undefined && r2bOhms > 0
      ? ((vAcrossR2 * vAcrossR2) / r2bOhms) * 1_000
      : 0

  const totalPowerMw = powerR1aMw + powerR1bMw + powerR2aMw + powerR2bMw
  const theveninOhms = (r1EqOhms * r2EqOhms) / (r1EqOhms + r2EqOhms)

  const hasValidNominal =
    vNominal !== null && vNominal !== undefined && Number.isFinite(vNominal) && vNominal > 0
  const errorVolts = hasValidNominal ? vout - vNominal : null
  const errorPercent = hasValidNominal && errorVolts !== null ? (errorVolts / vNominal) * 100 : null

  return {
    ok: true,
    r1EqOhms,
    r1EqFormatted: formatResistance(r1EqOhms),
    r2EqOhms,
    r2EqFormatted: formatResistance(r2EqOhms),
    vout,
    vAcrossR1,
    vAcrossR2,
    dividerCurrentUa: dividerCurrentA * 1_000_000,
    theveninOhms,
    theveninFormatted: formatResistance(theveninOhms),
    powerR1aMw,
    powerR1bMw,
    powerR2aMw,
    powerR2bMw,
    totalPowerMw,
    errorVolts,
    errorPercent,
  }
}
