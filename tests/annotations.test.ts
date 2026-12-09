import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib'
import { ensurePdfAssets } from '../scripts/prepare-pdf-assets.ts'
import {
  buildMenuAnnotation,
  buildTextAnnotation,
  extractPopUpMenuItems,
  extractZeroArgCalls,
  normalizeRawAnnotations,
  splitFieldLine,
} from '../src/annotations.ts'
import { indexPage, openPdf } from '../src/pdf.ts'
import { AnnotationSearchIndex, DocumentSearchIndex, searchCombined } from '../src/search.ts'

before(() => {
  if (!('toHex' in Uint8Array.prototype)) {
    Object.defineProperty(Uint8Array.prototype, 'toHex', {
      value(this: Uint8Array) {
        return Array.from(this, byte => byte.toString(16).padStart(2, '0')).join('')
      },
    })
  }
  if (!('getOrInsertComputed' in Map.prototype)) {
    Object.defineProperty(Map.prototype, 'getOrInsertComputed', {
      value<K, V>(this: Map<K, V>, key: K, compute: (key: K) => V): V {
        if (this.has(key)) return this.get(key) as V
        const created = compute(key)
        this.set(key, created)
        return created
      },
    })
  }
  ensurePdfAssets()
})

test('statically extracts ShowCompProps zero-arg calls and popUpMenu literals with Unicode escapes', () => {
  const actionScript = '/* comment ShowCompProps_FAKE() */ ShowCompProps_95A1D33E(); app.beep();'
  assert.deepEqual(extractZeroArgCalls(actionScript), ['ShowCompProps_95A1D33E'])

  const fnBody = [
    'function ShowCompProps_95A1D33E(){',
    '  var sChoice = app.popUpMenu(',
    '    "Comment: \\u7247\\u5F0F\\u9676\\u74F7\\u7535\\u5BB9,MC,50V,100pF,\\u00B15%,NPO,0201,SMD,TP",',
    '    "Component Kind: Standard",',
    '    "-",',
    '    "Datasheet: https://example.com/cap.pdf",',
    '    "https://example.org/bare-link",',
    '    "Footprint: C0201",',
    '    "Ibis Model: ",',
    '    "Library Name: D_Cap.SchLib",',
    '    "Library Reference: 004.003.0000016-D",',
    '    ["SubGroup", "Signal Integrity: ", "Value: 10\\u00B5F"],',
    '    dynamicExpr + "ignored"',
    '  );',
    '}',
  ].join('\n')

  assert.deepEqual(extractZeroArgCalls(fnBody), [])
  const items = extractPopUpMenuItems(fnBody)
  assert.deepEqual(items, [
    'Comment: 片式陶瓷电容,MC,50V,100pF,±5%,NPO,0201,SMD,TP',
    'Component Kind: Standard',
    'Datasheet: https://example.com/cap.pdf',
    'https://example.org/bare-link',
    'Footprint: C0201',
    'Ibis Model: ',
    'Library Name: D_Cap.SchLib',
    'Library Reference: 004.003.0000016-D',
    'SubGroup',
    'Signal Integrity: ',
    'Value: 10µF',
  ])

  const built = buildMenuAnnotation('163R', 'Link', [100, 200, 140, 230], items)
  assert.ok(built)
  assert.equal(built.kind, 'component-params')
  assert.deepEqual(built.fields.find(f => f.key === 'Datasheet'), { key: 'Datasheet', value: 'https://example.com/cap.pdf' })
  assert.deepEqual(built.fields.find(f => f.key === '链接'), { key: '链接', value: 'https://example.org/bare-link' })
  assert.deepEqual(built.fields.find(f => f.key === 'Ibis Model'), { key: 'Ibis Model', value: '' })
  assert.ok(!built.searchText.includes('Ibis Model'), 'Empty parameter labels must not pollute searchText')
  assert.ok(built.searchText.includes('004.003.0000016-D'))
})

test('supports popUpMenuEx cName items and distinguishes structured tooltips from freeform notes', () => {
  const exItems = extractPopUpMenuItems(
    'app.popUpMenuEx({ cName: "Part: U10" }, { cName: "-" }, { cName: "Footprint: QFN-48", oSubMenu: [{ cName: "DNI: Yes" }] })',
  )
  assert.deepEqual(exItems, ['Part: U10', 'Footprint: QFN-48', 'DNI: Yes'])
  assert.equal(splitFieldLine('https://example.com/test'), null)

  const structured = buildTextAnnotation('w1', 'Widget', [10, 10, 40, 40], 'Comment: 10k\nFootprint: R0402\nTolerance: 1%', 'R12')
  assert.equal(structured?.kind, 'component-params')
  assert.equal(structured?.title, 'R12')
  assert.equal(structured?.fields.length, 3)

  const note = buildTextAnnotation('n1', 'Square', [10, 10, 60, 60], 'Layout review:\nKeep feedback trace away from inductor SW node.', 'Reviewer')
  assert.equal(note?.kind, 'note')
  assert.equal(note?.title, 'Reviewer')
  assert.equal(note?.rawLines.length, 2)
})

