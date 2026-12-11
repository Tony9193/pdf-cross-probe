import assert from 'node:assert/strict'
import { test } from 'node:test'
import { strToU8, zipSync } from 'fflate'
import {
  buildCsvContent,
  cellToNumber,
  compareRefDes,
  decodeTextBuffer,
  encodeColumnLetter,
  parseDelimitedText,
  parseSpreadsheetBuffer,
  splitRefDesignators,
} from '../src/tools/spreadsheet.ts'
import {
  buildBomModel,
  buildCompareDiffCsv,
  chooseCompareKey,
  compareBomModels,
  detectBomHeader,
  generateEcnSummary,
  parseBomItems,
} from '../src/tools/bomCompare.ts'
import {
  buildBomCheckCsv,
  runWorkbookBomCheck,
} from '../src/tools/bomCheck.ts'
import {
  BUILTIN_BUCK_PRESETS,
  filterBuckPresets,
} from '../src/tools/buckPresets.ts'
import {
  calculateForwardDivider,
  parseResistanceInput,
  solveFixedResistor,
  solveOptimalPair,
} from '../src/tools/resistorDivider.ts'
import {
  calcI2cPullup,
  calcLedResistor,
  calcMaxTraceCurrent,
  calcRcFilter,
  calcRequiredTraceWidth,
  calcThermalBudget,
  calcViaCapacity,
  decodeSmdCapacitor,
  decodeSmdResistor,
  encodeSmdResistor,
} from '../src/tools/hardwareCalcs.ts'
import { calculateResistorBands } from '../src/tools/resistorColor.ts'

test('resistor bands decode nominal value, tolerance and the optional temperature coefficient', () => {
  assert.deepEqual(calculateResistorBands(['blue', 'gray', 'red']), { ohms: 6800, tolerance: 20, temperature: null })
  assert.deepEqual(calculateResistorBands(['yellow', 'violet', 'gold', 'silver']), { ohms: 4.7, tolerance: 10, temperature: null })
  assert.deepEqual(calculateResistorBands(['red', 'yellow', 'white', 'orange', 'brown']), { ohms: 249000, tolerance: 1, temperature: null })
  assert.deepEqual(calculateResistorBands(['red', 'yellow', 'white', 'orange', 'brown', 'red']), { ohms: 249000, tolerance: 1, temperature: 50 })
  assert.deepEqual(calculateResistorBands(['brown', 'black', 'pink', 'gray']), { ohms: 0.01, tolerance: 0.01, temperature: null })
})

test('resistor bands reject colors that have no meaning in the selected position', () => {
  assert.throws(() => calculateResistorBands(['black', 'brown', 'gold']), /第 1 环/)
  assert.throws(() => calculateResistorBands(['brown', 'gold', 'red']), /第 2 环/)
  assert.throws(() => calculateResistorBands(['brown', 'black', 'red', 'black']), /第 4 环/)
  assert.throws(() => calculateResistorBands(['brown', 'black', 'black', 'red', 'gold', 'silver']), /第 6 环/)
})

function buildMinimalXlsx(sheets: { name: string; xml: string }[], sharedStringsXml?: string): Uint8Array {
  const wbSheets = sheets
    .map((s, idx) => `<sheet name="${s.name}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`)
    .join('')
  const wbXml = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${wbSheets}</sheets></workbook>`
  const rels = sheets
    .map((_, idx) => `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`)
    .join('')
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`

  const entries: Record<string, Uint8Array> = {
    'xl/workbook.xml': strToU8(wbXml),
    'xl/_rels/workbook.xml.rels': strToU8(relsXml),
  }
  if (sharedStringsXml) {
    entries['xl/sharedStrings.xml'] = strToU8(sharedStringsXml)
  }
  sheets.forEach((s, idx) => {
    entries[`xl/worksheets/sheet${idx + 1}.xml`] = strToU8(s.xml)
  })
  return zipSync(entries, { level: 6 })
}

