// Pure hardware engineering quick-calculation formulas & presets (Node-testable, zero DOM dependencies)

export type PcbLayerType = 'external' | 'internal'

export type CopperWeightPreset = {
  oz: number
  label: string
  umApprox: number
  hint: string
}

export type ViaDrillPreset = {
  drillMm: number
  padMm: number
  label: string
  hint: string
}

export const MM_PER_MIL = 0.0254
export const COPPER_MIL_PER_OZ = 1.378
export const COPPER_UM_PER_OZ = 34.79
export const COPPER_RHO_20_OHM_M = 1.724e-8
export const COPPER_TEMP_COEFF_PER_C = 0.00393

const IPC2221_B = 0.44
const IPC2221_C = 0.725
const IPC2221_K_EXTERNAL = 0.048
const IPC2221_K_INTERNAL = 0.024

export const COPPER_WEIGHT_PRESETS: readonly CopperWeightPreset[] = [
  { oz: 0.33, label: '1/3 oz', umApprox: 12, hint: 'HDI 精细底铜' },
  { oz: 0.5, label: '0.5 oz', umApprox: 17.5, hint: '多层板常规内层' },
  { oz: 1, label: '1 oz', umApprox: 35, hint: '标准表层/电源层' },
  { oz: 2, label: '2 oz', umApprox: 70, hint: '大电流电源厚铜' },
  { oz: 3, label: '3 oz', umApprox: 105, hint: '电机/BMS 强流铜厚' },
] as const

export const VIA_DRILL_PRESETS: readonly ViaDrillPreset[] = [
  { drillMm: 0.15, padMm: 0.35, label: '0.15 / 0.35 mm', hint: '高密 BGA 微机械孔' },
  { drillMm: 0.2, padMm: 0.4, label: '0.20 / 0.40 mm', hint: '高密常规过孔' },
  { drillMm: 0.25, padMm: 0.45, label: '0.25 / 0.45 mm', hint: '主流通用信号/电源孔' },
  { drillMm: 0.3, padMm: 0.6, label: '0.30 / 0.60 mm', hint: '主流电源换层过孔' },
  { drillMm: 0.4, padMm: 0.8, label: '0.40 / 0.80 mm', hint: '大电流/散热阵列过孔' },
  { drillMm: 0.5, padMm: 0.9, label: '0.50 / 0.90 mm', hint: '强流主干电源过孔' },
] as const

export function mmToMil(mm: number): number {
  return mm / MM_PER_MIL
}

export function milToMm(mil: number): number {
  return mil * MM_PER_MIL
}

function cleanFloat(value: number, sigDigits = 10): number {
  if (!Number.isFinite(value) || value === 0) return value
  return Number(value.toPrecision(sigDigits))
}

export function copperOzToMil(oz: number): number {
  return oz * COPPER_MIL_PER_OZ
}

export function copperOzToMm(oz: number): number {
  return milToMm(copperOzToMil(oz))
}

export function copperOzToUm(oz: number): number {
  return oz * COPPER_UM_PER_OZ
}

function calcCopperResistanceOhms(lengthMm: number, areaMm2: number, operatingTempC: number): number {
  if (lengthMm <= 0 || areaMm2 <= 0) return 0
  const tempFactor = Math.max(0.1, 1 + COPPER_TEMP_COEFF_PER_C * (operatingTempC - 20))
  const r20Ohms = (COPPER_RHO_20_OHM_M * (lengthMm * 1e-3)) / (areaMm2 * 1e-6)
  return r20Ohms * tempFactor
}

export type RequiredTraceWidthInput = {
  currentA: number
  tempRiseC: number
  copperOz: number
  layer: PcbLayerType
  lengthMm: number
  ambientC: number
  supplyV?: number
}

export type RequiredTraceWidthResult = {
  valid: boolean
  widthMm: number
  widthMil: number
  areaMil2: number
  areaMm2: number
  thicknessMil: number
  thicknessMm: number
  thicknessUm: number
  operatingTempC: number
  resistanceOhms: number
  resistanceMohms: number
  voltageDropMv: number
  voltageDropPct: number | null
  powerLossMw: number
}

export function calcRequiredTraceWidth(params: RequiredTraceWidthInput): RequiredTraceWidthResult {
  const { currentA, tempRiseC, copperOz, layer, lengthMm, ambientC, supplyV } = params
  if (
    !Number.isFinite(currentA) ||
    !Number.isFinite(tempRiseC) ||
    !Number.isFinite(copperOz) ||
    !Number.isFinite(lengthMm) ||
    !Number.isFinite(ambientC) ||
    currentA <= 0 ||
    tempRiseC <= 0 ||
    copperOz <= 0 ||
    lengthMm < 0
  ) {
    return {
      valid: false,
      widthMm: 0,
      widthMil: 0,
      areaMil2: 0,
      areaMm2: 0,
      thicknessMil: 0,
      thicknessMm: 0,
      thicknessUm: 0,
      operatingTempC: Number.isFinite(ambientC) ? ambientC : 25,
      resistanceOhms: 0,
      resistanceMohms: 0,
      voltageDropMv: 0,
      voltageDropPct: null,
      powerLossMw: 0,
    }
  }

  const k = layer === 'external' ? IPC2221_K_EXTERNAL : IPC2221_K_INTERNAL
  const areaMil2 = Math.pow(currentA / (k * Math.pow(tempRiseC, IPC2221_B)), 1 / IPC2221_C)
  const thicknessMil = copperOzToMil(copperOz)
  const thicknessMm = milToMm(thicknessMil)
  const thicknessUm = copperOzToUm(copperOz)
  const widthMil = areaMil2 / thicknessMil
  const widthMm = milToMm(widthMil)
  const areaMm2 = widthMm * thicknessMm
  const operatingTempC = ambientC + tempRiseC
  const resistanceOhms = calcCopperResistanceOhms(lengthMm, areaMm2, operatingTempC)
  const resistanceMohms = resistanceOhms * 1000
  const voltageDropMv = currentA * resistanceMohms
  const voltageDropPct =
    supplyV !== undefined && Number.isFinite(supplyV) && supplyV > 0
      ? ((voltageDropMv / 1000) / supplyV) * 100
      : null
  const powerLossMw = currentA * currentA * resistanceMohms

  return {
    valid: true,
    widthMm,
    widthMil,
    areaMil2,
    areaMm2,
    thicknessMil,
    thicknessMm,
    thicknessUm,
    operatingTempC,
    resistanceOhms,
    resistanceMohms,
    voltageDropMv,
    voltageDropPct,
    powerLossMw,
  }
}

export type MaxTraceCurrentInput = {
  widthMm: number
  tempRiseC: number
  copperOz: number
  layer: PcbLayerType
  lengthMm: number
  ambientC: number
  testCurrentA?: number
  supplyV?: number
}

export type MaxTraceCurrentResult = {
  valid: boolean
  maxCurrentA: number
  appliedCurrentA: number
  estTempRiseAtTestCurrentC: number
  widthMm: number
  widthMil: number
  areaMil2: number
  areaMm2: number
  thicknessMil: number
  thicknessMm: number
  thicknessUm: number
  operatingTempC: number
  resistanceOhms: number
  resistanceMohms: number
  voltageDropMv: number
  voltageDropPct: number | null
  powerLossMw: number
}

