// Wiring & cables, the people's view (pure, tested): designed runs read from the site's
// `cable_run` functional locations when no cable operation records exist yet, the one Materials
// table (kit · designed · pulled, the gap said in words), per-unit progress for the tiles, the
// cumulative lifecycle and the page's sentences. The MCP tool keeps reading data.ts unchanged.

import { CABLE_CLASSES, CLASS_LABEL, LIFECYCLE, type BomLine, type ConnectionRow, type End, type KitPartRow, type RawFl, type SiteBom } from "./data";
import { nameOf, tierOf } from "./graph";

// ---------- designed runs (functional locations of kind cable_run) ----------

/** "unit:bx0:by0:r0:c5:tap -> unit:bx0:by0:r0:c5:Hive-1, 8.138 m spec:hive-power (illustrative, simulated)" */
const RUN_NAME = /^\s*(.+?)\s*->\s*(.+?)\s*,\s*([\d.]+)\s*m\b\s*(?:spec:(\S+))?\s*(?:\(([^)]*)\))?/;
const SOURCE = ["measured", "derived", "assumed", "illustrative"] as const;

export interface DesignedRun {
  flId: string;
  code: string;
  from: string;
  to: string;
  lengthM: number;
  /** "hive-power" (no "spec:" prefix). */
  spec: string | null;
  sourceStatus: string;
  simulated: boolean;
}

export function parseRun(fl: Pick<RawFl, "id" | "code" | "name">): DesignedRun | null {
  const m = RUN_NAME.exec(fl.name ?? "");
  if (!m) return null;
  const tags = (m[5] ?? "").split(",").map((t) => t.trim().toLowerCase());
  return {
    flId: fl.id,
    code: fl.code,
    from: m[1],
    to: m[2],
    lengthM: Number(m[3]) || 0,
    spec: m[4] ? specKey(m[4]) : null,
    sourceStatus: SOURCE.find((s) => tags.includes(s)) ?? "illustrative",
    simulated: tags.includes("simulated"),
  };
}

export const specKey = (s: string | null | undefined): string | null => (s ? s.trim().replace(/^spec:/, "").toLowerCase() || null : null);

/** A cable class from a producer word: "mv" → mv_power, "lv" → lv_power; else a guess from the spec name. */
export function classOf(word: unknown, spec?: string | null): string {
  const w = typeof word === "string" ? word.trim().toLowerCase() : "";
  if ((CABLE_CLASSES as readonly string[]).includes(w)) return w;
  const norm: Record<string, string> = { mv: "mv_power", lv: "lv_power", dc: "dc_power", fiber: "fibre", earth: "ground", eth: "control", comms: "control" };
  if (norm[w]) return norm[w];
  const s = spec ?? "";
  if (/control|comms|eth|signal/.test(s)) return "control";
  if (/trunk|\bmv\b|medium/.test(s)) return "mv_power";
  if (/fib/.test(s)) return "fibre";
  if (/ground|earth/.test(s)) return "ground";
  if (/\bdc\b/.test(s)) return "dc_power";
  return "lv_power";
}

/** The cable parts a site's kit names (GET /parts/{id}): name, number, spec and class. */
export type KitPart = KitPartRow;

const UNIT_ID = /\((unit:[^)]+)\)/;

