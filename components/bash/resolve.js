import { accessSync, constants, statSync } from 'node:fs'
import { dirname, join, basename } from 'node:path'

const REQUIRED_UTILITIES = ['ls.exe', 'cat.exe', 'grep.exe', 'find.exe']
const DEFAULT_BASH_ARGS = ['--noprofile', '--norc', '-c']
const BASH_NAMES = ['bash.exe', 'bash']
const BASH_SUBDIRECTORIES = [['usr', 'bin'], ['bin']]

function clean(value) {
  const unboxed = value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value
  return typeof unboxed === 'string' ? unboxed.trim().replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, (_, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted) : ''
}

function existingFile(value) {
  const path = clean(value)
  if (!path) return false
  try {
    const stat = statSync(path)
    accessSync(path, constants.R_OK)
    return stat.isFile() || stat.isSymbolicLink()
  } catch {
    return false
  }
}

function existingDirectory(value) {
  const path = clean(value)
  if (!path) return false
  try {
    const stat = statSync(path)
    accessSync(path, constants.R_OK)
    return stat.isDirectory()
  } catch {
    return false
  }
}

export function environmentPath(env = process.env) {
  const value = env.PATH ?? env.Path ?? Object.entries(env).find(([key]) => key.toLowerCase() === 'path')?.[1]
  return typeof value === 'string' ? value : ''
}

function pathEntries(env) {
  const raw = environmentPath(env)
  return raw.split(process.platform === 'win32' ? ';' : ':').map(clean).filter(Boolean)
}

