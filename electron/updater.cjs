const { createHash, randomUUID } = require('node:crypto')
const filesystem = process.versions.electron ? require('original-fs') : require('node:fs')
const { createWriteStream, createReadStream, constants } = filesystem
const { access, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, statfs, writeFile } = filesystem.promises
const { copyFile } = require('node:fs/promises')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { Transform, Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { compareVersions, inspectArchive, limits, verifyManifest } = require('./update-core.cjs')
const trustKey = require('./update-key.cjs')

const repository = 'https://api.github.com/repos/Tony9193/pdf-cross-probe/releases/latest'
const releasePage = 'https://github.com/Tony9193/pdf-cross-probe/releases/latest'
const allowedHosts = new Set(['api.github.com', 'github.com', 'objects.githubusercontent.com',
  'release-assets.githubusercontent.com', 'github-releases.githubusercontent.com'])

function allowedURL(value) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !allowedHosts.has(url.hostname)) throw new Error('Untrusted update URL')
  return url
}

async function fileHash(filename) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filename)) hash.update(chunk)
  return hash.digest('hex')
}

function createElectronFetch(net, updateSession) {
  return (value, { signal, headers }) => new Promise((resolve, reject) => {
    let request, responseStream, settled = false
    const cleanup = () => signal?.removeEventListener('abort', abort)
    const fail = error => {
      if (!settled) { settled = true; cleanup(); reject(error) }
      else responseStream?.destroy(error)
    }
    const abort = () => {
      fail(signal?.reason ?? new Error('Update request aborted'))
      request?.abort()
    }
    try {
      signal?.throwIfAborted()
      request = net.request({ url: allowedURL(value).href, session: updateSession, redirect: 'manual', headers })
      request.on('error', fail)
      request.on('redirect', (status, _method, redirectUrl) => {
        if (settled) return
        try {
          const response = new Response(null, { status, headers: { location: redirectUrl } })
          settled = true; cleanup(); resolve(response)
        } catch (error) { fail(error) }
        request.abort()
      })
      request.on('response', response => {
        if (settled) { request.abort(); return }
        responseStream = response
        let ended = false
        response.once('end', () => { ended = true; cleanup() })
        response.once('aborted', () => response.destroy(new Error('Update response aborted')))
        response.once('close', () => { cleanup(); if (!ended) request.abort() })
        try {
          const hasBody = ![204, 205, 304].includes(response.statusCode)
          const result = new Response(hasBody ? Readable.toWeb(response) : null, { status: response.statusCode, headers: response.headers })
          settled = true; resolve(result)
          if (!hasBody) { cleanup(); request.abort() }
        } catch (error) { fail(error); request.abort() }
      })
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) { abort(); return }
      request.end()
    } catch (error) { fail(error); request?.abort() }
  })
}

function waitForInstaller(work, token) {
  return new Promise((resolve, reject) => {
    let watcher, timer, finished = false
    const finish = error => {
      if (finished) return
      finished = true; clearTimeout(timer); watcher?.close()
      if (error) reject(error)
      else resolve()
    }
    const inspect = async () => {
      try {
        const status = JSON.parse(await readFile(path.join(work, 'result.json'), 'utf8'))
        if (status.token !== token) return
        if (status.phase === 'waiting') finish()
        else if (['rolled-back', 'recovery-needed'].includes(status.phase)) finish(new Error('Update helper failed to start'))
      } catch {}
    }
    try {
      watcher = filesystem.watch(work, () => void inspect())
      watcher.once('error', finish)
      timer = setTimeout(() => finish(new Error('Update helper did not become ready')), 30000)
      void inspect()
    } catch (error) { finish(error) }
  })
}

