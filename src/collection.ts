import { stripArtist } from './names'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { loadLibrary, persist, type Song, type Playlist, type TrackRef } from './storage'
import { Directory, Filesystem } from '@capacitor/filesystem'
import type { Album, Release, Track } from './catalog'
import { native } from './http'
import { service } from './bridge'

export type Entry = { card: Release; likes: string[]; files: Record<string, string>; time: number }
export type Target = { r: Release; a?: Album; t?: Track }
import { trackId, albumId } from './storage'
export { trackId, albumId }
export const likeKey = ({ a, t }: Target) => (t ? trackId(t) : a ? albumId(a) : 'release')
export function itemFromAlbum(a: Album): Release {
  return { ...a.origin!, cover: a.cover, albums: [a] }
}
export function localAlbum(a: Album, entry?: Entry) {
  return { ...a, tracks: a.tracks.map((t) => ({ ...t, local: entry?.files[trackId(t)] })) }
}
export function combine(entry: Entry | undefined, r: Release): Entry {
  const prior = entry?.card
  const albums = prior?.albums.length ? [...prior.albums] : []
  for (const a of r.albums) {
    const i = albums.findIndex((first) => albumId(first) === albumId(a))
    if (i < 0) albums.push({ ...a })
    else albums[i] = { ...a, cover: a.cover || albums[i].cover }
  }
  return {
    card: { ...r, albums, cover: r.cover || prior?.cover || albums[0]?.cover },
    likes: entry?.likes || [],
    files: entry?.files || {},
    time: Date.now(),
  }
}
export const complete = (entry: Entry | undefined, a: Album) =>
  a.tracks.every((t) => !!entry?.files[trackId(t)])

export type Shelf = Record<string, Entry>
export function refFor({ r, a, t }: Song): TrackRef {
  return { release: r.id, album: albumId(a), track: trackId(t) }
}
export const equalRef = (a: TrackRef, b: TrackRef) =>
  a.release === b.release && a.album === b.album && a.track === b.track
