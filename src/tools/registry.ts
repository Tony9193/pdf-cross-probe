export const TOOL_IDS = [
  'bom_compare',
  'bom_check',
  'resistor_divider',
  'resistor_color',
  'pcb_trace_via',
  'smd_rc_calc',
  'peripheral_thermal',
] as const

export type ToolId = (typeof TOOL_IDS)[number]
export type ToolCategory = 'bom' | 'calc'

export type ToolDefinition = {
  id: ToolId
  category: ToolCategory
  categoryLabel: string
  title: string
  shortTitle: string
  subtitle: string
  windowSize: { width: number; height: number }
}

export type ToolComponentProps = {
  hasTargetSession: boolean
  onProbeRefs: (refs: string[]) => void
}

export const TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  {
    id: 'bom_compare',
    category: 'bom',
    categoryLabel: 'BOM 审核与比对',
    title: 'BOM 双文件比对工具',
    shortTitle: 'BOM 比对',
    subtitle: '跨格式（PLM × CAD）行差异、位号归属、主料用量核对与 ECN 摘要导出',
    windowSize: { width: 1260, height: 860 },
  },
  {
    id: 'bom_check',
    category: 'bom',
    categoryLabel: 'BOM 审核与比对',
    title: 'BOM 位号 / 用量体检工具',
    shortTitle: 'BOM 体检',
    subtitle: '多 Sheet 自动核对用量与位号数、异常重复位号、重复厂商料号及品类防呆',
    windowSize: { width: 1180, height: 840 },
  },
  {
    id: 'resistor_divider',
    category: 'calc',
    categoryLabel: '硬件研发速算',
    title: '分压电阻 & Buck / LDO 反馈配比计算器',
    shortTitle: '分压 / Buck 反馈',
    subtitle: '固定 R1 求 R2 / 固定 R2 求 R1、E24/E96 自动寻优、内置常见 Buck 芯片基准库',
    windowSize: { width: 1140, height: 840 },
  },
  {
    id: 'resistor_color',
    category: 'calc',
    categoryLabel: '硬件研发速算',
    title: '电阻色环计算器',
    shortTitle: '电阻色环',
    subtitle: '按色环读取 3～6 环电阻的阻值、误差与温度系数',
    windowSize: { width: 760, height: 640 },
  },
  {
    id: 'pcb_trace_via',
    category: 'calc',
    categoryLabel: '硬件研发速算',
    title: 'PCB 走线宽度 / 过孔载流与压降速算器',
    shortTitle: '走线 / 过孔载流',
    subtitle: '基于 IPC-2152 双向计算内外层线宽、安全电流、直流压降与并联过孔建议',
    windowSize: { width: 1080, height: 800 },
  },
  {
    id: 'smd_rc_calc',
    category: 'calc',
    categoryLabel: '硬件研发速算',
    title: '贴片阻容丝印解码 & RC 滤波速算',
    shortTitle: '丝印解码 / RC',
    subtitle: 'EIA-96 精密电阻代码、3/4 位阻容丝印互查，及一阶 RC 截止频率与延时速算',
    windowSize: { width: 1060, height: 780 },
  },
  {
    id: 'peripheral_thermal',
    category: 'calc',
    categoryLabel: '硬件研发速算',
    title: 'I2C 上拉 / LED 限流 / LDO 热阻温升速算',
    shortTitle: '外围 / 热阻速算',
    subtitle: 'I2C 总线上拉阻值区间、LED 限流电阻封装裕量与功率器件结温 Tj 估算',
    windowSize: { width: 1080, height: 800 },
  },
] as const

export function isToolId(value: string | null | undefined): value is ToolId {
  return typeof value === 'string' && (TOOL_IDS as readonly string[]).includes(value)
}

export function getToolDefinition(id: ToolId): ToolDefinition {
  return TOOL_DEFINITIONS.find(item => item.id === id) ?? TOOL_DEFINITIONS[0]
}