/** Resolves the producer's logical endpoints ("unit:bx0:by0:r0:c5:Hive-1") to the site's functional locations. */
function resolver(fls: RawFl[]) {
  const byId = new Map(fls.map((f) => [f.id, f]));
  const units = new Map<string, RawFl>();
  for (const f of fls) {
    const u = UNIT_ID.exec(f.name ?? "")?.[1];
    if (u && tierOf(f.kind) === "unit") units.set(u, f);
  }
  const blocks = new Map<string, RawFl>();
  for (const [u, slot] of units) {
    const key = /^unit:(bx\d+:by\d+):/.exec(u)?.[1];
    let cur: RawFl | undefined = slot;
    for (let i = 0; cur && i < 6; i++, cur = cur.parent_id ? byId.get(cur.parent_id) : undefined)
      if (cur.kind === "block" && key && !blocks.has(key)) blocks.set(key, cur);
  }
  const kids = (parent: string) => fls.filter((f) => f.parent_id === parent);
  const fromFl = (f: RawFl, port = ""): End => ({ id: f.id, code: f.code, name: f.name, label: nameOf(f, byId), kind: f.kind, port });
  return (logical: string): End => {
    const unit = /^(unit:bx\d+:by\d+:r\d+:c\d+)(?::(.+))?$/.exec(logical);
    if (unit) {
      const slot = units.get(unit[1]);
      const rest = unit[2] ?? "";
      if (slot) {
        const hive = /^hive-(\d+)$/i.exec(rest);
        if (hive) {
          // Run codes count hives from 0; positions (and people) count from 1.
          const n = Number(hive[1]) + 1;
          const fl = kids(slot.id).find((f) => f.kind === "hive" && new RegExp(`HIVE-?0*${n}$`, "i").test(f.code));
          if (fl) return fromFl(fl);
        }
        const part = /^(pcu|tes)(?:-\d+)?$/i.exec(rest);
        if (part) {
          const fl = kids(slot.id).find((f) => f.kind === part[1].toLowerCase());
          if (fl) return fromFl(fl);
        }
        return fromFl(slot, rest === "tap" ? "trench tap" : rest ? rest.replace(/[-_]/g, " ").toLowerCase() : "");
      }
    }
    const block = /^block:(bx\d+:by\d+)(?::(.+))?$/.exec(logical);
    if (block && blocks.has(block[1])) return fromFl(blocks.get(block[1])!, (block[2] ?? "").replace(/[-_]/g, " "));
    const site = /^site:(.+)$/.exec(logical);
    const word = (site?.[1] ?? logical.split(":").pop() ?? logical).replace(/[-_]/g, " ");
    const kind = /substation/i.test(word) ? "substation" : /poi|grid/i.test(word) ? "grid_poi" : "design_end";
    return { id: `design:${logical}`, code: logical, name: word, label: word.charAt(0).toUpperCase() + word.slice(1), kind, port: "" };
  };
}

function lineage(byId: Map<string, RawFl>, id: string, ok: (f: RawFl) => boolean): RawFl | null {
  let cur = byId.get(id);
  for (let i = 0; cur && i < 8; i++, cur = cur.parent_id ? byId.get(cur.parent_id) : undefined) if (ok(cur)) return cur;
  return null;
}

/**
 * The site's designed runs as table rows (all "planned"; id `fl:<uuid>`), skipping any a cable operation
 * record already covers (same code). Lengths, classes and endpoints come from the run; class from the
 * kit part for its spec when the kit names one.
 */
export function designedRows(fls: RawFl[], parts: readonly KitPart[] = [], covered: readonly { code: string }[] = []): ConnectionRow[] {
  const byId = new Map(fls.map((f) => [f.id, f]));
  const end = resolver(fls);
  const have = new Set(covered.map((c) => c.code));
  const classBySpec = new Map(parts.map((p) => [specKey(String(p.attrs.spec_id ?? "")), p.attrs.cable_class]));
  const out: ConnectionRow[] = [];
  for (const fl of fls) {
    if (fl.kind !== "cable_run" || have.has(fl.code)) continue;
    const run = parseRun(fl);
    if (!run) continue;
    const from = end(run.from);
    const to = end(run.to);
    const unit = [from.id, to.id].map((id) => lineage(byId, id, (f) => tierOf(f.kind) === "unit")).find((f): f is RawFl => !!f);
    out.push({
      id: `fl:${fl.id}`,
      code: fl.code,
      from,
      to,
      cls: classOf(classBySpec.get(run.spec), run.spec),
      plane: null,
      lotId: null,
      testBlobId: null,
      status: "planned",
      lengthM: run.lengthM,
      sourceStatus: run.sourceStatus,
      partId: null,
      part: null,
      spec: run.spec ? `spec:${run.spec}` : null,
      specNote: null,
      scenario: null,
      simulated: run.simulated,
      trenches: [],
      group: unit ? { id: unit.id, label: nameOf(unit, byId), code: unit.code, kind: unit.kind } : null,
    });
  }
  return out;
}

/** Cable operation records first, then the designed runs no record covers yet. */
export function pageRows(recorded: ConnectionRow[], fls: RawFl[], parts: readonly KitPart[] = []): ConnectionRow[] {
  return [...recorded, ...designedRows(fls, parts, recorded)];
}