export function calcMaxTraceCurrent(params: MaxTraceCurrentInput): MaxTraceCurrentResult {
  const { widthMm, tempRiseC, copperOz, layer, lengthMm, ambientC, testCurrentA, supplyV } = params
  if (
    !Number.isFinite(widthMm) ||
    !Number.isFinite(tempRiseC) ||
    !Number.isFinite(copperOz) ||
    !Number.isFinite(lengthMm) ||
    !Number.isFinite(ambientC) ||
    widthMm <= 0 ||
    tempRiseC <= 0 ||
    copperOz <= 0 ||
    lengthMm < 0
  ) {
    return {
      valid: false,
      maxCurrentA: 0,
      appliedCurrentA: 0,
      estTempRiseAtTestCurrentC: 0,
      widthMm: 0,
      widthMil: 0,
      areaMil2: 0,
      areaMm2: 0,
      thicknessMil: 0,
      thicknessMm: 0,
      thicknessUm: 0,
      operatingTempC: Number.isFinite(ambientC) ? ambientC : 25,
      resistanceOhms: 0,
      resistanceMohms: 0,
      voltageDropMv: 0,
      voltageDropPct: null,
      powerLossMw: 0,
    }
  }

  const k = layer === 'external' ? IPC2221_K_EXTERNAL : IPC2221_K_INTERNAL
  const widthMil = mmToMil(widthMm)
  const thicknessMil = copperOzToMil(copperOz)
  const thicknessMm = milToMm(thicknessMil)
  const thicknessUm = copperOzToUm(copperOz)
  const areaMil2 = widthMil * thicknessMil
  const areaMm2 = widthMm * thicknessMm
  const maxCurrentA = k * Math.pow(tempRiseC, IPC2221_B) * Math.pow(areaMil2, IPC2221_C)
  const appliedCurrentA =
    testCurrentA !== undefined && Number.isFinite(testCurrentA) && testCurrentA >= 0
      ? testCurrentA
      : maxCurrentA
  const estTempRiseAtTestCurrentC =
    appliedCurrentA > 0
      ? Math.pow(appliedCurrentA / (k * Math.pow(areaMil2, IPC2221_C)), 1 / IPC2221_B)
      : 0
  const operatingTempC = ambientC + tempRiseC
  const resistanceOhms = calcCopperResistanceOhms(lengthMm, areaMm2, operatingTempC)
  const resistanceMohms = resistanceOhms * 1000
  const voltageDropMv = appliedCurrentA * resistanceMohms
  const voltageDropPct =
    supplyV !== undefined && Number.isFinite(supplyV) && supplyV > 0
      ? ((voltageDropMv / 1000) / supplyV) * 100
      : null
  const powerLossMw = appliedCurrentA * appliedCurrentA * resistanceMohms

  return {
    valid: true,
    maxCurrentA,
    appliedCurrentA,
    estTempRiseAtTestCurrentC,
    widthMm,
    widthMil,
    areaMil2,
    areaMm2,
    thicknessMil,
    thicknessMm,
    thicknessUm,
    operatingTempC,
    resistanceOhms,
    resistanceMohms,
    voltageDropMv,
    voltageDropPct,
    powerLossMw,
  }
}

export type ViaCapacityInput = {
  drillMm: number
  platingUm?: number
  boardThicknessMm?: number
  tempRiseC?: number
  targetCurrentA: number
  ambientC?: number
  supplyV?: number
}

export type ViaCapacityResult = {
  valid: boolean
  drillMm: number
  finishedHoleMm: number
  platingUm: number
  boardThicknessMm: number
  areaMm2: number
  areaMil2: number
  singleViaMaxA: number
  singleViaResistanceMohms: number
  rViaMohms: number
  recommendedVias: number
  currentPerViaA: number
  utilizationPct: number
  parallelResistanceMohms: number
  parallelVoltageDropMv: number
  parallelVoltageDropPct: number | null
  parallelPowerLossMw: number
  viaInductanceNh: number
  lViaNh: number
  error?: string
}

export function calcViaCapacity(params: ViaCapacityInput): ViaCapacityResult {
  const drillMm = params.drillMm
  const platingUm = params.platingUm ?? 20
  const boardThicknessMm = params.boardThicknessMm ?? 1.6
  const tempRiseC = params.tempRiseC ?? 10
  const targetCurrentA = params.targetCurrentA
  const ambientC = params.ambientC ?? 25
  const supplyV = params.supplyV

  const platingThicknessMm = platingUm / 1000
  const finishedHoleMm = drillMm - 2 * platingThicknessMm

  if (
    !Number.isFinite(drillMm) ||
    !Number.isFinite(platingUm) ||
    !Number.isFinite(boardThicknessMm) ||
    !Number.isFinite(tempRiseC) ||
    !Number.isFinite(targetCurrentA) ||
    !Number.isFinite(ambientC) ||
    drillMm <= 0 ||
    platingUm <= 0 ||
    boardThicknessMm <= 0 ||
    tempRiseC <= 0 ||
    targetCurrentA < 0
  ) {
    return {
      valid: false,
      drillMm: 0,
      finishedHoleMm: 0,
      platingUm,
      boardThicknessMm,
      areaMm2: 0,
      areaMil2: 0,
      singleViaMaxA: 0,
      singleViaResistanceMohms: 0,
      rViaMohms: 0,
      recommendedVias: 1,
      currentPerViaA: 0,
      utilizationPct: 0,
      parallelResistanceMohms: 0,
      parallelVoltageDropMv: 0,
      parallelVoltageDropPct: null,
      parallelPowerLossMw: 0,
      viaInductanceNh: 0,
      lViaNh: 0,
      error: '请输入大于 0 的钻孔直径、孔铜厚度、板厚与允许温升。',
    }
  }

  if (finishedHoleMm <= 0) {
    return {
      valid: false,
      drillMm,
      finishedHoleMm: 0,
      platingUm,
      boardThicknessMm,
      areaMm2: 0,
      areaMil2: 0,
      singleViaMaxA: 0,
      singleViaResistanceMohms: 0,
      rViaMohms: 0,
      recommendedVias: 1,
      currentPerViaA: 0,
      utilizationPct: 0,
      parallelResistanceMohms: 0,
      parallelVoltageDropMv: 0,
      parallelVoltageDropPct: null,
      parallelPowerLossMw: 0,
      viaInductanceNh: 0,
      lViaNh: 0,
      error: '孔铜双侧厚度已超过钻孔直径（成品孔径 ≤ 0），请检查钻孔与电镀厚度。',
    }
  }

  const areaMm2 = Math.PI * (drillMm - platingThicknessMm) * platingThicknessMm
  const areaMil2 = areaMm2 / (MM_PER_MIL * MM_PER_MIL)
  const singleViaMaxA = IPC2221_K_EXTERNAL * Math.pow(tempRiseC, IPC2221_B) * Math.pow(areaMil2, IPC2221_C)
  const operatingTempC = ambientC + tempRiseC
  const singleViaResistanceOhms = calcCopperResistanceOhms(boardThicknessMm, areaMm2, operatingTempC)
  const singleViaResistanceMohms = singleViaResistanceOhms * 1000

  const recommendedVias = Math.max(1, Math.ceil((targetCurrentA * 1.25) / singleViaMaxA))
  const currentPerViaA = targetCurrentA / recommendedVias
  const utilizationPct = singleViaMaxA > 0 ? (currentPerViaA / singleViaMaxA) * 100 : 0
  const parallelResistanceMohms = singleViaResistanceMohms / recommendedVias
  const parallelVoltageDropMv = targetCurrentA * parallelResistanceMohms
  const parallelVoltageDropPct =
    supplyV !== undefined && Number.isFinite(supplyV) && supplyV > 0
      ? ((parallelVoltageDropMv / 1000) / supplyV) * 100
      : null
  const parallelPowerLossMw = targetCurrentA * targetCurrentA * parallelResistanceMohms
  const lViaNh = 0.2 * boardThicknessMm * (Math.log((4 * boardThicknessMm) / drillMm) + 1)

  return {
    valid: true,
    drillMm,
    finishedHoleMm,
    platingUm,
    boardThicknessMm,
    areaMm2,
    areaMil2,
    singleViaMaxA,
    singleViaResistanceMohms,
    rViaMohms: singleViaResistanceMohms,
    recommendedVias,
    currentPerViaA,
    utilizationPct,
    parallelResistanceMohms,
    parallelVoltageDropMv,
    parallelVoltageDropPct,
    parallelPowerLossMw,
    viaInductanceNh: lViaNh,
    lViaNh,
  }
}

