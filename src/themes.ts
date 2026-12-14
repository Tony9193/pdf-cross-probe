export type ThemeMode = 'light' | 'dark' | 'system'
export type ResolvedThemeMode = 'light' | 'dark'
export type ThemeStyle = 'material_1' | 'classic' | 'win11' | 'macos' | 'material_you' | 'catppuccin' | 'nord' | 'solarized'
export const DEFAULT_THEME_STYLE: ThemeStyle = 'material_1'

export type ThemeStyleDefinition = {
  id: ThemeStyle
  name: string
  badge: string
  description: string
  swatches: {
    light: { bg: string; surface: string; accent: string; border: string }
    dark: { bg: string; surface: string; accent: string; border: string }
  }
}

export const THEME_STYLES: readonly ThemeStyleDefinition[] = [
  {
    id: 'material_1',
    name: 'Material 1',
    badge: '默认',
    description: '初代纸墨、浮层与水波纹',
    swatches: {
      light: { bg: '#eeeeee', surface: '#ffffff', accent: '#3f51b5', border: '#d1d5db' },
      dark: { bg: '#212121', surface: '#303030', accent: '#b3bfff', border: '#53545b' },
    },
  },
  {
    id: 'classic',
    name: '经典工程',
    badge: 'CAD',
    description: '青绿 CAD 工程配色，清晰锐利',
    swatches: {
      light: { bg: '#f3f6f5', surface: '#ffffff', accent: '#0f765e', border: '#d5dfdb' },
      dark: { bg: '#101514', surface: '#171e1c', accent: '#1cb08d', border: '#2a3733' },
    },
  },
  {
    id: 'win11',
    name: 'Windows 11',
    badge: 'Fluent 2',
    description: '云母层叠卡片、蔚蓝强调与立体微描边',
    swatches: {
      light: { bg: '#f3f3f3', surface: '#ffffff', accent: '#0067c0', border: '#e5e5e5' },
      dark: { bg: '#202020', surface: '#2b2b2b', accent: '#60cdff', border: '#3d3d3d' },
    },
  },
  {
    id: 'macos',
    name: 'macOS 极简',
    badge: 'Sonoma',
    description: '银灰/石墨通透质感、细腻圆角与克制阴影',
    swatches: {
      light: { bg: '#f5f5f7', surface: '#ffffff', accent: '#007aff', border: '#d8d8dc' },
      dark: { bg: '#1c1c1e', surface: '#262629', accent: '#0a84ff', border: '#3a3a3e' },
    },
  },
  {
    id: 'material_you',
    name: 'Material You',
    badge: '动态取色',
    description: '动态跟随系统主题色，全胶囊按钮与大圆角',
    swatches: {
      light: { bg: '#fef7ff', surface: '#f3edf7', accent: '#6750a4', border: '#d8d0e2' },
      dark: { bg: '#141218', surface: '#211f26', accent: '#d0bcff', border: '#49454f' },
    },
  },
  {
    id: 'catppuccin',
    name: 'Catppuccin',
    badge: 'Latte / Mocha',
    description: '开源柔和高对比配色，温润舒适不刺眼',
    swatches: {
      light: { bg: '#eff1f5', surface: '#ffffff', accent: '#7287fd', border: '#ccd0da' },
      dark: { bg: '#1e1e2e', surface: '#242438', accent: '#cba6f7', border: '#3b3d57' },
    },
  },
  {
    id: 'nord',
    name: 'Nord 极地',
    badge: 'Arctic',
    description: '北欧冰雪冷白与极夜灰蓝，冷静耐看',
    swatches: {
      light: { bg: '#eceff4', surface: '#f8f9fb', accent: '#5e81ac', border: '#d8dee9' },
      dark: { bg: '#2e3440', surface: '#3b4252', accent: '#88c0d0', border: '#4c566a' },
    },
  },
  {
    id: 'solarized',
    name: '护眼暖纸',
    badge: 'Solarized',
    description: '低蓝光羊皮纸浅色与暖褐暗黑，久看不累',
    swatches: {
      light: { bg: '#fdf6e3', surface: '#fffdf7', accent: '#2aa198', border: '#e2d9c0' },
      dark: { bg: '#1d2021', surface: '#282828', accent: '#d79921', border: '#3c3836' },
    },
  },
] as const

