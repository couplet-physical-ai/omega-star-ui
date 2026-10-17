// The Record page's words and numbers, without rendering: stock truth, titles and ledes, Activity
// lines and their folding, search hits, and the recently-opened list.

import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mirror, setDataBackend, type Lot, type OsMirror, type StockLevel } from "../../../omega/data";
import { fakeData, signedInStatus } from "../../../omega/data/fake";
import { eventSentence } from "../../../ui/human";
import { auditItems, bursts, childItem, diffOf, scriptName, seqOf, type AuditEvent, type ActivityItem } from "../Activity";
import { bomCols, without } from "../cols";
import { chipCode } from "../parts";
import { noteRecent, resetRecent } from "../recent";
import { mergeHits, resetSearchIndex, searchLocal } from "../search";
import { lotContradiction, lotLede } from "../sections/lot";
import { configText } from "../sections/part";
import { humanNotes, isIllustrative, shortRev } from "../sections/part_revision";
import { pathOf } from "../sections/location";
import { kindInText, kindLabel } from "./Header";
import { serialOfCase } from "./SerialNo";
import { onHandText, stockSummary, stockTruth } from "./stock";

const stamp = { created_at: "2026-10-01T10:00:00Z", updated_at: "2026-10-14T10:00:00Z" };
const LOT = "01a05bfb-7000-7b0e-b4b9-7717cd953847";
const ENT: OsMirror["entities"] = {
  parts: [
    { id: "p-kit", part_number: "X04R1-E280-6894", name: "Frame + brackets kit", part_class: "kit", trace_level: "lot", attrs: {}, ...stamp } as never,
    { id: "p-cbl", part_number: "SIM-CBL-HIVE-POWER", name: "Hive power cable", part_class: "simulated", trace_level: "none", attrs: { uom: "m" }, ...stamp } as never,
  ],
  locations: [
    { id: "l-site", code: "AUS", name: "Austin plant", kind: "site", parent_id: null, ...stamp } as never,
    { id: "l-line", code: "AUS-LINE-1", name: "Austin P3 assembly line 1", kind: "warehouse", parent_id: "l-site", ...stamp } as never,
    { id: "l-bin", code: "AUS-B8L", name: "Rack slot B8L", kind: "bin", parent_id: "l-line", ...stamp } as never,
    { id: "l-bench", code: "AUS-BENCH-2", name: "Bench 2", kind: "station", parent_id: "l-line", ...stamp } as never,
    // A loop must not hang the breadcrumb.
    { id: "l-a", code: "A", name: "A", kind: "bin", parent_id: "l-b", ...stamp } as never,
    { id: "l-b", code: "B", name: "B", kind: "bin", parent_id: "l-a", ...stamp } as never,
  ],
  lots: [{ id: LOT, lot_code: "X04R1-E280-6894-0058-00A4", part_id: "p-kit", supplier: null, status: "consumed", qty_received: 1, attrs: { case: "X04R1-P3-SIM-0088/frame-kit" }, ...stamp } as never],
  people: [{ id: "p-ada", email: "ada@exowatt.com", name: "Ada Lovelace", active: true, ...stamp } as never],
  agents: [{ id: "ag-sim", name: "Manufacturing simulation", kind: "sim", active: true, owner_person_id: "p-ada", ...stamp } as never],
};

const level = (patch: Partial<StockLevel>): StockLevel => ({ id: Math.random().toString(36), part_id: "p-kit", location_id: "l-bin", lot_id: LOT, serial_id: null, qty: 1, ...stamp, ...patch }) as StockLevel;
const lot = (patch: Partial<Lot> = {}): Lot => ({ ...(ENT.lots![0] as unknown as Lot), ...patch });

beforeEach(async () => {
  mirror.dispose();
  resetSearchIndex();
  localStorage.clear();
  resetRecent();
  setDataBackend(fakeData({ status: signedInStatus(), mirror: { seq: 3, entities: ENT } }));
  await act(() => mirror.ready());
});
afterEach(() => {
  mirror.dispose();
  setDataBackend(null);
});

