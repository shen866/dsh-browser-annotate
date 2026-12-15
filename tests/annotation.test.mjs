import test from 'node:test'
import assert from 'node:assert/strict'
import { createAnnotationStager } from '../src/client/annotation/stage.ts'
import { createAnnotationSource } from '../src/client/annotation/composerSource.ts'
import { annotationsOf, clearAnnotations, updateAnnotationComment } from '../src/client/annotation/composerStore.ts'
import { removeAnnotationChip, ANNOTATION_CLIPBOARD, ANNOTATION_SOURCE } from '../src/client/annotation/composerChip.ts'
import { isHighlight } from '../src/client/annotation/types.ts'
import * as locales from '../src/client/locales.ts'

const input = {
  element: {
    id: 'sample', classes: 'card', tag: 'div', selector: '#sample', xpath: '/div[1]',
    rect: { x: 0, y: 0, width: 90, height: 50 }, text: 'Hello', html: '<div>Hello</div>',
    url: 'https://example.test/', title: 'Example', anchor: 'data-dsh-annotation-123',
  },
  styles: [{ property: 'width', before: '90px', after: '100px' }],
  comment: 'Make wider', file: new File(['test'], 'example.png'), filename: 'example.png',
}

function session(id, phase = 'plain', accepted = true) {
  const state = { phase, draft: 'keep', draftRev: 3, occurrences: [] }
  const released = []
  const spans = []
  let created = 0
  const conversation = {
    createDrafts: () => [{ id: String(++created) }],
    releaseDraftAttachments: drafts => released.push(...drafts),
    input: { for: () => ({ state: { getSnapshot: () => state }, focus() {} }) },
  }
  const scope = {
    get: () => conversation,
    emit(name, { span, reference }) {
      assert.equal(name, 'slash/input-insert-reference')
      spans.push(span)
      if (!accepted) return
      state.draft = reference.clipboardText + state.draft.slice(span.end)
      state.occurrences = [{ ...reference, offset: 0 }]
      state.draftRev++
    },
  }
  const ctx = { get: () => ({ scope: () => scope, binding: () => ({}) }) }
  return {
    state, released, spans, created: () => created,
    stage: createAnnotationStager(ctx, id, (_, { count }) => String(count)),
  }
}

test('staging keeps one leading chip and preserves text, session scope and image order', async () => {
  const a = session('a')
  assert.deepEqual(await a.stage(input), { ok: true })
  assert.deepEqual(await a.stage({ ...input, file: undefined, comment: 'second' }), { ok: true })
  assert.equal(a.created(), 1)
  assert.equal(a.state.draft, ANNOTATION_CLIPBOARD + 'keep')
  assert.deepEqual(a.spans, [{ start: 0, end: 0, draftRev: 3 }, { start: 0, end: 1, draftRev: 4 }])
  assert.equal(a.state.occurrences[0].label, '2')
  const { codec } = createAnnotationSource()
  updateAnnotationComment('a', annotationsOf('a').annotations[0].id, 'edited')
  const text = await codec.serialize('a')
  assert.match(text, /Screenshot: attached.*width: 90px -> 100px.*edited.*Screenshot: unavailable.*second/s)
  assert.doesNotMatch(text, /data-dsh-annotation|HTML:|URL:|example\.test|<div>|Page: Example|Selected text:|Hello/)
  assert.equal(await codec.serialize('b'), '')
  clearAnnotations('a')
})

test('busy composer does not register a screenshot', async () => {
  const busy = session('busy', 'sending')
  assert.deepEqual(await busy.stage(input), { ok: false, reason: 'busy' })
  assert.equal(busy.created(), 0)
})

test('failed chip insertion releases the inline draft and rolls back the group', async () => {
  const rejected = session('reject', 'plain', false)
  assert.deepEqual(await rejected.stage(input), { ok: false, reason: 'failed' })
  assert.deepEqual(rejected.released, [{ id: '1' }])
  assert.equal(annotationsOf('reject').annotations.length, 0)
})

test('chip removal never clears user text when the editor declines the command', async () => {
  const state = { draft: ANNOTATION_CLIPBOARD + 'keep', occurrences: [{ source: ANNOTATION_SOURCE, offset: 0 }], draftRev: 5 }
  await removeAnnotationChip({ emit() {} }, { setDraft: () => assert.fail() }, state, () => state)
})

test('guest rectangles must be finite and non-negative in size', () => {
  assert.equal(isHighlight(input.element), true)
  for (const invalid of [{ x: NaN }, { width: -1 }, { height: Infinity }]) {
    assert.equal(isHighlight({ selector: 'div', rect: { ...input.element.rect, ...invalid } }), false)
  }
})

test('all eight dictionaries include every UI label', () => {
  assert.equal(Object.keys(locales).length, 8)
  for (const dictionary of Object.values(locales)) {
    assert.deepEqual(Object.keys(dictionary).sort(), Object.keys(locales.zh).sort())
  }
})

test('style-only annotations retain the CSS diff and omit the empty comment block', async () => {
  const draft = session('styles')
  const { codec } = createAnnotationSource()
  assert.deepEqual(await draft.stage({ ...input, comment: '  ', file: undefined }), { ok: true })
  const text = await codec.serialize('styles')
  assert.match(text, /Style changes:\n- width: 90px -> 100px/)
  assert.doesNotMatch(text, /Comment:/)
  assert.equal(draft.created(), 0)
  clearAnnotations('styles')
})

test('a screenshot alone cannot create an empty annotation', async () => {
  const draft = session('empty')
  assert.deepEqual(await draft.stage({ ...input, comment: '  ', styles: [] }), { ok: false, reason: 'empty' })
  assert.equal(draft.created(), 0)
  assert.equal(draft.spans.length, 0)
})
