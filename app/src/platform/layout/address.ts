// Layout addresses (CONTRACT §3.1): `/`-joined `kind:id` segments from a root collection, e.g.
// `global/nav:home`, `page:inventory.sheet/section:stock`. Split on `/`, then the first `:`, then percent-decode.

export type AddressRoot = "global" | "space" | "page";

export interface AddressSegment {
  kind: string;
  id: string;
}

/** A parsed address: its root collection and the path below it (empty for a bare root such as `space`). */
export interface Address {
  root: AddressRoot;
  path: AddressSegment[];
}

export const NODE_ID = /^[a-z0-9][a-z0-9._:/~-]{0,127}$/;
const KIND = /^[a-z][a-z0-9_-]{0,31}$/;
const ROOTS: readonly string[] = ["global", "space", "page"];

const isRoot = (s: string): s is AddressRoot => ROOTS.includes(s);

function decode(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function parseSegment(raw: string): AddressSegment | null {
  const at = raw.indexOf(":");
  if (at <= 0) return null;
  const kind = raw.slice(0, at);
  const id = decode(raw.slice(at + 1));
  return KIND.test(kind) && id !== null && NODE_ID.test(id) ? { kind, id } : null;
}

/** The first segment: a bare root (`global`, `space`, `page`) or a root node (`space:<id>`, `page:<id>`). */
function parseHead(raw: string): Address | null {
  if (isRoot(raw)) return { root: raw, path: [] };
  const seg = parseSegment(raw);
  if (!seg || (seg.kind !== "space" && seg.kind !== "page")) return null;
  return { root: seg.kind, path: [seg] };
}

/** Parses an address; null when it is malformed (bad kind, bad id, bad encoding, empty segment). */
export function parseAddress(text: string): Address | null {
  const [head, ...rest] = text.split("/");
  const addr = parseHead(head);
  if (!addr) return null;
  if (addr.path.length === 0 && addr.root !== "global" && rest.length > 0) return null;
  for (const raw of rest) {
    const seg = parseSegment(raw);
    if (!seg) return null;
    addr.path.push(seg);
  }
  return addr;
}

/** One segment as written in an address: `kind:` + the id percent-encoded once. */
export const formatSegment = (s: AddressSegment): string => `${s.kind}:${encodeURIComponent(s.id)}`;

export function formatAddress(a: Address): string {
  const parts = a.path.map(formatSegment);
  const bare = a.root === "global" || a.path.length === 0;
  return bare ? [a.root, ...parts].join("/") : parts.join("/");
}

/** `page:<id>` for a page id (plugin ids such as `plugin:x/y` come out encoded). */
export const pageAddress = (pageId: string): string => formatSegment({ kind: "page", id: pageId });

/** The parent of an address (`page:x/section:y` → `page:x`), or null at a root. */
export function parentAddress(a: Address): Address | null {
  return a.path.length === 0 ? null : { root: a.root, path: a.path.slice(0, -1) };
}