// ============================================================================
// SMD Resistor & Capacitor Marking Decoder + RC Filter
// ============================================================================

// IEC 60063 E96 / EIA-96 2-digit value lookup table (codes 01..96)
export const EIA96_VALUES: readonly number[] = [
  100, 102, 105, 107, 110, 113, 115, 118, 121, 124, 127, 130,
  133, 137, 140, 143, 147, 150, 154, 158, 162, 165, 169, 174,
  178, 182, 187, 191, 196, 200, 205, 210, 215, 221, 226, 232,
  237, 243, 249, 255, 261, 267, 274, 280, 287, 294, 301, 309,
  316, 324, 332, 340, 348, 357, 365, 374, 383, 392, 402, 412,
  422, 432, 442, 453, 464, 475, 487, 499, 511, 523, 536, 549,
  562, 576, 590, 604, 619, 634, 649, 665, 681, 698, 715, 732,
  750, 768, 787, 806, 825, 845, 866, 887, 909, 931, 953, 976,
] as const

export const EIA96_MULTIPLIERS: Readonly<Record<string, number>> = {
  Z: 0.001,
  Y: 0.01,
  R: 0.01,
  X: 0.1,
  S: 0.1,
  A: 1,
  B: 10,
  H: 10,
  C: 100,
  D: 1000,
  E: 10000,
  F: 100000,
}

const CANONICAL_EIA96_MULTIPLIERS: readonly { letter: string; mult: number }[] = [
  { letter: 'Z', mult: 0.001 },
  { letter: 'Y', mult: 0.01 },
  { letter: 'X', mult: 0.1 },
  { letter: 'A', mult: 1 },
  { letter: 'B', mult: 10 },
  { letter: 'C', mult: 100 },
  { letter: 'D', mult: 1000 },
  { letter: 'E', mult: 10000 },
  { letter: 'F', mult: 100000 },
]

export const E24_MANTISSAS: readonly number[] = [
  1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0,
  3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1,
] as const

export function formatResistance(ohms: number): string {
  if (!Number.isFinite(ohms)) return '—'
  if (ohms === 0) return '0 Ω'
  const abs = Math.abs(ohms)
  if (abs >= 1e6) return `${cleanFloat(ohms / 1e6, 6)} MΩ`
  if (abs >= 1e3) return `${cleanFloat(ohms / 1e3, 6)} kΩ`
  if (abs >= 1) return `${cleanFloat(ohms, 6)} Ω`
  return `${cleanFloat(ohms * 1e3, 6)} mΩ`
}

export function formatCapacitancePf(pf: number): string {
  if (!Number.isFinite(pf) || pf < 0) return '—'
  if (pf >= 1e6) return `${cleanFloat(pf / 1e6, 6)} µF`
  if (pf >= 1e3) return `${cleanFloat(pf / 1e3, 6)} nF`
  return `${cleanFloat(pf, 6)} pF`
}

export function formatFrequencyHz(hz: number): string {
  if (!Number.isFinite(hz) || hz <= 0) return '—'
  if (hz >= 1e6) return `${cleanFloat(hz / 1e6, 4)} MHz`
  if (hz >= 1e3) return `${cleanFloat(hz / 1e3, 4)} kHz`
  return `${cleanFloat(hz, 4)} Hz`
}

export function formatTimeSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—'
  if (seconds === 0) return '0 s'
  if (seconds >= 1) return `${cleanFloat(seconds, 4)} s`
  if (seconds >= 1e-3) return `${cleanFloat(seconds * 1e3, 4)} ms`
  if (seconds >= 1e-6) return `${cleanFloat(seconds * 1e6, 4)} µs`
  return `${cleanFloat(seconds * 1e9, 4)} ns`
}

export type SmdResistorScheme =
  | 'jumper'
  | '3-digit'
  | '4-digit'
  | 'radix'
  | 'eia-96'
  | 'invalid'

export type SmdResistorAlternate = {
  ohms: number
  formatted: string
  scheme: SmdResistorScheme
  formula: string
  note: string
}

export type SmdResistorDecodeResult = {
  valid: boolean
  code: string
  ohms: number
  formatted: string
  scheme: SmdResistorScheme
  tolerance: string
  formula: string
  alternate?: SmdResistorAlternate
  note?: string
  error?: string
}

