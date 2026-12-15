import { useEffect, useState, type RefObject } from 'react'
import { hoverScript } from './hover.ts'
import { isHighlight, type BrowserHighlight } from './types.ts'

interface Guest extends HTMLElement {
  getZoomFactor?(): number
  executeJavaScript(code: string): Promise<unknown>
}

/** Keep at most one guest probe in flight. Coalesce pointer positions, but
 * accumulate wheel deltas so a slow page never loses the user's scrolling. */
export function useHover(
  overlayRef: RefObject<HTMLDivElement>, guest: Guest | undefined, picking: boolean,
): BrowserHighlight | null {
  const [hover, setHover] = useState<BrowserHighlight | null>(null)
  useEffect(() => {
    const overlay = overlayRef.current
    if (!overlay || !guest || !picking) return
    let frame = 0
    let pending = false
    let point: { x: number; y: number } | undefined
    let dx = 0
    let dy = 0
    let epoch = 0

    const run = async (): Promise<void> => {
      frame = 0
      if (!point) return
      const current = epoch
      pending = true
      const { x, y } = point
      point = undefined
      try {
        const zoom = guest.getZoomFactor?.() ?? 1
        const box = guest.getBoundingClientRect()
        const script = hoverScript((x - box.left) / zoom, (y - box.top) / zoom, dx / zoom, dy / zoom)
        dx = dy = 0
        const result = await guest.executeJavaScript(script)
        if (epoch === current) {
          const next = isHighlight(result) ? result : null
          setHover(previous => {
            if (!previous || !next || previous.selector !== next.selector) return next
            const a = previous.rect
            const b = next.rect
            return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height ? previous : next
          })
        }
      } catch {
        if (epoch === current) setHover(null)
      } finally {
        pending = false
        if (point) frame = requestAnimationFrame(run)
      }
    }
    const move = (event: MouseEvent): void => {
      point = { x: event.clientX, y: event.clientY }
      if (!frame && !pending) frame = requestAnimationFrame(run)
    }
    const wheel = (event: WheelEvent): void => {
      if (event.ctrlKey || event.metaKey) return
      event.preventDefault()
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? overlay.clientHeight : 1
      dx += event.deltaX * scale
      dy += event.deltaY * scale
      move(event)
    }
    const leave = (): void => {
      epoch++
      point = undefined
      dx = dy = 0
      cancelAnimationFrame(frame)
      frame = 0
      setHover(null)
    }
    overlay.addEventListener('mousemove', move)
    overlay.addEventListener('wheel', wheel, { passive: false })
    overlay.addEventListener('mouseleave', leave)
    return () => {
      leave()
      overlay.removeEventListener('mousemove', move)
      overlay.removeEventListener('wheel', wheel)
      overlay.removeEventListener('mouseleave', leave)
    }
  }, [guest, overlayRef, picking])
  return hover
}
