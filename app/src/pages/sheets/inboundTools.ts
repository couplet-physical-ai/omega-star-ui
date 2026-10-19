// Page tools for Inbound & receiving (procurement.inbound): list inbound POs, get a PO or lot,
// register an expected lot, receive / release / quarantine. Purchasing and payment are done in NetSuite / Zip.

import { uuidv7, type Location, type Lot, type LotStatus, type Part, type StockLevel } from "../../omega/data";
import { TAB_ARG, type PageTool, type ToolContext } from "../tools";
import { liveMirror, runSteps } from "./live/osTools";
import { step } from "./live/steps";
import {
  ACTION_STATUS,
  ACTIONS,
  countStages,
  defaultReceiveLocation,
  filterLots,
  groupByPo,
  NO_PO,
  poKey,
  receiveWrites,
  STAGES,
  statusWrite,
  type LotAction,
  type PoGroup,
  type WriteSpec,
} from "./inbound/model";
import { limitOf, optNumber, optString, type Args } from "./toolKit";

const PO = "procurement.inbound";
// A getter: pages/tools.ts imports this module before its `TAB_ARG` is set (an import cycle),
// so reading it while this module evaluates would throw.
const tabArg = {
  get tab() {
    return TAB_ARG;
  },
};

async function liveLots(ctx: ToolContext, args: Args) {
  const t = await ctx.findTab(PO, optString(args, "tab"));
  const m = await liveMirror("Inbound & receiving");
  const parts = m.rows("parts") as readonly Part[];
  return {
    tab: t?.id ?? null,
    lots: m.rows("lots") as readonly Lot[],
    parts: new Map(parts.map((p) => [p.id, p])),
    partList: parts,
    levels: m.rows("stock_levels") as readonly StockLevel[],
    locations: m.rows("locations") as readonly Location[],
  };
}
type Live = Awaited<ReturnType<typeof liveLots>>;

function stageArg(args: Args): LotStatus | "" {
  const s = (optString(args, "status") ?? "").trim().toLowerCase();
  if (s && !STAGES.includes(s as LotStatus)) throw new Error(`status must be one of ${STAGES.join(", ")}`);
  return s as LotStatus | "";
}

const lotOut = (l: Lot, parts: Map<string, Part>) => ({
  id: l.id,
  lot: l.lot_code,
  po: l.netsuite_po_ref,
  part: parts.get(l.part_id)?.part_number ?? null,
  partName: parts.get(l.part_id)?.name ?? null,
  supplier: l.supplier,
  supplierLot: l.supplier_lot,
  qty: Number(l.qty_received),
  receivedAt: l.received_at,
  status: l.status,
  next: ACTIONS[l.status] ?? [],
});

const poOut = (g: PoGroup) => ({ po: g.po, suppliers: g.suppliers, lots: g.lots.length, stages: g.counts, qty: g.qty, lastAt: g.lastAt });

const inboundList: PageTool = {
  name: "inbound_list",
  description:
    "Lists inbound NetSuite POs as Omegastar sees them: lots grouped by netsuite_po_ref, POs with open work (expected / received / quarantined lots) first. Filters: status (a lot stage), supplier, search (PO, lot, part, supplier). Returns {total, matched, counts, rows: [{po, suppliers, lots, stages, qty, lastAt}]}; lastAt is when Omegastar last recorded a change (simulated lots can carry received times in the future). Default 50, max 500. Needs Omegastar sign-in. The page calls these stages Expected, Received, On hold (quarantined), Ready to use (released), Used in a build (consumed) and Scrapped.",
  inputSchema: {
    type: "object",
    properties: {
      ...tabArg,
      status: { type: "string", enum: STAGES, description: "Only lots in this stage." },
      supplier: { type: "string", description: "Only lots from this supplier (exact, case-insensitive)." },
      search: { type: "string", description: "Words matched against PO ref, lot code, part number / name, supplier and supplier lot." },
      limit: { type: "integer", minimum: 1, maximum: 500, description: "POs to return (default 50, max 500)." },
    },
    additionalProperties: false,
  },
  acts: false,
  kinds: [PO],
  async run(args, ctx) {
    const limit = limitOf(args, 50, 500);
    const stage = stageArg(args);
    const live = await liveLots(ctx, args);
    const want = optString(args, "supplier")?.trim().toLowerCase();
    const supplier = want ? ([...new Set(live.lots.map((l) => l.supplier ?? ""))].find((s) => s.toLowerCase() === want) ?? want) : "";
    const lots = filterLots(live.lots, { q: optString(args, "search") ?? "", stage, supplier }, live.parts);
    const groups = groupByPo(lots);
    return { tab: live.tab, total: groupByPo(live.lots).length, matched: groups.length, counts: countStages(lots), rows: groups.slice(0, limit).map(poOut) };
  },
};

