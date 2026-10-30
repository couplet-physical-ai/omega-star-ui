// One error shape for every failed call (CONTRACT §7.1): `OmegastarError` is plain data for state and
// rendering; `OmegastarRequestError` is what calls reject with, so stacks survive and `instanceof` works.
import type { OmegastarError } from "./types";

/** What SDK calls reject with: an `Error` carrying Omegastar's `{status, code, message, hint}`. */
export class OmegastarRequestError extends Error implements OmegastarError {
  status: number;
  code: string;
  hint?: string;
  constructor(e: OmegastarError) {
    super(e.message);
    this.name = "OmegastarRequestError";
    this.status = e.status;
    this.code = e.code;
    if (e.hint) this.hint = e.hint;
  }
  toJSON(): OmegastarError {
    return toOmegastarError(this);
  }
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);

function fromObject(o: Record<string, unknown>): OmegastarError | null {
  const inner = o.error && typeof o.error === "object" ? (o.error as Record<string, unknown>) : null;
  const src = inner ?? o;
  const code = text(src.code);
  const message = text(src.message);
  if (!code && !message) return null;
  const status = typeof o.status === "number" ? o.status : typeof src.status === "number" ? src.status : 0;
  const hint = text(src.hint);
  return { status, code: code ?? "error", message: message ?? code ?? "The call failed", ...(hint ? { hint } : {}) };
}

/**
 * Anything thrown, as a plain `OmegastarError`: an `OmegastarRequestError`, a host transport error,
 * Omegastar's `{"error":{code,message,hint}}` body, or any other `Error` (status 0, code "error").
 */
export function toOmegastarError(e: unknown): OmegastarError {
  const shaped = e && typeof e === "object" ? fromObject(e as Record<string, unknown>) : null;
  if (shaped) return shaped;
  return { status: 0, code: "error", message: e instanceof Error ? e.message : String(e) };
}

/** `e` as an `OmegastarRequestError` (unchanged when it already is one). */
export function toRequestError(e: unknown): OmegastarRequestError {
  return e instanceof OmegastarRequestError ? e : new OmegastarRequestError(toOmegastarError(e));
}