const themeStyleSet = new Set<string>(THEME_STYLES.map(item => item.id))

export function normalizeThemeMode(value: unknown): ThemeMode {
  return value === 'dark' || value === 'system' ? value : 'light'
}

export function normalizeThemeStyle(value: unknown): ThemeStyle {
  return typeof value === 'string' && themeStyleSet.has(value) ? (value as ThemeStyle) : DEFAULT_THEME_STYLE
}

export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const cleaned = value.trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(cleaned)) return null
  return `#${cleaned.slice(0, 6).toLowerCase()}`
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l: l * 100 }
  const s = d / (1 - Math.abs(2 * l - 1))
  let h = 0
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60
  else if (max === g) h = ((b - r) / d + 2) * 60
  else h = ((r - g) / d + 4) * 60
  return { h, s: s * 100, l: l * 100 }
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360
  const sat = clamp(s, 0, 100) / 100
  const light = clamp(l, 0, 100) / 100
  const c = (1 - Math.abs(2 * light - 1)) * sat
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = light - c / 2
  let r = 0, g = 0, b = 0
  if (hue < 60) { r = c; g = x; b = 0 }
  else if (hue < 120) { r = x; g = c; b = 0 }
  else if (hue < 180) { r = 0; g = c; b = x }
  else if (hue < 240) { r = 0; g = x; b = c }
  else if (hue < 300) { r = x; g = 0; b = c }
  else { r = c; g = 0; b = x }
  const toHex = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

