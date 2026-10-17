// What the journey says at a glance, derived from the server's answer: is it simulated, where is it,
// the one-sentence lede, the key facts, the next step, the parts tree and the commissioning summary.
// Pure functions; components only lay these out.

import { count, explainCode, isSimulated, looksLikeCode, parseSimNote, scenarioInfo, statusWord } from "../../../ui/human";
import { lowerFirst } from "../../../ui/human/codes";
import type { BomFill, BomLine, CheckItem, DeployCommissioning, Journey, JourneyMaterial, JourneyMove, JourneyStage, JourneyStep, JourneyUnit, LooseUnit } from "./types";
import { recordsOf, withEvidence } from "./evidence";
import { ahead, dayText, listText, noteTime, partText, place, siteCodeIn, siteWords, slotWords, subName, unitTitle } from "./words";

const ms = (ts: string | null | undefined) => (ts ? Date.parse(ts) : NaN);
const latest = <T>(xs: readonly T[], at: (x: T) => string | null | undefined): T | undefined =>
  xs.reduce<T | undefined>((best, x) => (best === undefined || ms(at(x)) >= ms(at(best)) ? x : best), undefined);

// ---------- simulated or real ----------

export interface Provenance {
  sim: boolean;
  /** The simulation's slug ("mideast-deployment-sim/X04R1"), when the data names one. */
  scenario: string | null;
  /** Facts dated on the simulation's clock (days or weeks off the record time): times read in UTC. */
  simClock: boolean;
}

const SIM_ACTOR = /\bvia [\w.-]*sim(?:-\d+)?\b/i;

/** The server's flags when it sends them; else the shared rule (codes, part, actors) so QR sims are caught too. */
export function provenance(j: Journey): Provenance {
  const notes = (j.status_changes ?? []).map((s) => s.note);
  const fromNote = notes.map((n) => parseSimNote(n)?.scenario).find((s): s is string => !!s && !!scenarioInfo(s));
  const scenario = j.scenario ?? fromNote ?? null;
  const sim =
    j.simulated ??
    (j.classification === "simulated" ||
      isSimulated({ serial_no: j.serial_no, part_number: j.part_number, scenario }) ||
      /\((sim|simulated)\)|simulated line/i.test(j.part_name) ||
      (j.timeline ?? []).some((e) => SIM_ACTOR.test(e.by ?? "")));
  return { sim, scenario, simClock: sim && (j.sim_clock ?? guessSimClock(j)) };
}

/** Older servers don't say: a note dated an hour or more away from its record, or a fact in the future. */
function guessSimClock(j: Journey): boolean {
  const apart = (a: string | null, b: string) => Math.abs(ms(a) - ms(b)) >= 3_600_000;
  return (j.status_changes ?? []).some((s) => apart(noteTime(s.note), s.at)) || (j.timeline ?? []).some((e) => ahead(e.at));
}

/** The simulation run in the code ("X04R1"), for the badge's tooltip. */
export const runOf = (serialNo: string) => explainCode(serialNo)?.run ?? null;

// ---------- the unit tree ----------

export const rootOf = (j: Journey): JourneyUnit | undefined => j.units.find((u) => u.depth === 0) ?? j.units.find((u) => u.serial_no === j.serial_no);

const ROLE_ORDER: Record<string, number> = { p3: 0, black_box: 1, lens_panel: 2, subassembly: 3 };
/** Top-down: the P3, its black box, the lens panels, then the sub-assemblies. */
export const unitsTopDown = (units: readonly JourneyUnit[]) =>
  [...units].sort((a, b) => (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) || a.depth - b.depth || a.serial_no.localeCompare(b.serial_no, "en", { numeric: true }));

/** The name a unit goes by on its P3's page. */
export const unitName = (u: Pick<JourneyUnit, "serial_no" | "part_name" | "depth">) => (u.depth === 0 ? "The P3" : subName(u.serial_no, u.part_name));