/** A lot by id or lot code. */
function findLot(live: Live, id: string): Lot | undefined {
  const want = id.trim().toLowerCase();
  return live.lots.find((l) => l.id === id.trim() || l.lot_code.toLowerCase() === want);
}

const inboundGet: PageTool = {
  name: "inbound_get",
  description:
    "One inbound PO (by NetSuite PO ref, e.g. PO-4471) with all its lots, or one lot (by lot code or id) with its PO. Lots carry {lot, part, supplier, supplierLot, qty, receivedAt, status, next: the actions inbound_set_status accepts}.",
  inputSchema: {
    type: "object",
    properties: { ...tabArg, id: { type: "string", description: "A NetSuite PO ref, a lot code or a lot id." } },
    required: ["id"],
    additionalProperties: false,
  },
  acts: false,
  kinds: [PO],
  async run(args, ctx) {
    const id = optString(args, "id")?.trim();
    if (!id) throw new Error("id (a NetSuite PO ref or a lot code) is required");
    const live = await liveLots(ctx, args);
    const g = groupByPo(live.lots).find((x) => x.key.toLowerCase() === id.toLowerCase());
    if (g) return { tab: live.tab, order: { ...poOut(g), lotList: g.lots.map((l) => lotOut(l, live.parts)) } };
    const lot = findLot(live, id);
    if (!lot) throw new Error(`No PO or lot ${id} among Omegastar's active lots (inbound_list shows them)`);
    return { tab: live.tab, lot: lotOut(lot, live.parts), po: poKey(lot) === NO_PO ? null : poKey(lot) };
  },
};

function newLotBody(args: Args, live: Live) {
  const po = optString(args, "po")?.trim();
  const pn = optString(args, "part")?.trim();
  const qty = optNumber(args.qty, "qty");
  if (!po) throw new Error("po (the NetSuite PO ref, e.g. PO-4471) is required");
  if (!pn) throw new Error("part (a part number) is required");
  if (qty === undefined || qty <= 0) throw new Error("qty (the expected quantity, above 0) is required");
  const part = live.partList.find((p) => p.part_number.toLowerCase() === pn.toLowerCase());
  if (!part) throw new Error(`Unknown part: ${pn} (inventory_query searches parts)`);
  const s = (k: string) => optString(args, k)?.trim() || null;
  return { id: uuidv7(), part_id: part.id, netsuite_po_ref: po, qty_received: qty, status: "expected", supplier: s("supplier"), supplier_lot: s("supplierLot"), lot_code: s("lotCode") };
}

const inboundExpect: PageTool = {
  name: "inbound_expect",
  description:
    "Registers an expected lot against a NetSuite PO ref (the PO itself, its prices and payment are in NetSuite / Zip): {po, part, qty, supplier?, supplierLot?, lotCode?}. The lot shows as Expected on the page (the Expected stage) until received; Omegastar mints the lot code when none is given. Returns the lot.",
  inputSchema: {
    type: "object",
    properties: {
      ...tabArg,
      po: { type: "string", description: "NetSuite PO ref, e.g. PO-4471." },
      part: { type: "string", description: "Part number, e.g. HIVE-LENS." },
      qty: { type: "number", exclusiveMinimum: 0, description: "Quantity expected." },
      supplier: { type: "string", description: "Supplier name." },
      supplierLot: { type: "string", description: "The supplier's lot or batch number." },
      lotCode: { type: "string", description: "Lot code to use (default: Omegastar mints one)." },
    },
    required: ["po", "part", "qty"],
    additionalProperties: false,
  },
  acts: true,
  kinds: [PO],
  async run(args, ctx) {
    const live = await liveLots(ctx, args);
    const body = newLotBody(args, live);
    const now = new Date().toISOString();
    const row = { ...body, lot_code: body.lot_code ?? "(new lot)", part_revision_id: null, received_at: null, attrs: {}, created_at: now, updated_at: now } as unknown as Lot;
    const [created] = await runSteps([step("POST", "/lots", body, { type: "lots", row })]);
    return { tab: live.tab, lot: lotOut((created as Lot | null) ?? row, live.parts) };
  },
};