export const isDesigned = (r: Pick<ConnectionRow, "id">) => r.id.startsWith("fl:");

// ---------- lifecycle ----------

const DONE: Record<string, readonly string[]> = {
  pulled: ["pulled", "terminated", "tested"],
  terminated: ["terminated", "tested"],
  tested: ["tested"],
};

export interface Progress {
  total: number;
  /** Cumulative: a tested run also counts as pulled and terminated. */
  pulled: number;
  terminated: number;
  tested: number;
  metres: number;
  removed: number;
}

export function progressOf(rows: readonly ConnectionRow[]): Progress {
  const live = rows.filter((r) => r.status !== "removed");
  const n = (st: string) => live.filter((r) => DONE[st].includes(r.status)).length;
  return { total: live.length, pulled: n("pulled"), terminated: n("terminated"), tested: n("tested"), metres: live.reduce((s, r) => s + r.lengthM, 0), removed: rows.length - live.length };
}

/** "1.4 km", "516 m", "8.1 m". */
export function metres(m: number): string {
  if (!Number.isFinite(m)) return "";
  if (m >= 1000) return `${(m / 1000).toLocaleString("en-US", { maximumFractionDigits: m >= 100_000 ? 0 : 1 })} km`;
  return `${m.toLocaleString("en-US", { maximumFractionDigits: m < 100 ? 1 : 0 })} m`;
}

const runs = (n: number) => `${n.toLocaleString("en-US")} cable run${n === 1 ? "" : "s"}`;

/** The lede: "80 cable runs designed · none pulled yet · 1.4 km" or "8 of 18 runs pulled · 6 tested · 516 m". */
export function lede(rows: readonly ConnectionRow[]): string {
  const p = progressOf(rows);
  if (!p.total) return "No cable runs at this site yet.";
  const designedOnly = rows.every(isDesigned);
  if (p.pulled === 0) return [`${runs(p.total)} ${designedOnly ? "designed" : "planned"}`, "none pulled yet", metres(p.metres)].join(" · ");
  return [`${p.pulled.toLocaleString("en-US")} of ${runs(p.total).replace("cable run", "run")} pulled`, p.tested ? `${p.tested} tested` : "", metres(p.metres)].filter(Boolean).join(" · ");
}

/** "6 control · 7 LV power": a class mix in words, never colour alone. */
export function classMix(rows: readonly ConnectionRow[]): string {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.cls, (counts.get(r.cls) ?? 0) + 1);
  return [...CABLE_CLASSES, ...[...counts.keys()].filter((c) => !(CABLE_CLASSES as readonly string[]).includes(c))]
    .filter((c) => counts.has(c))
    .map((c) => `${counts.get(c)} ${(CLASS_LABEL[c] ?? c).replace(/^([A-Z])(?=[a-z])/, (x) => x.toLowerCase())}`)
    .join(" · ");
}

/** "0 of 14 pulled", "2 of 4 tested", "All 13 tested". */
export function stepLine(p: Progress): string {
  if (!p.total) return "No runs";
  if (p.tested === p.total) return `All ${p.total} tested`;
  if (p.tested > 0) return `${p.tested} of ${p.total} tested`;
  if (p.terminated > 0) return `${p.terminated} of ${p.total} terminated`;
  return `${p.pulled} of ${p.total} pulled`;
}

// ---------- units (the small multiples) ----------

export interface UnitTile {
  id: string;
  label: string;
  code: string;
  kind: string;
  rows: ConnectionRow[];
  progress: Progress;
  mix: string;
}

/** One tile per unit with its runs; runs outside every unit come back as `site`. */
export function unitTiles(rows: readonly ConnectionRow[]): { units: UnitTile[]; site: ConnectionRow[] } {
  const by = new Map<string, UnitTile>();
  const site: ConnectionRow[] = [];
  for (const r of rows) {
    if (!r.group || tierOf(r.group.kind) !== "unit") {
      site.push(r);
      continue;
    }
    const t = by.get(r.group.id) ?? { id: r.group.id, label: r.group.label, code: r.group.code, kind: r.group.kind, rows: [], progress: progressOf([]), mix: "" };
    t.rows.push(r);
    by.set(r.group.id, t);
  }
  const units = [...by.values()].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  for (const u of units) {
    u.progress = progressOf(u.rows);
    u.mix = classMix(u.rows);
  }
  return { units, site };
}