export function findSong(rows: Shelf, ref: TrackRef): Song | undefined {
  const r = rows[ref.release]?.card
  const a = r?.albums.find((a) => albumId(a) === ref.album)
  const t = a?.tracks.find((t) => trackId(t) === ref.track)
  return r && a && t ? { r, a, t } : undefined
}
export function keepLibrary(rows: Shelf, lists: Playlist[]) {
  const used = new Set(lists.flatMap((p) => p.items.map((t) => t.release)))
  return Object.fromEntries(
    Object.entries(rows).filter(([id, e]) => used.has(id) || e.likes.length || Object.keys(e.files).length),
  )
}
export function useCollection() {
  const [records, change] = useState<Shelf>({})
  const [playlists, showLists] = useState<Playlist[]>([])
  const [ready, setReady] = useState(false)
  const [message, tell] = useState('')
  const [busy, progress] = useState('')
  const [target, menu] = useState<Song>()
  const [converting, percent] = useState<number>()
  const lock = useRef(false)
  const state = useRef<Shelf>({})
  const lists = useRef<Playlist[]>([])
  function commit(rows: Shelf, next = lists.current) {
    const records = keepLibrary(rows, next)
    state.current = records
    lists.current = next
    change(records)
    showLists(next)
    void persist({ records, playlists: next }).catch((e) => tell(e.message))
  }
  function publish(entry: Entry) {
    commit({ ...state.current, [entry.card.id]: entry })
  }
  function saveList(name: string, id?: string, add?: Song) {
    const title = name.trim().slice(0, 100)
    if (!title) return
    if (id)
      commit(
        state.current,
        lists.current.map((p) => (p.id === id ? { ...p, name: title } : p)),
      )
    else {
      const list = { id: crypto.randomUUID(), name: title, items: add ? [refFor(add)] : [] }
      const rows = add
        ? { ...state.current, [add.r.id]: combine(state.current[add.r.id], add.r) }
        : state.current
      commit(rows, [list, ...lists.current])
    }
  }
  function removeList(id: string) {
    commit(
      state.current,
      lists.current.filter((p) => p.id !== id),
    )
  }
  function toggleSong(id: string, song: Song) {
    const ref = refFor(song)
    const next = lists.current.map((p) => {
      if (id !== p.id) return p
      const found = p.items.some((t) => equalRef(t, ref))
      return { ...p, items: found ? p.items.filter((t) => !equalRef(t, ref)) : [...p.items, ref] }
    })
    commit({ ...state.current, [song.r.id]: combine(state.current[song.r.id], song.r) }, next)
  }
  function moveSong(id: string, i: number, delta: number) {
    commit(
      state.current,
      lists.current.map((p) => {
        const to = i + delta
        if (id !== p.id || to < 0 || to >= p.items.length) return p
        const items = p.items.slice()
        items.splice(to, 0, items.splice(i, 1)[0])
        return { ...p, items }
      }),
    )
  }
  useEffect(() => {
    async function read() {
      const saved = await loadLibrary()
      const entries = Object.values(saved.records)
      for (const { card } of entries) {
        if (!card.demo)
          for (const album of card.albums)
            for (const track of album.tracks) track.name = stripArtist(track.name, album.artist)
      }
      if (native) {
        const uris = entries.flatMap((e) => Object.values(e.files))
        if (uris.length) {
          const valid = await service.available({ uris }).catch(() => undefined)
          if (valid) {
            const available = new Set(valid.uris)
            for (const e of entries)
              for (const [key, uri] of Object.entries(e.files)) if (!available.has(uri)) delete e.files[key]
          }
        }
      }
      state.current = keepLibrary(saved.records, saved.playlists)
      lists.current = saved.playlists
      change(state.current)
      showLists(saved.playlists)
      setReady(true)
    }
    void read().catch(() => tell('Не удалось прочитать коллекцию. Доступно восстановление из настроек.'))
    const error = (event: Event) => tell((event as CustomEvent).detail)
    window.addEventListener('storageError', error)
    return () => window.removeEventListener('storageError', error)
  }, [])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => tell(''), 4800)
    return () => clearTimeout(timer)
  }, [message])
  function toggle(target: Target) {
    const entry = combine(state.current[target.r.id], target.r)
    const key = likeKey(target)
    entry.likes = entry.likes.includes(key) ? entry.likes.filter((x) => x !== key) : [...entry.likes, key]
    publish(entry)
  }
  function remember(r: Release) {
    const entry = state.current[r.id]
    if (!entry) return
    const old = entry.card
    if (
      (r.cover && old.cover !== r.cover) ||
      (r.year && r.year !== old.year) ||
      r.albums.length > old.albums.length ||
      r.albums.some(
        (a) => a.cover && !old.albums.some((prev) => albumId(prev) === albumId(a) && prev.cover === a.cover),
      )
    )
      publish(combine(entry, r))
  }
  function migrate(rows: Release[]) {
    if (!ready) return
    let ids: string[]
    try {
      ids = JSON.parse(localStorage.getItem('volna.favorites') || '[]')
    } catch {
      return
    }
    if (!Array.isArray(ids) || !ids.length) return
    const rest = ids.filter((id) => {
      const r = rows.find((row) => row.id === id)
      if (!r) return true
      if (!state.current[id]?.likes.includes('release')) toggle({ r })
      return false
    })
    if (rest.length !== ids.length) localStorage.setItem('volna.favorites', JSON.stringify(rest))
  }
  async function download(r: Release, a: Album, t?: Track) {
    if (lock.current) return
    if (!native) {
      tell('Скачивание в Music/Volna доступно в приложении Android.')
      return
    }
    const pending = (t ? [t] : a.tracks).filter((track) => !state.current[r.id]?.files[trackId(track)])
    if (!pending.length) return
    lock.current = true
    progress('Подготовка загрузки…')
    try {
      if (
        (await service.storage()).legacy &&
        (await Filesystem.requestPermissions()).publicStorage !== 'granted'
      )
        throw Error('Разрешите сохранение файлов в настройках Android.')
      for (const [i, track] of pending.entries()) {
        const label = 'Скачивание ' + (i + 1) + ' из ' + pending.length + ' · '
        progress(label + track.name)
        const temp = 'volna-' + Date.now() + '-' + i + '.part'
        const options = { directory: Directory.Cache, path: temp }
        const listener = await Filesystem.addListener('progress', (e) => {
          if (e.url === track.url && e.bytes > 0)
            progress(label + Math.min(99, Math.floor((e.bytes * 100) / track.bytes)) + '%')
        })
        try {
          await Filesystem.downloadFile({
            ...options,
            url: track.url,
            progress: true,
            connectTimeout: 12000,
            readTimeout: 90000,
          })
          const { uri } = await service.publish({
            temp,
            title: [a.artist, a.name, track.name].filter(Boolean).join(' - '),
            file: track.file,
            bytes: track.bytes,
          })
          const entry = combine(state.current[r.id], r)
          entry.files = { ...entry.files, [trackId(track)]: uri }
          publish(entry)
        } finally {
          await listener.remove()
          await Filesystem.deleteFile(options).catch(() => {})
        }
      }
      tell('Сохранено в Music/Volna')
    } catch (e) {
      tell(
        e instanceof Error && /[А-Яа-я]/.test(e.message)
          ? e.message
          : 'Загрузка прервалась. Проверьте TorrServe и свободное место.',
      )
    } finally {
      lock.current = false
      progress('')
    }
  }
  function localize(a: Album) {
    if (a.playlist) return a
    return localAlbum(a, a.origin ? state.current[a.origin.id] : undefined)
  }
  return {
    records,
    playlists,
    target,
    menu,
    tell,
    converting,
    percent,
    saveList,
    removeList,
    toggleSong,
    moveSong,
    ready,
    toggle,
    download,
    busy,
    message,
    localize,
    remember,
    migrate,
  }
}
export type Collection = ReturnType<typeof useCollection>
export const CollectionContext = createContext<Collection | null>(null)
export function useShelf() {
  return useContext(CollectionContext)!
}
