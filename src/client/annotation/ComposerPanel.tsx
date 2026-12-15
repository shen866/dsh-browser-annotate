/** Floating annotation list opened from the composer's page-annotation chip. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import {
  IconEditOutlineRegular,
  IconTrashOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import {
  annotationCount, annotationsOf, clearAnnotations, removeAnnotation, setAnnotationsOpen,
  subscribeAnnotations, updateAnnotationComment, type BrowserPageAnnotation,
} from './composerStore.ts'
import {
  ANNOTATION_SOURCE, annotationChipReference, removeAnnotationChip, syncAnnotationChip,
  type ChipInputActions, type ChipInputState, type ChipScope,
} from './composerChip.ts'
import css from '../view/Browser.module.css'

/** Keys this panel reads from the Browser dictionary. */
type PanelKey =
  | 'annotate.panel' | 'annotate.count' | 'annotate.edit' | 'annotate.delete'
  | 'annotate.save' | 'annotate.cancelEdit' | 'annotate.closePanel' | 'annotate.removeAll'
  | 'annotate.screenshot' | 'annotate.styles' | 'annotate.excerpt'

interface PanelInputState extends ChipInputState {
  readonly phase: string
  /** Draft attachment ids; absent on input states without attachments. */
  readonly attachmentIds?: readonly string[]
}

interface PanelProps {
  readonly sessionId: string
  readonly t: (key: PanelKey, params?: Record<string, unknown>) => string
  readonly useInput: <T>(selector: (state: PanelInputState) => T) => T
  readonly inputActions: ChipInputActions
  readonly scope: ChipScope | undefined
  readonly releaseAttachment: (id: string) => void
  /** Whether one localized composer button label is a send/steer action. */
  readonly isSendLabel: (label: string) => boolean
}

/** Friendly element kind used by the row chip. */
function elementKind(annotation: BrowserPageAnnotation): string {
  const tag = annotation.element.tag.toLowerCase()
  if (/^h[1-6]$/u.test(tag)) return 'heading'
  return tag
}

