// "Recent first" lists kept per browser (people mentioned, pages linked, emoji used). Storage failures are ignored.
const PREFIX = "os-docs:recent-";

export function readRecent<T>(name: string, valid: (x: unknown) => x is T): T[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PREFIX + name) ?? "[]");
    return Array.isArray(raw) ? raw.filter(valid) : [];
  } catch {
    return [];
  }
}

export function pushRecent<T>(name: string, item: T, id: (x: T) => string, valid: (x: unknown) => x is T, max = 8): void {
  const list = [item, ...readRecent(name, valid).filter((x) => id(x) !== id(item))].slice(0, max);
  try {
    localStorage.setItem(PREFIX + name, JSON.stringify(list));
  } catch {
    /* private mode or quota: recents are a nicety */
  }
}

export const hasStrings = (x: unknown, ...keys: string[]): boolean =>
  !!x && typeof x === "object" && keys.every((k) => typeof (x as Record<string, unknown>)[k] === "string");
