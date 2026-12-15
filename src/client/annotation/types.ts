/** Shared value types for the Browser tab's page-annotation workflow. */

/** Bounding box of the picked element in guest CSS pixels, relative to the guest viewport. */
export interface BrowserAnnotatedRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** One CSS declaration changed from the element's computed baseline. */
export interface BrowserStyleChange {
  /** Lowercase CSS property name, such as `background-color`. */
  readonly property: string
  /** Computed value read from the guest page before the change. */
  readonly before: string
  /** Inline value applied to the guest element. */
  readonly after: string
}

export type BrowserHighlight = Pick<BrowserAnnotatedElement, 'selector' | 'rect'>

export function isRect(value: unknown): value is BrowserAnnotatedRect {
  if (typeof value !== 'object' || value === null) return false
  const rect = value as Partial<BrowserAnnotatedRect>
  return Number.isFinite(rect.x) && Number.isFinite(rect.y)
    && Number.isFinite(rect.width) && (rect.width ?? -1) >= 0
    && Number.isFinite(rect.height) && (rect.height ?? -1) >= 0
}

export function isHighlight(value: unknown): value is BrowserHighlight {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<BrowserHighlight>
  return typeof candidate.selector === 'string' && isRect(candidate.rect)
}

/** Serializable description of one element returned by the guest page. */
export interface BrowserAnnotatedElement {
  readonly tag: string
  readonly id: string
  readonly classes: string
  readonly selector: string
  readonly xpath: string
  readonly text: string
  readonly html: string
  readonly rect: BrowserAnnotatedRect
  readonly url: string
  readonly title: string
  /**
   * Opaque token written onto the guest element at pick time. Style edits use
   * it to find the exact element again even when the selector matches more
   * than one node or the page mutates around it.
   */
  readonly anchor: string
}

/** One payload moved from the annotation card into the current Session composer. */
export interface BrowserAnnotationStage {
  /** Guest element description captured at click time. */
  readonly element: BrowserAnnotatedElement
  /** Empty when the user supplies only CSS changes. */
  readonly comment: string
  /** Page screenshot with the picked element highlighted, when capture succeeded. */
  readonly file: File | undefined
  /** File name used for the screenshot attachment. */
  readonly filename: string
  /** CSS declarations the user changed for the element; empty when untouched. */
  readonly styles: readonly BrowserStyleChange[]
}

/** Why staging into the composer was refused. */
export type BrowserAnnotationStageFailure = 'no-session' | 'unavailable' | 'busy' | 'empty' | 'failed'

/** Outcome of adding one annotation to the composer draft. */
export type BrowserAnnotationStageResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: BrowserAnnotationStageFailure; readonly message?: string }

/** Marshal one guest value; the cast is guarded by {@link isBrowserAnnotatedElement}. */
export function isBrowserAnnotatedElement(value: unknown): value is BrowserAnnotatedElement {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<BrowserAnnotatedElement>
  return typeof candidate.selector === 'string'
    && typeof candidate.tag === 'string'
    && typeof candidate.url === 'string'
    && typeof candidate.title === 'string'
    && typeof candidate.html === 'string'
    && typeof candidate.xpath === 'string'
    && typeof candidate.text === 'string'
    && typeof candidate.classes === 'string'
    && typeof candidate.id === 'string'
    && typeof candidate.anchor === 'string'
    && /^data-dsh-annotation-[a-z0-9-]+$/u.test(candidate.anchor)
    && isRect(candidate.rect)
}
