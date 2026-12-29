import { DEFAULT_REF, sanitizeRef, slugifyRef } from "./config";

function normalise(raw, source) {
  const ref = sanitizeRef(raw);
  const trimmed = String(raw).trim();
  if (trimmed !== ref) {
    console.warn(
      `[flight-kiosk] Malformed shop ref from ${source}: "${trimmed}" was normalised to "${ref}".`
    );
  }
  return ref;
}

/**
 * Pure resolution of the shop ref from its two possible sources — the single
 * source of truth for the `?ref=` tracking decision, so it can be unit-tested
 * without a React renderer.
 *
 * Priority: URL `?ref=` > persisted value > DEFAULT_REF. Both sources are
 * sanitised. A malformed code (raw value different from the normalised one) is
 * never rewritten silently: a `console.warn` names both values so the partner
 * can fix their link. The normalised value is still used.
 * A URL ref that yields no code at all ("!!!", a name in Arabic) counts as
 * absent: it warns, but never replaces the shop the kiosk already knows.
 * `persist` tells the caller whether the value should be (re)written to storage
 * (only a fresh, readable URL ref is persisted).
 *
 * @param {{ urlRef?: string|null, storedRef?: string|null }} sources
 * @returns {{ ref: string, persist: boolean }}
 */
export function resolveShopRef({ urlRef, storedRef } = {}) {
  if (urlRef && String(urlRef).trim()) {
    if (slugifyRef(urlRef)) {
      return { ref: normalise(urlRef, "?ref="), persist: true };
    }
    console.warn(
      `[flight-kiosk] Malformed shop ref from ?ref=: "${String(urlRef).trim()}" has no letter (a-z) or digit and was ignored.`
    );
  }
  if (storedRef && String(storedRef).trim()) {
    return { ref: normalise(storedRef, "storage"), persist: false };
  }
  return { ref: DEFAULT_REF, persist: false };
}
