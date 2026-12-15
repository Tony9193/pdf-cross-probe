const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')

const pdfLimit = 512 * 1024 * 1024
const bomLimit = 32 * 1024 * 1024
const metadataLimit = 9 * 1024 * 1024
const hashPattern = /^[a-f0-9]{64}$/
const isMissing = error => error?.code === 'ENOENT' || error?.code === 'ENOTDIR'
const extensions = { pdf: ['.pdf'], bom: ['.xlsx', '.xlsm', '.csv', '.tsv'] }

function checkPath(file, kind) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !extensions[kind]?.includes(path.extname(file).toLowerCase())) {
    throw new Error(kind === 'pdf' ? '请选择 PDF 文件' : '请选择 XLSX、XLSM、CSV 或 TSV 文件')
  }
  return file
}

async function readReference(file, kind, checkPdf) {
  checkPath(file, kind)
  let checkedSize
  if (kind === 'pdf') {
    const check = await checkPdf(file)
    if (!check.ok) throw new Error(check.error)
    checkedSize = check.size
  }
  const handle = await fs.open(file, 'r')
  try {
    const stat = await handle.stat()
    const limit = kind === 'pdf' ? pdfLimit : bomLimit
    if (!stat.isFile() || stat.size < 1 || stat.size > limit) throw new Error('工程文件类型或大小超限')
    if (checkedSize !== undefined && checkedSize !== stat.size) throw new Error('读取时文件发生变化')
    const body = Buffer.allocUnsafe(stat.size)
    let offset = 0
    while (offset < body.length) {
      const { bytesRead } = await handle.read(body, offset, body.length - offset, offset)
      if (!bytesRead) throw new Error('读取时文件发生变化')
      offset += bytesRead
    }
    if ((await handle.stat()).size !== body.length) throw new Error('读取时文件发生变化')
    return { bytes: new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
      sha256: createHash('sha256').update(body).digest('hex'), name: path.basename(file) }
  } finally { await handle.close() }
}

function createProjectStore(directory) {
  const listPath = path.join(directory, 'drawing-projects-v1.json')
  let queue = Promise.resolve()
  function transact(action) {
    const work = queue.then(action)
    queue = work.then(() => undefined, () => undefined)
    return work
  }
  async function read() {
    try {
      const stat = await fs.stat(listPath)
      if (!stat.isFile() || stat.size > 48 * 1024 * 1024) throw new Error('工程列表超出存储上限')
      const value = JSON.parse(await fs.readFile(listPath, 'utf8'))
      if (value.schema !== 1 || !Array.isArray(value.projects)) throw new Error('工程列表格式不受支持')
      return value.projects
    } catch (error) { if (isMissing(error)) return []; throw error }
  }
  async function commit(projects) {
    const body = JSON.stringify({ schema: 1, projects })
    if (Buffer.byteLength(body) > 48 * 1024 * 1024) throw new Error('工程列表超出存储上限')
    await fs.mkdir(directory, { recursive: true })
    const temp = path.join(directory, `drawing-projects-${randomUUID()}.tmp`)
    try {
      await fs.writeFile(temp, body, { flag: 'wx', mode: 0o600, flush: true })
      await fs.rename(temp, listPath)
    } catch (error) {
      await fs.unlink(temp).catch(cleanup => { if (!isMissing(cleanup)) console.warn('Could not remove the project temp file') })
      throw error
    }
  }
  return {
    list: () => transact(async () => (await read()).map(({ id, name }) => ({ id, name }))),
    get: id => transact(async () => {
      const value = (await read()).find(item => item.id === id)
      if (!value) throw new Error('找不到此工程')
      return value
    }),
    remove: id => transact(async () => {
      const projects = await read()
      const index = projects.findIndex(item => item.id === id)
      if (index < 0) throw new Error('找不到此工程')
      projects.splice(index, 1)
      await commit(projects)
    }),
    save: ({ id, revision, name, slots, bom, checklist }) => transact(async () => {
      const projects = await read()
      const index = id ? projects.findIndex(item => item.id === id) : -1
      if (id && (index < 0 || projects[index].revision !== revision)) throw new Error('工程已在其他窗口修改，请重新打开')
      if (!id && projects.length >= 100) throw new Error('已达到 100 个工程的上限')
      const value = {
        id: id || randomUUID(),
        revision: revision + 1,
        name,
        slots,
        bom,
        ...(Array.isArray(checklist) && checklist.length ? { checklist } : {}),
      }
      if (Buffer.byteLength(JSON.stringify(value)) > metadataLimit) throw new Error('工程批注超出存储上限')
      if (index < 0) projects.push(value)
      else projects[index] = value
      await commit(projects)
      return { id: value.id, revision: value.revision, name }
    }),
  }
}

