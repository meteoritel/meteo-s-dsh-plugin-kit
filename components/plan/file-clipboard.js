import { spawn } from 'node:child_process'
import { lstat } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { PlanError } from './artifacts.js'

const windowsCopy = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Windows.Forms',
  '$files = New-Object System.Collections.Specialized.StringCollection',
  '[void]$files.Add($env:METEO_PLAN_FILE)',
  '[System.Windows.Forms.Clipboard]::SetFileDropList($files)',
].join('; ')

// File managers consume a file list rather than clipboard text, even for Markdown.
export async function copyPlanFile(filename) {
  if (!(await lstat(filename)).isFile()) throw new PlanError('invalid', 'Expected a regular plan file')
  const options = { windowsHide: true, timeout: 5000, stdio: 'ignore' }
  let child
  if (process.platform === 'win32') {
    const shell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    child = spawn(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-Command', windowsCopy], {
      ...options, env: { ...process.env, METEO_PLAN_FILE: filename },
    })
  } else if (process.platform === 'darwin') {
    child = spawn('/usr/bin/osascript', [
      '-e', 'on run argv', '-e', 'set the clipboard to (POSIX file (item 1 of argv) as alias)', '-e', 'end run', filename,
    ], options)
  } else {
    const uri = pathToFileURL(filename).href + '\r\n'
    if (process.env.WAYLAND_DISPLAY) {
      child = spawn('wl-copy', ['--type', 'text/uri-list', uri], options)
    } else {
      child = spawn('xclip', ['-selection', 'clipboard', '-t', 'text/uri-list', '-i'], {
        ...options, stdio: ['pipe', 'ignore', 'ignore'],
      })
      child.stdin.end(uri)
    }
  }
  await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.stdin?.once('error', reject)
    child.once('exit', code => {
      if (code === 0) resolve()
      else reject(new PlanError('copyFailed', 'Could not copy the plan file'))
    })
  })
}
