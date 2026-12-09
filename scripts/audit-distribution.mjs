import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, lstatSync, readFileSync, readlinkSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { unzipSync } from 'fflate'
import { auditText, projectRoot } from './public-source.mjs'

const asar = createRequire(import.meta.url)('@electron/asar')
const configuration = JSON.parse(readFileSync(path.join(projectRoot, 'package.json'), 'utf8'))
const privateTerms = JSON.parse(process.env.PUBLIC_AUDIT_TERMS ?? '[]')
assert.ok(Array.isArray(privateTerms) && privateTerms.every(term => typeof term === 'string'), 'PUBLIC_AUDIT_TERMS must be a JSON string array')

const knownLayouts = new Map([
  ['win-unpacked', { platform: 'win32', osKey: 'win', arch: 'x64', asarRel: 'resources/app.asar', selected: ['resources/app.asar', 'README.txt', 'Start.cmd', 'PDFJS-LICENSE.txt'] }],
  ['win-arm64-unpacked', { platform: 'win32', osKey: 'win', arch: 'arm64', asarRel: 'resources/app.asar', selected: ['resources/app.asar', 'README.txt', 'Start.cmd', 'PDFJS-LICENSE.txt'] }],
  ['linux-unpacked', { platform: 'linux', osKey: 'linux', arch: 'x64', asarRel: 'resources/app.asar', selected: ['resources/app.asar', 'README.txt', 'Start.sh', 'PDFJS-LICENSE.txt'] }],
  ['linux-arm64-unpacked', { platform: 'linux', osKey: 'linux', arch: 'arm64', asarRel: 'resources/app.asar', selected: ['resources/app.asar', 'README.txt', 'Start.sh', 'PDFJS-LICENSE.txt'] }],
  ['mac', { platform: 'darwin', osKey: 'mac', arch: 'x64', asarRel: 'PDF Cross Probe.app/Contents/Resources/app.asar', selected: ['PDF Cross Probe.app/Contents/Resources/app.asar', 'PDF Cross Probe.app/Contents/Resources/README.txt', 'PDF Cross Probe.app/Contents/Resources/PDFJS-LICENSE.txt'] }],
  ['mac-arm64', { platform: 'darwin', osKey: 'mac', arch: 'arm64', asarRel: 'PDF Cross Probe.app/Contents/Resources/app.asar', selected: ['PDF Cross Probe.app/Contents/Resources/app.asar', 'PDF Cross Probe.app/Contents/Resources/README.txt', 'PDF Cross Probe.app/Contents/Resources/PDFJS-LICENSE.txt'] }],
])

const folders = process.argv.slice(2)
if (!folders.length) {
  for (const dirName of knownLayouts.keys()) {
    const candidate = `${configuration.build.directories.output}/${dirName}`
    if (existsSync(path.resolve(projectRoot, candidate))) folders.push(candidate)
  }
  assert.ok(folders.length > 0, `No unpacked build directories found under ${configuration.build.directories.output}`)
}
const reports = []

for (const folder of folders) {
  const root = path.resolve(projectRoot, folder)
  const dirBase = path.basename(root)
  const layout = knownLayouts.get(dirBase) ?? (
    existsSync(path.join(root, 'PDF Cross Probe.app/Contents/Resources/app.asar'))
      ? knownLayouts.get('mac')
      : knownLayouts.get('win-unpacked')
  )
  const archive = path.join(root, ...layout.asarRel.split('/'))
  assert.ok(existsSync(archive), `Missing app archive under: ${folder}`)
  const findings = []
  const companionFiles = []
  let checked = 0, licensesPreserved = 0
  function inspect(name, buffer) {
    if (/license|notice|copyright/i.test(name)) { licensesPreserved++; return }
    if (/\.(pdf|sch|pcb|brd|xlsx|csv|dmp)$/i.test(name)) findings.push({ file: name, category: 'private-document-type' })
    if (!/\.(js|mjs|cjs|json|html|css|svg|md|txt|cmd|ps1|sh|map|ya?ml)$/i.test(name)) return
    checked++
    for (const category of auditText(`${name}\n${buffer.toString('utf8')}`, privateTerms)) findings.push({ file: name, category })
  }
  for (const entry of asar.listPackage(archive)) {
    const name = entry.replaceAll('\\', '/').replace(/^\//, '')
    if (asar.statFile(archive, path.normalize(name)).files) continue
    inspect(`app.asar/${name}`, asar.extractFile(archive, path.normalize(name)))
  }
  function walk(directory, relative = '') {
    for (const item of readdirSync(directory, { withFileTypes: true })) {
      const name = relative ? `${relative}/${item.name}` : item.name
      const fullPath = path.join(directory, item.name)
      const st = lstatSync(fullPath)
      if (st.isSymbolicLink()) {
        if (layout.platform !== 'darwin' || !name.startsWith('PDF Cross Probe.app/')) {
          findings.push({ file: name, category: 'symlink' })
        } else {
          const linkTarget = readlinkSync(fullPath).replaceAll('\\', '/')
          const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(name), linkTarget))
          if (linkTarget.startsWith('/') || resolved.startsWith('..') || !resolved.startsWith('PDF Cross Probe.app/')) {
            findings.push({ file: name, category: 'escaping-symlink' })
          } else {
            companionFiles.push(name)
          }
        }
        continue
      }
      if (st.isDirectory()) walk(fullPath, name)
      else {
        companionFiles.push(name)
        if (name === layout.asarRel) continue
        if (/\.(pdf|sch|pcb|brd|xlsx|csv|dmp|log|map|ya?ml)$/i.test(name) && !/license|notice|copyright/i.test(name)) findings.push({ file: name, category: 'unexpected-release-file' })
        if (/\.(js|mjs|cjs|json|html|css|svg|md|txt|cmd|ps1|sh|map|ya?ml)$/i.test(name)) inspect(name, readFileSync(fullPath))
      }
    }
  }
  walk(root)
  const archives = []
  const expectedZipName = knownLayouts.has(dirBase)
    ? `PDF-Cross-Probe-${configuration.version}-${layout.osKey}-${layout.arch}.zip`
    : null
  const zipCandidates = readdirSync(path.dirname(root)).filter(name =>
    name.endsWith('.zip') && (!expectedZipName || name === expectedZipName),
  )
  for (const archiveName of zipCandidates) {
    const names = []
    const selected = new Set(layout.selected.filter(rel => existsSync(path.join(root, ...rel.split('/')))))
    const contents = unzipSync(readFileSync(path.join(path.dirname(root), archiveName)), { filter: entry => {
      if (!entry.name.endsWith('/')) names.push(entry.name)
      return selected.has(entry.name)
    } })
    assert.deepEqual(names.sort(), [...companionFiles].sort(), `Release ZIP file list differs: ${archiveName}`)
    for (const name of selected) {
      assert.equal(Buffer.compare(Buffer.from(contents[name]), readFileSync(path.join(root, ...name.split('/')))), 0, `Release ZIP contains a different file: ${name}`)
    }
    archives.push({ file: archiveName, verifiedEntries: names.length })
  }
  reports.push({ folder: path.relative(projectRoot, root).replaceAll('\\', '/'), platform: layout.platform, arch: layout.arch, checkedTextFiles: checked, licensesPreserved, archives, findings })
}
console.log(JSON.stringify({ passed: reports.every(report => report.findings.length === 0), reports }, null, 2))
if (reports.some(report => report.findings.length)) process.exitCode = 1