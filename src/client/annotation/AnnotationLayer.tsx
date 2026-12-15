/** Picking overlay, highlight, style form, and comment card for one Browser tab. */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SidebarBrowserKey } from '../locales.ts'
import { useHover } from './useHover.ts'
import { type GuestStyleValue, changeElementStylesScript, elementAtPointScript, elementTextScript, readElementStylesScript } from './guest.ts'
import {
  isGuestStylePatch, isGuestStyleSnapshot, normalizeStyleValue, STYLE_PROPERTIES,
} from './styles.ts'
import type {
  BrowserAnnotatedElement, BrowserAnnotationStage, BrowserAnnotationStageFailure, BrowserAnnotationStageResult,
  BrowserStyleChange,
} from './types.ts'
import { isBrowserAnnotatedElement } from './types.ts'
import css from '../view/Browser.module.css'

/** Native image returned by Electron's webview capture API. */
interface NativeImageLike {
  toDataURL(): string
  getSize(): { readonly width: number; readonly height: number }
  isEmpty?(): boolean
}

/** The Electron guest API used by the annotation layer. */
interface WebviewLike extends HTMLElement {
  executeJavaScript<T = unknown>(code: string): Promise<T>
  capturePage(): Promise<NativeImageLike>
  getZoomFactor?(): number
}

interface HostBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

const FAILURE_KEYS: Record<BrowserAnnotationStageFailure, SidebarBrowserKey> = {
  'no-session': 'annotate.noSession',
  unavailable: 'annotate.noComposer',
  busy: 'annotate.busy',
  empty: 'annotate.empty',
  failed: 'annotate.stageFailed',
}

/** Locate the webview element under one mounted viewport. */
function findWebview(viewportId: string): WebviewLike | undefined {
  const viewport = document.getElementById(viewportId)
  const node = viewport?.querySelector('webview')
  if (node === null || node === undefined) return undefined
  const candidate = node as WebviewLike
  return typeof candidate.executeJavaScript === 'function' ? candidate : undefined
}

/** Cleanup is best-effort when Electron already detached the webview. */
async function releaseSelection(
  webview: WebviewLike | undefined, anchor: string, restore: readonly string[] = [], inline: readonly GuestStyleValue[] = [],
): Promise<void> {
  try {
    await webview?.executeJavaScript(changeElementStylesScript(anchor, [], restore, inline, true))
  } catch { /* A destroyed guest has no remaining preview. */ }
}

/** Map one guest-space rectangle onto the host content container. */
function hostBox(webview: WebviewLike, content: HTMLElement, rect: BrowserAnnotatedElement['rect']): HostBox {
  const guest = webview.getBoundingClientRect()
  const container = content.getBoundingClientRect()
  const zoom = webview.getZoomFactor?.() ?? 1
  return {
    left: guest.left - container.left + rect.x * zoom,
    top: guest.top - container.top + rect.y * zoom,
    width: rect.width * zoom,
    height: rect.height * zoom,
  }
}

/** Load one data URL into a decoded image. */
async function decodeImage(source: string): Promise<HTMLImageElement> {
  const image = new Image()
  await new Promise<void>((resolve, reject) => {
    image.onload = () => { resolve() }
    image.onerror = () => { reject(new Error('annotation: image decode failed')) }
    image.src = source
  })
  return image
}

/** Capture the visible guest page and draw the selected element box onto it. */
async function capturePageShot(
  webview: WebviewLike | undefined,
  element: BrowserAnnotatedElement,
): Promise<File | undefined> {
  if (webview === undefined || typeof webview.capturePage !== 'function') return undefined
  try {
    const native = await webview.capturePage()
    if (native.isEmpty?.() === true) return undefined
    const dataUrl = native.toDataURL()
    if (!dataUrl.startsWith('data:image/')) return undefined
    const image = await decodeImage(dataUrl)
    const size = native.getSize()
    // Inline image blocks are encoded directly into the prompt at submit, so
    // cap the long edge to keep a retina screenshot from bloating the request.
    const downscale = Math.min(1, 1400 / Math.max(size.width, size.height, 1))
    const outWidth = Math.max(1, Math.round(size.width * downscale))
    const outHeight = Math.max(1, Math.round(size.height * downscale))
    const canvas = document.createElement('canvas')
    canvas.width = outWidth
    canvas.height = outHeight
    const context = canvas.getContext('2d')
    if (context === null) return undefined
    context.drawImage(image, 0, 0, outWidth, outHeight)
    const guest = webview.getBoundingClientRect()
    const scaleX = outWidth / guest.width
    const scaleY = outHeight / guest.height
    const zoom = webview.getZoomFactor?.() ?? 1
    const left = element.rect.x * zoom * scaleX
    const top = element.rect.y * zoom * scaleY
    const width = element.rect.width * zoom * scaleX
    const height = element.rect.height * zoom * scaleY
    context.fillStyle = 'rgba(37, 99, 235, 0.18)'
    context.fillRect(left, top, width, height)
    context.strokeStyle = 'rgba(37, 99, 235, 0.95)'
    context.lineWidth = Math.max(2, 2 * scaleX)
    context.strokeRect(left, top, width, height)
    const blob = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/png') })
    return blob === null ? undefined : new File([blob], `annotation-${Date.now()}.png`, { type: 'image/png' })
  } catch {
    return undefined
  }
}