export function decodeSmdResistor(code: string): SmdResistorDecodeResult {
  const normalized = code.trim().toUpperCase()
  if (!normalized) {
    return {
      valid: false,
      code: '',
      ohms: 0,
      formatted: '—',
      scheme: 'invalid',
      tolerance: '—',
      formula: '',
      error: '请输入电阻丝印代码（例如 103、4991、4R7、R022、01C、68X）。',
    }
  }

  // Zero-ohm jumper
  if (/^0{1,4}$/.test(normalized)) {
    return {
      valid: true,
      code: normalized,
      ohms: 0,
      formatted: '0 Ω',
      scheme: 'jumper',
      tolerance: '跨接零欧姆 (典型 Rmax ≤ 50 mΩ)',
      formula: `${normalized} → 0 Ω 跨接电阻`,
      note: '0Ω 电阻常见额定电流：0402 约 1A、0603 约 1~2A、0805 约 2A。',
    }
  }

  // EIA-96: 2-digit index 01..96 + multiplier letter
  const eiaMatch = /^(\d{2})([ZYRXSABHCDEF])$/.exec(normalized)
  if (eiaMatch) {
    const idx = Number.parseInt(eiaMatch[1], 10)
    const letter = eiaMatch[2]
    if (idx >= 1 && idx <= 96) {
      const base = EIA96_VALUES[idx - 1]
      const mult = EIA96_MULTIPLIERS[letter]
      const ohms = cleanFloat(base * mult)
      const formatted = formatResistance(ohms)

      // Check XXR ambiguity: e.g. 10R is 1.24 Ω in EIA-96 (10 -> 124, R -> 0.01),
      // OR 10 Ω in radix-point notation!
      let alternate: SmdResistorAlternate | undefined
      let note: string | undefined
      if (letter === 'R') {
        const radixOhms = idx
        if (Math.abs(radixOhms - ohms) > 1e-9) {
          alternate = {
            ohms: radixOhms,
            formatted: formatResistance(radixOhms),
            scheme: 'radix',
            formula: `${eiaMatch[1]}R → 小数点表示法 ${radixOhms} Ω`,
            note: `丝印 "${normalized}" 存在双义性：0603 1% EIA-96 标准下为 ${formatted}（${eiaMatch[1]}→${base} × 0.01），而常规小数点丝印下表示 ${formatResistance(radixOhms)}，建议上板前用万用表实测核对！`,
          }
          note = alternate.note
        }
      }

      return {
        valid: true,
        code: normalized,
        ohms,
        formatted,
        scheme: 'eia-96',
        tolerance: '±1% (EIA-96 精密 0603 常用)',
        formula: `代码 ${eiaMatch[1]} → ${base}，倍率 ${letter} → ×${mult} = ${formatted}`,
        alternate,
        note,
      }
    }
  }

  // Radix-point notation: e.g. 4R7, R022, 0R022, 2K2, 1M5, 100R, 5L0 (mΩ)
  const radixMatch = /^(\d*)([RKML])(\d*)$/.exec(normalized)
  if (radixMatch && (radixMatch[1].length > 0 || radixMatch[3].length > 0)) {
    const intPart = radixMatch[1] || '0'
    const unitChar = radixMatch[2]
    const fracPart = radixMatch[3]
    const numeric = Number.parseFloat(fracPart ? `${intPart}.${fracPart}` : intPart)
    const unitMult =
      unitChar === 'L' ? 1e-3 : unitChar === 'R' ? 1 : unitChar === 'K' ? 1e3 : 1e6
    const ohms = cleanFloat(numeric * unitMult)
    const formatted = formatResistance(ohms)
    const unitDesc =
      unitChar === 'L' ? 'mΩ' : unitChar === 'R' ? 'Ω' : unitChar === 'K' ? 'kΩ' : 'MΩ'
    const note =
      unitChar === 'M' && intPart.length <= 2 && fracPart.length > 0 && Number.parseFloat(`${intPart}.${fracPart}`) <= 50
        ? `注：若该器件为合金采样电阻（如 2512 封装丝印 ${normalized}），部分厂商用 M 代表毫欧（即 ${cleanFloat(numeric)} mΩ），请注意结合器件本体材质区分。`
        : undefined

    return {
      valid: true,
      code: normalized,
      ohms,
      formatted,
      scheme: 'radix',
      tolerance: normalized.length >= 4 ? '±1% (常见 4 位小数点丝印)' : '±5% / ±1% (小数点直标丝印)',
      formula: `${intPart}${fracPart ? `.${fracPart}` : ''} ${unitDesc} = ${formatted}`,
      note,
    }
  }

  // Standard 3-digit code: e.g. 103 -> 10 * 10^3 = 10 kΩ, 470 -> 47 Ω
  if (/^\d{3}$/.test(normalized)) {
    const sig = Number.parseInt(normalized.slice(0, 2), 10)
    const exp = Number.parseInt(normalized[2], 10)
    const ohms = cleanFloat(sig * Math.pow(10, exp))
    const formatted = formatResistance(ohms)
    return {
      valid: true,
      code: normalized,
      ohms,
      formatted,
      scheme: '3-digit',
      tolerance: '±5% (E24 标准 3 位数字丝印)',
      formula: `${sig} × 10^${exp} Ω = ${formatted}`,
    }
  }

  // Standard 4-digit code: e.g. 1002 -> 100 * 10^2 = 10 kΩ, 4991 -> 4.99 kΩ
  if (/^\d{4}$/.test(normalized)) {
    const sig = Number.parseInt(normalized.slice(0, 3), 10)
    const exp = Number.parseInt(normalized[3], 10)
    const ohms = cleanFloat(sig * Math.pow(10, exp))
    const formatted = formatResistance(ohms)
    return {
      valid: true,
      code: normalized,
      ohms,
      formatted,
      scheme: '4-digit',
      tolerance: '±1% (E96/E24 标准 4 位精密丝印)',
      formula: `${sig} × 10^${exp} Ω = ${formatted}`,
    }
  }

  return {
    valid: false,
    code: normalized,
    ohms: 0,
    formatted: '—',
    scheme: 'invalid',
    tolerance: '—',
    formula: '',
    error: `无法识别电阻丝印 "${normalized}"（支持 3位如 103、4位如 4991、小数点如 4R7/R022/2K2、EIA-96 如 01C/68X）。`,
  }
}

export type EncodedSmdResistor = {
  code3Digit?: string
  code4Digit?: string
  codeEia96?: string
  codeRadix?: string
}

export function encodeSmdResistor(ohms: number): EncodedSmdResistor {
  if (!Number.isFinite(ohms) || ohms < 0) return {}
  if (ohms === 0) {
    return {
      code3Digit: '000',
      code4Digit: '0000',
      codeRadix: '0',
    }
  }

  let code3Digit: string | undefined
  let code4Digit: string | undefined
  let codeEia96: string | undefined
  let codeRadix: string | undefined

  // 3-character code
  if (ohms >= 10) {
    for (let exp = 0; exp <= 9; exp++) {
      const m = ohms / Math.pow(10, exp)
      const rounded = Math.round(m)
      if (rounded >= 10 && rounded <= 99 && Math.abs(m - rounded) / rounded < 1e-6) {
        code3Digit = `${rounded}${exp}`
        break
      }
    }
  } else if (ohms >= 1) {
    const tenths = ohms * 10
    const rounded = Math.round(tenths)
    if (rounded >= 10 && rounded <= 99 && Math.abs(tenths - rounded) < 1e-6) {
      code3Digit = `${Math.floor(rounded / 10)}R${rounded % 10}`
    }
  } else if (ohms >= 0.01) {
    const hundredths = ohms * 100
    const rounded = Math.round(hundredths)
    if (rounded >= 1 && rounded <= 99 && Math.abs(hundredths - rounded) < 1e-6) {
      code3Digit = `R${String(rounded).padStart(2, '0')}`
    }
  }

  // 4-character code
  if (ohms >= 100) {
    for (let exp = 0; exp <= 9; exp++) {
      const m = ohms / Math.pow(10, exp)
      const rounded = Math.round(m)
      if (rounded >= 100 && rounded <= 999 && Math.abs(m - rounded) / rounded < 1e-6) {
        code4Digit = `${rounded}${exp}`
        break
      }
    }
  } else if (ohms >= 10) {
    const tenths = ohms * 10
    const rounded = Math.round(tenths)
    if (rounded >= 100 && rounded <= 999 && Math.abs(tenths - rounded) < 1e-6) {
      code4Digit = `${Math.floor(rounded / 10)}R${rounded % 10}`
    }
  } else if (ohms >= 1) {
    const hundredths = ohms * 100
    const rounded = Math.round(hundredths)
    if (rounded >= 100 && rounded <= 999 && Math.abs(hundredths - rounded) < 1e-6) {
      code4Digit = `${Math.floor(rounded / 100)}R${String(rounded % 100).padStart(2, '0')}`
    }
  } else if (ohms >= 0.001) {
    const thousandths = ohms * 1000
    const rounded = Math.round(thousandths)
    if (rounded >= 1 && rounded <= 999 && Math.abs(thousandths - rounded) < 1e-6) {
      code4Digit = `R${String(rounded).padStart(3, '0')}`
    }
  }

  // EIA-96 code (0.1 Ω .. 97.6 MΩ)
  for (const { letter, mult } of CANONICAL_EIA96_MULTIPLIERS) {
    const ratio = ohms / mult
    if (ratio < 99.5 || ratio > 980) continue
    for (let i = 0; i < EIA96_VALUES.length; i++) {
      const candidate = EIA96_VALUES[i]
      if (Math.abs(ratio - candidate) / candidate < 1e-5) {
        codeEia96 = `${String(i + 1).padStart(2, '0')}${letter}`
        break
      }
    }
    if (codeEia96) break
  }

  // Friendly radix notation (e.g. 4R7, 2K2, 1M5, R022)
  if (ohms >= 1e6) {
    const mVal = cleanFloat(ohms / 1e6, 4)
    const parts = String(mVal).split('.')
    codeRadix = parts.length === 2 ? `${parts[0]}M${parts[1]}` : `${parts[0]}M0`
  } else if (ohms >= 1e3) {
    const kVal = cleanFloat(ohms / 1e3, 4)
    const parts = String(kVal).split('.')
    codeRadix = parts.length === 2 ? `${parts[0]}K${parts[1]}` : `${parts[0]}K0`
  } else if (ohms >= 1) {
    const rVal = cleanFloat(ohms, 4)
    const parts = String(rVal).split('.')
    codeRadix = parts.length === 2 ? `${parts[0]}R${parts[1]}` : `${parts[0]}R0`
  } else if (ohms >= 0.001) {
    const parts = ohms.toFixed(4).replace(/0+$/, '').split('.')
    if (parts.length === 2 && parts[1].length > 0) {
      codeRadix = `R${parts[1]}`
    }
  } else if (ohms > 0) {
    const mOhm = cleanFloat(ohms * 1000, 4)
    const parts = String(mOhm).split('.')
    codeRadix = parts.length === 2 ? `${parts[0]}L${parts[1]}` : `${parts[0]}L0`
  }

  return {
    ...(code3Digit ? { code3Digit } : {}),
    ...(code4Digit ? { code4Digit } : {}),
    ...(codeEia96 ? { codeEia96 } : {}),
    ...(codeRadix ? { codeRadix } : {}),
  }
}