/** Render the annotation list while the user has it open. */
export function ComposerPanel(props: PanelProps): ReactNode {
  const { sessionId, t, useInput, inputActions, scope, releaseAttachment, isSendLabel } = props
  const group = useSyncExternalStore(subscribeAnnotations, () => annotationsOf(sessionId),
    () => annotationsOf(sessionId))
  const input = useInput(state => state)
  const inputRef = useRef(input)
  inputRef.current = input
  const seenChip = useRef(false)
  const hostRef = useRef<HTMLSpanElement>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')

  const phase = input.phase
  const hasChip = input.occurrences.some(occurrence => occurrence.source === ANNOTATION_SOURCE)

  useEffect(() => {
    if (phase !== 'plain' && group.open) setAnnotationsOpen(sessionId, false)
  }, [phase, group.open, sessionId])

  useEffect(() => {
    // A menu can consume Enter without starting a send. Wait until the
    // dispatch finishes, then detach only our own images from editable drafts.
    // The same path handles rejected submissions, keeping the drafts for retry.
    if (!hasChip || phase !== 'plain' || !input.attachmentIds?.length) return
    const temporary = group.annotations.flatMap(({ attachmentId }) =>
      attachmentId && input.attachmentIds?.includes(attachmentId) ? [attachmentId] : [])
    if (!temporary.length) return
    const timer = window.setTimeout(() => {
      if (inputRef.current.phase !== 'plain') return
      for (const id of temporary) inputActions.removeAttachment(id)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [phase, hasChip, input.attachmentIds, group.annotations, inputActions])

  useEffect(() => {
    if (hasChip) { seenChip.current = true; return }
    if (!seenChip.current) return
    seenChip.current = false
    const removed = clearAnnotations(sessionId)
    for (const annotation of removed) {
      if (annotation.attachmentId === undefined) continue
      inputActions.removeAttachment(annotation.attachmentId)
      releaseAttachment(annotation.attachmentId)
    }
  }, [hasChip, sessionId, inputActions, releaseAttachment])

  // The screenshot drafts stay inline and out of the attachment rail. Add
  // them to the composer only at the moment a send is initiated, where the
  // input machine samples the attachment list; the panel remains the only
  // place the screenshots are shown while editing.
  useEffect(() => {
    const host = hostRef.current
    const card = host?.closest('[data-composer-card]')
    if (!(card instanceof HTMLElement)) return
    const flush = (): void => {
      const current = inputRef.current
      if (current.phase !== 'plain' || !current.occurrences.some(item => item.source === ANNOTATION_SOURCE)) return
      const ids = annotationsOf(sessionId).annotations.flatMap(annotation =>
        annotation.attachmentId !== undefined && !(current.attachmentIds ?? []).includes(annotation.attachmentId)
          ? [annotation.attachmentId]
          : [])
      if (ids.length > 0) inputActions.addAttachments(ids)
    }
    const onClick = (event: Event): void => {
      const target = event.target
      if (!(target instanceof Element)) return
      const button = target.closest('button')
      if (button === null || (button as HTMLButtonElement).disabled) return
      const label = button.getAttribute('aria-label')
      if (label === null || !isSendLabel(label)) return
      flush()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest('[data-browser-annotation-panel]') !== null) return
      if (target.closest('[contenteditable="true"]') === null) return
      flush()
    }
    card.addEventListener('click', onClick, true)
    card.addEventListener('keydown', onKeyDown, true)
    return () => {
      card.removeEventListener('click', onClick, true)
      card.removeEventListener('keydown', onKeyDown, true)
    }
  }, [sessionId, inputActions, isSendLabel])

  const count = group.annotations.length
  const open = group.open && group.annotations.length > 0

  const close = (): void => { setAnnotationsOpen(sessionId, false) }

  const takeOut = (annotation: BrowserPageAnnotation): void => {
    if (annotation.attachmentId !== undefined) {
      inputActions.removeAttachment(annotation.attachmentId)
      releaseAttachment(annotation.attachmentId)
    }
  }

  const removeOne = (id: string): void => {
    const removed = removeAnnotation(sessionId, id)
    if (removed === undefined) return
    if (editingId === id) setEditingId(null)
    takeOut(removed)
    const remaining = annotationCount(sessionId)
    if (scope !== undefined) {
      if (remaining === 0) {
        void removeAnnotationChip(scope, inputActions, inputRef.current, () => inputRef.current)
        setAnnotationsOpen(sessionId, false)
      } else {
        void syncAnnotationChip(
          scope,
          inputRef.current,
          annotationChipReference(sessionId, t('annotate.count', { count: remaining })),
          () => inputRef.current,
        )
      }
    }
  }

  const clearAll = (): void => {
    const removed = clearAnnotations(sessionId)
    for (const annotation of removed) takeOut(annotation)
    setEditingId(null)
    if (scope !== undefined) {
      void removeAnnotationChip(scope, inputActions, inputRef.current, () => inputRef.current)
    }
    close()
  }

  const beginEdit = (annotation: BrowserPageAnnotation): void => {
    setEditingId(annotation.id)
    setEditText(annotation.comment)
  }

  const canSaveEdit = editText.trim() !== '' || group.annotations.some(item => item.id === editingId && item.styles.length > 0)
  const saveEdit = (): void => {
    if (editingId === null || !canSaveEdit) return
    updateAnnotationComment(sessionId, editingId, editText.trim())
    setEditingId(null)
  }

  return (
    <>
      <span ref={hostRef} hidden data-browser-annotation-host />
      {open && (
        <section
          className={css.annotationsPanel}
          data-browser-annotation-panel=""
          role="dialog"
          aria-label={t('annotate.panel')}
          onMouseDown={(event) => { event.stopPropagation() }}
          onPointerDown={(event) => { event.stopPropagation() }}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) close()
          }}
        >
          <header className={css.annotationsHead}>
            <span className={css.annotationsTitle}>{t('annotate.count', { count })}</span>
            <button
              type="button"
              className={css.annotationIconButton}
              aria-label={t('annotate.removeAll')}
              title={t('annotate.removeAll')}
              onClick={clearAll}
            ><IconTrashOutlineRegular size={14} /></button>
            <button
              type="button"
              className={css.annotationIconButton}
              aria-label={t('annotate.closePanel')}
              title={t('annotate.closePanel')}
              onClick={close}
            >×</button>
          </header>
          <div className={css.annotationsList}>
            {group.annotations.map(annotation => (
              <article key={annotation.id} className={css.annotationItem}>
                <div className={css.annotationRow}>
                  {annotation.previewUrl === undefined
                    ? <span className={css.annotationThumbPlaceholder} aria-hidden>{annotation.element.tag.slice(0, 4)}</span>
                    : <img className={css.annotationThumb} src={annotation.previewUrl} alt={t('annotate.screenshot')} />}
                  <div className={css.annotationMeta}>
                    <span className={css.annotationKind}>{elementKind(annotation)}</span>
                    <span className={css.annotationSelector} title={annotation.element.selector}>{annotation.element.selector}</span>
                  </div>
                  <div className={css.annotationRowActions}>
                    <button
                      type="button"
                      className={css.annotationIconButton}
                      aria-label={t('annotate.edit')}
                      title={t('annotate.edit')}
                      onClick={() => { beginEdit(annotation) }}
                    ><IconEditOutlineRegular size={14} /></button>
                    <button
                      type="button"
                      className={css.annotationIconButton}
                      aria-label={t('annotate.delete')}
                      title={t('annotate.delete')}
                      onClick={() => { removeOne(annotation.id) }}
                    ><IconTrashOutlineRegular size={14} /></button>
                  </div>
                </div>
                {editingId === annotation.id
                  ? (
                    <div className={css.annotationEditBlock}>
                      <input
                        type="text"
                        className={css.annotationEditInput}
                        value={editText}
                        aria-label={t('annotate.edit')}
                        autoFocus
                        onChange={(event) => { setEditText(event.currentTarget.value) }}
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing) return
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            saveEdit()
                          } else if (event.key === 'Escape') {
                            event.preventDefault()
                            event.stopPropagation()
                            setEditingId(null)
                          }
                        }}
                      />
                      <div className={css.annotationEditActions}>
                        <button type="button" className={css.annotationTextButton} onClick={() => { setEditingId(null) }}>
                          {t('annotate.cancelEdit')}
                        </button>
                        <button type="button" className={css.annotationTextButtonPrimary} disabled={!canSaveEdit} onClick={saveEdit}>
                          {t('annotate.save')}
                        </button>
                      </div>
                    </div>
                  )
                  : annotation.comment.trim() && <p className={css.annotationComment}>{annotation.comment}</p>}
                {annotation.element.text && <blockquote className={css.annotationComment}>
                  {t('annotate.excerpt')} · {annotation.element.text}
                </blockquote>}
                {annotation.styles.length > 0 && (
                  <ul className={css.annotationStyleList} aria-label={t('annotate.styles')}>
                    {annotation.styles.map(change => (
                      <li
                        key={change.property}
                        className={css.annotationStyleItem}
                        title={`${change.property}: ${change.before === '' ? '(unset)' : change.before} → ${change.after}`}
                      >
                        <span className={css.annotationStyleProperty}>{change.property}</span>
                        <span className={css.annotationStyleTransition}>
                          <span className={css.annotationStyleBefore}>{change.before === '' ? '—' : change.before}</span>
                          <span className={css.annotationStyleArrow} aria-hidden>→</span>
                          <span className={css.annotationStyleAfter}>{change.after}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
    </>
  )
}
