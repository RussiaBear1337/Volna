import { useEffect, useState } from 'react'
import { ArrowDownToLine, AudioLines, Check, CircleAlert, Folder, Library, X } from 'lucide-react'
import { cancelTransfer, isRunning, useTransfer, type Phase } from './transfers'

const phases: Record<Phase, string> = {
  waiting: 'Подготовка',
  preload: 'Предзагрузка в TorrServe',
  download: 'Скачивание',
  local: 'Чтение с устройства',
  encode: 'Сборка MKV',
  saving: 'Сохранение',
  done: 'Готово',
  cancelled: 'Отменено',
  error: 'Загрузка остановлена',
}
const num = (n: number, digits = 1) => n.toLocaleString('ru-RU', { maximumFractionDigits: digits })
const size = (n: number) => (n >= 1073741824 ? num(n / 1073741824, 2) + ' ГБ' : num(n / 1048576) + ' МБ')

export function CollectionIcon() {
  const job = useTransfer()
  const [shown, show] = useState('')
  const running = isRunning(job)
  useEffect(() => {
    if (running && job) show(job.id)
    else if (shown) {
      const timer = setTimeout(() => show(''), 650)
      return () => clearTimeout(timer)
    }
  }, [job?.id, running, shown])
  if (!job || (!running && !(job.phase === 'done' && shown === job.id)))
    return <Library size={22} strokeWidth={2} />
  return (
    <span className="transfer-orbit" role="progressbar" aria-label="Загрузка" aria-valuenow={job.percent}>
      <Library size={16} strokeWidth={2.25} />
      <svg className="orbit" viewBox="0 0 34 34" fill="none" strokeWidth="2.5" aria-hidden="true">
        <circle cx="17" cy="17" r="15" stroke="currentColor" opacity=".21" />
        <circle
          cx="17"
          cy="17"
          r="15"
          pathLength="100"
          stroke="currentColor"
          strokeLinecap="round"
          strokeDasharray="100"
          strokeDashoffset={100 - job.percent}
        />
      </svg>
    </span>
  )
}

export function Downloads() {
  const job = useTransfer()
  const [stopped, setStopped] = useState('')
  if (!job)
    return (
      <section className="empty unavailable">
        <div className="status-icon">
          <ArrowDownToLine />
        </div>
        <h2>Пока нет загрузок</h2>
        <p>Выберите «Скачать на устройство» в альбоме. Ход загрузки и скорость появятся здесь.</p>
      </section>
    )
  const active = isRunning(job)
  const copying = job.phase === 'download' || job.phase === 'local'
  const pending = stopped === job.id
  const Icon = active
    ? job.phase === 'encode'
      ? AudioLines
      : ArrowDownToLine
    : job.phase === 'done'
      ? Check
      : job.phase === 'error'
        ? CircleAlert
        : X
  return (
    <section className="transfer-panel" aria-label="Загрузки">
      <div className="transfer-heading">
        <span className="transfer-symbol">
          <Icon size={22} />
        </span>
        <div>
          <small>
            {job.mkv ? 'MKV · PCM 5.1' : 'Оригинал'}
            {job.count > 1 && ' · ' + (job.index + 1) + ' из ' + job.count}
          </small>
          <h2>{job.title}</h2>
        </div>
      </div>
      {job.count > 1 && <p className="truncate">{job.name}</p>}
      <div className="transfer-stat">
        <b>{pending && active ? 'Отмена…' : phases[job.phase]}</b>
        <strong>{num(job.percent)}%</strong>
      </div>
      <div
        role="progressbar"
        aria-label="Общий прогресс"
        aria-valuenow={job.percent}
        className="transfer-bar"
      >
        <i style={{ transform: 'scaleX(' + job.percent / 100 + ')' }} />
      </div>
      {active && (
        <div className="transfer-detail">
          <span>
            {size(job.bytes)} из {size(job.size)}
          </span>
          <b>
            {copying
              ? num(job.speed / 1048576, 2) + ' МБ/с'
              : job.phase === 'encode'
                ? 'PCM 24 бит'
                : job.phase === 'preload'
                  ? 'Ожидание данных'
                  : null}
          </b>
        </div>
      )}
      {job.message && <p role="alert">{job.message}</p>}
      {!active && job.saved.length > 0 && (
        <p>
          Сохранено файлов · {job.saved.length} из {job.count}
        </p>
      )}
      {!active && job.fetchMs != null && job.fetchMs > 0 && (
        <p>
          Получение · {num(job.fetchMs / 1000, 2)} с
          {job.mkv && !!job.encodeMs && '　Сборка · ' + num(job.encodeMs / 1000, 2) + ' с'}
        </p>
      )}
      <div className="transfer-bottom">
        <span>
          <Folder size={16} />
          {job.mkv ? 'Download/Volna' : 'Music/Volna'}
        </span>
        {active && (
          <button
            disabled={pending}
            className="pill"
            onClick={() => {
              setStopped(job.id)
              void cancelTransfer(job.id)
            }}
          >
            <X size={15} />
            Отменить
          </button>
        )}
      </div>
    </section>
  )
}