const CAP_TOLERANCE_MAP: Readonly<Record<string, string>> = {
  B: '±0.1 pF',
  C: '±0.25 pF',
  D: '±0.5 pF',
  F: '±1%',
  G: '±2%',
  J: '±5%',
  K: '±10%',
  M: '±20%',
  Z: '+80% / -20%',
}

export type SmdCapacitorDecodeResult = {
  valid: boolean
  code: string
  pf: number
  nf: number
  uf: number
  farads: number
  formatted: string
  scheme: '3-digit' | 'r-decimal' | 'unit-radix' | 'invalid'
  tolerance?: string
  formula: string
  note?: string
  error?: string
}

export function decodeSmdCapacitor(code: string): SmdCapacitorDecodeResult {
  const normalized = code.trim().toUpperCase()
  if (!normalized) {
    return {
      valid: false,
      code: '',
      pf: 0,
      nf: 0,
      uf: 0,
      farads: 0,
      formatted: '—',
      scheme: 'invalid',
      formula: '',
      error: '请输入电容代码（例如 104、225、470、100、4R7、0R5、104K）。',
    }
  }

  // R-decimal pF code (with optional trailing tolerance letter): e.g. 4R7, 0R5, R47, 2R2C
  const rMatch = /^(\d*)R(\d+)([BCDFGJKMZ])?$/.exec(normalized)
  if (rMatch) {
    const intPart = rMatch[1] || '0'
    const fracPart = rMatch[2]
    const tolChar = rMatch[3]
    const pf = cleanFloat(Number.parseFloat(`${intPart}.${fracPart}`))
    const nf = cleanFloat(pf / 1000)
    const uf = cleanFloat(pf / 1e6)
    const farads = pf * 1e-12
    const tolerance = tolChar ? `${tolChar} (${CAP_TOLERANCE_MAP[tolChar]})` : undefined
    return {
      valid: true,
      code: normalized,
      pf,
      nf,
      uf,
      farads,
      formatted: formatCapacitancePf(pf),
      scheme: 'r-decimal',
      tolerance,
      formula: `${intPart}.${fracPart} pF = ${formatCapacitancePf(pf)}`,
      note: '小容量高频/射频 C0G(NP0) 电容常用 R 代表小数点（单位 pF）。',
    }
  }

  // Unit radix notation: e.g. 4N7, 2P2, 1U0, 0U1
  const unitMatch = /^(\d*)([PNU])(\d+)$/.exec(normalized)
  if (unitMatch) {
    const intPart = unitMatch[1] || '0'
    const unitChar = unitMatch[2]
    const fracPart = unitMatch[3]
    const val = Number.parseFloat(`${intPart}.${fracPart}`)
    const multPf = unitChar === 'P' ? 1 : unitChar === 'N' ? 1e3 : 1e6
    const pf = cleanFloat(val * multPf)
    const nf = cleanFloat(pf / 1000)
    const uf = cleanFloat(pf / 1e6)
    const farads = pf * 1e-12
    return {
      valid: true,
      code: normalized,
      pf,
      nf,
      uf,
      farads,
      formatted: formatCapacitancePf(pf),
      scheme: 'unit-radix',
      formula: `${intPart}.${fracPart} ${unitChar === 'P' ? 'pF' : unitChar === 'N' ? 'nF' : 'µF'} = ${formatCapacitancePf(pf)}`,
    }
  }

  // Standard 3-digit pF code (with optional tolerance suffix): e.g. 104, 104K, 225, 470, 100
  const digit3Match = /^(\d{3})([BCDFGJKMZ])?$/.exec(normalized)
  if (digit3Match) {
    const digits = digit3Match[1]
    const tolChar = digit3Match[2]
    const sig = Number.parseInt(digits.slice(0, 2), 10)
    const exp = Number.parseInt(digits[2], 10)
    if (sig > 0) {
      const pf = cleanFloat(sig * Math.pow(10, exp))
      const nf = cleanFloat(pf / 1000)
      const uf = cleanFloat(pf / 1e6)
      const farads = pf * 1e-12
      const tolerance = tolChar ? `${tolChar} (${CAP_TOLERANCE_MAP[tolChar]})` : undefined
      let note: string | undefined
      if (exp === 0) {
        note = `注意防坑：3 位电容代码中末位 "0" 代表 ×10⁰（即 ${digits} = ${sig} pF，而非 ${sig * 10} pF）！`
      } else if (exp === 9) {
        note = `注：部分早期 EIA 瓷片规范中末位 "9" 代表 ×0.1 pF（即 ${cleanFloat(sig * 0.1)} pF），请结合封装尺寸核实。`
      }
      return {
        valid: true,
        code: normalized,
        pf,
        nf,
        uf,
        farads,
        formatted: formatCapacitancePf(pf),
        scheme: '3-digit',
        tolerance,
        formula: `${sig} × 10^${exp} pF = ${formatCapacitancePf(pf)}`,
        note,
      }
    }
  }

  return {
    valid: false,
    code: normalized,
    pf: 0,
    nf: 0,
    uf: 0,
    farads: 0,
    formatted: '—',
    scheme: 'invalid',
    formula: '',
    error: `无法识别电容代码 "${normalized}"（支持 3位 pF 码如 104/225/470/104K、小数点码如 4R7/0R5、单位码如 4N7/2P2）。提示：普通无字 MLCC 贴片电容本体无丝印，需用 LCR 电桥测量。`,
  }
}

export function encodeSmdCapacitor(pf: number): { code3Digit?: string; codeRDecimal?: string } {
  if (!Number.isFinite(pf) || pf <= 0) return {}
  let code3Digit: string | undefined
  let codeRDecimal: string | undefined

  if (pf >= 10) {
    for (let exp = 0; exp <= 8; exp++) {
      const m = pf / Math.pow(10, exp)
      const rounded = Math.round(m)
      if (rounded >= 10 && rounded <= 99 && Math.abs(m - rounded) / rounded < 1e-6) {
        code3Digit = `${rounded}${exp}`
        break
      }
    }
  }
  if (pf < 10 && pf >= 0.1) {
    const tenths = pf * 10
    const rounded = Math.round(tenths)
    if (Math.abs(tenths - rounded) < 1e-6) {
      codeRDecimal = `${Math.floor(rounded / 10)}R${rounded % 10}`
    }
  }

  return {
    ...(code3Digit ? { code3Digit } : {}),
    ...(codeRDecimal ? { codeRDecimal } : {}),
  }
}

