// Canonical JSON for the bundle index (CONTRACT §5.2): keys sorted by code point, separators "," and ":",
// UTF-8, no trailing newline. Python's json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False) agrees.
import { createHash } from "node:crypto";

const byCodePoint = (a: string, b: string): number => {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
};

function encodeObject(value: Record<string, unknown>): string {
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort(byCodePoint);
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

/** Serializes `value` canonically. Throws on non-finite numbers (they have no JSON form). */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v ?? null)).join(",")}]`;
  if (value !== null && typeof value === "object") return encodeObject(value as Record<string, unknown>);
  if (typeof value === "number" && !Number.isFinite(value)) throw new Error(`canonical JSON: ${value} is not a JSON number`);
  return JSON.stringify(value);
}

export const sha256Hex = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex");
