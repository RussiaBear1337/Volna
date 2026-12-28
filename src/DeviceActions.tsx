import { Filesystem } from '@capacitor/filesystem'
import { service } from './bridge'
import { codecTag } from './quality'
import { createPortal } from 'react-dom'
import { useRef, useState, type ReactNode } from 'react'
import { ArrowDownToLine, FileUp, FileVideo, Magnet, X } from 'lucide-react'
import { native } from './http'
import { useShelf, trackId } from './collection'
import { device, isFull, converter, copyText } from './native'
import { artFor, jpeg } from './ambient'
import { persist, exportLibrary, decodeBackup, savePreference } from './storage'
import type { Album, Release, Track } from './catalog'

export function Sheet({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return createPortal(
    <div
      className="shade-screen"
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section className="sheet-body" role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon" aria-label="Закрыть окно" data-dismiss onClick={close}>
            <X size={19} />
          </button>
        </header>
        {children}
      </section>
    </div>,
    document.querySelector('.app')!,
  )
}

export function Backup() {
  const shelf = useShelf()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  async function save() {
    if (
      !confirm(
        'JSON содержит адреса серверов, ссылки и ключ индексатора, если он задан. Сохраняйте его только в личной папке. Продолжить?',
      )
    )
      return
    try {
      const json = exportLibrary({ records: shelf.records, playlists: shelf.playlists })
      if (native) {
        const result = await device.backup({ json })
        if (result?.cancelled) return
      } else {
        const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
        const link = document.createElement('a')
        link.href = url
        link.download = 'Volna.json'
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 4000)
      }
      setError('')
      shelf.tell('Резервная копия сохранена')
    } catch {
      setError('Не удалось записать файл')
    }
  }
  async function restore(file?: File) {
    try {
      if (!native && !file) {
        input.current?.click()
        return
      }
      const raw = native ? (await device.backup({}))?.json : await file?.text()
      if (!raw) return
      const { config, appearance, data } = decodeBackup(raw)
      if (
        !confirm(
          'Заменить коллекцию и настройки данными из доверенной копии? Раздач — ' +
            Object.keys(data.records).length +
            ', плейлистов — ' +
            data.playlists.length +
            '. Скачанные файлы останутся на месте.',
        )
      )
        return
      await persist(data)
      await Promise.all([savePreference('config', config), savePreference('appearance', appearance)])
      location.reload()
    } catch {
      setError('Ошибка импорта. Проверьте файл Volna и свободное место.')
    }
  }
  return (
    <div className="backup">
      <h2>Резервная копия</h2>
      <p className="hint">
        JSON содержит настройки, лайки и плейлисты. Для переноса музыки скопируйте папку Music/Volna отдельно.
      </p>
      <button
        type="button"
        className="line-action"
        disabled={!shelf.ready || !!shelf.busy}
        onClick={() => void save()}
      >
        <ArrowDownToLine />
        Экспорт коллекции и настроек (JSON)
      </button>
      <button type="button" className="line-action" disabled={!!shelf.busy} onClick={() => void restore()}>
        <FileUp />
        Импорт из файла
      </button>
      <input
        hidden
        ref={input}
        type="file"
        accept=".json,application/json"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void restore(file)
          e.target.value = ''
        }}
      />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  )
}

export function MagnetAction({ r }: { r: Release }) {
  const { tell } = useShelf()
  const [show, set] = useState(false)
  const url = r.link?.startsWith('magnet:?') ? r.link : r.hash ? 'magnet:?xt=urn:btih:' + r.hash : undefined
  if (!url) return null
  async function copy() {
    try {
      await copyText(url!)
      tell('Magnet-ссылка скопирована')
    } catch {
      tell('Не удалось скопировать ссылку')
    }
    set(true)
  }
  return (
    <>
      <button className="inline-action" onClick={() => void copy()}>
        <Magnet size={17} />
        Magnet-ссылка
      </button>
      {show && (
        <Sheet title="Magnet-ссылка" close={() => set(false)}>
          <p>Открыть раздачу во внешнем торрент-клиенте?</p>
          <button
            className="primary"
            onClick={() => {
              set(false)
              if (native) void device.open({ url }).catch(() => tell('Торрент-клиент не найден'))
              else location.assign(url)
            }}
          >
            Открыть в приложении
          </button>
        </Sheet>
      )}
    </>
  )
}

export function Convert({ r, a, t, close }: { r: Release; a: Album; t?: Track; close?: () => void }) {
  const shelf = useShelf()
  if (!isFull) return null
  const tracks = t ? [t] : a.tracks

  async function start() {
    if (
      tracks.some(
        (track) =>
          r.demo ||
          (!['FLAC', 'ALAC', 'WAV', 'AIFF', 'M4A'].includes(codecTag(track.codec)) &&
            !/\.(?:flac|wav|aiff?|m4a|alac)$/i.test(track.file)) ||
          (track.channels && track.channels !== 6) ||
          (!track.reported && track.bits && track.bits > 24),
      )
    ) {
      shelf.tell(
        'Для экспорта нужен FLAC, ALAC или PCM 5.1 до 24 бит. Стерео и Atmos не преобразуются. Для смешанного альбома выберите отдельный трек.',
      )
      return
    }
    close?.()
    shelf.percent(0)
    let current = 0
    let listener
    try {
      if (
        (await service.storage()).legacy &&
        (await Filesystem.requestPermissions()).publicStorage !== 'granted'
      )
        throw Error('Разрешите запись в Movies/Volna')
      listener = await converter.addListener('progress', (e) =>
        shelf.percent(Math.min(100, Math.floor((current * 100 + e.percent) / tracks.length))),
      )
      const cover = await jpeg(artFor(a))
      for (const song of tracks) {
        const local = shelf.records[r.id]?.files[trackId(song)] || song.local
        await converter.convert({
          url: song.url,
          local,
          bytes: song.bytes,
          cover,
          name: [a.artist, a.name, song.name].filter(Boolean).join(' - '),
        })
        current++
      }
      shelf.tell('Готово · Movies/Volna · ' + current + ' MKV')
    } catch (e) {
      shelf.tell((e as Error).message + (current ? ' · Готово ' + current + ' из ' + tracks.length : ''))
    } finally {
      shelf.percent(undefined)
      void listener?.remove()
    }
  }
  return (
    <button
      className="line-action convert"
      disabled={shelf.converting !== undefined}
      onClick={() => void start()}
    >
      <FileVideo size={18} />
      Конвертировать в видео (.mkv 5.1)
    </button>
  )
}
