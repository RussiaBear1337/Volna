import { useEffect, useRef, useState, useMemo } from 'react'
import {
  native,
  probe,
  search,
  resolveRelease,
  type PeerStatus,
  ConnectionError,
  PeerTimeout,
  type Config,
} from './api'
import { identify, labels, enrichAlbum, type Metadata } from './art'
import { service } from './bridge'
import { attachOrigin, average, type Album, type Release } from './catalog'
import { releaseCaution, type Caution } from './surround'
import { folderIndex, type Edition } from './discography'
import { demo } from './demo'
import { waitForTransfers } from './transfers'

export function useLibrary(
  config: Config,
  query: string,
  refresh: number,
  surround = false,
  artist?: string,
) {
  const [results, set] = useState<Release[]>([])
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(!config.demo)
  const [failure, setFailure] = useState(false)
  const enqueue = useRef<(row: Release) => void>(() => {})
  const flagged = useRef(new Map<string, Caution>())
  const hidden = useRef(new Set<string>())
  // Do not share private indexer results with another profile or an explicit refresh.
  const cache = useMemo(
    () => new Map(),
    [config.region, config.indexer, config.key, config.provider, config.proxy, config.demo, refresh],
  )
  useEffect(() => {
    if (native && !config.demo && /^http:\/\/(?:127\.0\.0\.1|localhost):8090\/?$/.test(config.torr))
      void service.ensureLocalServer().catch(() => {})
  }, [config.demo, config.torr])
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
    const metadata = new Map<string, Metadata>()
    let scheduled = false
    async function loadCovers() {
      scheduled = false
      const rows = queue.splice(0)
      await Promise.all(
        rows.map(async (card) => {
          try {
            const info = await identify(card.artist, card.name, signal, config.region, 300)
            if (!info || signal.aborted) return
            metadata.set(card.title, info)
            set((list) =>
              list.map((r) => (r.title === card.title && !r.albums.length ? { ...r, ...labels(info) } : r)),
            )
          } catch {
            /* Keep the generated art on lookup failure. */
          }
        }),
      )
    }
    enqueue.current = (row) => {
      if (signal.aborted || queued.has(row.title) || row.albums.length || row.demo) return
      queued.add(row.title)
      queue.push(row)
      if (!scheduled) {
        scheduled = true
        requestAnimationFrame(() => {
          if (!signal.aborted) void loadCovers()
        })
      }
    }
    void search(
      config,
      query,
      signal,
      (rows) => {
        if (signal.aborted) return
        const visible = rows
          .filter((r) => !hidden.current.has(r.id))
          .map((r) => (flagged.current.has(r.id) ? { ...r, caution: flagged.current.get(r.id) } : r))
        set((previous) => {
          const opened = new Map(previous.filter((r) => r.albums.length).map((r) => [r.id, r]))
          return visible.map((r) => {
            const checked = opened.get(r.id)
            const meta = metadata.get(r.title)
            if (checked) return { ...checked, seeds: r.seeds, peers: r.peers }
            return meta ? { ...r, ...labels(meta) } : r
          })
        })
        if (visible.length) setLoading(false)
      },
      surround,
      artist,
      cache,
    )
      .then(({ unavailable, items }) => {
        if (!signal.aborted && unavailable.length && !items.length)
          setMessage('Не ответили: ' + unavailable.join(', ') + '.')
      })
      .catch(() => {
        if (signal.aborted) return
        setFailure(true)
        setMessage('Каталоги недоступны. Проверьте подключение и сетевой профиль.')
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [
    config.torr,
    config.proxy,
    config.indexer,
    config.provider,
    config.key,
    config.region,
    config.demo,
    query,
    artist,
    refresh,
    surround,
  ])
  function hide(id: string) {
    hidden.current.add(id)
    set((rows) => rows.filter((r) => r.id !== id))
  }
  function flag(id: string, reason: Caution) {
    if (flagged.current.has(id)) return
    flagged.current.set(id, reason)
    set((rows) => rows.map((r) => (r.id === id ? { ...r, caution: reason } : r)))
  }
  function update(r: Release) {
    const reason = releaseCaution(r)
    if (reason) flagged.current.set(r.id, reason)
    set((rows) =>
      rows.map((card) =>
        card.id === r.id
          ? {
              ...r,
              caution: flagged.current.get(r.id) ?? r.caution,
              cover: r.cover || card.cover || (r.albums.length === 1 ? r.albums[0]?.cover : undefined),
            }
          : card,
      ),
    )
  }
  return { enqueue, flag, results: config.demo ? demo : results, loading, message, failure, hide, update }
}

export type Selection = {
  target?: Edition
  attempt?: number
  best?: Release[]
  card: Release
  album?: string
  track?: string
  offline?: boolean
  quick?: boolean
}
export function useDetail(
  selection: Selection | undefined,
  config: Config,
  index: number | undefined,
  library: ReturnType<typeof useLibrary>,
): { error?: string; removed?: boolean; release?: Release; matchIndex?: number; status?: PeerStatus } {
  const base = config.torr
  const [state, set] = useState<{
    selection: Selection
    release?: Release
    error?: string
    removed?: boolean
    matchIndex?: number
    status?: PeerStatus
  }>()
  const focus = useRef(index)
  focus.current = index
  useEffect(() => {
    if (!selection || selection.card.demo || selection.offline) return
    const controller = new AbortController()
    const signal = controller.signal
    async function open(chosen: Selection) {
      let release: Release | null = null
      let rejected = 0
      for (const row of chosen.best || [chosen.card]) {
        try {
          const checked = await resolveRelease(row, base, signal, (status) => {
            if (!signal.aborted) set({ selection: chosen, status })
          })
          if (!checked) {
            rejected++
            library.hide(row.id)
            continue
          }
          if (chosen.best && !checked.albums.every((a) => a.tracks.every((t) => t.codec === 'FLAC'))) continue
          release = checked
          break
        } catch (e) {
          if (signal.aborted || !chosen.best || e instanceof ConnectionError) throw e
        }
      }
      if (signal.aborted) return
      if (!release && rejected === (chosen.best?.length ?? 1)) {
        set({ selection: chosen, removed: true })
        return
      }
      if (chosen.best && !release) {
        set({
          selection: chosen,
          error: 'Не удалось запустить потрековый FLAC. Проверьте TorrServe или выберите другую раздачу.',
        })
        return
      }
      if (!release) return
      const matchIndex = chosen.target ? folderIndex(release.albums, chosen.target) : undefined
      if (chosen.target && matchIndex !== undefined && matchIndex >= 0) {
        const { artist, name, year } = chosen.target
        Object.assign(release.albums[matchIndex], { artist, name, ...(year && { year }) })
      }
      attachOrigin(release)
      function publish() {
        if (signal.aborted || !release) return
        const current = { ...release, albums: [...release.albums] }
        set({ selection: chosen, release: current, matchIndex })
        library.update(current)
      }
      publish()
      const albums = release.albums
      const order = <T extends { album: Album }>(items: T[]) => {
        const current = items.findIndex((i) => i.album === albums[focus.current ?? matchIndex ?? 0])
        return items.splice(Math.max(0, current), 1)[0]
      }
      const art = albums.map((album) => ({ album }))
      async function covers() {
        while (art.length && !signal.aborted) {
          const { album } = order(art)
          try {
            await enrichAlbum(album, signal, config.region, () => {
              if (!release || signal.aborted) return
              if (albums.length === 1) {
                release.name = album.name
                release.artist = album.artist
                release.cover = album.cover
                release.year = album.year
                attachOrigin(release)
              }
              publish()
            })
          } catch {
            signal.throwIfAborted()
          }
        }
      }
      const all = albums.flatMap((a) => a.tracks)
      const pending = albums.flatMap((album) => album.tracks.map((track) => ({ album, track })))
      async function inspectTracks() {
        while (pending.length && !signal.aborted) {
          const { track } = order(pending)
          try {
            await waitForTransfers(signal)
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
    void open(selection).catch((e) => {
      if (!signal.aborted)
        set({
          selection,
          error:
            e instanceof ConnectionError || e instanceof PeerTimeout
              ? e.message
              : 'Не удалось получить файлы. Проверьте TorrServe по адресу ' +
                base +
                ' и доступность раздачи.',
        })
    })
    return () => controller.abort()
  }, [selection, base, config.region])
  if (!selection) return {}
  if (selection.card.demo || selection.offline) return { release: selection.card }
  return state?.selection === selection ? state : {}
}
