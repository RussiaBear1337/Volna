import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronDown, LibraryBig, LoaderCircle } from 'lucide-react'
import { artworkProps, ambient } from './ambient'
import { catalogArt } from './art'
import { discography, type Edition } from './discography'
import type { Region } from './publicSearch'

type State = { key: string; rows: Edition[]; loading: boolean; failed?: boolean }
export function useDiscography(term: string, surround: boolean, refresh: number) {
  const key = JSON.stringify([term, surround, refresh])
  const [state, set] = useState<State>()
  const lastRefresh = useRef(refresh)
  useEffect(() => {
    if (!term) {
      set(undefined)
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    const force = refresh !== lastRefresh.current
    lastRefresh.current = refresh
    void discography(term, surround, signal, (rows) => set({ key, rows, loading: true }), force)
      .then((rows) => {
        if (!signal.aborted) set({ key, rows, loading: false })
      })
      .catch(() => {
        if (!signal.aborted) set({ key, rows: [], loading: false, failed: true })
      })
    return () => controller.abort()
  }, [key])
  return state?.key === key ? state : { key, rows: [], loading: !!term }
}

function Artwork({ edition, region }: { edition: Edition; region: Region }) {
  const [image, show] = useState<string>()
  const el = useRef<HTMLImageElement>(null)
  const urls = edition.images.join('\n')
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function read() {
      for (const path of edition.images) {
        const cover = await catalogArt(edition, path, region, signal).catch(() => undefined)
        if (signal.aborted) return
        if (cover) {
          show(cover)
          return
        }
      }
    }
    const observer =
      'IntersectionObserver' in window
        ? new IntersectionObserver(
            (entries) => {
              if (!entries.some((i) => i.isIntersecting)) return
              observer?.disconnect()
              void read()
            },
            { rootMargin: '160px' },
          )
        : undefined
    if (el.current && observer) observer.observe(el.current)
    else void read()
    return () => {
      observer?.disconnect()
      controller.abort()
    }
  }, [region, urls])
  return (
    <img ref={el} alt="" decoding="async" {...artworkProps(image || ambient(edition.artist, edition.name))} />
  )
}

export function DiscographyView({
  state,
  region,
  target,
  pick,
  limit,
  more,
  surround,
}: {
  state: State
  region: Region
  target?: Edition
  pick: (e?: Edition) => void
  limit: number
  more: (n: number) => void
  surround: boolean
}) {
  const { rows, loading, failed } = state
  if (target)
    return (
      <section className="catalog-focus">
        <button className="return" onClick={() => pick()}>
          <ArrowLeft size={17} /> Все альбомы
        </button>
        <div>
          <Artwork key={target.artist + target.name} edition={target} region={region} />
          <div>
            <h2>{target.name}</h2>
            <p>
              {target.artist}
              {target.year && ' · ' + target.year}
            </p>
            {!!target.formats.length && <small>{target.formats.join(' · ')}</small>}
          </div>
        </div>
      </section>
    )
  if (!loading && !rows.length && !failed) return null
  return (
    <section className="official" aria-label="Каталог альбомов">
      <div className="catalog-heading">
        <h2>
          <LibraryBig size={18} />
          Альбомы <small>{rows.length || ''}</small>
        </h2>
        {loading ? (
          <LoaderCircle aria-label="Загрузка каталога" size={16} className="animate-spin" />
        ) : (
          <small>iTunes · MusicBrainz</small>
        )}
      </div>
      {failed && <p>Каталог временно недоступен. Поиск раздач работает отдельно.</p>}
      {surround && rows.length > 0 && (
        <p>Метки относятся к изданиям альбома. Звук в раздаче может отличаться.</p>
      )}
      <div className="album-catalog">
        {rows.slice(0, limit).map((a) => (
          <button key={a.artist + ' · ' + a.name} onClick={() => pick(a)}>
            <Artwork edition={a} region={region} />
            <strong>{a.name}</strong>
            <span>
              {a.artist}
              {a.year && ' · ' + a.year}
            </span>
            {!!a.formats.length && <small>{a.formats.join(' · ')}</small>}
          </button>
        ))}
      </div>
      {rows.length > 3 && (
        <button className="catalog-more" onClick={() => more(limit >= rows.length ? 3 : limit + 15)}>
          {limit >= rows.length ? 'Свернуть' : 'Ещё альбомы · ' + (rows.length - limit)}
          <ChevronDown size={16} style={{ transform: limit >= rows.length ? 'rotate(180deg)' : undefined }} />
        </button>
      )}
    </section>
  )
}