export type RcFilterResult = {
  valid: boolean
  cutoffHz: number
  tauSeconds: number
  riseTime10To90Seconds: number
  t63Seconds: number
  t95Seconds: number
  t99Seconds: number
  timeToThresholdSeconds: number | null
  dischargeTimeToThresholdSeconds: number | null
  xcOhms: number
  xcAtCutoffOhms: number
  xcAtTestFreqOhms: number
  testFreqHz: number
  attenuationDbAtTestFreq: number
  phaseShiftDegAtTestFreq: number
}

const LN_9 = Math.log(9) // 2.1972245773362196 (10% -> 90% exponential rise)
const LN_100 = -Math.log(0.01) // 4.605170185988091 (99% settling)

export function calcRcFilter(
  resistanceOhms: number,
  capacitanceFarads: number,
  vStep?: number,
  vThreshold?: number,
  testFreqHz?: number,
): RcFilterResult {
  if (
    !Number.isFinite(resistanceOhms) ||
    !Number.isFinite(capacitanceFarads) ||
    resistanceOhms <= 0 ||
    capacitanceFarads <= 0
  ) {
    return {
      valid: false,
      cutoffHz: 0,
      tauSeconds: 0,
      riseTime10To90Seconds: 0,
      t63Seconds: 0,
      t95Seconds: 0,
      t99Seconds: 0,
      timeToThresholdSeconds: null,
      dischargeTimeToThresholdSeconds: null,
      xcOhms: 0,
      xcAtCutoffOhms: 0,
      xcAtTestFreqOhms: 0,
      testFreqHz: 0,
      attenuationDbAtTestFreq: 0,
      phaseShiftDegAtTestFreq: 0,
    }
  }

  const tauSeconds = resistanceOhms * capacitanceFarads
  const cutoffHz = 1 / (2 * Math.PI * tauSeconds)
  const riseTime10To90Seconds = LN_9 * tauSeconds
  const t63Seconds = tauSeconds
  const t95Seconds = 3 * tauSeconds
  const t99Seconds = LN_100 * tauSeconds

  let timeToThresholdSeconds: number | null = null
  let dischargeTimeToThresholdSeconds: number | null = null
  if (
    vStep !== undefined &&
    vThreshold !== undefined &&
    Number.isFinite(vStep) &&
    Number.isFinite(vThreshold) &&
    vStep > 0 &&
    vThreshold > 0 &&
    vThreshold < vStep
  ) {
    timeToThresholdSeconds = -tauSeconds * Math.log(1 - vThreshold / vStep)
    dischargeTimeToThresholdSeconds = -tauSeconds * Math.log(vThreshold / vStep)
  }

  const xcAtCutoffOhms = 1 / (2 * Math.PI * cutoffHz * capacitanceFarads)
  const appliedFreqHz =
    testFreqHz !== undefined && Number.isFinite(testFreqHz) && testFreqHz > 0
      ? testFreqHz
      : cutoffHz
  const xcAtTestFreqOhms = 1 / (2 * Math.PI * appliedFreqHz * capacitanceFarads)
  const ratio = appliedFreqHz / cutoffHz
  const attenuationDbAtTestFreq = -10 * Math.log10(1 + ratio * ratio)
  const phaseShiftDegAtTestFreq = -Math.atan(ratio) * (180 / Math.PI)

  return {
    valid: true,
    cutoffHz,
    tauSeconds,
    riseTime10To90Seconds,
    t63Seconds,
    t95Seconds,
    t99Seconds,
    timeToThresholdSeconds,
    dischargeTimeToThresholdSeconds,
    xcOhms: xcAtTestFreqOhms,
    xcAtCutoffOhms,
    xcAtTestFreqOhms,
    testFreqHz: appliedFreqHz,
    attenuationDbAtTestFreq,
    phaseShiftDegAtTestFreq,
  }
}

export type RcScenarioPreset = {
  label: string
  rValue: number
  rUnit: 'ohm' | 'kohm' | 'mohm'
  cValue: number
  cUnit: 'pf' | 'nf' | 'uf'
  vStep: number
  vThreshold: number
  hint: string
}

export const RC_SCENARIO_PRESETS: readonly RcScenarioPreset[] = [
  {
    label: 'MCU NRST 阻容复位 (10k + 100nF)',
    rValue: 10,
    rUnit: 'kohm',
    cValue: 100,
    cUnit: 'nf',
    vStep: 3.3,
    vThreshold: 2.0,
    hint: '典型 3.3V 单片机上电复位阈值 ~2.0V 延迟估算',
  },
  {
    label: '机械按键硬件消抖 (10k + 1µF)',
    rValue: 10,
    rUnit: 'kohm',
    cValue: 1,
    cUnit: 'uf',
    vStep: 3.3,
    vThreshold: 2.31,
    hint: 'τ = 10ms，有效滤除 5~10ms 机械触点抖动（建议配施密特触发输入）',
  },
  {
    label: 'ADC 采样抗混叠 RC (100Ω + 10nF)',
    rValue: 100,
    rUnit: 'ohm',
    cValue: 10,
    cUnit: 'nf',
    vStep: 3.3,
    vThreshold: 1.65,
    hint: 'fc ≈ 159 kHz，兼顾 SAR ADC 采样保持电容电荷补充与高频噪声吸收',
  },
  {
    label: 'PWM 转模拟 DAC 低通 (10k + 4.7µF)',
    rValue: 10,
    rUnit: 'kohm',
    cValue: 4.7,
    cUnit: 'uf',
    vStep: 3.3,
    vThreshold: 1.65,
    hint: 'fc ≈ 3.39 Hz，适合 ≥1kHz PWM 滤波平滑直流输出',
  },
] as const

// ============================================================================
// I2C Pull-Up / LED Current-Limit / LDO Thermal Calculator
// ============================================================================

export type I2cSpeedMode = 'standard_100k' | 'fast_400k' | 'fast_plus_1m'

export type I2cSpeedSpec = {
  mode: I2cSpeedMode
  label: string
  freqLabel: string
  trMaxNs: number
  defaultIolMa: number
  specMaxBusCapPf: number
}

export const I2C_SPEED_SPECS: Readonly<Record<I2cSpeedMode, I2cSpeedSpec>> = {
  standard_100k: {
    mode: 'standard_100k',
    label: 'Standard-mode (100 kHz)',
    freqLabel: '100 kHz',
    trMaxNs: 1000,
    defaultIolMa: 3,
    specMaxBusCapPf: 400,
  },
  fast_400k: {
    mode: 'fast_400k',
    label: 'Fast-mode (400 kHz)',
    freqLabel: '400 kHz',
    trMaxNs: 300,
    defaultIolMa: 3,
    specMaxBusCapPf: 400,
  },
  fast_plus_1m: {
    mode: 'fast_plus_1m',
    label: 'Fast-mode Plus (1 MHz)',
    freqLabel: '1 MHz',
    trMaxNs: 120,
    defaultIolMa: 20,
    specMaxBusCapPf: 550,
  },
}

const I2C_RC_RISE_COEFF = 0.8473 // ln(0.7 / 0.3) = 0.84729786 (0.3*VDD to 0.7*VDD)

function buildStandardE24Series(minDecade = 1, maxDecade = 1e6): number[] {
  const values: number[] = []
  for (let dec = minDecade; dec <= maxDecade; dec *= 10) {
    for (const m of E24_MANTISSAS) {
      values.push(cleanFloat(m * dec, 6))
    }
  }
  return values
}

