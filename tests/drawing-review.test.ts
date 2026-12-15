import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { decodeSidecar, inkPath, strokeHitsSegment } from '../src/ink.ts'
import { emptyViewHistory, stepViewHistory } from '../src/reading.ts'
import type { ViewSnapshot } from '../src/reading.ts'
import { comparePixels, drawingReferences } from '../src/reviewDiff.ts'
import { parsePageRange, resolvePrintLandscape } from '../src/printDrawing.ts'
import { pixelSize } from '../src/reviewRaster.ts'
import { computeCalibrationFactor, formatRulerValue, measureRulerPoints } from '../src/ruler.ts'
import { appendChecklistItems, filterChecklistItems, formatUncheckedItems, normalizeChecklistItems, parseChecklistTokens } from '../src/checklist.ts'
import { DocumentSearchIndex } from '../src/search.ts'

test('diff preserves thin lines and distinguishes unchanged, removed, added and recolored pixels', async () => {
  const rgba = (...rgb: number[][]) => Uint8ClampedArray.from(rgb.flatMap(pixel => [...pixel, 255]))
  const black = [0, 0, 0], white = [255, 255, 255], red = [255, 0, 0], green = [0, 255, 0]
  const old = rgba(black, black, white, red, white)
  const next = rgba(black, white, black, green, [253, 253, 253])
  assert.equal(await comparePixels(old, next, false, new AbortController().signal), 3)
  assert.deepEqual(old, rgba([148, 148, 148], [208, 39, 59], [0, 125, 74], [151, 55, 182], [254, 254, 254]))
  const blue = rgba(white)
  await comparePixels(blue, rgba(black), true, new AbortController().signal)
  assert.deepEqual(blue, rgba([22, 91, 211]))
})

test('full-document reference list deduplicates, uses proved pad boundaries, and flags textless pages', () => {
  const pages = [
    { text: 'C1 C1 C103_L R2 PAUC7 PAUC8', segments: [], padReferenceBoundaries: [19] },
    { text: 'c1 u10a', segments: [] }, { text: '', segments: [] },
  ]
  const first = drawingReferences(pages)
  assert.deepEqual([...first.refs], [['C1', [1, 2]], ['R2', [1]], ['C7', [1]], ['U10A', [2]]])
  assert.equal(first.unavailable, 1)
})

test('net-only search never falls back to a longer name, including while pages are indexed', () => {
  const index = new DocumentSearchIndex(['BL_LED- BL_LED+_A BL_LED++'])
  assert.deepEqual(index.search('BL_LED+', false, true).matches, [])
  assert.equal(index.search('BL_LED+').matches.length, 2)
  index.append('ＢＬ_LED+ BL_LED+')
  assert.deepEqual(index.search('bl_led+', false, true).matches.map(hit => [hit.page, hit.start, hit.length]), [[2, 0, 7], [2, 8, 7]])
})

test('snapshot history moves anchors between stacks without using a different document', () => {
  const first: ViewSnapshot = { documentId: 'a', page: 2, scale: 3, rotation: 90, mode: 'continuous-scroll', x: 43, y: 17 }
  const next: ViewSnapshot = { ...first, page: 18, scale: 2, x: 150 }
  const moved = stepViewHistory({ ...emptyViewHistory, past: [first] }, next, -1)
  assert.deepEqual(moved?.target, first)
  assert.deepEqual(moved && stepViewHistory(moved.history, first, 1)?.target, next)
  assert.equal(stepViewHistory({ ...emptyViewHistory, past: [first] }, { ...next, documentId: 'b' }, -1), null)
})

test('sidecars reconstruct shapes from validated points instead of trusting serialized paths', () => {
  const strokes = [{ id: 'rect', shape: 'rect', page: 1, width: 2, color: '#cc0000', points: [[5, 5], [20, 30]], path: 'do not trust' }]
  const data = { schema: 1, sha256: 'same-pdf', strokes }
  const [rect] = decodeSidecar(JSON.stringify(data), 'same-pdf', 1)
  assert.equal(rect.path, inkPath('rect', [[5, 5], [20, 30]], 2))
  assert.ok(strokeHitsSegment(rect, [18, 30], [19, 30], 0))
  assert.throws(() => decodeSidecar(JSON.stringify(data), 'another-pdf', 1), /不匹配/)
  assert.throws(() => decodeSidecar(JSON.stringify({ ...data, strokes: [{ ...strokes[0], page: 2 }] }), 'same-pdf', 1), /无效/)
})

