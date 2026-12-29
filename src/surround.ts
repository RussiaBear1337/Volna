import type { Quality, Release } from './catalog'
import { codecTag, codecList } from './quality'

export const queries = [
  'Dolby Atmos',
  'Atmos m4a',
  'TrueHD Atmos',
  'Blu-ray Audio',
  'Pure Audio Atmos',
  'SACD 5.1',
  'DTS-HD 5.1',
  'EAC3 JOC',
]
export type Profile = 'joc' | 'truehd-atmos' | 'dts-ma' | 'truehd' | 'dts' | 'eac3' | 'other'
export type Caution = 'mix' | 'low' | 'stereo'
export const warnings = {
  mix: '⚠️ Бинауральное стерео / Апмикс (не 5.1)',
  low: '⚠️ Вероятно фейк 5.1 (низкий битрейт)',
  stereo: '⚠️ В файле меньше 3 каналов',
}
export function mixFlag(raw: string): Caution | undefined {
  return /\b(?:headphones?|binaural|spatial[ .-]*stereo|up[ .-]*mix(?:ed|es)?|ai[ .-]*5[.,]1|fake)\b/i.test(
    raw.replaceAll('_', ' '),
  )
    ? 'mix'
    : undefined
}
export function audioTags(raw: string) {
  const s = raw.replaceAll('_', ' ')
  return [
    /\batmos\b/i.test(s) && 'Dolby Atmos',
    /\btrue[ .-]?hd\b/i.test(s) && 'TrueHD',
    /(?:\be[ .-]?ac[ .-]?3\b|\bdd\+|\bdolby digital plus\b)/i.test(s) && 'EAC3',
    /\b5[.,]1(?:ch)?\b/i.test(s) && '5.1 CH',
    /\b7[.,]1(?:ch)?\b/i.test(s) && '7.1 CH',
    /\b(?:quad(?:raphonic)?|4[.,]0(?:ch)?)\b/i.test(s) && 'Quad',
    /\bdts[ .-]?hd[ .-]?(?:ma|master audio)\b/i.test(s)
      ? 'DTS-HD MA'
      : /\bdts[ .-]?hd\b/i.test(s)
        ? 'DTS-HD'
        : /\bdts\b/i.test(s) && 'DTS',
    /\bsacd\b/i.test(s) && 'SACD',
    /\bmlp\b/i.test(s) && 'MLP',
    /\bsurround\b/i.test(s) && 'Surround',
    /\bjoc\b/i.test(s) && 'JOC',
    /\bblu[ .-]?ray[ .-]+audio\b/i.test(s) && 'Blu-ray Audio',
  ].filter((x): x is string => !!x)
}
const spatialMarkers = new Set([
  'Dolby Atmos',
  '5.1 CH',
  '7.1 CH',
  'TrueHD',
  'EAC3',
  'DTS',
  'DTS-HD',
  'DTS-HD MA',
  'SACD',
  'Surround',
  'Blu-ray Audio',
  'Quad',
])
export function hasSpatialTag(tags?: string[]) {
  return tags?.some((tag) => spatialMarkers.has(tag)) ?? false
}
export function profileFor(codec: string, profile: string): Profile {
  const c = codecTag(codec)
  if (c === 'TrueHD') return /atmos/i.test(profile) ? 'truehd-atmos' : 'truehd'
  if (c === 'EAC3') return /joc|atmos/i.test(profile) ? 'joc' : 'eac3'
  if (c.startsWith('DTS')) return /master audio|hd[ .-]*ma\b/i.test(profile) ? 'dts-ma' : 'dts'
  return 'other'
}
// ETSI TS 102 366, EC3SpecificBox. Check the JOC extension after all independent substreams.
export function ec3Box(data: Uint8Array): Partial<Quality> | undefined {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  for (let i = 4; i + 9 <= data.length; i++) {
    if (view.getUint32(i) !== 0x64656333) continue
    const size = view.getUint32(i - 4)
    const end = i - 4 + size
    if (size < 13 || end > data.length) continue
    const kbps = view.getUint16(i + 4) >>> 3
    const n = (data[i + 5] & 7) + 1
    let pos = i + 6
    for (let j = 0; j < n && pos + 3 <= end; j++) pos += (data[pos + 2] >> 1) & 15 ? 4 : 3
    if (pos > end || pos < i + 6 + n * 3 || !kbps) continue
    const joc = pos + 2 <= end && (data[pos] & 1) !== 0 && data[pos + 1] > 0
    return { codec: 'EAC3', profile: joc ? 'joc' : 'eac3', kbps, reported: false }
  }
}
export function caution(q: Quality): Caution | undefined {
  if (q.caution) return q.caution
  if (!q.tags?.some((t) => ['5.1 CH', '7.1 CH', 'Quad', 'Dolby Atmos', 'JOC', 'Surround'].includes(t))) return
  const codec = codecTag(q.codec)
  if (q.reported === false && q.kbps && q.kbps > 0) {
    if (['AAC', 'M4A'].includes(codec) && q.kbps < 450) return 'low'
    if (['FLAC', 'WAV', 'AIFF'].includes(codec) && q.kbps < 1400) return 'low'
  }
  if (q.channels && q.channels <= 2 && q.profile !== 'joc' && q.profile !== 'truehd-atmos') return 'stereo'
}
export function releaseCaution(r: Release) {
  return (
    r.caution ||
    mixFlag(r.title) ||
    r.albums
      .flatMap((a) => a.tracks)
      .map(caution)
      .find(Boolean) ||
    caution(r)
  )
}
export function soundBadge(q: Quality, raw = '') {
  const has = (tag: string) => q.tags?.includes(tag)
  const measured =
    q.profile ||
    (q.channels &&
    q.reported === false &&
    ['FLAC', 'WAV', 'AIFF', 'AAC', 'ALAC', 'MP3'].includes(codecTag(q.codec))
      ? 'other'
      : undefined)
  const bad = mixFlag(raw) || caution(q)
  if (bad) return { tone: 'warning', label: warnings[bad] }
  const claim = has('Dolby Atmos') || has('JOC')
  const web =
    q.profile === 'joc' ||
    (!measured &&
      claim &&
      !has('TrueHD') &&
      /\b(?:m4a|mp4|web|apple|e-?ac-?3|joc|768)\b/i.test(raw.replaceAll('_', ' ')))
  const rate = q.kbps ? Math.round(q.kbps) : undefined
  const rate768 = rate === 768 || (!rate && /\b768\b/.test(raw))
  const claimed = measured ? '' : 'Заявлено · '
  // Do not infer the studio profile from the bitrate. Even TrueHD can carry plain channel-based audio.
  const studioClaim = !measured && (!rate || rate >= 2500)
  if (q.profile === 'dts-ma' || (studioClaim && has('DTS-HD MA')))
    return { tone: 'studio', label: claimed + 'DTS-HD MA • Lossless' }
  if (q.profile === 'truehd-atmos' || (studioClaim && claim && (has('TrueHD') || has('MLP'))))
    return { tone: 'studio', label: claimed + 'Atmos • TrueHD (Blu-ray Lossless)' }
  if (web)
    return {
      tone: 'web',
      label:
        claimed +
        (rate768 && /\bm4a\b/i.test(raw.replaceAll('_', ' '))
          ? 'Atmos • Apple/WEB (M4A 768)'
          : 'Atmos • WEB (E-AC-3 JOC)'),
    }
  if (!measured && claim) return { tone: 'web', label: 'Заявлено · Dolby Atmos' }
  if (measured === 'truehd') return { tone: 'studio', label: 'TrueHD • Lossless' }
  if (!measured && has('TrueHD') && studioClaim)
    return { tone: 'studio', label: 'Заявлено · TrueHD • Lossless' }
  if (q.channels === 6 || q.channels === 4 || (!q.channels && (has('5.1 CH') || has('Quad')))) {
    const ch = q.channels === 4 || (!q.channels && has('Quad')) ? 'Quad' : '5.1'
    return {
      tone: 'classic',
      label:
        (q.channels ? '' : 'Заявлено · ') +
        (ch === '5.1' ? '5.1 CH' : ch) +
        ' • ' +
        (has('SACD') ? 'SACD' : has('DTS-HD') ? 'DTS-HD' : q.codec ? codecTag(q.codec) : 'Surround'),
    }
  }
  if (q.channels === 8 || (!q.channels && has('7.1 CH')))
    return { tone: 'classic', label: (q.channels ? '' : 'Заявлено · ') + '7.1 CH' }
  const format = q.tags?.find(
    (t) => spatialMarkers.has(t) && !['Dolby Atmos', '5.1 CH', '7.1 CH', 'Quad'].includes(t),
  )
  if (format && !measured) return { tone: 'classic', label: claimed + format }
  if (q.profile === 'dts' || q.profile === 'eac3') return { tone: 'classic', label: codecTag(q.codec) }
}
export function releaseQuality(r: Release): Quality {
  const tracks = r.albums.flatMap((a) => a.tracks)
  const best =
    tracks.find((t) => t.profile === 'joc' || t.profile === 'truehd-atmos' || t.profile === 'dts-ma') ||
    tracks.find((t) => t.channels || t.profile)
  return {
    ...(best || r),
    tags: [...new Set([...(r.tags || []), ...(best?.tags || [])])],
    caution: releaseCaution(r),
  }
}
export function compactTags(r: Release, badge?: string) {
  const covered = (badge || '').toUpperCase()
  const warning = badge?.startsWith('⚠')
  const measured = r.albums.flatMap((a) => a.tracks).some((t) => t.profile || t.channels)
  return [
    ...new Set(
      [...(r.tags || []), ...codecList(r.codec || '').split(' / '), r.source].filter(
        (v): v is string => !!v && v !== '—',
      ),
    ),
  ].filter((v) => {
    if ((warning || measured) && ['Dolby Atmos', 'JOC', '5.1 CH', '7.1 CH', 'Quad', 'Surround'].includes(v))
      return false
    const text = v.toUpperCase()
    if (covered.includes(text.replace(' CH', '')) || (badge && ['Dolby Atmos', 'JOC'].includes(v)))
      return false
    if (
      (v === 'DTS' || v === 'DTS-HD') &&
      r.tags?.some((t) => t.startsWith(v + '-') || t.startsWith(v + ' '))
    )
      return false
    return true
  })
}
export function qualityName(info: Quality) {
  const tags = info.tags || []
  const surround =
    info.channels === 6
      ? '5.1'
      : info.channels === 8
        ? '7.1'
        : info.channels === 4
          ? 'Quad'
          : info.channels
            ? ''
            : tags.includes('5.1 CH')
              ? '5.1'
              : tags.includes('7.1 CH')
                ? '7.1'
                : ''
  const codec =
    info.profile === 'dts-ma'
      ? 'DTS-HD MA'
      : !info.profile && tags.includes('TrueHD')
        ? 'TrueHD'
        : !info.profile && tags.includes('DTS-HD')
          ? 'DTS-HD'
          : codecTag(info.codec)
  const atmos = info.profile
    ? ['joc', 'truehd-atmos'].includes(info.profile)
    : tags.includes('Dolby Atmos') && !info.channels
  return [codec, atmos && !caution(info) ? 'Atmos' : '', surround, tags.includes('SACD') ? 'SACD' : '']
    .filter(Boolean)
    .join(' ')
}
export function swarm(value: unknown) {
  const n = Number(value)
  return Number.isSafeInteger(n) && n >= 0 && n <= 100000 ? n : 0
}
export function bySeeds<T extends { size: number; seeds: number }>(a: T, b: T) {
  return Number(b.size > 0) - Number(a.size > 0) || swarm(b.seeds) - swarm(a.seeds)
}
