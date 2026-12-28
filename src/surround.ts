import type { Quality } from './catalog'
import { codecTag } from './quality'
export const queries = ['Atmos', '5.1', 'DTS', 'TrueHD', 'Surround', 'MLP']
export function audioTags(raw: string) {
  const s = raw.replaceAll('_', ' ')
  return [
    /\batmos\b/i.test(s) && 'Dolby Atmos',
    /\btrue[ .-]?hd\b/i.test(s) && 'TrueHD',
    /\b5[.,]1(?:ch)?\b/i.test(s) && '5.1 CH',
    /\b7[.,]1(?:ch)?\b/i.test(s) && '7.1 CH',
    /\bdts[ .-]?hd\b/i.test(s) ? 'DTS-HD' : /\bdts\b/i.test(s) && 'DTS',
    /\bsacd\b/i.test(s) && 'SACD',
    /\bmlp\b/i.test(s) && 'MLP',
    /\bsurround\b/i.test(s) && 'Surround',
  ].filter((x): x is string => !!x)
}
export function qualityName(info: Quality) {
  const tags = info.tags || []
  const surround =
    info.channels === 6
      ? '5.1'
      : info.channels === 8
        ? '7.1'
        : info.channels
          ? ''
          : tags.includes('5.1 CH')
            ? '5.1'
            : tags.includes('7.1 CH')
              ? '7.1'
              : ''
  const codec = tags.includes('TrueHD') ? 'TrueHD' : tags.includes('DTS-HD') ? 'DTS-HD' : codecTag(info.codec)
  return [codec, tags.includes('Dolby Atmos') ? 'Atmos' : '', surround, tags.includes('SACD') ? 'SACD' : '']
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
