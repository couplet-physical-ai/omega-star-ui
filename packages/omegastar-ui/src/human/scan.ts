// Linear-time stand-ins for `\s*<tag>` regexes. A leading `\s*` rescans a run of spaces from every start
// (polynomial on library input), so these find the tag alone and trim the spaces before it: same results.

/** Where a tag next matches in `s` at or after `from`: [start, end), or null. */
export type FindTag = (s: string, from: number) => readonly [number, number] | null;

/** A tag regex as a `FindTag`. Its matches are never empty and never start with a space. */
export const findRe = (re: RegExp): FindTag => {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  return (s, from) => {
    g.lastIndex = from;
    const m = g.exec(s);
    return m ? [m.index, m.index + m[0].length] : null;
  };
};

/** `/\([^)]*\)/`: the first "(" that has a ")" after it. */
export const findParens: FindTag = (s, from) => {
  const a = s.indexOf("(", from);
  const b = a < 0 ? -1 : s.indexOf(")", a + 1);
  return b < 0 ? null : [a, b + 1];
};

/**
 * `s.replace(/\s*<tag>/g, rep)` (the first tag only when `once`), where the tag never starts with a space:
 * each tag found, with the spaces just before it, becomes `rep`.
 */
export function replaceSpaced(s: string, find: FindTag, rep = "", once = false): string {
  let out = "";
  let last = 0;
  for (let m = find(s, last); m; m = once ? null : find(s, last)) {
    out += s.slice(last, m[0]).trimEnd() + rep;
    last = m[1];
  }
  return out + s.slice(last);
}

/** `s.replace(/\s*<tag>/, "")`: the first tag and the spaces just before it dropped. */
export const dropSpaced = (s: string, find: FindTag): string => replaceSpaced(s, find, "", true);
