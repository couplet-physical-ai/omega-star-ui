// URL scheme check for url attrs (same rule as docmodel's sanitizer). No ProseMirror: static paint uses it.
export function urlAllowed(value: string, schemes: string[]): boolean {
  if (/[\u0000-\u001f\u007f\s\\]/.test(value)) return false;
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(value);
  return !!m && schemes.includes(m[1].toLowerCase());
}

/** The link mark's schemes (schema.json `link.href.schemes`; schema.test checks they agree). */
export const LINK_SCHEMES = ["http", "https", "mailto", "tel", "omegastar"];

/** The one rule for link hrefs (typed, pasted, autolinked, programmatic, rendered): no trimming, no repair. */
export const linkAllowed = (href: unknown): href is string => typeof href === "string" && href.length <= 2048 && urlAllowed(href, LINK_SCHEMES);
