// Keep a frozen, inert copy off the live page. No second instance of React, network calls or audio.
export function snapshot() {
  const current = document.querySelector<HTMLElement>('.surface')
  if (!current) return
  const copy = current.cloneNode(true) as HTMLElement
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  copy.className = 'previous-page'
  copy.querySelectorAll('[data-morph]').forEach((n) => n.removeAttribute('data-morph'))
  copy.style.top = -scrollY + 'px'
  return copy
}
export function attachBack(back: (slid: boolean) => void, previous: () => HTMLElement | undefined) {
  let layer: HTMLElement | null = null,
    under: HTMLElement | undefined,
    shade: HTMLElement | undefined
  let frame = 0,
    progress = 0,
    settling = false
  let timer = 0
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches
  function clear() {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    frame = 0
    settling = false
    if (layer) {
      layer.classList.remove('drag-back')
      for (const key of ['transition', 'transform', '--back-bottom']) layer.style.removeProperty(key)
    }
    under?.remove()
    shade?.remove()
    shade = under = undefined
    layer = null
  }
  function draw() {
    frame = 0
    if (!layer || !shade) return
    layer.style.transform = 'translate3d(' + progress * 100 + '%,0,0)'
    shade.style.opacity = String(0.26 * (1 - progress))
  }
  function start() {
    clear()
    if (reduced() || document.querySelector('[data-dismiss],.menu,.full-player.closing')) return
    layer = document.querySelector<HTMLElement>('.full-player')
    if (!layer) {
      under = previous()
      layer = document.querySelector<HTMLElement>('.surface')
      if (!under || !layer) return clear()
      layer.before(under)
      layer.style.setProperty('--back-bottom', window.scrollY + innerHeight + 'px')
    }
    // Complete a still-running entry animation once; changing transform must not replay it.
    for (const animation of layer.getAnimations({ subtree: true })) {
      if (
        animation instanceof CSSAnimation &&
        ['sheet-up', 'page-in', 'lift-in'].includes(animation.animationName)
      )
        animation.finish()
    }
    shade = document.createElement('div')
    shade.className = 'back-shade'
    layer.before(shade)
    layer.classList.add('drag-back')
    layer.style.transition = 'none'
    progress = 0
    draw()
  }
  function settle(commit: boolean) {
    if (settling) return
    if (!layer && commit) start()
    if (!layer || !shade) {
      if (commit) back(false)
      return
    }
    settling = true
    cancelAnimationFrame(frame)
    draw()
    const duration = reduced() ? 0 : Math.round(115 + 115 * (commit ? 1 - progress : progress))
    const timing = duration + 'ms cubic-bezier(.22,1,.36,1)'
    // Flush once at release, never force layout during progress events.
    void layer.offsetWidth
    layer.style.transition = 'transform ' + timing
    shade.style.transition = 'opacity ' + timing
    progress = commit ? 1 : 0
    draw()
    timer = window.setTimeout(() => {
      if (commit) back(true)
      clear()
    }, duration + 16)
  }
  function gesture(e: Event) {
    const detail = (e as CustomEvent<{ action: string; progress: number }>).detail
    if (detail.action === 'commit') return settle(true)
    if (detail.action === 'cancel') return settle(false)
    if (detail.action === 'start' && !settling) start()
    if (!layer || settling) return
    progress = Math.max(0, Math.min(1, detail.progress || 0)) * 0.92
    if (!frame) frame = requestAnimationFrame(draw)
  }
  window.addEventListener('volnaBack', gesture)
  return () => {
    clear()
    window.removeEventListener('volnaBack', gesture)
  }
}
