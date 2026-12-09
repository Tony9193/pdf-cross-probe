import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { projectRoot } from './public-source.mjs'

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx'

function runTool(cmd, args) {
  if (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(cmd)) {
    execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmd, ...args], {
      cwd: projectRoot,
      stdio: 'inherit',
    })
  } else {
    execFileSync(cmd, args, {
      cwd: projectRoot,
      stdio: 'inherit',
    })
  }
}

const rawArgs = process.argv.slice(2)
const hasPlatformFlag = rawArgs.some(arg => ['--win', '-w', '--mac', '-m', '--linux', '-l'].includes(arg))
const hasArchFlag = rawArgs.some(arg => ['--x64', '--arm64', '--ia32', '--universal'].includes(arg))

const hostPlatformFlag = process.platform === 'win32'
  ? '--win'
  : process.platform === 'darwin'
    ? '--mac'
    : '--linux'
const hostArchFlag = process.arch === 'arm64' ? '--arm64' : '--x64'

const filteredArgs = rawArgs.filter(arg => arg !== '--current' && arg !== '--skip-build')
const skipBuild = rawArgs.includes('--skip-build')
const builderArgs = [
  ...(hasPlatformFlag ? [] : [hostPlatformFlag]),
  ...(hasArchFlag ? [] : [hostArchFlag]),
  ...filteredArgs,
]

const targetPlatforms = new Set()
if (builderArgs.some(a => a === '--win' || a === '-w')) targetPlatforms.add('win32')
if (builderArgs.some(a => a === '--mac' || a === '-m')) targetPlatforms.add('darwin')
if (builderArgs.some(a => a === '--linux' || a === '-l')) targetPlatforms.add('linux')

const targetArchs = new Set()
if (builderArgs.includes('--x64')) targetArchs.add('x64')
if (builderArgs.includes('--arm64')) targetArchs.add('arm64')
if (builderArgs.includes('--universal')) targetArchs.add('universal')

const localElectronDist = path.join(projectRoot, 'node_modules', 'electron', 'dist')
const canUseLocalElectronDist =
  targetPlatforms.size === 1 &&
  targetPlatforms.has(process.platform) &&
  targetArchs.size === 1 &&
  targetArchs.has(process.arch) &&
  existsSync(localElectronDist) &&
  !builderArgs.some(arg => arg.startsWith('-c.electronDist='))

if (canUseLocalElectronDist) {
  builderArgs.push('-c.electronDist=node_modules/electron/dist')
}

if (!skipBuild) {
  runTool(npmCmd, ['run', 'build'])
}
runTool(npxCmd, ['electron-builder', ...builderArgs])
runTool(npmCmd, ['run', 'audit:release'])
runTool(process.execPath, ['scripts/sign-release.mjs'])
