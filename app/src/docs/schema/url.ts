// URL scheme check for url attrs (same rule as docmodel's sanitizer). No ProseMirror: static paint uses it.
export function urlAllowed(value: string, schemes: string[]): boolean {
  if (/[\u0000-\u001f\u007f\s\\]/.test(value)) return false;
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(value);
  return !!m && schemes.includes(m[1].toLowerCase());
}
