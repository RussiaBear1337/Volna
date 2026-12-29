import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Ellipsis, Music2, Pencil, Play, Plus, Trash2, X } from 'lucide-react'
import { useShelf, refFor, equalRef, trackId, findSong, albumId } from './collection'
import type { Playlist, Song } from './storage'
import type { Player } from './player'
import { artworkProps, artFor, ambient } from './ambient'
import { Convert, Sheet } from './DeviceActions'
import { resolveRelease, type Config } from './api'
import { attachOrigin, type Release, type Track } from './catalog'

export function TrackMenu({ r, a, t }: Song) {
  const shelf = useShelf()
  return (
    <button
      className="track-menu"
      disabled={!shelf.ready}
      aria-label={'Меню трека · ' + t.name}
      title="Меню трека"
      onClick={() => shelf.menu({ r, a, t })}
    >
      <Ellipsis size={20} />
    </button>
  )
}

function NameInput({ done, initial = '' }: { done: (value: string) => void; initial?: string }) {
  const [value, set] = useState(initial)
  function submit() {
    if (value.trim()) {
      done(value.trim())
      set('')
    }
  }
  return (
    <div className="list-name">
      <input
        autoFocus
        aria-label="Название плейлиста"
        placeholder="Название плейлиста"
        maxLength={100}
        value={value}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            submit()
          }
        }}
        onChange={(e) => set(e.target.value)}
      />
      <button className="primary" disabled={!value.trim()} onClick={submit}>
        {initial ? 'Готово' : 'Создать'}
      </button>
    </div>
  )
}
export function PlaylistMenu() {
  const shelf = useShelf()
  const [adding, create] = useState(false)
  const song = shelf.target
  if (!song) return null
  const ref = refFor(song)
  const close = () => {
    create(false)
    shelf.menu(undefined)
  }
  return (
    <Sheet title={song.t.name} close={close}>
      <p>
        {song.a.artist} · {song.a.name}
      </p>
      <Convert {...song} close={close} />
      {adding ? (
        <NameInput
          done={(name) => {
            shelf.saveList(name, undefined, song)
            create(false)
          }}
        />
      ) : (
        <button className="line-action" onClick={() => create(true)}>
          <Plus />
          Создать плейлист
        </button>
      )}
      <h3>Добавить в плейлист</h3>
      {shelf.playlists.map((p) => {
        const checked = p.items.some((t) => equalRef(t, ref))
        return (
          <button
            key={p.id}
            className="line-action"
            aria-pressed={checked}
            onClick={() => shelf.toggleSong(p.id, song)}
          >
            <Music2 size={18} />
            <span className="truncate grow">{p.name}</span>
            {checked ? <Check /> : <Plus />}
          </button>
        )
      })}
      <button className="primary" onClick={close}>
        Готово
      </button>
    </Sheet>
  )
}

