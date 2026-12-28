import { registerPlugin } from '@capacitor/core'
import { Filesystem } from '@capacitor/filesystem'
import { createStore, get, set, del } from 'idb-keyval'
import { useSyncExternalStore } from 'react'
import { service } from './bridge'
import { native } from './http'
import { trackId } from './storage'
import type { Album, Release, Track } from './catalog'

export type Phase =
  | 'waiting'
  | 'preload'
  | 'local'
  | 'download'
  | 'encode'
  | 'saving'
  | 'done'
  | 'cancelled'
  | 'error'
export type Transfer = {
  id: string
  title: string
  name: string
  mkv: boolean
  phase: Phase
  index: number
  count: number
  percent: number
  partPercent: number
  speed: number
  bytes: number
  size: number
  saved: string[]
  message: string
  fetchMs?: number
  encodeMs?: number
}
type RequestTrack = { url: string; local?: string; name: string; title: string; file: string; bytes: number }
type Pending = { id: string; release: Release; keys: string[] }
const api = registerPlugin<{
  start(options: { id: string; title: string; mkv: boolean; tracks: RequestTrack[] }): Promise<Transfer>
  status(): Promise<Transfer | undefined>
  cancel(options: { id: string }): Promise<void>
}>('VolnaTransfers')
const store = createStore('volna-transfers', 'jobs')
const listeners = new Set<() => void>()
let current: Transfer | undefined
let pending: Pending | undefined
let stopping = ''
let timer: number | undefined
let savedCount = 0
let complete: ((r: Release, files: Record<string, string>) => Promise<void>) | undefined

export const isRunning = (job?: Transfer) => !!job && !['error', 'done', 'cancelled'].includes(job.phase)
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const useTransfer = () => useSyncExternalStore(subscribe, () => current)
export const useBusy = () => useSyncExternalStore(subscribe, () => isRunning(current))
// Keep metadata probes for subsequent tracks from displacing TorrServe's active file.
export function waitForTransfers(signal: AbortSignal) {
  signal.throwIfAborted()
  if (!isRunning(current)) return
  return new Promise<void>((resolve, reject) => {
    const off = subscribe(() => {
      if (!isRunning(current)) {
        cleanup()
        resolve()
      }
    })
    function abort() {
      cleanup()
      reject(signal.reason)
    }
    function cleanup() {
      off()
      signal.removeEventListener('abort', abort)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}
function publish(job: Transfer) {
  current = job
  listeners.forEach((notify) => notify())
}

export function transferFiles(keys: string[], uris: string[]) {
  return Object.fromEntries(uris.flatMap((uri, i) => (keys[i] && uri ? [[keys[i], uri]] : [])))
}
async function apply(job: Transfer) {
  if (job.id === stopping && isRunning(job) && job.phase !== 'waiting') {
    await api
      .cancel({ id: job.id })
      .then(() => {
        stopping = ''
      })
      .catch(() => {})
  }
  if (pending?.id === job.id && complete) {
    if (job.saved.length > savedCount) {
      await complete(pending.release, transferFiles(pending.keys, job.saved))
      savedCount = job.saved.length
    }
    if (!isRunning(job)) {
      pending = undefined
      await del('pending', store).catch(() => {})
    }
  }
  publish(job)
  if (isRunning(job)) schedule()
}
function schedule() {
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void refresh(), document.hidden ? 1600 : 300)
}
async function refresh() {
  const known = current?.id
  try {
    const job = await api.status()
    if (known !== current?.id || !job?.id || (known && job.id !== known)) return
    await apply(job)
  } catch {
    if (isRunning(current)) schedule()
  }
}
// A suspended WebView can catch up from the service's saved list of published URIs.
export function observeTransfers(onFiles: NonNullable<typeof complete>) {
  if (!native) return
  complete = onFiles
  let disposed = false
  void get<Pending>('pending', store)
    .catch(() => undefined)
    .then((old) => {
      if (disposed || current) return
      pending = old
      void refresh()
    })
  function resume() {
    if (!document.hidden && isRunning(current)) schedule()
  }
  document.addEventListener('visibilitychange', resume)
  return () => {
    disposed = true
    complete = undefined
    window.clearTimeout(timer)
    document.removeEventListener('visibilitychange', resume)
  }
}
export async function beginTransfer(
  r: Release,
  a: Album,
  tracks: Track[],
  mkv: boolean,
  files: Record<string, string>,
) {
  if (!native || isRunning(current) || !tracks.length) return
  const id = crypto.randomUUID()
  const title = [a.artist, tracks.length === 1 ? tracks[0].name : a.name].filter(Boolean).join(' — ')
  const initial: Transfer = {
    id,
    title,
    name: tracks[0].name,
    mkv,
    phase: 'waiting',
    index: 0,
    count: tracks.length,
    percent: 0,
    partPercent: 0,
    speed: 0,
    bytes: 0,
    size: tracks[0].bytes,
    saved: [],
    message: '',
  }
  savedCount = 0
  stopping = ''
  publish(initial)
  try {
    if (
      (await service.storage()).legacy &&
      (await Filesystem.requestPermissions()).publicStorage !== 'granted'
    )
      throw Error('Разрешите запись файлов в настройках Android.')
    pending = mkv ? undefined : { id, release: r, keys: tracks.map(trackId) }
    if (pending) await set('pending', pending, store)
    if (stopping === id) {
      await apply({ ...initial, phase: 'cancelled' })
      return
    }
    const job = await api.start({
      id,
      title,
      mkv,
      tracks: tracks.map((t) => ({
        name: t.name,
        title: [a.artist, a.name, t.name].filter(Boolean).join(' - '),
        file: t.file,
        url: t.url,
        bytes: t.bytes,
        local: mkv ? files[trackId(t)] || t.local : undefined,
      })),
    })
    await apply(job)
  } catch (e) {
    const message = (e as Error).message || ''
    await apply({
      ...initial,
      phase: 'error',
      message: /[а-яА-Я]/.test(message)
        ? message
        : 'Не удалось запустить загрузку. Проверьте доступ к памяти телефона.',
    })
  }
}
export async function cancelTransfer(id: string) {
  if (id !== current?.id || !isRunning(current)) return
  stopping = id
  if (current.phase !== 'waiting') {
    await api
      .cancel({ id })
      .then(() => {
        if (stopping === id) stopping = ''
      })
      .catch(() => {})
  }
}
