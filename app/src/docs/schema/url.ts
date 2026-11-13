// URL scheme check for url attrs (same rule as docmodel's sanitizer). No ProseMirror: static paint uses it.
const SAME_ORIGIN = /^(?:\/(?![/\\])|#)/;

/** No control characters, whitespace or backslash anywhere; then an allowed scheme, or (relative) a same-origin
 * path or fragment. Nothing is trimmed or repaired. */
export function urlAllowed(value: string, schemes: string[], relative = false): boolean {
  if (/[\u0000-\u001f\u007f\s\\]/.test(value)) return false;
  if (relative && SAME_ORIGIN.test(value)) return true;
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(value);
  return !!m && schemes.includes(m[1].toLowerCase());
}

/** The link mark's schemes (schema.json `link.href`; schema.test checks they agree). */
export const LINK_SCHEMES = ["http", "https", "mailto", "tel", "omegastar"];

/** The one rule for link hrefs (typed, pasted, autolinked, programmatic, rendered): no trimming, no repair. */
export const linkAllowed = (href: unknown): href is string => typeof href === "string" && href.length <= 2048 && urlAllowed(href, LINK_SCHEMES, true);