const STANDARD_E24_OHMS = buildStandardE24Series(0.1, 1e6)

export function findNearestE24(targetOhms: number): number {
  if (!Number.isFinite(targetOhms) || targetOhms <= 0) return 0
  let best = STANDARD_E24_OHMS[0]
  let bestLogDiff = Math.abs(Math.log(targetOhms / best))
  for (const cand of STANDARD_E24_OHMS) {
    const diff = Math.abs(Math.log(targetOhms / cand))
    if (diff < bestLogDiff) {
      bestLogDiff = diff
      best = cand
    }
  }
  return best
}

export type I2cPullupInput = {
  vdd: number
  busCapPf: number
  speedMode: I2cSpeedMode
  iolMa?: number
  volMax?: number
}

export type I2cPullupResult = {
  valid: boolean
  rpMinOhms: number
  rpMaxOhms: number
  validRange: boolean
  recommendedStandardOhms: number | null
  sinkCurrentAtRecommendedMa: number | null
  actualRiseTimeNs: number | null
  trMaxNs: number
  appliedIolMa: number
  appliedVolMax: number
  maxBusCapPf: number
  specMaxBusCapPf: number
  electricalMaxBusCapPf: number
  busCapExceedsSpec: boolean
  candidateStandardOhms: number[]
}

export function calcI2cPullup(params: I2cPullupInput): I2cPullupResult {
  const spec = I2C_SPEED_SPECS[params.speedMode]
  const vdd = params.vdd
  const busCapPf = params.busCapPf
  const defaultVolMax = vdd > 2 ? 0.4 : 0.2 * vdd
  const appliedVolMax =
    params.volMax !== undefined && Number.isFinite(params.volMax) && params.volMax >= 0
      ? params.volMax
      : defaultVolMax
  const appliedIolMa =
    params.iolMa !== undefined && Number.isFinite(params.iolMa) && params.iolMa > 0
      ? params.iolMa
      : spec.defaultIolMa

  if (
    !Number.isFinite(vdd) ||
    !Number.isFinite(busCapPf) ||
    vdd <= 0 ||
    busCapPf <= 0 ||
    vdd <= appliedVolMax
  ) {
    return {
      valid: false,
      rpMinOhms: 0,
      rpMaxOhms: 0,
      validRange: false,
      recommendedStandardOhms: null,
      sinkCurrentAtRecommendedMa: null,
      actualRiseTimeNs: null,
      trMaxNs: spec.trMaxNs,
      appliedIolMa,
      appliedVolMax,
      maxBusCapPf: spec.specMaxBusCapPf,
      specMaxBusCapPf: spec.specMaxBusCapPf,
      electricalMaxBusCapPf: 0,
      busCapExceedsSpec: false,
      candidateStandardOhms: [],
    }
  }

  const trMaxSeconds = spec.trMaxNs * 1e-9
  const cbFarads = busCapPf * 1e-12
  const rpMaxOhms = trMaxSeconds / (I2C_RC_RISE_COEFF * cbFarads)
  const rpMinOhms = (vdd - appliedVolMax) / (appliedIolMa / 1000)

  const electricalMaxBusCapPf = (trMaxSeconds / (I2C_RC_RISE_COEFF * rpMinOhms)) * 1e12
  const maxBusCapPf = Math.min(spec.specMaxBusCapPf, electricalMaxBusCapPf)
  const busCapExceedsSpec = busCapPf > spec.specMaxBusCapPf
  const validRange = rpMinOhms <= rpMaxOhms

  const candidateStandardOhms = validRange
    ? STANDARD_E24_OHMS.filter(r => r >= rpMinOhms && r <= rpMaxOhms)
    : []

  let recommendedStandardOhms: number | null = null
  if (validRange) {
    const geometricCenter = Math.sqrt(rpMinOhms * rpMaxOhms)
    if (candidateStandardOhms.length > 0) {
      let best = candidateStandardOhms[0]
      let bestDist = Math.abs(Math.log(best / geometricCenter))
      for (const cand of candidateStandardOhms) {
        const dist = Math.abs(Math.log(cand / geometricCenter))
        if (dist < bestDist) {
          bestDist = dist
          best = cand
        }
      }
      recommendedStandardOhms = best
    } else {
      // Narrow valid window between two E24 values: round to nearest E96 / 10Ω step inside window
      recommendedStandardOhms = cleanFloat(geometricCenter, 3)
    }
  }

  const sinkCurrentAtRecommendedMa =
    recommendedStandardOhms !== null ? (vdd / recommendedStandardOhms) * 1000 : null
  const actualRiseTimeNs =
    recommendedStandardOhms !== null
      ? I2C_RC_RISE_COEFF * recommendedStandardOhms * cbFarads * 1e9
      : null

  return {
    valid: true,
    rpMinOhms,
    rpMaxOhms,
    validRange,
    recommendedStandardOhms,
    sinkCurrentAtRecommendedMa,
    actualRiseTimeNs,
    trMaxNs: spec.trMaxNs,
    appliedIolMa,
    appliedVolMax,
    maxBusCapPf,
    specMaxBusCapPf: spec.specMaxBusCapPf,
    electricalMaxBusCapPf,
    busCapExceedsSpec,
    candidateStandardOhms,
  }
}

export type SmdResistorPackageSpec = {
  label: string
  size: string
  ratedMw: number
  derated50Mw: number
}

export const SMD_RESISTOR_PACKAGES: readonly SmdResistorPackageSpec[] = [
  { label: '0201 (50mW)', size: '0201', ratedMw: 50, derated50Mw: 25 },
  { label: '0402 (62.5mW)', size: '0402', ratedMw: 62.5, derated50Mw: 31.25 },
  { label: '0603 (100mW)', size: '0603', ratedMw: 100, derated50Mw: 50 },
  { label: '0805 (125mW)', size: '0805', ratedMw: 125, derated50Mw: 62.5 },
  { label: '1206 (250mW)', size: '1206', ratedMw: 250, derated50Mw: 125 },
  { label: '2512 (1W)', size: '2512', ratedMw: 1000, derated50Mw: 500 },
] as const

export type LedColorPreset = {
  label: string
  vf: number
  typicalMa: number
}

export const LED_COLOR_PRESETS: readonly LedColorPreset[] = [
  { label: '红光 Red (~1.9V)', vf: 1.9, typicalMa: 5 },
  { label: '黄/黄绿 (~2.1V)', vf: 2.1, typicalMa: 5 },
  { label: '翠绿/蓝/白 (~3.1V)', vf: 3.1, typicalMa: 5 },
  { label: '红外 IR (~1.25V)', vf: 1.25, typicalMa: 20 },
  { label: '光耦 PC817 (~1.2V)', vf: 1.2, typicalMa: 5 },
] as const

export type LedResistorInput = {
  supplyV: number
  ledVf: number
  targetCurrentMa: number
  ledCount?: number
}

export type LedResistorResult = {
  valid: boolean
  ledCount: number
  totalVf: number
  headroomV: number
  idealOhms: number
  recommendedE24Ohms: number
  actualMa: number
  actualCurrentMa: number
  powerMw: number
  idealPowerMw: number
  ledPowerMw: number
  efficiencyPct: number
  recommendedPackage: string
  packageRatedMw: number | null
  packageDeratedMaxMw: number | null
  exceedsSingle2512Derated: boolean
  error?: string
}