test('deduplicates paired Popup annotations and orders smaller nested hotspots after enclosing boxes', () => {
  const normalized = normalizeRawAnnotations([
    {
      id: 'small-tp',
      subtype: 'Link',
      rect: [120, 120, 130, 130],
      actions: new Map([['Action', ['ShowCompProps_TP1();']]]),
    },
    {
      id: 'large-ic',
      subtype: 'Link',
      rect: [100, 100, 220, 220],
      actions: new Map([['Action', ['ShowCompProps_U1();']]]),
    },
    {
      id: 'plain-link',
      subtype: 'Link',
      rect: [10, 10, 50, 25],
      actions: new Map([['Action', ['app.beep();']]]),
    },
    {
      id: 'square-1',
      subtype: 'Square',
      rect: [300, 300, 340, 340],
      popupRef: 'popup-1',
      titleObj: { str: 'HW' },
      contentsObj: { str: 'Check 3.3V ripple' },
    },
    {
      id: 'popup-1',
      subtype: 'Popup',
      rect: [400, 300, 520, 380],
      parentRect: [300, 300, 340, 340],
      contentsObj: { str: 'Check 3.3V ripple' },
    },
  ], name => {
    if (name === 'ShowCompProps_TP1') return ['Comment: TEST_POINT']
    if (name === 'ShowCompProps_U1') return ['Comment: PMIC_RK806']
    return []
  })

  assert.deepEqual(normalized.map(item => item.id), ['large-ic', 'square-1', 'small-tp'])
})

test('optional annotation search deduplicates per component and preserves exact/tolerant semantics', () => {
  const textIndex = new DocumentSearchIndex(['CR1 RR3 VDD2L_0V9'])
  const annotIndex = new AnnotationSearchIndex()
  annotIndex.append([
    {
      id: '163R',
      rect: [305, 207, 332, 221],
      searchText: 'Comment: 片式陶瓷电容,MC,50V,100pF\nDescription: 片式陶瓷电容,MC,50V,100pF-D\nFootprint: C0201\nLibrary Reference: 004.003.0000016-D',
    },
  ])

  assert.equal(searchCombined(textIndex, annotIndex, '004.003.0000016-D', false, false).matches.length, 0)

  const mpnHit = searchCombined(textIndex, annotIndex, '004.003.0000016-D', false, true)
  assert.equal(mpnHit.mode, 'exact')
  assert.equal(mpnHit.matches.length, 1)
  assert.equal(mpnHit.matches[0].annotationId, '163R')

  const capHit = searchCombined(textIndex, annotIndex, '100pF', false, true)
  assert.equal(capHit.mode, 'exact')
  assert.equal(capHit.matches.length, 1, 'Repeated value inside Comment and Description of one component counts once')

  const substringHit = searchCombined(textIndex, annotIndex, '000016', false, true)
  assert.equal(substringHit.mode, 'tolerant')
  assert.equal(substringHit.matches.length, 1)
})

test('extracts Link ShowCompProps annotations end-to-end through the offline PDF.js worker', async () => {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = doc.addPage([600, 400])
  page.drawText('CR1', { x: 100, y: 260, size: 12, font })

  const pdfLiteral = (value: string) => PDFString.of(value.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)'))
  const jsBody = 'function ShowCompProps_ABCD1234(){var sChoice = app.popUpMenu("Comment: \\u7247\\u5F0F\\u9676\\u74F7\\u7535\\u5BB9,100pF","Footprint: C0201","Ibis Model: ","Library Reference: 004.003.0000016-D");}'
  const jsActionRef = doc.context.register(doc.context.obj({
    S: PDFName.of('JavaScript'),
    JS: pdfLiteral(jsBody),
  }))
  const jsNamesRef = doc.context.register(doc.context.obj({
    Names: [pdfLiteral('ShowCompProps_ABCD1234'), jsActionRef],
  }))
  doc.catalog.set(PDFName.of('Names'), doc.context.register(doc.context.obj({ JavaScript: jsNamesRef })))

  const linkAnnotRef = doc.context.register(doc.context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Link'),
    Rect: [95, 235, 145, 275],
    Border: [0, 0, 0],
    A: {
      S: PDFName.of('JavaScript'),
      JS: pdfLiteral('ShowCompProps_ABCD1234();'),
    },
  }))
  page.node.set(PDFName.of('Annots'), doc.context.obj([linkAnnotRef]))

  const bytes = await doc.save()
  const pdf = await openPdf(bytes)
  try {
    const indexed = await indexPage(pdf, 1)
    assert.equal(indexed.annotations?.length, 1)
    const annot = indexed.annotations![0]
    assert.equal(annot.kind, 'component-params')
    assert.deepEqual(annot.fields, [
      { key: 'Comment', value: '片式陶瓷电容,100pF' },
      { key: 'Footprint', value: 'C0201' },
      { key: 'Ibis Model', value: '' },
      { key: 'Library Reference', value: '004.003.0000016-D' },
    ])
  } finally {
    await pdf.loadingTask.destroy()
  }
})