// ---------- where it is ----------

export interface Where {
  kind: "site" | "yard" | "road" | "factory" | "none";
  /** "Middle East 01 site · Block 0, row 0, spot 0" */
  text: string;
  site?: { id?: string | null; code: string; name: string } | null;
  slot?: string;
  /** Since when it has been there. */
  since?: string | null;
}

/** Every stock move once (the journey lists them under moves and deployment.logistics). */
export const allMoves = (j: Journey): JourneyMove[] => [...(j.deployment?.logistics ?? []), ...(j.moves ?? [])].filter((m, i, all) => all.findIndex((x) => x.at === m.at && x.kind === m.kind && x.to === m.to) === i);

function siteOf(j: Journey, code: string | undefined): Where["site"] {
  const s = j.deployment?.site;
  if (s && (!code || s.code === code)) return { id: s.id, code: s.code, name: siteWords(s.code, s.name) };
  return code ? { code, name: siteWords(code) } : null;
}

/** Where the unit is now: its slot on a site, a yard or gate on one, the truck, or the factory station. */
export function where(j: Journey): Where {
  const d = j.deployment;
  const open = d?.installs?.find((i) => !i.until);
  if (open) {
    const site = siteOf(j, open.site_code ?? d?.site?.code);
    const slot = slotWords(open.slot_code) || open.slot_name || open.slot_code;
    return { kind: "site", text: [site?.name, slot].filter(Boolean).join(" · "), site, slot, since: open.from };
  }
  if (j.in_transit) {
    const on = vehicleName(j.in_transit.vehicle);
    return { kind: "road", text: on ? `On the road · ${on}` : "On the road", since: j.in_transit.since };
  }
  const last = latest(allMoves(j).filter((m) => m.kind !== "site_install"), (m) => m.at);
  if (last?.to) {
    const p = place(last.to);
    const code = p?.site ?? siteCodeIn(last.to);
    if (code) return { kind: "yard", text: p?.name ?? last.to, site: siteOf(j, code), since: last.at };
    if (last.to_kind === "vehicle" || last.kind === "ship") return { kind: "road", text: p?.name ?? last.to, since: last.at };
    return { kind: "factory", text: p?.name ?? last.to, since: last.at };
  }
  const step = latest(j.steps, (s) => s.occurred_at);
  if (step) return { kind: "factory", text: step.station ? `Factory · ${place(step.station)?.name}` : "Factory", since: step.occurred_at };
  return { kind: "none", text: "" };
}

// ---------- parts ----------

export interface PartsCount {
  /** BOM lines planned for this unit tree. */
  expected: number;
  /** …of which fully filled. */
  filled: number;
  /** Lines short or empty. */
  missing: number;
  /** Fitted parts the BOM doesn't list. */
  extra: number;
}

export function partsCount(bom: readonly BomLine[] | undefined): PartsCount | null {
  if (!bom?.length) return null;
  const planned = bom.filter((l) => l.qty_expected > 0);
  const filled = planned.filter((l) => l.qty_filled >= l.qty_expected).length;
  return { expected: planned.length, filled, missing: planned.length - filled, extra: bom.length - planned.length };
}

/** "11 of 11 fitted", "0 of 2 fitted", "3 fitted · no BOM to check against". */
export function partsText(c: PartsCount | null): string {
  if (!c) return "";
  // The revision plans nothing: there is no BOM to check the parts against (a neutral fact, not a warning).
  if (!c.expected) return `${c.extra} fitted · no BOM to check against`;
  return `${c.filled} of ${c.expected} fitted${c.extra ? ` · ${c.extra} not in the BOM` : ""}`;
}

export interface PartNode {
  key: string;
  name: string;
  /** What filled it: a unit (has children) or a lot. */
  fill?: BomFill;
  state: "fitted" | "missing" | "partial" | "extra";
  /** "1 of 3" when a line takes several and isn't full. */
  qty?: string;
  material?: JourneyMaterial;
  line?: BomLine;
  children: PartNode[];
}