function validateProjectPayload(raw, references) {
  if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 80 ||
    !Number.isSafeInteger(raw.revision) || raw.revision < 0 || !Array.isArray(raw.slots) || raw.slots.length !== 2 ||
    (raw.id !== null && (typeof raw.id !== 'string' || !/^[0-9a-f-]{36}$/.test(raw.id)))) throw new Error('工程名称或内容无效')
  const verifiedRef = (token, kind) => {
    const ref = typeof token === 'string' && references.get(token)
    if (!ref || ref.kind !== kind) throw new Error('请重新选择工程文件以获取访问权限')
    return ref
  }
  const slots = raw.slots.map(slot => {
    if (slot === null) return null
    if (!slot || typeof slot.sha256 !== 'string' || !hashPattern.test(slot.sha256) || !Array.isArray(slot.strokes) ||
      slot.strokes.length > 4000 || Buffer.byteLength(JSON.stringify(slot.strokes)) > 4 * 1024 * 1024) throw new Error('工程图纸或批注内容无效')
    const ref = verifiedRef(slot.token, 'pdf')
    if (ref.sha256 !== slot.sha256) throw new Error('工程文件与当前图纸内容不匹配')
    const v = slot.view
    if (v !== null && (!v || !Number.isSafeInteger(v.page) || v.page < 1 ||
      ![v.scale, v.x, v.y, v.unscaledY ?? 0].every(Number.isFinite) || v.scale < 0.1 || v.scale > 32 ||
      ![0, 90, 180, 270].includes(v.rotation) || !['off', 'continuous-scroll', 'wheel-page'].includes(v.mode) ||
      (v.mirror !== undefined && typeof v.mirror !== 'boolean'))) {
      throw new Error('工程查看位置无效')
    }
    const strokes = slot.strokes.map(stroke => {
      if (!stroke || typeof stroke !== 'object' || !Array.isArray(stroke.points) || stroke.points.length > 16000 ||
        !stroke.points.every(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite))) throw new Error('批注坐标无效')
      const { id, page, color, width, shape, text, points } = stroke
      if (typeof id !== 'string' || id.length > 80 || !Number.isSafeInteger(page) || page < 1 ||
        typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color) || !Number.isFinite(width) || width < 0.25 || width > 32 ||
        (shape !== undefined && !['pen', 'rect', 'arrow', 'highlight', 'note'].includes(shape)) ||
        (text !== undefined && (typeof text !== 'string' || text.length > 160))) throw new Error('批注格式无效')
      return { id, page, color, width, shape, text, points }
    })
    return { path: ref.path, sha256: ref.sha256, strokes, view: v ? {
      page: v.page, scale: v.scale, rotation: v.rotation, mode: v.mode, x: v.x, y: v.y, unscaledY: v.unscaledY,
      ...(v.mirror ? { mirror: true } : {}),
    } : null }
  })
  const bomRef = raw.bom === null ? null : verifiedRef(raw.bom, 'bom')
  let checklist = []
  if (raw.checklist !== undefined) {
    if (!Array.isArray(raw.checklist) || raw.checklist.length > 2000) throw new Error('工程打勾清单数量或格式无效')
    const seenIds = new Set()
    checklist = raw.checklist.map(item => {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(item.id) || seenIds.has(item.id) ||
        typeof item.label !== 'string' || !item.label.trim() || item.label.trim().length > 80 || /[\r\n]/.test(item.label) ||
        typeof item.checked !== 'boolean') {
        throw new Error('工程打勾清单内容无效')
      }
      seenIds.add(item.id)
      return { id: item.id, label: item.label.trim(), checked: item.checked }
    })
  }
  if (slots.every(slot => slot === null)) throw new Error('至少打开一份 PDF 后才能保存工程')
  return {
    id: raw.id,
    revision: raw.revision,
    name: raw.name.trim(),
    slots,
    bom: bomRef ? { path: bomRef.path, sha256: bomRef.sha256 } : null,
    checklist,
  }
}

module.exports = { createProjectStore, validateProjectPayload, readReference, checkPath }
