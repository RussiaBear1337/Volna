import { flushSync } from 'react-dom'
import { service } from './bridge'
import { native } from './http'
import type { PointerEvent } from 'react'

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function touchFeedback(event: PointerEvent) {
  if (!native || event.pointerType !== 'touch' || !(event.target instanceof Element)) return
  if (event.target.closest('button:not(:disabled):not(.outside)')) void service.tap().catch(() => {})
}

let active: ViewTransition | undefined
export function albumTransition(from: string, to: string, update: () => void, scrollY = 0) {
  const change = () => {
    flushSync(update)
    window.scrollTo(0, scrollY)
  }
  if (!document.startViewTransition || reducedMotion()) return change()
  if (active) {
    active.skipTransition()
    active = undefined
    document.querySelectorAll('[data-morph]').forEach((node) => node.removeAttribute('data-morph'))
  }
  const old = document.querySelector(from)
  old?.setAttribute('data-morph', '')
  let next: Element | null = null
  const transition = document.startViewTransition(() => {
    change()
    // Capture the final layout. Otherwise the page would fade in twice after a shared transition.
    const animations = document.querySelector('.stage')?.getAnimations({ subtree: true }) ?? []
    for (const animation of animations) {
      if (animation instanceof CSSAnimation && ['page-in', 'lift-in'].includes(animation.animationName))
        animation.finish()
    }
    next = document.querySelector(to)
    next?.setAttribute('data-morph', '')
  })
  active = transition
  void transition.finished.finally(() => {
    if (active !== transition) return
    old?.removeAttribute('data-morph')
    next?.removeAttribute('data-morph')
    active = undefined
  })
}
export const detailArt = '.album-info > img'
export const cardArt = (id: string) => '[data-release="' + CSS.escape(id) + '"] .cover img'
export const discArt = (index: number) => '[data-disc="' + index + '"] img'
