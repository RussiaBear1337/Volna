import { useEffect, useState, createContext, useContext } from 'react'
import { Cast, Copy, ExternalLink, MonitorSpeaker, RefreshCw, Square, Play, Pause } from 'lucide-react'
import { casting, copyText, device, type Receiver } from './native'
import { useShelf } from './collection'
import { native } from './http'
import { artFor, jpeg } from './ambient'
import type { Player } from './player'
import { Sheet } from './DeviceActions'

const formats: Record<string, string> = {
  MP3: 'audio/mpeg',
  MP4: 'audio/mp4',
  MKA: 'audio/x-matroska',
  MKV: 'video/x-matroska',
  FLAC: 'audio/flac',
  ALAC: 'audio/mp4',
  M4A: 'audio/mp4',
  WAV: 'audio/wav',
  OGG: 'audio/ogg',
  OPUS: 'audio/ogg',
  AAC: 'audio/aac',
  DSD: 'audio/x-dsf',
  'DTS-HD': 'audio/vnd.dts.hd',
  DTS: 'audio/vnd.dts',
  AC3: 'audio/ac3',
  EAC3: 'audio/eac3',
  TrueHD: 'audio/true-hd',
  MLP: 'audio/mlp',
  APE: 'audio/ape',
  AIFF: 'audio/aiff',
  WV: 'audio/wavpack',
}
export function useCast() {
  const [open, show] = useState(false)
  const [name, connect] = useState('')
  useEffect(() => {
    if (!native) return
    const handle = casting.addListener('ended', () => connect('')).catch(() => undefined)
    return () => {
      void handle.then((h) => h?.remove())
    }
  }, [])
  return { open, show, name, connect }
}
export const CastContext = createContext<ReturnType<typeof useCast> | null>(null)
export function CastButton() {
  const cast = useContext(CastContext)!
  return (
    <button
      aria-label="Трансляция"
      title="Трансляция"
      className={'cast-button icon ' + (cast.name ? 'on' : '')}
      onClick={() => cast.show(true)}
    >
      <Cast size={18} />
    </button>
  )
}
export function CastSheet({ p }: { p: Player }) {
  const cast = useContext(CastContext)!
  const { tell } = useShelf()
  const [devices, set] = useState<Receiver[]>([])
  const [state, status] = useState('')
  const [working, busy] = useState(false)
  const [refresh, repeat] = useState(0)
  useEffect(() => {
    if (!cast.open || !native) return
    let alive = true
    set([])
    status('Ищем устройства в Wi-Fi…')
    void casting
      .discover()
      .then((r) => {
        if (alive) {
          set(r.devices)
          status(r.devices.length ? '' : 'DLNA-приёмники не найдены')
        }
      })
      .catch(() => {
        if (alive) status('Проверьте Wi-Fi и разрешения локальной сети')
      })
    return () => {
      alive = false
    }
  }, [cast.open, refresh])
  if (!cast.open || !p.track || !p.album) return null
  const album = p.album,
    track = p.track
  function close() {
    cast.show(false)
  }
  async function send(mode: 'url' | 'external' | 'google' | 'dlna', id?: string) {
    busy(true)
    try {
      if (!native) {
        if (mode !== 'url' || !/^https?:/.test(track.url)) throw Error('Эта функция доступна в Android')
        await copyText(track.url)
        tell('Ссылка скопирована')
        return
      }
      const result = await casting.send({
        mode: mode === 'external' ? 'url' : mode,
        id,
        url: track.url,
        local: track.local,
        bytes: track.bytes,
        cover: await jpeg(track.art || artFor(album)),
        mime:
          formats[track.file.split('.').at(-1)!.toUpperCase()] || formats[track.codec] || 'audio/x-unknown',
        artist: track.artist || album.artist,
        album: track.albumName || album.name,
        title: track.name,
        position: p.position,
      })
      if (result.url) {
        if (mode === 'url') {
          await copyText(result.url)
          tell('Сетевой Stream URL скопирован')
        } else await device.open({ url: result.url })
      } else {
        if (p.playing) p.command('pause')
        cast.connect(result.name || 'Приёмник')
        tell('Трансляция · ' + result.name)
      }
      close()
    } catch (e) {
      tell((e as Error).message || 'Не удалось начать трансляцию')
    } finally {
      busy(false)
    }
  }
  async function control(action: 'Pause' | 'Play' | 'Stop') {
    try {
      await casting.control({ action })
    } catch {
      tell('Связь с приёмником потеряна')
    } finally {
      if (action === 'Stop') cast.connect('')
    }
  }
  return (
    <Sheet title="Трансляция" close={close}>
      <p>
        {track.name} · {track.artist || album.artist}
      </p>
      {cast.name && (
        <>
          <h3>{cast.name}</h3>
          <div className="list-tools">
            <button className="icon" aria-label="Играть на устройстве" onClick={() => void control('Play')}>
              <Play />
            </button>
            <button className="icon" aria-label="Пауза трансляции" onClick={() => void control('Pause')}>
              <Pause />
            </button>
            <button className="inline-action" onClick={() => void control('Stop')}>
              <Square size={17} />
              Остановить
            </button>
          </div>
        </>
      )}
      <button className="line-action" disabled={working || !native} onClick={() => void send('google')}>
        <Cast />
        Google Chromecast
      </button>
      <div className="playlist-heading">
        <h3>DLNA / UPnP</h3>
        <button className="icon" aria-label="Обновить список" onClick={() => repeat((i) => i + 1)}>
          <RefreshCw size={17} />
        </button>
      </div>
      {state && <p>{state}</p>}
      {devices.map((d) => (
        <button className="line-action" key={d.id} disabled={working} onClick={() => void send('dlna', d.id)}>
          <MonitorSpeaker />
          {d.name}
        </button>
      ))}
      <button className="line-action" disabled={working || !native} onClick={() => void send('external')}>
        <ExternalLink />
        Открыть в другом приложении
      </button>
      <button className="line-action" disabled={working} onClick={() => void send('url')}>
        <Copy />
        Копировать сетевой Stream URL
      </button>
      <p>
        {working
          ? 'Подключаемся…'
          : native
            ? 'Приёмнику нужен доступ к TorrServe по Wi-Fi и поддержка формата трека.'
            : 'Поиск приёмников доступен в Android.'}
      </p>
    </Sheet>
  )
}
