import { CollectionIcon } from './Downloads'
import { readEdition, showDownloads } from './native'
import { artworkProps, artFor } from './ambient'
import { PlaylistMenu } from './Playlists'
import { CastSheet, CastContext, useCast } from './Cast'
import { DiscographyView, useDiscography } from './DiscographyView'
import { artistFor, candidateFor, type Edition } from './discography'
import { comparable } from './names'
import { bySeeds, releaseCaution, caution, hasSpatialTag } from './surround'
import { hydrate, preference, savePreference } from './storage'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { App as AndroidApp } from '@capacitor/app'
import {
  ArrowLeft,
  ArrowDownWideNarrow,
  Check,
  ChevronDown,
  Heart,
  House,
  LoaderCircle,
  RefreshCw,
  Search,
  Settings2,
  WifiOff,
  Library,
  Settings as Gear,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { defaults, formats, lossless, select, sorts, type Filter, type Release } from './catalog'
import { touchFeedback } from './motion'
import { initial, native, restoreConfig, type Config, type PeerStatus, metadataTimeout } from './api'
import { useLibrary, useDetail, type Selection } from './library'
import { albumId, trackId, CollectionContext, useCollection } from './collection'
import { CollectionView } from './CollectionView'
import { usePlayer } from './player'
import { useAppearance } from './Appearance'
import { DynamicContext, useColors } from './theme'
import { Card, Detail, Settings, FakeToggle } from './Browse'
import { FullPlayer, MiniPlayer } from './Playback'
import '@fontsource-variable/manrope'
import './styles.css'

function Logo() {
  return (
    <svg className="logo" width="44" height="40" viewBox="0 0 46 40" fill="none" aria-hidden="true">
      <path
        d="M3 17v6m6-12v18m6-24v30m6-22v14m6-18v22m6-27v32m6-24v16m5-10v4"
        stroke="currentColor"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </svg>
  )
}
function PeerProgress({ status }: { status?: PeerStatus }) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    if (status?.phase !== 'waiting') return
    const id = window.setInterval(() => tick(Date.now()), 500)
    return () => window.clearInterval(id)
  }, [status?.started, status?.phase])
  if (!status || status.phase === 'checking')
    return (
      <div className="notice" role="status">
        <LoaderCircle className="animate-spin" size={18} />
        Проверяем подключение к TorrServe…
      </div>
    )
  const seconds = Math.min(metadataTimeout / 1000, Math.max(0, Math.floor((now - status.started) / 1000)))
  return (
    <div className="notice peer-progress">
      <LoaderCircle className="animate-spin" size={18} />
      <div>
        <p role="status">Поиск пиров и загрузка списка файлов…</p>
        <small>
          {seconds} из {metadataTimeout / 1000} с{status.peers != null && ' · Пиры ' + status.peers}
          {status.seeds != null && ' · Сиды ' + status.seeds}
        </small>
      </div>
    </div>
  )
}
type Menu = 'sort' | 'filter' | null
type Page = 'home' | 'search' | 'settings' | 'saved'
function Volna() {
  const [config, configure] = useState<Config>(() => restoreConfig(preference('config', initial)))
  const cast = useCast()
  const [surround, setSurround] = useState(false)
  const [filter, change] = useState<Filter>(defaults)
  const collection = useCollection()
  const [query, search] = useState('')
  const [submitted, submit] = useState('')
  const [target, setTarget] = useState<Edition>()
  const [catalogLimit, moreAlbums] = useState(3)
  const catalogScroll = useRef(0)
  function selectEdition(next?: Edition) {
    if (next) {
      catalogScroll.current = window.scrollY
    }
    setTarget(next)
    requestAnimationFrame(() => window.scrollTo(0, next ? 0 : catalogScroll.current))
  }
  const [visibleCount, showMore] = useState(48)
  const [refresh, reload] = useState(0)
  const [page, go] = useState<Page>(showDownloads ? 'saved' : 'home')
  const [downloadView, setDownloadView] = useState(showDownloads)
  const [collectionKey, remountCollection] = useState(0)
  const [menu, popup] = useState<Menu>(null)
  const [selection, choose] = useState<Selection>()
  const id = selection?.card.id
  const [index, pick] = useState<number>()
  const [full, setFull] = useState(false)
  const history = useRef<
    Array<{
      page: Page
      query: string
      submitted: string
      scroll: number
      target?: Edition
      surround: boolean
    }>
  >([])
  const albumScroll = useRef(0)
  function closePlayer() {
    setFull(false)
  }
  useEffect(() => {
    if (page !== 'search' || config.demo || id || query.trim() === submitted || query.trim().length < 2)
      return
    const idTimer = window.setTimeout(() => submit(query.trim()), 320)
    return () => window.clearTimeout(idTimer)
  }, [query, submitted, page, config, id])
  const input = useRef<HTMLInputElement>(null)
  const scroll = useRef(0)
  const player = usePlayer(config.demo, collection.localize)
  const catalogTerm = config.demo ? '' : submitted
  const catalog = useDiscography(catalogTerm, surround, refresh)
  const torrentQuery = target ? [target.artist, target.name].join(' ') : submitted
  const artist = target?.artist || (submitted ? artistFor(submitted, catalog.rows) : undefined)
  const library = useLibrary(config, torrentQuery, refresh, surround && !config.demo, artist)
  useEffect(() => moreAlbums(3), [submitted, surround])
  useEffect(() => showMore(48), [submitted, refresh, surround, filter, config.hideFakes])
  const playingId = player.album?.origin?.id
  const reason = caution(player.info)
  useEffect(() => {
    if (playingId && reason) library.flag(playingId, reason)
  }, [playingId, reason])
  const selected = useDetail(selection, config, index, library)
  useEffect(() => {
    if (!selected.removed) return
    choose(undefined)
    pick(undefined)
    collection.tell('Раздача скрыта (нет отдельных треков)')
    requestAnimationFrame(() => window.scrollTo(0, scroll.current))
  }, [selected.removed])
  const detail = selected.release
  const album =
    detail &&
    (index !== undefined
      ? detail.albums[index]
      : selection?.album
        ? detail.albums.find((a) => albumId(a) === selection.album)
        : selected.matchIndex != null && selected.matchIndex >= 0
          ? detail.albums[selected.matchIndex]
          : detail.albums.length === 1
            ? detail.albums[0]
            : undefined)
  const currentArt = player.track?.art || (player.album && artFor(player.album))
  const focus = album || detail?.albums[0] || selection?.card
  const cover = full ? currentArt : focus ? artFor(focus) : currentArt
  const appearance = useAppearance()
  const { mode, surface, layout } = appearance.values
  const colors = useColors(mode === 'dynamic' ? cover : undefined)
  const items = useMemo(
    () =>
      select(
        library.results.filter(
          (r) =>
            (config.demo || !surround || hasSpatialTag(r.tags)) &&
            (!config.hideFakes || !releaseCaution(r)) &&
            (!target || candidateFor(r, target)),
        ),
        filter,
        config.demo ? query : '',
      ),
    [library.results, filter, config.hideFakes, config.demo, query, target, surround],
  )
  const popular = useMemo(() => {
    const albums = new Map<string, typeof items>()
    if (config.demo || page !== 'home' || surround) return []
    for (const row of items
      .filter(
        (r) => r.codec === 'FLAC' && r.artist && r.seeds > 0 && !/discography|дискография/i.test(r.title),
      )
      .sort(bySeeds)) {
      const key = comparable(row.artist) + '/' + comparable(row.name)
      const group = albums.get(key) || []
      group.push(row)
      albums.set(key, group)
    }
    return [...albums.values()].slice(0, 3)
  }, [items, page, config.demo, surround])
  const quickStarted = useRef<Selection | undefined>(undefined)
  useEffect(() => {
    if (!detail || !selection) return
    collection.remember(detail)
    player.refreshMetadata(detail)
    if (!selection.quick || quickStarted.current === selection) return
    quickStarted.current = selection
    if (selection.target && selected.matchIndex === -1 && detail.albums.length > 1) return
    const a = album || detail.albums[0]
    const idx = selection.track ? a.tracks.findIndex((t) => trackId(t) === selection.track) : 0
    if (idx >= 0) void player.start(a, idx)
  }, [selection, detail])
  useEffect(() => {
    collection.migrate(library.results)
    for (const row of library.results) if (row.cover && collection.records[row.id]) collection.remember(row)
  }, [library.results, collection.ready])
  const open = useCallback((chosen: Selection) => {
    scroll.current = window.scrollY
    choose(chosen)
    pick(undefined)
    window.scrollTo(0, 0)
  }, [])
  const playerRef = useRef(player)
  playerRef.current = player
  const activate = useCallback(
    (card: Release, quick = false) => {
      if (quick) {
        const current = playerRef.current
        const first = card.albums[0]
        if (first && current.same(first, current.index)) return current.toggle()
        if (card.demo && first) return void current.start(first, 0)
      }
      open({ card, quick, target })
    },
    [open, target],
  )
  function toggleFakes() {
    const next = { ...config, hideFakes: !config.hideFakes }
    configure(next)
    void savePreference('config', next).catch((e) => collection.tell(e.message))
  }
  const count = Number(!!config.hideFakes) + Number(filter.lossless) + Number(!!filter.codec)
  function navigate(next: Page, downloads = false) {
    if (next === 'saved') {
      setDownloadView(downloads || collection.busy)
      remountCollection((n) => n + 1)
    }
    if (next === 'home') {
      history.current = []
      setTarget(undefined)
      setSurround(false)
    } else if (next !== page) {
      const stack = history.current
      stack.push({
        page,
        query,
        submitted,
        scroll: selection ? scroll.current : window.scrollY,
        target,
        surround,
      })
      if (stack.length > 6) stack.shift()
    }
    popup(null)
    choose(undefined)
    pick(undefined)
    go(next)
    setFull(false)
    if (next === 'home') {
      search('')
      submit('')
    }
    if (next === 'search') requestAnimationFrame(() => input.current?.focus())
    else input.current?.blur()
    window.scrollTo(0, 0)
  }
  function back() {
    const dismiss = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-dismiss]')).at(-1)
    if (dismiss) return dismiss.click()
    if (full) return closePlayer()
    if (menu) return popup(null)
    if (selection) {
      if (album && index !== undefined && detail && detail.albums.length > 1) {
        flushSync(() => pick(selection.target || selection.album ? -1 : undefined))
        window.scrollTo(0, albumScroll.current)
        return
      }
      flushSync(() => {
        choose(undefined)
        pick(undefined)
      })
      window.scrollTo(0, scroll.current)
      return
    }
    if (page === 'search' && target) return selectEdition()
    const previous = history.current.pop()
    if (previous) {
      flushSync(() => {
        go(previous.page)
        search(previous.query)
        submit(previous.submitted)
        setTarget(previous.target)
        setSurround(previous.surround)
      })
      input.current?.blur()
      window.scrollTo(0, previous.scroll)
      return
    }
    if (page !== 'home' || query) return navigate('home')
    if (window.scrollY > 0) return window.scrollTo(0, 0)
    if (native) void AndroidApp.minimizeApp()
  }
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate
  const backRef = useRef(back)
  backRef.current = back
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (!native && e.key === 'Escape' && !e.repeat) backRef.current()
      if (e.key === '/' && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault()
        navigateRef.current('search')
      }
    }
    const downloads = () => navigateRef.current('saved', true)
    window.addEventListener('volnaDownloads', downloads)
    window.addEventListener('keydown', key)
    const listener = native ? AndroidApp.addListener('backButton', () => backRef.current()) : undefined
    return () => {
      window.removeEventListener('volnaDownloads', downloads)
      window.removeEventListener('keydown', key)
      void listener?.then((handle) => handle.remove())
    }
  }, [])
  useEffect(() => {
    document.body.style.overflow = full ? 'hidden' : ''
    if (full && !player.album) setFull(false)
  }, [full, player.album])
  const isSearch = page === 'search'
  const nav = [
    { label: 'Главная', icon: House, click: () => navigate('home'), active: page === 'home' },
    { label: 'Поиск', icon: Search, click: () => navigate('search'), active: isSearch },
    { label: 'Коллекция', icon: Library, click: () => navigate('saved'), active: page === 'saved' },
    { label: 'Настройки', icon: Gear, click: () => navigate('settings'), active: page === 'settings' },
  ]
  return (
    <CastContext.Provider value={cast}>
      <DynamicContext.Provider value={mode === 'dynamic'}>
        <CollectionContext.Provider value={collection}>
          <div
            className={'app ' + (player.album ? 'with-player ' : '') + (isSearch ? 'searching' : '')}
            style={{ ...colors, ...appearance.style }}
            data-mode={mode}
            data-surface={surface}
            data-layout={layout}
            onPointerDownCapture={touchFeedback}
            data-themed={!!cover && mode === 'dynamic'}
            data-sheet={full}
          >
            <div className="status-bar-spacer" aria-hidden="true" />
            <div className="backdrop" />
            <div className="surface" inert={full}>
              <header className="top">
                <div className="wrap">
                  <button className="brand" onClick={() => navigate('home')}>
                    <Logo />
                    Volna
                  </button>
                  <form
                    className="search"
                    role="search"
                    onSubmit={(e) => {
                      e.preventDefault()
                      navigate('search')
                      setTarget(undefined)
                      submit(query.trim())
                      if (query.trim() === submitted) reload((n) => n + 1)
                      requestAnimationFrame(() => input.current?.blur())
                    }}
                  >
                    <button type="submit" aria-label="Искать">
                      <Search size={20} />
                    </button>
                    <input
                      ref={input}
                      value={query}
                      onFocus={() => {
                        if (!isSearch || selection) {
                          go('search')
                          choose(undefined)
                          pick(undefined)
                          window.scrollTo(0, 0)
                        }
                      }}
                      onChange={(e) => {
                        setTarget(undefined)
                        search(e.target.value)
                        if (!e.target.value) submit('')
                      }}
                      enterKeyHint="search"
                      aria-label="Поиск музыки"
                      placeholder="Поиск альбомов и исполнителей"
                    />
                    {query || isSearch ? (
                      <button type="button" aria-label="Очистить поиск" onClick={() => navigate('home')}>
                        <X size={19} />
                      </button>
                    ) : (
                      <kbd>/</kbd>
                    )}
                  </form>
                  <div className="tools">
                    <button className="mode" onClick={() => navigate('settings')}>
                      <i className={library.failure ? 'bad' : ''} />
                      {config.demo ? 'Демо-режим' : config.provider === 'auto' ? 'Авто' : config.provider}
                    </button>
                    <button
                      className={'icon ' + (page === 'saved' ? 'on' : '')}
                      aria-label="Открыть коллекцию"
                      onClick={() => navigate(page === 'saved' ? 'home' : 'saved')}
                    >
                      <Heart size={20} fill={page === 'saved' ? 'currentColor' : 'none'} />
                    </button>
                    <button
                      className="icon mobile-search"
                      aria-label="Открыть поиск"
                      onClick={() => navigate('search')}
                    >
                      <Search size={21} />
                    </button>
                  </div>
                </div>
              </header>
              <main className="wrap stage">
                {page === 'settings' ? (
                  <Settings
                    toggleFakes={toggleFakes}
                    config={config}
                    appearance={appearance}
                    save={(values) => {
                      void savePreference('config', values).catch((e) => collection.tell(e.message))
                      if (config.demo !== values.demo || config.torr !== values.torr) player.command('stop')
                      if (JSON.stringify(values) !== JSON.stringify(config)) configure(values)
                      change(defaults)
                      navigate('home')
                    }}
                  />
                ) : detail ? (
                  <Detail
                    p={player}
                    r={detail}
                    album={album}
                    back={
                      album && index === undefined && detail.albums.length > 1 && selection?.target
                        ? () => {
                            pick(-1)
                            window.scrollTo(0, 0)
                          }
                        : back
                    }
                    pick={(i) => {
                      albumScroll.current = window.scrollY
                      pick(i)
                      window.scrollTo(0, 0)
                    }}
                  />
                ) : selection ? (
                  <section className="detail resolving">
                    <button className="return" onClick={back}>
                      <ArrowLeft size={18} />
                      Назад
                    </button>
                    <div className="album-info">
                      <img {...artworkProps(artFor(selection.card))} alt="" />
                      <div>
                        <h1>{selection.card.name}</h1>
                        <p>{selection.card.artist}</p>
                      </div>
                    </div>
                    {selected.error ? (
                      <div className="resolution-error">
                        <p role="alert">{selected.error}</p>
                        {!selected.removed && (
                          <button
                            className="primary"
                            onClick={() => choose({ ...selection, attempt: (selection.attempt ?? 0) + 1 })}
                          >
                            Повторить
                          </button>
                        )}
                        <button
                          className="pill"
                          onClick={selected.removed ? back : () => navigate('settings')}
                        >
                          {selected.removed ? 'Назад' : 'Настройки'}
                        </button>
                      </div>
                    ) : (
                      <PeerProgress key={selection.attempt ?? 0} status={selected.status} />
                    )}
                  </section>
                ) : null}
                <div hidden={!!selection || page === 'settings'} className="browser-content">
                  {page === 'settings' ? null : page === 'saved' ? (
                    <CollectionView
                      key={collectionKey}
                      downloads={downloadView}
                      p={player}
                      config={config}
                      open={open}
                      browse={() => navigate('search')}
                    />
                  ) : (
                    <>
                      <div className="heading">
                        <h1>
                          {isSearch ? 'Поиск' : 'Новые раздачи'}{' '}
                          {(!isSearch || !catalogTerm) && <small>{items.length}</small>}
                        </h1>
                        <div className="tools sorting">
                          {menu && (
                            <button className="outside" aria-label="Закрыть" onClick={() => popup(null)} />
                          )}
                          <div className="relative">
                            <button
                              className={'pill ' + (menu === 'sort' ? 'selected' : '')}
                              aria-expanded={menu === 'sort'}
                              onClick={() => popup(menu === 'sort' ? null : 'sort')}
                            >
                              <ArrowDownWideNarrow size={18} />
                              {filter.sort}
                              <ChevronDown size={15} />
                            </button>
                            {menu === 'sort' && (
                              <div className="menu sort-menu">
                                {sorts.map((sort) => (
                                  <button
                                    key={sort}
                                    className={filter.sort === sort ? 'on' : ''}
                                    onClick={() => {
                                      change({ ...filter, sort })
                                      popup(null)
                                    }}
                                  >
                                    {sort}
                                    {filter.sort === sort && <Check size={17} />}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                          <div className="relative">
                            <button
                              className={'pill filter ' + (menu === 'filter' || count ? 'selected' : '')}
                              aria-label="Фильтры"
                              aria-expanded={menu === 'filter'}
                              onClick={() => popup(menu === 'filter' ? null : 'filter')}
                            >
                              <SlidersHorizontal size={17} />
                              <span>Фильтры</span>
                              {count > 0 && <b>{count}</b>}
                            </button>
                            {menu === 'filter' && (
                              <div className="menu filters">
                                <button
                                  className="mode-toggle"
                                  role="switch"
                                  aria-checked={filter.lossless}
                                  onClick={() =>
                                    change({
                                      ...filter,
                                      lossless: !filter.lossless,
                                      codec: lossless.includes(filter.codec) ? filter.codec : '',
                                    })
                                  }
                                >
                                  Только Lossless
                                  <span className="switch" />
                                </button>
                                <FakeToggle checked={config.hideFakes} toggle={toggleFakes} />
                                <p>Формат</p>
                                <div className="choices flex-wrap">
                                  {['', ...(filter.lossless ? lossless : formats)].map((codec) => (
                                    <button
                                      className={filter.codec === codec ? 'selected' : ''}
                                      key={codec}
                                      onClick={() => change({ ...filter, codec })}
                                    >
                                      {codec || 'Все'}
                                    </button>
                                  ))}
                                </div>
                                <div className="flex items-center justify-between mt-4">
                                  <button
                                    onClick={() => {
                                      change({ ...defaults, sort: filter.sort })
                                      if (config.hideFakes) toggleFakes()
                                    }}
                                  >
                                    Сбросить
                                  </button>
                                  <button className="primary" onClick={() => popup(null)}>
                                    Готово
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                      {isSearch && !config.demo && (
                        <button
                          className={'pill surround-filter ' + (surround ? 'on' : '')}
                          aria-pressed={surround}
                          onClick={() => setSurround(!surround)}
                        >
                          Dolby Atmos / 5.1
                        </button>
                      )}
                      {isSearch && !!catalogTerm && (
                        <>
                          <DiscographyView
                            state={catalog}
                            region={config.region}
                            target={target}
                            pick={selectEdition}
                            limit={catalogLimit}
                            more={moreAlbums}
                            surround={surround}
                          />
                          <div className="catalog-heading torrent-heading">
                            <h2>
                              Раздачи <small>{items.length}</small>
                            </h2>
                            {target && <small>Включая дискографии</small>}
                          </div>
                        </>
                      )}
                      {popular.length > 0 && (
                        <section className="popular">
                          <div className="playlist-heading">
                            <h2>Популярное</h2>
                            <small>Включить FLAC</small>
                          </div>
                          <div>
                            {popular.map((group) => (
                              <button
                                key={group[0].id}
                                onClick={() => open({ card: group[0], quick: true, best: group })}
                              >
                                <img {...artworkProps(artFor(group[0]))} alt="" />
                                <span className="truncate">{group[0].name}</span>
                                <small className="truncate">{group[0].artist}</small>
                              </button>
                            ))}
                          </div>
                        </section>
                      )}
                      {library.message && (library.loading || items.length > 0 || !library.failure) && (
                        <div className="notice" role="status">
                          {library.loading ? (
                            <LoaderCircle className="animate-spin" size={18} />
                          ) : (
                            <button aria-label="Повторить" onClick={() => reload((v) => v + 1)}>
                              <RefreshCw size={18} />
                            </button>
                          )}
                          {library.message}
                        </div>
                      )}
                      {library.loading && !items.length && (
                        <div className="grid-list skeletons" aria-hidden="true">
                          {[0, 1, 2, 3].map((n) => (
                            <div className="skeleton" key={n} />
                          ))}
                        </div>
                      )}
                      <div className="grid-list" key={submitted + ':' + refresh}>
                        {items.slice(0, visibleCount).map((r) => (
                          <Card
                            enqueue={library.enqueue}
                            r={r}
                            key={r.id}
                            active={!!r.albums[0] && player.playing && player.same(r.albums[0], player.index)}
                            busy={!!r.albums[0] && player.loading && player.same(r.albums[0], player.index)}
                            open={activate}
                          />
                        ))}
                      </div>
                      {visibleCount < items.length && (
                        <button className="pill more-results" onClick={() => showMore((n) => n + 48)}>
                          Показать ещё · {items.length - visibleCount}
                        </button>
                      )}
                      {!items.length && !library.loading && library.failure && (
                        <section className="empty unavailable" role="status">
                          <div className="status-icon">
                            <WifiOff size={28} />
                          </div>
                          <h2>Поиск временно недоступен</h2>
                          <p>{library.message}</p>
                          <div className="flex flex-wrap gap-3 justify-center">
                            <button className="primary" onClick={() => reload((v) => v + 1)}>
                              <RefreshCw size={16} />
                              Повторить
                            </button>
                            <button className="pill" onClick={() => navigate('settings')}>
                              <Gear size={16} />
                              Настройки
                            </button>
                          </div>
                        </section>
                      )}
                      {!items.length && !library.loading && !library.failure && (
                        <div className="empty">
                          <Settings2 size={30} />
                          <h2>Нет подходящих раздач</h2>
                          <p>Измените запрос или сбросьте фильтры.</p>
                          <button
                            className="primary"
                            onClick={() => {
                              change(defaults)
                              navigate('home')
                            }}
                          >
                            К каталогу
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </main>
              <footer>
                {player.error && !full && (
                  <div className="error" role="alert">
                    {player.error}
                  </div>
                )}
                <div className="wrap">
                  <MiniPlayer p={player} expand={() => setFull(true)} />
                  <nav>
                    {nav.map(({ label, icon: Icon, click, active }) => (
                      <button key={label} onClick={click} className={active ? 'on' : ''}>
                        {Icon === Library ? (
                          <CollectionIcon />
                        ) : (
                          <Icon size={22} strokeWidth={active ? 2.45 : 1.9} />
                        )}
                        {label}
                      </button>
                    ))}
                  </nav>
                </div>
              </footer>
            </div>
            {full && <FullPlayer p={player} close={closePlayer} />}
            {player.error && full && (
              <div className="toast" role="alert">
                {player.error}
              </div>
            )}
            <CastSheet p={player} />
            <PlaylistMenu />
            {collection.message && (
              <div className="toast" role="status">
                {collection.message}
              </div>
            )}
          </div>
        </CollectionContext.Provider>
      </DynamicContext.Provider>
    </CastContext.Provider>
  )
}
void Promise.all([hydrate(), readEdition()]).finally(() =>
  createRoot(document.getElementById('root')!).render(<Volna />),
)
