export function comparable(text: string) {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\d]/gu, '')
}

const tech =
  /(?:^|[\s,./–—-])(?:(?:dolby[ .-]?)?atmos|apple music|(?:blu[ .-]?ray|pure)[ .-]?audio|e[ .-]?ac-?3|joc|true[ .-]?hd|dts(?:[ .-]hd)?(?:[ .-]ma)?|aiff?|mka|mkv|mp4|quad(?:raphonic)?|binaural|up[ .-]?mix|headphones?|spatial stereo|ai 5[.,]1|fake|surround|sacd|[57][.,]1(?:ch)?|mlp|web(?:-dl|-?rip)?|cd[ -]?rip|vinyl[ -]?rip|flac|mp3|alac|wav(?:pack)?|m4a|ape|aac|ogg|opus|dsd\d*|lossless|tracks|потреково|discography|дискография|(?:16|24|32)\s*(?:-?\s*(?:bit|бит)|[/-]\s*\d+)|\d{2,4}(?:[.,]\d+)?\s*(?:k(?:hz|bps|bit|b\/s)?|кбит|кгц))(?=$|[^\p{L}\d]).*$/iu
// Strip one prefix at a time so that a leading quality tag never eats the album.
const prefix =
  /^(?:(?:(?:19|20)\d{2}|(?:dolby[ .-]?)?atmos|true[ .-]?hd|(?:blu[ .-]?ray|pure)[ .-]?audio|apple music|e[ .-]?ac-?3|joc|dts(?:[ .-]hd)?(?:[ .-]ma)?|5[.,]1(?:ch)?|7[.,]1(?:ch)?|mlp|aiff?|flac|sacd|surround|(?:16|24|32)[ -]?bit|\d{2,3}(?:[.,]\d)?\s*khz)[\s,.:–—-]+)+(?=\S)/i
const leadingTrack = /^(?:\d{1,2}[-.])?(\d{1,3})(?:\s*[.)_-]\s*|\s+)/
function base(raw: string) {
  return raw
    .replaceAll('_', ' ')
    .replace(/\[[^\]]*]|\{[^}]*}/g, ' ')
    .replace(/\(([^)]*)\)/g, (_, label: string) =>
      tech.test(label) || /^(?:19|20)\d{2}$/.test(label.trim()) ? ' ' : ' ' + label + ' ',
    )
    .replace(/\s+/g, ' ')
    .trim()
}

export function trimCut(raw: string) {
  const text = raw.trim()
  if (!/(?:\.{3,}|…)$/.test(text)) return text
  const head = text.replace(/(?:\.{3,}|…)$/, '')
  if (/(?:\d+\s*k|[ -])$/i.test(head)) return head.trim()
  return head.replace(/\s+\S+$/, '').trim()
}

// Release groups usually follow a separate dash, unlike a hyphen in a real title.
const ripper = /\s*[-–—]\s*(?:Sc4r3cr0w|JWR|FLAC|YIFY|YTS|RARBG|PMEDIA|TGx|QxR)\s*$/i
function withoutGroup(text: string) {
  return text
    .replace(ripper, '')
    .replace(/\s+[-–—]\s+(?=[a-zA-Z0-9]{5,22}$)(?=\S*[a-zA-Z])(?=\S*\d)[a-zA-Z0-9]+$/, '')
}

export function cleanTerm(raw: string) {
  const text = withoutGroup(trimCut(base(raw)).replace(prefix, ''))
  const stripped = text
    .replace(/^(?:0\d{1,2}\s+|\d{1,3}\s*[.)_-]\s*)/, '')
    .replace(/^(?:19|20)\d{2}\s*[-–—. ]+\s*(?=\S)/, '')
    .replace(tech, '')
    .replace(/[\s.\-–—,]+$/g, '')
    .replace(/(?<=\S)\s+(?:19|20)\d\d$/, '')
    .replace(/(?<=\S)\s+(?:44[.,]1|88(?:[.,]2)?|96|176[.,]4|192|320|384|448|640|768)$/, '')
    .replace(/^[\s.\-–—,]+|[\s.\-–—,]+$/g, '')
    .trim()
  return withoutGroup(stripped) || text
}

export function stripArtist(raw: string, artist: string) {
  if (!artist) return raw
  const parts = raw.split(/\s+[–—-]\s+/)
  if (parts.length > 1 && comparable(parts[0]) === comparable(artist)) return parts.slice(1).join(' - ')
  const prefix = raw.slice(0, artist.length)
  const tail = raw.slice(artist.length)
  return comparable(prefix) === comparable(artist) && /^\s*[-–—:]\s*\S/.test(tail)
    ? tail.replace(/^\s*[-–—:]\s*/, '')
    : raw
}

export function releaseName(raw: string) {
  const text = base(raw.replace(/(\p{L})\.(?=\p{L})/gu, '$1 ').replace(/\.-\./g, ' - ')).replace(
    /^(?:19|20)\d{2}\s*[-–—. ]+\s*(?=\S)/,
    '',
  )
  const [first, ...rest] = withoutGroup(text)
    .replace(/^0\d\s+[-–—]\s+/, '')
    .split(/\s+[–—-]\s+/)
  if (rest.length && /^(?:discography|дискография)(?:\s|$)/i.test(cleanTerm(rest[0])))
    return { artist: cleanTerm(first), name: 'Дискография' }
  if (!rest.length && /\s(?:discography|дискография)/i.test(first))
    return { artist: cleanTerm(first), name: 'Дискография' }
  const artist = rest.length ? cleanTerm(first) : ''
  const album = cleanTerm(rest.join(' - ') || first)
  return { artist, name: stripArtist(album, artist) || text || raw }
}

export function trackName(raw: string, artist: string) {
  const stem = base(
    raw.replace(
      /\.(flac|mp3|alac|m4a|aiff?|ape|aac|ogg|opus|dsf|dff|wav|wv|mka|mkv|mp4|ec3|eac3|mlp|thd|truehd|dts|dtshd)$/i,
      '',
    ),
  )
  const name = stripArtist(stem.replace(leadingTrack, ''), artist).replace(tech, '').trim()
  return name || stem || raw
}
export function trackNumber(file: string) {
  return Number(file.match(leadingTrack)?.[1]) || undefined
}

export type Recording = { name: string; number: number; disc: number }
export function matchTracks(files: { name: string; file: string }[], songs: Recording[], disc = 1) {
  const choices = songs.filter((s) => s.disc === disc)
  const full = choices.length === files.length && files.every((t, i) => trackNumber(t.file) === i + 1)
  for (const t of files) {
    const value = comparable(t.name)
    const exact = choices.find((song) => comparable(song.name) === value)
    const numbered = choices.find((song) => song.number === trackNumber(t.file))
    if (exact) t.name = exact.name
    else if (numbered && full) {
      const label = comparable(numbered.name)
      // Only trust the track number for a complete ordered disc and a partial or empty title.
      if (
        /^(?:track|трек)?\d{1,3}$/.test(value) ||
        /\.{3}|…/.test(t.file) ||
        (value.length >= 4 && label.startsWith(value))
      )
        t.name = numbered.name
    }
  }
}
