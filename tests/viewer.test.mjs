import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { mkdirSync, readFileSync } from 'node:fs'
import { createServer, preview } from 'vite'
import { chromium } from 'playwright-core'
import { beginText, degrees, endText, moveText, PDFDocument, PDFHexString, PDFName, PDFString, popGraphicsState, pushGraphicsState,
  setFontAndSize, setTextRenderingMode, showText, StandardFonts, TextRenderingMode } from 'pdf-lib'
import { encryptedPdf } from './encrypted-fixture.mjs'

let server, browser, context, page, url
let fixture, replacement
let errors = []
const modKey = process.platform === 'darwin' ? 'Meta' : 'Control'

async function launchTestBrowser() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, headless: true })
  }
  const channels = process.platform === 'win32'
    ? ['msedge', 'chrome', 'chromium']
    : ['chrome', 'msedge', 'chromium']
  for (const channel of channels) {
    try {
      return await chromium.launch({ channel, headless: true })
    } catch {}
  }
  return chromium.launch({ headless: true })
}

async function makePdf(ground = true) {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const alternate = await pdf.embedFont(StandardFonts.HelveticaBold)
  const first = pdf.addPage([640, 800])
  first.drawText('R', { x: 80, y: 600, size: 14, font })
  first.drawText('3501', { x: 80 + font.widthOfTextAtSize('R', 14), y: 600, size: 14, font: alternate })
  first.drawText(ground ? 'VDD GND' : 'CHANGE_A', { x: 80, y: 530, size: 14, font })
  first.drawText('VDD_IO', { x: 80, y: 470, size: 14, font })
  if (ground) {
    for (const [left, top] of [[80, 700], [280, 400], [480, 200]]) first.drawText('GND', { x: left, y: top, size: 14, font })
  }
  const second = pdf.addPage([640, 800])
  second.drawText(ground ? 'GND' : 'CHANGE_A', { x: 200, y: 400, size: 14, font })
  return Buffer.from(await pdf.save())
}

function rc4(key, input) {
  const state = Uint8Array.from({ length: 256 }, (_, index) => index)
  let j = 0
  for (let i = 0; i < 256; i++) {
    j = (j + state[i] + key[i % key.length]) & 0xff
    ;[state[i], state[j]] = [state[j], state[i]]
  }
  const output = new Uint8Array(input.length)
  let a = 0, b = 0
  for (let i = 0; i < input.length; i++) {
    a = (a + 1) & 0xff
    b = (b + state[a]) & 0xff
    ;[state[a], state[b]] = [state[b], state[a]]
    output[i] = input[i] ^ state[(state[a] + state[b]) & 0xff]
  }
  return Buffer.from(output)
}

async function makeEncryptedPdf(userCode = '1234', ownerCode = '5678') {
  const loaded = await PDFDocument.load(await makePdf(), { updateMetadata: false })
  const padding = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex')
  const pad = value => Buffer.concat([Buffer.from(value, 'latin1'), padding]).subarray(0, 32)
  const fileId = Buffer.alloc(16, 7)
  const ownerKey = createHash('md5').update(pad(ownerCode)).digest().subarray(0, 5)
  const O = rc4(ownerKey, pad(userCode))
  const flags = Buffer.from([0xfc, 0xff, 0xff, 0xff])
  const encryptionKey = createHash('md5').update(Buffer.concat([pad(userCode), O, flags, fileId])).digest().subarray(0, 5)
  const U = rc4(encryptionKey, padding)
  for (const [ref, object] of loaded.context.enumerateIndirectObjects()) {
    if (object.contents instanceof Uint8Array) {
      const suffix = Buffer.from([ref.objectNumber & 0xff, (ref.objectNumber >> 8) & 0xff, (ref.objectNumber >> 16) & 0xff, ref.generationNumber & 0xff, (ref.generationNumber >> 8) & 0xff])
      const streamKey = createHash('md5').update(Buffer.concat([encryptionKey, suffix])).digest().subarray(0, 10)
      object.contents = rc4(streamKey, object.contents)
    }
  }
  delete loaded.context.trailerInfo.Info
  loaded.context.trailerInfo.ID = loaded.context.obj([PDFHexString.of(fileId.toString('hex')), PDFHexString.of(fileId.toString('hex'))])
  loaded.context.trailerInfo.Encrypt = loaded.context.register(loaded.context.obj({
    Filter: 'Standard', V: 1, R: 2, Length: 40, P: -4,
    O: PDFHexString.of(O.toString('hex')), U: PDFHexString.of(U.toString('hex')),
  }))
  return Buffer.from(await loaded.save({ useObjectStreams: false }))
}

async function upload(target, slot, buffer = fixture, name = `drawing ${slot}.pdf`) {
  await target.locator(`[data-slot="${slot}"] input[type=file]`).setInputFiles({ name, mimeType: 'application/pdf', buffer })
  await target.locator(`[data-slot="${slot}"] .pane-status`).filter({ hasText: /文字索引完成/ }).waitFor({ timeout: 30000 })
}

async function addTerm(target, text) {
  await target.getByRole('textbox', { name: '关键词', exact: true }).fill(text)
  await target.getByRole('button', { name: '追加高亮', exact: true }).click()
}

async function clickViewMenu(target, itemName) {
  await target.getByRole('button', { name: '视图与窗口', exact: true }).click()
  await target.getByRole('menu', { name: '视图与窗口菜单' }).getByRole('menuitem', { name: itemName }).click()
}

async function openPaneSubmenu(paneLocator) {
  const isOpen = await paneLocator.locator('details.drawing-actions').evaluate(el => el.hasAttribute('open'))
  if (!isOpen) await paneLocator.getByTitle('批注与截图', { exact: true }).click()
}

async function togglePaneContinuous(paneLocator) {
  await openPaneSubmenu(paneLocator)
  await paneLocator.getByRole('button', { name: /连续阅读/ }).click()
}

async function setPaneTolerance(paneLocator, checked) {
  await openPaneSubmenu(paneLocator)
  const cb = paneLocator.getByLabel('强制容错', { exact: true })
  if (checked) await cb.check()
  else await cb.uncheck()
  await paneLocator.locator('details.drawing-actions').evaluate(el => el.removeAttribute('open'))
}

function termResult(target, term = 'GND') {
  return target.locator('.term-result').filter({ has: target.locator('.term-name', { hasText: new RegExp(`^${term}$`) }) })
}

