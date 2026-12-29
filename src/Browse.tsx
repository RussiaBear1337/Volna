import { artFor } from './ambient'
import { compactTags, qualityName, releaseQuality, soundBadge, caution, warnings } from './surround'
import { TrackMenu } from './Playlists'
import { Backup, Convert, MagnetAction } from './DeviceActions'
import { isFull, version } from './native'
import { AppearanceSettings, Segments, type useAppearance } from './Appearance'
import { normalizeProxy } from './publicSearch'
import { codecTag } from './quality'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  AudioLines,
  CalendarDays,
  Check,
  ChevronRight,
  Disc3,
  Layers3,
  ListMusic,
  Play,
  Server,
  Wifi,
} from 'lucide-react'
import { Like, SaveFile } from './CollectionView'
import { useState, useRef, useEffect, type RefObject } from 'react'
import { rateText, resolution, sizeText, time, type Release, type Album } from './catalog'
import { initial, normalize, type Config } from './api'
import { useColors } from './theme'
import { PlayIcon } from './Playback'
import type { Player } from './player'

export function FakeToggle({ checked, toggle }: { checked?: boolean; toggle: () => void }) {
  return (
    <button
      type="button"
      className="mode-toggle fake-toggle"
      role="switch"
      aria-checked={!!checked}
      onClick={toggle}
    >
      <span className="grow text-left">Скрывать возможные фейки / апмиксы</span>
      <span className="switch" />
    </button>
  )
}
function Tags({ r }: { r: Release }) {
  const badge = soundBadge(releaseQuality(r), r.title + ' ' + (r.albums[0]?.tracks[0]?.file || ''))
  return (
    <div className="tags">
      {badge && <span className={'sound-badge ' + badge.tone}>{badge.label}</span>}
      {compactTags(r, badge?.label).map((tag) => (
        <span key={tag}>{tag}</span>
      ))}

      {resolution(r) && <span>{resolution(r)}</span>}

      {!!r.kbps && <span className="grid-rate">{rateText(r)}</span>}
      {r.albums.length > 0 && (
        <span>
          <ListMusic size={13} /> Потреково
        </span>
      )}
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
type CardProps = {
  enqueue: RefObject<(r: Release) => void>
  r: Release
  p: Player
  open: (quick?: boolean) => void
}
export function Card({ r, p, open, enqueue }: CardProps) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (r.demo || r.cover || !ref.current) return
    if (!('IntersectionObserver' in window)) {
      enqueue.current(r)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect()
          enqueue.current(r)
        }
      },
      { rootMargin: '380px' },
    )
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [r.title, enqueue])
  const first = r.albums[0]
  const src = (r.albums.length === 1 && first?.cover) || artFor(r)
  const colors = useColors(src)
  const current = first && p.same(first, p.index)
  return (
    <article ref={ref} className="card" data-release={r.id} style={colors}>
      <button className="cover" onClick={() => open()} aria-label={'Открыть ' + r.title}>
        <img loading="lazy" decoding="async" src={src} alt="" />
        {r.albums.length > 1 && (
          <span className="disc">
            <Layers3 size={15} /> Альбомы · {r.albums.length}
          </span>
        )}
      </button>
      <button
        className={'quick ' + (current && p.playing ? 'active' : '')}
        aria-label={(current && p.playing ? 'Пауза ' : 'Слушать ') + r.name}
        onClick={() => (current ? p.toggle() : r.demo ? void p.start(first, 0) : open(true))}
      >
        <PlayIcon active={current && p.playing} busy={current && p.loading} size={19} />
      </button>
      <div className="card-body">
        <div className="card-title">
          <button className="min-w-0 text-left grow" onClick={() => open()} title={r.title}>
            <h2 className="truncate">{r.name}</h2>
            <p className="truncate">
              {r.artist || r.tracker}
              {r.year && ' · ' + r.year}
            </p>
          </button>
          <Like r={r} />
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
      <div className="details-heading flex items-center justify-between">
        <button className="return" onClick={back}>
          <ArrowLeft size={18} />
          {album && r.albums.length > 1 ? 'Все альбомы' : 'К раздачам'}
        </button>
        <Like r={r} a={album} />
      </div>
      <div className="details-layout">
        <div className="album-info">
          <img src={artFor(album || r)} alt="" />
          <div>
            <h1>
              {album?.name || r.name}
              {album?.disc && ' · CD ' + album.disc}
            </h1>
            <p>
              {a.artist}
              {a.year && ' · ' + a.year}
            </p>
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
              <div className="album-actions">
                <MagnetAction r={r} />
                <SaveFile r={r} a={a} caption />
              </div>
              <Convert r={r} a={a} />
              {r.demo && <p className="hint">Демо · Тестовые фрагменты в MP3, 320 кбит/с</p>}
              {a.tracks.map((t, i) => {
                const current = p.same(a, i)
                return (
                  <div key={t.url} className={'row song ' + (current && p.playing ? 'on' : '')}>
                    <button className="song-main" onClick={() => (current ? p.toggle() : void p.start(a, i))}>
                      <span className="number">
                        {current && p.playing ? <AudioLines /> : String(i + 1).padStart(2, '0')}
                      </span>
                      <span className="grow min-w-0">
                        <strong className="block truncate">{t.name}</strong>
                        <small>
                          {caution(t) ? warnings[caution(t)!] + ' · ' : ''}
                          {[qualityName(t), resolution(t), rateText(t)].filter(Boolean).join(' · ')}
                        </small>
                      </span>
                      <span className="duration">{t.duration ? time(t.duration) : sizeText(t.bytes)}</span>
                    </button>
                    <Like r={r} a={a} t={t} />
                    <SaveFile r={r} a={a} t={t} />
                    <TrackMenu r={r} a={a} t={t} />
                  </div>
                )
              })}
            </>
          ) : (
            <>
              <h2>
                Альбомы <small>{r.albums.length}</small>
              </h2>
              {r.albums.map((item, i) => (
                <div className="row song" data-disc={i} key={item.tracks[0].url}>
                  <button className="song-main" onClick={() => pick(i)}>
                    <img loading="lazy" src={artFor(item)} alt="" />
                    <span className="grow min-w-0">
                      <strong className="block truncate">
                        {item.name}
                        {item.disc && ' · CD ' + item.disc}
                      </strong>
                      <small>
                        {item.year && item.year + ' · '}
                        {item.tracks.length} тр. · {codecTag(item.tracks[0].codec)}{' '}
                        {resolution(item.tracks[0])}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                  <Like r={r} a={item} />
                  <SaveFile r={r} a={item} />
                </div>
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

export function Settings({
  config,
  toggleFakes,
  save,
  appearance,
}: {
  appearance: ReturnType<typeof useAppearance>
  config: Config
  toggleFakes: () => void
  save: (c: Config) => void
}) {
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
          const proxy = normalizeProxy(values.proxy, values.region)
          if (values.provider === 'auto') return save({ ...values, torr, proxy })
          if (!values.key.trim()) throw Error('Введите ключ API.')
          save({
            ...values,
            indexer: normalize(values.indexer),
            proxy,
            torr,
            key: values.key.trim(),
          })
        } catch (e) {
          setError(e instanceof TypeError ? 'Проверьте адреса серверов.' : (e as Error).message)
        }
      }}
    >
      <h1>Настройки</h1>
      <AppearanceSettings appearance={appearance} />
      <h2 className="network-title">Сеть и поиск</h2>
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
      <FakeToggle
        checked={config.hideFakes}
        toggle={() => {
          update({ hideFakes: !config.hideFakes })
          toggleFakes()
        }}
      />
      {values.demo ? (
        <p className="hint">
          Оригинальные обложки и три офлайн-фрагмента. Данные раздач вымышлены. Выключите демо-режим, чтобы
          включить поиск по сети.
        </p>
      ) : (
        <>
          <Segments
            label="Сетевой профиль"
            value={values.region}
            onChange={(region) => update({ region })}
            items={[
              [
                'ru',
                <>
                  Россия <small>без VPN</small>
                </>,
              ],
              [
                'global',
                <>
                  Глобальный <small>с VPN</small>
                </>,
              ],
            ]}
          />
          <p className="hint">
            Поиск по Torrents CSV, SolidTorrents, Knaben, 1337x, RuTor и другим каталогам.{' '}
            {values.region === 'ru'
              ? 'Обложки и названия из iTunes и MusicBrainz.'
              : 'Также включены APIBay, The Pirate Bay и Deezer. VPN подключается отдельно.'}
          </p>
          <fieldset>
            <legend>Дополнительный индексатор</legend>
            <div className="choices sources">
              {(['auto', 'Jackett', 'Prowlarr'] as const).map((provider) => (
                <button
                  key={provider}
                  type="button"
                  aria-pressed={provider === values.provider}
                  className={provider === values.provider ? 'selected' : ''}
                  onClick={() => update({ provider })}
                >
                  {provider === 'auto' ? 'Нет' : provider}
                </button>
              ))}
            </div>
          </fieldset>
          {values.provider === 'auto' ? (
            <p className="hint">Поиск по открытым каталогам работает без ключа API.</p>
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
              <p className="hint">
                Поиск продолжится и в публичных каталогах. Ключ отправляется только вашему индексатору.
              </p>
            </>
          )}
          <label>
            Прокси поиска · необязательно
            <input
              type="url"
              inputMode="url"
              autoCapitalize="none"
              placeholder="https://example.workers.dev/search"
              value={values.proxy}
              onChange={(event) => update({ proxy: event.target.value })}
            />
          </label>
          <p className="hint">
            Volna отправит запрос вашему серверу в параметре q и добавит результаты JSON в общий список.
          </p>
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
            Volna пробует запустить локальный TorrServe для проверки треков и воспроизведения. Можно указать
            адрес сервера в своей сети. По HTTP данные передаются без шифрования.
          </p>
        </>
      )}
      {error && <p className="error">{error}</p>}
      <button className="primary">
        <Check size={18} />
        Сохранить
      </button>
      <Backup />
      <p className="version">
        Сборка: Volna {isFull ? 'Full (FFmpeg активен)' : 'Lite'} · {version}
      </p>
    </form>
  )
}
