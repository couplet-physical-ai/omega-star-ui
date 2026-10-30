// Just enough node-semver to check ranges offline: strict versions, `^ ~ >= > <= < =`, x-ranges, hyphen ranges
// and `||`. Prerelease versions only match a comparator with the same major.minor.patch and a prerelease.

const NUM = "0|[1-9]\\d*";
const PRE = `(?:${NUM}|\\d*[a-zA-Z-][0-9a-zA-Z-]*)`;
const STRICT = new RegExp(`^(${NUM})\\.(${NUM})\\.(${NUM})(?:-(${PRE}(?:\\.${PRE})*))?(?:\\+[0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*)?$`);
const PARTIAL = /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export interface Version {
  major: number;
  minor: number;
  patch: number;
  pre: string[];
}
type Op = ">=" | ">" | "<=" | "<" | "=";
type Comparator = { op: Op; v: Version };
type Partial = { nums: (number | null)[]; pre: string[] };

export function parseVersion(text: string): Version | null {
  const m = STRICT.exec(text.trim());
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ? m[4].split(".") : [] };
}

export const isStrictVersion = (text: string): boolean => parseVersion(text) !== null;

function comparePre(a: string[], b: string[]): number {
  if (!a.length || !b.length) return b.length - a.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const [x, y] = [a[i], b[i]];
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (x === y) continue;
    if (nx && ny) return +x - +y;
    if (nx !== ny) return nx ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return a.length - b.length;
}

export function compare(a: Version, b: Version): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch || comparePre(a.pre, b.pre);
}

function parsePartial(text: string): Partial | null {
  const m = PARTIAL.exec(text);
  if (!m) return null;
  const nums = [m[1], m[2], m[3]].map((s) => (s === undefined || /^[xX*]$/.test(s) ? null : +s));
  const firstWild = nums.indexOf(null);
  if (firstWild >= 0 && nums.slice(firstWild).some((n) => n !== null)) return null;
  return { nums, pre: m[4] ? m[4].split(".") : [] };
}

const ver = (major: number, minor = 0, patch = 0, pre: string[] = []): Version => ({ major, minor, patch, pre });
const floor = (p: Partial): Version => ver(p.nums[0] ?? 0, p.nums[1] ?? 0, p.nums[2] ?? 0, p.pre);
const known = (p: Partial): number => p.nums.filter((n) => n !== null).length;

/** The first version above every version `p` names (`1.2` → `1.3.0`, `1` → `2.0.0`). */
function bump(p: Partial, at: number): Version {
  const [a, b] = [p.nums[0] ?? 0, p.nums[1] ?? 0];
  if (at === 0) return ver(a + 1);
  if (at === 1) return ver(a, b + 1);
  return ver(a, b, (p.nums[2] ?? 0) + 1);
}

function caret(p: Partial): Comparator[] {
  const k = known(p);
  if (k === 0) return [];
  const [a, b] = [p.nums[0]!, p.nums[1]];
  const at = a > 0 || k === 1 ? 0 : b! > 0 || k === 2 ? 1 : 2;
  return [{ op: ">=", v: floor(p) }, { op: "<", v: bump(p, at) }];
}

function tilde(p: Partial): Comparator[] {
  const k = known(p);
  if (k === 0) return [];
  return [{ op: ">=", v: floor(p) }, { op: "<", v: bump(p, k === 1 ? 0 : 1) }];
}

function plain(p: Partial): Comparator[] {
  const k = known(p);
  if (k === 3) return [{ op: "=", v: floor(p) }];
  return k === 0 ? [] : [{ op: ">=", v: floor(p) }, { op: "<", v: bump(p, k - 1) }];
}

const NOTHING: Comparator[] = [{ op: "<", v: ver(0, 0, 0, ["0"]) }];

function relational(op: Op, p: Partial): Comparator[] {
  const k = known(p);
  if (k === 0) return op === ">" || op === "<" ? NOTHING : [];
  if (k === 3 || op === ">=" || op === "<") return [{ op, v: floor(p) }];
  return [{ op: op === ">" ? ">=" : "<", v: bump(p, k - 1) }];
}

function comparator(token: string): Comparator[] | null {
  const m = /^(\^|~>?|>=|<=|>|<|=)?\s*(.*)$/.exec(token)!;
  const p = parsePartial(m[2] || "*");
  if (!p) return null;
  const op = m[1] ?? "";
  if (op === "^") return caret(p);
  if (op.startsWith("~")) return tilde(p);
  if (op === "" || op === "=") return plain(p);
  return relational(op as Op, p);
}

/** `set.split(/\s+-\s+/)` in linear time: split at each " - ", the spaces around it dropped. */
function hyphenParts(set: string): string[] {
  const dash = /\s-\s/g;
  const parts: string[] = [];
  let at = 0;
  for (let m = dash.exec(set); m; m = dash.exec(set)) {
    parts.push(set.slice(at, m.index + 1).trimEnd());
    at = m.index + 2;
    while (at < set.length && /\s/.test(set[at])) at++;
    dash.lastIndex = at;
  }
  parts.push(set.slice(at));
  return parts;
}

function hyphen(set: string): Comparator[] | null {
  const [lo, hi] = hyphenParts(set);
  const a = parsePartial(lo);
  const b = parsePartial(hi);
  if (!a || !b) return null;
  const upper: Comparator = known(b) === 3 ? { op: "<=", v: floor(b) } : { op: "<", v: bump(b, known(b) - 1) };
  return [{ op: ">=", v: floor(a) }, ...(known(b) ? [upper] : [])];
}

function parseSet(set: string): Comparator[] | null {
  if (/\s-\s/.test(set)) return hyphen(set);
  const tokens = set.replace(/(\^|~>?|>=|<=|>|<|=)\s+/g, "$1").split(/\s+/).filter(Boolean);
  const parts = tokens.map(comparator);
  return parts.some((p) => p === null) ? null : (parts as Comparator[][]).flat();
}

/** Parses a range into OR-ed sets of AND-ed comparators, or null when it is not a valid range. */
export function parseRange(range: string): Comparator[][] | null {
  const sets = range.trim().split("||").map((s) => parseSet(s.trim()));
  return sets.some((s) => s === null) ? null : (sets as Comparator[][]);
}

export const isValidRange = (range: string): boolean => typeof range === "string" && parseRange(range) !== null;

const TEST: Record<Op, (c: number) => boolean> = {
  ">=": (c) => c >= 0,
  ">": (c) => c > 0,
  "<=": (c) => c <= 0,
  "<": (c) => c < 0,
  "=": (c) => c === 0,
};

function setAllows(set: Comparator[], v: Version): boolean {
  if (!set.every((c) => TEST[c.op](compare(v, c.v)))) return false;
  if (!v.pre.length) return true;
  return set.some((c) => c.v.pre.length > 0 && c.v.major === v.major && c.v.minor === v.minor && c.v.patch === v.patch);
}

/** True when `version` (strict) is in `range`. Invalid input is never satisfied. */
export function satisfies(version: string, range: string): boolean {
  const v = parseVersion(version);
  const sets = parseRange(range);
  return !!v && !!sets && sets.some((set) => setAllows(set, v));
}
