/**
 * Guest-page probe executed through `<webview>.executeJavaScript`.
 *
 * Everything the probe needs lives inside the function body: the serialized
 * function text is sent to the guest verbatim, so it must not close over
 * bundle-local helpers.
 */

/** Read the deepest element at a guest viewport point and describe it for the host UI. */
function readAnnotatedElementAtPoint(x: number, y: number): unknown {
  const escapeIdent = (value: string): string => {
    const css = (globalThis as { CSS?: { escape?: (input: string) => string } }).CSS
    if (css !== undefined && typeof css.escape === 'function') return css.escape(value)
    return value.replace(/[^a-zA-Z0-9_-]/g, character => `\\${character}`)
  }
  const unique = (candidate: string): boolean => {
    try { return document.querySelectorAll(candidate).length === 1 } catch { return false }
  }
  const element = document.elementFromPoint(x, y)
  if (!(element instanceof Element)) return null

  let selector = ''
  if (element.id !== '') {
    const candidate = `#${escapeIdent(element.id)}`
    if (unique(candidate)) selector = candidate
  }
  if (selector === '') {
    const parts: string[] = []
    let node: Element | null = element
    for (let depth = 0; node !== null && depth < 6 && node !== document.documentElement; depth += 1) {
      const parent: Element | null = node.parentElement
      if (node.id !== '') {
        parts.unshift(`#${escapeIdent(node.id)}`)
      } else {
        let part = node.tagName.toLowerCase()
        const classValue = node.getAttribute('class') ?? ''
        const classes = classValue.trim().split(/\s+/).filter(Boolean).slice(0, 3)
        if (classes.length > 0) part += `.${classes.map(escapeIdent).join('.')}`
        if (parent !== null) {
          const siblings = Array.from(parent.children).filter((child: Element) => child.tagName === node?.tagName)
          if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`
        }
        parts.unshift(part)
      }
      node = parent
      const candidate = parts.join(' > ')
      selector = candidate
      if (unique(candidate)) break
    }
    if (selector === '') selector = element.localName
  }

  const xpathParts: string[] = []
  let cursor: Element | null = element
  while (cursor !== null && cursor.nodeType === 1) {
    let index = 1
    let sibling = cursor.previousElementSibling
    while (sibling !== null) {
      if (sibling.tagName === cursor.tagName) index += 1
      sibling = sibling.previousElementSibling
    }
    xpathParts.unshift(`${cursor.tagName.toLowerCase()}[${index}]`)
    cursor = cursor.parentElement
  }

  const box = element.getBoundingClientRect()
  const round = (value: number): number => Math.round(value * 100) / 100
  // Each pick owns its marker. Cleanup from a previous card cannot invalidate
  // a newer selection, even if both target the same node.
  const anchor = 'data-dsh-annotation-' + crypto.getRandomValues(new Uint32Array(3)).join('-')
  element.setAttribute(anchor, '')

  return {
    tag: element.tagName.toLowerCase(),
    selector,
    xpath: `/${xpathParts.join('/')}`,
    rect: {
      x: round(box.x),
      y: round(box.y),
      width: round(box.width),
      height: round(box.height),
    },
    anchor,
  }
}

/**
 * Render the guest probe as a self-contained expression for `executeJavaScript`.
 * @param x - guest CSS-pixel x coordinate inside the guest viewport.
 * @param y - guest CSS-pixel y coordinate inside the guest viewport.
 * @returns a JavaScript expression returning an element description or null.
 */
export function elementAtPointScript(x: number, y: number): string {
  const left = Number.isFinite(x) ? Math.round(x * 100) / 100 : 0
  const top = Number.isFinite(y) ? Math.round(y * 100) / 100 : 0
  return `(${readAnnotatedElementAtPoint.toString()})(${JSON.stringify(left)}, ${JSON.stringify(top)})`
}

/** Only run after the user opts in. Never serialize HTML, values, attributes
 * or embedded documents. Bound the traversal even on very large pages. */
function readVisibleText(anchor: string): string {
  const root = document.querySelector(`[${CSS.escape(anchor)}]`)
  const excluded = 'input,textarea,select,option,script,style,noscript,template,iframe,object,embed,[contenteditable],[role="textbox"],[hidden],[aria-hidden="true"]'
  if (!root || root.closest(excluded)) return ''
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let text = ''
  for (let i = 0; i < 500 && text.length < 300; i++) {
    const node = walker.nextNode()
    if (!node) break
    const parent = node.parentElement
    if (!parent || parent.closest(excluded)) continue
    if (!parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue
    const part = node.nodeValue?.slice(0, 300).replace(/\s+/gu, ' ').trim()
    if (part) text += (text ? ' ' : '') + part
  }
  return text.slice(0, 300)
}

export function elementTextScript(anchor: string): string {
  return `(${readVisibleText.toString()})(${JSON.stringify(anchor)})`
}

/** One computed or inline CSS declaration read from the guest element. */
export interface GuestStyleValue {
  readonly name: string
  readonly value: string
}

/** Styles read from the guest element before any edit. */
export interface GuestStyleSnapshot {
  readonly computed: readonly GuestStyleValue[]
  /** Inline declarations the style form may need to restore. */
  readonly inline: readonly GuestStyleValue[]
}

/** Result of one style patch; inline values are read back from the element. */
export interface GuestStylePatch {
  readonly rejected: readonly string[]
  readonly results: readonly { readonly property: string; readonly value: string }[]
  readonly rect: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  } | null
}

/** Read computed and inline styles for one anchored element. */
function readElementStyles(anchor: string, properties: unknown): unknown {
  const element = document.querySelector(`[${CSS.escape(anchor)}]`)
  if (!(element instanceof HTMLElement || element instanceof SVGElement)) return null
  const view = element.ownerDocument.defaultView
  if (view === null) return null
  const computedStyle = view.getComputedStyle(element)
  const names = Array.isArray(properties) ? properties : []
  const computed: { name: string; value: string }[] = []
  for (const name of names) {
    if (typeof name !== 'string' || name === '') continue
    let value = ''
    try { value = computedStyle.getPropertyValue(name) } catch { value = '' }
    computed.push({ name, value: typeof value === 'string' ? value.trim() : '' })
  }
  const editable = document.createElement('div').style
  for (const name of names) editable.setProperty(name, 'initial')
  const affected = new Set(Array.from(editable))
  const inline: { name: string; value: string }[] = []
  for (let index = 0; index < element.style.length; index += 1) {
    const name = element.style.item(index)
    if (!affected.has(name)) continue
    const priority = element.style.getPropertyPriority(name)
    inline.push({
      name,
      value: `${element.style.getPropertyValue(name).trim()}${priority === 'important' ? ' !important' : ''}`,
    })
  }
  return { computed, inline }
}

export interface StyleEdit {
  readonly property: string
  readonly value: string
}

/** Validate the whole edit before touching the guest. Reset shorthand properties
 * through their longhands so a prior margin-left or border-top survives. */
function changeElementStyles(
  anchor: string, entries: readonly StyleEdit[], reset: readonly string[], inline: readonly GuestStyleValue[],
  release: boolean,
): unknown {
  const element = document.querySelector(`[${CSS.escape(anchor)}]`)
  if (!element) return null
  if (release) element.removeAttribute(anchor)
  if (!(element instanceof HTMLElement || element instanceof SVGElement)) return null
  const scratch = document.createElement('div').style
  const rejected: string[] = []
  const changes = entries.map(({ property, value: raw }) => {
    const priority = /!\s*important\s*$/i.test(raw) ? 'important' : ''
    const value = raw.replace(/!\s*important\s*$/i, '').trim()
    scratch.cssText = ''
    scratch.setProperty(property, value, priority)
    if (!scratch.length) rejected.push(property)
    return { property, value, priority }
  })
  if (rejected.length) return { rejected, results: [], rect: null }

  if (reset.length) {
    scratch.cssText = ''
    for (const property of reset) {
      scratch.setProperty(property, 'initial')
      element.style.removeProperty(property)
    }
    const affected = new Set(Array.from(scratch))
    for (const { name, value } of inline) {
      if (!affected.has(name)) continue
      const priority = /!\s*important\s*$/i.test(value) ? 'important' : ''
      element.style.setProperty(name, value.replace(/!\s*important\s*$/i, '').trim(), priority)
    }
  }
  const results = changes.map(({ property, value, priority }) => {
    element.style.setProperty(property, value, priority)
    const after = element.style.getPropertyValue(property).trim()
    return { property, value: after + (element.style.getPropertyPriority(property) ? ' !important' : '') }
  })
  if (release) return null
  const box = element.getBoundingClientRect()
  const round = (value: number): number => Math.round(value * 100) / 100
  return {
    rejected, results,
    rect: { x: round(box.x), y: round(box.y), width: round(box.width), height: round(box.height) },
  }
}

/**
 * Render the style reader as an expression for `executeJavaScript`.
 * @param anchor - anchor token written by the pick probe.
 * @param properties - CSS properties to read from the computed style.
 * @returns an expression returning {@link GuestStyleSnapshot} or null.
 */
export function readElementStylesScript(anchor: string, properties: readonly string[]): string {
  return `(${readElementStyles.toString()})(${JSON.stringify(anchor)}, ${JSON.stringify(properties)})`
}

/** Only reset declarations owned by the card. Release also removes its marker. */
export function changeElementStylesScript(
  anchor: string,
  entries: readonly StyleEdit[],
  reset: readonly string[] = [],
  inline: readonly GuestStyleValue[] = [],
  release = false,
): string {
  const args = [anchor, entries, reset, reset.length ? inline : [], release]
  return `(${changeElementStyles.toString()})(...${JSON.stringify(args)})`
}
