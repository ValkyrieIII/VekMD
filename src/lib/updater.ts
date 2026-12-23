import { isTauri } from '@tauri-apps/api/core'
import { check, type Update } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'

export interface UpdateInfo {
  version: string
  body?: string
}

export interface DownloadProgress {
  version: string
  downloaded: number
  total?: number
  percent?: number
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

export function checkAndPreDownload(
  onDownloading?: (version: string) => void,
  onProgress?: (progress: DownloadProgress | null) => void
): Promise<CheckResult> {
  if (!isTauri()) return Promise.resolve({ status: 'unsupported' })
  if (readyUpdate) return Promise.resolve({ status: 'ready', info: toInfo(readyUpdate) })
  if (inFlight) return inFlight

  inFlight = (async (): Promise<CheckResult> => {
    let candidate: Update | null = null
    try {
      candidate = await check()
      if (!candidate) return { status: 'up-to-date' }
      const version = candidate.version
      let downloaded = 0
      let total: number | undefined
      onDownloading?.(version)
      onProgress?.({ version, downloaded: 0 })
      await candidate.download(event => {
        if (event.event === 'Started') {
          total = event.data.contentLength && event.data.contentLength > 0
            ? event.data.contentLength
            : undefined
          downloaded = 0
          onProgress?.({ version, downloaded, total, percent: total ? 0 : undefined })
        } else if (event.event === 'Progress') {
          downloaded += event.data.chunkLength
          const percent = total ? Math.min(100, Math.round((downloaded / total) * 100)) : undefined
          onProgress?.({ version, downloaded, total, percent })
        }
      })
      readyUpdate = candidate
      candidate = null
      onProgress?.(null)
      return { status: 'ready', info: toInfo(readyUpdate) }
    } catch (reason) {
      onProgress?.(null)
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