/** The as-built tree: P3 › black box › sub-assembly › kit (lot), one node per filled unit or lot, missing lines as their own node. */
export function partsTree(j: Journey): PartNode[] {
  const bom = j.bom ?? [];
  const root = rootOf(j)?.serial_no ?? j.serial_no;
  const lot = new Map(j.materials.map((m) => [m.lot_code, m]));
  if (!bom.length) return materialsOnly(j);
  const seen = new Set<string>();
  // "Not in the BOM" only means something when the revision plans some parts.
  const planned = bom.some((l) => l.qty_expected > 0);
  const under = (parent: string): PartNode[] => {
    if (seen.has(parent)) return [];
    seen.add(parent);
    return bom.filter((l) => l.parent_serial_no === parent).flatMap((l) => lineNodes(l, under, lot, planned));
  };
  return under(root);
}

function lineState(l: BomLine, planned: boolean): PartNode["state"] {
  if (l.qty_expected <= 0) return planned ? "extra" : "fitted";
  if (l.qty_filled >= l.qty_expected) return "fitted";
  return l.qty_filled > 0 ? "partial" : "missing";
}

function lineNodes(l: BomLine, under: (p: string) => PartNode[], lot: Map<string, JourneyMaterial>, planned: boolean): PartNode[] {
  const state = lineState(l, planned);
  const fitted = l.fills.map((f, i) => ({
    key: `${l.parent_serial_no}/${l.find_number}/${f.code}/${i}`,
    name: f.kind === "serial" ? subName(f.code, l.part_name) : partText(l.part_name),
    fill: f,
    state: state === "extra" ? ("extra" as const) : ("fitted" as const),
    material: f.kind === "lot" ? lot.get(f.code) : undefined,
    line: l,
    children: f.kind === "serial" ? under(f.code) : [],
  }));
  const short = Math.max(0, Math.ceil(l.qty_expected - l.qty_filled));
  if (!short) return fitted;
  const qty = l.qty_expected > 1 ? `${fmtQty(l.qty_filled)} of ${fmtQty(l.qty_expected)}` : undefined;
  return [...fitted, { key: `${l.parent_serial_no}/${l.find_number}/missing`, name: partText(l.part_name), state: "missing", qty, line: l, children: [] }];
}

const fmtQty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2)).replace(/^-0$/, "0");

/** No BOM on the server: the units' tree with the lots each consumed. */
function materialsOnly(j: Journey): PartNode[] {
  const byParent = (p: string): PartNode[] => [
    ...j.units.filter((u) => u.parent_serial_no === p).map((u) => ({
      key: u.serial_no, name: subName(u.serial_no, u.part_name), state: "fitted" as const,
      fill: { kind: "serial", id: u.serial_id, code: u.serial_no, at: u.installed_at ?? "", by: null }, children: byParent(u.serial_no),
    })),
    ...j.materials.filter((m) => m.consumed_into === p).map((m) => ({
      key: `${p}/${m.lot_code}`, name: partText(m.part_name), state: "fitted" as const, material: m,
      fill: { kind: "lot", id: m.lot_id, code: m.lot_code, at: m.consumed_at, by: null }, children: [],
    })),
  ];
  return byParent(rootOf(j)?.serial_no ?? j.serial_no);
}

// ---------- build and time ----------

