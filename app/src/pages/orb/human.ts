// What the orb CLI's plan and events mean, in plain sentences: "Remove 1 tracked item: calf-L-0043",
// "mass 15.02 → 15.07 kg", "parts.orb, line 86: can't add a mass to a length". Pure functions, so
// the page and its tests say the same thing.

import type { Diagnostic, OrbEvent, Plan, PlanChange, PlanSeam, ReconcileStatus, RunSummary } from "./events";

/** Export names as people know them (the `--seam` values). */
export const SEAM_LABEL: Record<string, string> = {
  mujoco: "MuJoCo",
  isaac: "Isaac Sim",
  glb: "glTF",
  gltf: "glTF",
  usd: "USD",
  step: "STEP",
  minecraft: "Minecraft",
  emu: "EMU",
  all: "All",
};

export const seamLabel = (s: string) => SEAM_LABEL[s.toLowerCase()] ?? s;

/** A plan address's kind, as a noun: one / many. */
const NOUN: Record<string, [string, string]> = {
  part: ["part", "parts"],
  assembly: ["assembly", "assemblies"],
  site: ["site", "sites"],
  zone: ["zone", "zones"],
  fixture: ["fixture", "fixtures"],
  item: ["tracked item", "tracked items"],
  lifecycle: ["lifecycle", "lifecycles"],
  process: ["process", "processes"],
  seam: ["export", "exports"],
  capture: ["capture", "captures"],
  material: ["material", "materials"],
};

export function noun(type: string, n: number): string {
  const w = NOUN[type] ?? [type, `${type}s`];
  return n === 1 ? w[0] : w[1];
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "go2_final_assembly" → "go2 final assembly"; tracked items keep their id as written. */
export function displayName(ch: Pick<PlanChange, "type" | "name">): string {
  if (ch.type === "item" || ch.type === "capture") return ch.name;
  const s = ch.name.replace(/_/g, " ");
  return s[0].toUpperCase() + s.slice(1);
}

/** SI units of the values orb prints bare (OrbLang keeps quantities in SI). */
const UNIT: Record<string, string> = {
  mass: "kg",
  length: "m",
  width: "m",
  height: "m",
  depth: "m",
  radius: "m",
  diameter: "m",
  thickness: "m",
  area: "m²",
  volume: "m³",
  density: "kg/m³",
  power: "W",
  energy: "J",
  voltage: "V",
  current: "A",
  temperature: "°C",
  pressure: "Pa",
  force: "N",
  torque: "N·m",
  speed: "m/s",
  angle: "°",
};

/** Plain names for the plan's field keys. */
const KEY: Record<string, string> = { inertial: "inertia", links: "links", fixtures: "fixtures", address: "address", geometry: "shape", pose: "position" };

const NUM = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;

/** Half-up rounding that doesn't trip on binary floats (15.065 → 15.07), trailing zeros dropped. */
function fixed(n: number, d: number): string {
  const r = Math.round(Number(`${Math.abs(n)}e${d}`));
  const v = Number(`${r}e-${d}`) * Math.sign(n);
  return v.toFixed(d).replace(/\.?0+$/, "");
}

/** Two numbers rounded alike, keeping enough digits that a change still shows. */
function roundPair(a: number, b: number): [string, string] {
  for (let d = 2; d <= 6; d++) {
    const x = fixed(a, d);
    const y = fixed(b, d);
    if (x !== y || a === b) return [x, y];
  }
  return [String(a), String(b)];
}

const roundOne = (n: number) => (Number.isInteger(n) ? String(n) : fixed(n, Math.abs(n) >= 100 ? 1 : 2));

/** "mass: 15.017 -> 15.065" → "mass 15.02 → 15.07 kg"; "(changed)" → "inertia". */
export function detailText(d: { key: string; from?: string; to?: string }): string {
  const key = KEY[d.key] ?? d.key.replace(/_/g, " ");
  const unit = UNIT[d.key.toLowerCase()];
  if (d.from === undefined && d.to === undefined) return key;
  if (d.from !== undefined && d.to !== undefined && NUM.test(d.from) && NUM.test(d.to)) {
    const [a, b] = roundPair(Number(d.from), Number(d.to));
    return `${key} ${a} → ${b}${unit ? ` ${unit}` : ""}`;
  }
  if (d.from !== undefined) return `${key} ${d.from} → ${d.to}`;
  const to = d.to ?? "";
  return `${key} ${NUM.test(to) ? `${roundOne(Number(to))}${unit ? ` ${unit}` : ""}` : to}`;
}

/** One change as a line: "go2 — mass 15.02 → 15.07 kg; links". */
export function changeText(ch: PlanChange): string {
  const name = displayName(ch);
  const what = ch.details.map(detailText).join("; ");
  const note = ch.summary && !what ? ` (${ch.summary})` : "";
  return what ? `${name} — ${what}` : `${name}${note}`;
}

export interface PlanGroup {
  op: "-" | "~" | "+";
  verb: "Remove" | "Change" | "Add";
  /** "1 tracked item", "3 things" */
  heading: string;
  rows: { type: string; text: string; name: string }[];
}

/** Removals first, then changes, then additions. */
export function planGroups(plan: Plan): PlanGroup[] {
  const order: [PlanGroup["op"], PlanGroup["verb"]][] = [
    ["-", "Remove"],
    ["~", "Change"],
    ["+", "Add"],
  ];
  const out: PlanGroup[] = [];
  for (const [op, verb] of order) {
    const list = plan.changes.filter((c) => c.op === op);
    if (!list.length) continue;
    const types = new Set(list.map((c) => c.type));
    const heading = types.size === 1 ? `${list.length} ${noun(list[0].type, list.length)}` : plural(list.length, "thing");
    out.push({ op, verb, heading, rows: list.map((c) => ({ type: c.type, name: displayName(c), text: op === "-" ? displayName(c) : changeText(c) })) });
  }
  return out;
}

/** The plan's counts, only the non-zero ones: ["Removes 1", "Changes 3"]. */
export function countPills(plan: Plan): { tone: "bad" | "warn" | "ok"; text: string }[] {
  const c = plan.counts;
  const out: { tone: "bad" | "warn" | "ok"; text: string }[] = [];
  if (c.destroy) out.push({ tone: "bad", text: `Removes ${c.destroy}` });
  if (c.change) out.push({ tone: "warn", text: `Changes ${c.change}` });
  if (c.add) out.push({ tone: "ok", text: `Adds ${c.add}` });
  return out;
}

/** A seam's note, in words: "process go2_final_assembly (kinematic): skipped, seam supports none". */
export function seamNote(seam: string, note: string): string {
  const m = /^process (\S+)(?: \(([^)]*)\))?: (skipped|emitted)(?:, (.*))?$/.exec(note.trim());
  if (!m) return note;
  const what = `the ${m[1].replace(/_/g, " ")} process`;
  if (m[3] === "emitted") return `includes ${what}`;
  const why = /supports none/.test(m[4] ?? "") ? ` (${seamLabel(seam)} has no processes)` : m[4] ? ` (${m[4]})` : "";
  return `leaves out ${what}${why}`;
}

