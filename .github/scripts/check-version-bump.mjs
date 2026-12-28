import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { resolve } from 'node:path'

const VERSION_FILES = new Set([
  'package.json',
  'src-tauri/Cargo.toml',
  'src-tauri/Cargo.lock',
  'src-tauri/tauri.conf.json'
])

const FRONTEND_EXACT = new Set([
  'index.html',
  'vite.config.ts',
  'tsconfig.json',
  'svelte.config.js',
  'package.json',
  'pnpm-lock.yaml',
  '.github/workflows/ci.yml'
])

const ZERO_SHA = '0000000000000000000000000000000000000000'

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function getChangedLines(base, head, file) {
  const diff = git(['diff', '-U0', `${base}..${head}`, '--', file])
  const lines = []
  for (const line of diff.split(/\r?\n/)) {
    if (!line.startsWith('+') && !line.startsWith('-')) continue
    if (line.startsWith('+++') || line.startsWith('---')) continue
    lines.push(line)
  }
  return lines
}

function isJsonVersionOnly(lines) {
  if (lines.length === 0) return false
  const re = /^[+-]\s*"version":\s*"[^"]+",?\s*$/
  return lines.every(line => re.test(line))
}

function isCargoTomlVersionOnly(base, head) {
  const lines = getChangedLines(base, head, 'src-tauri/Cargo.toml')
  if (lines.length !== 2) return false
  const re = /^[+-]version\s*=\s*"[^"]+"\s*$/
  if (!lines.every(line => re.test(line))) return false
  const fullDiff = git(['diff', '-U3', `${base}..${head}`, '--', 'src-tauri/Cargo.toml'])
  return /^@@ .* @@ \[package\]/m.test(fullDiff) || /^ \[package\]$/m.test(fullDiff)
}

function isCargoLockVersionOnly(base, head) {
  const diff = git(['diff', '-U3', `${base}..${head}`, '--', 'src-tauri/Cargo.lock'])
  const hunks = diff.split(/^@@ /m).slice(1)
  if (hunks.length === 0) return false
  const versionRe = /^[+-]version\s*=\s*"[^"]+"\s*$/
  for (const hunk of hunks) {
    const body = hunk.split(/\r?\n/).slice(1)
    const changed = body.filter(l => (l.startsWith('+') || l.startsWith('-')) && !l.startsWith('+++') && !l.startsWith('---'))
    if (changed.length === 0 || !changed.every(l => versionRe.test(l))) return false
    if (!body.some(l => l.trim() === 'name = "vekmd"')) return false
  }
  return true
}

function isVersionOnlyBump(base, head, files) {
  if (files.length === 0) return false
  if (!files.every(file => VERSION_FILES.has(file))) return false
  for (const file of files) {
    if (file === 'package.json' || file === 'src-tauri/tauri.conf.json') {
      if (!isJsonVersionOnly(getChangedLines(base, head, file))) return false
    } else if (file === 'src-tauri/Cargo.toml') {
      if (!isCargoTomlVersionOnly(base, head)) return false
    } else if (file === 'src-tauri/Cargo.lock') {
      if (!isCargoLockVersionOnly(base, head)) return false
    }
  }
  return true
}

function isFrontendPath(file) {
  return (
    FRONTEND_EXACT.has(file) ||
    file.startsWith('src/') ||
    file.startsWith('tests/') ||
    file.startsWith('.github/scripts/')
  )
}

function isRustPath(file) {
  return (
    file.startsWith('src-tauri/') ||
    file === '.github/workflows/ci.yml' ||
    file.startsWith('.github/scripts/')
  )
}

function detectChanges(base, head) {
  const fallback = { skip_all: false, frontend: true, ui: true, rust: true, reason: 'fallback' }
  if (!base || !head || base === ZERO_SHA || head === ZERO_SHA) {
    return fallback
  }
  let files
  try {
    const raw = git(['diff', '--name-only', `${base}..${head}`]).trim()
    files = raw ? raw.split(/\r?\n/).filter(Boolean) : []
  } catch {
    return fallback
  }
  if (files.length === 0) {
    return { skip_all: true, frontend: false, ui: false, rust: false, reason: 'empty-diff' }
  }
  if (isVersionOnlyBump(base, head, files)) {
    return { skip_all: true, frontend: false, ui: false, rust: false, reason: 'version-only' }
  }
  const frontend = files.some(isFrontendPath)
  const rust = files.some(isRustPath)
  return {
    skip_all: !frontend && !rust,
    frontend,
    ui: frontend,
    rust,
    reason: 'path-filter'
  }
}

function main() {
  const base = process.argv[2] ?? process.env.BASE_SHA ?? ''
  const head = process.argv[3] ?? process.env.HEAD_SHA ?? 'HEAD'
  const result = detectChanges(base, head)
  const lines = [
    `skip_all=${result.skip_all}`,
    `frontend=${result.frontend}`,
    `ui=${result.ui}`,
    `rust=${result.rust}`,
    `reason=${result.reason}`
  ]
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`, 'utf8')
  }
  process.stdout.write(`${lines.join('\n')}\n`)
}

if (resolve(process.argv[1] ?? '') === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  main()
}

export { detectChanges, isVersionOnlyBump }
