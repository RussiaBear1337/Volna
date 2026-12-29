import { service } from './bridge'
import { native } from './http'
import type { PointerEvent } from 'react'

export function touchFeedback(event: PointerEvent) {
  if (!native || event.pointerType !== 'touch' || !(event.target instanceof Element)) return
  if (event.target.closest('button:not(:disabled):not(.outside)')) void service.tap().catch(() => {})
}