/** First part received → shipped (or finished), when both are known and in order. */
export function leadTime(j: Journey): { from: string; to: string; ms: number; to_what: "shipped" | "built" } | null {
  const first = j.materials.map((m) => m.received_at).filter((t): t is string => !!t && Number.isFinite(ms(t))).sort((a, b) => ms(a) - ms(b))[0];
  const stage = (k: string) => stagesOf(j).find((s) => s.key === k && s.state !== "pending" && s.at && s.evidenced !== false)?.at ?? null;
  const shipped = stage("shipped");
  // Unshipped: to its last factory step (shipping prep runs after final assembly), so it never reads shorter than the line time.
  const lastStep = j.steps.map((x) => x.occurred_at).sort((a, b) => ms(b) - ms(a))[0];
  const built = stage("final_assembly");
  const end = shipped ?? (built && lastStep && ms(lastStep) > ms(built) ? lastStep : built);
  if (!first || !end) return null;
  const d = ms(end) - ms(first);
  return d >= 0 ? { from: first, to: end, ms: d, to_what: shipped ? "shipped" : "built" } : null;
}

/** Time the line spent on the unit tree: the union of its step intervals (overlaps counted once), in seconds. */
export function lineSeconds(steps: readonly JourneyStep[]): number {
  const iv = steps
    .map((s) => [s.started_at ? ms(s.started_at) : ms(s.occurred_at) - (s.duration_s ?? 0) * 1000, ms(s.occurred_at)] as const)
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b >= a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const [a, b] of iv) {
    if (cur && a <= cur[1]) cur[1] = Math.max(cur[1], b);
    else {
      if (cur) total += cur[1] - cur[0];
      cur = [a, b];
    }
  }
  return (total + (cur ? cur[1] - cur[0] : 0)) / 1000;
}

// ---------- commissioning and EMS ----------

export interface Commissioning {
  latest: DeployCommissioning;
  checks: CheckItem[];
  passed: number;
  failed: number;
  /** The note most checks repeat, said once. */
  sharedNote: string | null;
  attempts: number;
}

export const checksOf = (c: DeployCommissioning | undefined): CheckItem[] => (Array.isArray(c?.checklist) ? (c!.checklist as CheckItem[]) : []);

export function commissioning(j: Journey): Commissioning | null {
  const all = j.deployment?.commissionings ?? [];
  const last = latest(all, (c) => c.completed_at ?? c.created_at);
  if (!last) return null;
  const checks = checksOf(last);
  // The note most checks repeat (≥ 2), said once above the list; the others stay on their row.
  const tally = new Map<string, number>();
  for (const k of checks) if (k.note) tally.set(k.note, (tally.get(k.note) ?? 0) + 1);
  const [top, n] = [...tally].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
  const shared = n >= 2 ? top : null;
  return {
    latest: last, checks, attempts: all.length, sharedNote: shared,
    passed: checks.filter((c) => c.status === "pass").length, failed: checks.filter((c) => c.status === "fail").length,
  };
}

export type EmsState = { label: string; tone: "ok" | "neutral" | "warn"; link?: { ems_site_id: string; ems_system_id: string } };

/** "Linked" when an active EMS link exists, else the controller's enrollment in words. */
export function ems(j: Journey): EmsState | null {
  const d = j.deployment;
  const link = d?.ems_links.find((l) => l.active);
  if (link) return { label: "Linked", tone: "ok", link };
  const prov = latest(d?.provisionings ?? [], (p) => p.updated_at);
  if (prov) {
    const w = statusWord("provisioning", prov.status);
    return { label: w.label, tone: w.tone === "ok" ? "ok" : "neutral" };
  }
  return d?.site ? { label: "Not linked", tone: "neutral" } : null;
}

// ---------- the lede and the next step ----------

const stageAt = (stages: readonly JourneyStage[], key: string) => stages.find((s) => s.key === key)?.at ?? null;

function lastStep(j: Journey): JourneyStep | undefined {
  return latest(j.steps, (s) => s.occurred_at);
}

/** Built on a simulation's clock: say so after a date ("Dec 7, 2026 (simulated time)"). */
const dated = (ts: string | null | undefined, simClock: boolean) => (ts ? `${dayText(ts)}${simClock ? " (simulated time)" : ""}` : "");

