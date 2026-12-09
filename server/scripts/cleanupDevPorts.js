import { execFileSync } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadEnvFiles } from '../lib/supabase.js'

loadEnvFiles(false)

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '../..')
const repoMarker = path.basename(rootDir).toLowerCase()
const rootDirLower = rootDir.toLowerCase()
const API_PORT = parseInt(process.env.PORT || '4000', 10)
const VITE_PORT = 5173

function canListen(port, host) {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.unref()
    srv.once('error', (err) => {
      if (err.code === 'EAFNOSUPPORT' || err.code === 'EADDRNOTAVAIL') resolve(true)
      else resolve(false)
    })
    srv.once('listening', () => {
      srv.close(() => resolve(true))
    })
    srv.listen(port, host)
  })
}

async function isPortFree(port) {
  const [v4, v6] = await Promise.all([canListen(port, '0.0.0.0'), canListen(port, '::')])
  return v4 && v6
}

async function waitForPortsFree(ports, timeoutMs = 3500) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const checks = await Promise.all(ports.map(p => isPortFree(p)))
    if (checks.every(Boolean)) return true
    await new Promise(r => setTimeout(r, 150))
  }
  const finalChecks = await Promise.all(ports.map(p => isPortFree(p)))
  return finalChecks.every(Boolean)
}

function getWindowsProcessesAndListeners() {
  const psScript = `
    $procs = Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='cmd.exe' OR Name='powershell.exe' OR Name='pwsh.exe'" | Select-Object ProcessId, ParentProcessId, Name, CommandLine
    $listeners = @{}
    foreach ($conn in (Get-NetTCPConnection -State Listen -LocalPort ${API_PORT},${VITE_PORT} -ErrorAction SilentlyContinue)) {
      $port = [int]$conn.LocalPort
      $pidVal = [int]$conn.OwningProcess
      if ($pidVal) {
        $listeners["$port"] = @($listeners["$port"]) + $pidVal
      }
    }
    [PSCustomObject]@{ procs = $procs; listeners = $listeners } | ConvertTo-Json -Depth 4 -Compress
  `
  const out = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', psScript],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim()
  return out ? JSON.parse(out) : { procs: [], listeners: {} }
}

function cleanupWindows() {
  const { procs = [], listeners = {} } = getWindowsProcessesAndListeners()
  const procList = Array.isArray(procs) ? procs : [procs]
  const byPid = new Map(procList.map(p => [Number(p.ProcessId), p]))

  // Protect this script and every ancestor process (npm, cmd, terminal, IDE)
  const selfAndAncestors = new Set()
  let cur = process.pid
  while (cur && !selfAndAncestors.has(cur)) {
    selfAndAncestors.add(cur)
    const info = byPid.get(cur)
    cur = info ? Number(info.ParentProcessId) : 0
  }

  const matched = new Set()
  const portPids = new Set([
    ...(Array.isArray(listeners[String(API_PORT)]) ? listeners[String(API_PORT)] : []),
    ...(Array.isArray(listeners[String(VITE_PORT)]) ? listeners[String(VITE_PORT)] : []),
  ].map(Number).filter(Boolean))

  for (const p of procList) {
    const pid = Number(p.ProcessId)
    if (!pid || selfAndAncestors.has(pid)) continue
    const procName = String(p.Name || '').toLowerCase()
    if (procName !== 'node.exe' && procName !== 'cmd.exe') continue
    const cmd = String(p.CommandLine || '')
    const cmdLower = cmd.toLowerCase()
    const isRepoProcess =
      cmdLower.includes(rootDirLower) ||
      cmdLower.includes(repoMarker) ||
      /server[\\/]+index\.js/i.test(cmd)
    const isApiIndexListener =
      portPids.has(pid) &&
      /\bnode(?:\.exe)?\b/i.test(String(p.Name || '')) &&
      /\bindex\.js\b/i.test(cmd) &&
      (!/[/\\]/.test(cmd.replace(/.*node(?:\.exe)?["']?\s*/i, '')) || isRepoProcess)

    if (isRepoProcess || isApiIndexListener) {
      matched.add(pid)
    }
  }

  // Include watch parents of matched index.js processes and all descendants of matched processes
  let changed = true
  while (changed) {
    changed = false
    for (const p of procList) {
      const pid = Number(p.ProcessId)
      const ppid = Number(p.ParentProcessId)
      if (!pid || selfAndAncestors.has(pid)) continue

      if (ppid && matched.has(ppid) && !matched.has(pid)) {
        matched.add(pid)
        changed = true
      }
      if (matched.has(pid) && ppid && !selfAndAncestors.has(ppid) && !matched.has(ppid)) {
        const parent = byPid.get(ppid)
        const parentCmd = String(parent?.CommandLine || '')
        if (/--watch\s+(?:server[\\/])?index\.js/i.test(parentCmd)) {
          matched.add(ppid)
          changed = true
        }
      }
    }
  }

  if (matched.size === 0) return 0

  let killed = 0
  for (const pid of matched) {
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
      killed += 1
    } catch {}
  }
  return killed
}

function cleanupPosix() {
  let killed = 0
  for (const port of [API_PORT, VITE_PORT]) {
    try {
      const out = execFileSync('lsof', ['-ti', `tcp:${port}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
      for (const line of out.split(/\r?\n/)) {
        const pid = parseInt(line, 10)
        if (pid && pid !== process.pid && pid !== process.ppid) {
          try {
            process.kill(pid, 'SIGTERM')
            killed += 1
          } catch {}
        }
      }
    } catch {}
  }
  return killed
}

async function run() {
  const killed = process.platform === 'win32' ? cleanupWindows() : cleanupPosix()
  if (killed > 0) {
    console.log(`[dev-cleanup] Stopped ${killed} stale MiniLikha dev process(es).`)
  }
  const portsFree = await waitForPortsFree([API_PORT, VITE_PORT])
  if (!portsFree) {
    const apiFree = await isPortFree(API_PORT)
    const viteFree = await isPortFree(VITE_PORT)
    if (!apiFree) console.error(`[dev-cleanup] Port ${API_PORT} is still occupied by another process.`)
    if (!viteFree) console.error(`[dev-cleanup] Port ${VITE_PORT} is still occupied by another process.`)
    process.exit(1)
  }
}

run().catch((err) => {
  console.warn('[dev-cleanup]', err.message)
})
