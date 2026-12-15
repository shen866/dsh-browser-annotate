/** Model-facing text for one or more page annotations. */
import type { BrowserAnnotatedElement, BrowserStyleChange } from './types.ts'

/**
 * Compose the prompt block for one picked element.
 * @param element - guest element description.
 * @param comment - the user's comment.
 * @param screenshot - whether its screenshot attachment is present.
 * @param styles - CSS declarations the user changed in the annotation card.
 * @param index - one-based screenshot number, when known.
 * @returns a model-readable annotation block.
 */
export function composeAnnotationText(
  element: BrowserAnnotatedElement,
  comment: string,
  screenshot: boolean,
  styles: readonly BrowserStyleChange[],
  index?: number,
): string {
  const identity = `${element.tag}${element.id === '' ? '' : `#${element.id}`}${element.classes === '' ? '' : `.${element.classes.split(' ').join('.')}`}`
  const lines = [
    `[Page annotation${index === undefined ? '' : ` ${String(index)}`}]`,
    `Page: ${element.title}`,
    `URL: ${element.url}`,
    `Element: ${element.selector}`,
    `XPath: ${element.xpath}`,
    `Tag: ${identity}`,
    `Text: ${element.text === '' ? '(empty)' : element.text}`,
    `Box: x=${element.rect.x}, y=${element.rect.y}, width=${element.rect.width}, height=${element.rect.height}`,
    `Screenshot: ${screenshot ? 'attached' : 'unavailable'}`,
    `HTML: ${element.html}`,
  ]
  if (styles.length > 0) {
    lines.push('Style changes:')
    for (const style of styles) {
      lines.push(`- ${style.property}: ${style.before === '' ? '(unset)' : style.before} -> ${style.after}`)
    }
  }
  if (comment.trim()) lines.push('', 'Comment:', comment.trim())
  return lines.join('\n')
}

/**
 * Serialize every annotation in one composer group.
 * @param annotations - one session's staged annotations in order.
 * @returns the combined prompt text, or an empty string when none remain.
 */
export function composeAnnotationGroup(annotations: readonly {
  readonly element: BrowserAnnotatedElement
  readonly comment: string
  readonly file: File | undefined
  readonly styles: readonly BrowserStyleChange[]
}[]): string {
  if (annotations.length === 0) return ''
  if (annotations.length === 1) {
    const [annotation] = annotations
    if (annotation === undefined) return ''
    return composeAnnotationText(
      annotation.element,
      annotation.comment,
      annotation.file !== undefined,
      annotation.styles,
    )
  }
  return [
    `[Page annotations: ${String(annotations.length)} elements]`,
    ...annotations.map((annotation, index) =>
      composeAnnotationText(
        annotation.element,
        annotation.comment,
        annotation.file !== undefined,
        annotation.styles,
        index + 1,
      )),
  ].join('\n\n---\n\n')
}