function createUpdater(options) {
  let state = { phase: 'idle', currentVersion: options.version, releasePage }
  let selected = null, active = null, checking = null, downloading = null, lastCheck = 0
  let work = null, stage = null, disposing = null
  const root = path.join(options.userData, 'updates')
  const statfsFn = options.statfs ?? statfs
  const notify = patch => { state = { ...state, ...patch }; options.onStatus?.({ ...state }); return { ...state } }
  const getStatus = () => ({ ...state })

  async function pathExists(value) {
    try { await lstat(value); return true } catch { return false }
  }

  function isSameTarget(a, b) {
    return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
  }

  function isPidAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false
    try { process.kill(pid, 0); return true }
    catch (error) { return error?.code === 'EPERM' }
  }

  async function loadPreviousFiles(target) {
    if (Array.isArray(options.previousFiles) && options.previousFiles.every(item => typeof item === 'string')) {
      return options.previousFiles
    }
    try {
      const record = JSON.parse(await readFile(path.join(root, 'installed-files.json'), 'utf8'))
      if (record?.version === options.version && typeof record?.target === 'string' && isSameTarget(record.target, target) &&
        Array.isArray(record.files) && record.files.every(item => typeof item === 'string')) {
        return record.files
      }
    } catch {}
    return null
  }

  async function measureLocalFiles(target, newFiles, previousFiles) {
    const known = new Set([...newFiles, ...(previousFiles ?? [])].map(item => item.toLowerCase()))
    let total = 0
    const walk = async (directory, relative = '') => {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const full = path.join(directory, entry.name)
        const info = await lstat(full)
        if (info.isSymbolicLink()) continue
        const rel = relative ? `${relative}/${entry.name}` : entry.name
        if (info.isDirectory()) await walk(full, rel)
        else if (!known.has(rel.toLowerCase())) total += info.size
      }
    }
    await walk(target)
    return total
  }

  async function inspectPendingTransactions(target, parent) {
    let entries
    try { entries = await readdir(root, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith('job-')) continue
      const jobDir = path.join(root, entry.name)
      const journalPath = path.join(jobDir, 'transaction.json')
      if (!(await pathExists(journalPath))) {
        if (jobDir !== work) await rm(jobDir, { recursive: true, force: true }).catch(() => {})
        continue
      }
      let tx
      try { tx = JSON.parse(await readFile(journalPath, 'utf8')) } catch { continue }
      if (typeof tx?.target !== 'string' || !isSameTarget(tx.target, target)) continue
      let result = null
      try { result = JSON.parse(await readFile(path.join(jobDir, 'result.json'), 'utf8')) } catch {}
      const backupPresent = typeof tx.backup === 'string' && await pathExists(tx.backup)
      const terminal = result?.phase === 'installed' || result?.phase === 'rolled-back'
      if (terminal && !backupPresent) {
        if (typeof tx.stage === 'string' && path.dirname(path.resolve(tx.stage)).toLowerCase() === parent.toLowerCase() &&
          path.basename(tx.stage).startsWith('.pdf-update-') && !isSameTarget(tx.stage, target)) {
          await rm(tx.stage, { recursive: true, force: true }).catch(() => {})
        }
        if (typeof tx.failed === 'string' && path.dirname(path.resolve(tx.failed)).toLowerCase() === parent.toLowerCase() &&
          path.basename(tx.failed).includes('.failed-')) {
          await rm(tx.failed, { recursive: true, force: true }).catch(() => {})
        }
        await rm(jobDir, { recursive: true, force: true }).catch(() => {})
        continue
      }
      if (isPidAlive(result?.helperPid)) {
        const error = new Error('Update helper is still running')
        error.userMessage = '已有更新安装正在进行，请稍候完成后再试'
        throw error
      }
      const error = new Error('Unfinished update transaction requires recovery')
      error.userMessage = backupPresent
        ? '检测到上次更新保留了备份目录，请先确认原程序已恢复再重试更新'
        : '检测到上次更新状态不明确，为保护备份未自动覆盖；请重启确认或手动下载'
      throw error
    }
  }

  async function request(value, signal, timeout = 30000) {
    let url = allowedURL(value)
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)])
    for (let count = 0; count <= 5; count++) {
      const response = await (options.fetch ?? fetch)(url.href, { redirect: 'manual', signal: deadline,
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'PDF-Cross-Probe-Updater' } })
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location')
        await response.body?.cancel()
        if (!location) throw new Error('Invalid update redirect')
        url = allowedURL(new URL(location, url).href)
        continue
      }
      if (!response.ok) {
        await response.body?.cancel()
        const error = new Error('Update request failed')
        error.status = response.status
        throw error
      }
      return response
    }
    throw new Error('Too many update redirects')
  }

  async function json(value, signal) {
    const response = await request(value, signal), chunks = []
    let bytes = 0
    if (!response.body) throw new Error('Empty update metadata')
    const reader = response.body.getReader()
    try {
      for (;;) {
        signal.throwIfAborted()
        const { done, value: chunk } = await reader.read()
        if (done) break
        bytes += chunk.length
        if (bytes > 1024 * 1024) throw new Error('Update metadata too large')
        chunks.push(Buffer.from(chunk))
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } finally { await reader.cancel().catch(() => {}) }
  }

  async function checkViaRedirect(signal) {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(30000)])
    const response = await (options.fetch ?? fetch)(releasePage, {
      redirect: 'manual',
      signal: deadline,
      headers: { 'User-Agent': 'PDF-Cross-Probe-Updater' },
    })
    const location = response.headers.get('location')
    await response.body?.cancel()
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) throw new Error('Invalid latest release redirect')
    const target = allowedURL(new URL(location, releasePage).href)
    if (target.hostname !== 'github.com' || target.search || target.hash) throw new Error('Untrusted latest release redirect')
    const match = /^\/tony9193\/pdf-cross-probe\/releases\/tag\/v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/i.exec(decodeURIComponent(target.pathname))
    if (!match) throw new Error('Invalid latest release tag')
    const version = match[1]
    if (compareVersions(version, options.version) <= 0) {
      selected = null
      return notify({ phase: 'up-to-date', version: options.version, message: '当前已是最新版本' })
    }
    const manifestUrl = `https://github.com/Tony9193/pdf-cross-probe/releases/download/v${version}/update-manifest.json`
    const envelope = await json(manifestUrl, signal)
    const assetName = `PDF-Cross-Probe-${version}-win-x64.zip`
    const syntheticRelease = {
      tag_name: `v${version}`,
      draft: false,
      prerelease: false,
      assets: [{
        name: assetName,
        state: 'uploaded',
        size: envelope?.manifest?.size,
        digest: typeof envelope?.manifest?.sha256 === 'string' ? `sha256:${envelope.manifest.sha256}` : undefined,
        browser_download_url: `https://github.com/Tony9193/pdf-cross-probe/releases/download/v${version}/${assetName}`,
      }],
    }
    selected = verifyManifest(envelope, syntheticRelease, options.version, options.publicKey ?? trustKey)
    const notes = typeof envelope?.manifest?.notes === 'string' ? envelope.manifest.notes.slice(0, 8000) : ''
    return notify({ phase: 'available', version, notes, total: selected.manifest.size, message: '' })
  }

  function check(manual = false) {
    if (disposing || ['downloading', 'verifying', 'ready', 'installing'].includes(state.phase)) return Promise.resolve(getStatus())
    if (checking) return checking
    if (!manual && Date.now() - lastCheck < 6 * 60 * 60 * 1000) return Promise.resolve(getStatus())
    const controller = new AbortController()
    active = controller; lastCheck = Date.now()
    notify({ phase: 'checking', message: '', received: 0, total: 0, progress: 0 })
    checking = (async () => {
      try {
        let release
        try {
          release = await json(repository, controller.signal)
        } catch (error) {
          if (error?.status === 403 || error?.status === 429) return await checkViaRedirect(controller.signal)
          throw error
        }
        const version = typeof release.tag_name === 'string' ? release.tag_name.replace(/^v/, '') : ''
        if (release.draft || release.prerelease) throw new Error('Invalid stable release')
        if (compareVersions(version, options.version) <= 0) {
          selected = null
          return notify({ phase: 'up-to-date', version: options.version, message: '当前已是最新版本' })
        }
        const asset = release.assets?.find(entry => entry.name === 'update-manifest.json' && entry.state === 'uploaded')
        if (!asset || asset.size > 1024 * 1024) throw new Error('Missing signed update manifest')
        const url = allowedURL(asset.browser_download_url)
        const expected = `/tony9193/pdf-cross-probe/releases/download/v${version}/update-manifest.json`
        if (url.hostname !== 'github.com' || decodeURIComponent(url.pathname).toLowerCase() !== expected.toLowerCase() || url.search || url.hash) throw new Error('Invalid manifest source')
        const envelope = await json(url.href, controller.signal)
        selected = verifyManifest(envelope, release, options.version, options.publicKey ?? trustKey)
        const notes = typeof release.body === 'string' && release.body
          ? release.body.slice(0, 8000)
          : (typeof envelope?.manifest?.notes === 'string' ? envelope.manifest.notes.slice(0, 8000) : '')
        return notify({ phase: 'available', version, notes, total: selected.manifest.size, message: '' })
      } catch {
        return notify({ phase: controller.signal.aborted ? 'idle' : 'error',
          message: controller.signal.aborted ? '' : '无法验证更新，请重试或手动下载' })
      } finally { checking = null; if (active === controller) active = null }
    })()
    return checking
  }

  function download() {
    if (downloading) return downloading
    if (disposing || !selected || state.phase !== 'available') return Promise.resolve(getStatus())
    if (!options.packaged || (options.platform ?? process.platform) !== 'win32' || (options.arch ?? process.arch) !== 'x64') {
      return Promise.resolve(notify({ phase: 'error', message: '此运行方式不支持安装更新，请手动下载便携版' }))
    }
    const controller = new AbortController(), candidate = selected
    active = controller
    notify({ phase: 'downloading', received: 0, progress: 0, total: candidate.manifest.size, message: '' })
    downloading = (async () => {
      let createdWork = null, createdStage = null
      try {
        const target = await realpath(path.dirname(options.executablePath)), parent = path.dirname(target)
        if (target === parent || path.basename(options.executablePath) !== 'PDF Cross Probe.exe' || (await lstat(path.dirname(options.executablePath))).isSymbolicLink()) throw new Error('Unsafe portable directory')
        const userRelative = path.relative(target, options.userData)
        if (!userRelative.startsWith('..') && !path.isAbsolute(userRelative)) throw new Error('Configuration is inside install directory')
        await access(parent, constants.W_OK)
        await inspectPendingTransactions(target, parent)
        if (work && !(await pathExists(path.join(work, 'transaction.json')))) {
          if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {})
          await rm(work, { recursive: true, force: true }).catch(() => {})
          stage = null; work = null
        }
        await mkdir(root, { recursive: true })
        const previousFiles = await loadPreviousFiles(target)
        const archiveSize = candidate.manifest.size
        const expanded = candidate.manifest.files.reduce((total, file) => total + file.size, 0)
        const localBytes = await measureLocalFiles(target, candidate.manifest.files.map(file => file.path), previousFiles)
        const margin = 64 * 1024 * 1024
        const sameVolume = options.sameVolume ?? (path.parse(path.resolve(root)).root.toLowerCase() === path.parse(parent).root.toLowerCase())
        const parentDisk = await statfsFn(parent)
        if (sameVolume) {
          if (parentDisk.bavail * parentDisk.bsize < archiveSize + expanded + localBytes + margin) {
            const error = new Error('Insufficient disk space')
            error.userMessage = '目标磁盘剩余空间不足，无法下载并解压更新'
            throw error
          }
        } else {
          const downloadDisk = await statfsFn(root)
          if (downloadDisk.bavail * downloadDisk.bsize < archiveSize + margin) {
            const error = new Error('Insufficient download disk space')
            error.userMessage = '下载目录所在磁盘剩余空间不足，无法下载更新包'
            throw error
          }
          if (parentDisk.bavail * parentDisk.bsize < expanded + localBytes + margin) {
            const error = new Error('Insufficient install disk space')
            error.userMessage = '程序所在磁盘剩余空间不足，无法解压更新'
            throw error
          }
        }
        createdWork = await mkdtemp(path.join(root, 'job-'))
        createdStage = await mkdtemp(path.join(parent, '.pdf-update-'))
        work = createdWork
        stage = createdStage
        const archive = path.join(work, 'update.zip'), hash = createHash('sha256')
        let received = 0, lastReport = 0
        const response = await request(candidate.url, controller.signal, 600000)
        if (!response.body) throw new Error('Empty update download')
        const meter = new Transform({ transform(chunk, _encoding, callback) {
          received += chunk.length
          if (received > candidate.manifest.size || received > limits.archive) return callback(new Error('Update download too large'))
          hash.update(chunk)
          if (Date.now() - lastReport > 100) {
            lastReport = Date.now()
            notify({ received, progress: Math.floor(received / candidate.manifest.size * 100) })
          }
          callback(null, chunk)
        } })
        await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(archive, { flags: 'wx' }), { signal: controller.signal })
        if (received !== candidate.manifest.size || hash.digest('hex') !== candidate.manifest.sha256) throw new Error('Download hash mismatch')
        notify({ phase: 'verifying', received, progress: 100 })
        await inspectArchive(archive, stage, candidate.manifest.files, controller.signal)
        return notify({ phase: 'ready', message: '校验完成，可以重启安装' })
      } catch (error) {
        if (createdStage) await rm(createdStage, { recursive: true, force: true }).catch(() => {})
        if (createdWork) await rm(createdWork, { recursive: true, force: true }).catch(() => {})
        if (stage === createdStage) stage = null
        if (work === createdWork) work = null
        return notify({ phase: controller.signal.aborted ? 'available' : 'error', progress: 0,
          message: controller.signal.aborted ? '' : (error?.userMessage || '更新下载或校验失败，原程序未改动；可重试或手动下载') })
      } finally { downloading = null; if (active === controller) active = null }
    })()
    return downloading
  }

  async function install() {
    if (disposing || state.phase !== 'ready' || !work || !stage || !selected) return getStatus()
    notify({ phase: 'installing', message: '正在准备重启安装' })
    try {
      for (const file of selected.manifest.files) {
        if (await fileHash(path.join(stage, ...file.path.split('/'))) !== file.sha256) throw new Error('Staged update changed')
      }
      const target = await realpath(path.dirname(options.executablePath)), token = randomUUID()
      const previousFiles = await loadPreviousFiles(target)
      const transaction = { schema: 1, token, version: selected.manifest.version, target, stage,
        backup: `${target}.backup-${token}`, failed: `${target}.failed-${token}`,
        oldPid: process.pid, userData: options.userData, files: selected.manifest.files.map(file => file.path),
        ...(previousFiles ? { previousFiles } : {}),
        health: path.join(work, 'healthy.json'), status: path.join(work, 'result.json') }
      const journal = path.join(work, 'transaction.json'), helper = path.join(work, 'install-update.ps1')
      await writeFile(journal, JSON.stringify(transaction), { flag: 'wx' })
      await copyFile(options.helperPath, helper)
      await new Promise((resolve, reject) => {
        const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper,
          '-TransactionFile', journal, '-Launch'], { windowsHide: true, stdio: 'ignore', cwd: work })
        child.once('error', reject)
        child.once('exit', code => code === 0 ? resolve() : reject(new Error('Unable to launch update helper')))
      })
      await waitForInstaller(work, token)
      options.onInstall?.()
      return getStatus()
    } catch {
      return notify({ phase: 'error', message: '无法启动更新安装，原程序未改动；请手动下载' })
    }
  }

  function dispose() {
    if (disposing) return disposing
    active?.abort()
    disposing = (async () => {
      await Promise.allSettled([checking, downloading])
      if (state.phase === 'installing' || !work) return
      try {
        await lstat(path.join(work, 'transaction.json'))
        return
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
      if (stage) {
        await rm(stage, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
        stage = null
      }
      await rm(work, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
      work = null
    })()
    return disposing
  }

  async function acknowledge() {
    const argument = process.argv.find(value => value.startsWith('--update-health='))
    const token = process.argv.find(value => value.startsWith('--update-token='))?.slice('--update-token='.length)
    if (!argument || !token) return
    const filename = path.resolve(argument.slice('--update-health='.length)), relative = path.relative(root, filename)
    if (relative.startsWith('..') || path.isAbsolute(relative) || path.basename(filename) !== 'healthy.json') return
    try {
      const journal = JSON.parse(await readFile(path.join(path.dirname(filename), 'transaction.json'), 'utf8'))
      const targetDir = await realpath(path.dirname(options.executablePath))
      if (journal.token !== token || journal.version !== options.version || journal.health !== filename ||
        await realpath(journal.target) !== targetDir) return
      await writeFile(filename, JSON.stringify({ token, version: options.version }), { flag: 'wx' })
      if (Array.isArray(journal.files) && journal.files.every(item => typeof item === 'string')) {
        await writeFile(path.join(root, 'installed-files.json'), JSON.stringify({
          version: options.version, target: targetDir, files: journal.files,
        })).catch(() => {})
      }
    } catch {}
  }

  return { getStatus, check, download, install, acknowledge, dispose, cancel: () => { active?.abort(); return getStatus() }, releasePage }
}

module.exports = { createUpdater, createElectronFetch, allowedURL, fileHash }