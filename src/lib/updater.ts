import { isTauri } from '@tauri-apps/api/core'
import { check, type Update } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'

export interface UpdateInfo {
  version: string
  body?: string
}

export type CheckResult =
  | { status: 'unsupported' }
  | { status: 'up-to-date' }
  | { status: 'ready'; info: UpdateInfo }
  | { status: 'error'; message: string }

let readyUpdate: Update | null = null
let inFlight: Promise<CheckResult> | null = null

function toInfo(update: Update): UpdateInfo {
  return {
    version: update.version,
    body: update.body?.trim() || undefined
  }
}

export function getReadyUpdate(): UpdateInfo | null {
  return readyUpdate ? toInfo(readyUpdate) : null
}

export function checkAndPreDownload(onDownloading?: (version: string) => void): Promise<CheckResult> {
  if (!isTauri()) return Promise.resolve({ status: 'unsupported' })
  if (readyUpdate) return Promise.resolve({ status: 'ready', info: toInfo(readyUpdate) })
  if (inFlight) return inFlight

  inFlight = (async (): Promise<CheckResult> => {
    let candidate: Update | null = null
    try {
      candidate = await check()
      if (!candidate) return { status: 'up-to-date' }
      onDownloading?.(candidate.version)
      await candidate.download()
      readyUpdate = candidate
      candidate = null
      return { status: 'ready', info: toInfo(readyUpdate) }
    } catch (reason) {
      return { status: 'error', message: reason instanceof Error ? reason.message : String(reason) }
    } finally {
      if (candidate) {
        try { await candidate.close() } catch { /* 忽略清理错误 */ }
      }
      inFlight = null
    }
  })()

  return inFlight
}

export async function installAndRestart(): Promise<void> {
  if (!isTauri() || !readyUpdate) return
  const target = readyUpdate
  await target.install()
  readyUpdate = null
  try { await target.close() } catch { /* 忽略清理错误 */ }
  await relaunch()
}
