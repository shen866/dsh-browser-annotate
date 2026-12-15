/** Insert, relabel, and remove the composer's page-annotation reference chip. */

/** Reference source name carried by every annotation chip. */
export const ANNOTATION_SOURCE = 'browser-page-annotation'

/** Clipboard projection of the chip: zero-width, non-whitespace text keeps Send
 * enabled without showing an attachment or a visible character in the draft. */
export const ANNOTATION_CLIPBOARD = '\u200B'

interface OccurrenceLike {
  readonly source: string
  readonly offset: number
  readonly label?: string
}

/** The input-state slice the chip helpers read. */
export interface ChipInputState {
  readonly draft: string
  readonly draftRev: number
  readonly occurrences: readonly OccurrenceLike[]
}

/** The input-action slice the chip helpers call. */
export interface ChipInputActions {
  addAttachments(ids: readonly string[]): boolean
  removeAttachment(id: string): void
  setDraft(text: string): void
}

/** The scoped event surface used to apply insert/consume commands. */
export interface ChipScope {
  emit(name: string, payload: unknown): unknown
}

/** One reference chip's owner projections. */
export interface AnnotationChipReference {
  readonly source: string
  readonly ref: string
  readonly label: string
  readonly appearance: 'session'
  readonly clipboardText: string
}

/** Build the chip projection for one count label. */
export function annotationChipReference(sessionId: string, label: string): AnnotationChipReference {
  return {
    source: ANNOTATION_SOURCE,
    ref: sessionId,
    label,
    appearance: 'session',
    clipboardText: ANNOTATION_CLIPBOARD,
  }
}

function own(state: ChipInputState): readonly OccurrenceLike[] {
  return state.occurrences.filter(occurrence => occurrence.source === ANNOTATION_SOURCE)
}

function nextTick(): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, 0) })
}

/**
 * Insert a missing chip or relabel an existing leading chip.
 * @param scope - session scope carrying the scoped input events.
 * @param state - current input state.
 * @param reference - chip owner projections (label includes the count).
 * @param verify - optional state reader used by staging to prove insertion.
 * @returns whether a chip exists or the insert was accepted.
 */
export async function syncAnnotationChip(
  scope: ChipScope,
  state: ChipInputState,
  reference: AnnotationChipReference,
  verify?: () => ChipInputState,
): Promise<boolean> {
  const occurrences = own(state)
  if (occurrences.length === 0) {
    // Keep the chip at the document start so its count label can be replaced
    // safely as annotations are added or removed.
    scope.emit('slash/input-insert-reference', {
      reference,
      span: { start: 0, end: 0, draftRev: state.draftRev },
    })
  } else if (occurrences.length === 1 && occurrences[0]?.offset === 0) {
    // The chip is the first document segment, so its detect span is [0, 1).
    // Replacing it refreshes the count while preserving text and other chips.
    scope.emit('slash/input-insert-reference', {
      reference,
      span: { start: 0, end: 1, draftRev: state.draftRev },
    })
  } else {
    // The user typed before the chip or duplicated it: leave the projection
    // alone rather than risk replacing their text with a speculative span.
    return true
  }
  if (verify === undefined) return true
  // The editor update is normally synchronous; allow a few task turns so a
  // just-committed Lexical update cannot be mistaken for a failed insert.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await nextTick()
    const found = own(verify()).find(occurrence => occurrence.label === undefined || occurrence.label === reference.label)
    if (found !== undefined) return true
  }
  return false
}

/**
 * Remove the annotation chip, falling back to a full clear only when the chip
 * is demonstrably the draft's entire content.
 * @param scope - session scope carrying the scoped input events.
 * @param actions - composer actions.
 * @param state - current input state.
 * @param verify - optional state reader used to confirm removal.
 */
export async function removeAnnotationChip(
  scope: ChipScope,
  actions: ChipInputActions,
  state: ChipInputState,
  verify?: () => ChipInputState,
): Promise<void> {
  const occurrences = own(state)
  const leading = occurrences.length === 1 && occurrences[0]?.offset === 0
  if (leading) {
    scope.emit('slash/input-consume-token', {
      guard: { kind: 'span', span: { start: 0, end: 1, draftRev: state.draftRev } },
    })
    if (verify !== undefined) await nextTick()
  }
  const current = verify?.() ?? state
  if (own(current).length > 0 && current.draft.trim() === ANNOTATION_CLIPBOARD.trim()) {
    // Safe full clear: the chip is the only content in the draft.
    actions.setDraft('')
  }
}
