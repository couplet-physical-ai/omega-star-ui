// Markdown → HTML our schema parses. GFM, raw HTML stays text (never parsed), GitHub alerts become panels.
import { Marked, type Tokens } from "marked";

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

const BLOCK = /^(?:[ \t]{0,3}(?:[-*+][ \t]+\S|\d{1,9}[.)][ \t]+\S|#{1,6}[ \t]+\S|>[ \t]?\S|```|~~~)|[ \t]*\|.*\|[ \t]*$)/m;
const INLINE = /(\*\*\S(?:[^*\n]*\S)?\*\*|__\S(?:[^_\n]*\S)?__|~~\S(?:[^~\n]*\S)?~~|`[^`\n]+`|\[[^\]\n]+\]\(\S+?\)|(?:^|\s)_\S(?:[^_\n]*\S)?_(?=\s|$|[.,;:!?])|(?:^|\s)\*\S(?:[^*\n]*\S)?\*(?=\s|$|[.,;:!?]))/;

/** True when pasted plain text reads as markdown (lists, headings, code, `**`…). */
export function looksLikeMarkdown(text: string): boolean {
  return BLOCK.test(text) || INLINE.test(text);
}
