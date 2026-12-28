import { useState, useRef, useEffect } from 'react'
import { request } from './http'
import type { Player } from './player'

export function parseLrc(raw: string) {
  const shift = Number(raw.match(/\[offset:([+-]?\d+)\]/i)?.[1] || 0) / 1000
  return raw
    .split(/\r?\n/)
    .flatMap((row) => {
      const text = row.replace(/\[[^\]]+]/g, '').trim()
      return [...row.matchAll(/\[(\d+):(\d{1,2}(?:[.:]\d+)?)\]/g)].map((m) => ({
        at: Number(m[1]) * 60 + Number(m[2].replace(':', '.')) - shift,
        text,
      }))
    })
    .sort((a, b) => a.at - b.at)
}

export function Lyrics({ p }: { p: Player }) {
  const ref = useRef<HTMLDivElement>(null)
  const [lines, set] = useState<ReturnType<typeof parseLrc>>([])
  const [message, tell] = useState('')
  const name = p.track?.name || ''
  const artist = p.track?.artist || p.album?.artist || ''
  const album = p.track?.albumName || p.album?.name || ''
  const demo = p.album?.origin?.demo || p.track?.url.startsWith('/demo/')
  useEffect(() => {
    set([])
    if (!name || !artist || demo) {
      tell('Для этого трека текст недоступен')
      return
    }
    const controller = new AbortController()
    tell('Загружаем текст…')
    const query = new URLSearchParams({ artist_name: artist, track_name: name, album_name: album })
    if (p.duration) query.set('duration', String(Math.round(p.duration)))
    type Result = { syncedLyrics?: string; plainLyrics?: string; instrumental?: boolean }
    void request<Result>('https://lrclib.net/api/get?' + query, controller.signal, {}, undefined, false, 4500)
      .then((data) => {
        if (controller.signal.aborted) return
        const timed = parseLrc(data.syncedLyrics || '')
        set(timed)
        tell(
          timed.length
            ? ''
            : data.instrumental
              ? 'Инструментальная композиция'
              : data.plainLyrics || 'Текст не найден',
        )
      })
      .catch(() => {
        if (!controller.signal.aborted) tell('Текст не найден или LRCLIB недоступен')
      })
    return () => controller.abort()
  }, [name, artist, album, demo, !!p.duration])
  let current = -1
  for (let i = 0; i < lines.length && lines[i].at <= p.position; i++) current = i
  useEffect(() => {
    const panel = ref.current
    const active = panel?.children[current] as HTMLElement | undefined
    if (panel && active)
      panel.scrollTo({
        top: active.offsetTop - (panel.clientHeight - active.offsetHeight) / 2,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      })
  }, [current, lines])
  return (
    <div ref={ref} className="queue lyrics">
      {message ||
        lines.map((l, i) => (
          <button
            key={i}
            className={i === current ? 'on' : ''}
            onClick={() => p.command('seek', Math.max(0, l.at))}
          >
            {l.text || '♪'}
          </button>
        ))}
    </div>
  )
}
