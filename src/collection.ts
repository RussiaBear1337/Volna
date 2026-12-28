import { stripArtist } from './names'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { createStore, set, del, values } from 'idb-keyval'
import { Directory, Filesystem } from '@capacitor/filesystem'
import type { Album, Release, Track } from './catalog'
import { native } from './http'
import { service } from './bridge'

export type Entry = { card: Release; likes: string[]; files: Record<string, string>; time: number }
export type Target = { r: Release; a?: Album; t?: Track }
export const trackId = (t: Track) => 'track:' + (t.url.match(/[?&]index=(\d+)/)?.[1] ?? t.name + '|' + t.file)
export const albumId = (a: Album) => 'album:' + (a.origin?.demo ? a.name : trackId(a.tracks[0]))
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
    if (i < 0) albums.push(a)
    else albums[i] = { ...a, cover: a.cover || albums[i].cover }
  }
  return {
    card: { ...r, albums, cover: prior?.cover || r.cover || albums[0]?.cover },
    likes: entry?.likes || [],
    files: entry?.files || {},
    time: Date.now(),
  }
}
export const complete = (entry: Entry | undefined, a: Album) =>
  a.tracks.every((t) => !!entry?.files[trackId(t)])

const db = createStore('volna-collection', 'releases')
type Shelf = Record<string, Entry>
export function useCollection() {
  const [records, change] = useState<Shelf>({})
  const [ready, setReady] = useState(false)
  const [message, tell] = useState('')
  const [busy, progress] = useState('')
  const lock = useRef(false)
  const state = useRef<Shelf>({})
  function publish(entry: Entry) {
    const id = entry.card.id
    const next = { ...state.current }
    const keep = entry.likes.length > 0 || Object.keys(entry.files).length > 0
    if (keep) next[id] = entry
    else delete next[id]
    state.current = next
    change(next)
    void (keep ? set(id, entry, db) : del(id, db)).catch(() =>
      tell('Не удалось записать коллекцию. Проверьте свободное место.'),
    )
  }
  useEffect(() => {
    async function read() {
      const entries = await values<Entry>(db)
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
            for (const e of entries) {
              for (const [key, uri] of Object.entries(e.files)) if (!available.has(uri)) delete e.files[key]
            }
          }
        }
      }
      state.current = Object.fromEntries(
        entries.filter((e) => e.likes.length || Object.keys(e.files).length).map((e) => [e.card.id, e]),
      )
      change(state.current)
    }
    void read()
      .catch(() => tell('Не удалось прочитать коллекцию.'))
      .finally(() => setReady(true))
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
      (!old.cover && r.cover) ||
      (r.year && r.year !== old.year) ||
      r.albums.length > old.albums.length ||
      r.albums.some((a) => a.cover && !old.albums.some((prev) => albumId(prev) === albumId(a) && prev.cover))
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
    return localAlbum(a, a.origin ? state.current[a.origin.id] : undefined)
  }
  return { records, ready, toggle, download, busy, message, localize, remember, migrate }
}
export type Collection = ReturnType<typeof useCollection>
export const CollectionContext = createContext<Collection | null>(null)
export function useShelf() {
  return useContext(CollectionContext)!
}
