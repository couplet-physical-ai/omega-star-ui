// Explicit-scheme linkifier (Tuesday's rules): only http(s) URLs link, sentence punctuation and unbalanced
// closing brackets stay text. Joining every segment's text reproduces the input.
export type TextSegment = { kind: "text"; text: string } | { kind: "url"; text: string; href: string };

const URL_RE = /https?:\/\/[^\s<>"'`\u00a0\u2018\u2019\u201c\u201d]+/gi;
const TRAILING_PUNCT = /[.,;:!?…]+$/;
const PAIRS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

function count(text: string, char: string): number {
  let total = 0;
  for (const c of text) if (c === char) total += 1;
  return total;
}

export function trimUrl(candidate: string): string {
  let url = candidate;
  for (;;) {
    const before = url;
    url = url.replace(TRAILING_PUNCT, "");
    const last = url.charAt(url.length - 1);
    const open = PAIRS[last];
    if (open !== undefined && count(url, last) > count(url, open)) url = url.slice(0, -1);
    if (url === before) return url;
  }
}

export function linkifySegments(text: string): TextSegment[] {
  if (!text || !/https?:\/\//i.test(text)) return text ? [{ kind: "text", text }] : [];
  const out: TextSegment[] = [];
  let position = 0;
  for (const match of text.matchAll(URL_RE)) {
    const start = match.index ?? 0;
    if (start > 0 && /[\p{L}\p{N}_]/u.test(text.charAt(start - 1))) continue;
    const url = trimUrl(match[0]);
    if (!/^https?:\/\/[^/?#\s]+\.[^/?#\s]/i.test(url) && !/^https?:\/\/localhost/i.test(url)) continue;
    if (start > position) out.push({ kind: "text", text: text.slice(position, start) });
    out.push({ kind: "url", text: url, href: url });
    position = start + url.length;
  }
  if (position < text.length) out.push({ kind: "text", text: text.slice(position) });
  return out;
}

export const SINGLE_URL = /^\s*https?:\/\/\S+\s*$/i;
