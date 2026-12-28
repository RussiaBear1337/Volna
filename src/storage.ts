import { createStore, get, set, values, promisifyRequest } from 'idb-keyval'
import type { Entry, Target } from './collection'
import { initial, normalize, restoreConfig, type Config } from './api'
import { normalizeProxy } from './publicSearch'

import type { Album, Track } from './catalog'
export const trackId = (t: Track) => 'track:' + (t.url.match(/[?&]index=(\d+)/)?.[1] ?? t.name + '|' + t.file)
export const albumId = (a: Album) => 'album:' + (a.origin?.demo ? a.name : trackId(a.tracks[0]))

export type TrackRef = { release: string; album: string; track: string }
export type Playlist = { id: string; name: string; items: TrackRef[] }
export type LibraryData = { records: Record<string, Entry>; playlists: Playlist[] }
type Snapshot = LibraryData & { version: 2; revision: number }
const store = createStore('volna-collection', 'releases')
const prefs = createStore('volna-preferences', 'settings')
const copyKey = 'volna.library.v2'
let revision = 0
const settings = new Map<string, { value: unknown; revision: number }>()
const flag = (text: string) => window.dispatchEvent(new CustomEvent('storageError', { detail: text }))
function parse<T>(key: string): T | undefined {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined
  } catch {
    return
  }
}
export function preference<T>(key: string, fallback: T): T {
  return (settings.get(key)?.value as T) ?? parse<T>('volna.' + key) ?? fallback
}
export async function savePreference(key: string, value: unknown) {
  const name = 'volna.' + key
  const row = { value, revision: Math.max(Date.now(), (settings.get(key)?.revision ?? 0) + 1) }
  settings.set(key, row)
  let mirrored = true
  try {
    localStorage.setItem(name, JSON.stringify(value))
    localStorage.setItem(name + '.revision', String(row.revision))
  } catch {
    mirrored = false
  }
  try {
    await set(key, row, prefs)
  } catch {
    if (!mirrored) throw Error('Не удалось записать настройки. Проверьте свободное место.')
  }
}
export async function hydrate() {
  await Promise.all(
    ['config', 'appearance'].map(async (key) => {
      const db = await get<{ value: unknown; revision: number }>(key, prefs).catch(() => undefined)
      const value = parse('volna.' + key)
      const stamp = parse<number>('volna.' + key + '.revision') ?? 0
      const newer = db && (!value || db.revision > stamp) ? db.value : value
      if (newer) await savePreference(key, newer).catch(() => {})
    }),
  )
}

