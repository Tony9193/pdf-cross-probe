export type BuckPresetKind = 'Buck' | 'LDO' | 'Boost'

export type BuckPreset = {
  id: string
  partNumber: string
  brand: string
  kind: BuckPresetKind
  vfb: number
  fixedSide?: 'R1' | 'R2'
  recommendedFixedOhms?: number
  vinRange?: string
  ioutMax?: string
  note: string
  custom?: boolean
}

export type NewCustomBuckPresetInput = {
  id?: string
  partNumber: string
  brand: string
  kind: BuckPresetKind
  vfb: number
  fixedSide?: 'R1' | 'R2'
  recommendedFixedOhms?: number
  vinRange?: string
  ioutMax?: string
  note?: string
}

export const CUSTOM_BUCK_PRESETS_STORAGE_KEY = 'pdf-cross-probe:buck-presets:v1'

export const QUICK_VFB_FILTERS: readonly number[] = [
  0.6,
  0.765,
  0.768,
  0.8,
  0.925,
  1.221,
  1.25,
] as const

export const BUILTIN_BUCK_PRESETS: readonly BuckPreset[] = [
  // ==================== 0.596 V ~ 0.600 V 家族 ====================
  {
    id: 'silergy-sy8088',
    partNumber: 'SY8088',
    brand: 'Silergy (矽力杰)',
    kind: 'Buck',
    vfb: 0.6,
    fixedSide: 'R2',
    recommendedFixedOhms: 49_900,
    vinRange: '2.5~5.5V',
    ioutMax: '1A',
    note: '1.5MHz 同步降压；手册典型固定 R2=49.9kΩ 求 R1（或固定 R1=100k~200kΩ），R1 两端建议并 10~22pF 前馈电容。',
  },
  {
    id: 'silergy-sy8089a',
    partNumber: 'SY8089A',
    brand: 'Silergy (矽力杰)',
    kind: 'Buck',
    vfb: 0.6,
    fixedSide: 'R2',
    recommendedFixedOhms: 49_900,
    vinRange: '2.7~5.5V',
    ioutMax: '2A',
    note: '1MHz 2A 同步降压；手册典型固定下分压 R2=49.9kΩ 或固定上分压 R1=100k~200kΩ，FB 走线需远离电感与 SW 节点。',
  },
  {
    id: 'silergy-sy8113b',
    partNumber: 'SY8113B',
    brand: 'Silergy (矽力杰)',
    kind: 'Buck',
    vfb: 0.6,
    fixedSide: 'R2',
    recommendedFixedOhms: 10_000,
    vinRange: '4.5~18V',
    ioutMax: '3A',
    note: '500kHz 18V/3A 同步降压；典型固定 R2=10kΩ~49.9kΩ，R1 两端建议预留 22pF 前馈电容提升瞬态响应。',
  },
  {
    id: 'silergy-sy8120b',
    partNumber: 'SY8120B',
    brand: 'Silergy (矽力杰)',
    kind: 'Buck',
    vfb: 0.6,
    fixedSide: 'R2',
    recommendedFixedOhms: 10_000,
    vinRange: '4.5~18V',
    ioutMax: '2A',
    note: '500kHz 18V/2A 同步降压（与 SY8113B 同封装系列）；常用固定 R2=10kΩ~49.9kΩ。',
  },
  {
    id: 'ti-tlv62568',
    partNumber: 'TLV62568',
    brand: 'TI (德州仪器)',
    kind: 'Buck',
    vfb: 0.6,
    fixedSide: 'R2',
    recommendedFixedOhms: 100_000,
    vinRange: '2.5~5.5V',
    ioutMax: '1A',
    note: '1.5MHz 同步降压；TI 手册要求下分压 R2 ≤ 180kΩ（保证分压电流 ≥ 3.3µA），推荐固定 R2=100kΩ 求 R1。',
  },
  {
    id: 'ti-tlv62569',
    partNumber: 'TLV62569',
    brand: 'TI (德州仪器)',
    kind: 'Buck',
    vfb: 0.6,
    fixedSide: 'R2',
    recommendedFixedOhms: 100_000,
    vinRange: '2.5~5.5V',
    ioutMax: '2A',
    note: '1.5MHz 2A 同步降压（与 TLV62568 脚位兼容）；手册要求 R2 ≤ 180kΩ，典型推荐固定 R2=100kΩ。',
  },
  {
    id: 'ti-tps62080',
    partNumber: 'TPS62080',
    brand: 'TI (德州仪器)',
    kind: 'Buck',
    vfb: 0.6,
    fixedSide: 'R2',
    recommendedFixedOhms: 100_000,
    vinRange: '2.3~6V',
    ioutMax: '1.2A',
    note: 'DCS-Control 高频降压；手册要求 R2 ≤ 400kΩ，典型固定 R2=100kΩ（兼顾轻载静态功耗与抗噪裕量）。',
  },
  {
    id: 'ti-tps54302',
    partNumber: 'TPS54302',
    brand: 'TI (德州仪器)',
    kind: 'Buck',
    vfb: 0.596,
    fixedSide: 'R1',
    recommendedFixedOhms: 100_000,
    vinRange: '4.5~28V',
    ioutMax: '3A',
    note: '4.5~28V 3A SOT23-6 同步降压，注意精确基准为 Vfb=0.596V；TI 手册典型固定上分压 R1=100kΩ 求 R2。',
  },
  {
    id: 'mps-mp2162',
    partNumber: 'MP2162',
    brand: 'MPS (芯源系统)',
    kind: 'Buck',
    vfb: 0.6,
    fixedSide: 'R1',
    recommendedFixedOhms: 100_000,
    vinRange: '2.5~6V',
    ioutMax: '2A',
    note: '带内部前馈电容的 COT 架构，R1 影响环路带宽；MPS 手册建议按输出电压选定 R1=40.2kΩ~200kΩ（常用 100kΩ）再算 R2。',
  },
  {
    id: 'mps-mp2143',
    partNumber: 'MP2143',
    brand: 'MPS (芯源系统)',
    kind: 'Buck',
    vfb: 0.6,
    fixedSide: 'R1',
    recommendedFixedOhms: 100_000,
    vinRange: '2.5~5.5V',
    ioutMax: '3A',
    note: '1.2MHz 3A 同步降压；内部补偿与上分压相关，建议按手册选 R1=40.2kΩ~200kΩ 求 R2。',
  },
  {
    id: 'eta-eta3409',
    partNumber: 'ETA3409',
    brand: 'ETA (钰泰)',
    kind: 'Buck',
    vfb: 0.6,
    fixedSide: 'R2',
    recommendedFixedOhms: 100_000,
    vinRange: '2.6~5.5V',
    ioutMax: '3A',
    note: '低压 3A 同步降压；常用固定下分压 R2=49.9kΩ 或 100kΩ 求 R1。',
  },
  {
    id: 'eta-eta1471',
    partNumber: 'ETA1471',
    brand: 'ETA (钰泰)',
    kind: 'Buck',
    vfb: 0.6,
    fixedSide: 'R2',
    recommendedFixedOhms: 22_100,
    vinRange: '4.5~18V',
    ioutMax: '3A',
    note: '18V/3A 宽压同步降压；典型固定 R2=22.1kΩ~49.9kΩ，R1 建议预留 22pF 前馈电容。',
  },
  {
    id: 'sgmicro-sgm6130-6132',
    partNumber: 'SGM6130 / SGM6132',
    brand: 'SGMICRO (圣邦微)',
    kind: 'Buck',
    vfb: 0.6,
    fixedSide: 'R2',
    recommendedFixedOhms: 100_000,
    vinRange: '2.5~5.5V',
    ioutMax: '2A / 3A',
    note: '高频同步降压系列（Vfb=0.6V）；手册推荐固定 R2=49.9kΩ~100kΩ 求 R1。',
  },
  {
    id: 'joulwatt-jw5026-5068',
    partNumber: 'JW5026 / JW5068',
    brand: 'JoulWatt (杰华特)',
    kind: 'Buck',
    vfb: 0.6,
    fixedSide: 'R2',
    recommendedFixedOhms: 22_100,
    vinRange: '4~18V / 4~23V',
    ioutMax: '2A / 4A',
    note: 'COT 控制同步降压；常用固定 R2=22.1kΩ~49.9kΩ（或固定 R1=100kΩ），注意按手册匹配 Cff。',
  },
  {
    id: 'richtek-rt8059',
    partNumber: 'RT8059',
    brand: 'Richtek (立锜)',
    kind: 'Buck',
    vfb: 0.6,
    fixedSide: 'R2',
    recommendedFixedOhms: 100_000,
    vinRange: '2.8~5.5V',
    ioutMax: '1A',
    note: '1.5MHz 1A 高效同步降压；手册要求 R2 ≤ 200kΩ，典型推荐固定 R2=100kΩ。',
  },
  {
    id: 'aerosemi-mt3608',
    partNumber: 'MT3608 / SX1308',
    brand: 'AeroSemi (西安航天民芯)',
    kind: 'Boost',
    vfb: 0.6,
    fixedSide: 'R2',
    recommendedFixedOhms: 10_000,
    vinRange: '2~24V',
    ioutMax: '2A (SW)',
    note: '1.2MHz SOT23-6 升压芯片，Vfb=0.6V，满足 Vout=Vfb×(1+R1/R2)；常用固定 R2=2.2kΩ~10kΩ。',
  },

  // ==================== 0.765 V / 0.768 V 家族 ====================
  {
    id: 'ti-tps562200-563200',
    partNumber: 'TPS562200 / TPS563200',
    brand: 'TI (德州仪器)',
    kind: 'Buck',
    vfb: 0.765,
    fixedSide: 'R2',
    recommendedFixedOhms: 10_000,
    vinRange: '4.5~17V',
    ioutMax: '2A / 3A',
    note: 'D-CAP2 Eco-mode 同步降压，基准 Vfb=0.765V；TI 手册标准选型表固定下分压 R2=10kΩ（亦常用 22.1kΩ）求 R1。',
  },
  {
    id: 'ti-tps562201-563201',
    partNumber: 'TPS562201 / TPS563201',
    brand: 'TI (德州仪器)',
    kind: 'Buck',
    vfb: 0.768,
    fixedSide: 'R2',
    recommendedFixedOhms: 10_000,
    vinRange: '4.5~17V',
    ioutMax: '2A / 3A',
    note: 'D-CAP2 升级系列，注意基准为 Vfb=0.768V（非 0.765V！混用会产生约 0.4% 固有偏差）；手册固定 R2=10kΩ 求 R1。',
  },
  {
    id: 'ti-tps563208',
    partNumber: 'TPS563208',
    brand: 'TI (德州仪器)',
    kind: 'Buck',
    vfb: 0.765,
    fixedSide: 'R2',
    recommendedFixedOhms: 10_000,
    vinRange: '4.5~17V',
    ioutMax: '3A',
    note: 'D-CAP2 强制连续导通（FCCM 低纹波版）3A 降压，Vfb=0.765V；手册典型固定 R2=10kΩ 求 R1。',
  },

  // ==================== 0.800 V / 0.810 V 家族 ====================
  {
    id: 'mps-mp1470-mp2315',
    partNumber: 'MP1470 / MP2315',
    brand: 'MPS (芯源系统)',
    kind: 'Buck',
    vfb: 0.8,
    fixedSide: 'R1',
    recommendedFixedOhms: 40_200,
    vinRange: '4.5~16V / 4.5~24V',
    ioutMax: '2A / 3A',
    note: 'AAM 高效 COT 架构；环路稳定性与上分压 R1 及前馈电容强相关，手册推荐固定 R1=40.2kΩ（并 20~47pF Cff）求 R2。',
  },
  {
    id: 'mps-mp1482-1484-1584',
    partNumber: 'MP1482 / MP1484 / MP1584',
    brand: 'MPS (芯源系统)',
    kind: 'Buck',
    vfb: 0.8,
    fixedSide: 'R2',
    recommendedFixedOhms: 40_200,
    vinRange: '4.5~18V / 4.5~28V',
    ioutMax: '2A / 3A',
    note: '经典电流模降压系列；手册典型固定下分压 R2=40.2kΩ（或 10kΩ / 100kΩ）求上分压 R1。',
  },
  {
    id: 'mps-mp2359',
    partNumber: 'MP2359',
    brand: 'MPS (芯源系统)',
    kind: 'Buck',
    vfb: 0.81,
    fixedSide: 'R2',
    recommendedFixedOhms: 40_200,
    vinRange: '4.5~24V',
    ioutMax: '1.2A',
    note: '1.4MHz SOT23-6 异步降压，注意精确基准为 Vfb=0.81V（非 0.80V）；手册常用固定 R2=40.2kΩ 或 49.9kΩ。',
  },
  {
    id: 'ti-tps54331-54540',
    partNumber: 'TPS54331 / TPS54540',
    brand: 'TI (德州仪器)',
    kind: 'Buck',
    vfb: 0.8,
    fixedSide: 'R1',
    recommendedFixedOhms: 10_200,
    vinRange: '3.5~28V / 4.5~42V',
    ioutMax: '3A / 5A',
    note: 'Eco-mode 宽压降压；TI 手册典型电路固定上分压 R1=10.2kΩ 求 R2（亦可固定 R2=10kΩ 求 R1）。',
  },
  {
    id: 'ti-tps62130-62150',
    partNumber: 'TPS62130 / TPS62150',
    brand: 'TI (德州仪器)',
    kind: 'Buck',
    vfb: 0.8,
    fixedSide: 'R2',
    recommendedFixedOhms: 100_000,
    vinRange: '3~17V',
    ioutMax: '3A / 1A',
    note: 'DCS-Control 3~17V 同步降压；手册要求 R2 ≤ 400kΩ，典型推荐固定 R2=100kΩ 求 R1。',
  },
  {
    id: 'silergy-sy8205',
    partNumber: 'SY8205',
    brand: 'Silergy (矽力杰)',
    kind: 'Buck',
    vfb: 0.8,
    fixedSide: 'R2',
    recommendedFixedOhms: 10_000,
    vinRange: '4.5~30V',
    ioutMax: '5A',
    note: '30V/5A 大电流同步降压；典型固定 R2=10kΩ~22.1kΩ，R1 建议并联前馈电容改善瞬态。',
  },
  {
    id: 'richtek-rt8279',
    partNumber: 'RT8279',
    brand: 'Richtek (立锜)',
    kind: 'Buck',
    vfb: 0.8,
    fixedSide: 'R2',
    recommendedFixedOhms: 10_000,
    vinRange: '4.5~36V',
    ioutMax: '5A',
    note: '36V/5A 高压电流模降压；手册典型固定下分压 R2=10kΩ（或 24kΩ）求 R1。',
  },
  {
    id: 'aos-aoz1284',
    partNumber: 'AOZ1284',
    brand: 'Alpha & Omega (AOS)',
    kind: 'Buck',
    vfb: 0.8,
    fixedSide: 'R2',
    recommendedFixedOhms: 10_000,
    vinRange: '3~36V',
    ioutMax: '4A',
    note: '36V/4A 宽压降压；手册典型电路固定 R2=10kΩ（如 3.3V 配 R1=31.6kΩ，5V 配 R1=52.3kΩ）。',
  },
  {
    id: 'ti-tlv76701-tps74801',
    partNumber: 'TLV76701 / TPS74801',
    brand: 'TI (德州仪器)',
    kind: 'LDO',
    vfb: 0.8,
    fixedSide: 'R2',
    recommendedFixedOhms: 49_900,
    vinRange: '2.5~16V / 0.8~5.5V',
    ioutMax: '1A / 1.5A',
    note: '低压差可调 LDO（01 后缀代表可调版，Vfb=0.80V）；TLV76701 要求 R2 ≤ 160kΩ（常用 49.9kΩ），TPS74801 常用 R2=10kΩ。',
  },

  // ==================== 0.925 V ~ 1.250 V 及可调 LDO 家族 ====================
  {
    id: 'mps-mp2307',
    partNumber: 'MP2307',
    brand: 'MPS (芯源系统)',
    kind: 'Buck',
    vfb: 0.925,
    fixedSide: 'R2',
    recommendedFixedOhms: 10_000,
    vinRange: '4.75~23V',
    ioutMax: '3A',
    note: '340kHz 23V/3A 经典同步降压，注意基准为 Vfb=0.925V；手册典型固定 R2=10kΩ 求 R1。',
  },
  {
    id: 'ti-tps54335a',
    partNumber: 'TPS54335A',
    brand: 'TI (德州仪器)',
    kind: 'Buck',
    vfb: 0.925,
    fixedSide: 'R2',
    recommendedFixedOhms: 10_000,
    vinRange: '4.5~28V',
    ioutMax: '3A',
    note: '28V/3A 同步降压；预设采用 0.925V 基准档（不同尾缀/版本请以数据手册电气表 Vref 核对），常用固定 R2=10kΩ。',
  },
  {
    id: 'ti-tps5430-tps5450',
    partNumber: 'TPS5430 / TPS5450',
    brand: 'TI (德州仪器)',
    kind: 'Buck',
    vfb: 1.221,
    fixedSide: 'R1',
    recommendedFixedOhms: 10_000,
    vinRange: '5.5~36V',
    ioutMax: '3A / 5A',
    note: '36V 工业经典降压，精确基准 Vfb=1.221V；TI 手册标准应用固定上分压 R1=10kΩ 求下分压 R2。',
  },
  {
    id: 'ti-tps61088',
    partNumber: 'TPS61088',
    brand: 'TI (德州仪器)',
    kind: 'Boost',
    vfb: 1.204,
    fixedSide: 'R2',
    recommendedFixedOhms: 56_000,
    vinRange: '2.7~12V',
    ioutMax: '10A (SW)',
    note: '大功率同步升压转换器，精确基准 Vfb=1.204V；手册要求 R2 ≤ 100kΩ，典型固定 R2=56kΩ 求 R1。',
  },
  {
    id: 'ti-lm2596-adj',
    partNumber: 'LM2596-ADJ',
    brand: 'TI / 通用',
    kind: 'Buck',
    vfb: 1.23,
    fixedSide: 'R2',
    recommendedFixedOhms: 1_000,
    vinRange: '4.5~40V',
    ioutMax: '3A',
    note: '150kHz 经典可调降压，基准 Vfb=1.23V；手册要求下分压 R2 取 1kΩ~3.3kΩ（典型固定 R2=1kΩ 或 1.2kΩ）。',
  },
  {
    id: 'generic-ams1117-adj',
    partNumber: 'AMS1117-ADJ',
    brand: 'AMS / 通用',
    kind: 'LDO',
    vfb: 1.25,
    fixedSide: 'R1',
    recommendedFixedOhms: 120,
    vinRange: '2.7~15V',
    ioutMax: '1A',
    note: '三端可调 LDO，Vref=1.25V 跨接在 OUT 与 ADJ 之间（即上臂 R1）！为满足最小负载电流，必须固定 R1=120Ω~200Ω 求下臂 R2（忽略约 50µA Iadj）。',
  },
  {
    id: 'generic-lm317',
    partNumber: 'LM317',
    brand: 'TI / ST / ON',
    kind: 'LDO',
    vfb: 1.25,
    fixedSide: 'R1',
    recommendedFixedOhms: 240,
    vinRange: '4.2~40V',
    ioutMax: '1.5A',
    note: '三端可调线性稳压器，Vref=1.25V 位于 OUT-ADJ（即上臂 R1）两端；典型固定 R1=240Ω（或 120Ω）求接地端 R2。',
  },
  {
    id: 'ti-tps793-adj',
    partNumber: 'TPS79301 (TPS793-ADJ)',
    brand: 'TI (德州仪器)',
    kind: 'LDO',
    vfb: 1.224,
    fixedSide: 'R2',
    recommendedFixedOhms: 30_100,
    vinRange: '2.7~5.5V',
    ioutMax: '200mA',
    note: '超低噪声高 PSRR 可调 LDO（精确基准 1.2246V）；手册推荐固定下分压 R2=30.1kΩ 求 R1。',
  },
  {
    id: 'ti-tps799-tlv702-adj',
    partNumber: 'TPS799-ADJ / TLV702-ADJ',
    brand: 'TI (德州仪器)',
    kind: 'LDO',
    vfb: 1.2,
    fixedSide: 'R2',
    recommendedFixedOhms: 30_100,
    vinRange: '2.7~6.5V',
    ioutMax: '200mA / 300mA',
    note: '低压差可调 LDO（TPS79901 精确基准 1.193V≈1.20V，要求 R2 ≤ 50kΩ）；注意 TPS7A05 / TPS7A20 / TLV755P / LP5907 常为固定电压尾缀，仅 -ADJ/-01 需外置分压。',
  },
  {
    id: 'ti-tlv700xx-tps7a94-adj',
    partNumber: 'TPS7A94 / TLV700xx-ADJ / TPS7A05-Note',
    brand: 'TI (德州仪器)',
    kind: 'LDO',
    vfb: 0.5,
    fixedSide: 'R2',
    recommendedFixedOhms: 12_100,
    vinRange: '1.7~5.7V',
    ioutMax: '200mA~1A',
    note: '超低基准可调 LDO（0.50V 档，如 TPS7A94 固定 R2=12.1kΩ）；选型提醒：TLV700xx / TPS7A05 / TLV755P / LP5907 多为内部固定分压型号，请核对尾缀是否为可调 FB 引脚版。',
  },
] as const