/** "Feeder designed for 1 of 6 units": runs that leave a unit for distribution, said once. */
export function feederLine(rows: readonly ConnectionRow[], units: readonly UnitTile[]): string | null {
  if (units.length < 2) return null;
  const fed = new Set(
    rows
      .filter((r) => r.group && [r.from, r.to].some((e) => ["dist", "grid"].includes(tierOf(e.kind)) || e.kind === "block"))
      .map((r) => r.group!.id),
  );
  if (fed.size === units.length) return null;
  return `Feeder ${rows.every(isDesigned) ? "designed" : "recorded"} for ${fed.size} of ${units.length} units`;
}

// ---------- materials ----------

export interface MaterialRow {
  key: string;
  /** "Hive control cable" */
  name: string;
  partId: string | null;
  partNumber: string | null;
  cls: string | null;
  /** Metres in the site kit; null = not in the kit. */
  kitM: number | null;
  designedM: number;
  designedRuns: number;
  pulledM: number;
  check: { tone: "ok" | "warn" | "bad" | "neutral"; text: string };
  /** The part's spec is still the electrical design's to choose. */
  pending: boolean;
  simulated: boolean;
}

export interface Materials {
  rows: MaterialRow[];
  kitLines: number;
  pending: number;
  simulated: boolean;
  slots: { planned: number; installed: number; mismatched: number } | null;
}

const PULLED_STATES = DONE.pulled;

/** "Hive control/comms, unit trench tap -> Hive (simulated cable spec)" → "Hive control/comms cable". */
export function cableName(part: Pick<KitPart, "name" | "part_number"> | null, fallback: string): string {
  const raw = (part?.name ?? "").replace(/\s*\((?:sim|simulated)[^)]*\)\s*$/i, "").split(",")[0].trim();
  const n = raw || fallback;
  const named = /\bcable\b/i.test(n) ? n : `${n} cable`;
  return named.charAt(0).toUpperCase() + named.slice(1);
}

function ratioText(r: number): string {
  if (r >= 100) return `${Math.round(r / 10) * 10}×`;
  if (r >= 10) return `${Math.round(r)}×`;
  return `${r.toLocaleString("en-US", { maximumFractionDigits: 1 })}×`;
}

function checkOf(kitM: number | null, designedM: number, pulledM: number): MaterialRow["check"] {
  if (kitM === null) return designedM > 0 ? { tone: "warn", text: "Not in the site kit" } : { tone: "neutral", text: "" };
  if (designedM <= 0) return { tone: "neutral", text: pulledM > 0 ? "" : "No designed runs use it" };
  if (kitM < designedM * 0.98) return { tone: "bad", text: `Kit is ${metres(designedM - kitM)} short of the design` };
  const r = kitM / designedM;
  if (r > 2) return { tone: "warn", text: `Kit is about ${ratioText(r)} the design. Check the kit.` };
  return { tone: "ok", text: "Kit covers the design" };
}

/**
 * One row per cable type: what the site kit holds, what the runs need (designed or recorded), and what
 * has been pulled; the gap between kit and design said in words.
 */
