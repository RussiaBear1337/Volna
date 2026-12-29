import { artworkProps, artFor } from './ambient'
import { service, type Status, type Action } from './bridge'
import { useEffect, useRef, useState } from 'react'
import { native } from './api'
import { type Album, type Quality, type Release } from './catalog'
import { demo } from './demo'

const idle: Status = { index: 0, playing: false, loading: false, position: 0, error: '', token: '' }
import { codecTag } from './quality'
export function usePlayer(isDemo: boolean, localize: (album: Album) => Album) {
  const [status, set] = useState<Status>(idle)
  const [volume, setVolume] = useState(1)
  const [audio] = useState(() => new Audio())
  const token = useRef('')
  const pending = useRef('')
  const album = status.album || (isDemo ? demo[0].albums[0] : undefined)
  const track = album?.tracks[status.index]
  const duration = status.duration || track?.duration || 0
  const kbps =
    (track && !track.reported && track.kbps) ||
    status.kbps ||
    (track && duration && !/\.(mkv|mp4)$/i.test(track.file) ? (track.bytes * 8) / duration / 1000 : undefined)
  const info: Quality = {
    tags: track?.tags,
    profile: track?.profile,
    caution: track?.caution,
    reported: !kbps,
    channels: track?.channels || status.channels,
    codec: track?.profile ? codecTag(track.codec) : codecTag(status.codec, track?.codec),
    hz: status.hz || track?.hz,
    kbps,
    duration,
  }

  useEffect(() => {
    if (
      !track ||
      track.local ||
      !/^https?:/.test(track.url) ||
      !status.token ||
      status.error ||
      !(status.loading || (!native && status.playing))
    )
      return
    const id = status.token
    const timer = setTimeout(() => {
      if (token.current !== id) return
      if (native) {
        // Native playback owns its own progress watchdog. This handles a stalled bridge before the service starts.
        if (pending.current !== id) return
        pending.current = ''
        void service.command({ action: 'pause' }).catch(() => {})
      } else audio.pause()
      error('TorrServe не отвечает 12 секунд. Проверьте сеть и повторите запуск.')
    }, 12000)
    return () => clearTimeout(timer)
  }, [
    status.token,
    status.index,
    status.loading,
    status.playing,
    status.position,
    status.error,
    track?.url,
    track?.local,
  ])
  function error(message: string) {
    set((s) => ({ ...s, playing: false, loading: false, error: message }))
  }
  async function start(album: Album, index: number, offset = 0) {
    album = localize(album)
    const id = String(Date.now()) + '-' + index
    token.current = id
    set({ ...idle, album, index, loading: true, token: id, position: offset })
    try {
      if (native) {
        pending.current = id
        await service.loadQueue({ album, index, token: id, volume, offset })
        return
      }
      const current = album.tracks[index]
      audio.src = current.url
      audio.volume = volume
      if (offset > 0) audio.currentTime = offset
      await audio.play()
      if (token.current !== id) return
      const next = album.tracks[index + 1]
      if (next && /^https?:/.test(next.url)) {
        fetch(next.url.replace('&play', '&preload&stat'))
          .then((res) => res.body?.cancel())
          .catch(() => {})
      }
    } catch (e) {
      if (token.current === id && (e as Error).name !== 'AbortError') {
        pending.current = ''
        error(
          native
            ? 'Не удалось запустить плеер'
            : 'Проверьте доступность потока и поддержку кодека в браузере.',
        )
      }
    }
  }
  function command(action: Action, value = 0) {
    if (action === 'volume') {
      audio.volume = value
      setVolume(value)
    }
    if (action === 'stop') {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      pending.current = ''
      token.current = ''
      set(idle)
      if (native) void service.command({ action })
      return
    }
    if (!album) return
    if (action === 'seek') set((s) => ({ ...s, position: value }))
    if (!status.token) {
      if (action === 'play') void start(album, status.index, status.position)
      if (action === 'next' || action === 'prev')
        void start(album, action === 'next' ? 1 : album.tracks.length - 1)
      return
    }
    if (native) {
      void service.command({ action, value }).catch(() => error('Нет связи с плеером'))
      return
    }
    switch (action) {
      case 'play':
        if (audio.error || status.error) void start(album, status.index)
        else audio.play().catch(() => error('Не удалось продолжить воспроизведение'))
        break
      case 'pause':
        audio.pause()
        break
      case 'seek':
        if (isFinite(audio.duration)) audio.currentTime = value
        break
      case 'next':
      case 'prev':
        void start(
          album,
          (status.index + (action === 'next' ? 1 : -1) + album.tracks.length) % album.tracks.length,
        )
        break
    }
  }
  const handlers = useRef({ command, start, album, status })
  handlers.current = { command, start, album, status }

  useEffect(() => {
    if (native) {
      let disposed = false
      let timer: number
      async function poll() {
        try {
          const known = token.current
          const s = await service.status({ token: known })
          if (disposed || known !== token.current || (pending.current && pending.current !== s.token)) return
          if (!s.token) {
            if (known) {
              token.current = ''
              set(idle)
            }
            return
          }
          pending.current = ''
          token.current = s.token
          set((old) => {
            const next = { ...s, album: s.album ?? old.album }
            if ((Object.keys({ ...old, ...next }) as (keyof Status)[]).every((k) => old[k] === next[k]))
              return old
            return next
          })
        } catch {
          if (!disposed) error('Нет связи с фоновым сервисом')
        } finally {
          if (!disposed) timer = window.setTimeout(poll, document.hidden ? 1600 : 350)
        }
      }
      void poll()
      return () => {
        disposed = true
        clearTimeout(timer)
      }
    }
    function sync() {
      if (!token.current) return
      set((s) => ({
        ...s,
        position: audio.currentTime,
        playing: !audio.paused,
        loading: !audio.paused && audio.readyState < 3,
        duration: Number.isFinite(audio.duration) ? audio.duration : undefined,
      }))
    }
    audio.ontimeupdate = audio.onpause = audio.onplaying = audio.onwaiting = audio.onloadedmetadata = sync
    audio.onended = () => {
      const { album, status, start } = handlers.current
      const expected = album?.tracks[status.index]?.duration
      if (expected && audio.currentTime + 3 < expected) {
        error('Поток TorrServe оборвался. Повторите запуск.')
        return
      }
      if (album && album.tracks[status.index + 1]) void start(album, status.index + 1)
      else set((s) => ({ ...s, playing: false, position: 0 }))
    }
    audio.onerror = () => {
      if (token.current) error('Ошибка потока. Проверьте TorrServe или формат файла.')
    }
    if ('mediaSession' in navigator) {
      const ms = navigator.mediaSession
      ms.setActionHandler('play', () => handlers.current.command('play'))
      ms.setActionHandler('pause', () => handlers.current.command('pause'))
      ms.setActionHandler('nexttrack', () => handlers.current.command('next'))
      ms.setActionHandler('previoustrack', () => handlers.current.command('prev'))
      ms.setActionHandler('seekto', (e) => handlers.current.command('seek', e.seekTime))
    }
    return () => {
      audio.pause()
    }
  }, [audio])
  useEffect(() => {
    if (native || !('mediaSession' in navigator)) return
    navigator.mediaSession.metadata =
      album && track
        ? new MediaMetadata({
            title: track.name,
            artist: track.artist || album.artist,
            album: track.albumName || album.name,
            artwork: [{ src: artworkProps(track.art || artFor(album)).src }],
          })
        : null
  }, [album?.name, album?.cover, album?.artist, track?.name])
  useEffect(() => {
    if (!native && 'mediaSession' in navigator)
      navigator.mediaSession.playbackState = status.playing ? 'playing' : 'paused'
  }, [status.playing])
  function refreshMetadata(r: Release) {
    if (album?.origin?.id !== r.id || !track) return
    const newer = r.albums.find((a) => a.tracks[0].url === album.tracks[0].url)
    if (!newer) return
    set((old) => (old.album === album ? { ...old, album: localize(newer) } : old))
  }
  const same = (a: Album, i: number) =>
    a.name === album?.name &&
    a.artist === album.artist &&
    a.tracks[i]?.url === track?.url &&
    status.index === i
  const toggle = () => command(status.playing || status.loading ? 'pause' : 'play')
  return { ...status, refreshMetadata, album, track, duration, volume, info, start, command, same, toggle }
}
export type Player = ReturnType<typeof usePlayer>
