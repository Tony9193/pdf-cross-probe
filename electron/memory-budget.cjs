const fsPromises = require('node:fs/promises')

// Global optional raster-cache pools, in pixels (RGBA costs about 4 bytes/pixel).
const pools = [0, 24_000_000, 64_000_000]
function createMemoryPolicy() {
  let tier = 1, recovery = 0
  return ({ free, total }) => {
    if (!(Number.isFinite(free) && Number.isFinite(total) && total > 0 && free >= 0 && free <= total)) {
      throw new Error('Invalid system memory sample')
    }
    const ratio = free / total
    const desired = free < 768 * 1024 || ratio < 0.10 ? 0
      : free >= 4 * 1024 ** 2 && ratio >= 0.30 ? 2 : 1
    if (desired <= tier) { tier = desired; recovery = 0 }
    else if (free >= 1024 ** 2 && ratio >= 0.14 && ++recovery >= 3) { tier++; recovery = 0 }
    else if (free < 1024 ** 2 || ratio < 0.14) recovery = 0
    return pools[tier]
  }
}

function parseLinuxMeminfo(content) {
  if (typeof content !== 'string') return null
  const values = new Map()
  for (const line of content.split(/\r?\n/)) {
    const match = /^([A-Za-z_()]+):\s+(\d+)\s*kB\b/i.exec(line.trim())
    if (match) values.set(match[1], Number(match[2]))
  }
  const total = values.get('MemTotal')
  const available = values.get('MemAvailable') ?? (
    values.has('MemFree')
      ? (values.get('MemFree') ?? 0) + (values.get('Buffers') ?? 0) + (values.get('Cached') ?? 0)
      : undefined
  )
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(available) || available < 0) return null
  return { free: Math.min(total, available), total }
}

async function sampleSystemMemoryKB(platform = process.platform, deps = {}) {
  const getInfo = deps.getSystemMemoryInfo ?? (() => process.getSystemMemoryInfo?.())
  if (platform === 'win32') {
    const info = getInfo()
    return info && Number.isFinite(info.free) && Number.isFinite(info.total) ? { free: info.free, total: info.total } : null
  }
  if (platform === 'linux') {
    const readMeminfo = deps.readMeminfo ?? (() => fsPromises.readFile('/proc/meminfo', 'utf8'))
    try {
      const parsed = parseLinuxMeminfo(await readMeminfo())
      if (parsed) return parsed
    } catch {}
    const info = getInfo()
    return info && Number.isFinite(info.free) && Number.isFinite(info.total) ? { free: info.free, total: info.total } : null
  }
  return null
}

module.exports = { createMemoryPolicy, parseLinuxMeminfo, sampleSystemMemoryKB }