function Collage({ p }: { p: Playlist }) {
  const shelf = useShelf()
  const images = [
    ...new Set(
      p.items
        .map((t) => findSong(shelf.records, t))
        .filter((x): x is Song => !!x)
        .map((x) => artFor(x.a)),
    ),
  ].slice(0, 4)
  if (!images.length) images.push(ambient('Volna', p.name))
  return (
    <span className={'collage tiles-' + images.length}>
      {images.map((src) => (
        <img key={src} {...artworkProps(src)} alt="" />
      ))}
    </span>
  )
}
export function Playlists({ p, config }: { p: Player; config: Config }) {
  const shelf = useShelf()
  const [id, choose] = useState<string>()
  const list = shelf.playlists.find((x) => x.id === id)
  const [rename, edit] = useState(false)
  const [working, setWorking] = useState(false)
  const job = useRef<AbortController | null>(null)
  useEffect(() => () => job.current?.abort(), [])
  const close = () => {
    job.current?.abort()
    choose(undefined)
    edit(false)
  }
  async function play(list: Playlist, index: number) {
    const abort = new AbortController()
    job.current = abort
    const queue: Track[] = []
    const ready = new Map<string, Release>()
    setWorking(true)
    try {
      // Begin with the chosen song and resolve each release at most once.
      for (const ref of list.items.slice(index)) {
        abort.signal.throwIfAborted()
        const song = findSong(shelf.records, ref)
        if (!song) continue
        const { r, a, t } = song
        const local = shelf.records[r.id].files[trackId(t)]
        let stream = t
        if (!r.demo && !local) {
          if (!ready.has(r.id)) {
            const fresh = await resolveRelease(r, config.torr, abort.signal)
            if (!fresh) throw Error('Раздача больше не содержит отдельных треков')
            ready.set(r.id, attachOrigin(fresh))
          }
          const found = ready
            .get(r.id)!
            .albums.find((x) => albumId(x) === ref.album)
            ?.tracks.find((x) => trackId(x) === ref.track)
          if (!found) throw Error('Трек отсутствует в раздаче')
          stream = found
        }
        queue.push({ ...t, url: stream.url, local, ref, artist: a.artist, albumName: a.name, art: artFor(a) })
      }
      if (!queue.length) throw Error('Нет доступных треков')
      abort.signal.throwIfAborted()
      await p.start(
        { playlist: true, name: list.name, artist: 'Плейлист', tracks: queue, cover: queue[0].art },
        0,
      )
      close()
    } catch {
      if (!abort.signal.aborted)
        shelf.tell('Не удалось открыть плейлист. Проверьте TorrServe и доступность файлов.')
    } finally {
      setWorking(false)
    }
  }
  return (
    <div className="playlists">
      <div className="playlist-heading">
        <h2>Плейлисты</h2>
        <button className="inline-action" disabled={!shelf.ready} onClick={() => choose('new')}>
          <Plus size={17} />
          Создать плейлист
        </button>
      </div>
      <div className="playlist-grid">
        {shelf.playlists.map((l) => (
          <button key={l.id} onClick={() => choose(l.id)}>
            <Collage p={l} />
            <strong className="truncate">{l.name}</strong>
            <small>{l.items.length} тр.</small>
          </button>
        ))}
      </div>
      {id === 'new' && (
        <Sheet title="Новый плейлист" close={close}>
          <NameInput
            done={(title) => {
              shelf.saveList(title)
              close()
            }}
          />
        </Sheet>
      )}
      {list && (
        <Sheet title={list.name} close={close}>
          <div className="list-tools">
            <button
              className="primary"
              disabled={working || !list.items.length}
              onClick={() => void play(list, 0)}
            >
              <Play size={16} />
              {working ? 'Открываем…' : 'Слушать'}
            </button>
            <button className="icon" aria-label="Переименовать" onClick={() => edit(!rename)}>
              <Pencil size={16} />
            </button>
            <button
              className="icon"
              aria-label="Удалить плейлист"
              onClick={() => {
                if (confirm('Удалить плейлист «' + list.name + '»? Лайки и файлы сохранятся.')) {
                  shelf.removeList(list.id)
                  close()
                }
              }}
            >
              <Trash2 size={16} />
            </button>
          </div>
          {rename && (
            <NameInput
              initial={list.name}
              done={(name) => {
                shelf.saveList(name, list.id)
                edit(false)
              }}
            />
          )}
          {!list.items.length && <p>Откройте меню трека и выберите этот плейлист.</p>}
          {list.items.map((ref, i) => {
            const song = findSong(shelf.records, ref)
            if (!song) return null
            return (
              <div className="playlist-song" key={JSON.stringify(ref)}>
                <button className="song-main" disabled={working} onClick={() => void play(list, i)}>
                  <img {...artworkProps(artFor(song.a))} alt="" />
                  <span className="min-w-0">
                    <strong className="block truncate">{song.t.name}</strong>
                    <small className="block truncate">{song.a.artist}</small>
                  </span>
                </button>
                <button aria-label="Выше" disabled={!i} onClick={() => shelf.moveSong(list.id, i, -1)}>
                  <ArrowUp size={16} />
                </button>
                <button
                  aria-label="Ниже"
                  disabled={i === list.items.length - 1}
                  onClick={() => shelf.moveSong(list.id, i, 1)}
                >
                  <ArrowDown size={16} />
                </button>
                <button aria-label="Убрать из плейлиста" onClick={() => shelf.toggleSong(list.id, song)}>
                  <X size={17} />
                </button>
              </div>
            )
          })}
        </Sheet>
      )}
    </div>
  )
}