describe("stock truth", () => {
  it("sums rows per place (never counts them), drops zero places, and calls out negatives", () => {
    const t = stockTruth([
      level({ location_id: "l-bin", qty: 3 }), level({ location_id: "l-bin", qty: 3 }),
      level({ location_id: "l-bench", qty: -1 }), level({ location_id: "l-bench", qty: -1 }),
      level({ location_id: "l-line", qty: 2 }), level({ location_id: "l-line", qty: -2 }),
      level({ location_id: "l-site", qty: 0 }),
    ]);
    expect(t.net).toBe(4);
    expect(t.groups.map((g) => [g.key, g.net])).toEqual([["l-bin", 6], ["l-line", 0], ["l-bench", -2]]);
    expect(t.short.map((g) => g.key)).toEqual(["l-bench"]);
    expect(t.negativeRows).toBe(3);
    expect(stockSummary(t)).toBe("In 3 places · 3 rows below zero: moved out with no receipt");
  });

  it("carries the part's unit, and reads with the kit's minus sign", () => {
    const t = stockTruth([level({ part_id: "p-cbl", qty: 55580.4 })]);
    expect(t.unit).toBe("m");
    expect(onHandText(t)).toBe("55,580.4 m on hand");
    expect(onHandText({ net: -12, unit: null })).toMatch(/^−12 on hand$/);
  });
});

describe("a lot", () => {
  it("leads with when, where and from whom it came, then where it stands", () => {
    const r = lot({ received_at: "2026-10-16T12:00:00Z", supplier: "simulated inbound truck", attrs: { received_by: "Telescopic conveyor (equipment)" } });
    expect(lotLede(r)).toMatch(/^1 received Oct 16(, 2026)? at Telescopic conveyor from simulated inbound truck\. It has since been used in a build\.$/);
    expect(lotLede(lot({ received_at: null, supplier: "Acme", status: "expected" }))).toBe("Expected from Acme.");
  });

  it("names the unit it was packed for", () => {
    expect(serialOfCase("X04R1-P3-SIM-0088/frame-kit")).toBe("X04R1-P3-SIM-0088");
    expect(serialOfCase("  ")).toBeNull();
    expect(serialOfCase(7)).toBeNull();
  });

  it("says when status and stock disagree, by place", () => {
    const c = lotContradiction(lot(), [level({ location_id: "l-line", qty: 1 })]);
    expect(c?.title).toBe("Stock and status disagree");
    expect(c?.body).toBe("Marked used in a build, but 1 at Austin P3 assembly line 1 is still recorded on hand.");
    expect(lotContradiction(lot({ status: "released" }), [level({ location_id: "l-bench", qty: -1 })])?.body).toMatch(/^Bench 2 shows −1: more moved out/);
    expect(lotContradiction(lot(), [level({ qty: 1 }), level({ qty: -1 })])).toBeNull();
    expect(lotContradiction(lot({ status: "released" }), [level({ qty: 4 })])).toBeNull();
  });
});

