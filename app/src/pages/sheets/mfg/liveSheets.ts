// The Manufacturing sheet's live tabs for page tools: the same tables the page shows (and
// copies into a sheet), read straight from the mirror, plus a traveler fetched on demand.

import { data, mirror, type Page, type WorkOrder } from "../../../omega/data";
import type { Tab } from "../../../omega/types";
import { liveMirror } from "../live/osTools";
import { assemblies, bomTable, explodeBom, LIVE_KINDS, LIVE_NAME, travelerTable, woRows, woTable, type LiveKind, type MfgData, type StepExecution, type Table, type WoRow } from "./model";
import { mfgDataNow } from "./useMfgData";

export interface LiveArgs {
  assembly?: string;
  workOrder?: string;
  build?: number;
}

export interface LiveSheet {
  name: string;
  table: Table;
  /** What it shows, e.g. "P3-UNIT rev A ×1" or "WO-000002-N". */
  of?: string;
}

const lower = (s: string | undefined) => (s ?? "").trim().toLowerCase();

function pickAssembly(d: MfgData, want: string | undefined, tab: Tab) {
  const list = assemblies(d);
  const w = lower(want);
  if (!w) return list.find((a) => a.rev.id === tab.page.params?.asm) ?? list[0];
  const hit = list.find((a) => a.rev.id === want || lower(a.part?.part_number) === w || lower(`${a.part?.part_number} ${a.rev.rev}`) === w);
  if (!hit) throw new Error(`No BOM for "${want}"; assemblies: ${list.map((a) => `${a.part?.part_number} ${a.rev.rev}`).join(", ")}`);
  return hit;
}

function pickWo(rows: readonly WoRow[], want: string | undefined, tab: Tab): WoRow | undefined {
  const w = lower(want);
  if (!w) return rows.find((r) => r.key === tab.page.params?.wo) ?? rows[0];
  const hit = rows.find((r) => r.key === want || lower(r.wo.wo_number) === w);
  if (!hit) throw new Error(`No work order "${want}" (read "${LIVE_NAME.wo}" for the list)`);
  return hit;
}

async function traveler(d: MfgData, args: LiveArgs, tab: Tab): Promise<LiveSheet> {
  const wo = pickWo(woRows(mirror.rows("work_orders") as readonly WorkOrder[], d), args.workOrder, tab);
  if (!wo) return { name: LIVE_NAME.traveler, table: travelerTable([], d) };
  const page = await data.query<Page<StepExecution>>("/step-executions", { work_order_id: wo.key, limit: 200 });
  return { name: LIVE_NAME.traveler, table: travelerTable(page.items, d), of: wo.wo.wo_number };
}

function bom(d: MfgData, args: LiveArgs, tab: Tab): LiveSheet {
  const asm = pickAssembly(d, args.assembly, tab);
  const build = args.build ?? (Number(tab.page.params?.build) || 1);
  if (!asm) return { name: LIVE_NAME.bom, table: bomTable([]) };
  return { name: LIVE_NAME.bom, table: bomTable(explodeBom(asm.rev.id, d, build)), of: `${asm.part?.part_number} rev ${asm.rev.rev} ×${build}` };
}

function workOrders(d: MfgData): LiveSheet {
  return { name: LIVE_NAME.wo, table: woTable(woRows(mirror.rows("work_orders") as readonly WorkOrder[], d)) };
}

/** One live sheet as a table (header row first); needs Omegastar sign-in. */
export async function liveSheet(kind: LiveKind, args: LiveArgs, tab: Tab): Promise<LiveSheet> {
  await liveMirror("The Manufacturing sheet's live tabs");
  const d = mfgDataNow();
  if (kind === "traveler") return traveler(d, args, tab);
  return kind === "bom" ? bom(d, args, tab) : workOrders(d);
}

/** The live sheets for sheet_list (without fetching a traveler), or why they can't be read. */
export async function liveSummary(tab: Tab): Promise<{ name: string; readOnly: true; rows?: number; of?: string }[] | string> {
  const s = await data.status().catch(() => null);
  if (!s?.signedIn) return "Sign in to Omegastar to read the live sheets (Work orders, BOM, Traveler).";
  const out = [];
  for (const k of LIVE_KINDS) {
    const sheet = k === "traveler" ? null : await liveSheet(k, {}, tab);
    out.push({ name: LIVE_NAME[k], readOnly: true as const, ...(sheet ? { rows: sheet.table.length - 1, of: sheet.of } : { of: "a work order's steps, fetched when read" }) });
  }
  return out;
}
