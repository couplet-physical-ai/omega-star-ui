// Stock truth for a part, lot or location: the net quantity per place (rows summed, never counted),
// with the places below zero called out. Levels come from the mirror (inventory.stock_levels).

import { mirror, type StockLevel } from "../../../omega/data";
import { count, quantity } from "../../../ui/human";
import { unitOfPart } from "../fields";

export interface StockGroup {
  /** The location (or part, when grouped by part) the rows share. */
  key: string;
  net: number;
  /** The level rows (one per lot / serial) behind the net. */
  rows: StockLevel[];
  /** Rows below zero: moves out with no receipt. */
  negative: number;
}

export interface StockTruth {
  net: number;
  groups: StockGroup[];
  /** Places with a net below zero. */
  short: StockGroup[];
  /** Rows below zero, anywhere. */
  negativeRows: number;
  unit: string | null;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Sum levels by `keyOf` (location by default), biggest first; zero groups drop out. */
export function stockTruth(levels: readonly StockLevel[], keyOf: (l: StockLevel) => string | null = (l) => l.location_id, unit?: string | null): StockTruth {
  const by = new Map<string, StockGroup>();
  let negativeRows = 0;
  for (const l of levels) {
    const q = Number(l.qty);
    if (!Number.isFinite(q) || q === 0) continue;
    const k = keyOf(l) ?? "";
    const g = by.get(k) ?? { key: k, net: 0, rows: [], negative: 0 };
    g.net = round(g.net + q);
    g.rows.push(l);
    if (q < 0) {
      g.negative++;
      negativeRows++;
    }
    by.set(k, g);
  }
  const groups = [...by.values()].filter((g) => g.net !== 0 || g.negative > 0).sort((a, b) => b.net - a.net);
  const net = round(groups.reduce((s, g) => s + g.net, 0));
  const parts = new Set(levels.map((l) => l.part_id));
  const u = unit !== undefined ? unit : parts.size === 1 ? (unitOfPart([...parts][0]) ?? null) : null;
  return { net, groups, short: groups.filter((g) => g.net < 0), negativeRows, unit: u };
}

/** "6 on hand", "55,580.4 m on hand", "−12 on hand" (the kit's minus sign). */
export const onHandText = (t: Pick<StockTruth, "net" | "unit">) => `${quantity(t.net, t.unit)} on hand`;

/** The section's one-line summary: "In 2 places · 12 units recorded as shipped with no receipt". */
export function stockSummary(t: StockTruth): string {
  const parts = [t.groups.length > 1 ? `In ${count(t.groups.length, "place")}` : ""];
  if (t.negativeRows) parts.push(`${count(t.negativeRows, "row")} below zero: moved out with no receipt`);
  return parts.filter(Boolean).join(" · ");
}

/** A location's name for sentences ("Austin P3 assembly line 1"), its code when unnamed. */
export const placeName = (id: string | null | undefined) => {
  const l = mirror.row("locations", id ?? null) as { name?: string; code?: string } | null;
  return l?.name || l?.code || "an unknown place";
};
