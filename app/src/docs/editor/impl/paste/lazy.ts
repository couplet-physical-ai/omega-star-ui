// The markdown parser (marked + DOMPurify) loads on first editor focus, so paste and insertContent find it ready.
type Markdown = typeof import("./markdown");

let mod: Markdown | null = null;
let pending: Promise<Markdown> | null = null;

export const markdownReady = (): Markdown | null => mod;

export function loadMarkdown(): Promise<Markdown> {
  pending ??= import("./markdown").then((m) => (mod = m));
  return pending;
}
