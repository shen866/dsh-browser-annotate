/** Session-scoped page annotations staged in the composer. */
import type { BrowserAnnotatedElement, BrowserStyleChange } from './types.ts'

/** One annotation kept with the composer draft until it is sent or removed. */
export interface BrowserPageAnnotation {
  readonly id: string
  readonly element: BrowserAnnotatedElement
  readonly comment: string
  /** CSS declarations the user changed before staging the annotation. */
  readonly styles: readonly BrowserStyleChange[]
  readonly file: File | undefined
  /** Conversation-owned preview URL for the screenshot attachment. */
  readonly previewUrl: string | undefined
  /** Draft attachment id, so the panel can remove the image with its annotation. */
  readonly attachmentId: string | undefined
}

/** One session's annotations plus the panel's transient open state. */
export interface BrowserAnnotationGroup {
  readonly annotations: readonly BrowserPageAnnotation[]
  readonly open: boolean
}

const EMPTY_GROUP: BrowserAnnotationGroup = { annotations: [], open: false }
const groups = new Map<string, BrowserAnnotationGroup>()
const listeners = new Set<() => void>()

/** Subscribe to annotation-store changes. */
export function subscribeAnnotations(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Read one session's group; the object identity is stable between mutations. */
export function annotationsOf(sessionId: string): BrowserAnnotationGroup {
  return groups.get(sessionId) ?? EMPTY_GROUP
}

/** Store immutable snapshots, without copying other sessions on every edit. */
function write(sessionId: string, group: BrowserAnnotationGroup): void {
  if (group.annotations.length === 0) groups.delete(sessionId)
  else groups.set(sessionId, group)
  for (const listener of listeners) listener()
}

/** Open or close the annotation panel for one session. */
export function setAnnotationsOpen(sessionId: string, open: boolean): void {
  const current = annotationsOf(sessionId)
  if (current.open === open || !current.annotations.length) return
  write(sessionId, { ...current, open })
}

/** Append one annotation; a newly staged annotation keeps the panel closed. */
export function addAnnotation(sessionId: string, annotation: BrowserPageAnnotation): void {
  const current = annotationsOf(sessionId)
  write(sessionId, { ...current, annotations: [...current.annotations, annotation] })
}

/** Update one annotation's comment in place. */
export function updateAnnotationComment(sessionId: string, id: string, comment: string): void {
  const current = annotationsOf(sessionId)
  const index = current.annotations.findIndex(annotation => annotation.id === id)
  if (index < 0) return
  const annotations = current.annotations.map((annotation, at) => at === index ? { ...annotation, comment } : annotation)
  write(sessionId, { ...current, annotations })
}

/** Remove one annotation and return it for attachment cleanup. */
export function removeAnnotation(sessionId: string, id: string): BrowserPageAnnotation | undefined {
  const current = annotationsOf(sessionId)
  const removed = current.annotations.find(annotation => annotation.id === id)
  if (removed === undefined) return undefined
  write(sessionId, {
    ...current,
    annotations: current.annotations.filter(annotation => annotation.id !== id),
  })
  return removed
}

/** Remove every annotation for one session and return them for attachment cleanup. */
export function clearAnnotations(sessionId: string): readonly BrowserPageAnnotation[] {
  const current = annotationsOf(sessionId)
  if (current.annotations.length === 0) return []
  write(sessionId, { annotations: [], open: false })
  return current.annotations
}

/** Number of annotations currently staged for one session. */
export function annotationCount(sessionId: string): number {
  return annotationsOf(sessionId).annotations.length
}