export function compact<T extends LibraryData>(data: T) {
  // The small mirror retains every identifier, file URI and list, without duplicating image payloads.
  return JSON.stringify(data, (key, value) =>
    key === 'cover' && typeof value === 'string' && value.startsWith('data:') ? undefined : value,
  )
}
export async function loadLibrary(): Promise<LibraryData> {
  const check = (data?: Snapshot) =>
    data?.version === 2 &&
    Number.isSafeInteger(data.revision) &&
    data.records &&
    Array.isArray(data.playlists)
      ? data
      : undefined
  const backup = check(parse<Snapshot>(copyKey))
  const rows = await values<Entry | Snapshot>(store).catch(() => undefined)
  const db = check(rows?.find((r): r is Snapshot => !!r && 'version' in r && r.version === 2))
  const best = db && (!backup || db.revision >= backup.revision) ? db : backup
  if (best?.version === 2) {
    revision = best.revision
    if (!db || best.revision > db.revision) void set('library.v2', best, store).catch(() => {})
    if (!backup || best.revision > backup.revision)
      try {
        localStorage.setItem(copyKey, compact(best))
      } catch {}
    return { records: best.records, playlists: best.playlists }
  }
  if (!rows) return { records: {}, playlists: [] }
  const entries = rows.filter((r): r is Entry => 'card' in r)
  const data = { records: Object.fromEntries(entries.map((e) => [e.card.id, e])), playlists: [] }
  if (entries.length)
    await persist(
      data,
      entries.map((e) => e.card.id),
    )
  return data
}
let writes: Promise<void> = Promise.resolve()
export function persist(data: LibraryData, legacyIds: string[] = []) {
  revision = Math.max(Date.now(), revision + 1)
  const snapshot: Snapshot = { ...data, revision, version: 2 }
  let mirrored = true
  try {
    localStorage.setItem(copyKey, compact(snapshot))
  } catch {
    mirrored = false
  }
  const job = writes.then(async () => {
    try {
      await store('readwrite', (os) => {
        // Replace the previous per-release layout in the same IndexedDB transaction.
        for (const id of legacyIds) os.delete(id)
        os.put(snapshot, 'library.v2')
        return promisifyRequest(os.transaction)
      })
    } catch {
      if (!mirrored) throw Error('Запись коллекции не удалась. Экспортируйте резервную копию.')
      flag('Коллекция записана только в локальный резерв.')
      return
    }
    if (!mirrored) flag('Для дополнительной копии не хватило места. Основная запись сохранена.')
  })
  writes = job.catch(() => {})
  return job
}
export function exportLibrary(data: LibraryData) {
  return compact({
    ...data,
    format: 'volna',
    version: 2,
    config: preference('config', initial),
    appearance: preference('appearance', {}),
  })
}
export function decodeBackup(raw: string) {
  const invalid = () => {
    throw Error('Некорректный файл резервной копии Volna')
  }
  if (raw.length > 32 * 1024 * 1024) invalid()
  const b = JSON.parse(raw) as LibraryData & {
    format: string
    version: number
    config: Config
    appearance: object
  }
  if (
    b?.format !== 'volna' ||
    b.version !== 2 ||
    !b.records ||
    !b.config ||
    !b.appearance ||
    !Array.isArray(b.playlists) ||
    typeof b.records !== 'object' ||
    Array.isArray(b.records) ||
    typeof b.appearance !== 'object'
  )
    invalid()
  const config = restoreConfig(b.config)
  config.torr = normalize(config.torr)
  config.proxy = normalizeProxy(config.proxy, config.region)
  if (config.provider !== 'auto') config.indexer = normalize(config.indexer)
  const validText = (s: unknown) => typeof s === 'string' && s.length > 0 && s.length <= 4096
  const allowed = (url?: string) => !url || /^\/demo\/\d\.webp$/.test(url)
  for (const [id, e] of Object.entries(b.records)) {
    if (
      !validText(id) ||
      ['__proto__', 'constructor', 'prototype'].includes(id) ||
      id !== e?.card?.id ||
      !Array.isArray(e.likes) ||
      !e.likes.every(validText) ||
      !e.files ||
      typeof e.files !== 'object' ||
      !Array.isArray(e.card.albums)
    )
      invalid()
    const c = e.card
    const tagsOK = (tags?: string[]) => !tags || (Array.isArray(tags) && tags.every(validText))
    if (!tagsOK(c.tags)) invalid()
    if (
      !allowed(c.cover) ||
      !validText(c.name) ||
      !validText(c.title) ||
      typeof c.artist !== 'string' ||
      typeof c.codec !== 'string' ||
      (c.link && !/^(magnet:\?|https?:\/\/)/i.test(c.link))
    )
      invalid()
    for (const a of c.albums) {
      if (
        !Array.isArray(a.tracks) ||
        !a.tracks.length ||
        !validText(a.name) ||
        typeof a.artist !== 'string' ||
        !allowed(a.cover)
      )
        invalid()
      for (const t of a.tracks) {
        if (
          !tagsOK(t.tags) ||
          !validText(t.name) ||
          !validText(t.file) ||
          !validText(t.codec) ||
          !/^https?:\/\/[^/]+\/.*stream\/|^\/demo\/[0-2]\.mp3$/.test(t.url)
        )
          invalid()
        delete t.local
      }
    }
    for (const uri of Object.values(e.files))
      if (
        !/^(content:\/\/media\/external(_primary)?\/audio\/media\/\d+|file:\/\/\/.*\/Music\/Volna\/[^/]+)$/.test(
          uri,
        )
      )
        invalid()
  }
  const ids = new Set<string>()
  for (const p of b.playlists) {
    if (!validText(p.name) || !validText(p.id) || p.id === 'new' || ids.has(p.id) || !Array.isArray(p.items))
      invalid()
    ids.add(p.id)
    const refs = new Set<string>()
    for (const t of p.items) {
      if (!t || !Object.hasOwn(b.records, t.release) || !validText(t.track) || !validText(t.album)) invalid()
      const a = b.records[t.release].card.albums.find((a) => albumId(a) === t.album)
      const ref = JSON.stringify([t.release, t.album, t.track])
      if (!a?.tracks.some((item) => trackId(item) === t.track) || refs.has(ref)) invalid()
      refs.add(ref)
    }
  }
  return { config, appearance: b.appearance, data: { records: b.records, playlists: b.playlists } }
}
export type Song = Required<Target>