export function calcLedResistor(params: LedResistorInput): LedResistorResult {
  const ledCount = Math.max(1, Math.floor(params.ledCount ?? 1))
  const supplyV = params.supplyV
  const ledVf = params.ledVf
  const targetCurrentMa = params.targetCurrentMa
  const totalVf = ledVf * ledCount
  const headroomV = supplyV - totalVf

  if (
    !Number.isFinite(supplyV) ||
    !Number.isFinite(ledVf) ||
    !Number.isFinite(targetCurrentMa) ||
    supplyV <= 0 ||
    ledVf <= 0 ||
    targetCurrentMa <= 0
  ) {
    return {
      valid: false,
      ledCount,
      totalVf: 0,
      headroomV: 0,
      idealOhms: 0,
      recommendedE24Ohms: 0,
      actualMa: 0,
      actualCurrentMa: 0,
      powerMw: 0,
      idealPowerMw: 0,
      ledPowerMw: 0,
      efficiencyPct: 0,
      recommendedPackage: '—',
      packageRatedMw: null,
      packageDeratedMaxMw: null,
      exceedsSingle2512Derated: false,
      error: '请输入大于 0 的供电电压、LED 正向压降 Vf 与目标电流。',
    }
  }

  if (headroomV <= 0) {
    return {
      valid: false,
      ledCount,
      totalVf,
      headroomV,
      idealOhms: 0,
      recommendedE24Ohms: 0,
      actualMa: 0,
      actualCurrentMa: 0,
      powerMw: 0,
      idealPowerMw: 0,
      ledPowerMw: 0,
      efficiencyPct: 0,
      recommendedPackage: '—',
      packageRatedMw: null,
      packageDeratedMaxMw: null,
      exceedsSingle2512Derated: false,
      error: `供电电压 (${supplyV}V) 低于串联 LED 总压降 (${cleanFloat(totalVf, 4)}V)，无法导通点亮！`,
    }
  }

  const idealOhms = headroomV / (targetCurrentMa / 1000)
  const recommendedE24Ohms = findNearestE24(idealOhms)
  const actualMa = (headroomV / recommendedE24Ohms) * 1000
  const powerMw = headroomV * actualMa
  const idealPowerMw = headroomV * targetCurrentMa
  const ledPowerMw = totalVf * actualMa
  const efficiencyPct = (totalVf / supplyV) * 100

  const matchedPkg = SMD_RESISTOR_PACKAGES.find(pkg => powerMw <= pkg.derated50Mw)
  const recommendedPackage = matchedPkg
    ? matchedPkg.label
    : '多颗 2512 并联或 ≥2W 功率电阻 (超单颗 2512 50% 降额 500mW)'

  return {
    valid: true,
    ledCount,
    totalVf,
    headroomV,
    idealOhms,
    recommendedE24Ohms,
    actualMa,
    actualCurrentMa: actualMa,
    powerMw,
    idealPowerMw,
    ledPowerMw,
    efficiencyPct,
    recommendedPackage,
    packageRatedMw: matchedPkg ? matchedPkg.ratedMw : null,
    packageDeratedMaxMw: matchedPkg ? matchedPkg.derated50Mw : null,
    exceedsSingle2512Derated: !matchedPkg,
  }
}

export type LdoPackagePreset = {
  label: string
  shortLabel: string
  thetaJa: number
  hint: string
}

export const LDO_PACKAGE_PRESETS: readonly LdoPackagePreset[] = [
  { label: 'SOT-23-5 (~220 °C/W)', shortLabel: 'SOT-23-5', thetaJa: 220, hint: '小信号便携 LDO，散热能力弱' },
  { label: 'SOT-89 (~130 °C/W)', shortLabel: 'SOT-89', thetaJa: 130, hint: '带中大引脚散热片封装' },
  { label: 'DFN2x2-6 EP (~75 °C/W)', shortLabel: 'DFN2x2 EP', thetaJa: 75, hint: '底部散热焊盘打过孔下地（JEDEC 4层板）' },
  { label: 'SOT-223 (~65 °C/W)', shortLabel: 'SOT-223', thetaJa: 65, hint: '经典 AMS1117 等中功率 LDO 封装' },
  { label: 'QFN3x3 EP (~45 °C/W)', shortLabel: 'QFN3x3 EP', thetaJa: 45, hint: '大面积底部散热焊盘 + 散热过孔阵列' },
  { label: 'TO-252 / DPAK (~40 °C/W)', shortLabel: 'TO-252 (DPAK)', thetaJa: 40, hint: '大铜皮铺铜散热功率封装' },
] as const

export type ThermalBudgetInput = {
  vin: number
  vout: number
  ioutMa: number
  iqMa?: number
  ambientC: number
  thetaJa: number
  maxTjC?: number
}

export type ThermalBudgetResult = {
  valid: boolean
  pdWatts: number
  pdMw: number
  tempRiseC: number
  tjC: number
  maxTjC: number
  marginC: number
  maxSafePdWatts: number
  maxSafeCurrentMa: number | null
  dropoutV: number
  status: 'ok' | 'warn' | 'bad'
  error?: string
}

export function calcThermalBudget(params: ThermalBudgetInput): ThermalBudgetResult {
  const { vin, vout, ioutMa, ambientC, thetaJa } = params
  const iqMa = params.iqMa ?? 0
  const maxTjC = params.maxTjC ?? 125

  if (
    !Number.isFinite(vin) ||
    !Number.isFinite(vout) ||
    !Number.isFinite(ioutMa) ||
    !Number.isFinite(iqMa) ||
    !Number.isFinite(ambientC) ||
    !Number.isFinite(thetaJa) ||
    !Number.isFinite(maxTjC) ||
    vin <= 0 ||
    vout < 0 ||
    ioutMa < 0 ||
    iqMa < 0 ||
    thetaJa <= 0
  ) {
    return {
      valid: false,
      pdWatts: 0,
      pdMw: 0,
      tempRiseC: 0,
      tjC: Number.isFinite(ambientC) ? ambientC : 25,
      maxTjC,
      marginC: 0,
      maxSafePdWatts: 0,
      maxSafeCurrentMa: 0,
      dropoutV: 0,
      status: 'bad',
      error: '请输入有效的输入/输出电压、负载电流与正数热阻 θJA。',
    }
  }

  if (vin < vout) {
    return {
      valid: false,
      pdWatts: 0,
      pdMw: 0,
      tempRiseC: 0,
      tjC: ambientC,
      maxTjC,
      marginC: maxTjC - ambientC,
      maxSafePdWatts: Math.max(0, (maxTjC - ambientC) / thetaJa),
      maxSafeCurrentMa: 0,
      dropoutV: vin - vout,
      status: 'bad',
      error: `LDO 输入电压 Vin (${vin}V) 不能低于输出电压 Vout (${vout}V)！`,
    }
  }

  const dropoutV = vin - vout
  const pdWatts = dropoutV * (ioutMa / 1000) + vin * (iqMa / 1000)
  const pdMw = pdWatts * 1000
  const tempRiseC = pdWatts * thetaJa
  const tjC = ambientC + tempRiseC
  const marginC = maxTjC - tjC

  const maxSafePdWatts = Math.max(0, (maxTjC - ambientC) / thetaJa)
  const quiescentPowerW = vin * (iqMa / 1000)
  const maxSafeCurrentMa =
    dropoutV > 0 ? Math.max(0, ((maxSafePdWatts - quiescentPowerW) / dropoutV) * 1000) : null

  const status: 'ok' | 'warn' | 'bad' =
    marginC < 0 ? 'bad' : marginC < 20 ? 'warn' : 'ok'

  return {
    valid: true,
    pdWatts,
    pdMw,
    tempRiseC,
    tjC,
    maxTjC,
    marginC,
    maxSafePdWatts,
    maxSafeCurrentMa,
    dropoutV,
    status,
  }
}
