// Remembers the rendered height of lazy block output (math, diagrams) so the next paint reserves it.
const KEY = "omega-star.docs.reserve.v1";
const MAX = 300;
let table: Record<string, number> | null = null;

function load(): Record<string, number> {
  if (table) return table;
  try {
    table = JSON.parse(localStorage.getItem(KEY) || "{}") as Record<string, number>;
  } catch {
    table = {};
  }
  return table;
}

/** FNV-1a: a short stable key for a source string. */
export function sourceKey(kind: string, source: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < source.length; i += 1) {
    h ^= source.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${kind}:${(h >>> 0).toString(36)}:${source.length}`;
}

export function reservedHeight(key: string): number | undefined {
  return load()[key];
}

export function rememberHeight(key: string, px: number): void {
  const t = load();
  if (!(px > 0) || t[key] === Math.round(px)) return;
  delete t[key];
  t[key] = Math.round(px);
  const keys = Object.keys(t);
  for (let i = 0; i < keys.length - MAX; i += 1) delete t[keys[i]];
  try {
    localStorage.setItem(KEY, JSON.stringify(t));
  } catch {
    /* storage full or blocked: reservations are an optimisation only */
  }
}