function isValidKind(value: unknown): value is BuckPresetKind {
  return value === 'Buck' || value === 'LDO' || value === 'Boost'
}

function sanitizeBuckPreset(raw: unknown): BuckPreset | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const obj = raw as Record<string, unknown>
  const id = typeof obj.id === 'string' ? obj.id.trim() : ''
  const partNumber = typeof obj.partNumber === 'string' ? obj.partNumber.trim() : ''
  const brand = typeof obj.brand === 'string' ? obj.brand.trim() : ''
  const kind = obj.kind
  const vfb = typeof obj.vfb === 'number' ? obj.vfb : Number(obj.vfb)
  const note = typeof obj.note === 'string' ? obj.note.trim() : ''

  if (!id || !partNumber || !isValidKind(kind) || !Number.isFinite(vfb) || vfb <= 0 || vfb > 30) {
    return null
  }

  const fixedSide = obj.fixedSide === 'R1' || obj.fixedSide === 'R2' ? obj.fixedSide : undefined
  const rawOhms =
    typeof obj.recommendedFixedOhms === 'number'
      ? obj.recommendedFixedOhms
      : obj.recommendedFixedOhms !== undefined
        ? Number(obj.recommendedFixedOhms)
        : undefined
  const recommendedFixedOhms =
    rawOhms !== undefined && Number.isFinite(rawOhms) && rawOhms > 0 ? rawOhms : undefined

  const vinRange =
    typeof obj.vinRange === 'string' && obj.vinRange.trim() ? obj.vinRange.trim() : undefined
  const ioutMax =
    typeof obj.ioutMax === 'string' && obj.ioutMax.trim() ? obj.ioutMax.trim() : undefined

  return {
    id,
    partNumber,
    brand: brand || '自建预设',
    kind,
    vfb,
    fixedSide,
    recommendedFixedOhms,
    vinRange,
    ioutMax,
    note: note || '用户录入常用芯片预设',
    custom: true,
  }
}

