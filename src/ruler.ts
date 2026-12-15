export type RulerUnit = 'mm' | 'mil'
export type RulerPoint = readonly [number, number]

export type RulerMeasurement = {
  dxPt: number
  dyPt: number
  distancePt: number
  dx: number
  dy: number
  distance: number
  unit: RulerUnit
}

const MM_PER_PT = 25.4 / 72
const MIL_PER_PT = 1000 / 72

export function pointsToUnit(points: number, unit: RulerUnit, scaleFactor = 1): number {
  const factor = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1
  return points * (unit === 'mm' ? MM_PER_PT : MIL_PER_PT) * factor
}

export function measureRulerPoints(
  start: RulerPoint,
  end: RulerPoint,
  unit: RulerUnit,
  scaleFactor = 1,
): RulerMeasurement {
  const dxPt = Math.abs(end[0] - start[0])
  const dyPt = Math.abs(end[1] - start[1])
  const distancePt = Math.hypot(dxPt, dyPt)
  return {
    dxPt,
    dyPt,
    distancePt,
    dx: pointsToUnit(dxPt, unit, scaleFactor),
    dy: pointsToUnit(dyPt, unit, scaleFactor),
    distance: pointsToUnit(distancePt, unit, scaleFactor),
    unit,
  }
}

export function formatRulerValue(value: number, unit: RulerUnit): string {
  if (!Number.isFinite(value)) return unit === 'mm' ? '0.00 mm' : '0.0 mil'
  return unit === 'mm' ? `${value.toFixed(2)} mm` : `${value.toFixed(1)} mil`
}

export function computeCalibrationFactor(
  distancePt: number,
  knownLengthRaw: string | number,
  unit: RulerUnit,
): { factor: number; error?: string } {
  if (!Number.isFinite(distancePt) || distancePt < 0.05) {
    return { factor: 1, error: '请先在图面拉出一段非零长度的基准线段' }
  }
  const parsed = typeof knownLengthRaw === 'number' ? knownLengthRaw : Number(String(knownLengthRaw).trim())
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1000000) {
    return { factor: 1, error: '请输入大于 0 的有效实际长度数值' }
  }
  const uncalibrated = pointsToUnit(distancePt, unit, 1)
  if (uncalibrated <= 0) return { factor: 1, error: '基准线段长度过短，无法校准' }
  const factor = parsed / uncalibrated
  if (!Number.isFinite(factor) || factor < 0.0001 || factor > 10000) {
    return { factor: 1, error: '校准比例超出合理范围（0.0001× ～ 10000×）' }
  }
  return { factor }
}
