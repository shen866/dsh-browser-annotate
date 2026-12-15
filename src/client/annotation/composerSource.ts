/** Input-trigger source backing the composer's page-annotation chip. */
import { annotationsOf, setAnnotationsOpen } from './composerStore.ts'
import { ANNOTATION_CLIPBOARD, ANNOTATION_SOURCE } from './composerChip.ts'
import { composeAnnotationGroup } from './message.ts'

/**
 * Registerable source with no menu candidates: the chip is inserted by the
 * Browser staging path, and the source supplies its model serialization and
 * click-to-open behavior.
 * @returns the input-trigger source object.
 */
export function createAnnotationSource(): {
  readonly trigger: '@'
  readonly name: string
  readonly order: number
  readonly showGroupTitle: boolean
  candidates(): Promise<readonly never[]>
  onPick(): undefined
  readonly codec: {
    clipboardText(): string
    serialize(ref: string): Promise<string>
  }
  openReference(_session: unknown, reference: { readonly ref: string }): boolean
} {
  return {
    trigger: '@',
    name: ANNOTATION_SOURCE,
    order: 100,
    showGroupTitle: false,
    candidates: async () => [],
    onPick: () => undefined,
    codec: {
      clipboardText: () => ANNOTATION_CLIPBOARD,
      serialize: async (ref) => composeAnnotationGroup(annotationsOf(ref).annotations),
    },
    openReference: (_session, reference) => {
      // Clicking the chip toggles the list, so a second click closes it.
      setAnnotationsOpen(reference.ref, !annotationsOf(reference.ref).open)
      return true
    },
  }
}