test('capture output honors 2x at normal size and limits pixel count and canvas side', () => {
  assert.deepEqual(pixelSize({ width: 189, height: 349 }, 2), { width: 378, height: 698 })
  for (const box of [{ width: 80000, height: 90000 }, { width: 1, height: 20000 }]) {
    const { width, height } = pixelSize(box, 2)
    assert.ok(width <= 8192 && height <= 8192 && width * height <= 6000000)
  }
})

test('project storage rejects ungranted references, serializes saves and keeps old metadata on write failure', async () => {
  const { createProjectStore, validateProjectPayload } = createRequire(import.meta.url)('../electron/review-projects.cjs')
  const directory = await mkdtemp(path.join(tmpdir(), 'drawing-project-test-'))
  try {
    const store = createProjectStore(directory)
    const sha256 = 'c'.repeat(64)
    const input = { id: null, name: 'Board A', revision: 0, bom: null,
      slots: [{ token: 'granted', sha256, view: null, strokes: [] }, null] }
    const pdf = path.join(directory, 'synthetic.pdf')
    assert.throws(() => validateProjectPayload(input, new Map()), /访问权限/)
    const valid = validateProjectPayload(input, new Map([['granted', { kind: 'pdf', path: pdf, sha256 }]]))
    const saved = await store.save(valid)
    const updates = await Promise.allSettled([store.save({ ...valid, ...saved, name: 'Board B' }), store.save({ ...valid, ...saved, name: 'Board C' })])
    assert.deepEqual(updates.map(item => item.status), ['fulfilled', 'rejected'])
    const metadata = path.join(directory, 'drawing-projects-v1.json')
    const before = await readFile(metadata, 'utf8')
    await assert.rejects(store.save({ ...valid, ...saved, revision: 2, name: 'a'.repeat(9500000) }), /存储上限/)
    assert.equal(await readFile(metadata, 'utf8'), before)
    const blocked = path.join(directory, 'blocked')
    await writeFile(blocked, 'file')
    await assert.rejects(mkdir(blocked, { recursive: true }))
    await assert.rejects(createProjectStore(blocked).save(valid))
  } finally { await rm(directory, { force: true, recursive: true }) }
})

test('removing a project persists only the remaining metadata and rejects stale saves', async () => {
  const { createProjectStore } = createRequire(import.meta.url)('../electron/review-projects.cjs')
  const directory = await mkdtemp(path.join(tmpdir(), 'drawing-project-delete-'))
  try {
    const pdf = path.join(directory, 'shared.pdf')
    await writeFile(pdf, 'synthetic PDF')
    const store = createProjectStore(directory)
    const payload = { id: null, revision: 0, name: 'Board', slots: [{ path: pdf, strokes: [], view: null }, null], bom: null }
    const removed = await store.save(payload)
    const kept = await store.save(payload)
    const deleting = store.remove(removed.id)
    const stale = assert.rejects(store.save({ ...payload, ...removed }), /其他窗口修改/)
    await deleting
    await stale
    const reopened = createProjectStore(directory)
    assert.deepEqual(await reopened.list(), [{ id: kept.id, name: kept.name }])
    await assert.rejects(reopened.remove(removed.id), /找不到/)
    assert.equal(await readFile(pdf, 'utf8'), 'synthetic PDF')
  } finally { await rm(directory, { force: true, recursive: true }) }
})