/** Props supplied by the Browser body. */
export interface BrowserAnnotationLayerProps {
  readonly contentRef: RefObject<HTMLDivElement>
  readonly viewportId: string
  readonly targetUrl: string | undefined
  readonly stage: (input: BrowserAnnotationStage) => Promise<BrowserAnnotationStageResult>
  readonly t: (key: SidebarBrowserKey, params?: Record<string, unknown>) => string
  readonly onClose: () => void
  readonly onNotice: (message: string) => void
}

/** Render the annotation surface only while the toolbar button is active. */
export function BrowserAnnotationLayer(props: BrowserAnnotationLayerProps): ReactNode {
  const { contentRef, viewportId, targetUrl, stage, t, onClose, onNotice } = props
  const [webview] = useState(() => findWebview(viewportId))
  const [previewRect, setPreviewRect] = useState<BrowserAnnotatedElement['rect'] | null>(null)
  const [excerpt, setExcerpt] = useState<string | null>(null)
  const [readingText, setReadingText] = useState(false)
  const textRequest = useRef(0)
  const shotRequest = useRef(0)
  const [filter, setFilter] = useState('')
  const [invalid, setInvalid] = useState<readonly string[]>([])
  const [selected, setSelected] = useState<BrowserAnnotatedElement | null>(null)
  const [layout, setLayout] = useState<HostBox | null>(null)
  const [shot, setShot] = useState<File | null>(null)
  const [shotState, setShotState] = useState<'idle' | 'capturing' | 'ready' | 'failed'>('idle')
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [styleState, setStyleState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  const [cardTab, setCardTab] = useState<'comment' | 'styles'>('comment')
  const [styleValues, setStyleValues] = useState<ReadonlyMap<string, string>>(new Map())
  const [styleBase, setStyleBase] = useState<ReadonlyMap<string, string>>(new Map())
  const [inlineValues, setInlineValues] = useState<ReadonlyMap<string, string>>(new Map())
  const [styleError, setStyleError] = useState<string | null>(null)
  const [styleBusy, setStyleBusy] = useState(false)
  const styleBusyRef = useRef(false)
  const overlayRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLElement>(null)
  const [cardHeight, setCardHeight] = useState(0)
  const picking = selected === null
  const hover = useHover(overlayRef, webview, picking)
  const generationRef = useRef(0)
  const sendingRef = useRef(false)
  const previousUrl = useRef(targetUrl)
  const anchorRef = useRef<string | null>(null)
  const inlineBaseRef = useRef<readonly GuestStyleValue[]>([])
  const appliedRef = useRef<readonly string[]>([])
  const sentRef = useRef(false)
  const tabId = useId()

  // BrowserBody mounts a fresh layer for each annotation. Queue cleanup on
  // the same guest after any pending preview, before its marker can be reused.
  useLayoutEffect(() => () => {
    generationRef.current++
    const anchor = anchorRef.current
    if (!anchor || !webview) return
    const restore = sentRef.current ? [] : appliedRef.current
    void releaseSelection(webview, anchor, restore, inlineBaseRef.current)
  }, [webview])

  // Reposition before paint when tab content or validation messages change.
  useLayoutEffect(() => {
    const height = cardRef.current?.offsetHeight
    if (height !== undefined && height !== cardHeight) setCardHeight(height)
  })
  useLayoutEffect(() => {
    const card = cardRef.current
    if (!card) return
    const measure = (): void => { setCardHeight(card.offsetHeight) }
    const observer = new ResizeObserver(measure)
    observer.observe(card)
    return () => observer.disconnect()
  }, [layout !== null])

  useEffect(() => {
    if (previousUrl.current === targetUrl) return
    previousUrl.current = targetUrl
    onClose()
  }, [targetUrl, onClose])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || busy || event.isComposing) return
      if (!overlayRef.current?.getClientRects().length) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => { window.removeEventListener('keydown', onKeyDown, true) }
  }, [busy, onClose])

  useLayoutEffect(() => {
    if (selected === null) {
      setLayout(null)
      return
    }
    const update = (): void => {
      const content = contentRef.current
      if (content === null || webview === undefined) return
      setLayout(hostBox(webview, content, previewRect ?? selected.rect))
    }
    update()
    const content = contentRef.current
    const observer = typeof ResizeObserver === 'function' && content !== null ? new ResizeObserver(update) : undefined
    if (content !== null) observer?.observe(content)
    window.addEventListener('resize', update)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [selected, previewRect, contentRef, webview])

  useEffect(() => {
    if (picking) overlayRef.current?.focus()
  }, [picking])

  const queryAt = useCallback(async (clientX: number, clientY: number): Promise<BrowserAnnotatedElement | null> => {
    if (webview === undefined) return null
    try {
      const guest = webview.getBoundingClientRect()
      const zoom = webview.getZoomFactor?.() ?? 1
      const x = (clientX - guest.left) / zoom
      const y = (clientY - guest.top) / zoom
      if (x < 0 || y < 0 || x > guest.width / zoom || y > guest.height / zoom) return null
      const value = await webview.executeJavaScript<unknown>(elementAtPointScript(x, y))
      return isBrowserAnnotatedElement(value) ? value : null
    } catch {
      return null
    }
  }, [webview])

  const readStyles = useCallback(async (element: BrowserAnnotatedElement, generation: number): Promise<void> => {
    if (webview === undefined) {
      setStyleState('failed')
      return
    }
    try {
      const raw = await webview.executeJavaScript<unknown>(
        readElementStylesScript(element.anchor, STYLE_PROPERTIES),
      )
      if (generation !== generationRef.current) return
      if (!isGuestStyleSnapshot(raw)) {
        setStyleState('failed')
        return
      }
      const computed = new Map<string, string>()
      for (const entry of raw.computed) {
        if (entry.value !== '') computed.set(entry.name, entry.value)
      }
      inlineBaseRef.current = raw.inline
      setStyleBase(computed)
      setStyleValues(new Map(computed))
      setInlineValues(new Map(raw.inline.map(({ name, value }) => [name, value])))
      setStyleError(null)
      setStyleState('ready')
    } catch {
      if (generation !== generationRef.current) return
      setStyleState('failed')
    }
  }, [webview])

  const choose = useCallback(async (clientX: number, clientY: number): Promise<void> => {
    if (selected !== null) return
    const generation = ++generationRef.current
    setError(null)
    const info = await queryAt(clientX, clientY)
    if (generation !== generationRef.current) {
      if (info) void releaseSelection(webview, info.anchor)
      return
    }
    if (info === null) {
      onNotice(t('annotate.failed'))
      return
    }
    setSelected(info)
    anchorRef.current = info.anchor
    setStyleState('loading')
    void readStyles(info, generation)
  }, [selected, queryAt, readStyles, onNotice, t, webview])

  const toggleShot = async (checked: boolean): Promise<void> => {
    if (!selected) return
    const request = ++shotRequest.current
    const generation = generationRef.current
    setShot(null)
    setShotState(checked ? 'capturing' : 'idle')
    if (!checked) return
    const file = await capturePageShot(webview, { ...selected, rect: previewRect ?? selected.rect })
    if (generation !== generationRef.current || request !== shotRequest.current) return
    setShot(file ?? null)
    setShotState(file ? 'ready' : 'failed')
  }

  const toggleText = async (checked: boolean): Promise<void> => {
    if (!selected || !webview) return
    const request = ++textRequest.current
    const generation = generationRef.current
    setExcerpt(checked ? '' : null)
    setReadingText(checked)
    if (!checked) return
    try {
      const text = await webview.executeJavaScript(elementTextScript(selected.anchor))
      if (generation !== generationRef.current || request !== textRequest.current) return
      if (typeof text !== 'string') throw new Error('annotation: invalid text')
      setExcerpt(text.slice(0, 300))
    } catch {
      if (generation !== generationRef.current || request !== textRequest.current) return
      setExcerpt(null)
      onNotice(t('annotate.failed'))
    } finally {
      if (generation === generationRef.current && request === textRequest.current) setReadingText(false)
    }
  }

  const onOverlayClick = useCallback((event: React.MouseEvent<HTMLDivElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    if (!picking) {
      if (!busy) onClose()
      return
    }
    void choose(event.clientX, event.clientY)
  }, [picking, busy, choose, onClose])

  // The button and preview share the current form diff. An unapplied edit
  // counts immediately, and clearing a previewed field removes it immediately.
  const edits = useMemo(() => {
    const entries = []
    for (const [property, raw] of styleValues) {
      const value = raw.trim()
      if (!value) continue
      const normalized = normalizeStyleValue(value)
      if (normalized !== normalizeStyleValue(styleBase.get(property) ?? '')
        && normalized !== normalizeStyleValue(inlineValues.get(property) ?? '')) entries.push({ property, value })
    }
    return entries
  }, [styleValues, styleBase, inlineValues])

  const applyStyles = useCallback(async (reset = false): Promise<readonly BrowserStyleChange[] | null> => {
    if (!selected || !webview || styleBusyRef.current) return null
    const entries = reset ? [] : edits
    const effective = new Map(styleBase)
    for (const { property, value } of entries) effective.set(property, value)
    const previous = appliedRef.current
    const wanted = entries.map(entry => entry.property)
    const restore = previous.filter(property => !wanted.includes(property))
    setInvalid([])
    setStyleError(null)
    if (!entries.length && !restore.length) {
      setStyleValues(effective)
      return []
    }
    const generation = generationRef.current
    styleBusyRef.current = true
    setStyleBusy(true)
    // If closed during the await, cleanup must restore both the previous
    // preview and all properties in the pending patch.
    appliedRef.current = [...restore, ...wanted]
    try {
      const raw = await webview.executeJavaScript<unknown>(
        changeElementStylesScript(selected.anchor, entries, restore, inlineBaseRef.current),
      )
      if (generation !== generationRef.current) return null
      if (!isGuestStylePatch(raw)) throw new Error('annotation: element unavailable')
      if (raw.rejected.length) {
        appliedRef.current = previous
        setInvalid(raw.rejected)
        setFilter('')
        setCardTab('styles')
        return null
      }
      const next = raw.results.map(({ property, value }) => ({
        property, before: styleBase.get(property) ?? '', after: value,
      }))
      appliedRef.current = wanted
      setStyleValues(effective)
      setPreviewRect(raw.rect)
      return next
    } catch {
      if (generation === generationRef.current) setStyleError(t('annotate.styleFailed'))
      return null
    } finally {
      styleBusyRef.current = false
      setStyleBusy(false)
    }
  }, [selected, edits, styleBase, webview, t])

  const send = useCallback(async (): Promise<void> => {
    if (selected === null || busy || sendingRef.current || readingText || shotState === 'capturing') return
    const generation = generationRef.current
    sendingRef.current = true
    setBusy(true)
    setError(null)
    try {
      // Fold any edits still sitting in the style box into the annotation, so
      // sending directly from the comment field never loses a style change.
      let styles: readonly BrowserStyleChange[] = []
      if (styleState === 'ready') {
        const applied = await applyStyles()
        if (applied === null) return
        styles = applied
      }
      if (generation !== generationRef.current) return
      const result = await stage({
        element: {
          tag: selected.tag, selector: selected.selector, xpath: selected.xpath, rect: selected.rect,
          ...(excerpt?.trim() ? { text: excerpt.trim() } : {}),
        },
        comment: comment.trim(),
        file: shot ?? undefined,
        filename: shot?.name ?? 'annotation.png',
        styles,
      })
      if (generation !== generationRef.current) return
      if (!result.ok) {
        setError(t(FAILURE_KEYS[result.reason]))
        return
      }
      sentRef.current = true
      onNotice(t('annotate.added'))
      onClose()
    } catch {
      setError(t('annotate.stageFailed'))
    } finally {
      sendingRef.current = false
      setBusy(false)
    }
  }, [selected, busy, shotState, readingText, excerpt, comment, styleState, applyStyles, t, stage, shot, onNotice, onClose])

  const hoverLayout = useMemo((): HostBox | null => {
    if (hover === null || selected !== null) return null
    const content = contentRef.current
    if (content === null || webview === undefined) return null
    return hostBox(webview, content, hover.rect)
  }, [hover, selected, contentRef, webview])

  const card = useMemo((): { readonly left: number; readonly top: number; readonly width: number } | null => {
    if (layout === null || selected === null) return null
    const content = contentRef.current
    if (content === null) return null
    const width = Math.max(0, Math.min(360, content.clientWidth - 16))
    const height = cardHeight
    let left = layout.left
    if (left + width > content.clientWidth - 8) left = content.clientWidth - width - 8
    left = Math.max(8, left)
    let top = layout.top + layout.height + 8
    if (top + height > content.clientHeight - 8 && layout.top > content.clientHeight - top) {
      top = layout.top - height - 8
    }
    top = Math.max(8, Math.min(top, content.clientHeight - Math.min(height, content.clientHeight - 16) - 8))
    return { left, top, width }
  }, [layout, selected, cardHeight, contentRef])

  const styleRows = useMemo((): readonly { readonly property: string; readonly value: string }[] => {
    if (styleBase.size === 0) return []
    return STYLE_PROPERTIES
      .filter(property => styleBase.has(property) && property.includes(filter.trim().toLowerCase()))
      .map(property => ({
        property,
        value: styleValues.get(property) ?? styleBase.get(property) ?? '',
      }))
  }, [styleBase, styleValues, filter])

  const highlight = selected !== null ? layout : hoverLayout
  const highlighted = selected ?? hover
  const badgeTop = !highlight ? 0 : highlight.top >= 26 ? highlight.top - 22 : Math.max(2, highlight.top + 4)
  const canSend = !busy && !styleBusy && !readingText && shotState !== 'capturing'
    && (comment.trim() !== '' || edits.length > 0)
  const hintVisible = picking && hover === null

  return (
    <>
      <div
        ref={overlayRef}
        className={css.annotationOverlay}
        tabIndex={-1}
        role="group"
        aria-label={t('annotate.hint')}
        style={{ cursor: picking ? 'crosshair' : 'default' }}
        onClick={onOverlayClick}
      />
      {highlight !== null && (
        <div
          className={css.annotationHighlight}
          style={{ left: highlight.left, top: highlight.top, width: highlight.width, height: highlight.height }}
        />
      )}
      {highlight !== null && highlighted !== null && (
        <span className={css.annotationBadge} style={{ top: badgeTop, left: `clamp(2px, ${highlight.left}px, 50%)` }}>
          {highlighted.selector}
        </span>
      )}
      {hintVisible && <div className={css.annotationHintBar} role="status">{t('annotate.hint')}</div>}
      {selected !== null && card !== null && (
        <section
          ref={cardRef}
          className={css.annotationCard}
          style={{ left: card.left, top: card.top, width: card.width }}
          role="dialog"
          aria-label={t('annotate.panel')}
        >
          <header className={css.annotationCardHead}>
            <div className={css.annotationTabs} role="tablist" aria-label={t('annotate.panel')}>
              <button
                type="button"
                id={`${tabId}-comment-tab`}
                role="tab"
                aria-selected={cardTab === 'comment'}
                aria-controls={`${tabId}-comment-panel`}
                className={cardTab === 'comment'
                  ? `${css.annotationTab} ${css.annotationTabActive}`
                  : css.annotationTab}
                onClick={() => { setCardTab('comment') }}
              >{t('annotate.comment')}</button>
              <button
                type="button"
                id={`${tabId}-styles-tab`}
                role="tab"
                aria-selected={cardTab === 'styles'}
                aria-controls={`${tabId}-styles-panel`}
                className={cardTab === 'styles'
                  ? `${css.annotationTab} ${css.annotationTabActive}`
                  : css.annotationTab}
                title={edits.length > 0
                  ? t('annotate.styleChanged', { count: edits.length })
                  : undefined}
                onClick={() => { setCardTab('styles') }}
              >
                <span>{t('annotate.styles')}</span>
                {edits.length > 0 && (
                  <span className={css.annotationStyleCount} aria-hidden>{edits.length}</span>
                )}
              </button>
            </div>
            <button
              type="button"
              className={css.annotationClose}
              aria-label={t('annotate.close')}
              title={t('annotate.close')}
              disabled={busy}
              onClick={onClose}
            >×</button>
          </header>
          <div className={css.annotationSelector} title={selected.selector}>{selected.selector}</div>
          {cardTab === 'comment' && (
            <div
              id={`${tabId}-comment-panel`}
              className={css.annotationTabPanel}
              role="tabpanel"
              aria-labelledby={`${tabId}-comment-tab`}
            >
              <input
                autoFocus
                type="text"
                className={css.annotationInput}
                value={comment}
                placeholder={t('annotate.placeholder')}
                aria-label={t('annotate.comment')}
                disabled={busy}
                onChange={(event) => { setComment(event.currentTarget.value); setError(null) }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.key !== 'Enter') return
                  event.preventDefault()
                  if (canSend) void send()
                }}
              />
            </div>
          )}
          {cardTab === 'styles' && (
            <div
              id={`${tabId}-styles-panel`}
              className={css.annotationTabPanel}
              role="tabpanel"
              aria-labelledby={`${tabId}-styles-tab`}
            >
              {styleState === 'loading' && <div className={css.annotationStyleState}>{t('annotate.styleLoading')}</div>}
              {styleState === 'failed' && <div className={css.annotationStyleState}>{t('annotate.styleReadFailed')}</div>}
              {styleState === 'ready' && (
                <>
                  <input
                    className={css.annotationInput}
                    type="search"
                    aria-label={t('annotate.filter')}
                    placeholder={t('annotate.filter')}
                    value={filter}
                    onChange={event => setFilter(event.currentTarget.value)}
                  />
                  <div className={css.annotationStyleForm}>
                    {!styleRows.length && <span className={css.annotationStyleState}>{t('annotate.noMatch')}</span>}
                    {styleRows.map(row => (
                      <label key={row.property} className={css.annotationStyleField}>
                        <span className={css.annotationStyleName} title={row.property}>{row.property}</span>
                        <input
                          className={css.annotationStyleValueInput}
                          value={row.value}
                          spellCheck={false}
                          autoComplete="off"
                          aria-label={row.property}
                          aria-invalid={invalid.includes(row.property)}
                          disabled={busy || styleBusy}
                          onChange={(event) => {
                            const value = event.currentTarget.value
                            setStyleValues((current) => {
                              const next = new Map(current)
                              next.set(row.property, value)
                              return next
                            })
                            setInvalid(current => current.filter(name => name !== row.property))
                            setStyleError(null)
                          }}
                          onKeyDown={(event) => {
                            if (event.nativeEvent.isComposing || event.key !== 'Enter') return
                            event.preventDefault()
                            void applyStyles()
                          }}
                        />
                      </label>
                    ))}
                  </div>
                  <div className={css.annotationStyleActions}>
                    <span className={css.annotationStyleHint}>{t('annotate.styleHint')}</span>
                    <button
                      type="button"
                      className={css.annotationTextButton}
                      disabled={busy || styleBusy}
                      onClick={() => { void applyStyles(true) }}
                    >{t('annotate.styleReset')}</button>
                    <button
                      type="button"
                      className={css.annotationTextButtonPrimary}
                      disabled={busy || styleBusy}
                      onClick={() => { void applyStyles() }}
                    >{t('annotate.styleApply')}</button>
                  </div>
                </>
              )}
            </div>
          )}
          {invalid.length > 0 && <div className={css.annotationError} role="alert">
            {t('annotate.styleRejected', { count: invalid.length })} {invalid.join(', ')}
          </div>}
          {styleError !== null && <div className={css.annotationError} role="alert">{styleError}</div>}
          {error !== null && <div className={css.annotationError} role="alert">{error}</div>}
          <div className={css.annotationOptions}>
            <label className={css.annotationShot}>
              <input type="checkbox" checked={excerpt !== null} disabled={busy}
                onChange={event => { void toggleText(event.currentTarget.checked) }} />
              {t('annotate.excerpt')}
            </label>
            <label className={css.annotationShot}>
              <input type="checkbox" checked={shotState === 'capturing' || shot !== null} disabled={busy}
                onChange={event => { void toggleShot(event.currentTarget.checked) }} />
              {shotState === 'capturing' ? t('annotate.capturing') : t('annotate.screenshot')}
            </label>
          </div>
          {excerpt !== null && <textarea className={css.annotationExcerpt} rows={2} maxLength={300}
            aria-label={t('annotate.excerpt')} value={excerpt} disabled={busy || readingText}
            onChange={event => setExcerpt(event.currentTarget.value)} />}
          {shot && <span className={css.annotationStyleState} role="status">{t('annotate.shotNotice')}</span>}
          {shotState === 'failed' && <span role="status" className={css.annotationShot}>{t('annotate.shotFailed')}</span>}
          <footer className={css.annotationActions}>
            <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>{t('annotate.cancel')}</Button>
            <Button variant="primary" size="sm" disabled={!canSend} onClick={() => { void send() }}>
              {busy ? t('annotate.sending') : t('annotate.send')}
            </Button>
          </footer>
        </section>
      )}
    </>
  )
}
