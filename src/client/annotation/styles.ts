/** Host-side helpers for reading and editing one annotated element's CSS. */
import { isRect } from './types.ts'
import type { GuestStylePatch, GuestStyleSnapshot } from './guest.ts'

/**
 * Computed properties shown in the style form, in display order. The form is
 * limited to these rows; the element's other styles stay untouched.
 */
export const STYLE_PROPERTIES: readonly string[] = [
  'display',
  'position',
  'width',
  'height',
  'margin',
  'padding',
  'color',
  'background-color',
  'font-family',
  'font-size',
  'font-weight',
  'line-height',
  'letter-spacing',
  'text-align',
  'border',
  'border-radius',
  'box-shadow',
  'opacity',
  'overflow',
  'z-index',
  'transform',
  'flex-direction',
  'justify-content',
  'align-items',
  'gap',
]

/** Collapse whitespace and normalize a value for comparison, not display. */
export function normalizeStyleValue(value: string): string {
  return value
    .toLowerCase()
    .replace(/!\s*important\s*$/u, '!important')
    .replace(/\s+/gu, ' ')
    .replace(/\s*,\s*/gu, ',')
    .trim()
}

/** Whether a guest reply is a style snapshot. */
export function isGuestStyleSnapshot(value: unknown): value is GuestStyleSnapshot {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<GuestStyleSnapshot>
  return Array.isArray(candidate.computed)
    && Array.isArray(candidate.inline)
    && candidate.computed.every(entry => isNamedStyleValue(entry))
    && candidate.inline.every(entry => isNamedStyleValue(entry))
}

/** Whether a guest reply is a style patch result. */
export function isGuestStylePatch(value: unknown): value is GuestStylePatch {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<GuestStylePatch>
  return Array.isArray(candidate.results) && candidate.results.every(isPropertyStyleValue)
    && Array.isArray(candidate.rejected) && candidate.rejected.every(name => typeof name === 'string')
    && (candidate.rect === null || isRect(candidate.rect))
}

function isNamedStyleValue(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as { readonly name?: unknown; readonly value?: unknown }
  return typeof candidate.name === 'string' && typeof candidate.value === 'string'
}

function isPropertyStyleValue(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as { readonly property?: unknown; readonly value?: unknown }
  return typeof candidate.property === 'string' && typeof candidate.value === 'string'
}
