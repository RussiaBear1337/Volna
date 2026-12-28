import { preference, savePreference } from './storage'
import { useState, useEffect, type CSSProperties, type ReactNode } from 'react'
import { Check, Grid2X2, List, Palette, Pipette, RotateCcw, Sparkles } from 'lucide-react'

const presets = [
  ['Бирюзовый', '#5becd7'],
  ['Фиолетовый One UI', '#ae8cff'],
  ['Неоновый синий', '#408bff'],
  ['Изумрудный', '#24d596'],
  ['Коралловый', '#ff806e'],
  ['Золотой', '#f5c655'],
]
export type Appearance = {
  mode: 'dynamic' | 'static'
  accent: string
  surface: 'glass' | 'oled' | 'graphite'
  blur: number
  opacity: number
  layout: 'grid' | 'compact'
}
const defaults: Appearance = {
  mode: 'dynamic',
  accent: presets[0][1],
  surface: 'glass',
  blur: 20,
  opacity: 88,
  layout: 'grid',
}
function restore(): Appearance {
  try {
    const data = preference<Partial<Appearance>>('appearance', {}) as Appearance
    return {
      mode: data.mode === 'static' ? 'static' : 'dynamic',
      accent: /^#[0-9a-f]{6}$/i.test(data.accent) ? data.accent : defaults.accent,
      surface: ['graphite', 'oled'].includes(data.surface) ? data.surface : 'glass',
      layout: data.layout === 'compact' ? 'compact' : 'grid',
      blur: Number.isFinite(data.blur) ? Math.min(40, Math.max(0, data.blur)) : defaults.blur,
      opacity: Number.isFinite(data.opacity) ? Math.min(100, Math.max(55, data.opacity)) : defaults.opacity,
    }
  } catch {
    return defaults
  }
}
export function useAppearance() {
  const [values, set] = useState(restore)
  useEffect(() => {
    try {
      void savePreference('appearance', values).catch(() => {})
    } catch {
      /* Storage may be disabled. */
    }
  }, [values])
  const color = values.accent
  const luminance = [1, 3, 5].reduce((l, i, j) => {
    const x = parseInt(color.slice(i, i + 2), 16) / 255
    return l + [0.2126, 0.7152, 0.0722][j] * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
  }, 0)
  return {
    values,
    update: (patch: Partial<Appearance>) => set((prev) => ({ ...prev, ...patch })),
    style: {
      '--user-color': color,
      '--readable': luminance < 0.32 ? 'color-mix(in srgb, ' + color + ' 45%, white)' : color,
      '--ink': luminance > 0.179 ? '#050607' : '#fff',
      '--glass-blur': values.blur + 'px',
      '--glass-alpha': values.opacity + '%',
    } as CSSProperties,
  }
}
export function Segments<T extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string
  items: [T, ReactNode][]
  value: T
  onChange: (choice: T) => void
}) {
  return (
    <fieldset className="preference">
      <legend>{label}</legend>
      <div className="segmented">
        {items.map(([id, text]) => (
          <button type="button" key={id} aria-pressed={id === value} onClick={() => onChange(id)}>
            {text}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

export function AppearanceSettings({ appearance }: { appearance: ReturnType<typeof useAppearance> }) {
  const { values: v, update } = appearance
  function selectColor(accent: string) {
    update({ accent, mode: 'static' })
  }
  return (
    <section className="appearance">
      <div className="appearance-heading">
        <Palette size={20} />
        <h2>Кастомизация интерфейса</h2>
        <button type="button" aria-label="Сбросить оформление" onClick={() => update(defaults)}>
          <RotateCcw size={17} />
        </button>
      </div>
      <Segments
        label="Цветовая тема"
        value={v.mode}
        onChange={(mode) => update({ mode })}
        items={[
          [
            'dynamic',
            <>
              <Sparkles size={15} />
              Динамическая
            </>,
          ],
          ['static', 'Статичная'],
        ]}
      />
      <p className="preference-note">
        {v.mode === 'dynamic'
          ? 'Цвет меняется вместе с обложкой. Выбор акцента включит статичную тему.'
          : 'Выбранный цвет действует на всех экранах.'}
      </p>
      <fieldset className="preference">
        <legend>Акцентный цвет</legend>
        <div className="swatches">
          {presets.map(([label, hex]) => {
            const checked = v.mode === 'static' && v.accent === hex
            return (
              <button
                type="button"
                key={hex}
                style={{ background: hex }}
                aria-label={label}
                title={label}
                aria-pressed={checked}
                onClick={() => selectColor(hex)}
              >
                {checked && <Check size={17} strokeWidth={3} />}
              </button>
            )
          })}
          <div className="picker">
            <Pipette size={17} />
            <input
              aria-label="Свой акцентный цвет"
              type="color"
              value={v.accent}
              onChange={(event) => selectColor(event.target.value)}
            />
          </div>
        </div>
      </fieldset>
      <Segments
        label="Меню и карточки"
        value={v.surface}
        onChange={(surface) => update({ surface })}
        items={[
          ['glass', 'Стекло'],
          ['oled', 'OLED'],
          ['graphite', 'Графит'],
        ]}
      />
      {v.surface === 'glass' && (
        <div className="glass-controls">
          {(['opacity', 'blur'] as const).map((key) => {
            const isBlur = key === 'blur'
            const min = isBlur ? 0 : 55,
              max = isBlur ? 40 : 100
            return (
              <label key={key}>
                <span>
                  {isBlur ? 'Размытие' : 'Непрозрачность'}{' '}
                  <output>
                    {v[key]}
                    {isBlur ? ' px' : '%'}
                  </output>
                </span>
                <input
                  type="range"
                  min={min}
                  max={max}
                  value={v[key]}
                  aria-label={isBlur ? 'Размытие' : 'Непрозрачность'}
                  style={{ '--progress': (100 * (v[key] - min)) / (max - min) + '%' } as CSSProperties}
                  onChange={(event) => update({ [key]: Number(event.target.value) })}
                />
              </label>
            )
          })}
        </div>
      )}
      <Segments
        label="Вид раздач"
        value={v.layout}
        onChange={(layout) => update({ layout })}
        items={[
          [
            'grid',
            <>
              <Grid2X2 size={16} />
              Сетка
            </>,
          ],
          [
            'compact',
            <>
              <List size={17} />
              Компактный список
            </>,
          ],
        ]}
      />
    </section>
  )
}