describe("parts, revisions and places", () => {
  it("reads a configuration, revision names and notes as words", () => {
    expect(configText({ tes: 1, pcu: 1, hives: 6, source_status: "illustrative" })).toBe("1 TES · 1 PCU · 6 Hives (illustrative)");
    expect(configText({ pcu: 2 })).toBe("2 PCUs");
    expect(configText("x")).toBeNull();
    expect(configText({ note: "x" })).toBeNull();
    const hash = `SIM-BOS-${"368aa53953b489f96d9290cdf92bcd309567f30049d2edf5d8b19762c870e0d8"}-0`;
    expect(shortRev(hash)).toBe("SIM-BOS-368aa5…0d8-0");
    expect(shortRev("A")).toBe("A");
    expect(humanNotes(`MODELED illustrative; cable lengths from site plan; sha256:${"a".repeat(64)}; not an engineering BOM`)).toBe("cable lengths from site plan");
    expect(isIllustrative({ rev: "A", notes: "MODELED illustrative; x" })).toBe(true);
    expect(isIllustrative({ rev: "A", notes: "Released for builds" })).toBe(false);
  });

  it("walks a place's parents outermost first, and stops on a loop", () => {
    const bin = mirror.row("locations", "l-bin") as never;
    expect(pathOf(bin).map((l) => l.code)).toEqual(["AUS", "AUS-LINE-1"]);
    expect(pathOf(mirror.row("locations", "l-a") as never).map((l) => l.code)).toEqual(["B"]);
  });

  it("names kinds in sentences, keeping acronyms", () => {
    expect(kindLabel("part_revision")).toBe("Part revision");
    expect(kindInText("part_revision")).toBe("part revision");
    expect(kindInText("ncr")).toBe("NCR");
  });

  it("cuts long codes in the middle, never names with spaces", () => {
    expect(chipCode("X04R1-E280-6894-0058-00A4-LONGER", 22)).toMatch(/^X04R1.*….*LONGER$/);
    expect(chipCode("Frame + brackets kit for P3 #0088 and more", 22)).toBe("Frame + brackets kit for P3 #0088 and more");
  });

  it("drops columns by their old or new names", () => {
    expect(without(bomCols, "Serial").map((c) => c.label)).toEqual(bomCols.map((c) => c.label));
    const cols = [{ label: "Unit", cell: () => null }, { label: "Status", cell: () => null }];
    expect(without(cols, "Serial").map((c) => c.label)).toEqual(["Status"]);
  });
});