test('offline spreadsheet parser handles xlsx, csv quotes/leading zeros, GB18030 decoding, and rejects legacy xls', async () => {
  const sharedXml = `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>序号</t></si><si><t>料号</t></si><si><r><t>位</t></r><r><t>号</t></r></si><si><t>用量</t></si><si><t>R3501, R3502</t></si></sst>`
  const sheet1Xml = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
    <row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="s"><v>1</v></c><c r="C2" t="s"><v>2</v></c><c r="D2" t="s"><v>3</v></c></row>
    <row r="3"><c r="A3"><v>1</v></c><c r="B3" t="inlineStr"><is><t>0402-10K</t></is></c><c r="C3" t="s"><v>4</v></c><c r="D3"><v>2</v></c></row>
  </sheetData></worksheet>`
  const xlsxBytes = buildMinimalXlsx([{ name: 'MainBOM', xml: sheet1Xml }], sharedXml)
  const wb = await parseSpreadsheetBuffer(xlsxBytes, 'sample.xlsx')
  assert.equal(wb.sheets.length, 1)
  assert.equal(wb.sheets[0].name, 'MainBOM')
  assert.deepEqual(wb.sheets[0].grid[1], ['序号', '料号', '位号', '用量'])
  assert.deepEqual(wb.sheets[0].grid[2], [1, '0402-10K', 'R3501, R3502', 2])

  const csvGrid = parseDelimitedText('料号,规格,用量,位号\n00123,"0402, 10kΩ\n1%",3,"R1-R3"')
  assert.equal(csvGrid[1][0], '00123')
  assert.equal(csvGrid[1][2], 3)
  assert.equal(cellToNumber('1,250'), 1250)
  assert.equal(encodeColumnLetter(0), 'A')
  assert.equal(encodeColumnLetter(27), 'AB')

  // GBK bytes for "位号,用量" -> B1 00? Wait: GBK for 位(CE BB) 号(BA C5) ,(2C) 用(D3 C3) 量(C1 BF)
  const gbkBytes = new Uint8Array([0xce, 0xbb, 0xba, 0xc5, 0x2c, 0xd3, 0xc3, 0xc1, 0xbf])
  assert.equal(decodeTextBuffer(gbkBytes), '位号,用量')

  await assert.rejects(
    () => parseSpreadsheetBuffer(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 'legacy.xls'),
    /暂不支持旧版二进制 \.xls/,
  )

  assert.deepEqual(splitRefDesignators('R1-R3, C08~C10; U1'), ['R1', 'R2', 'R3', 'C08', 'C09', 'C10', 'U1'])
  assert.deepEqual(['R10', 'R2', 'C12', 'C3'].sort(compareRefDes), ['C3', 'C12', 'R2', 'R10'])
})

test('BOM Compare matches cross-format PLM vs CAD tables, excludes alternates from primary qty, and builds ECN summary', async () => {
  const plmCsv = buildCsvContent(
    ['序号', '料号', '中文名称', '厂商料号', '用量', '位号', '替代关系'],
    [
      [1, '101-0001', '贴片电阻', 'RC0402FR-0710KL', 2, 'R3501 R3502', '主料'],
      ['', '101-0002', '贴片电阻(替)', 'ERJ-2RKF1002X', 2, 'R3501 R3502', '替代料'],
      [2, '102-0009', '贴片电容', 'GRM155R71C104KA88D', 1, 'C100', '主料'],
    ],
  )
  const cadCsv = buildCsvContent(
    ['Item', 'MPN', 'Comment', 'Quantity', 'Designator'],
    [
      [1, 'RC0402FR-0710KL', '10K_1%', 1, 'R3501'],
      [2, 'RC0402FR-0747KL', '47K_1%', 1, 'R3502'],
      [3, 'GRM155R71C104KA88D', '100nF', 2, 'C100, C101'],
    ],
  )

  const wbA = await parseSpreadsheetBuffer(strToU8(plmCsv), 'PLM_A.csv')
  const wbB = await parseSpreadsheetBuffer(strToU8(cadCsv), 'CAD_B.csv')
  const hA = detectBomHeader(wbA.sheets[0].grid)
  const hB = detectBomHeader(wbB.sheets[0].grid)
  assert.ok(hA && hB)

  const itemsA = parseBomItems(wbA.sheets[0].grid, hA)
  const itemsB = parseBomItems(wbB.sheets[0].grid, hB)
  const key = chooseCompareKey(itemsA, itemsB, 'auto')
  assert.equal(key, 'mpn')

  const modelA = buildBomModel(itemsA, key)
  const modelB = buildBomModel(itemsB, key)
  // Alternate row in PLM must NOT inflate mainQty (2 + 1 = 3, not 5)
  assert.equal(modelA.stats.mainQty, 3)
  assert.equal(modelA.stats.subQty, 2)

  const diff = compareBomModels(modelA, modelB, { ignoreCase: true })
  assert.ok(diff.desigDiff.some(d => d.desig === 'R3502' && d.kind === 'changed'))
  assert.ok(diff.desigDiff.some(d => d.desig === 'C101' && d.kind === 'new'))
  assert.ok(diff.qtyDiff.some(q => q.key === 'RC0402FR-0747KL' && q.kind === 'new' && q.b === 1))

  const ecn = generateEcnSummary(diff, 'PLM_A.csv', 'CAD_B.csv')
  assert.ok(ecn.includes('RC0402FR-0747KL'))
  assert.ok(ecn.includes('R3502'))
  const diffCsv = buildCompareDiffCsv(diff)
  assert.ok(diffCsv.includes('R3502'))
})

test('BOM Check verifies multi-sheet qty, exempts alt-part RefDes sets, and flags duplicate MPNs and sanity conflicts', () => {
  const report = runWorkbookBomCheck({
    fileName: 'Multi_PCBA.xlsx',
    fileSize: 4096,
    sheets: [
      {
        name: '修改记录',
        grid: [['版本', '日期', '修改人'], ['V1.0', '2026-01-01', 'HW']],
      },
      {
        name: '主板BOM',
        grid: [
          ['序号', '料号', '中文名称', '规格', '厂商料号', '用量', '位号'],
          // Group 1: Primary + Alt sharing exact same RefDes -> valid, NOT abnormal duplicate
          [1, 'PN-R10K', '贴片电阻 0402', '10K 1% 0402', 'MPN-10K-A', 2, 'R1 R2'],
          ['', 'PN-R10K-ALT', '贴片电阻 0402', '10K 1% 0402', 'MPN-10K-A', 2, 'R1 R2'],
          // Group 2: Qty mismatch (says 3, only 2 refs) AND reuses R2 abnormally AND reuses MPN-10K-A in another group!
          [2, 'PN-DUP', '贴片电阻 0402', '10K 1% 0402', 'MPN-10K-A', 3, 'R2 R3'],
          // Group 3: Sanity warnings (R ref with MLCC capacitor + 0402 vs 0603 conflict)
          [3, 'PN-BAD-CAT', '贴片电容 0402', 'MLCC 100nF 16V X7R 0603', 'MPN-CAP1', 1, 'R99'],
        ],
      },
    ],
  })

  assert.deepEqual(report.skippedSheets, ['修改记录'])
  assert.equal(report.summary.badRows, 1)
  assert.deepEqual(report.dups.map(d => d.ref), ['R2'])
  assert.equal(report.fieldDups.length, 1)
  assert.equal(report.fieldDups[0].mpn, 'MPN-10K-A')
  assert.ok(report.sanityWarnings.some(w => w.kind === 'category_mismatch' && w.refs.includes('R99')))
  assert.ok(report.sanityWarnings.some(w => w.kind === 'package_conflict' && w.excelRow === 5))
  assert.ok(buildBomCheckCsv(report).includes('MPN-10K-A'))
})

test('Resistor Divider & Buck Presets solve fixed R1->R2, fixed R2->R1, series/parallel pairs, and forward parallel tweaks', () => {
  assert.ok(BUILTIN_BUCK_PRESETS.length >= 25)
  assert.ok(filterBuckPresets(BUILTIN_BUCK_PRESETS, 'SY8089', null).some(p => p.vfb === 0.6))
  assert.ok(filterBuckPresets(BUILTIN_BUCK_PRESETS, 'TPS562201', null).some(p => p.vfb === 0.768))

  assert.equal(parseResistanceInput('4k7'), 4700)
  assert.equal(parseResistanceInput('22.1kΩ'), 22100)

  // Fixed R2 = 10kΩ, Vfb = 0.6V, Vout = 3.3V => Ideal R1 = 45kΩ
  const findR1 = solveFixedResistor({
    topology: 'feedback',
    vTarget: 3.3,
    vRefOrIn: 0.6,
    fixedSide: 'R2',
    fixedOhms: 10_000,
    series: 'E96',
  })
  assert.equal(findR1.ok, true)
  if (findR1.ok) {
    assert.ok(Math.abs(findR1.idealOhms - 45_000) < 1e-6)
    assert.equal(findR1.singles[0].ohms, 45_300)
    assert.ok(findR1.combos.some(c => Math.abs(c.errorPercent) < 0.01))
  }

  // Fixed R1 = 100kΩ, Vfb = 0.6V, Vout = 3.3V => Ideal R2 = 22.222kΩ => nearest E96 = 22.1kΩ
  const findR2 = solveFixedResistor({
    topology: 'feedback',
    vTarget: 3.3,
    vRefOrIn: 0.6,
    fixedSide: 'R1',
    fixedOhms: 100_000,
    series: 'E96',
  })
  assert.equal(findR2.ok, true)
  if (findR2.ok) {
    assert.equal(findR2.singles[0].ohms, 22_100)
  }

  const optimal = solveOptimalPair({
    topology: 'feedback',
    vTarget: 1.8,
    vRefOrIn: 0.6,
    series: 'E24',
  })
  assert.equal(optimal.ok, true)
  if (optimal.ok) {
    assert.ok(Math.abs(optimal.candidates[0].actualVout - 1.8) < 1e-6)
  }

  // Forward with parallel tweak: R1 = 20k, R2 = 20k // 20k (= 10k), Vfb = 0.8V => Vout = 2.4V
  const fwd = calculateForwardDivider({
    topology: 'feedback',
    vRefOrIn: 0.8,
    r1aOhms: 20_000,
    r2aOhms: 20_000,
    r2bOhms: 20_000,
  })
  assert.equal(fwd.ok, true)
  if (fwd.ok) {
    assert.ok(Math.abs(fwd.vout - 2.4) < 1e-6)
  }
})

test('Hardware Calculators compute IPC-2221 trace/via, EIA-96/SMD codes, RC delay, I2C pull-up, LED derating, and LDO Tj', () => {
  const trace = calcRequiredTraceWidth({
    currentA: 3,
    tempRiseC: 10,
    copperOz: 1,
    layer: 'external',
    lengthMm: 50,
    ambientC: 25,
    supplyV: 5,
  })
  assert.equal(trace.valid, true)
  const roundtrip = calcMaxTraceCurrent({
    widthMm: trace.widthMm,
    tempRiseC: 10,
    copperOz: 1,
    layer: 'external',
    lengthMm: 50,
    ambientC: 25,
  })
  assert.ok(Math.abs(roundtrip.maxCurrentA - 3) < 0.02)

  // Internal layer requires ~2x wider trace than external for same current & temp rise
  const internalTrace = calcRequiredTraceWidth({
    currentA: 3,
    tempRiseC: 10,
    copperOz: 1,
    layer: 'internal',
    lengthMm: 50,
    ambientC: 25,
  })
  assert.ok(internalTrace.widthMm > trace.widthMm * 2)

  const via = calcViaCapacity({
    drillMm: 0.3,
    platingUm: 20,
    boardThicknessMm: 1.6,
    tempRiseC: 10,
    targetCurrentA: 5,
  })
  assert.equal(via.valid, true)
  assert.ok(via.recommendedVias >= 3)

  // SMD Resistor & Capacitor codes
  const r01c = decodeSmdResistor('01C')
  assert.equal(r01c.valid, true)
  assert.equal(r01c.ohms, 10_000)
  const r68x = decodeSmdResistor('68X')
  assert.equal(r68x.ohms, 49.9)
  assert.equal(decodeSmdResistor('4R7').ohms, 4.7)
  assert.equal(encodeSmdResistor(10_000).codeEia96, '01C')
  assert.equal(decodeSmdCapacitor('104').pf, 100_000)
  assert.equal(decodeSmdCapacitor('470').pf, 47)

  const rc = calcRcFilter(10_000, 100e-9, 3.3, 1.65)
  assert.ok(Math.abs(rc.cutoffHz - 159.155) < 0.05)
  assert.ok(rc.timeToThresholdSeconds !== null && Math.abs(rc.timeToThresholdSeconds - 0.0006931) < 1e-5)

  const i2c = calcI2cPullup({ vdd: 3.3, busCapPf: 100, speedMode: 'fast_400k' })
  assert.equal(i2c.validRange, true)
  assert.ok(i2c.rpMinOhms < i2c.rpMaxOhms)

  const led = calcLedResistor({ supplyV: 5, ledVf: 2.0, targetCurrentMa: 20 })
  assert.equal(led.valid, true)
  assert.equal(led.recommendedPackage, '0805 (125mW)')

  const ldo = calcThermalBudget({
    vin: 5,
    vout: 3.3,
    ioutMa: 300,
    ambientC: 40,
    thetaJa: 130,
    maxTjC: 125,
  })
  assert.ok(Math.abs(ldo.pdWatts - 0.51) < 1e-6)
  assert.ok(Math.abs(ldo.tjC - 106.3) < 0.2)
})
