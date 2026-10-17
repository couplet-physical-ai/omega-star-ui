// Inventory's writes to Omegastar, shared by the page and its tools, on the one data layer
// (omega/data): a count is an `adjust` stock move for the difference from what Omegastar has
// now (read fresh, never written over), a reorder point is a PATCH of the part's attrs, and a
// failure reads as {code, message, hint}.

import { data, toOsError, uuidv7, OsError, type Json, type Page, type Part, type StockLevel } from "../../../omega/data";
import { runSteps } from "../live/osTools";
import { step } from "../live/steps";
import { adjustMove, type NewStockMove } from "./model";

const round = (n: number) => Math.round(n * 1000) / 1000;

/** The level's quantity on the server now (0 when it has no row there any more). */
export async function currentQty(level: StockLevel): Promise<number> {
  const q = { part_id: level.part_id, location_id: level.location_id, nonzero: false, limit: 200, ...(level.serial_id ? { serial_id: level.serial_id } : { lot_id: level.lot_id }) };
  const page = await data.query<Page<StockLevel>>("/stock-levels", q, { maxAgeMs: 0 });
  if (!Array.isArray(page?.items)) throw new OsError("Omega Star's stock levels didn't come back as a list", 0, "bad_response");
  const rows = page.items.filter((l) => l.lot_id === level.lot_id && l.serial_id === level.serial_id);
  return round(rows.reduce((s, l) => s + Number(l.qty), 0));
}

export interface CountResult {
  move: NewStockMove | null;
  /** Omegastar's quantity just before the move (it may differ from what the page showed). */
  before: number;
  after: number;
}

/** Record a counted quantity for one stock level: read the server's quantity, post the difference. */
export async function recordCount(level: StockLevel, counted: number, reference: string): Promise<CountResult> {
  const before = await currentQty(level);
  const move = adjustMove({ ...level, qty: before }, counted, uuidv7(), reference);
  if (!move) return { move: null, before, after: counted };
  const row = { ...level, qty: counted, updated_at: new Date().toISOString() };
  await runSteps([step("POST", "/stock-moves", move, { type: "stock_levels", row })]);
  return { move, before, after: counted };
}

/** The attrs with a new reorder point: the rest kept whole, a numeric one stays numeric. */
export function withReorder(attrs: Record<string, Json> | null | undefined, reorder: number): Record<string, Json> {
  const out = { ...(attrs ?? {}) };
  out.reorder_point = typeof out.reorder_point === "number" ? reorder : String(reorder);
  return out;
}

/** PATCH a part's reorder point; attrs are replaced whole, so the server's current attrs are read first. */
export async function setReorderPoint(part: Part, reorder: number): Promise<Part> {
  const cur = await data.query<Part>(`/parts/${encodeURIComponent(part.id)}`, undefined, { maxAgeMs: 0 }).catch(() => part);
  const attrs = withReorder(cur?.attrs ?? part.attrs, reorder);
  const patched = { ...part, ...(cur ?? {}), attrs };
  const [out] = await runSteps([step("PATCH", `/parts/${part.id}`, { attrs }, { type: "parts", row: patched })]);
  return (out as Part | null) ?? patched;
}

const HINTS: Record<number, string> = {
  0: "Omega Star didn't answer: check the network and the URL in Settings › Connections.",
  401: "Omega Star refused the key: sign in again (Settings › Account) or paste a valid key (Settings › Connections).",
  403: "This account can't make that change in Omega Star.",
};

/** A failure as the page and tools show it: the server's code, message and hint (a default hint by status). */
export function explain(e: unknown): OsError {
  const err = toOsError(e);
  if (err.hint || !(err.status in HINTS) || (err.status === 0 && err.code === null)) return err;
  return new OsError(err.message, err.status, err.code, HINTS[err.status]);
}

/** One line for an agent: "message (status code). hint". */
export function errorLine(e: unknown): string {
  const err = explain(e);
  const tag = [err.status || "", err.code ?? ""].filter(Boolean).join(" ");
  return `${err.message}${tag ? ` (${tag})` : ""}${err.hint ? `. ${err.hint}` : ""}`;
}