describe("Activity lines", () => {
  const row = (seq: number, action: string, payload: Record<string, unknown>, patch: Partial<AuditEvent> = {}): AuditEvent => ({
    seq, id: `a${seq}`, action, entity_type: "lot", entity_id: LOT, occurred_at: `2026-10-16T12:${String(seq).padStart(2, "0")}:00Z`, person_id: null, agent_id: "ag-sim", payload, ...patch,
  });

  it("an update says what changed, against the record as it was; a no-op update drops out", () => {
    expect(diffOf({ status: "released", qty: 1 }, { status: "consumed", qty: 1, updated_at: "x" })).toEqual([{ field: "status", from: "released", to: "consumed" }]);
    const items = auditItems([
      row(1, "lot.created", { status: "received", qty_received: 1 }),
      row(2, "lot.updated", { status: "received" }),
      row(3, "lot.status_changed", { status: "consumed" }),
    ], "X04R1-E280-6894-0058-00A4", "lot", LOT);
    expect(items.map((i) => i.seq)).toEqual([1, 3]);
    expect(items[1].changes).toEqual([{ field: "status", from: "received", to: "consumed" }]);
    expect(items[0].tech).toBe("#1 lot.created");
  });

  it("a sim agent leads, for its person; a script reads as a script", () => {
    const [a] = auditItems([row(1, "lot.created", {})], "L", "lot", LOT);
    expect(a.actor).toMatchObject({ kind: "sim", name: "Manufacturing simulation", onBehalfOf: "Ada Lovelace" });
    const [b] = auditItems([row(2, "lot.updated", { by: "scripts/prod_cleanup.py" }, { agent_id: null })], "L", "lot", LOT, false);
    expect(b.actor).toMatchObject({ kind: "agent", name: "Production cleanup script" });
    expect(scriptName("scripts/prod_cleanup.py")).toBe("Production cleanup script");
  });

  it("child facts on the record's own page read as 'This lot …', with place names", () => {
    const moves = auditItems([row(5, "stock_move.recorded", { kind: "move", lot_id: LOT, from_location_id: "l-bin", to_location_id: "l-bench", qty: 1 }, { entity_type: "stock_move", entity_id: "m1" })], "X04R1-E280-6894-0058-00A4", "lot", LOT, true, "This lot");
    expect(eventSentence(moves[0]).text).toBe("This lot moved from Rack slot B8L to Bench 2");
    expect(moves[0].refId).toBe("m1");
    // From the child list (an older server): the same words.
    const c = childItem("/stock-moves", { id: "m1", occurred_at: "2026-10-16T12:05:00Z", person_id: null, agent_id: "ag-sim", kind: "move", lot_id: LOT, from_location_id: "l-bin", to_location_id: "l-bench", qty: 1 }, "This lot", LOT);
    expect(eventSentence(c).text).toBe("This lot moved from Rack slot B8L to Bench 2");
    expect(c.key).toBe("stock_move:m1");
    // On a location's page the subject is the lot that moved, by its name.
    const there = childItem("/stock-moves", { id: "m2", occurred_at: "2026-10-16T12:05:00Z", person_id: null, agent_id: null, kind: "move", lot_id: LOT, from_location_id: "l-bin", to_location_id: "l-bench", qty: 1 }, "This location", "l-bench");
    expect(eventSentence(there).text).toMatch(/^Frame \+ brackets kit for P3 #0088 moved from Rack slot B8L to Bench 2/);
  });

  it("folds repeats that read the same, never different moves", () => {
    const at = (m: number) => `2026-10-16T12:${String(m).padStart(2, "0")}:00Z`;
    const move = (id: string, from: string, to: string, m: number) => childItem("/stock-moves", { id, occurred_at: at(m), person_id: null, agent_id: "ag-sim", kind: "move", lot_id: LOT, from_location_id: from, to_location_id: to, qty: 1 }, "This lot", LOT);
    const scan = (id: string, m: number) => childItem("/scans", { id, occurred_at: at(m), person_id: null, agent_id: "ag-sim", kind: "checkin", entity_type: "lot", entity_id: LOT, location_id: "l-bin" }, "This lot", LOT);
    const items: ActivityItem[] = [move("m1", "l-bin", "l-bench", 1), move("m2", "l-bench", "l-bin", 3), scan("s1", 4), scan("s2", 5), scan("s3", 6), scan("s4", 30)];
    const out = bursts(items);
    expect(out.map((b) => b.events.length)).toEqual([1, 1, 3, 1]);
    expect(out[2].text).toMatch(/ 3 times$/);
  });

  it("reads a focus param", () => {
    expect(seqOf("audit:24645")).toBe(24645);
    expect(seqOf("audit:x")).toBeNull();
    expect(seqOf(undefined)).toBeNull();
  });
});

describe("finding records", () => {
  it("never shows 'null', and a server hit whose title repeats its code (or whose code is an id) reads cleanly", () => {
    expect(JSON.stringify(searchLocal("frame"))).not.toContain("null ");
    const hits = mergeHits([], [
      { kind: "lot", id: "x1", code: "LOT-1", title: "LOT-1" },
      { kind: "document", id: "d1", code: "01a05bfb-7000-7b0e-b4b9-7717cd953847", title: "Build run report" },
    ], undefined);
    expect(hits.map((h) => [h.code, h.title])).toEqual([["LOT-1", ""], ["Build run report", ""]]);
  });

  it("an exact server answer keeps the mirror's words", () => {
    const local = searchLocal("X04R1-E280-6894-0058-00A4");
    expect(local[0]?.title).toBe("Frame + brackets kit for P3 #0088");
    const merged = mergeHits(local, [], { outcome: "exact", entity: { kind: "lot", id: LOT, code: "X04R1-E280-6894-0058-00A4", title: "" } });
    expect(merged[0]).toMatchObject({ source: "exact", title: "Frame + brackets kit for P3 #0088" });
  });

  it("remembers recently opened records, newest first, once each, at most 8", () => {
    for (let i = 0; i < 10; i++) noteRecent({ type: "lot", id: `l${i}`, title: `Lot ${i}`, code: null });
    noteRecent({ type: "lot", id: "l3", title: "Lot 3", code: null });
    const saved = JSON.parse(localStorage.getItem("os.entity.recent") ?? "[]") as { id: string }[];
    expect(saved.map((r) => r.id)).toEqual(["l3", "l9", "l8", "l7", "l6", "l5", "l4", "l2"]);
  });
});