before(async () => {
  fixture = await makePdf()
  replacement = await makePdf(false)
  if (process.env.PDF_TEST_MOTION === '1' && process.env.PDF_MOTION_BUILD) {
    server = await preview({ build: { outDir: process.env.PDF_MOTION_BUILD }, preview: { host: '127.0.0.1', port: 0 } })
  } else {
    server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/release/**', '**/artifacts/**'] } } })
    await server.listen()
  }
  url = server.resolvedUrls.local[0]
  browser = await launchTestBrowser()
  mkdirSync('artifacts', { recursive: true })
})

beforeEach(async () => {
  errors = []
  context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  await context.addInitScript(() => {
    const OriginalWorker = window.Worker
    window.workerCounts = { created: 0, terminated: 0 }
    const terminated = new WeakSet()
    window.Worker = class extends OriginalWorker {
      constructor(...args) { super(...args); window.workerCounts.created++ }
      terminate() {
        if (!terminated.has(this)) { terminated.add(this); window.workerCounts.terminated++ }
        return super.terminate()
      }
    }
  })
  context.on('page', target => target.on('pageerror', error => errors.push(error.message)))
  page = await context.newPage()
  await page.goto(url)
  await upload(page, 0)
  await upload(page, 1)
})

afterEach(async () => {
  await context?.close()
  assert.deepEqual(errors, [])
})

after(async () => { await browser?.close(); await server?.close() })

test('review: page directory, net result and history restore high-zoom anchor', { timeout: 60000 }, async () => {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica)
  const first = pdf.addPage([960, 1000]), second = pdf.addPage([960, 1000])
  first.drawText('BL_LED+_A BL_LED-', { font, x: 120, y: 750, size: 20 })
  second.drawText('BL_LED+ BL_LED+', { font, x: 170, y: 710, size: 20 })
  const root = pdf.context.nextRef(), node = pdf.context.nextRef()
  pdf.context.assign(root, pdf.context.obj({ Type: 'Outlines', First: node, Last: node, Count: 1 }))
  pdf.context.assign(node, pdf.context.obj({ Title: PDFString.of('Backlight'), Parent: root, Dest: [second.ref, 'Fit'] }))
  pdf.catalog.set(PDFName.of('Outlines'), root)
  await upload(page, 0, Buffer.from(await pdf.save()))
  const pane = page.locator('[data-slot="0"]'), scroller = pane.locator('.pdf-scroll')
  await pane.getByTitle('顺时针旋转 90°').click()
  const zoom = pane.getByRole('spinbutton', { name: '文档 A 缩放百分比' })
  await zoom.fill('240')
  await zoom.press('Enter')
  await pane.locator('.textLayer span').filter({ hasText: 'BL_LED+_A' }).waitFor()
  await scroller.evaluate(el => el.scrollTo(720, 655))
  const before = await scroller.evaluate(el => [el.scrollLeft, el.scrollTop])
  await page.getByRole('button', { name: '网络', exact: true }).click()
  await page.getByRole('textbox', { name: '完整网名' }).fill('BL_LED+')
  await page.getByRole('button', { name: '追踪完整网名' }).click()
  await page.getByRole('button', { name: /2 · Backlight · 2 处/ }).click()
  await pane.locator('.current-hit[data-term="BL_LED+"]').waitFor()
  await page.keyboard.press('Alt+ArrowLeft')
  await page.waitForFunction(() => document.querySelector('[data-slot="0"] .paper')?.dataset.page === '1')
  const after = await scroller.evaluate(el => [el.scrollLeft, el.scrollTop])
  for (const [index, value] of before.entries()) assert.ok(Math.abs(after[index] - value) <= 2, `${before} != ${after}`)
  assert.equal(await zoom.inputValue(), '240')
  assert.equal(await pane.getAttribute('data-rotation'), '90')
  await page.getByRole('button', { name: '目录', exact: true }).click()
  await page.getByRole('button', { name: 'Backlight' }).click()
  await page.waitForFunction(() => document.querySelector('[data-slot="0"] .paper')?.dataset.page === '2')
  await page.getByRole('button', { name: '缩略图', exact: true }).click()
  await page.locator('.review-thumbnail canvas').first().waitFor()
})

test('review: revision diff includes changes beyond old sheet and aligns a shifted sheet', { timeout: 60000 }, async () => {
  async function drawing(newer) {
    const pdf = await PDFDocument.create()
    const sheet = pdf.addPage([newer ? 390 : 300, 260])
    sheet.drawRectangle({ x: newer ? 60 : 50, y: 100, width: 20, height: 20 })
    sheet.drawText(newer ? 'C8' : 'C7', { x: 80, y: 180, size: 13, font: await pdf.embedFont(StandardFonts.Helvetica) })
    if (newer) sheet.drawRectangle({ x: 340, y: 100, width: 10, height: 10 })
    return Buffer.from(await pdf.save())
  }
  await upload(page, 0, await drawing(false), 'Rev A.pdf')
  await upload(page, 1, await drawing(true), 'Rev B.pdf')
  await page.getByRole('button', { name: '版本对比', exact: true }).click()
  const compare = page.getByRole('dialog', { name: '版本对比' })
  await compare.getByText(/整页 780 × 520/).waitFor()
  const sample = (x, y) => compare.locator('canvas').evaluate((canvas, [px, py]) =>
    Array.from(canvas.getContext('2d').getImageData(px, py, 1, 1).data), [x, y])
  assert.deepEqual(await sample(110, 300), [208, 39, 59, 255])
  assert.deepEqual(await sample(690, 310), [0, 125, 74, 255])
  await compare.getByLabel('B 横移').fill('-10')
  await compare.getByText(/整页 780 × 520/).waitFor()
  assert.deepEqual(await sample(130, 300), [148, 148, 148, 255])
  await compare.getByText('C8 · 第 1 页', { exact: true }).waitFor()
  await compare.getByText('C7 · 第 1 页', { exact: true }).waitFor()
})

test('review: shape annotations round trip and capture selected area at 2x without a real clipboard', { timeout: 90000 }, async () => {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { write: async ([item]) => {
      window.capturedPng = await item.getType('image/png')
      throw new DOMException('Denied by fixture', 'NotAllowedError')
    } } })
  })
  const pane = page.locator('[data-slot="0"]')
  await page.getByRole('button', { name: '临时画笔', exact: true }).click()
  await page.getByRole('combobox', { name: '批注形状' }).selectOption('rect')
  const layer = pane.locator('.ink-layer')
  const at = await layer.boundingBox()
  assert.ok(at)
  await page.mouse.move(at.x + 35, at.y + 35)
  await page.mouse.down()
  await page.mouse.move(at.x + 105, at.y + 100)
  await page.mouse.up()
  const stroke = layer.locator('[data-stroke]')
  await stroke.waitFor()
  const original = await stroke.getAttribute('d')
  await page.getByRole('button', { name: '退出画笔', exact: true }).click()
  const sheet = await pane.locator('.paper').boundingBox()
  assert.ok(sheet)
  await pane.getByTitle('批注与截图', { exact: true }).click()
  await pane.getByRole('button', { name: '框选并复制' }).click()
  await pane.locator('.capture-selector').waitFor({ timeout: 5000 })
  const onScreen = await stroke.boundingBox()
  assert.ok(onScreen)
  const target = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.className, { x: sheet.x + 18, y: sheet.y + 18 })
  assert.equal(target, 'capture-selector')
  await page.mouse.move(sheet.x + 18, sheet.y + 18); await page.mouse.down()
  await page.mouse.move(sheet.x + 138, sheet.y + 128); await page.mouse.up()
  await pane.locator('.capture-status button').waitFor({ timeout: 9000 }).catch(async error => {
    throw new Error(`${error.message}\nActual capture status: ${await pane.locator('.capture-status').allTextContents()}`)
  })
  assert.match(await pane.locator('.capture-status').innerText(), /无法写入剪贴板，可另存 PNG · 240 × 220/)
  const png = await page.evaluate(async () => {
    const bitmap = await createImageBitmap(window.capturedPng)
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, 0, 0)
    const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height)
    let firstRed = null
    for (let i = 0; i < pixels.data.length; i += 4) {
      if (pixels.data[i] === 227 && pixels.data[i + 1] === 60 && pixels.data[i + 2] === 65) {
        firstRed = [(i / 4) % bitmap.width, Math.floor(i / 4 / bitmap.width)]
        break
      }
    }
    return { width: bitmap.width, height: bitmap.height, firstRed }
  })
  assert.equal(png.width, 240)
  assert.equal(png.height, 220)
  const expected = [2 * (onScreen.x - sheet.x - 18), 2 * (onScreen.y - sheet.y - 18)]
  assert.ok(png.firstRed && png.firstRed.every((value, index) => Math.abs(value - expected[index]) <= 3), JSON.stringify({ png, expected }))
  await openPaneSubmenu(pane)
  const [download] = await Promise.all([page.waitForEvent('download'), pane.getByRole('button', { name: '导出批注 JSON' }).click()])
  const saved = await download.path()
  assert.ok(saved)
  const savedBytes = readFileSync(saved)
  const sidecar = JSON.parse(savedBytes.toString())
  assert.equal(sidecar.sha256, createHash('sha256').update(fixture).digest('hex'))
  assert.equal(sidecar.strokes[0].shape, 'rect')
  page.once('dialog', dialog => dialog.accept())
  await upload(page, 0, fixture, 'Reopened.pdf')
  await pane.getByText('Reopened.pdf', { exact: true }).waitFor()
  await pane.locator('.pane-status').filter({ hasText: /文字索引完成/ }).waitFor()
  await page.locator('input[accept=".json,application/json"]').setInputFiles({ name: 'annotations.json', mimeType: 'application/json', buffer: savedBytes })
  await layer.locator('[data-stroke]').waitFor({ timeout: 8000 }).catch(async error => {
    throw new Error(`${error.message}\nActual import alerts: ${await page.getByRole('alert').allTextContents()}`)
  })
  assert.equal(await layer.locator('[data-stroke]').getAttribute('d'), original)
})

test('review: unequal splits keep both toolbars and drawing tops aligned without overflow', { timeout: 90000 }, async () => {
  const narrow = page.locator('[data-slot="1"]'), wide = page.locator('[data-slot="0"]')
  const divider = page.getByRole('separator', { name: '调整文档面板大小' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1460, height: 900 })
  await page.getByRole('button', { name: '收起搜索栏' }).click()
  await page.waitForFunction(() => document.querySelector('.search-sidebar').getBoundingClientRect().width === 0)
  const more = slot => page.getByRole('button', { name: `文档 ${slot} 更多工具` })
  async function verifyAligned() {
    const geometry = await page.locator('.pdf-pane').evaluateAll(panes => panes.map(pane => {
      const toolbar = pane.querySelector('.pane-toolbar'), drawing = pane.querySelector('.pdf-scroll')
      const bounds = toolbar.getBoundingClientRect()
      const controls = [...toolbar.children].flatMap(child => getComputedStyle(child).display === 'contents' ? [...child.children] : [child])
      return {
        height: bounds.height, drawingTop: drawing.getBoundingClientRect().top,
        fits: controls.filter(el => el.getClientRects().length).every(el => {
          const rect = el.getBoundingClientRect()
          return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1 &&
            rect.top >= bounds.top && rect.bottom <= bounds.bottom
        }),
      }
    }))
    assert.equal(geometry.length, 2)
    assert.ok(geometry.every(bar => bar.fits && bar.height === geometry[0].height && bar.height <= 41 &&
      bar.drawingTop === geometry[0].drawingTop), JSON.stringify(geometry))
  }
  await divider.focus(); await page.keyboard.press('Home')
  for (; Number(await divider.getAttribute('aria-valuenow')) < 85; await page.keyboard.press('ArrowRight')) await verifyAligned()
  const button = more('B')
  await button.waitFor()
  assert.equal(await more('A').count(), 0)
  const scroll = narrow.locator('.pdf-scroll')
  const height = await scroll.evaluate(el => el.clientHeight)
  assert.equal(await narrow.getByTitle('顺时针旋转 90°').isVisible(), false)
  await button.click()
  await narrow.getByTitle('顺时针旋转 90°').click()
  assert.equal(await narrow.getAttribute('data-rotation'), '90')
  assert.equal(await scroll.evaluate(el => el.clientHeight), height)
  await page.keyboard.press('Escape')
  assert.equal(await button.getAttribute('aria-expanded'), 'false')
  await divider.focus(); await page.keyboard.press('ArrowLeft')
  await divider.dblclick()
  await narrow.getByTitle('顺时针旋转 90°').waitFor()
  assert.equal(await button.count(), 0)
  await narrow.getByRole('button', { name: '关闭文档 B' }).click()
  await verifyAligned()
  await wide.getByRole('button', { name: '关闭文档 A' }).click()
  await divider.focus()
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowLeft')
  await more('A').waitFor()
  assert.equal(await more('B').count(), 0)
  await verifyAligned()
})

test('slow and failed page text do not block crisp graphics or shift search page numbers', { timeout: 60000 }, async () => {
  await page.evaluate(async bytes => {
    const dependency = performance.getEntriesByType('resource').find(entry => new URL(entry.name).pathname.endsWith('/pdfjs-dist.js'))
    const { getDocument } = await import(dependency.name)
    const task = getDocument({ data: new Uint8Array(bytes) })
    const probe = await task.promise
    const prototype = Object.getPrototypeOf(probe)
    await task.destroy()
    const original = prototype.getPage, patched = new WeakSet()
    const gate = new Promise(resolve => { window.releasePageText = resolve })
    const lateGate = new Promise(resolve => { window.releaseLatePage = resolve })
    prototype.getPage = async function (number) {
      const pdfPage = await original.call(this, number)
      if (!patched.has(pdfPage)) {
        patched.add(pdfPage)
        const getText = pdfPage.getTextContent.bind(pdfPage)
        pdfPage.getTextContent = async options => {
          if (number === 1) await gate
          if (number === 2) throw new Error('test: this page cannot extract text')
          if (number === 4) await lateGate
          return getText(options)
        }
      }
      return pdfPage
    }
  }, [...fixture])
  const document = await PDFDocument.create()
  const font = await document.embedFont(StandardFonts.Helvetica)
  for (const [index, label] of ['GND', 'BADPAGE', 'TAILMATCH', 'LATEMATCH'].entries()) {
    document.addPage([640, 800]).drawText(label, { x: 80, y: 680, size: 20 + index, font })
  }
  const pane = page.locator('[data-slot="0"]')
  await pane.locator('input[type=file]').setInputFiles({ name: 'isolated-page.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) })
  await pane.locator('.paper[data-render-phase="preview"]').waitFor()
  const zoomInput = pane.locator('.zoom-value')
  await zoomInput.click()
  await page.keyboard.press(`${modKey}+A`)
  await page.keyboard.type('400')
  await pane.locator('.paper[data-render-phase="preview"] .detail-canvas[data-scale="4"]').waitFor()
  await pane.locator('.paper').evaluate(element => {
    window.canvasCopies = 0
    window.copyObserver = new MutationObserver(records => { window.canvasCopies += records.length })
    for (const canvas of element.querySelectorAll('canvas')) {
      window.copyObserver.observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] })
    }
  })
  await page.evaluate(() => window.releasePageText())
  await pane.locator('.paper[data-render-phase="ready"] .textLayer span', { hasText: 'GND' }).waitFor()
  assert.equal(await page.evaluate(() => { window.copyObserver.disconnect(); return window.canvasCopies }), 0)
  await pane.locator('.pane-status', { hasText: '索引中 3/4' }).waitFor()
  await addTerm(page, 'GND')
  await page.waitForFunction(() => document.querySelector('[data-position="0:GND"]')?.textContent === '1 / 1')
  await addTerm(page, 'LATEMATCH')
  assert.equal(await page.locator('[data-position="0:LATEMATCH"]').count(), 0)
  await page.evaluate(() => window.releaseLatePage())
  await pane.locator('.pane-status', { hasText: '1 页无法提取文字' }).waitFor()
  await page.waitForFunction(() => document.querySelector('[data-position="0:LATEMATCH"]')?.textContent === '1 / 1')
  await pane.locator('.paper[data-rendered-page="4"]').waitFor()
  await addTerm(page, 'TAILMATCH')
  await termResult(page, 'TAILMATCH').getByRole('button', { name: /p\.3/ }).waitFor()
  await addTerm(page, 'MISSING_REF')
  await termResult(page, 'MISSING_REF').getByText('未命中 · 1 页无文字', { exact: true }).waitFor()
  await pane.getByRole('spinbutton', { name: '文档 A 页码', exact: true }).fill('2')
  await pane.locator('.paper[data-rendered-page="2"][data-render-phase="ready"]').waitFor()
  await pane.getByRole('alert').filter({ hasText: '第 2 页无法提取文字' }).waitFor()
  assert.equal(await pane.locator('.paper .base-canvas').evaluate(canvas => canvas.getContext('2d').getImageData(80, 110, 180, 15).data.some(value => value < 32)), true)
})

test('linked search sends page deltas and resynchronizes after a dropped batch', { timeout: 60000 }, async () => {
  const popup = page.waitForEvent('popup')
  await clickViewMenu(page, '双屏窗口')
  const secondary = await popup
  await secondary.locator('[data-slot="1"] .pane-status', { hasText: '文字索引完成' }).waitFor()
  await page.evaluate(() => {
    const post = BroadcastChannel.prototype.postMessage
    window.indexMessages = []
    let dropped = false
    BroadcastChannel.prototype.postMessage = function (message) {
      if (message.type === 'left-delta') {
        window.indexMessages.push({ type: message.type, from: message.delta.from, count: message.delta.pages.length })
        if (!dropped) { dropped = true; return }
      } else if (message.type === 'left-index') {
        window.indexMessages.push({ type: message.type, count: message.left?.texts.length })
      }
      return post.call(this, message)
    }
  })
  const document = await PDFDocument.create()
  const font = await document.embedFont(StandardFonts.Helvetica)
  for (let n = 0; n < 7; n++) document.addPage().drawText('DELTA42', { x: 90, y: 680, font, size: 20 })
  await upload(page, 0, Buffer.from(await document.save()), 'index-delta.pdf')
  await addTerm(secondary, 'DELTA42')
  const match = termResult(secondary, 'DELTA42').locator('.document-result').first()
  await match.getByText('7 处', { exact: true }).waitFor()
  await match.getByRole('button', { name: /p\.7/ }).click()
  await page.waitForFunction(() => document.querySelector('[data-slot="0"] .paper')?.dataset.renderedPage === '7')
  const messages = await page.evaluate(() => window.indexMessages)
  assert.deepEqual(messages.filter(message => message.type === 'left-delta').map(({ from, count }) => [from, count]), [[0, 3], [3, 3], [6, 1]])
  assert.ok(messages.filter(message => message.type === 'left-index' && message.count > 0).length >= 1)
  await secondary.close()
})

test('subpixel rotated CAD text stays aligned at high zoom', { timeout: 60000 }, async () => {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Courier)
  const drawing = pdf.addPage([80, 80])
  drawing.drawText('C3422', { x: 30, y: 35, size: 0.79, font, rotate: degrees(90) })
  drawing.drawText('C3428', { x: 35, y: 30, size: 0.79, font })
  await upload(page, 1, Buffer.from(await pdf.save()), 'small rotated CAD.pdf')
  await page.getByRole('spinbutton', { name: '文档 B 缩放百分比', exact: true }).fill('3200')
  await addTerm(page, 'C3422\nC3428')
  await page.waitForFunction(() => document.querySelector('[data-slot="1"] .detail-canvas').dataset.scale === '32')
  const errors = await page.locator('[data-slot="1"] .textLayer span').evaluateAll(spans =>
    spans.filter(span => /^C342[28]$/.test(span.textContent)).map(span => {
      const paper = span.closest('.paper').getBoundingClientRect()
      const hit = [...span.closest('.paper').querySelectorAll('.hit-rectangle')].find(element => element.dataset.term === span.textContent)
      const box = span.getBoundingClientRect()
      const scale = Number(span.closest('.pdf-pane').querySelector('.zoom-value').value) / 100
      return { x: Math.abs(box.x - paper.x - parseFloat(hit.style.left)), y: Math.abs(box.y - paper.y - parseFloat(hit.style.top)),
        width: Math.abs(box.width - parseFloat(hit.style.width)), height: Math.abs(box.height - parseFloat(hit.style.height)),
        pdfX: (box.x - paper.x) / scale, pdfY: (box.y - paper.y) / scale, label: span.textContent }
    }))
  assert.equal(errors.length, 2)
  assert.ok(errors.every(error => [error.x, error.y, error.width, error.height].every(value => value < 0.1)), JSON.stringify(errors))
  for (const error of errors) {
    const expected = error.label === 'C3422' ? { x: 30, y: 42.63 } : { x: 35, y: 49.5 }
    assert.ok(Math.abs(error.pdfX - expected.x) < 1.5 && Math.abs(error.pdfY - expected.y) < 1.5, JSON.stringify(error))
  }
  const span = page.locator('[data-slot="1"] .textLayer span').filter({ hasText: /^C3422$/ })
  await span.click()
  assert.equal(await termResult(page, 'C3422').count(), 1)
  await page.screenshot({ path: 'artifacts/viewer-rotated-text.png' })
})

test('same-page buttons cycle every hit and arrows cross pages and wrap', { timeout: 60000 }, async () => {
  await addTerm(page, 'GND')
  const result = termResult(page)
  const position = result.locator('[data-position="0:GND"]')
  assert.equal(await position.textContent(), '1 / 5')
  const firstPage = result.locator('.document-result').nth(0).getByRole('button', { name: 'p.1 4', exact: true })
  const offsets = []
  for (const expected of ['2 / 5', '3 / 5', '4 / 5', '1 / 5']) {
    await firstPage.click()
    assert.equal(await position.textContent(), expected)
    offsets.push(await page.locator('[data-slot="0"] .current-hit').first().getAttribute('data-start'))
  }
  assert.equal(new Set(offsets).size, 4)
  await result.locator('.document-result').nth(0).getByRole('button', { name: 'p.2 1', exact: true }).click()
  assert.equal(await position.textContent(), '5 / 5')
  await page.locator('[data-slot="0"] .current-hit').first().waitFor()
  assert.equal(await page.getByRole('spinbutton', { name: '文档 A 页码', exact: true }).inputValue(), '2')
  await page.getByTitle('GND · 文档 A · 下一处', { exact: true }).click()
  assert.equal(await position.textContent(), '1 / 5')
  await page.getByTitle('GND · 文档 A · 上一处', { exact: true }).click()
  assert.equal(await position.textContent(), '5 / 5')
  await page.getByTitle('删除 GND', { exact: true }).click()
  await addTerm(page, 'GND')
  assert.equal(await position.textContent(), '1 / 5')
})

test('returning from another page starts with its first match', { timeout: 60000 }, async () => {
  await addTerm(page, 'GND')
  await page.getByRole('spinbutton', { name: '文档 A 页码', exact: true }).fill('2')
  await page.waitForFunction(() => [...document.querySelectorAll('[data-slot="0"] .textLayer span')].filter(element => element.textContent === 'GND').length === 1)
  await termResult(page).locator('.document-result').nth(0).getByRole('button', { name: 'p.1 4', exact: true }).click()
  assert.equal(await page.locator('[data-position="0:GND"]').textContent(), '1 / 5')
})

test('word-tail clicks keep the source page and locate the peer document', { timeout: 60000 }, async () => {
  await page.getByRole('spinbutton', { name: '文档 A 页码', exact: true }).fill('2')
  await page.waitForFunction(() => [...document.querySelectorAll('[data-slot="0"] .textLayer span')].filter(element => element.textContent === 'GND').length === 1)
  const coordinates = await page.locator('[data-slot="0"] .textLayer span').filter({ hasText: /^GND$/ }).evaluate(element => {
    const range = document.createRange()
    range.setStart(element.firstChild, 2); range.setEnd(element.firstChild, 3)
    const rect = range.getBoundingClientRect()
    return { x: rect.x + rect.width * 0.9, y: rect.y + rect.height / 2 }
  })
  const before = await page.locator('[data-slot="0"] .pdf-scroll').evaluate(element => ({ left: element.scrollLeft, top: element.scrollTop }))
  await page.mouse.click(coordinates.x, coordinates.y)
  await page.locator('[data-position="0:GND"]').waitFor()
  assert.equal(await page.locator('[data-position="0:GND"]').textContent(), '5 / 5')
  assert.equal(await page.getByRole('spinbutton', { name: '文档 A 页码', exact: true }).inputValue(), '2')
  assert.deepEqual(await page.locator('[data-slot="0"] .pdf-scroll').evaluate(element => ({ left: element.scrollLeft, top: element.scrollTop })), before)
  assert.equal(await page.locator('[data-position="1:GND"]').textContent(), '1 / 5')
})

test('split words have one full outline and partial keywords cannot share current identity', { timeout: 60000 }, async () => {
  await addTerm(page, 'R3501')
  assert.equal(await page.locator('[data-slot="0"] .hit-rectangle[data-term="R3501"]').count(), 1)
  const covered = await page.locator('[data-slot="0"]').evaluate(pane => {
    const hit = pane.querySelector('[data-term="R3501"]').getBoundingClientRect()
    const words = [...pane.querySelectorAll('.textLayer span')].filter(element => ['R', '3501'].includes(element.textContent))
    return words.every(element => { const rect = element.getBoundingClientRect(); return hit.left <= rect.left && hit.right >= rect.right })
  })
  assert.equal(covered, true)
  await page.getByRole('spinbutton', { name: '文档 A 缩放百分比', exact: true }).fill('3200')
  await page.locator('.term-name').filter({ hasText: /^R3501$/ }).click()
  const centered = await page.locator('[data-slot="0"]').evaluate(pane => {
    const hit = pane.querySelector('[data-term="R3501"]').getBoundingClientRect(), viewport = pane.querySelector('.pdf-scroll').getBoundingClientRect()
    return Math.abs(hit.x + hit.width / 2 - viewport.x - viewport.width / 2)
  })
  assert.ok(centered < 12, String(centered))
  await addTerm(page, 'VDD\nVDD_IO')
  assert.equal(await page.locator('[data-position="0:VDD"]').textContent(), '未定位')
  await setPaneTolerance(page.locator('[data-slot="0"]'), true)
  await page.locator('.term-name').filter({ hasText: /^VDD_IO$/ }).click()
  assert.equal(await page.locator('[data-slot="0"] .current-hit[data-term="VDD_IO"]').count(), 1)
  assert.equal(await page.locator('[data-slot="0"] .current-hit[data-term="VDD"]').count(), 0)
  await addTerm(page, 'DOES_NOT_EXIST')
  assert.equal(await termResult(page, 'DOES_NOT_EXIST').locator('small').count(), 0)
})

test('tolerance toggles reselect active results and preloaded words stay unlocated', { timeout: 60000 }, async () => {
  await addTerm(page, 'VDD')
  const slot = page.locator('[data-slot="0"]')
  await setPaneTolerance(slot, true)
  await page.waitForFunction(() => document.querySelector('[data-position="0:VDD"]')?.textContent === '1 / 2')
  await setPaneTolerance(slot, false)
  await page.waitForFunction(() => document.querySelector('[data-position="0:VDD"]')?.textContent === '1 / 1')
  await page.getByTitle('清空关键词', { exact: true }).click()
  await page.goto(url)
  await addTerm(page, 'GND\nR3501')
  await upload(page, 0)
  await page.locator('[data-slot="0"] .current-hit').waitFor()
  assert.equal(await page.locator('[data-position="0:GND"]').textContent(), '未定位')
  assert.equal(await page.locator('[data-position="0:R3501"]').textContent(), '1 / 1')
})

test('initial popup positions and cleared navigation agree in both windows', { timeout: 60000 }, async () => {
  await addTerm(page, 'GND')
  await setPaneTolerance(page.locator('[data-slot="0"]'), true)
  await page.waitForFunction(() => document.querySelector('[data-position="0:GND"]')?.textContent === '1 / 5' && document.querySelector('.term-result .document-result small')?.textContent === '容错')
  await page.getByTitle('GND · 文档 A · 下一处', { exact: true }).click()
  await page.getByTitle('GND · 文档 A · 下一处', { exact: true }).click()
  await page.getByTitle('GND · 文档 B · 下一处', { exact: true }).click()
  await page.getByTitle('GND · 文档 B · 下一处', { exact: true }).click()
  const popup = page.waitForEvent('popup')
  await clickViewMenu(page, '双屏窗口')
  const secondary = await popup
  await secondary.waitForFunction(() => document.querySelector('[data-position="1:GND"]')?.textContent === '3 / 5')
  assert.equal(await secondary.locator('[data-position="0:GND"]').textContent(), '3 / 5')
  await page.getByTitle('清空关键词', { exact: true }).click()
  await secondary.waitForFunction(() => document.querySelectorAll('.term-result').length === 0 && document.querySelectorAll('.current-hit').length === 0)
  await addTerm(secondary, 'GND')
  await page.waitForFunction(() => document.querySelector('[data-position="1:GND"]')?.textContent === '1 / 5')
  await secondary.close()
})

test('text-layer mismatch still commits the new page and damaged files reset busy state', { timeout: 60000 }, async () => {
  await page.evaluate(async () => {
    const dependency = performance.getEntriesByType('resource').find(entry => new URL(entry.name).pathname.endsWith('/pdfjs-dist.js'))
    const { TextLayer } = await import(dependency.name)
    const original = Object.getOwnPropertyDescriptor(TextLayer.prototype, 'textContentItemsStr')
    Object.defineProperty(TextLayer.prototype, 'textContentItemsStr', {
      ...original,
      get() {
        const items = original.get.call(this)
        return items.join('').trim() === 'GND' ? ['misaligned'] : items
      },
    })
  })
  await upload(page, 0, fixture, 'text-mismatch.pdf')
  const checksum = () => page.locator('[data-slot="0"] .base-canvas').evaluate(canvas => {
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    return data.reduce((sum, value) => sum + value, 0)
  })
  const first = await checksum()
  await page.getByRole('spinbutton', { name: '文档 A 页码', exact: true }).fill('2')
  await page.getByRole('alert').filter({ hasText: /本页仅查看/ }).waitFor()
  await page.waitForFunction(() => !document.querySelector('[data-slot="0"] .pane-status').textContent.includes('渲染中'))
  assert.notEqual(await checksum(), first)
  assert.equal(await page.locator('[data-slot="0"] .textLayer span').count(), 0)
  await page.getByRole('spinbutton', { name: '文档 A 缩放百分比', exact: true }).fill('200')
  await page.locator('[data-slot="0"] input[type=file]').setInputFiles({ name: 'damaged.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') })
  await page.getByRole('alert').filter({ hasText: /文件不是有效的 PDF/ }).waitFor()
  assert.equal(await page.locator('[data-slot="0"] .pane-status').textContent(), '未加载')
})

test('drag selects diagram text and copies it without triggering linked search', { timeout: 60000 }, async () => {
  await page.waitForFunction(() => document.querySelector('[data-slot="0"] .detail-canvas')?.style.display === 'block')
  const text = page.locator('[data-slot="0"] .textLayer span').filter({ hasText: /^VDD GND$/ })
  const bounds = await text.boundingBox()
  await page.mouse.move(bounds.x + 1, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width - 1, bounds.y + bounds.height / 2, { steps: 12 })
  await page.mouse.up()
  const selected = await page.evaluate(() => getSelection()?.toString())
  assert.ok(selected.includes('VDD') && selected.includes('GND'), selected)
  assert.equal(await page.locator('.term-result').count(), 0)
  const highlight = await text.evaluate(element => getComputedStyle(element, '::selection').backgroundColor)
  assert.equal(highlight, 'rgba(36, 110, 229, 0.4)')
  assert.equal(await page.locator('.pane-toolbar').first().evaluate(el => getComputedStyle(el).userSelect), 'none')
  const shot = await page.screenshot({ clip: { x: Math.floor(bounds.x), y: Math.floor(bounds.y), width: Math.ceil(bounds.width), height: Math.ceil(bounds.height) } })
  const bluePixels = await page.evaluate(async base64 => {
    const img = new Image()
    img.src = `data:image/png;base64,${base64}`
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.width; canvas.height = img.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0)
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    let count = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 2] > data[i] + 30 && data[i + 2] > data[i + 1] + 15) count++
    }
    return count
  }, shot.toString('base64'))
  assert.ok(bluePixels > 20, `Expected visible blue selection pixels above detail canvas, got ${bluePixels}`)
  await page.evaluate(() => {
    window.copiedText = ''
    document.addEventListener('copy', event => { window.copiedText = getSelection().toString(); event.preventDefault() }, { once: true })
  })
  await page.keyboard.press(`${modKey}+c`)
  assert.equal(await page.evaluate(() => window.copiedText), selected)
  await page.locator('[data-slot="1"] .textLayer span').filter({ hasText: /^3501$/ }).click()
  assert.equal(await termResult(page, 'R3501').count(), 1)
})

test('divider resizes both layouts without losing documents, highlights or dual-window state', { timeout: 60000 }, async () => {
  await addTerm(page, 'R3501')
  await addTerm(page, 'Ｒ３５０１')
  assert.equal(await page.locator('.term-result').count(), 1)
  const divider = page.getByRole('separator', { name: '调整文档面板大小' })
  await page.waitForFunction(() => document.querySelectorAll('.current-hit').length === 2)
  const initial = await page.locator('[data-slot="0"]').boundingBox()
  let bounds = await divider.boundingBox()
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down(); await page.mouse.move(bounds.x + 150, bounds.y + bounds.height / 2, { steps: 8 }); await page.mouse.up()
  const resized = await page.locator('[data-slot="0"]').boundingBox()
  assert.ok(resized.width > initial.width + 100)
  assert.ok(Number(await divider.getAttribute('aria-valuenow')) > 50)
  assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem('pdf-cross-probe:settings:v1') ?? '{}')?.savedSplits?.horizontal > 50))
  assert.equal(await page.locator('.current-hit').count(), 2)
  await divider.dblclick()
  assert.equal(await divider.getAttribute('aria-valuenow'), '50')
  await divider.click(); await page.keyboard.press('ArrowLeft')
  assert.equal(await divider.getAttribute('aria-valuenow'), '48')
  await clickViewMenu(page, /上下分屏/)
  assert.equal(await divider.getAttribute('aria-orientation'), 'horizontal')
  const upper = await page.locator('[data-slot="0"]').boundingBox()
  bounds = await divider.boundingBox()
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down(); await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 100, { steps: 8 }); await page.mouse.up()
  assert.ok((await page.locator('[data-slot="0"]').boundingBox()).height > upper.height + 70)
  const saved = await divider.getAttribute('aria-valuenow')
  const popup = page.waitForEvent('popup')
  await clickViewMenu(page, '双屏窗口')
  const secondary = await popup
  await secondary.locator('[data-slot="1"] .pane-status').filter({ hasText: /文字索引完成/ }).waitFor({ timeout: 30000 })
  assert.equal(await divider.count(), 0)
  const closed = secondary.waitForEvent('close')
  await page.getByRole('button', { name: '恢复双栏', exact: true }).click()
  await closed
  assert.equal(await divider.getAttribute('aria-valuenow'), saved)
  await clickViewMenu(page, /左右分屏/)
  assert.equal(await divider.getAttribute('aria-valuenow'), '48')
  await divider.focus(); await page.keyboard.press('Home')
  assert.equal(await divider.getAttribute('aria-valuenow'), '15')
  await page.keyboard.press('End')
  assert.equal(await divider.getAttribute('aria-valuenow'), '85')
  await divider.dblclick()
  assert.equal(await divider.getAttribute('aria-valuenow'), '50')
  const panesBounds = await page.locator('.panes').boundingBox()
  await page.waitForFunction(expected => Math.abs(document.querySelector('[data-slot="0"]').getBoundingClientRect().width - expected) < 12, (panesBounds.width - 10) / 2)
  bounds = await divider.boundingBox()
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(panesBounds.x + panesBounds.width - 8, bounds.y + bounds.height / 2, { steps: 10 })
  await page.mouse.up()
  const expandB = page.getByRole('button', { name: '展开文档 B' })
  await expandB.waitFor()
  await page.waitForFunction(() => document.querySelector('[data-slot="1"]').getBoundingClientRect().width === 0)
  assert.ok((await page.locator('[data-slot="0"]').boundingBox()).width > panesBounds.width - 5)
  await expandB.evaluate(button => {
    button.addEventListener('click', () => {
      window.expandSamples = new Promise(resolve => {
        const widths = []
        const start = performance.now()
        const step = () => {
          widths.push(Math.round(document.querySelector('[data-slot="1"]').getBoundingClientRect().width))
          if (performance.now() - start < 380) requestAnimationFrame(step)
          else resolve(widths)
        }
        requestAnimationFrame(step)
      })
    }, { once: true })
  })
  await expandB.click()
  const widths = await page.evaluate(() => window.expandSamples)
  assert.ok(widths.some(w => w > 20 && w < panesBounds.width * 0.45), `Expected smooth intermediate widths, got ${JSON.stringify(widths)}`)
  await page.waitForFunction(expected => Math.abs(document.querySelector('[data-slot="1"]').getBoundingClientRect().width - expected) < 12, (panesBounds.width - 10) / 2)
  assert.equal(await divider.getAttribute('aria-valuenow'), '50')
  assert.equal(await page.locator('.current-hit').count(), 2)
  bounds = await divider.boundingBox()
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(panesBounds.x + 8, bounds.y + bounds.height / 2, { steps: 10 })
  await page.mouse.up()
  const expandA = page.getByRole('button', { name: '展开文档 A' })
  await expandA.waitFor()
  await page.waitForFunction(() => document.querySelector('[data-slot="0"]').getBoundingClientRect().width === 0)
  const tabBounds = await expandA.boundingBox()
  await page.mouse.move(tabBounds.x + tabBounds.width / 2, tabBounds.y + tabBounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(panesBounds.x + panesBounds.width * 0.4, tabBounds.y + tabBounds.height / 2, { steps: 10 })
  await page.mouse.up()
  await page.waitForFunction(() => document.querySelector('[data-slot="0"]').getBoundingClientRect().width > 200)
  await divider.dblclick()
  await page.waitForFunction(expected => Math.abs(document.querySelector('[data-slot="0"]').getBoundingClientRect().width - expected) < 12, (panesBounds.width - 10) / 2)
  bounds = await divider.boundingBox()
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(panesBounds.x + panesBounds.width - 8, bounds.y + bounds.height / 2, { steps: 10 })
  await page.mouse.up()
  await expandB.waitFor()
  await page.waitForFunction(() => document.querySelector('[data-slot="1"]').getBoundingClientRect().width === 0)
  await page.getByTitle('R3501 · 文档 B · 下一处', { exact: true }).click()
  await page.waitForFunction(() => document.querySelector('[data-slot="1"]').getBoundingClientRect().width > 200)
  await page.screenshot({ path: 'artifacts/divider-desktop.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForFunction(() => document.querySelector('[role="separator"]')?.getAttribute('aria-orientation') === 'horizontal')
  assert.equal(await divider.getAttribute('aria-orientation'), 'horizontal')
  await page.getByRole('button', { name: '视图与窗口', exact: true }).click()
  assert.equal(await page.getByTitle('左右分屏', { exact: true }).count(), 0)
  await page.keyboard.press('Escape')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  await page.screenshot({ path: 'artifacts/divider-mobile.png' })
})

test('hidden CAD pad references are exact and visible identifiers remain unchanged', { timeout: 60000 }, async () => {
  const normal = await PDFDocument.create()
  const normalFont = await normal.embedFont(StandardFonts.Helvetica)
  const normalPage = normal.addPage([640, 800])
  normalPage.drawText('C104 C105 C106', { x: 80, y: 600, size: 16, font: normalFont })
  const annotated = await PDFDocument.create()
  const font = await annotated.embedFont(StandardFonts.Helvetica)
  const drawing = annotated.addPage([640, 800])
  const fontKey = drawing.node.newFontDictionary(font.name, font.ref)
  for (const [label, top] of [['PAUC104', 600], ['PAUC105', 540], ['PAUR101', 480], ['PAUC106', 420]]) {
    drawing.pushOperators(pushGraphicsState(), beginText(), setFontAndSize(fontKey, 16),
      setTextRenderingMode(TextRenderingMode.Invisible), moveText(80, top), showText(font.encodeText(label)), endText(), popGraphicsState())
  }
  drawing.drawText('PAUC106', { x: 300, y: 420, size: 16, font })
  const normalBytes = Buffer.from(await normal.save()), annotatedBytes = Buffer.from(await annotated.save())
  await upload(page, 0, normalBytes, 'normal.pdf')
  await upload(page, 1, annotatedBytes, 'annotations.pdf')
  await addTerm(page, 'C104')
  await page.waitForFunction(() => document.querySelector('[data-position="1:C104"]')?.textContent === '1 / 1')
  assert.equal(await termResult(page, 'C104').locator('.document-result').nth(1).locator('small').count(), 0)
  await page.locator('[data-slot="1"] .textLayer span').filter({ hasText: /^PAUC105$/ }).click()
  await page.waitForFunction(() => document.querySelector('[data-position="0:C105"]')?.textContent === '1 / 1')
  assert.equal(await termResult(page, 'C105').count(), 1)
  assert.equal(await termResult(page, 'PAUC105').count(), 0)
  await addTerm(page, 'PAUC104')
  await page.waitForFunction(() => document.querySelector('[data-position="1:PAUC104"]')?.textContent === '1 / 1')
  await page.locator('[data-slot="1"] .textLayer span').filter({ hasText: /^PAUC106$/ }).last().click()
  assert.equal(await termResult(page, 'PAUC106').count(), 1)
  assert.equal(await termResult(page, 'C106').count(), 0)
  await upload(page, 0, annotatedBytes, 'annotations-left.pdf')
  await upload(page, 1, normalBytes, 'normal-right.pdf')
  await addTerm(page, 'C104')
  const popup = page.waitForEvent('popup')
  await clickViewMenu(page, '双屏窗口')
  const secondary = await popup
  await secondary.waitForFunction(() => document.querySelector('[data-position="0:C104"]')?.textContent === '1 / 1')
  assert.equal(await termResult(secondary, 'C104').locator('.document-result').nth(0).locator('small').count(), 0)
  await secondary.close()
})

test('split identifiers and geometry fallback select the actual clicked word', { timeout: 60000 }, async () => {
  await page.locator('[data-slot="0"] .textLayer span').filter({ hasText: /^3501$/ }).click()
  assert.equal(await termResult(page, 'R3501').count(), 1)
  assert.equal(await termResult(page, '3501').count(), 0)
  await page.evaluate(() => Object.defineProperty(document, 'caretPositionFromPoint', { configurable: true, value: () => null }))
  const coordinates = await page.locator('[data-slot="0"] .textLayer span').filter({ hasText: /^VDD GND$/ }).evaluate(element => {
    const range = document.createRange()
    range.setStart(element.firstChild, 4); range.setEnd(element.firstChild, 7)
    const rect = range.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })
  await page.mouse.click(coordinates.x, coordinates.y)
  assert.equal(await termResult(page, 'GND').count(), 1)
  assert.equal(await termResult(page, 'VDD').count(), 0)
})

test('empty text items retain their textDivs index in the installed PDF.js', { timeout: 60000 }, async () => {
  const result = await page.evaluate(async bytes => {
    const library = await import('/node_modules/pdfjs-dist/build/pdf.mjs')
    library.GlobalWorkerOptions.workerSrc = '/node_modules/pdfjs-dist/build/pdf.worker.mjs'
    const task = library.getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: '/pdf-assets/standard_fonts/' })
    const pdf = await task.promise
    const pdfPage = await pdf.getPage(1)
    const content = await pdfPage.getTextContent()
    const original = content.items.find(item => typeof item.str === 'string')
    content.items.splice(1, 0, { ...original, str: '', width: 0, hasEOL: false })
    const container = document.createElement('div')
    container.className = 'textLayer'
    container.style.position = 'fixed'; container.style.left = '-10000px'
    document.body.append(container)
    const layer = new library.TextLayer({ textContentSource: content, container, viewport: pdfPage.getViewport({ scale: 1 }) })
    await layer.render()
    const textItems = content.items.filter(item => typeof item.str === 'string')
    const matches = layer.textDivs.length === textItems.length && layer.textDivs.every((div, index) => div.textContent === textItems[index].str)
    container.remove(); await task.destroy()
    return { matches }
  }, [...fixture])
  assert.equal(result.matches, true)
})

test('two windows share A statistics, B navigation, and dispose replaced workers', { timeout: 90000 }, async () => {
  await addTerm(page, 'GND')
  const popup = page.waitForEvent('popup')
  await clickViewMenu(page, '双屏窗口')
  const secondary = await popup
  await secondary.locator('[data-slot="1"] .pane-status').filter({ hasText: /文字索引完成/ }).waitFor({ timeout: 30000 })
  assert.equal(await secondary.locator('.pdf-pane').count(), 1)
  assert.equal(await secondary.evaluate(() => window.workerCounts.created - window.workerCounts.terminated), 1)
  await secondary.getByTitle('GND · 文档 B · 下一处', { exact: true }).click()
  await page.waitForFunction(() => document.querySelector('[data-position="1:GND"]')?.textContent === '2 / 5')
  assert.equal(await secondary.locator('[data-position="1:GND"]').textContent(), '2 / 5')
  await upload(page, 0, replacement, 'changed A.pdf')
  await secondary.waitForFunction(() => {
    const result = [...document.querySelectorAll('.term-result')].find(element => element.querySelector('.term-name')?.textContent === 'GND')
    return result?.querySelector('.document-result')?.textContent.includes('未命中')
  })
  for (let index = 0; index < 3; index++) await upload(page, 0, fixture, `replaced A ${index}.pdf`)
  await page.waitForFunction(() => window.workerCounts.created - window.workerCounts.terminated === 2)
  await secondary.waitForFunction(() => document.querySelector('[data-position="0:GND"]')?.textContent?.endsWith('/ 5'))
  await secondary.close()
  await page.locator('[data-slot="1"] .paper').waitFor()
  assert.equal(await page.locator('.pdf-pane').count(), 2)
})

test('page previews prefetch neighbors, reuse text layers and evict old pages', { timeout: 60000 }, async () => {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  for (let number = 1; number <= 6; number++) {
    const drawing = pdf.addPage([640, 800])
    drawing.drawText(`PAGE${number}`, { x: 100, y: 500, size: 16, font })
  }
  await upload(page, 0, Buffer.from(await pdf.save()), 'six pages.pdf')
  await page.waitForFunction(() => Number(document.querySelector('[data-slot="0"] .paper')?.dataset.cachedPages) >= 2)
  await page.waitForFunction(() => Number(document.querySelector('[data-slot="0"] .paper')?.dataset.cachedPrecisionPixels) > 0)
  const firstPrecision = await page.locator('[data-slot="0"] .detail-canvas').getAttribute('style')
  await page.evaluate(() => { window.originalPageText = document.querySelector('[data-slot="0"] .textLayer span') })
  const timings = []
  for (const target of [2, 1]) {
    const started = performance.now()
    await page.getByRole('spinbutton', { name: '文档 A 页码', exact: true }).fill(String(target))
    await page.waitForFunction(expected => {
      const paper = document.querySelector('[data-slot="0"] .paper')
      return paper?.dataset.renderedPage === String(expected) && paper.dataset.renderPhase === 'ready'
    }, target)
    timings.push(Math.round(performance.now() - started))
  }
  assert.equal(await page.evaluate(() => window.originalPageText === document.querySelector('[data-slot="0"] .textLayer span')), true)
  assert.equal(await page.locator('[data-slot="0"] .detail-canvas').getAttribute('style'), firstPrecision)
  for (const target of [3, 4, 5, 6]) {
    await page.getByRole('spinbutton', { name: '文档 A 页码', exact: true }).fill(String(target))
    await page.waitForFunction(expected => {
      const paper = document.querySelector('[data-slot="0"] .paper')
      return paper?.dataset.renderedPage === String(expected) && paper.dataset.renderPhase === 'ready'
    }, target)
    const budget = await page.locator('[data-slot="0"] .paper').evaluate(element => ({ pages: Number(element.dataset.cachedPages), pixels: Number(element.dataset.cachedPixels), precision: Number(element.dataset.cachedPrecisionPixels) }))
    assert.ok(budget.pages <= 3 && budget.pixels <= 6000000 && budget.precision <= 6000000, JSON.stringify(budget))
  }
  console.log(JSON.stringify({ cachedPageNavigationMs: timings, reusedTextLayer: true, maxCachedPages: 3 }))
})

test('memory pressure drops optional caches without replacing current text or clearing detail', { timeout: 60000 }, async () => {
  await page.addInitScript(() => {
    window.__budget = 64_000_000
    window.pdfCrossProbeDesktop = {
      getCacheBudget: async () => window.__budget,
      getShellStatus: async () => null, consumeLaunchQueue: async () => [], getExternalOpenRequest: async () => null,
      getUpdateStatus: async () => ({ phase: 'idle' }), checkForUpdates: async () => ({ phase: 'idle' }),
      reportWorkspaceState: async () => {}, onUpdateStatus: () => () => {},
      onLaunchFiles: () => () => {}, onExternalOpenRequest: () => () => {},
    }
  })
  await page.reload()
  await upload(page, 0)
  const paper = page.locator('[data-slot="0"] .paper')
  await page.waitForFunction(() => Number(document.querySelector('[data-slot="0"] .paper')?.dataset.cachedPages) > 1)
  await paper.evaluate(el => {
    window.__originalText = el.querySelector('.textLayer span')
    window.__budget = 0
  })
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-slot="0"] .paper')
    return el.dataset.cachedPages === '1' && el.dataset.cachedPrecisionPixels === '0'
  })
  assert.ok(await paper.evaluate(el => el.querySelector('.textLayer span') === window.__originalText &&
    el.querySelector('.detail-canvas').width > 0 && el.querySelector('.detail-canvas').style.display === 'block'))
  await page.evaluate(() => { window.__budget = 64_000_000 })
  await page.waitForFunction(() => Number(document.querySelector('[data-slot="0"] .paper')?.dataset.cachedPages) > 1)
})

test('new-page graphics appear before a delayed text layer without stale highlights', { timeout: 60000 }, async () => {
  await page.evaluate(async () => {
    const dependency = performance.getEntriesByType('resource').find(entry => new URL(entry.name).pathname.endsWith('/pdfjs-dist.js'))
    const { TextLayer } = await import(dependency.name)
    const original = TextLayer.prototype.render
    const gate = new Promise(resolve => { window.releaseTextLayerRender = resolve })
    TextLayer.prototype.render = async function () {
      await gate
      return original.call(this)
    }
  })
  await page.locator('[data-slot="0"] input[type=file]').setInputFiles({ name: 'preview first.pdf', mimeType: 'application/pdf', buffer: fixture })
  await page.waitForFunction(() => document.querySelector('[data-slot="0"] .paper')?.dataset.renderPhase === 'preview')
  assert.equal(await page.locator('[data-slot="0"] .textLayer span').count(), 0)
  assert.equal(await page.locator('[data-slot="0"] .hit-rectangle').count(), 0)
  assert.equal(await page.locator('[data-slot="0"] .base-canvas').evaluate(canvas => {
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    return data.some((value, index) => index % 4 !== 3 && value < 200)
  }), true)
  await page.evaluate(() => window.releaseTextLayerRender())
  await page.waitForFunction(() => document.querySelector('[data-slot="0"] .paper')?.dataset.renderPhase === 'ready')
  assert.ok(await page.locator('[data-slot="0"] .textLayer span').count() > 0)
})

test('zoomed linework and small text match an unfiltered PDF render after a pan', { timeout: 60000 }, async () => {
  const pdf = await PDFDocument.create(), sheet = pdf.addPage([640, 800])
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < 80; i++) {
    sheet.drawLine({ start: { x: 0, y: i * 10 }, end: { x: 640, y: i * 10 + 5 }, thickness: 0.15 })
    sheet.drawText(`R${i} 10k`, { x: 200, y: i * 10 + 3, size: 4, font })
  }
  const bytes = await pdf.save()
  await upload(page, 0, Buffer.from(bytes), 'precision.pdf')
  const pane = page.locator('[data-slot="0"]')
  await pane.getByRole('spinbutton', { name: /缩放百分比/ }).fill('800')
  await pane.locator('.detail-canvas[data-scale="8"]').waitFor()
  await pane.locator('.pdf-scroll').evaluate(view => view.scrollTo(1450, 3200))
  await page.waitForFunction(() => {
    const view = document.querySelector('[data-slot="0"] .pdf-scroll'), area = view.getBoundingClientRect()
    const box = view.querySelector('.detail-canvas').getBoundingClientRect()
    return box.left <= area.left && box.top <= area.top && box.right >= area.left + view.clientWidth &&
      box.bottom >= area.top + view.clientHeight
  })
  const result = await pane.evaluate(async (element, data) => {
    const library = await import('/node_modules/pdfjs-dist/build/pdf.mjs')
    library.GlobalWorkerOptions.workerSrc = '/node_modules/pdfjs-dist/build/pdf.worker.mjs'
    const task = library.getDocument({ data: new Uint8Array(data), standardFontDataUrl: '/pdf-assets/standard_fonts/' })
    try {
      const source = await (await task.promise).getPage(1)
      const tile = element.querySelector('.detail-canvas')
      const reference = document.createElement('canvas')
      reference.width = tile.width; reference.height = tile.height
      const pixels = canvas => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      const actual = pixels(tile)
      const x = parseFloat(tile.style.left), y = parseFloat(tile.style.top)
      const sx = tile.width / parseFloat(tile.style.width), sy = tile.height / parseFloat(tile.style.height)
      await source.render({ canvas: reference, viewport: source.getViewport({ scale: 8 }),
        transform: [sx, 0, 0, sy, -x * sx, -y * sy], background: '#ffffff' }).promise
      const expected = pixels(reference)
      return { ink: expected.some(value => value < 50), equal: actual.every((value, i) => value === expected[i]), sx, sy }
    } finally { await task.destroy() }
  }, [...bytes])
  assert.deepEqual(result, { ink: true, equal: true, sx: 1, sy: 1 })
})

if (process.env.PDF_TEST_MOTION === '1') test('motion benchmark', { timeout: 240000 }, async () => {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < 16; i++) {
    const sheet = pdf.addPage([1000, 800])
    for (let j = 0; j < 800; j++) {
      const x = 50 * (j % 20), y = 20 * Math.floor(j / 20)
      sheet.drawLine({ start: { x, y }, end: { x: x + 48, y }, thickness: 0.25 })
      sheet.drawText(`R${i}-${j}`, { x, y: y + 4, size: 7, font })
    }
  }
  const data = Buffer.from(await pdf.save())
  for (const panes of [1, 2]) {
    const active = Array.from({ length: panes }, (_, i) => page.locator(`[data-slot="${i}"]`))
    for (const [i, pane] of active.entries()) {
      await upload(page, i, data)
      await togglePaneContinuous(pane)
      await pane.getByRole('spinbutton', { name: /缩放百分比/ }).fill('100')
      await pane.locator('[data-flow-page="1"] [data-render-phase="ready"]').waitFor()
    }
    for (const mode of ['flow', 'pan']) {
      if (mode === 'pan') {
        for (const [i, pane] of active.entries()) {
          await togglePaneContinuous(pane)
          await upload(page, i, data, `pan-${i}.pdf`)
          await pane.getByRole('spinbutton', { name: /缩放百分比/ }).fill('1000')
          await pane.locator('.detail-canvas[data-scale="10"]').waitFor()
        }
        await active[0].locator('.pdf-scroll').evaluate(view => view.scrollTo(0, 0))
        const box = await active[0].locator('.pdf-scroll').boundingBox()
        await page.mouse.move(box.x + 50, box.y + 50)
        await page.mouse.down({ button: 'middle' })
      }
      const samples = await page.evaluate(async ({ panes, mode }) => {
        const views = Array.from({ length: panes }, (_, i) => document.querySelector(`[data-slot="${i}"] .pdf-scroll`))
        const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())))
        const results = []
        for (let run = 0; run < 6; run++) {
          for (const view of views) view.scrollTo(0, 0)
          await new Promise(resolve => setTimeout(resolve, 400))
          const top = views[0].getBoundingClientRect().top
          const origin = mode === 'flow' ? views[0].querySelector('.page-flow').getBoundingClientRect().top - top : 0
          let last = await frame(), blank = 0, peak = 0, misses = 0, uncovered = 0
          const times = []
          for (let i = 1; i <= 60; i++) {
            const step = i <= 40 ? i : 80 - i
            for (const view of views) {
              if (mode === 'flow') view.scrollTop = step * 270
              else if (view === views[0]) {
                view.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, buttons: 4,
                  clientX: view.getBoundingClientRect().left + 50 - step * 110, clientY: top + 50 - step * 85 }))
              } else view.scrollTo(step * 110, step * 85)
            }
            const now = await frame(), dt = now - last
            last = now; times.push(dt)
            const view = views[0]
            peak = Math.max(peak, [...view.querySelectorAll('canvas')].reduce((n, c) => n + c.width * c.height, 0))
            if (mode === 'flow') {
              const y = view.scrollTop - origin
              for (let p = Math.max(0, Math.floor(y / 820)); p * 820 < y + view.clientHeight; p++) {
                const height = Math.max(0, Math.min(y + view.clientHeight, p * 820 + 800) - Math.max(y, p * 820))
                if (!view.querySelector(`[data-flow-page="${p + 1}"] [data-rendered-page="${p + 1}"] .base-canvas`))
                  blank += dt * height / view.clientHeight
              }
            } else {
              if (Math.abs(view.scrollLeft - step * 110) > 2 || Math.abs(view.scrollTop - step * 85) > 2) misses++
              const box = view.querySelector('.detail-canvas').getBoundingClientRect(), area = view.getBoundingClientRect()
              const width = Math.max(0, Math.min(area.left + view.clientWidth, box.right) - Math.max(area.left, box.left))
              const height = Math.max(0, Math.min(area.top + view.clientHeight, box.bottom) - Math.max(area.top, box.top))
              uncovered += 1 - width * height / (view.clientWidth * view.clientHeight)
            }
          }
          let settled = last
          if (mode === 'pan') {
            const view = views[0], area = view.getBoundingClientRect()
            while (settled - last < 3000) {
              const box = view.querySelector('.detail-canvas').getBoundingClientRect()
              if (box.left <= area.left + 1 && box.top <= area.top + 1 &&
                  box.right >= area.left + view.clientWidth - 1 && box.bottom >= area.top + view.clientHeight - 1) break
              settled = await frame()
            }
          }
          if (!views.every(view => view.isConnected)) throw new Error('Viewer detached during motion')
          if (run) results.push({ blank: Math.round(blank), uncovered: Math.round(uncovered * 100 / 60), p95: Math.round(times.sort((a,b) => a-b)[56]),
            settle: Math.round(settled - last), peak, misses })
        }
        return results
      }, { panes, mode })
      if (mode === 'pan') await page.mouse.up({ button: 'middle' })
      console.log('motion', panes, mode, JSON.stringify(samples))
      assert.ok(samples.every(s => !s.misses && s.settle < 3000))
    }
  }
})

test('precision rendering makes progress during sustained scrolling', { timeout: 60000 }, async () => {
  await addTerm(page, 'R3501')
  await page.getByRole('spinbutton', { name: '文档 A 缩放百分比', exact: true }).fill('1000')
  await page.waitForFunction(() => document.querySelector('[data-slot="0"] .detail-canvas')?.dataset.scale === '10')
  const commits = await page.locator('[data-slot="0"]').evaluate(pane => new Promise(resolve => {
    const scroll = pane.querySelector('.pdf-scroll'), canvas = pane.querySelector('.detail-canvas')
    let count = 0, frames = 0
    const observer = new MutationObserver(() => count++)
    observer.observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] })
    const step = () => {
      scroll.scrollTop += 12
      if (++frames < 90) requestAnimationFrame(step)
      else { observer.disconnect(); resolve(count) }
    }
    requestAnimationFrame(step)
  }))
  assert.ok(commits > 0, 'A continuous scroll must not starve precision rendering')
})

test('precision padding reuses small pans and redraws only outside its buffer', { timeout: 60000 }, async () => {
  await addTerm(page, 'R3501')
  await page.getByRole('spinbutton', { name: '文档 A 缩放百分比', exact: true }).fill('1000')
  await page.locator('.term-name').filter({ hasText: /^R3501$/ }).click()
  await page.waitForFunction(() => {
    const pane = document.querySelector('[data-slot="0"]'), tile = pane.querySelector('.detail-canvas')
    const viewport = pane.querySelector('.pdf-scroll').getBoundingClientRect(), box = tile.getBoundingClientRect()
    return tile.dataset.scale === '10' && box.left <= viewport.left && box.top <= viewport.top && box.right >= viewport.left + pane.querySelector('.pdf-scroll').clientWidth && box.bottom >= viewport.top + pane.querySelector('.pdf-scroll').clientHeight
  })
  const initial = await page.locator('[data-slot="0"]').evaluate(pane => {
    const tile = pane.querySelector('.detail-canvas'), viewport = pane.querySelector('.pdf-scroll')
    const box = tile.getBoundingClientRect(), bounds = viewport.getBoundingClientRect()
    window.precisionMutations = 0
    window.precisionObserver = new MutationObserver(records => { window.precisionMutations += records.length })
    window.precisionObserver.observe(tile, { attributes: true, attributeFilter: ['width', 'height'] })
    return { left: tile.style.left, top: tile.style.top, marginX: bounds.left - box.left, marginY: bounds.top - box.top, width: viewport.clientWidth, height: viewport.clientHeight }
  })
  assert.ok(initial.marginX >= initial.width * 0.15 - 2)
  assert.ok(initial.marginY >= initial.height * 0.15 - 2)
  await page.locator('[data-slot="0"] .pdf-scroll').evaluate(element => element.scrollBy(element.clientWidth * 0.08, element.clientHeight * 0.08))
  await page.evaluate(() => new Promise(resolve => {
    let frames = 0
    function tick() { if (++frames >= 25) resolve(); else requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  }))
  assert.equal(await page.evaluate(() => window.precisionMutations), 0)
  assert.ok(!(await page.locator('[data-slot="0"] .pane-status').textContent()).includes('精绘中'))
  await page.locator('[data-slot="0"] .pdf-scroll').evaluate(element => element.scrollBy(element.clientWidth * 0.3, element.clientHeight * 0.3))
  await page.waitForFunction(old => document.querySelector('[data-slot="0"] .detail-canvas').style.left !== old, initial.left)
  assert.ok(await page.evaluate(() => window.precisionMutations > 0))
  assert.ok(await page.locator('[data-slot="0"] .detail-canvas').evaluate(canvas => canvas.width * canvas.height <= 6000000))
  await page.evaluate(() => window.precisionObserver.disconnect())
})

test('precision coverage retains sharp content during moderate pans before redraw', { timeout: 60000 }, async () => {
  await addTerm(page, 'R3501')
  await page.getByRole('spinbutton', { name: '文档 A 缩放百分比', exact: true }).fill('1000')
  for (const mode of ['single', 'continuous']) {
    if (mode === 'continuous') await togglePaneContinuous(page.locator('[data-slot="0"]'))
    await page.locator('.term-name').filter({ hasText: /^R3501$/ }).click()
    await page.waitForFunction(() => {
      const pane = document.querySelector('[data-slot="0"]'), tile = pane.querySelector('.paper[data-page="1"] .detail-canvas')
      if (!tile) return false
      const scroll = pane.querySelector('.pdf-scroll'), viewport = scroll.getBoundingClientRect(), box = tile.getBoundingClientRect()
      const target = tile.closest('.paper').querySelector('.current-hit')?.getBoundingClientRect()
      return tile.dataset.scale === '10' && target &&
        Math.abs(target.left + target.width / 2 - viewport.left - scroll.clientWidth / 2) <= 2 &&
        Math.abs(target.top + target.height / 2 - viewport.top - scroll.clientHeight / 2) <= 2 &&
        box.left <= viewport.left - scroll.clientWidth * 0.25 + 1 &&
        box.top <= viewport.top - scroll.clientHeight * 0.25 + 1 &&
        box.right >= viewport.left + scroll.clientWidth * 1.25 - 1 &&
        box.bottom >= viewport.top + scroll.clientHeight * 1.25 - 1
    })
    const coverage = await page.locator('[data-slot="0"]').evaluate(pane => {
      const scroll = pane.querySelector('.pdf-scroll'), paper = pane.querySelector('.paper[data-page="1"]'), tile = paper.querySelector('.detail-canvas')
      const viewport = scroll.getBoundingClientRect(), before = tile.getBoundingClientRect()
      const directionX = viewport.left - before.left <= before.right - viewport.left - scroll.clientWidth ? -1 : 1
      const directionY = viewport.top - before.top <= before.bottom - viewport.top - scroll.clientHeight ? -1 : 1
      const oldLeft = scroll.scrollLeft, oldTop = scroll.scrollTop
      scroll.scrollBy(directionX * scroll.clientWidth * 0.25, directionY * scroll.clientHeight * 0.25)
      const after = tile.getBoundingClientRect(), pageBounds = paper.getBoundingClientRect()
      const visibleLeft = Math.max(viewport.left, pageBounds.left), visibleTop = Math.max(viewport.top, pageBounds.top)
      const visibleRight = Math.min(viewport.left + scroll.clientWidth, pageBounds.right)
      const visibleBottom = Math.min(viewport.top + scroll.clientHeight, pageBounds.bottom)
      return {
        movedX: Math.abs(scroll.scrollLeft - oldLeft) / scroll.clientWidth,
        movedY: Math.abs(scroll.scrollTop - oldTop) / scroll.clientHeight,
        uncoveredX: Math.max(0, after.left - visibleLeft, visibleRight - after.right),
        uncoveredY: Math.max(0, after.top - visibleTop, visibleBottom - after.bottom),
        pixels: tile.width * tile.height,
      }
    })
    assert.ok(coverage.movedX >= 0.24 && coverage.movedY >= 0.24, `${mode}: ${JSON.stringify(coverage)}`)
    assert.ok(coverage.uncoveredX <= 2 && coverage.uncoveredY <= 2, `${mode}: ${JSON.stringify(coverage)}`)
    assert.ok(coverage.pixels <= 6000000, `${mode}: ${JSON.stringify(coverage)}`)
  }
})

test('high zoom remains bounded, cursor anchored and draggable on desktop and mobile', { timeout: 60000 }, async () => {
  await addTerm(page, 'R3501')
  await page.getByRole('spinbutton', { name: '文档 A 缩放百分比', exact: true }).fill('1000')
  await page.waitForFunction(() => document.querySelector('[data-slot="0"] .detail-canvas').dataset.scale === '10')
  const scroll = page.locator('[data-slot="0"] .pdf-scroll')
  const anchor = await scroll.evaluate(element => {
    const padding = getComputedStyle(element)
    return { x: (element.scrollLeft + 120 - parseFloat(padding.paddingLeft)) / 10,
      y: (element.scrollTop + 100 - parseFloat(padding.paddingTop)) / 10 }
  })
  const bounds = await scroll.boundingBox()
  await page.mouse.move(bounds.x + 120, bounds.y + 100)
  await page.keyboard.down('Control'); await page.mouse.wheel(0, -100); await page.keyboard.up('Control')
  await page.waitForFunction(() => document.querySelector('[aria-label="文档 A 缩放百分比"]').value === '1150')
  const afterZoom = await scroll.evaluate(element => {
    const padding = getComputedStyle(element)
    return { x: (element.scrollLeft + 120 - parseFloat(padding.paddingLeft)) / 11.5,
      y: (element.scrollTop + 100 - parseFloat(padding.paddingTop)) / 11.5 }
  })
  assert.ok(Math.abs(anchor.x - afterZoom.x) < 1 && Math.abs(anchor.y - afterZoom.y) < 1)
  const beforePan = await scroll.evaluate(element => ({ left: element.scrollLeft, top: element.scrollTop }))
  await page.mouse.down({ button: 'middle' }); await page.mouse.move(bounds.x + 80, bounds.y + 70); await page.mouse.up({ button: 'middle' })
  const afterPan = await scroll.evaluate(element => ({ left: element.scrollLeft, top: element.scrollTop }))
  assert.ok(afterPan.left > beforePan.left && afterPan.top > beforePan.top)
  await page.getByRole('spinbutton', { name: '文档 A 缩放百分比', exact: true }).fill('3200')
  await page.locator('.term-name').filter({ hasText: /^R3501$/ }).click()
  await page.waitForFunction(() => document.querySelector('[data-slot="0"] .detail-canvas').dataset.scale === '32')
  const pixels = await page.locator('[data-slot="0"] .detail-canvas').evaluate(canvas => canvas.width * canvas.height)
  assert.ok(pixels <= 6000000)
  await page.screenshot({ path: 'artifacts/viewer-desktop.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  await page.screenshot({ path: 'artifacts/viewer-mobile.png' })
})

test('password-protected PDFs support retry, cancellation, unlock, and dual-window sync', { timeout: 60000 }, async () => {
  const encrypted = await makeEncryptedPdf('1234', '5678')
  await page.locator('[data-slot="0"] input[type=file]').setInputFiles({ name: 'encrypted-A.pdf', mimeType: 'application/pdf', buffer: encrypted })
  await page.locator('[data-slot="0"] .pane-status').filter({ hasText: '等待输入密码' }).waitFor()
  const inputA = page.getByLabel('文档 A 密码', { exact: true })
  await inputA.fill('wrong')
  await page.locator('[data-slot="0"]').getByRole('button', { name: '解锁打开', exact: true }).click()
  await page.locator('[data-slot="0"]').getByRole('alert').filter({ hasText: '密码错误，请重新输入' }).waitFor()
  assert.equal(await inputA.inputValue(), '')
  await inputA.fill('1234')
  await page.locator('[data-slot="0"]').getByRole('button', { name: '解锁打开', exact: true }).click()
  await page.locator('[data-slot="0"] .pane-status').filter({ hasText: /文字索引完成/ }).waitFor({ timeout: 30000 })

  await page.locator('[data-slot="1"] input[type=file]').setInputFiles({ name: 'encrypted-B.pdf', mimeType: 'application/pdf', buffer: encrypted })
  await page.locator('[data-slot="1"] .pane-status').filter({ hasText: '等待输入密码' }).waitFor()
  await page.locator('[data-slot="1"]').getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(await page.locator('[data-slot="1"] .pane-status').textContent(), '未加载')
  await page.waitForFunction(() => window.workerCounts.created - window.workerCounts.terminated === 1)

  await page.locator('[data-slot="1"] input[type=file]').setInputFiles({ name: 'encrypted-B.pdf', mimeType: 'application/pdf', buffer: encrypted })
  await page.getByLabel('文档 B 密码', { exact: true }).fill('5678')
  await page.locator('[data-slot="1"]').getByRole('button', { name: '解锁打开', exact: true }).click()
  await page.locator('[data-slot="1"] .pane-status').filter({ hasText: /文字索引完成/ }).waitFor({ timeout: 30000 })

  await addTerm(page, 'R3501')
  assert.equal(await page.locator('[data-position="0:R3501"]').textContent(), '1 / 1')
  assert.equal(await page.locator('[data-position="1:R3501"]').textContent(), '1 / 1')

  const popup = page.waitForEvent('popup')
  await clickViewMenu(page, '双屏窗口')
  const secondary = await popup
  await secondary.locator('[data-slot="1"] .pane-status').filter({ hasText: /文字索引完成/ }).waitFor({ timeout: 30000 })
  assert.equal(await secondary.locator('[data-position="1:R3501"]').textContent(), '1 / 1')
  await secondary.close()
})

for (const [algorithm, version] of [['AES-128', '1.6'], ['AES-256', '1.7ext3']]) {
  test(`${algorithm} password PDFs unlock and synchronize while the second window is waiting`, { timeout: 60000 }, async () => {
    const encrypted = await encryptedPdf(version)
    await page.locator('[data-slot="0"] input[type=file]').setInputFiles({ name: `${algorithm}-A.pdf`, mimeType: 'application/pdf', buffer: encrypted })
    await page.getByLabel('文档 A 密码', { exact: true }).fill('5678')
    await page.locator('[data-slot="0"]').getByRole('button', { name: '解锁打开', exact: true }).click()
    await page.locator('[data-slot="0"] .pane-status').filter({ hasText: /文字索引完成/ }).waitFor({ timeout: 30000 })
    await page.locator('[data-slot="1"] input[type=file]').setInputFiles({ name: `${algorithm}-B.pdf`, mimeType: 'application/pdf', buffer: encrypted })
    await page.getByLabel('文档 B 密码', { exact: true }).waitFor()
    const popup = page.waitForEvent('popup')
    await clickViewMenu(page, '双屏窗口')
    const secondary = await popup
    await secondary.getByLabel('文档 B 密码', { exact: true }).fill('wrong')
    await secondary.getByRole('button', { name: '解锁打开', exact: true }).click()
    await secondary.getByRole('alert').filter({ hasText: '密码错误，请重新输入' }).waitFor()
    await secondary.getByLabel('文档 B 密码', { exact: true }).fill('1234')
    await secondary.getByRole('button', { name: '解锁打开', exact: true }).click()
    await secondary.locator('[data-slot="1"] .pane-status').filter({ hasText: /文字索引完成/ }).waitFor({ timeout: 30000 })
    await addTerm(secondary, 'GND')
    await page.waitForFunction(() => document.querySelector('[data-position="1:GND"]')?.textContent === '1 / 2')
    await secondary.getByTitle('GND · 文档 B · 下一处', { exact: true }).click()
    await page.waitForFunction(() => document.querySelector('[data-position="1:GND"]')?.textContent === '2 / 2')
    assert.equal(await page.evaluate(() => JSON.stringify({ ...localStorage }).includes('1234') || JSON.stringify({ ...sessionStorage }).includes('1234')), false)
    await secondary.close()
    await page.locator('[data-slot="1"] .paper').waitFor()
    assert.equal(await page.getByLabel('文档 B 密码', { exact: true }).count(), 0)
  })
}

test('stale password cancellation cannot destroy a replacement PDF', { timeout: 60000 }, async () => {
  await page.evaluate(() => {
    const original = BroadcastChannel.prototype.postMessage
    BroadcastChannel.prototype.postMessage = function (message) {
      if (message.type === 'file') window.lastFileId = message.file.id
      return original.call(this, message)
    }
  })
  const encrypted = await encryptedPdf()
  await page.locator('[data-slot="1"] input[type=file]').setInputFiles({ name: 'locked-old.pdf', mimeType: 'application/pdf', buffer: encrypted })
  await page.getByLabel('文档 B 密码', { exact: true }).waitFor()
  const old = await page.evaluate(() => window.lastFileId)
  await upload(page, 1, fixture, 'replacement.pdf')
  await page.evaluate(async id => {
    const channel = new BroadcastChannel(`pdf-probe:${new URLSearchParams(location.search).get('session')}`)
    channel.postMessage({ type: 'cancel-file', id })
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    channel.close()
  }, old)
  await addTerm(page, 'GND')
  await page.getByTitle('GND · 文档 B · 下一处', { exact: true }).click()
  assert.equal(await page.locator('[data-position="1:GND"]').textContent(), '2 / 5')
  assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
  assert.equal(await page.getByLabel('文档 B 密码', { exact: true }).count(), 0)
})

test('wrong password does not leak to secondary window and slot A waiting status syncs', { timeout: 60000 }, async () => {
  const encrypted = await encryptedPdf('1.7ext3')
  await addTerm(page, 'GND')
  await page.locator('[data-slot="1"] input[type=file]').setInputFiles({ name: 'wrong-first-B.pdf', mimeType: 'application/pdf', buffer: encrypted })
  await page.getByLabel('文档 B 密码', { exact: true }).fill('wrong')
  await page.locator('[data-slot="1"]').getByRole('button', { name: '解锁打开', exact: true }).click()
  await page.locator('[data-slot="1"]').getByRole('alert').filter({ hasText: '密码错误，请重新输入' }).waitFor()
  const popup = page.waitForEvent('popup')
  await clickViewMenu(page, '双屏窗口')
  const secondary = await popup
  await secondary.getByLabel('文档 B 密码', { exact: true }).waitFor()
  assert.equal(await secondary.getByRole('alert').filter({ hasText: '密码错误，请重新输入' }).count(), 0)
  await page.locator('[data-slot="0"] input[type=file]').setInputFiles({ name: 'locked-A.pdf', mimeType: 'application/pdf', buffer: encrypted })
  await page.getByLabel('文档 A 密码', { exact: true }).waitFor()
  await secondary.waitForFunction(() => document.querySelector('.term-result .document-result')?.textContent?.includes('等待密码'))
  await secondary.close()
})

test('three reading modes support wheel navigation and closing a document', { timeout: 90000 }, async () => {
  const pane = page.locator('[data-slot="0"]'), scroll = pane.locator('.pdf-scroll')
  await scroll.evaluate(element => { element.scrollTop = element.scrollHeight })
  await scroll.dispatchEvent('wheel', { deltaY: 120 })
  assert.equal(await pane.getByRole('spinbutton', { name: '文档 A 页码', exact: true }).inputValue(), '1')
  await togglePaneContinuous(pane)
  await page.waitForFunction(() => document.querySelector('[data-slot="0"] .page-flow .textLayer span'))
  assert.equal(await pane.getAttribute('data-reading-mode'), 'continuous-scroll')
  const second = pane.locator('[data-flow-page="2"]')
  await second.scrollIntoViewIfNeeded()
  await page.waitForFunction(() => document.querySelector('[aria-label="文档 A 页码"]').value === '2')
  await second.locator('.textLayer span').filter({ hasText: /^GND$/ }).click()
  await page.waitForFunction(() => document.querySelector('[data-position="0:GND"]')?.textContent?.trim() === '5 / 5')
  await togglePaneContinuous(pane)
  await page.waitForFunction(() => document.querySelector('[data-slot="0"] .paper[data-page="2"] .textLayer span'))
  assert.equal(await pane.getAttribute('data-reading-mode'), 'off')
  await page.getByRole('button', { name: '偏好设置' }).click()
  await page.getByLabel('阅读模式', { exact: true }).selectOption('wheel-page')
  await page.getByRole('button', { name: '关闭设置' }).click()
  await pane.getByRole('spinbutton', { name: '文档 A 页码', exact: true }).fill('1')
  await page.waitForFunction(() => document.querySelector('[data-slot="0"] .paper')?.dataset.renderedPage === '1')
  await scroll.evaluate(element => { element.scrollTop = element.scrollHeight })
  await scroll.dispatchEvent('wheel', { deltaY: 120 })
  await page.waitForFunction(() => document.querySelector('[aria-label="文档 A 页码"]').value === '2')
  await page.getByRole('button', { name: '关闭文档 A', exact: true }).click()
  await pane.getByRole('heading', { name: '尚未打开 PDF' }).waitFor()
  assert.equal(await pane.locator('.paper').count(), 0)
  assert.equal(await pane.locator('.pane-status').textContent(), '未加载')
  assert.ok((await page.evaluate(() => window.workerCounts.terminated)) >= 1)
})

test('continuous flow virtualizes mixed pages while retaining a cross-page selection', { timeout: 90000 }, async () => {
  const document = await PDFDocument.create(), font = await document.embedFont(StandardFonts.Helvetica)
  for (let index = 0; index < 20; index++) {
    const drawing = document.addPage(index % 2 ? [1000, 500] : [640, 800])
    drawing.drawText(`PAGE${index + 1}`, { x: 80, y: 350, size: 16, font })
  }
  await upload(page, 0, Buffer.from(await document.save()), 'mixed-pages.pdf')
  const pane = page.locator('[data-slot="0"]')
  await togglePaneContinuous(pane)
  await page.waitForFunction(() => document.querySelectorAll('[data-slot="0"] [data-flow-page="2"] .textLayer span').length > 0)
  const selected = await pane.evaluate(element => {
    const first = element.querySelector('[data-flow-page="1"] .textLayer span').firstChild
    const last = element.querySelector('[data-flow-page="2"] .textLayer span').firstChild
    const range = window.document.createRange()
    range.setStart(first, 0); range.setEnd(last, last.textContent.length)
    getSelection().removeAllRanges(); getSelection().addRange(range)
    return getSelection().toString()
  })
  assert.ok(selected.includes('PAGE1') && selected.includes('PAGE2'))
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await pane.locator('.pdf-scroll').evaluate(element => { element.scrollTop = element.scrollHeight })
  await page.waitForFunction(() => document.querySelector('[data-slot="0"] .paper[data-page="20"]')?.dataset.renderPhase === 'ready')
  assert.equal(await pane.locator('.paper[data-page="1"]').count(), 1)
  assert.equal(await page.evaluate(() => getSelection().toString()), selected)
  await page.evaluate(() => getSelection().removeAllRanges())
  await page.waitForFunction(() => !document.querySelector('[data-slot="0"] .paper[data-page="1"]'))
  assert.ok(await pane.locator('.page-flow .paper').count() <= 5)
  assert.ok(await pane.locator('.page-slot').count() <= 5)
  await pane.getByRole('spinbutton', { name: '文档 A 缩放百分比', exact: true }).fill('10')
  await pane.getByRole('spinbutton', { name: '文档 A 页码', exact: true }).fill('1')
  await page.waitForFunction(() => document.querySelectorAll('[data-slot="0"] .page-flow .paper').length > 3)
  assert.deepEqual(await pane.locator('.page-slot').evaluateAll(elements => elements.slice(0, 2).map(element => element.getBoundingClientRect().height)), [80, 50])
  await page.screenshot({ path: 'artifacts/viewer-continuous-desktop.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  await page.screenshot({ path: 'artifacts/viewer-continuous-mobile.png' })
})

test('continuous wheel zoom keeps cursor PDF anchor across frames, rotations, mixed pages and page gaps', { timeout: 90000 }, async () => {
  const specs = [[640, 800], [1000, 500], [640, 800], [800, 640]]
  const document = await PDFDocument.create(), font = await document.embedFont(StandardFonts.Helvetica)
  specs.forEach(([width, height], index) => {
    const drawing = document.addPage([width, height])
    drawing.drawText(`ZOOM_PAGE_${index + 1}`, { x: Math.round(width * 0.35), y: Math.round(height * 0.45), size: 16, font })
  })
  await upload(page, 0, Buffer.from(await document.save()), 'continuous-zoom.pdf')
  const pane = page.locator('[data-slot="0"]'), scroll = pane.locator('.pdf-scroll')
  await togglePaneContinuous(pane)
  await page.waitForFunction(() => document.querySelectorAll('[data-slot="0"] [data-flow-page="2"] .textLayer span').length > 0)

  async function assertAnchoredBurst({ pageNum, baseSize, rotation, steps, inGap = false, startScale = 150, offsetX = 135, offsetY = 165 }) {
    await pane.getByRole('spinbutton', { name: '文档 A 缩放百分比', exact: true }).fill(String(startScale))
    if (!await pane.locator(`[data-flow-page="${pageNum}"]`).count()) {
      await pane.getByRole('spinbutton', { name: '文档 A 页码', exact: true }).fill(String(pageNum))
    }
    await pane.locator(`[data-flow-page="${pageNum}"]`).waitFor()
    await scroll.evaluate((element, { pageNum, inGap, offsetY }) => {
      const slot = element.querySelector(`[data-flow-page="${pageNum}"]`)
      const top = element.scrollTop + slot.getBoundingClientRect().top - element.getBoundingClientRect().top
      element.scrollLeft = 180
      element.scrollTop = inGap
        ? top + slot.offsetHeight + 8 - offsetY
        : top + Math.min(220, slot.offsetHeight * 0.45) - offsetY + 60
    }, { pageNum, inGap, offsetY })
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 160)))
    const bounds = await scroll.boundingBox()
    const clientX = Math.round(bounds.x + offsetX), clientY = Math.round(bounds.y + offsetY)
    await page.mouse.move(clientX, clientY)

    const anchor = await scroll.evaluate((element, { pageNum, baseSize, rotation, clientX, clientY, inGap }) => {
      const slot = element.querySelector(`[data-flow-page="${pageNum}"]`)
      const rect = slot.getBoundingClientRect()
      const [W, H] = baseSize
      const u = (clientX - rect.left) / rect.width
      const v = inGap ? 1 : (clientY - rect.top) / rect.height
      const gapY = inGap ? clientY - rect.bottom : 0
      let pdfX, pdfY
      if (rotation === 0) { pdfX = u * W; pdfY = (1 - v) * H }
      else if (rotation === 90) { pdfX = v * W; pdfY = u * H }
      else if (rotation === 180) { pdfX = (1 - u) * W; pdfY = v * H }
      else { pdfX = (1 - v) * W; pdfY = (1 - u) * H }
      window.__zoomSamples = []
      window.__zoomSampling = true
      const record = source => {
        const current = element.querySelector(`[data-flow-page="${pageNum}"]`)
        if (!current) return
        const box = current.getBoundingClientRect()
        let nu, nv
        if (rotation === 0) { nu = pdfX / W; nv = (H - pdfY) / H }
        else if (rotation === 90) { nu = pdfY / H; nv = pdfX / W }
        else if (rotation === 180) { nu = (W - pdfX) / W; nv = pdfY / H }
        else { nu = (H - pdfY) / H; nv = (W - pdfX) / W }
        const sx = box.left + nu * box.width
        const sy = box.top + nv * box.height + gapY
        window.__zoomSamples.push({
          source,
          dx: sx - clientX,
          dy: sy - clientY,
          scrollLeft: element.scrollLeft,
          scrollTop: element.scrollTop,
          slotWidth: box.width,
        })
      }
      const tick = () => {
        if (!window.__zoomSampling) return
        record('raf')
        requestAnimationFrame(tick)
      }
      window.__zoomOnScroll = () => record('scroll')
      element.addEventListener('scroll', window.__zoomOnScroll, { passive: true })
      record('initial')
      requestAnimationFrame(tick)
      return { pdfX, pdfY, gapY }
    }, { pageNum, baseSize, rotation, clientX, clientY, inGap })
    if (inGap) assert.ok(anchor.gapY > 0 && anchor.gapY < 20, `Expected cursor in the inter-page gap, got ${anchor.gapY}`)

    for (const batch of steps) {
      if (Array.isArray(batch)) {
        await scroll.evaluate((element, { deltas, clientX, clientY }) => {
          for (const deltaY of deltas) {
            element.dispatchEvent(new WheelEvent('wheel', { deltaY, ctrlKey: true, clientX, clientY, bubbles: true, cancelable: true }))
          }
        }, { deltas: batch, clientX, clientY })
      } else {
        await page.keyboard.down('Control')
        await page.mouse.wheel(0, batch)
        await page.keyboard.up('Control')
      }
    }
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 220)))
    const samples = await scroll.evaluate(element => {
      window.__zoomSampling = false
      element.removeEventListener('scroll', window.__zoomOnScroll)
      return window.__zoomSamples
    })
    assert.ok(samples.length >= 3)
    const worst = samples.reduce((acc, item) => Math.max(Math.abs(item.dx), Math.abs(item.dy)) > Math.max(Math.abs(acc.dx), Math.abs(acc.dy)) ? item : acc, samples[0])
    assert.ok(Math.abs(worst.dx) <= 2 && Math.abs(worst.dy) <= 2,
      `Anchor drifted on page ${pageNum} (rot=${rotation}, gap=${inGap}): worst=${JSON.stringify(worst)}, anchor=${JSON.stringify(anchor)}`)
  }

  // 1. Page 2 (mixed landscape 1000x500): zoom in burst, same-frame multi-wheel, zoom out, rapid direction reversal, plus scrollbar threshold crossing.
  await assertAnchoredBurst({ pageNum: 2, baseSize: specs[1], rotation: 0, startScale: 60, offsetX: 110, offsetY: 140, steps: [[-100, -100], -100, -100, 100, -100] })
  await assertAnchoredBurst({ pageNum: 2, baseSize: specs[1], rotation: 0, startScale: 160, steps: [[-100, -100, -100], -100, 100, [100, -100, 100], 100] })

  // 2. Pointer on second simultaneously visible page (Page 3 while Page 2 is also visible) and inside the 20px inter-page gap.
  await assertAnchoredBurst({ pageNum: 3, baseSize: specs[2], rotation: 0, startScale: 80, offsetX: 145, offsetY: 320, steps: [-100, [-100, -100], 100] })
  await assertAnchoredBurst({ pageNum: 2, baseSize: specs[1], rotation: 0, startScale: 150, inGap: true, offsetX: 150, offsetY: 180, steps: [-100, -100, 100] })

  // 3. Rotated 90deg and 270deg on mixed-size pages.
  await pane.getByTitle('顺时针旋转 90°').click()
  await page.waitForFunction(() => document.querySelector('[data-slot="0"]')?.getAttribute('data-rotation') === '90')
  await assertAnchoredBurst({ pageNum: 2, baseSize: specs[1], rotation: 90, startScale: 150, steps: [[-100, -100], 100, -100] })
  await pane.getByTitle('顺时针旋转 90°').click()
  await pane.getByTitle('顺时针旋转 90°').click()
  await page.waitForFunction(() => document.querySelector('[data-slot="0"]')?.getAttribute('data-rotation') === '270')
  await assertAnchoredBurst({ pageNum: 4, baseSize: specs[3], rotation: 270, startScale: 150, steps: [-100, [-100, 100], 100] })

  // 4. Top-left boundary clamping remains valid without NaN or negative scroll offsets.
  await scroll.evaluate(element => element.scrollTo(0, 0))
  await page.mouse.move(Math.round((await scroll.boundingBox()).x + 40), Math.round((await scroll.boundingBox()).y + 40))
  await page.keyboard.down('Control'); await page.mouse.wheel(0, 100); await page.keyboard.up('Control')
  const clamped = await scroll.evaluate(element => ({ left: element.scrollLeft, top: element.scrollTop }))
  assert.ok(Number.isFinite(clamped.left) && Number.isFinite(clamped.top) && clamped.left >= 0 && clamped.top >= 0)
})

test('temporary ink follows PDF coordinates, detaches with B and never repaints the PDF when drawing', { timeout: 60000 }, async () => {
  const header = page.locator('.app-header')
  const pane = page.locator('[data-slot="1"]')
  assert.equal(await pane.locator('.pane-toolbar').getByRole('button', { name: '临时画笔' }).count(), 0)
  await header.getByRole('button', { name: '临时画笔', exact: true }).click()
  const headerLayout = await header.evaluate(el => {
    const rect = el.getBoundingClientRect()
    const actions = el.querySelector('.header-actions')
    const settingsBtn = el.querySelector('button[aria-label="偏好设置"]')?.getBoundingClientRect()
    return {
      height: Math.round(rect.height),
      overflow: el.scrollWidth - el.clientWidth,
      actionsOverflow: actions ? actions.scrollWidth - actions.clientWidth : 0,
      compact: el.classList.contains('is-compact'),
      settingsOnSingleRow: Boolean(settingsBtn && settingsBtn.top >= rect.top && settingsBtn.bottom <= rect.bottom + 1),
    }
  })
  assert.equal(headerLayout.height, 58)
  assert.ok(headerLayout.overflow <= 1 && headerLayout.actionsOverflow <= 1, JSON.stringify(headerLayout))
  assert.equal(headerLayout.settingsOnSingleRow, true)
  await header.getByLabel('画笔粗细').selectOption('1')
  const layer = pane.locator('.ink-layer')
  await layer.waitFor()
  const paper = pane.locator('.paper').first()
  await pane.locator('.detail-canvas').first().waitFor({ state: 'visible' })
  await page.evaluate(async bytes => {
    const dependency = performance.getEntriesByType('resource').find(entry => new URL(entry.name).pathname.endsWith('/pdfjs-dist.js'))
    const { getDocument } = await import(dependency.name)
    const task = getDocument({ data: new Uint8Array(bytes) })
    const proto = Object.getPrototypeOf(await (await task.promise).getPage(1))
    await task.destroy()
    const original = proto.render
    window.inkRenders = 0
    proto.render = function (...args) { window.inkRenders++; return original.apply(this, args) }
  }, [...fixture])
  const p = await layer.boundingBox()
  const x = p.x + 45, y = p.y + 55
  await page.mouse.move(x, y); await page.mouse.down()
  await page.mouse.move(x + 40, y + 10, { steps: 8 }); await page.mouse.up()
  const stroke = pane.locator('path[data-stroke]')
  await stroke.waitFor()
  const d = await stroke.getAttribute('d')
  assert.equal(await page.evaluate(() => window.inkRenders), 0)
  assert.equal(await stroke.getAttribute('stroke-width'), '1')
  const start = await stroke.evaluate(el => { const { x, y } = el.getPointAtLength(0).matrixTransform(el.getScreenCTM()); return { x, y } })
  assert.ok(Math.hypot(start.x - x, start.y - y) < 1)
  await header.getByText('橡皮', { exact: true }).click()
  // Click 6px away from the thin 1pt stroke to verify generous eraser hit radius
  await page.mouse.click(start.x, start.y + 6)
  await stroke.waitFor({ state: 'detached' })
  await header.getByRole('button', { name: '撤销笔迹', exact: true }).click()
  await stroke.waitFor()
  // Swipe across the middle of the stroke to verify drag-to-erase
  await page.mouse.move(x + 20, y - 15); await page.mouse.down()
  await page.mouse.move(x + 20, y + 25, { steps: 6 }); await page.mouse.up()
  await stroke.waitFor({ state: 'detached' })
  await header.getByRole('button', { name: '撤销笔迹', exact: true }).click()
  await page.keyboard.press('Escape')
  assert.equal(await stroke.getAttribute('d'), d)
  assert.equal(await layer.evaluate(el => getComputedStyle(el).pointerEvents), 'none')
  page.once('dialog', dialog => dialog.dismiss())
  await pane.getByRole('button', { name: '关闭文档 B' }).click()
  assert.equal(await stroke.getAttribute('d'), d)
  const before = await stroke.evaluate(el => el.getScreenCTM().a)
  await pane.getByTitle('顺时针旋转 90°').click()
  await page.waitForFunction(a => {
    const m = document.querySelector('[data-slot="1"] path[data-stroke]')?.getScreenCTM()
    return m && Math.abs(m.a) < 0.001 && Math.abs(m.b - a) < 0.01
  }, before)
  await pane.getByTitle('下一页').click()
  await stroke.waitFor({ state: 'detached' })
  await pane.getByTitle('上一页').click()
  await stroke.waitFor()
  const popup = page.waitForEvent('popup')
  await clickViewMenu(page, '双屏窗口')
  const secondary = await popup
  const b = secondary.locator('[data-slot="1"]')
  const secondaryHeader = secondary.locator('.app-header')
  assert.equal(await b.locator('path[data-stroke]').getAttribute('d'), d)
  await secondaryHeader.getByRole('button', { name: '临时画笔', exact: true }).click()
  await secondaryHeader.getByRole('button', { name: '撤销笔迹', exact: true }).click()
  await b.locator('path[data-stroke]').waitFor({ state: 'detached' })
  await secondary.close()
  await paper.waitFor()
  assert.equal(await stroke.count(), 0)
})

test('update modal renders formatted markdown notes with safe links and double-click detach opens one window', { timeout: 60000 }, async () => {
  const sampleNotes = [
    '## 更新内容（v1.1.6）',
    '',
    '- **临时讲解画笔**：支持选色、粗细、橡皮与撤销。',
    '- **外部打开可靠性**：修复并发替换与取消回执。',
    '- **增量搜索与内存优化**：大文件加载更省内存。',
    '',
    '## 下载与升级说明',
    '',
    '- **v1.1.3 及以上用户可在线升级**。',
    '- **v1.1.2 及更早版本请手动下载**：解压 `PDF-Cross-Probe-1.1.6-win-x64.zip` 后运行 `PDF Cross Probe.exe`。',
    '- 查看 [v1.1.6](https://github.com/Tony9193/pdf-cross-probe/releases/tag/v1.1.6) 或 [最新版](https://github.com/Tony9193/pdf-cross-probe/releases/latest)，外链 [忽略](https://example.com)，图片 ![x](https://example.com/a.png)。',
  ].join('\n')
  const testPage = await context.newPage()
  await testPage.addInitScript(notes => {
    window.__openedTargets = []
    window.pdfCrossProbeDesktop = {
      isDesktop: true,
      openNewWindow: async () => {},
      getUpdateStatus: async () => ({ phase: 'available', currentVersion: '1.1.5', version: '1.1.6', notes }),
      checkForUpdates: async () => ({ phase: 'available', currentVersion: '1.1.5', version: '1.1.6', notes }),
      downloadUpdate: async () => ({ phase: 'available', currentVersion: '1.1.5', version: '1.1.6', notes }),
      cancelUpdate: async () => ({ phase: 'available', currentVersion: '1.1.5', version: '1.1.6', notes }),
      installUpdate: async () => ({ phase: 'available', currentVersion: '1.1.5', version: '1.1.6', notes }),
      openUpdatePage: async target => { window.__openedTargets.push(target ?? 'default') },
      onUpdateStatus: () => () => {},
      consumeLaunchQueue: async () => [],
      onLaunchFiles: () => () => {},
      reportWorkspaceState: async () => {},
      getExternalOpenRequest: async () => null,
      resolveExternalOpen: async () => ({ ok: true }),
      onExternalOpenRequest: () => () => {},
      getShellStatus: async () => ({ supported: true, enabled: false, executablePath: 'test.exe' }),
      setShellIntegration: async () => { throw new Error('policy blocked') },
    }
  }, sampleNotes)
  await testPage.goto(url)
  await testPage.getByRole('button', { name: '偏好设置', exact: true }).click()
  await testPage.getByRole('button', { name: '注册右键与打开方式' }).click()
  await testPage.getByRole('alert').filter({ hasText: '无法更新系统右键关联' }).waitFor()
  await testPage.getByRole('button', { name: '检查更新', exact: true }).click()
  const updateModal = testPage.getByRole('dialog', { name: '软件更新' })
  await updateModal.waitFor()
  const notesBox = updateModal.locator('.update-notes')
  assert.equal(await notesBox.locator('h3').count(), 2)
  assert.equal(await notesBox.locator('ul').count(), 2)
  assert.ok(await notesBox.locator('strong').count() >= 5)
  assert.ok(await notesBox.locator('code').filter({ hasText: 'PDF-Cross-Probe-1.1.6-win-x64.zip' }).count() >= 1)
  assert.equal(await notesBox.locator('img').count(), 0)
  const text = await notesBox.textContent()
  assert.ok(!text.includes('## '))
  assert.ok(!text.includes('**'))
  assert.equal(await notesBox.getByRole('button', { name: '忽略' }).count(), 0)
  await notesBox.getByRole('button', { name: 'v1.1.6', exact: true }).click()
  await notesBox.getByRole('button', { name: '最新版', exact: true }).click()
  await updateModal.getByRole('button', { name: 'GitHub 手动下载' }).click()
  assert.deepEqual(await testPage.evaluate(() => window.__openedTargets), ['1.1.6', 'latest', 'default'])
  await testPage.close()

  // Rapid double-invocation on 双屏窗口 opens only one popup without false popup-blocked errors.
  const popups = []
  page.on('popup', win => popups.push(win))
  await page.getByRole('button', { name: '视图与窗口', exact: true }).click()
  const detachBtn = page.getByRole('menu', { name: '视图与窗口菜单' }).getByRole('menuitem', { name: '双屏窗口' })
  await detachBtn.evaluate(el => { el.click(); el.click() })
  await page.waitForFunction(() => document.querySelector('button[aria-label="恢复双栏"]') !== null)
  assert.equal(popups.length, 1)
  assert.equal(await page.locator('.error').count(), 0)
  await page.getByRole('button', { name: '恢复双栏', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('button[aria-label="恢复双栏"]') === null)
  await popups[0].waitForEvent('close').catch(() => {})
})

test('detaching B preserves its page, zoom and reading position', { timeout: 60000 }, async () => {
  const pane = page.locator('[data-slot="1"]')
  await pane.getByRole('spinbutton', { name: '文档 B 页码', exact: true }).fill('2')
  await page.waitForFunction(() => document.querySelector('[data-slot="1"] .paper')?.dataset.renderedPage === '2')
  await pane.getByRole('spinbutton', { name: '文档 B 缩放百分比', exact: true }).fill('400')
  await pane.locator('.pdf-scroll').evaluate(element => element.scrollTo(800, 950))
  const point = async target => target.locator('[data-slot="1"] .pdf-scroll').evaluate(element => {
    const scale = Number(element.closest('.pdf-pane').querySelector('.zoom-value').value) / 100
    const style = getComputedStyle(element)
    return { x: (element.scrollLeft + element.clientWidth / 2 - parseFloat(style.paddingLeft)) / scale,
      y: (element.scrollTop + element.clientHeight / 2 - parseFloat(style.paddingTop)) / scale }
  })
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 250)))
  const before = await point(page)
  const popup = page.waitForEvent('popup')
  await clickViewMenu(page, '双屏窗口')
  const secondary = await popup
  await secondary.waitForFunction(() => document.querySelector('[aria-label="文档 B 缩放百分比"]')?.value === '400')
  await secondary.waitForFunction(() => document.querySelector('[data-slot="1"] .paper')?.dataset.renderedPage === '2')
  await secondary.evaluate(() => new Promise(resolve => setTimeout(resolve, 250)))
  const after = await point(secondary)
  assert.ok(Math.abs(after.x - before.x) < 2 && Math.abs(after.y - before.y) < 2, JSON.stringify({ before, after }))
  await secondary.close()
  await page.waitForFunction(() => document.querySelector('[aria-label="文档 B 缩放百分比"]')?.value === '400')
})

test('settings dialog, theme switch, sidebar collapse, pane swap, 90deg rotation and shortcuts work smoothly', { timeout: 60000 }, async () => {
  assert.equal(await page.evaluate(() => document.documentElement.dataset.style), 'material_1')
  assert.equal(await page.locator('.app-header').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(63, 81, 181)')
  const viewBtnColors = await page.getByRole('button', { name: '视图与窗口', exact: true }).evaluate(el => {
    const s = getComputedStyle(el)
    return { bg: s.backgroundColor, color: s.color }
  })
  assert.deepEqual(viewBtnColors, { bg: 'rgba(0, 0, 0, 0)', color: 'rgb(255, 255, 255)' })
  await page.locator('img.brand-badge').evaluate(img => img.decode())
  await addTerm(page, 'GND')
  await page.waitForFunction(() => document.querySelector('[data-position="0:GND"]')?.textContent === '1 / 5')
  await page.screenshot({ path: 'artifacts/material-1-light.png' })
  await page.keyboard.press('F3')
  await page.waitForFunction(() => document.querySelector('[data-position="0:GND"]')?.textContent === '2 / 5')
  await page.keyboard.press('Shift+F3')
  await page.waitForFunction(() => document.querySelector('[data-position="0:GND"]')?.textContent === '1 / 5')
  await page.getByRole('button', { name: '收起搜索栏' }).click()
  await page.waitForFunction(() => document.querySelector('.search-sidebar')?.classList.contains('is-collapsed'))
  await page.keyboard.press(`${modKey}+f`)
  await page.waitForFunction(() => !document.querySelector('.search-sidebar')?.classList.contains('is-collapsed') && document.activeElement?.getAttribute('aria-label') === '关键词')
  await page.keyboard.press('Escape')
  const beforeSwapA = await page.locator('[data-slot="0"]').boundingBox()
  const beforeSwapB = await page.locator('[data-slot="1"]').boundingBox()
  assert.ok(beforeSwapA.x < beforeSwapB.x)
  await clickViewMenu(page, /互换 A\/B/)
  const afterSwapA = await page.locator('[data-slot="0"]').boundingBox()
  const afterSwapB = await page.locator('[data-slot="1"]').boundingBox()
  assert.ok(afterSwapB.x < afterSwapA.x)
  await page.keyboard.press('Alt+s')
  const restoredA = await page.locator('[data-slot="0"]').boundingBox()
  const restoredB = await page.locator('[data-slot="1"]').boundingBox()
  assert.ok(restoredA.x < restoredB.x)
  const paperBefore = await page.locator('[data-slot="0"] .paper').boundingBox()
  await page.locator('[data-slot="0"]').getByTitle('顺时针旋转 90°').click()
  await page.waitForFunction(() => document.querySelector('[data-slot="0"]')?.getAttribute('data-rotation') === '90')
  await page.waitForFunction(prevW => Math.abs((document.querySelector('[data-slot="0"] .paper')?.getBoundingClientRect().height ?? 0) - prevW) < 5, paperBefore.width)
  await page.locator('[data-slot="0"] .textLayer span').filter({ hasText: /^3501$/ }).click()
  assert.equal(await termResult(page, 'R3501').count(), 1)
  await page.getByRole('button', { name: '偏好设置' }).click()
  const dialog = page.getByRole('dialog', { name: '偏好设置' })
  await dialog.waitFor()
  await dialog.getByRole('radio', { name: '暗黑 CAD' }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark')
  assert.equal(await dialog.getByRole('radio', { name: /Material 1/ }).getAttribute('aria-checked'), 'true')
  assert.equal(await page.locator('.app-header').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(40, 53, 147)')
  await page.screenshot({ path: 'artifacts/material-1-dark.png' })
  await dialog.getByRole('radio', { name: /Windows 11/ }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.style), 'win11')
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()), '#60cdff')
  await dialog.getByRole('radio', { name: /Material You/ }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.style), 'material_you')
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()), '#d0bcff')
  await dialog.getByRole('radio', { name: /Catppuccin/ }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.style), 'catppuccin')
  await dialog.getByRole('radio', { name: /护眼暖纸/ }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.style), 'solarized')
  await dialog.getByLabel('聚光灯遮罩浓度').fill('75')
  await dialog.getByLabel('聚光灯遮罩浓度').dispatchEvent('change')
  assert.ok((await dialog.textContent()).includes('从资源管理器打开 PDF 时每次选择工作区'))
  assert.equal(await dialog.locator('[aria-label="外部打开面板分配策略"]').count(), 0)
  await dialog.getByRole('radio', { name: '浅色清爽' }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light')
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()), '#fdf6e3')
  await dialog.getByRole('radio', { name: /经典工程/ }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.style), 'classic')
  await dialog.getByRole('button', { name: '关闭设置' }).click()
  assert.equal(await dialog.count(), 0)
  await page.reload()
  await page.locator('html[data-style="classic"]').waitFor({ state: 'attached' })
})

test('external open selector handles legacy settings migration, replacement confirmation, races, mobile layout and collapsed replacements', { timeout: 60000 }, async () => {
  const custom = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const tab = await custom.newPage()
  try {
    await tab.addInitScript(() => {
      localStorage.setItem('pdf-cross-probe:settings:v1', JSON.stringify({
        theme: 'dark',
        externalOpenPolicy: 'single-a-dual-ab',
        dimOpacity: 0.7,
      }))
      window.__resolvedDecisions = []
      window.__externalListeners = []
      window.__launchListeners = []
      window.__currentExternalRequest = {
        requestId: 'req-1',
        token: 'tok-1',
        files: [{ name: 'CE.RK3588.EB701A_SUPER_LONG_SCHEMATIC_DRAWING_REV_B02_20261112.pdf' }],
        preferredSlot: 1,
        paired: false,
        queueRemaining: 1,
        workspaces: [
          {
            sessionId: 'ws-1',
            workspaceNumber: 1,
            isCurrent: true,
            separated: false,
            slots: [
              { status: 'ready', id: 'doc-1a', name: 'Project1_Schematic_A0.pdf' },
              { status: 'empty', id: '', name: '' },
            ],
          },
          {
            sessionId: 'ws-2',
            workspaceNumber: 2,
            isCurrent: false,
            separated: true,
            slots: [
              { status: 'ready', id: 'doc-2a', name: 'Project2_Schematic_Very_Long_Name_V3.pdf' },
              { status: 'password', id: 'doc-2b', name: 'Project2_Silkscreen_Locked.pdf' },
            ],
          },
        ],
      }
      window.pdfCrossProbeDesktop = {
        isDesktop: true,
        openNewWindow: async () => {},
        getUpdateStatus: async () => ({ phase: 'idle', currentVersion: '1.1.0' }),
        checkForUpdates: async () => ({ phase: 'idle', currentVersion: '1.1.0' }),
        downloadUpdate: async () => ({ phase: 'idle', currentVersion: '1.1.0' }),
        cancelUpdate: async () => ({ phase: 'idle', currentVersion: '1.1.0' }),
        installUpdate: async () => ({ phase: 'idle', currentVersion: '1.1.0' }),
        openUpdatePage: async () => {},
        onUpdateStatus: () => () => {},
        consumeLaunchQueue: async () => [],
        onLaunchFiles: callback => {
          window.__launchListeners.push(callback)
          return () => { window.__launchListeners = window.__launchListeners.filter(listener => listener !== callback) }
        },
        reportWorkspaceState: async () => {},
        getExternalOpenRequest: async () => window.__currentExternalRequest,
        resolveExternalOpen: async decision => {
          window.__resolvedDecisions.push(decision)
          window.__currentExternalRequest = null
          for (const fn of window.__externalListeners) fn(null)
          return { ok: true }
        },
        onExternalOpenRequest: callback => {
          window.__externalListeners.push(callback)
          return () => {}
        },
        getShellStatus: async () => ({ supported: true, enabled: true, executablePath: 'PDF Cross Probe.exe' }),
        setShellIntegration: async enabled => ({ supported: true, enabled, executablePath: 'PDF Cross Probe.exe' }),
      }
    })
    await tab.goto(url)
    assert.equal(await tab.evaluate(() => document.documentElement.dataset.theme), 'dark')
    const modal = tab.getByRole('dialog', { name: '选择打开位置' })
    await modal.waitFor()
    assert.ok((await modal.textContent()).includes('还有 1 份待选择'))
    assert.ok((await modal.textContent()).includes('双屏 B 已分离'))
    assert.ok((await modal.textContent()).includes('Project2_Silkscreen_Locked.pdf（等待密码）'))
    await tab.screenshot({ path: 'artifacts/external-selector-desktop.png' })

    await tab.setViewportSize({ width: 390, height: 844 })
    assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth), 390)
    await tab.screenshot({ path: 'artifacts/external-selector-mobile.png' })
    await tab.setViewportSize({ width: 1280, height: 900 })

    // Selecting occupied slot A on workspace 1 opens replacement confirmation showing original filename.
    await modal.getByRole('button', { name: '工作区 1 替换 A' }).click()
    assert.ok((await modal.textContent()).includes('确认替换已有图纸'))
    assert.ok((await modal.textContent()).includes('Project1_Schematic_A0.pdf'))

    // Live slot change while confirmation is open aborts stale confirmation and shows notice.
    await tab.evaluate(() => {
      const updated = structuredClone(window.__currentExternalRequest)
      updated.token = 'tok-2'
      updated.workspaces[0].slots[0] = { status: 'ready', id: 'doc-1a-new', name: 'Changed_Schematic_A1.pdf' }
      window.__currentExternalRequest = updated
      for (const fn of window.__externalListeners) fn(updated)
    })
    await modal.getByRole('alert').filter({ hasText: '目标面板的图纸已发生变化' }).waitFor()
    assert.equal(await modal.getByRole('button', { name: '确认替换' }).count(), 0)

    // Selecting occupied slot B on workspace 2, then workspace 2 closes -> resets confirmation with target-closed notice.
    await modal.getByRole('button', { name: '工作区 2 替换 B' }).click()
    assert.ok((await modal.textContent()).includes('Project2_Silkscreen_Locked.pdf'))
    await tab.evaluate(() => {
      const updated = structuredClone(window.__currentExternalRequest)
      updated.token = 'tok-3'
      updated.workspaces = updated.workspaces.slice(0, 1)
      window.__currentExternalRequest = updated
      for (const fn of window.__externalListeners) fn(updated)
    })
    await modal.getByRole('alert').filter({ hasText: '所选工作区已关闭' }).waitFor()

    // Selecting empty slot B on workspace 1 submits immediately without extra confirmation.
    await modal.getByRole('button', { name: '工作区 1 放入 B' }).click()
    await tab.waitForFunction(() => !document.querySelector('[aria-label="选择打开位置"]'))
    const decisions = await tab.evaluate(() => window.__resolvedDecisions)
    assert.equal(decisions.length, 1)
    assert.deepEqual(decisions[0], {
      requestId: 'req-1',
      token: 'tok-3',
      action: 'open',
      slot: 1,
      target: { sessionId: 'ws-1', expectedSlotIds: ['doc-1a-new', ''] },
    })

    await upload(tab, 0)
    await upload(tab, 1)
    const names = ['drawing 0.pdf', 'drawing 1.pdf']
    for (const slot of [1, 0]) {
      const divider = await tab.getByRole('separator', { name: '调整文档面板大小' }).boundingBox()
      const panes = await tab.locator('.panes').boundingBox()
      await tab.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2)
      await tab.mouse.down()
      await tab.mouse.move(panes.x + (slot === 0 ? 8 : panes.width - 8), divider.y + divider.height / 2, { steps: 10 })
      await tab.mouse.up()
      await tab.waitForFunction(target => document.querySelector(`[data-slot="${target}"]`).getBoundingClientRect().width === 0, slot)
      names[slot] = `replacement-${slot}.pdf`
      await tab.evaluate(({ target, name, bytes }) => {
        for (const listener of window.__launchListeners) listener({ targetSlot: target, files: [{ name, bytes: new Uint8Array(bytes) }] })
      }, { target: slot, name: names[slot], bytes: [...replacement] })
      await tab.waitForFunction(({ target, name }) => document.querySelector(`[data-slot="${target}"] .pane-header strong`)?.textContent === name &&
        document.querySelector(`[data-slot="${target}"] .pane-status`)?.textContent?.includes('文字索引完成'), { target: slot, name: names[slot] })
      await tab.waitForFunction(target => document.querySelector(`[data-slot="${target}"]`).getBoundingClientRect().width > 100, slot, { timeout: 5000 })
      assert.equal(await tab.locator(`[data-slot="${1 - slot}"] .pane-header strong`).textContent(), names[1 - slot])
    }
    assert.equal(await tab.evaluate(() => window.__launchListeners.length), 1)
  } finally {
    await custom.close()
  }
})

test('top-right toolbox icon opens independent tool windows and cross-probes BOM RefDes back to drawings', { timeout: 60000 }, async () => {
  await page.getByRole('button', { name: '工程小工具', exact: true }).click()
  const picker = page.getByRole('dialog', { name: '选择工程小工具' })
  await picker.waitFor()

  // Launch BOM Check tool in a new window and push problem RefDes R3501 back to the main PDF viewer.
  const bomPopupPromise = page.waitForEvent('popup')
  await picker.getByRole('button', { name: /BOM 位号 \/ 用量体检工具/ }).click()
  const bomPage = await bomPopupPromise
  await bomPage.getByRole('heading', { name: 'BOM 位号 / 用量体检工具', exact: true }).waitFor({ timeout: 30000 })
  assert.equal(await bomPage.evaluate(() => document.documentElement.dataset.style), 'material_1')
  assert.equal(await picker.count(), 0)

  const bomCsv = Buffer.from('\uFEFF序号,料号,中文名称,规格,厂商料号,用量,位号\n1,PN-001,贴片电阻 0402,10K 1% 0402,RC0402FR-0710KL,2,R3501\n', 'utf8')
  await bomPage.locator('input[type="file"]').setInputFiles({
    name: 'check-sample.csv',
    mimeType: 'text/csv',
    buffer: bomCsv,
  })
  await bomPage.getByRole('button', { name: /推送问题位号至图纸/ }).waitFor({ timeout: 15000 })
  await bomPage.getByRole('button', { name: /推送问题位号至图纸/ }).click()

  await page.waitForFunction(() => document.querySelector('[data-position="0:R3501"]')?.textContent === '1 / 1')
  assert.equal(await page.locator('[data-position="1:R3501"]').textContent(), '1 / 1')

  // Switch active tool inside the tool window to Resistor Divider & Buck calculator and verify preset + fixed-R solver.
  await bomPage.getByLabel('切换当前窗口工具').selectOption('resistor_divider')
  await bomPage.getByRole('heading', { name: '分压电阻 & Buck / LDO 反馈配比计算器', exact: true }).waitFor()
  await bomPage.getByText('SY8089A').first().waitFor({ timeout: 15000 })
  assert.ok((await bomPage.textContent('body')).includes('49.9 kΩ'))
  await bomPage.close()
})

test('resistor color calculator updates role-specific selectors and reads the bands', { timeout: 30000 }, async () => {
  await page.getByRole('button', { name: '工程小工具', exact: true }).click()
  const popup = page.waitForEvent('popup')
  await page.getByRole('dialog', { name: '选择工程小工具' }).getByRole('button', { name: /电阻色环计算器/ }).click()
  const tool = await popup
  try {
    const results = tool.getByRole('status', { name: '色环计算结果' })
    await results.getByText('4.7 kΩ', { exact: true }).waitFor()
    await results.getByText('±5%', { exact: true }).waitFor()
    await tool.getByLabel('色环数量').selectOption('6')
    await tool.getByLabel('第 4 环 · 倍率').selectOption('silver')
    await tool.getByLabel('第 6 环 · 温度系数').selectOption('red')
    await results.getByText('4.7 Ω', { exact: true }).waitFor()
    await results.getByText('±50 ppm/°C', { exact: true }).waitFor()
    assert.equal(await tool.getByLabel('第 1 环 · 有效数字 1').locator('option[value="black"]').count(), 0)
    await tool.getByLabel('色环数量').selectOption('3')
    await results.getByText('±20%', { exact: true }).waitFor()
    assert.equal(await tool.getByLabel('第 6 环 · 温度系数').count(), 0)
  } finally { await tool.close() }
})

test('Smart PDF component annotations support toolbar mode, hover dwell settle, click-to-pin smart card, and optional search', { timeout: 60000 }, async () => {
  const pdfLiteral = value => PDFString.of(value.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)'))
  const schDoc = await PDFDocument.create()
  const font = await schDoc.embedFont(StandardFonts.Helvetica)
  const schPage = schDoc.addPage([640, 800])
  schPage.drawText('CR1', { x: 110, y: 615, size: 13, font })
  schPage.drawText('RR3', { x: 240, y: 615, size: 13, font })

  const capMenuJs = 'function ShowCompProps_CAP001(){var sChoice = app.popUpMenu("Comment: \\u7247\\u5F0F\\u9676\\u74F7\\u7535\\u5BB9,MC,50V,100pF,\\u00B15%,NPO,0201,SMD,TP","Component Kind: Standard","Footprint: C0201","Ibis Model: ","Library Name: D_Cap.SchLib","Library Reference: 004.003.0000016-D","Simulation: ");}'
  const jsActionRef = schDoc.context.register(schDoc.context.obj({
    S: PDFName.of('JavaScript'),
    JS: pdfLiteral(capMenuJs),
  }))
  const jsNamesRef = schDoc.context.register(schDoc.context.obj({
    Names: [pdfLiteral('ShowCompProps_CAP001'), jsActionRef],
  }))
  schDoc.catalog.set(PDFName.of('Names'), schDoc.context.register(schDoc.context.obj({ JavaScript: jsNamesRef })))

  const capLinkRef = schDoc.context.register(schDoc.context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Link'),
    Rect: [100, 595, 165, 645],
    Border: [0, 0, 0],
    A: { S: PDFName.of('JavaScript'), JS: pdfLiteral('ShowCompProps_CAP001();') },
  }))
  const noteRef = schDoc.context.register(schDoc.context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Square'),
    Rect: [230, 595, 295, 645],
    T: pdfLiteral('HW Review'),
    Contents: pdfLiteral('Keep decoupling close to DDR pin'),
  }))
  schPage.node.set(PDFName.of('Annots'), schDoc.context.obj([capLinkRef, noteRef]))
  const schBuffer = Buffer.from(await schDoc.save())

  const pcbDoc = await PDFDocument.create()
  const pcbFont = await pcbDoc.embedFont(StandardFonts.Helvetica)
  const pcbPage = pcbDoc.addPage([640, 800])
  pcbPage.drawText('CR1 004.003.0000016-D', { x: 120, y: 500, size: 13, font: pcbFont })
  const pcbBuffer = Buffer.from(await pcbDoc.save())

  await page.evaluate(() => {
    window.__copiedValues = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async text => { window.__copiedValues.push(text) } },
    })
  })

  await upload(page, 0, schBuffer, 'smart-schematic.pdf')
  await upload(page, 1, pcbBuffer, 'pcb-bom.pdf')

  const paneA = page.locator('[data-slot="0"]')
  const annotBtn = paneA.getByRole('button', { name: '文档 A 元件注释', exact: true })
  await page.waitForFunction(() => document.querySelector('[data-slot="0"] .annot-count-badge')?.textContent === '2')

  // Default mode: clicking CR1 text inside the annotation rectangle still cross-probes CR1 without opening popups.
  await paneA.locator('.textLayer span').filter({ hasText: /^CR1$/ }).click()
  await page.waitForFunction(() => document.querySelector('[data-position="1:CR1"]')?.textContent === '1 / 1')
  assert.equal(await paneA.locator('.annot-card').count(), 0)

  // Turn on toolbar annotation mode.
  await annotBtn.click()
  assert.equal(await paneA.getAttribute('data-annotation-mode'), 'on')
  assert.equal(await paneA.locator('.annot-hotspot').count(), 2)

  // Hover dwell settle: quick hover (< 450ms) does NOT flash a card; settling >= 450ms previews it.
  const capHotspot = paneA.locator('.annot-hotspot').first()
  const box = await capHotspot.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 140)))
  assert.equal(await paneA.locator('.annot-card').count(), 0, 'Card must not flash immediately on brief hover')

  await paneA.locator('.annot-card.is-preview').waitFor({ timeout: 2000 })
  assert.equal(await capHotspot.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)', 'Hovered annotation hotspot must stay transparent')
  const previewText = await paneA.locator('.annot-card').textContent()
  assert.ok(previewText.includes('片式陶瓷电容,MC,50V,100pF'))
  assert.ok(previewText.includes('004.003.0000016-D'))
  assert.ok(!previewText.includes('Ibis Model'), 'Empty fields are hidden by default')
  assert.ok(previewText.includes('已折叠 2 项空字段'))

  // Moving pointer away dismisses unpinned preview immediately.
  await page.mouse.move(box.x - 30, box.y - 30)
  await page.waitForFunction(() => !document.querySelector('[data-slot="0"] .annot-card'))

  // Clicking pins immediately (0ms), allows expanding empty fields, copying value, and pushing to cross-probe search.
  await capHotspot.click()
  const pinnedCard = paneA.locator('.annot-card.is-pinned')
  await pinnedCard.waitFor()
  await pinnedCard.getByRole('button', { name: /显示空字段/ }).click()
  assert.ok((await pinnedCard.textContent()).includes('Ibis Model'))
  assert.ok((await pinnedCard.textContent()).includes('Simulation'))

  await pinnedCard.getByRole('button', { name: '复制 Library Reference', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.__copiedValues), ['004.003.0000016-D'])

  await pinnedCard.getByRole('button', { name: '搜索 Library Reference', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('[data-position="1:004.003.0000016-D"]')?.textContent === '1 / 1')
  // Optional annotation search is off by default: slot A reports 未命中 until enabled.
  const mpnTerm = page.locator('.term-result').filter({ hasText: '004.003.0000016-D' })
  assert.ok((await mpnTerm.locator('.document-result').first().textContent()).includes('未命中'))

  // Enable optional "含元件注释" checkbox -> slot A immediately matches and highlights the component rectangle.
  await page.locator('.search-annot-toggle input[type="checkbox"]').check()
  await page.waitForFunction(() => document.querySelector('[data-position="0:004.003.0000016-D"]')?.textContent === '1 / 1')
  assert.equal(await paneA.locator('.hit-rectangle.current-hit[data-annotation-hit]').count(), 1)

  // Escape unpins card first, second Escape exits annotation mode; 90deg rotation keeps annotation search hit aligned.
  await page.keyboard.press('Escape')
  assert.equal(await paneA.locator('.annot-card').count(), 0)
  assert.equal(await paneA.getAttribute('data-annotation-mode'), 'on')
  await page.keyboard.press('Escape')
  assert.equal(await paneA.getAttribute('data-annotation-mode'), 'off')

  await paneA.getByTitle('顺时针旋转 90°').click()
  await page.waitForFunction(() => document.querySelector('[data-slot="0"]')?.getAttribute('data-rotation') === '90')
  const rotatedHit = await paneA.locator('.hit-rectangle.current-hit[data-annotation-hit]').boundingBox()
  assert.ok(rotatedHit && Math.abs(rotatedHit.width - 50) < 3 && Math.abs(rotatedHit.height - 65) < 3)

  // First-run onboarding guide modal lets user pick click-only mode, saves once, and does not reappear on reload.
  const guideTab = await context.newPage()
  try {
    await guideTab.setViewportSize({ width: 1024, height: 640 })
    await guideTab.goto(`${url}?guide=1`)
    const guideDialog = guideTab.getByRole('dialog', { name: '新功能使用引导' })
    await guideDialog.waitFor()
    assert.equal(await guideTab.locator('.guide-spotlight-ring').count(), 1)
    assert.equal(await guideDialog.locator('.guide-arrow').count(), 1)
    const [ringBox, dialogBox] = await Promise.all([
      guideTab.locator('.guide-spotlight-ring').boundingBox(),
      guideDialog.boundingBox(),
    ])
    assert.ok(ringBox && dialogBox && dialogBox.y >= ringBox.y + ringBox.height - 1, `Guide dialog must stay below spotlight ring on small screens (ring bottom ${ringBox?.y + ringBox?.height}, dialog top ${dialogBox?.y})`)
    assert.ok((await guideDialog.textContent()).includes('第 1 / 6 步'))
    await guideDialog.getByRole('radio', { name: /仅点击元件弹出/ }).click()
    await guideDialog.getByRole('button', { name: '下一步' }).click()
    assert.ok((await guideDialog.textContent()).includes('第 2 / 6 步'))
    assert.ok((await guideDialog.textContent()).includes('网络追踪'))
    await guideDialog.getByRole('tab', { name: /第 6 步/ }).click()
    assert.ok((await guideDialog.textContent()).includes('第 6 / 6 步'))
    assert.ok((await guideDialog.textContent()).includes('离线工程小工具'))
    await guideDialog.getByRole('button', { name: '保存偏好并开始使用' }).click()
    assert.equal(await guideDialog.count(), 0)
    await guideTab.reload()
    assert.equal(await guideTab.getByRole('dialog', { name: '新功能使用引导' }).count(), 0, 'Guide must not reappear once saved')
    await guideTab.setViewportSize({ width: 1280, height: 900 })

    // With hover preview disabled, lingering on hotspot > 550ms never opens preview, while click still pins.
    await upload(guideTab, 0, schBuffer, 'smart-schematic-clickonly.pdf')
    const guidePane = guideTab.locator('[data-slot="0"]')
    await guidePane.getByRole('button', { name: '文档 A 元件注释', exact: true }).click()
    const hs = guidePane.locator('.annot-hotspot').first()
    const hsBox = await hs.boundingBox()
    await guideTab.mouse.move(hsBox.x + hsBox.width / 2, hsBox.y + hsBox.height / 2)
    await guideTab.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)))
    assert.equal(await guidePane.locator('.annot-card').count(), 0, 'Hover preview must stay off when disabled')
    await hs.click()
    await guidePane.locator('.annot-card.is-pinned').waitFor()
  } finally {
    await guideTab.close()
  }
})

test('Ctrl+P opens print preview with A/B switching, ink/highlight overlays, range validation and tool window print styles', { timeout: 60000 }, async () => {
  await page.evaluate(() => {
    window.__rawPrintCalls = 0
    window.__printReady = null
    window.__finishPrint = null
    window.print = () => {
      window.__rawPrintCalls++
      window.__printReady = true
    }
  })

  // Closing both documents ensures Ctrl+P intercepts default browser printing without opening an empty modal.
  await page.getByRole('button', { name: '关闭文档 A' }).click()
  await page.getByRole('button', { name: '关闭文档 B' }).click()
  const printBtn = page.getByRole('button', { name: '打印', exact: true })
  const penBtn = page.getByRole('button', { name: '临时画笔', exact: true })
  assert.equal(await printBtn.isDisabled(), true)
  const [printBtnBox, penBtnBox] = await Promise.all([printBtn.boundingBox(), penBtn.boundingBox()])
  assert.ok(printBtnBox && penBtnBox && printBtnBox.x + printBtnBox.width <= penBtnBox.x + 1, 'Print button must appear to the left of the pen button')
  await page.keyboard.press(`${modKey}+p`)
  assert.equal(await page.getByRole('dialog', { name: '打印图纸' }).count(), 0)
  assert.equal(await page.evaluate(() => window.__rawPrintCalls), 0)

  // Load a 3-page landscape schematic in A and a 2-page portrait PCB in B.
  const sch = await PDFDocument.create()
  const schFont = await sch.embedFont(StandardFonts.Helvetica)
  for (let i = 1; i <= 3; i++) {
    const p = sch.addPage([840, 560])
    p.drawText(`SCH_P${i} GND`, { x: 100, y: 420, size: 18, font: schFont })
  }
  const pcb = await PDFDocument.create()
  const pcbFont = await pcb.embedFont(StandardFonts.Helvetica)
  for (let i = 1; i <= 2; i++) {
    const p = pcb.addPage([520, 760])
    p.drawText(`PCB_P${i} GND`, { x: 90, y: 500, size: 18, font: pcbFont })
  }
  await upload(page, 0, Buffer.from(await sch.save()), 'revA-sch.pdf')
  await upload(page, 1, Buffer.from(await pcb.save()), 'revA-pcb.pdf')
  assert.equal(await printBtn.isDisabled(), false)
  await printBtn.click()
  const btnDialog = page.getByRole('dialog', { name: '打印图纸' })
  await btnDialog.waitFor()
  await btnDialog.getByRole('button', { name: '关闭打印' }).click()
  await btnDialog.waitFor({ state: 'detached' })

  await addTerm(page, 'GND')
  await page.waitForFunction(() => document.querySelector('[data-position="0:GND"]')?.textContent === '1 / 3')

  // Draw a thick red rectangle on A page 1, rotate A 90deg, and press Ctrl+P directly while in pen mode.
  const paneA = page.locator('[data-slot="0"]')
  await paneA.getByTitle('顺时针旋转 90°').click()
  await page.waitForFunction(() => document.querySelector('[data-slot="0"]')?.getAttribute('data-rotation') === '90')
  await page.getByRole('button', { name: '临时画笔', exact: true }).click()
  await page.getByRole('combobox', { name: '批注形状' }).selectOption('rect')
  await page.getByLabel('画笔粗细').selectOption('4')
  const inkBox = await paneA.locator('.ink-layer').boundingBox()
  await page.mouse.move(inkBox.x + 40, inkBox.y + 40)
  await page.mouse.down()
  await page.mouse.move(inkBox.x + 150, inkBox.y + 130)
  await page.mouse.up()
  await paneA.locator('.ink-layer [data-stroke]').waitFor()

  await page.keyboard.press(`${modKey}+p`)
  const dialog = page.getByRole('dialog', { name: '打印图纸' })
  await dialog.waitFor()
  assert.ok((await dialog.textContent()).includes('已旋转 90°'))

  const previewImg = dialog.locator('.print-preview-img')
  await previewImg.waitFor()
  await page.waitForFunction(() => {
    const img = document.querySelector('.print-modal .print-preview-img')
    return img && img.complete && img.naturalHeight > img.naturalWidth
  })

  const countColorPixels = () => previewImg.evaluate(img => {
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0)
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    let red = 0, tinted = 0, rightHalfTinted = 0
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2]
      if (r > 210 && g < 80 && b < 80) red++
      if (Math.max(r, g, b) - Math.min(r, g, b) > 35) {
        tinted++
        const x = (i / 4) % canvas.width
        if (x >= canvas.width / 2) rightHalfTinted++
      }
    }
    return { red, tinted, rightHalfTinted, src: img.src }
  })

  const withInk = await countColorPixels()
  assert.ok(withInk.red > 80, `Expected red ink pixels in preview, got ${withInk.red}`)

  // Uncheck red-pen ink -> red stroke disappears; check search highlights -> highlight box tint appears.
  const inkCheckbox = dialog.locator('label.setting-toggle').filter({ hasText: '包含红笔批注' }).locator('input[type="checkbox"]')
  const hitCheckbox = dialog.locator('label.setting-toggle').filter({ hasText: '包含当前搜索高亮' }).locator('input[type="checkbox"]')
  await inkCheckbox.uncheck()
  await page.waitForFunction(prevSrc => {
    const img = document.querySelector('.print-modal .print-preview-img')
    return img && img.complete && img.naturalWidth > 0 && img.src !== prevSrc
  }, withInk.src)
  const withoutInk = await countColorPixels()
  assert.equal(withoutInk.red, 0)

  await hitCheckbox.check()
  await page.waitForFunction(prevSrc => {
    const img = document.querySelector('.print-modal .print-preview-img')
    return img && img.complete && img.naturalWidth > 0 && img.src !== prevSrc
  }, withoutInk.src)
  const withHighlights = await countColorPixels()
  assert.ok(withHighlights.tinted > withoutInk.tinted + 100, `Expected search highlight pixels in preview, got ${withHighlights.tinted} vs baseline ${withoutInk.tinted}`)
  assert.ok(withHighlights.rightHalfTinted > withoutInk.rightHalfTinted + 100, `Expected rotated highlight box on the right half where rotated GND text sits, got ${withHighlights.rightHalfTinted}`)

  // Validate multi-page preview navigation (all 3 pages: button, keyboard ArrowRight, and select jump).
  await dialog.getByRole('radio', { name: /全部页面/ }).click()
  const pageSelect = dialog.getByLabel('切换预览页')
  await pageSelect.waitFor()
  assert.equal(await pageSelect.locator('option').count(), 3)
  assert.equal(await dialog.getByRole('button', { name: '预览上一页' }).isDisabled(), true)
  await dialog.getByRole('button', { name: '预览下一页' }).click()
  await dialog.locator('img[alt="第 2 页 打印预览"]').waitFor()
  await page.keyboard.press('ArrowRight')
  await dialog.locator('img[alt="第 3 页 打印预览"]').waitFor()
  assert.equal(await dialog.getByRole('button', { name: '预览下一页' }).isDisabled(), true)
  await pageSelect.selectOption('0')
  await dialog.locator('img[alt="第 1 页 打印预览"]').waitFor()
  await page.screenshot({ path: 'artifacts/print-preview-multipage.png' })

  // Validate custom page range errors and valid multi-page submission.
  await dialog.getByRole('radio', { name: /指定页码/ }).click()
  const rangeInput = dialog.getByLabel('指定打印页码范围')
  await rangeInput.fill('3-1')
  await dialog.getByRole('alert').filter({ hasText: /不能大于结束页/ }).waitFor()
  assert.equal(await dialog.getByRole('button', { name: /^打印/ }).isDisabled(), true)
  await rangeInput.fill('1, 3')
  assert.equal(await dialog.getByRole('button', { name: '打印（2 页）' }).isDisabled(), false)

  // Switch to B and back to A before printing.
  await dialog.getByRole('radio', { name: /revA-pcb\.pdf/ }).click()
  assert.ok((await dialog.textContent()).includes('图纸 B · revA-pcb.pdf'))
  await dialog.getByRole('radio', { name: /revA-sch\.pdf/ }).click()

  await dialog.getByRole('button', { name: '打印（2 页）' }).click()
  await page.waitForFunction(() => window.__printReady === true)
  await page.emulateMedia({ media: 'print' })
  try {
    const stageState = await page.evaluate(() => {
      const stage = document.querySelector('.print-stage')
      const imgs = stage ? [...stage.querySelectorAll('.print-sheet img')] : []
      return {
        printMode: document.documentElement.dataset.printMode ?? null,
        rootDisplay: getComputedStyle(document.getElementById('root')).display,
        stageDisplay: stage ? getComputedStyle(stage).display : null,
        sheetCount: imgs.length,
        allDecoded: imgs.length === 2 && imgs.every(img => img.naturalWidth > 0 && img.naturalHeight > 0),
      }
    })
    assert.deepEqual(stageState, {
      printMode: 'drawing',
      rootDisplay: 'none',
      stageDisplay: 'block',
      sheetCount: 2,
      allDecoded: true,
    })
  } finally {
    await page.emulateMedia({ media: 'screen' })
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  }
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => document.documentElement.dataset.printMode ?? null), null)
  assert.equal(await page.locator('.print-stage').count(), 0)

  // Verify independent ToolWindow dark-mode -> light-contrast multi-page @media print rules & Ctrl+P trigger.
  await page.getByRole('button', { name: '工程小工具', exact: true }).click()
  const toolPopup = page.waitForEvent('popup')
  await page.getByRole('dialog', { name: '选择工程小工具' }).getByRole('button', { name: /BOM 位号 \/ 用量体检工具/ }).click()
  const toolPage = await toolPopup
  try {
    await toolPage.getByRole('heading', { name: 'BOM 位号 / 用量体检工具', exact: true }).waitFor()
    await toolPage.getByRole('button', { name: /外观主题/ }).click()
    assert.equal(await toolPage.evaluate(() => document.documentElement.dataset.theme), 'dark')
    await toolPage.evaluate(() => {
      window.__toolPrinted = 0
      window.print = () => { window.__toolPrinted++ }
    })
    const bomCsv = Buffer.from('\uFEFF序号,料号,中文名称,规格,厂商料号,用量,位号\n1,PN-001,贴片电阻 0402,10K 1% 0402,RC0402FR-0710KL,2,R3501\n', 'utf8')
    await toolPage.locator('input[type="file"]').setInputFiles({ name: 'print-bom.csv', mimeType: 'text/csv', buffer: bomCsv })
    await toolPage.getByText('PN-001').waitFor()
    await toolPage.emulateMedia({ media: 'print' })
    const printStyles = await toolPage.evaluate(() => ({
      bg: getComputedStyle(document.body).backgroundColor,
      bodyOverflow: getComputedStyle(document.querySelector('.tool-window-body')).overflow,
      actionsDisplay: getComputedStyle(document.querySelector('.tool-window-actions')).display,
    }))
    assert.deepEqual(printStyles, { bg: 'rgb(255, 255, 255)', bodyOverflow: 'visible', actionsDisplay: 'none' })
    await toolPage.emulateMedia({ media: 'screen' })
    await toolPage.keyboard.press(`${modKey}+p`)
    await toolPage.waitForFunction(() => window.__toolPrinted === 1)
  } finally {
    await toolPage.close()
  }
})

test('horizontal mirror, dark paper mode, mm/mil ruler calibration and 打勾 checklist work seamlessly', { timeout: 60000 }, async () => {
  const pcb = await PDFDocument.create()
  const font = await pcb.embedFont(StandardFonts.Helvetica)
  const sheet = pcb.addPage([600, 800])
  sheet.drawText('R3501', { x: 80, y: 650, size: 16, font })
  sheet.drawText('C908', { x: 420, y: 300, size: 16, font })
  await upload(page, 1, Buffer.from(await pcb.save()), 'bottom-silk.pdf')

  const paneB = page.locator('[data-slot="1"]')
  const paperB = paneB.locator('.paper')
  const beforeSpanBox = await paneB.locator('.textLayer span').filter({ hasText: /^R3501$/ }).boundingBox()
  const paperBox = await paperB.boundingBox()
  assert.ok(beforeSpanBox.x - paperBox.x < paperBox.width / 2, 'Unmirrored R3501 starts on left half')

  // 1. Horizontal Mirror via toolbar button & H shortcut keeps click-to-probe and highlight aligned on mirrored silkscreen.
  await paneB.getByRole('button', { name: '文档 B 水平镜像', exact: true }).click()
  assert.equal(await paneB.getAttribute('data-mirror'), 'on')
  const mirroredSpanBox = await paneB.locator('.textLayer span').filter({ hasText: /^R3501$/ }).boundingBox()
  assert.ok(mirroredSpanBox.x - paperBox.x > paperBox.width / 2, 'Mirrored R3501 flips to right half')

  await paneB.locator('.textLayer span').filter({ hasText: /^R3501$/ }).click()
  await page.waitForFunction(() => document.querySelector('[data-position="0:R3501"]')?.textContent === '1 / 1')
  const hitBox = await paneB.locator('.hit-rectangle[data-term="R3501"]').boundingBox()
  assert.ok(
    Math.abs(hitBox.x - mirroredSpanBox.x) <= 4 && Math.abs(hitBox.width - mirroredSpanBox.width) <= 6,
    `Highlight must align with mirrored span: hit=${JSON.stringify(hitBox)}, span=${JSON.stringify(mirroredSpanBox)}`,
  )

  // Press H on active pane B to unmirror, then H again to re-mirror.
  await page.keyboard.press('h')
  assert.equal(await paneB.getAttribute('data-mirror'), 'off')
  await page.keyboard.press('h')
  assert.equal(await paneB.getAttribute('data-mirror'), 'on')

  // 2. Dark Paper Mode in Settings inverts only PDF raster layers without inverting highlights.
  await page.getByRole('button', { name: '偏好设置', exact: true }).click()
  const settingsDialog = page.getByRole('dialog', { name: '偏好设置' })
  await settingsDialog.getByLabel('图纸护眼暗底模式').check()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.darkPaper), 'true')
  const filterInfo = await paneB.evaluate(el => ({
    contentFilter: getComputedStyle(el.querySelector('.paper .page-content')).filter,
    highlightFilter: getComputedStyle(el.querySelector('.paper .highlight-layer')).filter,
  }))
  assert.ok(filterInfo.contentFilter.includes('invert'), filterInfo.contentFilter)
  assert.equal(filterInfo.highlightFilter, 'none')
  await settingsDialog.getByRole('button', { name: '关闭设置' }).click()

  // 3. Ruler Measurement (M shortcut & mm/mil switch & scale calibration).
  await page.keyboard.press('m')
  assert.equal(await paneB.getAttribute('data-ruler-mode'), 'on')
  const hud = paneB.getByRole('region', { name: '文档 B 标尺测距' })
  await hud.waitFor()
  const scrollBox = await paneB.locator('.pdf-scroll').boundingBox()
  // Drag exactly 72 CSS px horizontally at 100% scale (= 72 pt = 25.40 mm = 1000.0 mil).
  const startX = scrollBox.x + 80, startY = scrollBox.y + 180
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + 72, startY, { steps: 6 })
  await page.mouse.up()
  assert.ok((await hud.textContent()).includes('25.40 mm'), await hud.textContent())
  await hud.getByRole('button', { name: 'mil', exact: true }).click()
  assert.ok((await hud.textContent()).includes('1000.0 mil'), await hud.textContent())
  await hud.getByRole('button', { name: 'mm', exact: true }).click()
  await hud.getByRole('button', { name: /校准/ }).click()
  await hud.getByLabel('校准实际长度').fill('50.8')
  await hud.getByRole('button', { name: '确定', exact: true }).click()
  assert.ok((await hud.textContent()).includes('50.80 mm'), await hud.textContent())
  await hud.getByRole('button', { name: '恢复 1:1', exact: true }).click()
  assert.ok((await hud.textContent()).includes('25.40 mm'))
  await page.keyboard.press('Escape')
  assert.equal(await paneB.getAttribute('data-ruler-mode'), 'off')

  // 4. Sidebar 打勾 Checklist (Alt+K shortcut, batch paste, click-to-probe, progress filter).
  await page.keyboard.press('Alt+k')
  const input = page.getByLabel('打勾位号输入')
  await input.waitFor()
  await input.fill('C908, R3501, U99')
  await page.getByRole('button', { name: '加入打勾' }).click()
  assert.equal(await page.getByTestId('checklist-progress').textContent(), '0 / 3')
  await page.locator('[data-checklist-item="C908"] .checklist-label-btn').click()
  await page.waitForFunction(() => document.querySelector('[data-slot="1"] .current-hit[data-term="C908"]') !== null)
  await page.getByLabel('打勾 C908').check()
  assert.equal(await page.getByTestId('checklist-progress').textContent(), '1 / 3')
  await page.getByRole('tab', { name: /^未勾/ }).click()
  assert.equal(await page.locator('[data-checklist-item="C908"]').count(), 0)
  assert.equal(await page.locator('[data-checklist-item="R3501"]').count(), 1)
})