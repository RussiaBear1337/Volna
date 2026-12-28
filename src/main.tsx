import { useEffect, useRef, useState } from 'react'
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
  Settings as Gear,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { defaults, formats, lossless, select, sorts, type Filter } from './catalog'
import { initial, native, type Config } from './api'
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
  const [config, configure] = useState<Config>(() => saved('config', initial))
  const [filter, change] = useState<Filter>(defaults)
  const [favorites, favorite] = useState<string[]>(() => saved('favorites', []))
  const [query, search] = useState('')
  const [submitted, submit] = useState('')
  const [refresh, reload] = useState(0)
  const [page, go] = useState<Page>('home')
  const [menu, popup] = useState<Menu>(null)
  const [id, choose] = useState<string>()
  const [index, pick] = useState<number>()
  const [full, expand] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const scroll = useRef(0)
  const player = usePlayer(config.demo)
  const library = useLibrary(config, submitted, refresh, id, index)
  const detail = library.results.find((r) => r.id === id)
  const album = detail && index !== undefined ? detail.albums[index] : undefined
  const colors = useColors((full ? player.album : album || detail?.albums[0] || player.album)?.cover)
  const items = select(
    page === 'saved' ? library.results.filter((r) => favorites.includes(r.id)) : library.results,
    filter,
    config.demo ? query : '',
  )
  const count = Number(filter.lossless) + Number(!!filter.codec)
  function navigate(next: Page) {
    popup(null)
    choose(undefined)
    pick(undefined)
    go(next)
    expand(false)
    if (next === 'home') {
      search('')
      submit('')
    }
    if (next === 'search') requestAnimationFrame(() => input.current?.focus())
    else input.current?.blur()
    window.scrollTo(0, 0)
  }
  function back() {
    if (full) return expand(false)
    if (menu) return popup(null)
    if (detail) {
      if (album && detail.albums.length > 1) {
        pick(undefined)
        window.scrollTo(0, 0)
        return
      }
      choose(undefined)
      pick(undefined)
      requestAnimationFrame(() => window.scrollTo(0, scroll.current))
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
    if (full && !player.album) expand(false)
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
                {config.demo ? 'Демо-режим' : config.provider}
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
        <main className="wrap">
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
                pick(i)
                window.scrollTo(0, 0)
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
              {library.message && (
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
              <div className="grid-list">
                {items.map((r) => (
                  <Card
                    p={player}
                    r={r}
                    key={r.id}
                    saved={favorites.includes(r.id)}
                    save={() => toggleFavorite(r.id)}
                    open={() => {
                      scroll.current = window.scrollY
                      choose(r.id)
                      pick(r.albums.length === 1 ? 0 : undefined)
                      window.scrollTo(0, 0)
                    }}
                  />
                ))}
              </div>
              {!items.length && !library.loading && (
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
                      navigate(library.failure ? 'settings' : 'home')
                    }}
                  >
                    {library.failure ? 'Настройки' : 'К каталогу'}
                  </button>
                </div>
              )}
            </>
          )}
        </main>
        <footer>
          {player.error && <div className="error">{player.error}</div>}
          <div className="wrap">
            <MiniPlayer p={player} expand={() => expand(true)} />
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
      {full && <FullPlayer p={player} close={() => expand(false)} />}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<Volna />)