export function materials(bom: SiteBom | null, parts: readonly KitPart[], rows: readonly ConnectionRow[]): Materials {
  const live = rows.filter((r) => r.status !== "removed");
  const partById = new Map(parts.map((p) => [p.id, p]));
  const kit = (bom?.lines ?? []).filter((l) => l.source === "kit_bom_line");
  const used = new Set<string>();
  const out: MaterialRow[] = [];
  const tally = (match: (r: ConnectionRow) => boolean) => {
    const of = live.filter((r) => !used.has(r.id) && match(r));
    for (const r of of) used.add(r.id);
    return {
      designedM: of.reduce((s, r) => s + r.lengthM, 0),
      designedRuns: of.length,
      pulledM: of.filter((r) => PULLED_STATES.includes(r.status)).reduce((s, r) => s + r.lengthM, 0),
    };
  };
  for (const l of kit) {
    const part = l.part_id ? (partById.get(l.part_id) ?? null) : null;
    const spec = specKey(String(part?.attrs.spec_id ?? ""));
    const t = tally((r) => (!!l.part_id && r.partId === l.part_id) || (!!spec && specKey(r.spec) === spec));
    const kitM = uomMetres(l);
    const pending = part ? /pending|unresolved/i.test(String(part.attrs.gauge ?? "")) || part.attrs.source_status === "unresolved" : false;
    out.push({
      key: `kit:${l.part_id ?? l.part_number}`,
      name: cableName(part, l.part_number ?? "Cable"),
      partId: l.part_id,
      partNumber: l.part_number,
      cls: part ? classOf(part.attrs.cable_class, spec) : l.cable_class,
      kitM,
      ...t,
      pulledM: Math.max(t.pulledM, l.pulled_m ?? 0),
      check: checkOf(kitM, t.designedM, t.pulledM),
      pending,
      simulated: part?.attrs.simulated === true || /^SIM-/i.test(l.part_number ?? ""),
    });
  }
  // Runs no kit line covers: one row per cable part, else per class while the cable isn't chosen.
  const rest = live.filter((r) => !used.has(r.id));
  const keys = [...new Set(rest.map((r) => r.partId ?? `class:${r.cls}`))];
  for (const k of keys) {
    const t = tally((r) => (r.partId ?? `class:${r.cls}`) === k);
    const cls = k.startsWith("class:") ? k.slice(6) : (rest.find((r) => r.partId === k)?.cls ?? null);
    const part = k.startsWith("class:") ? null : (rest.find((r) => r.partId === k)?.part ?? null);
    out.push({
      key: k,
      name: part ? part : `${CLASS_LABEL[cls ?? ""] ?? "Other"} cable`,
      partId: k.startsWith("class:") ? null : k,
      partNumber: part,
      cls,
      kitM: null,
      ...t,
      check: checkOf(null, t.designedM, t.pulledM),
      pending: k.startsWith("class:"),
      simulated: rest.some((r) => (r.partId ?? `class:${r.cls}`) === k && r.simulated),
    });
  }
  const slots = bom?.slots?.length
    ? bom.slots.reduce((a, s) => ({ planned: a.planned + s.planned, installed: a.installed + s.installed, mismatched: a.mismatched + s.mismatched }), { planned: 0, installed: 0, mismatched: 0 })
    : null;
  return { rows: out, kitLines: kit.length, pending: out.filter((r) => r.pending).length, simulated: out.length > 0 && out.every((r) => r.simulated), slots };
}

function uomMetres(l: BomLine): number {
  const u = (l.uom ?? "m").toLowerCase();
  return u === "km" ? l.qty * 1000 : u === "mm" ? l.qty / 1000 : u === "ft" ? l.qty * 0.3048 : l.qty;
}

// ---------- the site switcher ----------

export interface SiteFacts {
  /** Cable operation records (connections). */
  recorded: number;
  pulled: number;
  /** Designed runs (cable_run functional locations). */
  designed: number;
  /** Metres in the released site kit, when known. */
  kitM: number | null;
}

/** "80 runs · 0 pulled · 140 km kit", "No wiring yet". */
export function factsLine(f: SiteFacts | undefined): string {
  if (!f) return "";
  const n = Math.max(f.recorded, f.designed);
  const kit = f.kitM ? `${metres(f.kitM)} kit` : "";
  // "cables", not "runs": the site picker reads it, and that is the word the page leads with.
  if (!n) return kit ? `No cables yet · ${kit}` : "No wiring yet";
  return [`${n.toLocaleString("en-US")} cable${n === 1 ? "" : "s"}`, `${f.pulled} pulled`, kit].filter(Boolean).join(" · ");
}

/** The site the page opens on without a `site` param: most runs, then most kit, then the first by name. */
export function defaultSite<T extends { id: string }>(sites: readonly T[], facts: ReadonlyMap<string, SiteFacts>, name: (s: T) => string): T | null {
  const score = (s: T) => {
    const f = facts.get(s.id);
    return f ? [f.recorded, f.designed, f.kitM ?? 0] : [0, 0, 0];
  };
  return (
    [...sites].sort((a, b) => {
      const [x, y] = [score(a), score(b)];
      for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i];
      return name(a).localeCompare(name(b));
    })[0] ?? null
  );
}

export const LIFECYCLE_STEPS = LIFECYCLE;