function hexToRgba(hex: string, alpha: number): string {
  const r = Number.parseInt(hex.slice(1, 3), 16)
  const g = Number.parseInt(hex.slice(3, 5), 16)
  const b = Number.parseInt(hex.slice(5, 7), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

const dynamicTokenKeys = [
  '--bg',
  '--surface',
  '--surface-subtle',
  '--surface-elevated',
  '--canvas-bg',
  '--grid-line',
  '--text',
  '--muted',
  '--accent',
  '--accent-hover',
  '--accent-soft',
  '--accent-fg',
  '--focus-ring',
  '--border',
  '--border-subtle',
  '--hover-bg',
  '--divider-bg',
  '--divider-handle',
  '--shadow-sm',
  '--shadow-md',
  '--shadow-lg',
] as const

export function deriveMaterialYouTokens(seedHex: string, mode: ResolvedThemeMode): Record<(typeof dynamicTokenKeys)[number], string> {
  const safeSeed = normalizeHexColor(seedHex) ?? '#6750a4'
  const { h, s } = hexToHsl(safeSeed)
  const neutral = s < 8
  const primarySatLight = neutral ? 12 : clamp(s * 0.85, 42, 74)
  const primarySatDark = neutral ? 14 : clamp(s * 0.85, 46, 84)
  const surfSatLight = neutral ? 4 : clamp(s * 0.34, 14, 30)
  const surfSatDark = neutral ? 5 : clamp(s * 0.24, 10, 20)

  if (mode === 'dark') {
    const accent = hslToHex(h, primarySatDark, 78)
    const accentHover = hslToHex(h, primarySatDark, 84)
    const accentFg = hslToHex(h, neutral ? 10 : clamp(s * 0.68, 36, 62), 16)
    return {
      '--bg': hslToHex(h, surfSatDark, 8.5),
      '--surface': hslToHex(h, surfSatDark, 12),
      '--surface-subtle': hslToHex(h, surfSatDark, 14.5),
      '--surface-elevated': hslToHex(h, surfSatDark, 18.5),
      '--canvas-bg': hslToHex(h, surfSatDark, 7),
      '--grid-line': hexToRgba(accent, 0.055),
      '--text': hslToHex(h, neutral ? 4 : 14, 91),
      '--muted': hslToHex(h, neutral ? 4 : 12, 74),
      '--accent': accent,
      '--accent-hover': accentHover,
      '--accent-soft': hexToRgba(accent, 0.18),
      '--accent-fg': accentFg,
      '--focus-ring': accent,
      '--border': hslToHex(h, surfSatDark, 29),
      '--border-subtle': hslToHex(h, surfSatDark, 22),
      '--hover-bg': hexToRgba(accent, 0.11),
      '--divider-bg': hslToHex(h, surfSatDark, 15.5),
      '--divider-handle': hslToHex(h, surfSatDark, 54),
      '--shadow-sm': '0 1px 3px rgba(0, 0, 0, 0.4)',
      '--shadow-md': '0 6px 20px rgba(0, 0, 0, 0.5)',
      '--shadow-lg': '0 18px 46px rgba(0, 0, 0, 0.72)',
    }
  }

  // Slightly darken bright yellow/green hues so light-mode primary buttons keep crisp contrast with white text.
  const perceptualLightOffset = h >= 42 && h <= 165 ? -6 : 0
  const accent = hslToHex(h, primarySatLight, 40 + perceptualLightOffset)
  const accentHover = hslToHex(h, primarySatLight, 34 + perceptualLightOffset)
  const accentSoft = hslToHex(h, neutral ? 10 : clamp(s * 0.72, 34, 72), 91)
  return {
    '--bg': hslToHex(h, surfSatLight, 98),
    '--surface': hslToHex(h, surfSatLight, 96),
    '--surface-subtle': hslToHex(h, surfSatLight, 94),
    '--surface-elevated': hslToHex(h, surfSatLight, 91),
    '--canvas-bg': hslToHex(h, surfSatLight, 92.5),
    '--grid-line': hexToRgba(accent, 0.055),
    '--text': hslToHex(h, neutral ? 4 : 16, 12),
    '--muted': hslToHex(h, neutral ? 4 : 12, 34),
    '--accent': accent,
    '--accent-hover': accentHover,
    '--accent-soft': accentSoft,
    '--accent-fg': '#ffffff',
    '--focus-ring': accent,
    '--border': hslToHex(h, surfSatLight, 83),
    '--border-subtle': hslToHex(h, surfSatLight, 88),
    '--hover-bg': hexToRgba(accent, 0.085),
    '--divider-bg': hslToHex(h, surfSatLight, 88),
    '--divider-handle': hslToHex(h, surfSatLight, 50),
    '--shadow-sm': `0 1px 2px rgba(29, 27, 32, 0.07), 0 1px 3px ${hexToRgba(accent, 0.07)}`,
    '--shadow-md': `0 4px 14px rgba(29, 27, 32, 0.09), 0 2px 6px ${hexToRgba(accent, 0.09)}`,
    '--shadow-lg': `0 14px 36px rgba(29, 27, 32, 0.18), 0 4px 12px ${hexToRgba(accent, 0.13)}`,
  }
}

export function getThemeStyleSwatch(
  styleDef: ThemeStyleDefinition,
  mode: ResolvedThemeMode,
  systemAccentHex?: string | null,
): { bg: string; surface: string; accent: string; border: string } {
  if (styleDef.id === 'material_you' && systemAccentHex) {
    const tokens = deriveMaterialYouTokens(systemAccentHex, mode)
    return {
      bg: tokens['--bg'],
      surface: tokens['--surface'],
      accent: tokens['--accent'],
      border: tokens['--border'],
    }
  }
  return styleDef.swatches[mode]
}

export function applyDocumentTheme(resolvedMode: ResolvedThemeMode, style: ThemeStyle, systemAccentHex?: string | null) {
  const root = document.documentElement
  root.dataset.theme = resolvedMode
  root.dataset.style = style
  if (style === 'material_you' && systemAccentHex) {
    const tokens = deriveMaterialYouTokens(systemAccentHex, resolvedMode)
    for (const key of dynamicTokenKeys) {
      root.style.setProperty(key, tokens[key])
    }
  } else {
    for (const key of dynamicTokenKeys) {
      root.style.removeProperty(key)
    }
  }
}
