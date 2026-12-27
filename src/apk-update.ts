/**
 * Self updates of the APKs from GitHub releases, for copies no store updates: compares the release number baked into the
 * build with the newest release, downloads its APK and hands it to the Android installer. Its progress is a ProgressSource.
 */
import { DownloadTask, File, Paths } from 'expo-file-system'
import * as IntentLauncher from 'expo-intent-launcher'
import { Platform } from 'react-native'
import { percentOf, sameProgress, type ProgressSource, type UpdateProgress } from './updates.ts'

const GRANT_READ_URI_PERMISSION = 1

export type AppRelease = { tag: string; apkUrl: string }
export type ApkUpdaterOptions = {
  /** "owner/name" on GitHub. */
  repository: string
  /** The number this APK was released as, undefined for builds without a release. */
  current?: string
  /** False for store builds. */
  enabled?: boolean
  /** File name of a release's APK. */
  asset: (tag: string) => string
  /** Space the APK and its installation need. */
  neededBytes?: number
}

/** Why a download failed; the app has the words for it. `freeBytes` comes with "no-space". */
export class ApkUpdateError extends Error {
  readonly reason: 'no-space' | 'cancelled' | 'incomplete'
  readonly freeBytes?: number
  constructor(reason: ApkUpdateError['reason'], freeBytes?: number) {
    super(reason)
    this.name = 'ApkUpdateError'
    this.reason = reason
    this.freeBytes = freeBytes
  }
}

export function createApkUpdater({ repository, current, enabled = true, asset, neededBytes = 0 }: ApkUpdaterOptions) {
  let progress: UpdateProgress | null = null
  let accepted: AppRelease | null = null
  const listeners = new Set<() => void>()
  const set = (next: UpdateProgress | null) => {
    if (sameProgress(progress, next)) return
    progress = next
    for (const listener of listeners) listener()
  }
  const releases = `https://github.com/${repository}/releases`
  const apkFile = () => new File(Paths.cache, `${repository.split('/')[1]}-update.apk`)

  async function load(release: AppRelease) {
    const file = apkFile()
    if (file.exists) file.delete()
    // A download cut short by a full disk ends in Android's unhelpful "parse error", so say it first.
    const free = Paths.availableDiskSpace
    if (free < neededBytes) throw new ApkUpdateError('no-space', free)
    let expected = 0
    const task = new DownloadTask(release.apkUrl, file)
    task.addListener('progress', ({ bytesWritten, totalBytes }) => {
      if (totalBytes > 0) expected = totalBytes
      if (progress?.phase === 'downloading') set({ phase: 'downloading', percent: percentOf(bytesWritten, totalBytes) })
    })
    const apk = await task.downloadAsync()
    if (!apk) throw new ApkUpdateError('cancelled')
    if (expected && apk.size !== expected) throw new ApkUpdateError('incomplete')
  }

  /** Downloads a release someone accepted. Afterwards the progress is "ready" or "failed", it never throws. */
  async function download(release: AppRelease) {
    if (progress?.phase === 'downloading') return
    accepted = release
    set({ phase: 'downloading', percent: null })
    try {
      await load(release)
      set({ phase: 'ready', percent: 100 })
    } catch (error) {
      set({ phase: 'failed', percent: null, error })
    }
  }

  /** Opens the Android installer. Someone who cancels there finds the update still ready. */
  async function proceed() {
    if (!accepted || !(progress?.phase === 'ready' || progress?.phase === 'failed')) return
    // Android may clear the cache at any time.
    if (progress.phase === 'failed' || !apkFile().exists) return download(accepted)
    try {
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
        data: apkFile().contentUri,
        type: 'application/vnd.android.package-archive',
        flags: GRANT_READ_URI_PERMISSION,
      })
    } catch (error) {
      set({ phase: 'failed', percent: null, error })
    }
  }

  const source: ProgressSource = {
    getProgress: () => progress,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    proceed,
    close: () => {
      if (progress?.phase === 'failed') set(null)
    },
  }

  return {
    ...source,
    download,

    /** Only APKs that carry a release number update themselves. */
    available: Platform.OS === 'android' && enabled && !!current,

    /** The newest release, or null when this copy is already on it. */
    async find(): Promise<AppRelease | null> {
      // The release page redirects to /releases/tag/<newest> and has no API rate limit.
      const res = await fetch(`${releases}/latest`, { method: 'HEAD' })
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
      const tag = res.url.split('/tag/')[1]
      // Releases are numbered (001, 002, …); anything else never ends up in a download address.
      if (!tag || !/^\d+$/.test(tag) || Number(tag) <= Number(current ?? 0)) return null
      return { tag, apkUrl: `${releases}/download/${tag}/${asset(tag)}` }
    },

    /** Removes the APK of the last update, it is installed by now. */
    cleanup() {
      try {
        if (apkFile().exists) apkFile().delete()
      } catch {
        // Not worth more than a try.
      }
    },
  }
}