export function loadCustomBuckPresets(): BuckPreset[] {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) {
      return []
    }
    const storage = globalThis.localStorage
    if (!storage || typeof storage.getItem !== 'function') {
      return []
    }
    const raw = storage.getItem(CUSTOM_BUCK_PRESETS_STORAGE_KEY)
    if (!raw) {
      return []
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    const valid: BuckPreset[] = []
    const seen = new Set<string>()
    for (const item of parsed) {
      const sanitized = sanitizeBuckPreset(item)
      if (sanitized && !seen.has(sanitized.id)) {
        seen.add(sanitized.id)
        valid.push(sanitized)
      }
    }
    return valid
  } catch {
    return []
  }
}

export function saveCustomBuckPresets(list: readonly BuckPreset[]): void {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) {
      return
    }
    const storage = globalThis.localStorage
    if (!storage || typeof storage.setItem !== 'function') {
      return
    }
    const cleaned: BuckPreset[] = []
    const seen = new Set<string>()
    for (const item of list) {
      const sanitized = sanitizeBuckPreset(item)
      if (sanitized && !seen.has(sanitized.id)) {
        seen.add(sanitized.id)
        cleaned.push(sanitized)
      }
    }
    storage.setItem(CUSTOM_BUCK_PRESETS_STORAGE_KEY, JSON.stringify(cleaned))
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

