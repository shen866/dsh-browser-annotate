/** Runs in the guest. Hover never reads page text or writes an anchor. */
function probe(x: number, y: number, dx: number, dy: number): unknown {
  let element = document.elementFromPoint(x, y)
  if (dx || dy) {
    // Scroll the nearest pane that can move in the requested direction.
    // Re-test the point afterwards, even if the pointer hasn't moved.
    let node = element
    while (node && node !== document.scrollingElement) {
      const style = getComputedStyle(node)
      const left = node.scrollLeft
      const top = node.scrollTop
      const canScroll = /^(auto|scroll|overlay)$/
      const horizontal = canScroll.test(style.overflowX) && node.scrollWidth > node.clientWidth
      const vertical = canScroll.test(style.overflowY) && node.scrollHeight > node.clientHeight
      if (horizontal || vertical) {
        node.scrollBy({ left: horizontal ? dx : 0, top: vertical ? dy : 0, behavior: 'instant' })
        if (node.scrollLeft !== left || node.scrollTop !== top) break
        if ((dy && vertical && style.overscrollBehaviorY !== 'auto')
          || (dx && horizontal && style.overscrollBehaviorX !== 'auto')) break
      }
      node = node.parentElement
    }
    if (!node || node === document.scrollingElement) window.scrollBy({ left: dx, top: dy, behavior: 'instant' })
    element = document.elementFromPoint(x, y)
  }
  if (!element) return null
  const tag = element.localName
  const classes = (element.getAttribute('class') ?? '').trim().split(/\s+/, 3).filter(Boolean)
  const selector = element.id ? '#' + CSS.escape(element.id) : [tag, ...classes.map(c => CSS.escape(c))].join('.')
  const box = element.getBoundingClientRect()
  return { selector: selector.slice(0, 128), rect: { x: box.x, y: box.y, width: box.width, height: box.height } }
}

export function hoverScript(x: number, y: number, dx = 0, dy = 0): string {
  return `(${probe.toString()})(...${JSON.stringify([x, y, dx, dy])})`
}
