import { useEffect, useMemo, useRef, useState } from 'react'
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
  ServerOff,
  Settings as Gear,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { defaults, formats, lossless, select, sorts, type Filter } from './catalog'
import { albumTransition, cardArt, detailArt, discArt, reducedMotion, touchFeedback } from './motion'
import { initial, native, restoreConfig, type Config } from './api'
import { useLibrary } from './library'
import { usePlayer } from './player'
import { useColors } from './theme'
import { Card, Detail, Settings } from './Browse'
import { FullPlayer, MiniPlayer } from './Playback'
import '@fontsource-variable/manrope'
import './styles.css'

function saved<T>(name: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem('volna.' + name) || 'null') ?? fallback
  } catch {
    return fallback
  }
}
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
type Menu = 'sort' | 'filter' | null
type Page = 'home' | 'search' | 'settings' | 'saved'
function Volna() {
  const [config, configure] = useState<Config>(() => restoreConfig(saved('config', initial)))
  const [filter, change] = useState<Filter>(defaults)
  const [favorites, favorite] = useState<string[]>(() => saved('favorites', []))
  const [query, search] = useState('')
  const [submitted, submit] = useState('')
  const [refresh, reload] = useState(0)
  const [page, go] = useState<Page>('home')
  const [menu, popup] = useState<Menu>(null)
  const [id, choose] = useState<string>()
  const [index, pick] = useState<number>()
  const [sheet, showSheet] = useState<'closed' | 'open' | 'closing'>('closed')
  const full = sheet !== 'closed'
  const albumScroll = useRef(0)
  function closePlayer() {
    showSheet(reducedMotion() ? 'closed' : 'closing')
  }
  useEffect(() => {
    if (sheet !== 'closing') return
    const id = window.setTimeout(() => showSheet('closed'), 235)
    return () => window.clearTimeout(id)
  }, [sheet])
  useEffect(() => {
    if (
      page !== 'search' ||
      config.demo ||
      config.provider !== 'auto' ||
      id ||
      query.trim() === submitted ||
      query.trim().length < 2
    )
      return
    const idTimer = window.setTimeout(() => submit(query.trim()), 550)
    return () => window.clearTimeout(idTimer)
  }, [query, submitted, page, config, id])
  const input = useRef<HTMLInputElement>(null)
  const scroll = useRef(0)
  const player = usePlayer(config.demo)
  const library = useLibrary(config, submitted, refresh, id, index)
  const detail = library.results.find((r) => r.id === id)
  const album = detail && index !== undefined ? detail.albums[index] : undefined
  const colors = useColors((full ? player.album : album || detail?.albums[0] || player.album)?.cover)
  const items = useMemo(
    () =>
      select(
        page === 'saved' ? library.results.filter((r) => favorites.includes(r.id)) : library.results,
        filter,
        config.demo ? query : '',
      ),
    [page, library.results, filter, favorites, config.demo, query],
  )
  const count = Number(filter.lossless) + Number(!!filter.codec)
  function navigate(next: Page) {
    popup(null)
    choose(undefined)
    pick(undefined)
    go(next)
    showSheet('closed')
    if (next === 'home') {
      search('')
      submit('')
    }
    if (next === 'search') requestAnimationFrame(() => input.current?.focus())
    else input.current?.blur()
    window.scrollTo(0, 0)
  }
  function back() {
    if (full) return closePlayer()
    if (menu) return popup(null)
    if (detail) {
      if (album && index !== undefined && detail.albums.length > 1) {
        albumTransition(detailArt, discArt(index), () => pick(undefined), albumScroll.current)
        return
      }
      albumTransition(
        detailArt,
        cardArt(detail.id),
        () => {
          choose(undefined)
          pick(undefined)
        },
        scroll.current,
      )
      return
    }
    if (page !== 'home' || query) return navigate('home')
    if (window.scrollY > 0) return window.scrollTo(0, 0)
    if (native) void AndroidApp.minimizeApp()
  }
  const backRef = useRef(back)
  backRef.current = back
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') backRef.current()
      if (e.key === '/' && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault()
        navigate('search')
      }
    }
    window.addEventListener('keydown', key)
    const handle = native ? AndroidApp.addListener('backButton', () => backRef.current()) : null
    return () => {
      window.removeEventListener('keydown', key)
      void handle?.then((h) => h.remove())
    }
  }, [])
  useEffect(() => {
    document.body.style.overflow = full ? 'hidden' : ''
    if (full && !player.album) showSheet('closed')
  }, [full, player.album])
  const isSearch = page === 'search'
  function toggleFavorite(key: string) {
    const next = favorites.includes(key) ? favorites.filter((x) => x !== key) : [...favorites, key]
    favorite(next)
    localStorage.setItem('volna.favorites', JSON.stringify(next))
  }
  const nav = [
    { label: 'Назад', icon: ArrowLeft, click: back, active: false },
    { label: 'Главная', icon: House, click: () => navigate('home'), active: page === 'home' },
    { label: 'Поиск', icon: Search, click: () => navigate('search'), active: isSearch },
    { label: 'Настройки', icon: Gear, click: () => navigate('settings'), active: page === 'settings' },
  ]
  return (
    <div
      className={'app ' + (player.album ? 'with-player ' : '') + (isSearch ? 'searching' : '')}
      style={colors}
      onPointerDownCapture={touchFeedback}
      data-themed={!!(full ? player.album : album || detail?.albums[0] || player.album)?.cover}
      data-sheet={full}
    >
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
                  if (!isSearch || detail) {
                    go('search')
                    choose(undefined)
                    pick(undefined)
                    window.scrollTo(0, 0)
                  }
                }}
                onChange={(e) => {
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
                aria-label="Избранное"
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
        <main className="wrap stage" key={detail ? detail.id + '-' + index : page}>
          {page === 'settings' ? (
            <Settings
              config={config}
              save={(values) => {
                localStorage.setItem('volna.config', JSON.stringify(values))
                player.command('stop')
                configure(values)
                change(defaults)
                navigate('home')
              }}
            />
          ) : detail ? (
            <Detail
              p={player}
              r={detail}
              album={album}
              back={back}
              pick={(i) => {
                albumScroll.current = window.scrollY
                albumTransition(discArt(i), detailArt, () => pick(i))
              }}
            />
          ) : (
            <>
              <div className="heading">
                <h1>
                  {page === 'saved' ? 'Избранное' : isSearch ? 'Поиск' : 'Новые раздачи'}{' '}
                  <small>{items.length}</small>
                </h1>
                <div className="tools sorting">
                  {menu && <button className="outside" aria-label="Закрыть" onClick={() => popup(null)} />}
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
                          <button onClick={() => change({ ...defaults, sort: filter.sort })}>Сбросить</button>
                          <button className="primary" onClick={() => popup(null)}>
                            Готово
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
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
                {items.map((r) => (
                  <Card
                    p={player}
                    r={r}
                    key={r.id}
                    saved={favorites.includes(r.id)}
                    save={() => toggleFavorite(r.id)}
                    open={() => {
                      scroll.current = window.scrollY
                      albumTransition(cardArt(r.id), detailArt, () => {
                        choose(r.id)
                        pick(r.albums.length === 1 ? 0 : undefined)
                      })
                    }}
                  />
                ))}
              </div>
              {!items.length && !library.loading && library.failure && (
                <section className="empty unavailable" role="status">
                  <div className="status-icon">
                    {library.offline ? <ServerOff size={28} /> : <WifiOff size={28} />}
                  </div>
                  <h2>{library.offline ? 'Нет связи с TorrServe' : 'Поиск временно недоступен'}</h2>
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
                  <h2>{page === 'saved' ? 'Нет избранных раздач в выдаче' : 'Нет подходящих раздач'}</h2>
                  <p>
                    {page === 'saved'
                      ? 'Отметьте альбом сердцем в каталоге.'
                      : config.demo
                        ? 'Измените запрос или сбросьте фильтры.'
                        : 'Показываются только проверенные потрековые альбомы.'}
                  </p>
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
        </main>
        <footer>
          {player.error && <div className="error">{player.error}</div>}
          <div className="wrap">
            <MiniPlayer p={player} expand={() => showSheet('open')} />
            <nav>
              {nav.map(({ label, icon: Icon, click, active }) => (
                <button key={label} onClick={click} className={active ? 'on' : ''}>
                  <Icon size={22} strokeWidth={active ? 2.45 : 1.9} />
                  {label}
                </button>
              ))}
            </nav>
          </div>
        </footer>
      </div>
      {full && <FullPlayer p={player} close={closePlayer} closing={sheet === 'closing'} />}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<Volna />)
