import { useEffect, useRef, useState } from 'react'
import { artwork, probe, search, type Config } from './api'
import { average, type Album, type Release, type Track } from './catalog'
import { demo } from './demo'

export function useLibrary(
  config: Config,
  query: string,
  refresh: number,
  selected?: string,
  albumIndex = 0,
) {
  const [results, set] = useState<Release[]>([])
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const [failure, setFailure] = useState(false)
  const focus = useRef({ selected, albumIndex })
  focus.current = { selected, albumIndex }
  useEffect(() => {
    set([])
    setMessage('')
    setFailure(false)
    if (config.demo) {
      setLoading(false)
      return
    }
    const controller = new AbortController()
    const signal = controller.signal
    const albumQueue: { release: Release; album: Album }[] = []
    const tracks: { release: Release; album: Album; track: Track }[] = []
    let probes = 0,
      images = 0
    const byId = new Map<string, Release>()
    function publish(r: Release) {
      if (signal.aborted) return
      byId.set(r.id, { ...r })
      set([...byId.values()])
    }
    function priority<T extends { release: Release; album: Album }>(list: T[]) {
      const match = list.findIndex(
        ({ release, album }) =>
          release.id === focus.current.selected && release.albums[focus.current.albumIndex] === album,
      )
      return list.splice(Math.max(0, match), 1)[0]
    }
    async function covers() {
      if (images >= 2) return
      images++
      while (albumQueue.length && !signal.aborted) {
        const { release, album } = priority(albumQueue)
        try {
          album.cover = await artwork(album.artist, album.name, signal)
          publish(release)
        } catch {
          /* The local fallback remains available offline. */
        }
      }
      images--
    }
    async function analyze() {
      if (probes >= 2) return
      probes++
      while (tracks.length && !signal.aborted) {
        const { release, track } = priority(tracks)
        try {
          const info = await probe(track, signal)
          if (signal.aborted) break
          Object.assign(track, info)
          const all = release.albums.flatMap((a) => a.tracks)
          const first = all[0]
          release.codec = [...new Set(all.map((t) => t.codec))].join(' / ')
          release.hz = first.hz
          release.bits = first.bits
          const measured = average(all)
          if (measured && all.every((t) => !t.reported)) {
            release.kbps = measured
            release.reported = false
          }
          publish(release)
        } catch {
          /* Do not replace unavailable metadata with guessed values. */
        }
      }
      probes--
    }
    setLoading(true)
    setMessage('Поиск в ' + config.provider + '…')
    let failed = 0
    search(
      config,
      query,
      signal,
      (r) => {
        if (byId.has(r.id)) return
        publish(r)
        for (const album of r.albums) {
          albumQueue.push({ release: r, album })
          for (const track of album.tracks) tracks.push({ release: r, album, track })
        }
        void covers()
        void covers()
        void analyze()
        void analyze()
      },
      (n, total, errors) => {
        failed = errors
        setMessage('Проверено в TorrServe ' + n + ' из ' + total)
      },
    )
      .then(() => {
        if (signal.aborted) return
        setFailure(failed > 0)
        setMessage(
          failed
            ? 'TorrServe не вернул список файлов для ' + failed + ' раздач. Проверьте адрес и наличие сидов.'
            : '',
        )
      })
      .catch((e) => {
        if (!signal.aborted) {
          setFailure(true)
          setMessage(
            config.provider +
              ' недоступен. Проверьте адрес и ключ API. ' +
              (/^HTTP \d+$/.test(e.message) ? e.message : ''),
          )
        }
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [config, query, refresh])
  return { results: config.demo ? demo : results, message, loading, failure }
}
