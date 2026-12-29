import { artworkProps, artFor } from './ambient'
import { useShelf, findSong } from './collection'
import { CastButton } from './Cast'
import { TrackMenu } from './Playlists'
import { Lyrics } from './Lyrics'
import { Captions } from 'lucide-react'
import { qualityName, soundBadge } from './surround'
import {
  ChevronDown,
  ChevronUp,
  ListMusic,
  LoaderCircle,
  Maximize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useState, type CSSProperties } from 'react'
import { type Player } from './player'
import { freq, rateText, time } from './catalog'
import { Like, SaveFile } from './CollectionView'
import { itemFromAlbum } from './collection'
import { useColors } from './theme'

export function PlayIcon({ active = false, busy = false, size = 18 }) {
  if (busy) return <LoaderCircle className="animate-spin" size={size} />
  const Icon = active ? Pause : Play
  return <Icon size={size} fill="currentColor" strokeWidth={2} style={{ marginLeft: active ? 0 : 2 }} />
}
function Controls({ p }: { p: Player }) {
  return (
    <div className="controls flex items-center">
      <button aria-label="Предыдущий трек" onClick={() => p.command('prev')}>
        <SkipBack fill="currentColor" />
      </button>
      <button
        className="play"
        aria-label={p.playing || p.loading ? 'Пауза' : 'Воспроизвести'}
        onClick={p.toggle}
      >
        <PlayIcon active={p.playing} busy={p.loading} size={22} />
      </button>
      <button aria-label="Следующий трек" onClick={() => p.command('next')}>
        <SkipForward fill="currentColor" />
      </button>
    </div>
  )
}
function Timeline({ p }: { p: Player }) {
  const max = p.duration || 1
  return (
    <div className="timeline">
      <span>{time(p.position)}</span>
      <input
        aria-label="Позиция"
        type="range"
        min={0}
        step={0.1}
        max={max}
        disabled={!p.duration}
        style={{ '--progress': Math.min(100, (p.position / max) * 100) + '%' } as CSSProperties}
        value={Math.min(p.position, max)}
        onChange={(e) => p.command('seek', +e.target.value)}
      />
      <span>{p.duration ? time(p.duration) : '–:––'}</span>
    </div>
  )
}
export function MiniPlayer({ p, expand }: { p: Player; expand: () => void }) {
  const [last, setLast] = useState(1)
  if (!p.album || !p.track) return null
  return (
    <div className="mini">
      <button
        className="track-link flex items-center gap-3 text-left min-w-0"
        onClick={expand}
        aria-label="Открыть плеер"
      >
        <img {...artworkProps(p.track.art || artFor(p.album))} alt="" />
        <span className="min-w-0">
          <b className="block truncate">{p.track.name}</b>
          <span className="block truncate">{p.track.artist || p.album.artist || p.album.name}</span>
        </span>
      </button>
      <CastButton />
      <Controls p={p} />
      <Timeline p={p} />
      <div className="volume flex items-center gap-2">
        <button
          aria-label={p.volume ? 'Выключить звук' : 'Включить звук'}
          onClick={() => {
            if (p.volume) setLast(p.volume)
            p.command('volume', p.volume ? 0 : last)
          }}
        >
          {p.volume ? <Volume2 size={20} /> : <VolumeX size={20} />}
        </button>
        <input
          aria-label="Громкость"
          type="range"
          min="0"
          max="1"
          step=".01"
          value={p.volume}
          style={{ '--progress': p.volume * 100 + '%' } as CSSProperties}
          onChange={(e) => p.command('volume', +e.target.value)}
        />
      </div>
      <button className="expand" aria-label="На весь экран" onClick={expand}>
        <Maximize2 size={19} />
        <ChevronUp />
      </button>
    </div>
  )
}
export function FullPlayer({ p, close }: { p: Player; close: () => void }) {
  const [list, setList] = useState(false)
  const shelf = useShelf()
  const [lyrics, setLyrics] = useState(false)
  const colors = useColors(p.track?.art || (p.album && artFor(p.album)))
  if (!p.album || !p.track) return null
  const r = p.album.origin ? itemFromAlbum(p.album) : undefined
  const badge = soundBadge(p.info, p.track.file + ' ' + (p.album.origin?.title || ''))
  const current = p.track.ref
    ? findSong(shelf.records, p.track.ref)
    : r
      ? { r, a: p.album, t: p.track }
      : undefined
  return (
    <section className="full-player" style={colors} role="dialog" aria-modal="true" aria-label="Плеер">
      <div className="visualizer" />
      <div className="player-panel">
        <div className="player-header">
          <button className="icon" aria-label="Свернуть" onClick={close}>
            <ChevronDown />
          </button>
          <span className="truncate font-bold">
            {list ? 'Очередь' : lyrics ? 'Текст песни' : p.track.albumName || p.album.name}
          </span>
          <CastButton />
          <button
            className={'icon ' + (list ? 'on' : '')}
            aria-label="Очередь"
            data-dismiss={list || undefined}
            onClick={() => {
              setLyrics(false)
              setList(!list)
            }}
          >
            <ListMusic />
          </button>
        </div>
        {lyrics ? (
          <Lyrics p={p} />
        ) : list ? (
          <div className="queue">
            {r && (
              <div className="queue-album">
                <Like r={r} />
                <span>Раздача</span>
                <Like r={r} a={p.album} />
                <span>Альбом</span>
                <SaveFile r={r} a={p.album} />
              </div>
            )}
            {p.album.tracks.map((t, i) => (
              <div key={t.url} className="queue-track">
                <button
                  className={p.index === i ? 'on' : ''}
                  onClick={() => {
                    if (p.index === i) p.toggle()
                    else void p.start(p.album!, i)
                  }}
                >
                  <span>{i + 1}</span>
                  <b className="truncate">{t.name}</b>
                  <PlayIcon active={p.index === i && p.playing} />
                </button>
                {r && (
                  <>
                    <Like r={r} a={p.album} t={t} />
                    <TrackMenu r={r} a={p.album!} t={t} />
                  </>
                )}
              </div>
            ))}
          </div>
        ) : (
          <img className="player-art" {...artworkProps(p.track.art || artFor(p.album))} alt={p.album.name} />
        )}
        <div className="text-center">
          <h2 className="truncate">{p.track.name}</h2>
          <p className="truncate">{p.track.artist || p.album.artist}</p>
          {badge && <span className={'sound-badge ' + badge.tone}>{badge.label}</span>}
          <div className="specs">
            {[qualityName(p.info), rateText(p.info), freq(p.info.hz)].filter(Boolean).join(' • ')}
          </div>
        </div>
        <Timeline p={p} />
        <div className="deck">
          {current ? <Like {...current} /> : <span />}
          <Controls p={p} />
          {current ? <TrackMenu {...current} /> : <span />}
        </div>
        <div className="player-links">
          <button
            className={'inline-action ' + (lyrics ? 'on' : '')}
            aria-pressed={lyrics}
            data-dismiss={lyrics || undefined}
            onClick={() => {
              setList(false)
              setLyrics(!lyrics)
            }}
          >
            <Captions size={18} />
            Текст песни
          </button>
          {current && !current.r.demo && <SaveFile {...current} caption />}
        </div>
        {p.error && <p className="error">{p.error}</p>}
      </div>
    </section>
  )
}
