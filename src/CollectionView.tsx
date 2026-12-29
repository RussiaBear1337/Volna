import { Downloads } from './Downloads'
import { artworkProps, artFor } from './ambient'
import { Playlists, TrackMenu } from './Playlists'
import type { Player } from './player'
import type { Config } from './api'
import { codecTag, codecList } from './quality'
import { memo, useRef, useState } from 'react'
import { Download, CircleCheck, Heart, Library, Play, Disc3, Music2, Layers3 } from 'lucide-react'
import { type Release, type Album, type Track } from './catalog'
import { albumId, complete, likeKey, trackId, useShelf, type Target } from './collection'
import { useColors } from './theme'
import type { Selection } from './library'

export function Like(target: Target) {
  const shelf = useShelf()
  const { r, a, t } = target
  const on = !!shelf.records[r.id]?.likes.includes(likeKey(target))
  const text =
    (on ? 'Убрать из коллекции · ' : 'В коллекцию · ') +
    (t ? 'Трек ' + t.name : a ? 'Альбом ' + a.name : 'Раздача ' + r.name)
  return (
    <button
      aria-pressed={on}
      title={text}
      aria-label={text}
      className={'like ' + (on ? 'on' : '')}
      disabled={!shelf.ready}
      onClick={() => shelf.toggle(target)}
    >
      <Heart size={20} fill={on ? 'currentColor' : 'none'} />
    </button>
  )
}
export function SaveFile({
  r,
  a,
  t,
  caption = false,
}: {
  r: Release
  a: Album
  t?: Track
  caption?: boolean
}) {
  const shelf = useShelf()
  if (r.demo) return null
  const entry = shelf.records[r.id]
  const saved = t ? !!entry?.files[trackId(t)] : complete(entry, a)
  const text = saved ? 'Скачано' : 'Скачать на устройство'
  const Icon = saved ? CircleCheck : Download
  return (
    <button
      title={text}
      aria-label={text + ' · ' + (t?.name || a.name)}
      disabled={saved || !!shelf.busy || !shelf.ready}
      onClick={() => void shelf.download(r, a, t)}
      className={'download ' + (saved ? 'on ' : '') + (caption ? 'labeled' : '')}
    >
      <Icon size={18} />
      {caption && text}
    </button>
  )
}
type Kind = 'Раздачи' | 'Альбомы' | 'Треки' | 'Скачано'
type Tile = Target & { kind: Kind; offline: boolean }
const ArtworkTile = memo(function ArtworkTile({
  r,
  a,
  t,
  kind,
  offline,
  open,
}: Tile & { open: (s: Selection) => void }) {
  const ref = useRef<HTMLElement>(null)
  const cover = a ? artFor(a) : artFor(r)
  const colors = useColors(cover, ref)
  const title = t?.name || a?.name || r.name
  const label = t ? 'Трек' : a ? 'Альбом' : 'Раздача'
  const Icon = t ? Music2 : a ? Disc3 : Layers3
  const show = () => open({ card: r, album: a && albumId(a), track: t && trackId(t), offline, quick: !!t })
  return (
    <article ref={ref} className="card saved-card" data-release={r.id} style={colors}>
      <button className="cover" onClick={show} aria-label={'Открыть ' + label.toLowerCase() + ' ' + title}>
        <img loading="lazy" decoding="async" {...artworkProps(cover)} alt="" />
        <span className="disc">
          <Icon size={13} />
          {label}
        </span>
        {offline && !r.demo && (
          <span className="local-badge">
            <CircleCheck size={14} />
            Офлайн
          </span>
        )}
        {t && (
          <span className="quick">
            <Play size={16} fill="currentColor" />
          </span>
        )}
      </button>
      <div className="card-body">
        <div className="card-title">
          <button className="grow text-left min-w-0" onClick={show}>
            <h2 className="truncate">{title}</h2>
            <p className="truncate">{a?.artist || r.artist || r.tracker}</p>
          </button>
          <Like r={r} a={a} t={t} />
        </div>
        {a && t && <TrackMenu r={r} a={a} t={t} />}
        <small className="truncate">
          {t
            ? a?.name + ' · ' + codecTag(t.codec)
            : a
              ? a.tracks.length + ' тр. · ' + codecTag(a.tracks[0].codec)
              : r.tracker + ' · ' + (r.codec ? codecList(r.codec) : 'Аудио')}
        </small>
      </div>
    </article>
  )
})
export function CollectionView({
  downloads,
  open,
  browse,
  p,
  config,
}: {
  downloads: boolean
  p: Player
  config: Config
  open: (s: Selection) => void
  browse: () => void
}) {
  const { records, ready, playlists } = useShelf()
  const [filter, choose] = useState<Kind | 'Все' | 'Загрузки' | 'Плейлисты'>(downloads ? 'Загрузки' : 'Все')
  const special = filter === 'Загрузки' || filter === 'Плейлисты'
  const tiles: Tile[] = []
  for (const entry of special ? [] : Object.values(records).sort((a, b) => b.time - a.time)) {
    const { card: r, likes, files } = entry
    const saved = filter === 'Скачано'
    if (!saved && likes.includes('release'))
      tiles.push({
        r,
        kind: 'Раздачи',
        offline: !!r.albums.length && r.albums.every((a) => complete(entry, a)),
      })
    for (const a of r.albums) {
      const albumSaved = complete(entry, a)
      const liked = likes.includes(albumId(a))
      if (saved ? albumSaved : liked || (filter === 'Все' && albumSaved))
        tiles.push({ r, a, kind: 'Альбомы', offline: albumSaved })
      for (const t of a.tracks) {
        const downloaded = !!files[trackId(t)]
        if (
          saved
            ? downloaded && !albumSaved
            : likes.includes(trackId(t)) || (filter === 'Все' && downloaded && !albumSaved)
        )
          tiles.push({ r, a, t, kind: 'Треки', offline: downloaded })
      }
    }
  }
  const visible = tiles.filter((t) => filter === 'Все' || filter === 'Скачано' || filter === t.kind)
  return (
    <>
      <div className="heading">
        <h1>Коллекция {!special && <small>{visible.length}</small>}</h1>
      </div>
      <div className="shelf-tabs">
        {(['Все', 'Загрузки', 'Плейлисты', 'Скачано', 'Раздачи', 'Альбомы', 'Треки'] as const).map((f) => (
          <button
            key={f}
            className={'pill ' + (filter === f ? 'selected' : '')}
            aria-pressed={filter === f}
            onClick={() => choose(f)}
          >
            {f === 'Загрузки' && <Download size={14} />}
            {f}
          </button>
        ))}
      </div>
      {filter === 'Загрузки' && <Downloads />}
      {(filter === 'Все' || filter === 'Плейлисты') && <Playlists p={p} config={config} />}
      {!special && ready && !visible.length && !(filter === 'Все' && playlists.length) && (
        <section className="empty unavailable">
          <div className="status-icon">{filter === 'Скачано' ? <Download /> : <Library />}</div>
          <h2>{filter === 'Скачано' ? 'Нет скачанных треков' : 'Здесь пока пусто'}</h2>
          <p>
            {filter === 'Скачано'
              ? 'Скачайте альбом или отдельный трек для прослушивания без сети.'
              : 'Нажмите на сердце рядом с раздачей, альбомом или треком, чтобы добавить их в коллекцию.'}
          </p>
          <button className="primary" onClick={browse}>
            Найти музыку
          </button>
        </section>
      )}
      <div className="grid-list" key={filter}>
        {visible.map((tile) => (
          <ArtworkTile key={tile.r.id + ':' + likeKey(tile)} {...tile} open={open} />
        ))}
      </div>
    </>
  )
}