export function seamLine(s: PlanSeam): { label: string; dir: string; notes: string[] } {
  return { label: seamLabel(s.name), dir: s.dir.replace(/\/?$/, "/"), notes: s.notes.map((n) => seamNote(s.name, n)) };
}

const RECONCILE: Record<ReconcileStatus, string> = {
  ok: "Matches",
  drift: "Drifted",
  missing: "Missing",
  unexplained: "Not in the code",
  unverified: "Not checked",
};
export const reconcileLabel = (s: ReconcileStatus) => RECONCILE[s];

const OPS: Record<string, [string, string]> = {
  "+": ["add", "to"],
  "-": ["subtract", "from"],
  "*": ["multiply", "by"],
  "/": ["divide", "by"],
};

const article = (w: string) => (/^[aeiou]/i.test(w) ? "an" : "a");

/** "unit mismatch: cannot + mass and length" → "can't add a mass to a length". */
export function diagMessage(message: string): string {
  const m = /unit mismatch:\s*cannot ([+\-*/]) (\w+) and (\w+)/i.exec(message);
  if (m) {
    const [verb, prep] = OPS[m[1]];
    const [x, y] = [m[2], m[3]];
    return m[1] === "-" ? `can't subtract ${article(y)} ${y} from ${article(x)} ${x}` : `can't ${verb} ${article(x)} ${x} ${prep} ${article(y)} ${y}`;
  }
  const t = message.trim().replace(/^error:\s*/i, "");
  return t ? t[0].toLowerCase() + t.slice(1) : "something in the files is wrong";
}

/** "parts.orb, line 86" (or "" without a location). */
export function whereText(d: Diagnostic): string {
  if (!d.location) return "";
  const file = d.location.file.split(/[\\/]/).pop();
  return `${file}, line ${d.location.line}`;
}

