import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  AudioLines,
  CalendarDays,
  Check,
  ChevronRight,
  Disc3,
  Heart,
  Layers3,
  ListMusic,
  Play,
  Server,
  Wifi,
} from 'lucide-react'
import { useState } from 'react'
import { emptyCover, rateText, resolution, sizeText, time, type Release, type Album } from './catalog'
import { initial, normalize, type Config } from './api'
import { useColors } from './theme'
import { PlayIcon } from './Playback'
import type { Player } from './player'

function Tags({ r }: { r: Release }) {
  return (
    <div className="tags">
      <span>{r.codec}</span>
      {resolution(r) && <span>{resolution(r)}</span>}
      {r.source && <span>{r.source}</span>}
      <span>
        <ListMusic size={13} />
        Потреково
      </span>
    </div>
  )
}
function Stats({ r }: { r: Release }) {
  return (
    <div className="stats">
      <div>
        <CalendarDays size={14} />
        {r.date}
        <i />
        {r.tracker}
      </div>
      <div title={r.reported && r.kbps ? 'Битрейт из заголовка' : undefined}>
        <AudioLines size={15} />
        Битрейт: {rateText(r)}
      </div>
      <div className="peers">
        <span title="Раздают">
          <ArrowUp size={15} />
          <span>Раздают: </span>
          {r.seeds}
        </span>
        <span title="Качают">
          <ArrowDown size={15} />
          <span>Качают: </span>
          {r.peers}
        </span>
        <b>{sizeText(r.size)}</b>
      </div>
    </div>
  )
}
type CardProps = { r: Release; p: Player; saved: boolean; save: () => void; open: () => void }
export function Card({ r, p, saved, save, open }: CardProps) {
  const first = r.albums[0]
  const colors = useColors(first.cover)
  const current = p.same(first, p.index)
  return (
    <article className="card" data-release={r.id} style={colors}>
      <button className="cover" onClick={open} aria-label={'Открыть ' + r.title}>
        <img src={first.cover || emptyCover} alt="" />
        {r.albums.length > 1 && (
          <span className="disc">
            <Layers3 size={15} /> Альбомы · {r.albums.length}
          </span>
        )}
      </button>
      <button
        className={'quick ' + (current && p.playing ? 'active' : '')}
        aria-label={(current && p.playing ? 'Пауза ' : 'Слушать ') + r.name}
        onClick={() => (current ? p.toggle() : void p.start(first, 0))}
      >
        <PlayIcon active={current && p.playing} busy={current && p.loading} size={19} />
      </button>
      <div className="card-body">
        <div className="card-title">
          <button className="min-w-0 text-left grow" onClick={open} title={r.title}>
            <h2 className="truncate">{r.name}</h2>
            <p className="truncate">{r.artist || r.tracker}</p>
          </button>
          <button
            className={'like ' + (saved ? 'on' : '')}
            aria-pressed={saved}
            aria-label={(saved ? 'Убрать из избранного ' : 'В избранное ') + r.name}
            onClick={save}
          >
            <Heart size={20} fill={saved ? 'currentColor' : 'none'} />
          </button>
        </div>
        <Tags r={r} />
        <Stats r={r} />
      </div>
    </article>
  )
}

