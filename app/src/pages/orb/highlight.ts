// OrbLang syntax colouring for the overlay editor: a small HCL-like tokenizer (blocks, strings
// with ${…}, numbers with units like 4.2 m or 23.7 Nm, comments, references). Keyword and unit
// lists follow Orb Studio's (app/src/lib/editor/orblang.ts) and docs/language.md.

export type TokenType =
  | "comment"
  | "string"
  | "interp"
  | "number"
  | "unit"
  | "keyword"
  | "decl"
  | "atom"
  | "ref"
  | "attr"
  | "label"
  | "punct"
  | "text";

export interface Token {
  type: TokenType;
  text: string;
}

export const BLOCK_KEYWORDS = new Set([
  "part", "assembly", "link", "joint", "visual", "collision", "sensor", "site", "zone", "fixture", "item",
  "lifecycle", "process", "step", "seam", "module", "capture", "timeline", "track", "joints", "attach",
  "detach", "show", "hide", "set", "phase", "event", "camera", "shot", "native", "source", "include",
]);
export const DECL_KEYWORDS = new Set(["let", "param"]);
export const ATOMS = new Set(["true", "false", "null"]);
export const REF_ROOTS = new Set(["part", "assembly", "site", "item", "lifecycle", "process", "seam", "zone", "fixture", "capture", "timeline", "camera"]);
export const UNITS = new Set([
  "kg", "g", "m", "cm", "mm", "km", "inch", "ft", "s", "ms", "min", "h", "rad", "deg", "N", "Nm", "J", "W",
  "Pa", "Hz", "A", "V", "K", "rpm", "m2", "kg*m2", "m/s", "m/s2", "rad/s", "Nm/rad", "Nm*s/rad", "N/m", "kg/m3",
]);

const NUM = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const IDENT = /^[A-Za-z_][\w-]*/;
const UNIT = /^[A-Za-z][A-Za-z0-9]*(?:[*/][A-Za-z][A-Za-z0-9]*)*/;

/** Tokens of one source; strings and comments never span lines in OrbLang except heredoc-free strings. */
export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  const push = (type: TokenType, text: string) => {
    if (!text) return;
    out.push({ type, text });
  };
  let i = 0;
  let lineStart = true; // at the start of a statement: a keyword or attribute name may follow
  let afterNumber = false; // a unit may follow
  let afterBlockKw = false; // a "label" or a bare label may follow
  const n = src.length;
  while (i < n) {
    const rest = src.slice(i, i + 200);
    const ch = src[i];
    if (ch === "\n") {
      push("text", "\n");
      i++;
      lineStart = true;
      afterNumber = false;
      afterBlockKw = false;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r") {
      let j = i;
      while (j < n && (src[j] === " " || src[j] === "\t" || src[j] === "\r")) j++;
      push("text", src.slice(i, j));
      i = j;
      continue;
    }
    if (ch === "#" || (ch === "/" && src[i + 1] === "/")) {
      let j = src.indexOf("\n", i);
      if (j < 0) j = n;
      push("comment", src.slice(i, j));
      i = j;
      continue;
    }
    if (ch === '"') {
      // a string, with ${…} interpolations coloured apart
      let j = i + 1;
      let segStart = i;
      while (j < n && src[j] !== '"' && src[j] !== "\n") {
        if (src[j] === "\\") {
          j += 2;
          continue;
        }
        if (src[j] === "$" && src[j + 1] === "{") {
          push(afterBlockKw ? "label" : "string", src.slice(segStart, j));
          let depth = 0;
          let k = j + 1;
          for (; k < n && src[k] !== "\n"; k++) {
            if (src[k] === "{") depth++;
            else if (src[k] === "}" && --depth === 0) break;
          }
          push("interp", src.slice(j, Math.min(k + 1, n)));
          j = k + 1;
          segStart = j;
          continue;
        }
        j++;
      }
      if (src[j] === '"') j++;
      push(afterBlockKw ? "label" : "string", src.slice(segStart, j));
      i = j;
      lineStart = false;
      afterNumber = false;
      continue;
    }
    let m: RegExpExecArray | null;
    if ((m = NUM.exec(rest)) && !(ch === "-" && afterOperand(out))) {
      push("number", m[0]);
      i += m[0].length;
      afterNumber = true;
      lineStart = false;
      afterBlockKw = false;
      continue;
    }
    if (afterNumber && (m = UNIT.exec(rest)) && UNITS.has(m[0])) {
      push("unit", m[0]);
      i += m[0].length;
      afterNumber = false;
      continue;
    }
    if ((m = IDENT.exec(rest))) {
      const word = m[0];
      const next = src.slice(i + word.length).match(/^[ \t]*(\S)/)?.[1] ?? "";
      const path = REF_ROOTS.has(word) && src[i + word.length] === "." ? /^[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)+/.exec(rest) : null;
      let type: TokenType = "text";
      let text = word;
      if (ATOMS.has(word)) type = "atom";
      else if (lineStart && DECL_KEYWORDS.has(word)) type = "decl";
      else if (lineStart && next === "=") type = "attr";
      // a block (`part "x" {`, `module go2_leg {`) or a module instance (`go2_leg "FL" { … }`)
      else if (lineStart && (next === '"' || next === "{" || (BLOCK_KEYWORDS.has(word) && /[A-Za-z_]/.test(next)))) type = "keyword";
      else if (afterBlockKw) type = "label";
      else if (path) {
        type = "ref";
        text = path[0];
      }
      push(type, text);
      i += text.length;
      afterBlockKw = type === "keyword";
      lineStart = false;
      afterNumber = false;
      continue;
    }
    // punctuation; `{` `}` `;` start a new statement (several attributes may share a line)
    push("punct", ch);
    lineStart = ch === "{" || ch === "}" || ch === ";";
    afterNumber = ch === "]" || ch === ")"; // [1, 2, 3] mm
    afterBlockKw = false;
    i++;
  }
  // An attribute value ends at its expression: "effort = 23.7 Nm  velocity = 30.1 rad/s".
  return markSharedLineAttrs(out);
}

function afterOperand(out: Token[]): boolean {
  for (let k = out.length - 1; k >= 0; k--) {
    const t = out[k];
    if (t.type === "text" && /^\s+$/.test(t.text) && !t.text.includes("\n")) continue;
    return t.type === "number" || t.type === "unit" || t.type === "ref" || (t.type === "punct" && /[)\]]/.test(t.text));
  }
  return false;
}

/** `x = 1 m  y = 2 m`: the second name is an attribute too (followed by `=`), not plain text. */
function markSharedLineAttrs(tokens: Token[]): Token[] {
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.type !== "text" || !/^[A-Za-z_][\w-]*$/.test(t.text)) continue;
    let j = k + 1;
    while (j < tokens.length && tokens[j].type === "text" && /^[ \t]+$/.test(tokens[j].text)) j++;
    if (tokens[j]?.type === "punct" && tokens[j].text === "=" && tokens[j + 1]?.text !== "=") t.type = "attr";
  }
  return tokens;
}

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
export const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ESC[c]);

/** HTML for the overlay <pre>: spans with `tk-<type>` classes. A trailing newline keeps the last line's height. */
export function highlightHtml(src: string): string {
  let html = "";
  for (const t of tokenize(src)) html += t.type === "text" ? escapeHtml(t.text) : `<span class="tk-${t.type}">${escapeHtml(t.text)}</span>`;
  return html + "\n";
}