/** "parts.orb, line 86: can't add a mass to a length." */
export function diagText(d: Diagnostic): string {
  const where = whereText(d);
  const msg = diagMessage(d.message);
  const s = where ? `${where}: ${msg}` : msg[0].toUpperCase() + msg.slice(1);
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

/** "Changes 3 things and removes 1 tracked item: calf-L-0043." (removals last, so their names end the sentence) */
export function applySummary(plan: Plan): string {
  const rank = { "~": 0, "+": 1, "-": 2 };
  const groups = planGroups(plan).sort((a, b) => rank[a.op] - rank[b.op]);
  const parts: string[] = [];
  for (const g of groups) {
    const verb = g.verb === "Remove" ? "removes" : g.verb === "Change" ? "changes" : "adds";
    const names = g.op === "-" ? `: ${g.rows.slice(0, 5).map((r) => r.name).join(", ")}${g.rows.length > 5 ? ` and ${g.rows.length - 5} more` : ""}` : "";
    parts.push(`${verb} ${g.heading}${names}`);
  }
  if (!parts.length) return "Nothing in the twin changes.";
  const s = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `${s[0].toUpperCase()}${s.slice(1)}.`;
}

/** "Writes MuJoCo and Isaac Sim exports to build/." */
export function exportsSummary(plan: Plan, seam: string): string {
  const names = plan.seams.length ? plan.seams.map((s) => seamLabel(s.name)) : seam ? [seamLabel(seam)] : [];
  if (!names.length) return "Writes the project's exports.";
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const parent = (d: string) => {
    const t = d.replace(/\/+$/, "");
    return t.includes("/") ? t.slice(0, t.lastIndexOf("/") + 1) : "";
  };
  const dirs = [...new Set(plan.seams.map((s) => parent(s.dir)))].filter(Boolean);
  return `Writes ${list} ${names.length === 1 ? "export" : "exports"}${dirs.length === 1 ? ` to ${dirs[0]}` : ""}.`;
}

/** "Applied · 1.4 s · twin updated (3 changed, 1 removed)". */
export function appliedText(run: RunSummary): string {
  const t = run.elapsed !== undefined ? ` · ${run.elapsed < 10 ? run.elapsed.toFixed(1) : Math.round(run.elapsed)} s` : "";
  const c = run.plan?.counts;
  const bits = c ? [c.add && `${c.add} added`, c.change && `${c.change} changed`, c.destroy && `${c.destroy} removed`].filter(Boolean) : [];
  return `Applied${t}${bits.length ? ` · twin updated (${bits.join(", ")})` : ""}`;
}

/** "MuJoCo scene" for an export's main file. */
export function outputTitle(seam: string, main?: string): string {
  const label = seamLabel(seam);
  if (main && /\.(xml|usd[az]?|glb|gltf)$/i.test(main)) return `${label} scene`;
  if (main && /\.(step|stp)$/i.test(main)) return `${label} model`;
  return label;
}

/** One JSON event as a line: "0.02 s · compile · compiling ." */
export function eventLine(e: OrbEvent): string {
  const t = typeof e.t === "number" ? `${e.t < 10 ? e.t.toFixed(2) : e.t.toFixed(1)} s` : "";
  const stage = e.stage?.replace(/^seam:/, "export ") ?? "";
  let msg = e.event === "done" ? (e.ok === true ? "done" : "stopped") : (e.message ?? "").replace(/^seam \S+:\s*/, "").replace(/\s*\.\.\.$/, "…");
  if (msg === e.stage) msg = "";
  const files = e.files?.length && !/\bwrote\b/.test(msg) ? `wrote ${plural(e.files.length, "file")}` : "";
  return [t, e.event === "error" ? `error in ${stage}` : stage, msg, files].filter(Boolean).join(" · ");
}

/** A world-graph address as a label: "site.austin_office.zone.lab" → "Zone · lab". */
export function addressLabel(addr: string): string {
  const parts = addr.split(".");
  const type = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
  const name = parts[parts.length - 1];
  const kind = { site: "Site", zone: "Zone", fixture: "Fixture", item: "Tracked item" }[type] ?? type;
  return `${kind} · ${type === "item" ? name : name.replace(/_/g, " ")}`;
}

/** "1 site · 3 zones · 4 fixtures · 1 item". */
export function worldStatsText(s: { sites: number; zones: number; fixtures: number; items: number; placeholders: number }): string {
  const bits = [plural(s.sites, "site"), plural(s.zones, "zone"), plural(s.fixtures, "fixture"), plural(s.items, "item")];
  if (s.placeholders) bits.push(`${plural(s.placeholders, "mesh", "meshes")} shown as markers`);
  return bits.join(" · ");
}