/** "3 Fresnel lens panels", "a black box and 3 Fresnel lens panels": the parts built for a unit, not fitted yet. */
export function looseWords(loose: readonly Pick<LooseUnit, "part_id" | "part_name">[]): string {
  const by = new Map<string, { name: string; n: number }>();
  for (const u of loose) {
    const bare = u.part_name.replace(/\s*\(.*\)\s*$/, "");
    // "Fresnel" is a name, so it keeps its capital.
    const g = by.get(u.part_id) ?? { name: /^Fresnel\b/.test(bare) ? bare : lowerFirst(bare), n: 0 };
    g.n++;
    by.set(u.part_id, g);
  }
  const parts = [...by.values()].map((g) => (g.n === 1 ? `${/^[aeiou]/i.test(g.name) ? "an" : "a"} ${g.name}` : count(g.n, g.name)));
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? "");
}

/** One sentence: where the unit is in its life and since when. */
export function lede(j: Journey, p: Provenance): string {
  const w = where(j);
  const since = j.status_since;
  const on = (ts: string | null | undefined) => (ts ? ` on ${dated(ts, p.simClock)}` : "");
  const sinceText = (ts: string | null | undefined) => (ts ? `, since ${dated(ts, p.simClock)}` : "");
  const c = partsCount(j.bom);
  const me = rootOf(j);
  // A component's journey ends where it was fitted; after that it travels inside its unit.
  if (me && me.role !== "p3" && me.parent_serial_no) return `Fitted into ${unitTitle(me.parent_serial_no)}${on(me.installed_at)}; from here it travels with that unit.`;
  switch (j.journey_status) {
    case "planned":
      if (j.loose?.length) return `Planned — ${looseWords(j.loose)} built for it, not fitted yet.`;
      return j.steps.length ? `Planned; ${j.steps.length} build steps recorded so far.` : "Planned — no build work recorded yet.";
    case "in_build": {
      const parts = c?.expected ? `${c.filled} of ${c.expected} parts fitted` : "parts going in";
      const step = lastStep(j);
      return `Being built — ${parts}${step ? `, last step ${dated(step.occurred_at, p.simClock)}` : ""}.`;
    }
    case "built":
      return `Built${on(stageAt(stagesOf(j), "final_assembly") ?? since)}; not tested yet.`;
    case "tested":
      return `Built and tested${on(stageAt(stagesOf(j), "final_assembly") ?? since)}; not shipped yet.`;
    case "shipped":
    case "in_transit": {
      const to = j.in_transit?.tracking?.destination?.name ?? (w.site?.name || "");
      return `On the way${to ? ` to ${to}` : ""}${sinceText(j.in_transit?.since ?? since)}.`;
    }
    case "in_deployment":
      return w.site ? `At ${w.text}${sinceText(w.since ?? since)}, not installed in a slot yet.` : `On site${sinceText(since)}, not installed in a slot yet.`;
    case "installed":
      return `Installed at ${w.text || "its site"}${sinceText(w.since ?? since)}.`;
    case "operating":
      return `Operating at ${w.text || "its site"}${sinceText(since)}.`;
    default: {
      const s = statusWord("serial", j.journey_status);
      return `${s.label}${sinceText(since)}.`;
    }
  }
}

export interface Next {
  text: string;
  /** The page that acts on it. */
  action?: { label: string; to: "unit" | "commission" | "transit" | "serial" };
  tone?: "warn" | "bad";
}