const ACTION_WORDS: Record<string, LotAction> = { receive: "receive", received: "receive", release: "release", released: "release", quarantine: "quarantine", quarantined: "quarantine", hold: "quarantine" };

function actionArg(args: Args, lot: Lot): LotAction {
  const raw = (optString(args, "status") ?? "").trim().toLowerCase();
  const a = ACTION_WORDS[raw];
  if (!a) throw new Error("status must be receive, release or quarantine");
  const can = ACTIONS[lot.status] ?? [];
  if (!can.includes(a)) throw new Error(`${lot.lot_code} is ${lot.status}; it can ${can.length ? can.join(" or ") : "do nothing further here"}`);
  return a;
}

function receiveLocation(args: Args, lot: Lot, live: Live): string {
  const where = optString(args, "location")?.trim().toLowerCase();
  if (!where) return defaultReceiveLocation(lot, live.levels, live.locations);
  const loc = live.locations.find((l) => [l.code, l.name, l.id].some((x) => x.toLowerCase() === where));
  if (!loc) throw new Error(`No location "${where}"; locations: ${live.locations.map((l) => l.code).join(", ")}`);
  return loc.id;
}

function receiveSpecs(args: Args, lot: Lot, live: Live, now: string): WriteSpec[] {
  const qty = optNumber(args.qty, "qty") ?? Number(lot.qty_received);
  if (!(qty > 0)) throw new Error("qty (the quantity received, above 0) is required");
  const locationId = receiveLocation(args, lot, live);
  if (!locationId) throw new Error("location (where it was received) is required");
  return receiveWrites(lot, { qty, locationId, note: optString(args, "note")?.trim() ?? "" }, uuidv7(), now);
}

const inboundSetStatus: PageTool = {
  name: "inbound_set_status",
  description:
    "Moves a lot along expected → received → released / quarantined. receive (expected lots): records a receive stock move into location (default: where the part is stocked) for qty (default the expected qty), then marks it received. release (the page's 'Release for use': ready to use in builds) / quarantine (the page's 'Put on hold': kept out of builds until released), with an optional note; give the reason for quarantine. Returns the lot.",
  inputSchema: {
    type: "object",
    properties: {
      ...tabArg,
      id: { type: "string", description: "Lot code or lot id." },
      status: { type: "string", enum: ["receive", "release", "quarantine"], description: "What to do with the lot." },
      note: { type: "string", description: "Recorded with the status change (e.g. inspection result, reason for holding)." },
      qty: { type: "number", exclusiveMinimum: 0, description: "receive: the quantity received (default: as expected)." },
      location: { type: "string", description: "receive: location code to receive into." },
    },
    required: ["id", "status"],
    additionalProperties: false,
  },
  acts: true,
  kinds: [PO],
  async run(args, ctx) {
    const id = optString(args, "id")?.trim();
    if (!id) throw new Error("id (a lot code) is required");
    const live = await liveLots(ctx, args);
    const lot = findLot(live, id);
    if (!lot) throw new Error(`No lot ${id} among Omegastar's active lots (inbound_get shows a PO's lots)`);
    const action = actionArg(args, lot);
    const now = new Date().toISOString();
    const specs = action === "receive" ? receiveSpecs(args, lot, live, now) : [statusWrite(lot, ACTION_STATUS[action], optString(args, "note")?.trim() ?? "", now)];
    await runSteps(specs.map((w) => step(w.method, w.path, w.body, w.lot ? { type: "lots", row: w.lot } : undefined)));
    const after = specs[specs.length - 1].lot ?? lot;
    return { tab: live.tab, writes: specs.length, lot: lotOut(after, live.parts) };
  },
};

export const inboundTools: PageTool[] = [inboundList, inboundGet, inboundExpect, inboundSetStatus];
