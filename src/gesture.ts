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
export function attachBack(back: () => void, previous: () => HTMLElement | undefined) {
  let layer: HTMLElement | null = null,
    under: HTMLElement | undefined
  function clear() {
    if (layer) {
      layer.classList.remove('drag-back')
      for (const k of ['transform', 'transform-origin', 'border-radius', 'transition'])
        layer.style.removeProperty(k)
    }
    under?.remove()
    under = undefined
    layer = null
  }
  function gesture(e: Event) {
    const { action, progress, edge } = (e as CustomEvent<{ action: string; progress: number; edge: number }>)
      .detail
    if (action === 'commit') {
      clear()
      back()
      return
    }
    if (action === 'cancel') {
      if (!layer) return
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
        clear()
        return
      }
      const node = layer
      node.style.transition = 'transform .2s ease-out, border-radius .2s ease-out'
      node.style.transform = 'none'
      node.style.borderRadius = '0'
      const old = under
      setTimeout(() => {
        if (node === layer && old === under && node.style.transform === 'none') clear()
      }, 205)
      return
    }
    if (action === 'start') {
      clear()
      if (
        document.querySelector('[data-dismiss],.menu') ||
        matchMedia('(prefers-reduced-motion: reduce)').matches
      )
        return
      layer = document.querySelector<HTMLElement>('.full-player')
      if (!layer) {
        under = previous()
        layer = document.querySelector<HTMLElement>('.surface')
        if (!under || !layer) {
          clear()
          return
        }
        layer.before(under)
      }
      layer.classList.add('drag-back')
      layer.style.transition = 'none'
      layer.style.transformOrigin =
        'center ' + ((layer.classList.contains('full-player') ? 0 : window.scrollY) + innerHeight / 2) + 'px'
    }
    if (!layer) return
    const t = Math.min(1, Math.max(0, progress))
    layer.style.transform =
      'translate3d(' + (edge === 1 ? -1 : 1) * t * innerWidth * 0.22 + 'px,0,0) scale(' + (1 - 0.12 * t) + ')'
    layer.style.borderRadius = t * 38 + 'px'
  }
  window.addEventListener('volnaBack', gesture)
  return () => {
    clear()
    window.removeEventListener('volnaBack', gesture)
  }
}
