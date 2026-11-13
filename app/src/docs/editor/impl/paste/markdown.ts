// Markdown → HTML our schema parses. GFM, raw HTML stays text (never parsed), GitHub alerts become panels.
// Loaded lazily (lazy.ts): marked and DOMPurify stay out of the editor chunk.
import { Marked, type Tokens } from "marked";
import DOMPurify from "dompurify";

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const ALERTS: Record<string, string> = { NOTE: "note", TIP: "tip", IMPORTANT: "info", WARNING: "warning", CAUTION: "error" };

const md = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    html: (t: Tokens.HTML | Tokens.Tag) => escape(t.text),
    code(t: Tokens.Code) {
      const lang = (t.lang ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
      if (lang === "mermaid") return `<div data-type="diagram"><pre>${escape(t.text)}</pre></div>`;
      const attr = lang ? ` data-language="${escape(lang)}"` : "";
      return `<pre${attr}><code>${escape(t.text)}</code></pre>`;
    },
    blockquote(t: Tokens.Blockquote) {
      const m = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*\n?/i.exec(t.text);
      if (!m) return false;
      const body = this.parser.parse(new Marked({ gfm: true }).lexer(t.text.slice(m[0].length)));
      return `<div data-type="panel" data-kind="${ALERTS[m[1].toUpperCase()]}">${body || "<p></p>"}</div>`;
    },
  },
});

export function markdownToHtml(text: string): string {
  return md.parse(text, { async: false }) as string;
}

/** Markdown → sanitized HTML, ready for cleanPastedHtml / insertContent. */
export function markdownToSafeHtml(text: string): string {
  return DOMPurify.sanitize(markdownToHtml(text));
}
