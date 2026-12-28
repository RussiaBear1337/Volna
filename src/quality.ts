export function codecTag(value?: string, fallback?: string): string {
  const codec = (value || '').trim().toUpperCase()
  if (/E-?AC-?3|EC-3|EAC3|DD\+/.test(codec)) return 'EAC3'
  if (/TRUE[ .-]?HD|^TRHD/.test(codec)) return 'TrueHD'
  if (/DTS[ .-]?HD/.test(codec)) return 'DTS-HD'
  if (/DTS/.test(codec)) return 'DTS'
  if (/FLAC|FREE\s+[LK]OSSLESS/.test(codec)) return 'FLAC'
  if (/ALAC|APPLE LOSSLESS/.test(codec)) return 'ALAC'
  if (/MP3|MPGA|MPEG.*LAYER\s*(3|III)/.test(codec)) return 'MP3'
  if (/DSD|DFF|DSF|DIRECT STREAM DIGITAL/.test(codec)) return 'DSD'
  if (/AAC|MP4A|ADVANCED AUDIO CODING/.test(codec)) return 'AAC'
  if (/OPUS/.test(codec)) return 'OPUS'
  if (/VORBIS|OGG/.test(codec)) return 'OGG'
  if (/WAVPACK|^WV\b/.test(codec)) return 'WV'
  if (/AIFF/.test(codec)) return 'AIFF'
  if (/\bAPE\b|MONKEY/.test(codec)) return 'APE'
  if (/WAV|ARAW|PCM|^[SF](16|24|32)/.test(codec)) return fallback === 'AIFF' ? 'AIFF' : 'WAV'
  if (fallback && fallback !== codec) return codecTag(fallback)
  return /^[A-Z0-9]{2,5}$/.test(codec) ? codec : '—'
}

export function codecList(value: string) {
  return [...new Set(value.split(' / ').map((item) => codecTag(item)))].join(' / ')
}