function unique(values) {
  const seen = new Set()
  return values.filter((value) => {
    const key = process.platform === 'win32' ? value.toLowerCase() : value
    if (!value || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function pathDerivedBashRoots(env) {
  return pathEntries(env).flatMap((entry) => {
    const tail = basename(entry).toLowerCase()
    if (tail !== 'bin' && tail !== 'cmd') return []
    const parent = basename(dirname(entry)).toLowerCase()
    return parent === 'usr' || parent === 'mingw64' ? [dirname(dirname(entry))] : [dirname(entry)]
  })
}

function bashInstallRoots(env) {
  const programFiles = clean(env.ProgramFiles) || 'C:\\Program Files'
  const localAppData = clean(env.LOCALAPPDATA) || join(clean(env.USERPROFILE) || '', 'AppData', 'Local')
  return unique([
    join(programFiles, 'Git'),
    join(localAppData, 'Programs', 'Git'),
    'C:\\msys64',
    join(clean(env.USERPROFILE) || '', 'scoop', 'apps', 'git', 'current'),
    ...pathDerivedBashRoots(env)
  ])
}

// Git installed outside the standard locations only shows up on PATH, and PATH may
// also carry the WSL launcher (%SystemRoot%\System32\bash.exe), which exists as a
// file but prints a stub message instead of running a command. Prefer bash found
// through a real Git/MSYS2 install root over whatever PATH resolves first.
function bashCandidates(configured, env) {
  const configuredPath = clean(configured)
  if (configuredPath) return [configuredPath]
  return unique([
    ...bashInstallRoots(env).flatMap((root) => BASH_SUBDIRECTORIES.map((segments) => join(root, ...segments, 'bash.exe'))),
    ...pathEntries(env).flatMap((entry) => BASH_NAMES.map((name) => join(entry, name)))
  ])
}

function isWslLauncher(value, env) {
  const path = clean(value)
  if (!path) return false
  const systemDirectory = (clean(env.SystemRoot) || clean(env.windir) || 'C:\\Windows').toLowerCase().replace(/[\\/]+$/, '')
  const directory = dirname(path).toLowerCase().replace(/[\\/]+$/, '')
  return directory === systemDirectory || directory === join(systemDirectory, 'system32')
}

function configuredCoreutilsBinCandidates(value) {
  const configured = clean(value)
  if (!configured) return []
  if (existingFile(configured)) {
    const directory = dirname(configured)
    return unique([directory, join(directory, 'bin'), join(directory, 'cmd'), dirname(directory)])
  }
  if (existingDirectory(configured)) {
    return unique([configured, join(configured, 'bin'), join(configured, 'cmd')])
  }
  return [configured]
}

function coreutilsBinCandidates(config, env) {
  const configuredBin = clean(config?.coreutilsBinPath)
  const configured = clean(config?.coreutilsPath)
  const programFiles = clean(env.ProgramFiles) || 'C:\\Program Files'
  const localAppData = clean(env.LOCALAPPDATA) || join(clean(env.USERPROFILE) || '', 'AppData', 'Local')
  const roots = [
    join(programFiles, 'coreutils'),
    join(localAppData, 'Programs', 'coreutils'),
    join(clean(env.USERPROFILE) || '', 'scoop', 'apps', 'coreutils', 'current'),
    ...pathEntries(env).filter((entry) => /coreutils/i.test(entry))
  ]
  if (configuredBin) return [configuredBin]
  if (configured) return configuredCoreutilsBinCandidates(configured)
  return unique([
    ...roots.flatMap((root) => [root, join(root, 'bin'), join(root, 'cmd')])
  ])
}

function configuredCoreutilsExecutable(configuredPath, coreutilsBinPath) {
  if (existingFile(configuredPath)) return configuredPath
  const configured = clean(configuredPath)
  if (configured) {
    const candidate = [join(configured, 'coreutils.exe'), join(dirname(configured), 'coreutils.exe')].find(existingFile)
    if (candidate) return candidate
  }
  return join(dirname(coreutilsBinPath), 'coreutils.exe')
}

function completeCoreutilsBin(path) {
  if (!existingDirectory(path)) return false
  return REQUIRED_UTILITIES.every((utility) => existingFile(join(path, utility)))
}

function diagnostic({ bashCandidatePaths, binCandidates, configuredBash, configuredBashIsWslLauncher, configuredCoreutils, invalidCoreutilsPath, language }) {
  const bash = bashCandidatePaths.length > 0 ? bashCandidatePaths.join('\n  ') : '(none)'
  const bins = binCandidates.length > 0 ? binCandidates.join('\n  ') : '(none)'
  if (language === 'zh') {
    return [
      'Coreutils Bash 不可用。',
      configuredBashIsWslLauncher
        ? `配置的 bashPath 是 Windows 的 WSL 启动器，无法执行 Bash 命令：${configuredBash}`
        : configuredBash ? `配置的 bashPath 不存在或不可执行：${configuredBash}` : `已检查的 bash.exe 位置：\n  ${bash}`,
      invalidCoreutilsPath ? `配置的 coreutilsPath 不存在或不是文件：${invalidCoreutilsPath}` : configuredCoreutils ? `配置的 Coreutils 路径不完整：${configuredCoreutils}` : `已检查的 Coreutils 命令目录：\n  ${bins}`,
      '请安装 Git for Windows 或 MSYS2 提供 bash.exe，并通过 winget install Microsoft.Coreutils 安装 Microsoft Coreutils。',
      '可在插件配置中设置 bashPath、coreutilsPath 或 coreutilsBinPath。'
    ].join('\n')
  }
  return [
    'Coreutils Bash is unavailable.',
    configuredBashIsWslLauncher
      ? `Configured bashPath is the Windows WSL launcher, which cannot run Bash commands: ${configuredBash}`
      : configuredBash ? `Configured bashPath does not exist or is not executable: ${configuredBash}` : `Checked bash.exe locations:\n  ${bash}`,
    invalidCoreutilsPath ? `Configured coreutilsPath does not exist or is not a file: ${invalidCoreutilsPath}` : configuredCoreutils ? `Configured coreutils path is incomplete: ${configuredCoreutils}` : `Checked Coreutils command directories:\n  ${bins}`,
    'Install Git for Windows or MSYS2 for bash.exe, then install Microsoft Coreutils with: winget install Microsoft.Coreutils',
    'You can configure bashPath, coreutilsPath, or coreutilsBinPath in the plugin row.'
  ].join('\n')
}

export function resolveCoreutilsRuntime(config = {}, env = process.env) {
  const bashCandidatePaths = bashCandidates(config.bashPath, env)
  const bashPath = bashCandidatePaths.find((candidate) => existingFile(candidate) && !isWslLauncher(candidate, env))
  const binCandidates = coreutilsBinCandidates(config, env)
  const coreutilsBinPath = binCandidates.find(completeCoreutilsBin)
  const configuredBash = clean(config.bashPath)
  const configuredCoreutilsPath = clean(config.coreutilsPath)
  const invalidCoreutilsPath = configuredCoreutilsPath && !existingFile(configuredCoreutilsPath) && !existingDirectory(configuredCoreutilsPath) ? configuredCoreutilsPath : undefined
  if (!bashPath || !coreutilsBinPath || invalidCoreutilsPath) {
    throw new Error(diagnostic({
      bashCandidatePaths,
      binCandidates,
      configuredBash,
      configuredBashIsWslLauncher: isWslLauncher(configuredBash, env),
      configuredCoreutils: clean(config.coreutilsBinPath || config.coreutilsPath),
      invalidCoreutilsPath,
      language: /^(zh|zh[-_])/i.test(env.LC_ALL || env.LC_MESSAGES || env.LANG || '') ? 'zh' : 'en'
    }))
  }
  const coreutilsPath = configuredCoreutilsExecutable(configuredCoreutilsPath, coreutilsBinPath)
  return {
    bashPath,
    bashDirectory: dirname(bashPath),
    coreutilsBinPath,
    coreutilsPath
  }
}

export function prependRuntimePath(runtime, existingPath = '') {
  const separator = process.platform === 'win32' ? ';' : ':'
  return unique([runtime.coreutilsBinPath, runtime.bashDirectory, ...String(existingPath).split(separator).map(clean)]).join(separator)
}

export function runtimeEnvironment(runtime, env = {}) {
  const result = { ...env }
  const pathKey = Object.keys(result).find((key) => key.toLowerCase() === 'path')
  const existingPath = pathKey === undefined ? environmentPath() : environmentPath(result)
  // Node sorts environment keys on Windows and keeps only one PATH spelling.
  for (const key of Object.keys(result)) {
    if (key.toLowerCase() === 'path') delete result[key]
  }
  return {
    ...result,
    PATH: prependRuntimePath(runtime, existingPath),
    DSH_COREUTILS_BASH: '1',
    DSH_COREUTILS_BIN: runtime.coreutilsBinPath
  }
}

export function bashCommandArgv(runtime, command) {
  return [runtime.bashPath, ...DEFAULT_BASH_ARGS, command]
}

export function terminalShellArgs(config) {
  const args = Array.isArray(config?.shellArgs) ? config.shellArgs.filter((value) => typeof value === 'string') : []
  return args.length > 0 ? args : ['--noprofile', '--norc', '-i']
}

export function runtimeSummary(runtime) {
  return `${basename(runtime.bashPath)} + ${runtime.coreutilsBinPath}`
}
