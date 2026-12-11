export type BandRole = 'first' | 'second' | 'third' | 'multiplier' | 'tolerance' | 'temperature'

type BandColor = {
  id: string
  label: string
  hex: string
  digit?: number
  multiplier?: number
  tolerance?: number
  temperature?: number
}

// IEC 60062:2016 color assignments; multiplier entries are powers of ten.
export const RESISTOR_COLORS: readonly BandColor[] = [
  { id: 'black', label: '黑', hex: '#191919', digit: 0, multiplier: 0, temperature: 250 },
  { id: 'brown', label: '棕', hex: '#834527', digit: 1, multiplier: 1, tolerance: 1, temperature: 100 },
  { id: 'red', label: '红', hex: '#c52928', digit: 2, multiplier: 2, tolerance: 2, temperature: 50 },
  { id: 'orange', label: '橙', hex: '#f68525', digit: 3, multiplier: 3, tolerance: 0.05, temperature: 15 },
  { id: 'yellow', label: '黄', hex: '#f4d328', digit: 4, multiplier: 4, tolerance: 0.02, temperature: 25 },
  { id: 'green', label: '绿', hex: '#288044', digit: 5, multiplier: 5, tolerance: 0.5, temperature: 20 },
  { id: 'blue', label: '蓝', hex: '#1e61d0', digit: 6, multiplier: 6, tolerance: 0.25, temperature: 10 },
  { id: 'violet', label: '紫', hex: '#8446ad', digit: 7, multiplier: 7, tolerance: 0.1, temperature: 5 },
  { id: 'gray', label: '灰', hex: '#888b91', digit: 8, multiplier: 8, tolerance: 0.01, temperature: 1 },
  { id: 'white', label: '白', hex: '#fff', digit: 9, multiplier: 9 },
  { id: 'gold', label: '金', hex: '#b88b29', multiplier: -1, tolerance: 5 },
  { id: 'silver', label: '银', hex: '#b9c3cf', multiplier: -2, tolerance: 10 },
  { id: 'pink', label: '粉', hex: '#f28db1', multiplier: -3 },
]

export function resistorBandRoles(count: number): BandRole[] {
  if (count === 3) return ['first', 'second', 'multiplier']
  if (count === 4) return ['first', 'second', 'multiplier', 'tolerance']
  if (count === 5) return ['first', 'second', 'third', 'multiplier', 'tolerance']
  if (count === 6) return ['first', 'second', 'third', 'multiplier', 'tolerance', 'temperature']
  throw new Error('请选择 3～6 环电阻')
}

function bandValue(color: BandColor, role: BandRole) {
  if (role === 'first') return color.digit === 0 ? undefined : color.digit
  if (role === 'second' || role === 'third') return color.digit
  return color[role]
}

export function resistorBandOptions(role: BandRole) {
  return RESISTOR_COLORS.filter(color => bandValue(color, role) !== undefined)
}

export function calculateResistorBands(colors: readonly string[]) {
  const roles = resistorBandRoles(colors.length)
  let digits = 0, power = 0, tolerance = 20, temperature: number | null = null
  for (const [index, role] of roles.entries()) {
    const color = RESISTOR_COLORS.find(item => item.id === colors[index])
    const value = color && bandValue(color, role)
    if (value === undefined) throw new Error(`第 ${index + 1} 环的颜色无效`)
    if (role === 'multiplier') power = value
    else if (role === 'tolerance') tolerance = value
    else if (role === 'temperature') temperature = value
    else digits = digits * 10 + value
  }
  return { ohms: Number(`${digits}e${power}`), tolerance, temperature }
}
