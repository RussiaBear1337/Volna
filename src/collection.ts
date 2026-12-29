import { legacyArt } from './art'
import { stripArtist } from './names'
import { createContext, useContext, useEffect, useRef, useState, useMemo } from 'react'
import { loadLibrary, persist, type Song, type Playlist, type TrackRef } from './storage'
import { beginTransfer, observeTransfers, useBusy } from './transfers'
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
    card: {
      ...r,
      albums,
      cover: r.cover || prior?.cover || (albums.length === 1 || r.demo ? albums[0]?.cover : undefined),
    },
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
  const busy = useBusy()
  const [target, menu] = useState<Song>()
  const state = useRef<Shelf>({})
  const lists = useRef<Playlist[]>([])
  function commit(rows: Shelf, next = lists.current) {
    const records = keepLibrary(rows, next)
    state.current = records
    lists.current = next
    change(records)
    showLists(next)
    return persist({ records, playlists: next }).catch((e) => tell(e.message))
  }
  function publish(entry: Entry) {
    return commit({ ...state.current, [entry.card.id]: entry })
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
        if (card.demo) continue
        if (card.albums.length > 1 || legacyArt(card.artist, card.name)) delete card.cover
        for (const album of card.albums) {
          if (legacyArt(album.artist, album.name)) delete album.cover
          for (const track of album.tracks) track.name = stripArtist(track.name, album.artist)
        }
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
  useEffect(() => {
    if (!ready) return
    return observeTransfers(async (r, files) => {
      const entry = combine(state.current[r.id], r)
      entry.files = { ...entry.files, ...files }
      await publish(entry)
    })
  }, [ready])
  async function download(r: Release, a: Album, t?: Track, mkv = false) {
    if (!native) {
      tell('Скачивание доступно в приложении Android.')
      return
    }
    const files = state.current[r.id]?.files || {}
    const tracks = (t ? [t] : a.tracks).filter((track) => mkv || !files[trackId(track)])
    await beginTransfer(r, a, tracks, mkv, files)
  }
  function localize(a: Album) {
    if (a.playlist) return a
    return localAlbum(a, a.origin ? state.current[a.origin.id] : undefined)
  }
  return useMemo(
    () => ({
      records,
      playlists,
      target,
      menu,
      tell,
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
    }),
    [records, playlists, target, busy, message, ready],
  )
}
export type Collection = ReturnType<typeof useCollection>
export const CollectionContext = createContext<Collection | null>(null)
export function useShelf() {
  return useContext(CollectionContext)!
}