type DetailProps = { r: Release; album?: Album; p: Player; back: () => void; pick: (i: number) => void }
export function Detail({ r, album, p, back, pick }: DetailProps) {
  const a = album || r.albums[0]
  return (
    <section className="detail">
      <button className="return" onClick={back}>
        <ArrowLeft size={18} />
        {album && r.albums.length > 1 ? 'Все альбомы' : 'К раздачам'}
      </button>
      <div className="details-layout">
        <div className="album-info">
          <img src={a.cover || emptyCover} alt="" />
          <div>
            <h1>{album?.name || r.name}</h1>
            <p>{a.artist}</p>
            <Tags r={r} />
            <Stats r={r} />
          </div>
        </div>
        <div className="tracks">
          <div className="mobile-stats">
            <Stats r={r} />
          </div>
          {album ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <h2>
                  Треки <small>{a.tracks.length}</small>
                </h2>
                <button className="primary" onClick={() => void p.start(a, 0)}>
                  <Play size={16} fill="currentColor" />
                  Слушать
                </button>
              </div>
              {r.demo && <p className="hint">Демо · Тестовые фрагменты в MP3, 320 кбит/с</p>}
              {a.tracks.map((t, i) => {
                const current = p.same(a, i)
                return (
                  <button
                    key={t.url}
                    className={'row ' + (current && p.playing ? 'on' : '')}
                    onClick={() => (current ? p.toggle() : void p.start(a, i))}
                  >
                    <span className="number">
                      {current && p.playing ? <AudioLines /> : String(i + 1).padStart(2, '0')}
                    </span>
                    <span className="grow min-w-0">
                      <strong className="block truncate">{t.name}</strong>
                      <small>{[t.codec, resolution(t), rateText(t)].filter(Boolean).join(' · ')}</small>
                    </span>
                    <span className="duration">{t.duration ? time(t.duration) : sizeText(t.bytes)}</span>
                    <PlayIcon active={current && p.playing} busy={current && p.loading} size={17} />
                  </button>
                )
              })}
            </>
          ) : (
            <>
              <h2>
                Альбомы <small>{r.albums.length}</small>
              </h2>
              {r.albums.map((item, i) => (
                <button className="row" data-disc={i} key={item.tracks[0].url} onClick={() => pick(i)}>
                  <img src={item.cover || emptyCover} alt="" />
                  <span className="grow min-w-0">
                    <strong className="block truncate">{item.name}</strong>
                    <small>
                      {item.tracks.length} тр. · {item.tracks[0].codec} {resolution(item.tracks[0])}
                    </small>
                  </span>
                  <ChevronRight />
                </button>
              ))}
            </>
          )}
          {!r.demo && (
            <p className="hint">
              {r.title}
              {r.reported && !!r.kbps && (
                <>
                  <br />≈ Битрейт указан в названии раздачи
                </>
              )}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}

export function Settings({ config, save }: { config: Config; save: (c: Config) => void }) {
  const [values, set] = useState(config)
  const [error, setError] = useState('')
  const update = (patch: Partial<Config>) => {
    set({ ...values, ...patch })
    setError('')
  }
  return (
    <form
      className="settings"
      onSubmit={(e) => {
        e.preventDefault()
        if (values.demo) return save(values)
        try {
          const torr = normalize(values.torr || initial.torr)
          if (values.provider === 'auto') return save({ ...values, torr })
          if (!values.key.trim()) throw Error('Введите ключ API.')
          save({
            ...values,
            indexer: normalize(values.indexer),
            torr,
            key: values.key.trim(),
          })
        } catch (e) {
          setError(e instanceof TypeError ? 'Проверьте адреса серверов.' : (e as Error).message)
        }
      }}
    >
      <h1>Настройки</h1>
      <button
        type="button"
        className="mode-toggle"
        role="switch"
        aria-checked={values.demo}
        onClick={() => update({ demo: !values.demo })}
      >
        <Disc3 />
        <span className="grow text-left">Демо-режим</span>
        <span className="switch" />
      </button>
      {values.demo ? (
        <p className="hint">
          Оригинальные обложки и три офлайн-фрагмента. Данные раздач вымышлены. Выключите демо-режим, чтобы
          включить поиск по сети.
        </p>
      ) : (
        <>
          <fieldset>
            <legend>Поиск музыки</legend>
            <div className="choices sources">
              {(['auto', 'Jackett', 'Prowlarr'] as const).map((provider) => (
                <button
                  key={provider}
                  type="button"
                  aria-pressed={provider === values.provider}
                  className={provider === values.provider ? 'selected' : ''}
                  onClick={() => update({ provider })}
                >
                  {provider === 'auto' ? 'Авто' : provider}
                </button>
              ))}
            </div>
          </fieldset>
          {values.provider === 'auto' ? (
            <p className="hint">Volna ищет музыку в APIBay и Torrents CSV. Ключ API не нужен.</p>
          ) : (
            <>
              <label>
                <span>
                  <Server size={17} /> Адрес {values.provider}
                </span>
                <input
                  required
                  placeholder={'192.168.1.10:' + (values.provider === 'Jackett' ? '9117' : '9696')}
                  value={values.indexer}
                  onChange={(e) => update({ indexer: e.target.value })}
                />
              </label>
              <label>
                Ключ API {values.provider}
                <input
                  type="password"
                  autoComplete="off"
                  required
                  placeholder="Ключ из настроек индексатора"
                  value={values.key}
                  onChange={(e) => update({ key: e.target.value })}
                />
              </label>
              <p className="hint">Ключ хранится на устройстве. Используйте доверенные серверы.</p>
            </>
          )}
          <label>
            <span>
              <Wifi size={17} /> Адрес TorrServe
            </span>
            <input
              required
              placeholder={initial.torr}
              value={values.torr}
              autoCapitalize="none"
              inputMode="url"
              onChange={(e) => update({ torr: e.target.value })}
            />
          </label>
          <p className="hint">
            Для проверки треков и воспроизведения запустите TorrServe на телефоне или укажите адрес сервера в
            своей сети. По HTTP данные передаются без шифрования.
          </p>
          <p className="hint">Для обложек Volna отправляет исполнителя и название альбома в Deezer.</p>
        </>
      )}
      {error && <p className="error">{error}</p>}
      <button className="primary">
        <Check size={18} />
        Сохранить
      </button>
    </form>
  )
}