test('parsePageRange normalizes punctuation, deduplicates in order and rejects out-of-range or reversed ranges', () => {
  assert.deepEqual(parsePageRange(' 2，4～6, 4, 1 - 2 ', 8), { pages: [2, 4, 5, 6, 1] })
  assert.deepEqual(parsePageRange('1', 1), { pages: [1] })
  assert.match(parsePageRange('   ', 5).error ?? '', /请输入页码范围/)
  assert.match(parsePageRange('0, 2', 5).error ?? '', /1～5/)
  assert.match(parsePageRange('2-7', 5).error ?? '', /1～5/)
  assert.match(parsePageRange('5-2', 6).error ?? '', /不能大于结束页/)
  assert.match(parsePageRange('1,,3', 6).error ?? '', /格式无效/)
  assert.match(parsePageRange('p1-p2', 6).error ?? '', /格式无效/)

  assert.equal(resolvePrintLandscape('auto', { width: 1200, height: 800 }), true)
  assert.equal(resolvePrintLandscape('auto', { width: 600, height: 900 }), false)
  assert.equal(resolvePrintLandscape('landscape', { width: 600, height: 900 }), true)
  assert.equal(resolvePrintLandscape('portrait', { width: 1200, height: 800 }), false)
})

test('ruler converts PDF points to mm/mil accurately and validates scale calibration', () => {
  // 72 PDF points === 1 inch === 25.40 mm === 1000.0 mil
  const mm = measureRulerPoints([100, 100], [172, 100], 'mm', 1)
  assert.equal(formatRulerValue(mm.distance, 'mm'), '25.40 mm')
  assert.equal(formatRulerValue(mm.dx, 'mm'), '25.40 mm')
  assert.equal(formatRulerValue(mm.dy, 'mm'), '0.00 mm')

  const mil = measureRulerPoints([0, 0], [0, 72], 'mil', 1)
  assert.equal(formatRulerValue(mil.distance, 'mil'), '1000.0 mil')

  const cal = computeCalibrationFactor(72, '50.8', 'mm')
  assert.equal(cal.error, undefined)
  assert.ok(Math.abs(cal.factor - 2) < 1e-6)
  const scaled = measureRulerPoints([0, 0], [72, 0], 'mm', cal.factor)
  assert.equal(formatRulerValue(scaled.distance, 'mm'), '50.80 mm')

  assert.match(computeCalibrationFactor(0, '10', 'mm').error ?? '', /非零长度/)
  assert.match(computeCalibrationFactor(72, '-5', 'mm').error ?? '', /大于 0/)
})

test('checklist deduplicates tokens case-insensitively, filters progress and validates project payload', async () => {
  const tokens = parseChecklistTokens('R3501, C102，U4\n r3501 ; TP12')
  let seq = 0
  const { items, added } = appendChecklistItems([], tokens, () => `id_${++seq}`)
  assert.equal(added, 4)
  assert.deepEqual(items.map(i => i.label), ['R3501', 'C102', 'U4', 'TP12'])

  const toggled = items.map(i => (i.label === 'C102' ? { ...i, checked: true } : i))
  assert.deepEqual(filterChecklistItems(toggled, 'checked').map(i => i.label), ['C102'])
  assert.deepEqual(filterChecklistItems(toggled, 'unchecked').map(i => i.label), ['R3501', 'U4', 'TP12'])
  assert.equal(formatUncheckedItems(toggled), 'R3501\nU4\nTP12')
  assert.equal(normalizeChecklistItems([{ id: 'bad id!', label: 'R1', checked: 1 }, { id: 'x', label: 'r1', checked: false }]).length, 1)

  const { validateProjectPayload } = createRequire(import.meta.url)('../electron/review-projects.cjs')
  const sha256 = 'a'.repeat(64)
  const refs = new Map([['tok', { kind: 'pdf', path: path.resolve('board.pdf'), sha256 }]])
  const validated = validateProjectPayload({
    id: null,
    revision: 0,
    name: 'Bottom Mirror Check',
    bom: null,
    checklist: toggled,
    slots: [{
      token: 'tok',
      sha256,
      strokes: [],
      view: { page: 1, scale: 2, rotation: 0, mirror: true, mode: 'off', x: 120, y: 240 },
    }, null],
  }, refs)
  assert.equal(validated.slots[0].view.mirror, true)
  assert.equal(validated.checklist.length, 4)
  assert.equal(validated.checklist[1].checked, true)
})