/** What happens next, derived from state; the page is read-only, so it links to where the action lives. */
export function nextStep(j: Journey): Next | null {
  const c = commissioning(j);
  const e = ems(j);
  const parts = partsCount(j.bom);
  const s = j.journey_status;
  if (c && c.failed) return { text: `Commissioning failed on ${dayText(c.latest.completed_at ?? c.latest.created_at)} — ${c.failed} ${c.failed === 1 ? "check" : "checks"} failed.`, tone: "bad", action: { label: "Open commissioning", to: "commission" } };
  if (s === "installed") {
    if (!c) return { text: "Installed but not commissioned yet.", action: { label: "Open commissioning", to: "commission" } };
    if (c.latest.status !== "complete") return { text: `Commissioning ${statusWord("commissioning", c.latest.status).label.toLowerCase()} — ${c.passed} of ${c.checks.length} checks passed.`, action: { label: "Open commissioning", to: "commission" } };
    return { text: `Commissioning passed${e?.link ? " and the EMS link is live" : ""}; waiting to be marked Operating.`, action: { label: "Open live view", to: "unit" } };
  }
  if (s === "operating") return { text: "Running at the site.", action: { label: "Open live view", to: "unit" } };
  if (s === "in_deployment") return { text: "On site, waiting to be installed in a slot." };
  if (s === "shipped" || s === "in_transit") return { text: "On the road.", action: j.in_transit?.tracking ? { label: "Follow it live", to: "transit" } : undefined };
  if (s === "planned") return { text: j.loose?.length ? "Its parts are being built; the unit's own build hasn't started." : "Waiting for the build to start." };
  const n = parts?.missing ? `${parts.missing} ${parts.missing === 1 ? "part" : "parts"}` : "";
  if (n && s === "in_build") return { text: `Being built — ${n} still to fit.`, action: { label: "Open serial record", to: "serial" } };
  // Built with BOM lines still empty: say so before "ready to ship".
  if (n && (s === "built" || s === "tested")) return { text: `${n} missing from the BOM — check before it ships.`, tone: "warn", action: { label: "Open serial record", to: "serial" } };
  if (s === "tested") return { text: "Ready to ship — no shipment yet." };
  if (s === "built") return { text: "Waiting for its end-of-line test." };
  return null;
}

/** The vehicle in words: "Simulated freight to …" → "Simulated freight", "Flatbed BOL-…, Austin HQ to …" → "Flatbed", a pool truck by its code. */
export function vehicleName(text: string | null | undefined): string {
  const p = place(text);
  if (!p) return "";
  const byCode = p.code ? explainCode(p.code) : null;
  if (byCode?.kind === "vehicle") return byCode.short;
  const n = p.name.replace(/,.*$/, "").replace(/\s+\bto\b\s+.*$/i, "").replace(/\s*\([^)]*\)$/, "");
  return n.split(" ").filter((w) => !looksLikeCode(w)).join(" ").trim() || p.name;
}

const cache = new WeakMap<Journey, JourneyStage[]>();

/**
 * The stages with their evidence and times. An older server (no `sim_clock`) dates a stage reached by a
 * status change at its record time and leaves "On site" undated: the change's own "at …Z" note time and
 * the first check-in or site move fill those in, so the rail runs in order.
 */
export function stagesOf(j: Journey): JourneyStage[] {
  const hit = cache.get(j);
  if (hit) return hit;
  const old = j.sim_clock === undefined;
  const root = rootOf(j)?.serial_no ?? j.serial_no;
  const noteAt = new Map<string, string>();
  if (old) for (const c of j.status_changes ?? []) if (c.serial_no === root && noteTime(c.note)) noteAt.set(c.at, noteTime(c.note)!);
  const records = recordsOf({ ...j, serial_no: root }, (to) => !!siteCodeIn(to));
  const out = j.stages.map((s) => {
    const at = old && s.at ? noteAt.get(s.at) ?? s.at : s.at;
    return withEvidence({ ...s, at }, records);
  });
  cache.set(j, out);
  return out;
}

/** "Black box, 3 lens panels and 3 sub-assemblies". */
export function treeText(units: readonly JourneyUnit[]): string {
  const n = (role: string) => units.filter((u) => u.role === role).length;
  const part = (k: number, one: string, many: string) => (k ? (k === 1 ? one : `${k} ${many}`) : "");
  return listText([part(n("black_box"), "black box", "black boxes"), part(n("lens_panel"), "1 lens panel", "lens panels"), part(n("subassembly"), "1 sub-assembly", "sub-assemblies")]);
}
