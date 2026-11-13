// Input rules: `//` → today's date (+ picker), `$…$` → inline math, `:shortcode:` → emoji once the data is loaded.
import { InputRule, type InputRuleMatch } from "@tiptap/core";
import { popKey } from "./state";
import { todayIso } from "./dates";
import { emojiData, rememberEmoji } from "./emoji";

/** `$x^2$` just closed by its second `$`: the opening `$` follows a space/punctuation, no spaces inside the edges. */
const MATH_RE = /(^|[^\w$\\])\$([^\s$](?:[^$\n]*[^\s$\\])?)\$$/;
const MONEY = /^[-+(]?[\d.,]+[kKmMbB%]?(?:\s*[-–]\s*)?$/;
const AMOUNT_THEN_WORD = /^\d[\d.,]*[kKmMbB]?\s+[A-Za-z]/;

/** False for prices and amounts ("$5$", "$5-$", "$5 and$"): only real formulas become math. */
export function looksLikeMath(tex: string): boolean {
  return !!tex.trim() && !MONEY.test(tex) && !AMOUNT_THEN_WORD.test(tex);
}

export function findInlineMath(text: string): InputRuleMatch | null {
  const m = MATH_RE.exec(text);
  if (!m || !looksLikeMath(m[2])) return null;
  const index = m.index + m[1].length;
  return { index, text: text.slice(index), data: { latex: m[2] } };
}

export function mathRule(): InputRule {
  return new InputRule({
    find: findInlineMath,
    handler: ({ state, range, match }) => {
      const latex = String((match.data as { latex?: string } | undefined)?.latex ?? "");
      state.tr.replaceWith(range.from, range.to, state.schema.nodes.math.create({ latex }));
    },
  });
}

/** `//` at the start of a word (not in URLs like `https://`). */
export const DATE_RE = /(?:^|[\s(\u00a0])(\/\/)$/;

export function dateRule(): InputRule {
  return new InputRule({
    find: DATE_RE,
    handler: ({ state, range }) => {
      const from = range.to - 2;
      state.tr.replaceWith(from, range.to, state.schema.nodes.date.create({ date: todayIso() }));
      state.tr.setMeta(popKey, { kind: "date", passive: true, isNew: true });
    },
  });
}

export const SHORTCODE_RE = /(?:^|[\s(\u00a0])(:([a-z0-9_+-]{2,64}):)$/;

export function emojiRule(): InputRule {
  return new InputRule({
    find: SHORTCODE_RE,
    handler: ({ state, range, match }) => {
      const e = emojiData()?.byName.get(match[2] ?? "");
      if (!e) return null;
      rememberEmoji(e);
      state.tr.replaceWith(range.to - (match[1] ?? "").length, range.to, state.schema.nodes.emoji.create({ char: e.char, name: e.name }));
    },
  });
}
