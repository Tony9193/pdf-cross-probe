import assert from 'node:assert/strict'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { createReadStream, existsSync, readdirSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { inspectArchive, resolveUpdateTarget } = require('../electron/update-core.cjs')
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function defaultSigningKeyPath() {
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA ?? homedir(), 'PDFCrossProbePublisher', 'update-signing.pem')
  }
  if (process.platform === 'darwin') {
    return path.join(homedir(), 'Library', 'Application Support', 'PDFCrossProbePublisher', 'update-signing.pem')
  }
  const configHome = process.env.XDG_CONFIG_HOME && path.isAbsolute(process.env.XDG_CONFIG_HOME)
    ? process.env.XDG_CONFIG_HOME
    : path.join(homedir(), '.config')
  return path.join(configHome, 'PDFCrossProbePublisher', 'update-signing.pem')
}

const keyPath = process.env.PDF_UPDATE_SIGNING_KEY ?? defaultSigningKeyPath()
const relative = path.relative(root, path.resolve(keyPath))
assert.ok(relative.startsWith('..') || path.isAbsolute(relative), 'The signing key must be outside the repository')
const inlinePem = process.env.PDF_UPDATE_SIGNING_PRIVATE_KEY_PEM?.trim()

const osKeyToPlatform = { win: 'win32', mac: 'darwin', linux: 'linux' }

if (process.argv.includes('--init')) {
  if (!existsSync(keyPath)) {
    const pair = generateKeyPairSync('ed25519')
    await mkdir(path.dirname(keyPath), { recursive: true })
    await writeFile(keyPath, pair.privateKey.export({ format: 'pem', type: 'pkcs8' }), { flag: 'wx', mode: 0o600 })
  }
  const privateKey = createPrivateKey(await readFile(keyPath))
  console.log(JSON.stringify({ publicKey: createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).toString('base64'),
    privateKeyStoredOutsideRepository: true }))
} else if (!inlinePem && !existsSync(keyPath)) {
  console.log('Signing key unavailable; package is for manual installation only')
} else {
  const rawKeyMaterial = inlinePem
    ? (inlinePem.includes('BEGIN') ? inlinePem : Buffer.from(inlinePem, 'base64').toString('utf8'))
    : await readFile(keyPath)
  const privateKey = createPrivateKey(rawKeyMaterial)
  const publicKey = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).toString('base64')
  assert.equal(publicKey, require('../electron/update-key.cjs'), 'Signing key does not match the viewer trust key')
  const configuration = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
  const outputDir = path.join(root, configuration.build.directories.output)
  const notesPath = path.join(root, 'exports', `release-notes-${configuration.version}.md`)
  const notes = existsSync(notesPath) ? (await readFile(notesPath, 'utf8')).trim().slice(0, 8000) : undefined
  const archivePattern = new RegExp(`^PDF-Cross-Probe-${configuration.version.replaceAll('.', '\\.')}-(win|mac|linux)-(x64|arm64)\\.zip$`)
  const zipAssets = readdirSync(outputDir).filter(name => archivePattern.test(name)).sort()
  assert.ok(zipAssets.length > 0, `No signable release ZIPs found in ${outputDir}`)
  const signedAssets = []
  for (const asset of zipAssets) {
    const match = archivePattern.exec(asset)
    const platform = osKeyToPlatform[match[1]], arch = match[2]
    const targetInfo = resolveUpdateTarget({ platform, arch })
    const filename = path.join(outputDir, asset)
    const hash = createHash('sha256')
    let size = 0
    for await (const chunk of createReadStream(filename)) { hash.update(chunk); size += chunk.length }
    const manifest = {
      schema: 1,
      version: configuration.version,
      platform,
      arch,
      asset,
      size,
      sha256: hash.digest('hex'),
      ...(notes ? { notes } : {}),
      files: await inspectArchive(filename, undefined, undefined, undefined, platform),
    }
    const signature = sign(null, Buffer.from(JSON.stringify(manifest)), privateKey).toString('base64')
    await writeFile(path.join(outputDir, targetInfo.manifestName), JSON.stringify({ manifest, signature }, null, 2))
    signedAssets.push({ asset, manifest: targetInfo.manifestName, platform, arch, files: manifest.files.length })
  }
  console.log(JSON.stringify({ signed: true, targets: signedAssets }))
}