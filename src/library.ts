import { useEffect, useRef, useState } from 'react'
import { native, probe, search, resolveRelease, type Config } from './api'
import { artwork } from './art'
import { service } from './bridge'
import { attachOrigin, average, type Album, type Release } from './catalog'
import { demo } from './demo'

export function useLibrary(config: Config, query: string, refresh: number) {
  const [results, set] = useState<Release[]>([])
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(!config.demo)
  const [failure, setFailure] = useState(false)
  const hidden = useRef(new Set<string>())
  useEffect(() => {
    if (native && !config.demo && /^http:\/\/(?:127\.0\.0\.1|localhost):8090\/?$/.test(config.torr))
      void service.ensureLocalServer().catch(() => {})
  }, [config])
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    set([])
    setMessage('')
    setLoading(!config.demo)
    setFailure(false)
    if (config.demo) return
    const queue: Release[] = []
    const queued = new Set<string>()
    const covers = new Map<string, string>()
    let active = 0
    async function loadCovers() {
      if (active >= 4) return
      active++
      try {
        while (queue.length && !signal.aborted) {
          const card = queue.shift()!
          const cover = await artwork(card.artist, card.name, signal)
          if (!cover || signal.aborted) continue
          covers.set(card.id, cover)
          set((list) => list.map((r) => (r.id === card.id ? { ...r, cover } : r)))
        }
      } catch {
        /* a new query cancels the artwork queue */
      } finally {
        active--
      }
    }
    void search(config, query, signal, (rows) => {
      if (signal.aborted) return
      const visible = rows.filter((r) => !hidden.current.has(r.id))
      set(visible.map((r) => ({ ...r, cover: covers.get(r.id) })))
      for (const row of visible)
        if (!queued.has(row.id)) {
          queued.add(row.id)
          queue.push(row)
        }
      for (let i = 0; i < 4; i++) void loadCovers()
      if (visible.length) setLoading(false)
    })
      .then(({ unavailable }) => {
        if (!signal.aborted && unavailable.length) setMessage('Нет связи с ' + unavailable.join(', ') + '.')
      })
      .catch(() => {
        if (signal.aborted) return
        setFailure(true)
        setMessage(
          config.provider === 'auto'
            ? 'Нет связи с APIBay и Torrents CSV. Проверьте подключение к сети.'
            : config.provider + ' недоступен. Проверьте адрес и ключ API.',
        )
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [config, query, refresh])
  function hide(id: string) {
    hidden.current.add(id)
    set((rows) => rows.filter((r) => r.id !== id))
  }
  function update(r: Release) {
    set((rows) =>
      rows.map((card) =>
        card.id === r.id ? { ...r, cover: r.cover || card.cover || r.albums[0]?.cover } : card,
      ),
    )
  }
  return { results: config.demo ? demo : results, loading, message, failure, hide, update }
}

export type Selection = { card: Release; album?: string; track?: string; offline?: boolean; quick?: boolean }
export function useDetail(
  selection: Selection | undefined,
  base: string,
  index: number | undefined,
  library: ReturnType<typeof useLibrary>,
): { error?: string; removed?: boolean; release?: Release } {
  const [state, set] = useState<{
    selection: Selection
    release?: Release
    error?: string
    removed?: boolean
  }>()
  const focus = useRef(index)
  focus.current = index
  useEffect(() => {
    if (!selection || selection.card.demo || selection.offline) return
    const controller = new AbortController()
    const signal = controller.signal
    async function open(chosen: Selection) {
      const release = await resolveRelease(chosen.card, base, signal)
      if (signal.aborted) return
      if (!release) {
        library.hide(chosen.card.id)
        set({
          selection: chosen,
          removed: true,
          error: 'В раздаче есть CUE, цельный образ или папка без отдельных треков. Она скрыта из поиска.',
        })
        return
      }
      attachOrigin(release)
      function publish() {
        if (signal.aborted || !release) return
        const current = { ...release, albums: [...release.albums] }
        set({ selection: chosen, release: current })
        library.update(current)
      }
      publish()
      const albums = release.albums
      const order = <T extends { album: Album }>(items: T[]) => {
        const current = items.findIndex((i) => i.album === albums[focus.current ?? 0])
        return items.splice(Math.max(0, current), 1)[0]
      }
      const art = albums.filter((a) => !a.cover).map((album) => ({ album }))
      async function covers() {
        while (art.length && !signal.aborted) {
          const { album } = order(art)
          album.cover = await artwork(album.artist, album.name, signal)
          if (album.cover) publish()
        }
      }
      const all = albums.flatMap((a) => a.tracks)
      const pending = albums.flatMap((album) => album.tracks.map((track) => ({ album, track })))
      async function inspectTracks() {
        while (pending.length && !signal.aborted) {
          const { track } = order(pending)
          try {
            const info = await probe(track, signal)
            if (signal.aborted || !release) return
            Object.assign(track, info)
            release.codec = [...new Set(all.map((t) => t.codec))].join(' / ')
            release.hz = all[0].hz
            release.bits = all[0].bits
            const kbps = average(all)
            if (kbps && all.every((t) => !t.reported)) {
              release.kbps = kbps
              release.reported = false
            }
            publish()
          } catch {
            /* The stream can still play without measured metadata. */
          }
        }
      }
      await Promise.allSettled([covers(), covers(), inspectTracks(), inspectTracks()])
    }
    void open(selection).catch(() => {
      if (!signal.aborted)
        set({
          selection,
          error:
            'Не удалось получить файлы. Проверьте TorrServe по адресу ' + base + ' и доступность раздачи.',
        })
    })
    return () => controller.abort()
  }, [selection, base])
  if (!selection) return {}
  if (selection.card.demo || selection.offline) return { release: selection.card }
  return state?.selection === selection ? state : {}
}