export function addCustomBuckPreset(input: NewCustomBuckPresetInput): BuckPreset[] {
  const existing = loadCustomBuckPresets()
  const generatedId =
    input.id && input.id.trim()
      ? input.id.trim()
      : `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

  const candidate = sanitizeBuckPreset({
    ...input,
    id: generatedId,
    custom: true,
  })
  if (!candidate) {
    return existing
  }

  const next = [candidate, ...existing.filter(item => item.id !== candidate.id)]
  saveCustomBuckPresets(next)
  return next
}

export function removeCustomBuckPreset(id: string): BuckPreset[] {
  const existing = loadCustomBuckPresets()
  const next = existing.filter(item => item.id !== id)
  saveCustomBuckPresets(next)
  return next
}

export function getAllBuckPresets(customPresets?: readonly BuckPreset[]): BuckPreset[] {
  const custom = customPresets ?? loadCustomBuckPresets()
  return [...custom, ...BUILTIN_BUCK_PRESETS]
}

export function filterBuckPresets(
  presets: readonly BuckPreset[],
  query: string,
  vfbFilter?: number | null,
): BuckPreset[] {
  const trimmed = query.trim().toLowerCase()
  return presets.filter(preset => {
    if (typeof vfbFilter === 'number' && Number.isFinite(vfbFilter)) {
      if (Math.abs(preset.vfb - vfbFilter) > 0.006) {
        return false
      }
    }
    if (!trimmed) {
      return true
    }
    const vfbText = `${preset.vfb}v ${preset.vfb.toFixed(3)}v ${preset.vfb}`
    const haystack = [
      preset.partNumber,
      preset.brand,
      preset.kind,
      vfbText,
      preset.vinRange ?? '',
      preset.ioutMax ?? '',
      preset.note,
    ]
      .join(' ')
      .toLowerCase()
    return haystack.includes(trimmed)
  })
}
