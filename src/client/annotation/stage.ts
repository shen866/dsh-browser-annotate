/** Stage page annotations into the current Session's composer chip and draft attachments. */
import type { Context } from '@deepseek-ai/cordis'
import { addAnnotation, annotationCount, removeAnnotation, type BrowserPageAnnotation } from './composerStore.ts'
import {
  annotationChipReference, syncAnnotationChip, type ChipInputState,
} from './composerChip.ts'
import type { BrowserAnnotationStage, BrowserAnnotationStageResult } from './types.ts'

/** Minimal Session gallery face used here, without importing another plugin's runtime. */
interface SessionsFace {
  scope(id: string): Context | undefined
  binding(id: string): { readonly session: { getSnapshot(): { readonly subagent: unknown } } } | undefined
}

/** Minimal input-state face of the Conversation service. */
interface InputFace {
  readonly state: { getSnapshot(): ChipInputState & { readonly phase: string } }
  focus(): void
}

/** One browser-owned draft attachment from `createDrafts`. */
interface DraftLike {
  readonly id: string
  readonly previewUrl?: string
}

interface ConversationFace {
  input: { for(scope: Context): InputFace }
  createDrafts(sessionId: string, files: readonly File[], uploadImages: boolean): readonly DraftLike[]
  releaseDraftAttachments(attachments: readonly DraftLike[]): void
}

let annotationSequence = 0

/** Mint a client-only id for one annotation. */
function annotationId(): string {
  annotationSequence += 1
  return `browser-annotation-${String(Date.now())}-${String(annotationSequence)}`
}

/** Localized count label; the same count is serialized independently. */
type Translate = (key: 'annotate.count', params: { count: number }) => string

/**
 * Create the per-Session staging callback shared by every Browser tab body.
 * @param ctx - plugin root context; service lookup happens per call.
 * @param sessionId - the Browser tab's Session.
 * @param t - Browser dictionary translator for the chip count.
 * @returns a callback that stages one annotation as chip + image attachment.
 */
export function createAnnotationStager(
  ctx: Context,
  sessionId: string,
  t: Translate,
): (input: BrowserAnnotationStage) => Promise<BrowserAnnotationStageResult> {
  return async (input) => {
    const comment = input.comment.trim()
    if (!comment && !input.styles.length) return { ok: false, reason: 'empty' }
    // Looked up at send time so the Browser itself does not depend on the chat
    // stack; a profile without the Conversation service still browses normally.
    const sessions = ctx.get('sessions') as SessionsFace | undefined
    if (sessions === undefined) return { ok: false, reason: 'no-session' }
    const binding = sessions.binding(sessionId)
    const scope = sessions.scope(sessionId)
    if (binding === undefined || scope === undefined) return { ok: false, reason: 'no-session' }
    const conversation = scope.get('conversation') as ConversationFace | undefined
    if (conversation === undefined) return { ok: false, reason: 'unavailable' }
    // The registered service is the concrete controller used by the shipped
    // composer; these attachment methods are its runtime face.
    if (typeof conversation.createDrafts !== 'function'
      || typeof conversation.releaseDraftAttachments !== 'function') {
      return { ok: false, reason: 'unavailable' }
    }

    let inputFace: InputFace
    try {
      inputFace = conversation.input.for(scope)
    } catch {
      return { ok: false, reason: 'unavailable' }
    }
    const state = inputFace.state.getSnapshot()
    if (state.phase !== 'plain') return { ok: false, reason: 'busy' }
    try { inputFace.focus() } catch { /* Focus is best-effort. */ }

    let draft: DraftLike | undefined
    let annotation: BrowserPageAnnotation | undefined
    try {
      if (input.file !== undefined) {
        // Keep the image inline and out of the composer attachment rail: the
        // chat surfaces it only in the annotation panel, and submit encodes
        // the bytes directly instead of waiting for a draft upload.
        const created = conversation.createDrafts(sessionId, [input.file], false)
        draft = created[0]
        if (draft === undefined) return { ok: false, reason: 'failed' }
      }
      annotation = {
        id: annotationId(),
        element: input.element,
        comment,
        styles: input.styles,
        file: input.file,
        previewUrl: draft?.previewUrl,
        attachmentId: draft?.id,
      }
      addAnnotation(sessionId, annotation)
      const count = annotationCount(sessionId)
      const inserted = await syncAnnotationChip(
        scope,
        inputFace.state.getSnapshot(),
        annotationChipReference(sessionId, t('annotate.count', { count })),
        () => inputFace.state.getSnapshot(),
      )
      if (!inserted) {
        removeAnnotation(sessionId, annotation.id)
        if (draft !== undefined) conversation.releaseDraftAttachments([draft])
        return { ok: false, reason: 'failed' }
      }
      return { ok: true }
    } catch (error) {
      if (annotation !== undefined) removeAnnotation(sessionId, annotation.id)
      if (draft !== undefined) conversation.releaseDraftAttachments([draft])
      return { ok: false, reason: 'failed', message: error instanceof Error ? error.message : String(error) }
    }
  }
}
