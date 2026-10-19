// The timeline as sentences: each server event becomes "Black box fitted to the P3", "Shipped on Simulated
// freight", "Seen 76 times at …", with who, how long and the raw detail kept for a disclosure. Status
// changes that repeat a move or install are marked so the default view shows each fact once.

import { measureLabel, statusWord, type ActorInput } from "../../../ui/human";
import { commissioning, rootOf, vehicleName, type Provenance } from "./model";
import { measureValue } from "../serial/words";
import type { Clock, Journey, JourneyMaterial, JourneyStep, TimelineEvent } from "./types";
import { actorOf, cableClass, dayKey, noteTime, partText, place, placeName, scanWord, siteWords, slotWords, stepTitle, stepWho, subName, took, workerText } from "./words";

export type Side = "factory" | "site";
export type Category = "status" | "steps" | "parts" | "moves" | "checks" | "site";
export type TlFilter = "all" | "factory" | "site" | "status" | "steps";

export interface TlRow {
  key: string;
  at: string;
  clock: Clock;
  /** On a sim clock, a fact Omega Star only knows the record time of: no time shown, the day of the row before. */
  undated: boolean;
  kind: string;
  side: Side;
  cat: Category;
  /** About a sub-assembly, the black box or a lens panel rather than the P3 itself. */
  sub: boolean;
  text: string;
  who: ActorInput | null;
  whoText?: string;
  /** The producer's own words and codes, for "Details". */
  detail: string;
  /** A code worth a chip (lot, bill of lading). */
  code?: string;
  milestone: boolean;
  took?: string;
  /** Rows folded into this one ("Seen 76 times"), and the last one's time. */
  count: number;
  end?: string;
  /** The same fact as another row (a status change that a move or install already says). */
  repeat: boolean;
  failed?: boolean;
}

const ms = (ts: string | null | undefined) => (ts ? Date.parse(ts) : NaN);
const DEPLOY = new Set(["move", "site_install", "cable", "provisioning", "commissioning", "scan", "ems"]);
const SITE_STATUS = new Set(["in_transit", "in_deployment", "installed", "operating", "shipped"]);

interface Ctx {
  j: Journey;
  root: string;
  lots: Map<string, JourneyMaterial>;
  steps: JourneyStep[];
}

const unitWords = (c: Ctx, serial: string | null | undefined) => (!serial || serial === c.root ? "the P3" : subName(serial));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function findStep(c: Ctx, e: TimelineEvent): JourneyStep | undefined {
  const same = c.steps.filter((s) => s.serial_no === e.serial_no && s.step_code === e.title);
  return same.find((s) => (s.started_at ?? s.occurred_at) === e.at) ?? same[0];
}

type Said = Pick<TlRow, "text"> & Partial<Pick<TlRow, "code" | "who" | "whoText" | "took" | "failed" | "cat" | "sub" | "milestone">>;

const SAY: Record<string, (c: Ctx, e: TimelineEvent) => Said> = {
  received(c, e) {
    const m = c.lots.get(e.title.match(/^Lot (\S+)/)?.[1] ?? "");
    const from = m?.supplier ? ` from ${placeName(m.supplier).replace(/^simulated\s+/i, "")}` : "";
    return { text: `${m ? partText(m.part_name) : "Parts"} received${from}`, code: m?.lot_code, cat: "parts" };
  },
  consumed(c, e) {
    const [, lot, into] = e.title.match(/^Lot (\S+) consumed into (\S+)/) ?? [];
    const m = c.lots.get(lot ?? "");
    return { text: `${m ? partText(m.part_name) : e.detail || "A lot"} went into ${unitWords(c, into)}`, code: lot, cat: "parts", sub: !!into && into !== c.root };
  },
  step(c, e) {
    const s = findStep(c, e);
    const total = c.steps.filter((x) => x.serial_no === e.serial_no && x.step_code.split("/")[1] === e.title.split("/")[1] && x.step_code.startsWith("build/")).length;
    const name = stepTitle(e.title, total || undefined);
    const own = e.serial_no === c.root;
    const failed = !!s?.result && !/^(pass|ok|done)$/i.test(s.result);
    const who = s ? stepWho(s) : { text: workerText(e.by) };
    return {
      text: `${own ? name : `${cap(unitWords(c, e.serial_no))} — ${name.charAt(0).toLowerCase()}${name.slice(1)}`}${failed ? " failed" : ""}`,
      whoText: who.text, took: (s?.duration_s ?? e.duration_s) ? took(s?.duration_s ?? e.duration_s) : undefined, failed, cat: "steps", sub: !own,
    };
  },
  installed_into(c, e) {
    const [, child, parent] = e.title.match(/^(\S+) installed into (\S+)/) ?? [];
    return { text: `${cap(unitWords(c, child))} fitted to ${unitWords(c, parent)}`, cat: "parts", sub: parent !== c.root, milestone: parent === c.root && /-BB$/.test(child ?? "") };
  },
  status(c, e) {
    const [, serial, status] = e.title.match(/^(\S+) → (\S+)$/) ?? [];
    const label = statusWord("serial", status).label.toLowerCase();
    const own = serial === c.root;
    return { text: own ? `Now ${label}` : `${cap(unitWords(c, serial))} now ${label}`, cat: "status", sub: !own, milestone: own };
  },
  move(_c, e) {
    const m = e.title.match(/^(\S+) → (.*)$/);
    const kind = m?.[1] ?? "";
    const to = m?.[2] ?? "";
    if (kind === "ship") return { text: `Shipped on ${vehicleName(to)}`, code: e.detail || undefined, cat: "site", milestone: true };
    const verb = statusWord("stock_move", kind, "kind").label || "Moved";
    return { text: `${verb} to ${placeName(to) || "a new place"}`, code: /\s/.test(e.detail) ? undefined : e.detail || undefined, cat: "site", milestone: true };
  },
  site_install(c, e) {
    const to = e.title.replace(/^site_install → /, "");
    const [site, slot] = to.split("/");
    return { text: `Installed at ${siteWords(site, c.j.deployment?.site?.code === site ? c.j.deployment?.site?.name : null)}${slot ? ` · ${slotWords(slot)}` : ""}`, cat: "site", milestone: true };
  },
  test(c, e) {
    const [, name, raw] = e.title.match(/^(\S+) = (.*)$/) ?? [];
    // "1450 MOhm" → "1,450 MΩ", as on the serial page.
    const [, n, u] = raw?.match(/^(-?[\d.]+)\s*(.*)$/) ?? [];
    const value = n ? measureValue(Number(n), u || null) || raw : raw;
    const failed = /FAIL/.test(e.detail);
    const verdict = /· pass/.test(e.detail) ? " — passed" : failed ? " — failed" : "";
    return { text: `${measureLabel(name).replace(/\b(Tes|Htf|Pcu|Ems|Eol)\b/g, (w) => w.toUpperCase())}: ${value}${verdict}`, failed, cat: "checks", sub: e.serial_no !== c.root, milestone: failed };
  },
  cable(c, e) {
    const [, code, status] = e.title.match(/^Cable (\S+) (\S+)$/) ?? [];
    const cable = c.j.deployment?.cables.find((x) => x.code === code);
    const what = cable ? `${cableClass(cable.cable_class)} cable` : "Cable";
    return { text: `${what} ${statusWord("cable_connection", status).label.toLowerCase()}`, cat: "site" };
  },
  provisioning(_c, e) {
    const w = statusWord("provisioning", e.title.replace(/^Controller /, "")).label;
    // "Enrolled in site EMS" says it already; keep EMS in capitals either way.
    return { text: /\bEMS\b/.test(w) ? w : `Site EMS enrollment: ${w.toLowerCase()}`, cat: "site" };
  },
  commissioning(c, e) {
    const status = e.title.replace(/^Commissioning /, "");
    const cm = commissioning(c.j);
    const n = cm && (cm.latest.completed_at ?? cm.latest.created_at) === e.at ? ` — ${cm.passed} of ${cm.checks.length} checks passed` : "";
    const verb = status === "complete" ? "passed" : status === "failed" ? "failed" : statusWord("commissioning", status).label.toLowerCase();
    return { text: `Commissioning ${verb}${n}`, cat: "site", milestone: true, failed: status === "failed" };
  },
  scan(_c, e) {
    const kind = e.title.match(/^Scan \((\w+)\)/)?.[1] ?? "";
    const where = e.detail.split(" · ")[0];
    const at = place(where)?.name;
    return { text: `${scanWord(kind)}${at && !/^GPS /.test(where) ? ` at ${at}` : ""}`, cat: "site", milestone: kind === "checkin" };
  },
  ems() {
    return { text: "Linked to the site EMS", cat: "site", milestone: true };
  },
};

function row(c: Ctx, e: TimelineEvent, i: number, p: Provenance): TlRow {
  const said = (SAY[e.kind] ?? ((_: Ctx, x: TimelineEvent) => ({ text: x.title })))(c, e);
  const clock = e.clock ?? fallbackClock(e, p);
  const at = !e.clock && e.kind === "status" ? (noteTime(e.detail) ?? e.at) : e.at;
  const site = DEPLOY.has(e.kind) || (e.kind === "status" && SITE_STATUS.has(e.title.split(" → ")[1] ?? ""));
  return {
    key: `${i}:${e.kind}:${e.at}`, at, clock, undated: p.simClock && clock === "recorded", kind: e.kind, side: site ? "site" : "factory",
    cat: said.cat ?? "parts", sub: said.sub ?? false, text: said.text, who: said.whoText ? null : (said.who ?? actorOf(e.by)), whoText: said.whoText,
    detail: [e.title, e.detail].filter(Boolean).join(" · "), code: said.code, milestone: said.milestone ?? false, took: said.took, count: 1,
    repeat: false, failed: said.failed,
  };
}

/** Older servers send no clock: a status note's "at …Z" is the event time; record-dated kinds are "recorded" on a sim clock. */
function fallbackClock(e: TimelineEvent, p: Provenance): Clock {
  if (!p.simClock) return "event";
  if (e.kind === "status") return noteTime(e.detail) ? "event" : "recorded";
  return ["ems", "commissioning", "provisioning", "cable"].includes(e.kind) ? "recorded" : "event";
}

/** Older servers order by record time: put event-dated facts in time order and record-dated ones after them. */
function fallbackOrder(rows: TlRow[]): TlRow[] {
  const dated = rows.filter((r) => !r.undated).sort((a, b) => ms(a.at) - ms(b.at));
  const rest = rows.filter((r) => r.undated).sort((a, b) => ms(a.at) - ms(b.at));
  return [...dated, ...rest];
}

/** A status change that a move or install already says ("Now installed" next to "Installed at …"). */
function markRepeats(rows: TlRow[]) {
  const evidence = (want: (r: TlRow) => boolean) => rows.filter(want);
  const ship = evidence((r) => r.kind === "move" && r.text.startsWith("Shipped"));
  const inst = evidence((r) => r.kind === "site_install");
  for (const r of rows) {
    if (r.kind !== "status" || r.sub) continue;
    const s = r.detail.split(" · ")[0].split(" → ")[1];
    const twin = s === "shipped" || s === "in_transit" ? ship : s === "installed" ? inst : [];
    r.repeat = twin.some((t) => r.clock === "recorded" || Math.abs(ms(t.at) - ms(r.at)) <= 300_000);
  }
  // A record-time status restore that steps back ("Now built" after "Shipped") would read as the unit going
  // backwards: it waits under "Show all".
  let reached = -1;
  for (const r of rows) {
    if (r.sub) continue;
    const s = r.kind === "status" ? r.detail.split(" · ")[0].split(" → ")[1] : r.kind === "move" && r.text.startsWith("Shipped") ? "shipped" : r.kind === "site_install" ? "installed" : null;
    const rank = s ? LADDER.indexOf(s) : -1;
    if (rank < 0) continue;
    if (r.kind === "status" && rank < reached) r.repeat = true;
    reached = Math.max(reached, rank);
  }
}

const LADDER = ["planned", "in_build", "built", "tested", "shipped", "in_transit", "in_deployment", "installed", "commissioning", "operating"];

/** Every event as a sentence row, in time order, the repeats marked and the last P3 step a milestone. */
export function timelineRows(j: Journey, p: Provenance): TlRow[] {
  const c: Ctx = { j, root: rootOf(j)?.serial_no ?? j.serial_no, lots: new Map(j.materials.map((m) => [m.lot_code, m])), steps: j.steps };
  const events = (j.timeline ?? []).filter((e) => !(e.kind === "test" && /^station_cycle_time\b/.test(e.title)));
  let rows = events.map((e, i) => row(c, e, i, p));
  if (!events.some((e) => e.clock)) rows = fallbackOrder(rows);
  rows = foldRuns(foldReceipts(rows));
  markRepeats(rows);
  const firstIn = rows.find((r) => r.kind === "received");
  if (firstIn) firstIn.milestone = true;
  const lastOwn = [...rows].reverse().find((r) => r.kind === "step" && !r.sub);
  if (lastOwn) lastOwn.milestone = true;
  return rows;
}

/**
 * Repeated commissioning runs (a soak test) read as one line where the first was, "34 earlier commissioning
 * runs · all passed", and the latest stays its own milestone, as on the serial page. Each run stays in Details.
 */
function foldRuns(rows: TlRow[]): TlRow[] {
  const runs = rows.filter((r) => r.kind === "commissioning");
  if (runs.length < 3) return rows;
  const earlier = runs.slice(0, -1);
  const bad = earlier.filter((r) => r.failed).length;
  const sum = !bad ? "all passed" : bad === earlier.length ? "all failed" : `${earlier.length - bad} passed, ${bad} failed`;
  const head = earlier[0];
  const one: TlRow = {
    ...head, key: `${head.key}:runs`, text: `${earlier.length} earlier commissioning runs · ${sum}`, count: earlier.length,
    end: earlier[earlier.length - 1].at, detail: earlier.map((r) => r.detail).join("\n"), failed: false, milestone: true,
  };
  const drop = new Set(earlier.slice(1));
  return rows.flatMap((r) => (r === head ? [one] : drop.has(r) ? [] : [r]));
}

/** A day's part receipts read as one line at the first ("6 parts received from inbound truck"); each lot stays in Details. */
function foldReceipts(rows: TlRow[]): TlRow[] {
  const out: TlRow[] = [];
  const first = new Map<string, number>();
  for (const r of rows) {
    const key = `${r.sub ? "sub" : "root"}:${dayKey(r.at)}`;
    const at = r.kind === "received" ? first.get(key) : undefined;
    if (at !== undefined) {
      const prev = out[at];
      out[at] = { ...prev, count: prev.count + 1, detail: `${prev.detail}\n${r.detail}`, end: r.at };
      continue;
    }
    if (r.kind === "received") first.set(key, out.length);
    out.push(r);
  }
  return out.map(folded);
}

export interface TlView {
  filter: TlFilter;
  /** Include sub-unit rows. */
  sub: boolean;
  /** Every row, not only the milestones (the "All" filter). */
  all: boolean;
}

const FILTER: Record<TlFilter, (r: TlRow) => boolean> = {
  all: () => true,
  factory: (r) => r.side === "factory",
  site: (r) => r.side === "site",
  status: (r) => r.cat === "status",
  steps: (r) => r.cat === "steps",
};

/** The rows a view shows: the filter, sub-units on or off, milestones only under "All" until "Show all". */
export function visible(rows: readonly TlRow[], v: TlView): TlRow[] {
  const some = rows.filter((r) => FILTER[v.filter](r) && (v.sub || !r.sub) && (v.all || !r.repeat));
  return fold(v.filter === "all" && !v.all ? some.filter((r) => r.milestone) : some);
}

/** Consecutive rows saying the same thing fold into one: "Seen 76 times at …", "6 parts received". */
export function fold(rows: readonly TlRow[]): TlRow[] {
  const out: TlRow[] = [];
  for (const r of rows) {
    const prev = out.at(-1);
    if (prev && foldable(prev, r)) {
      out[out.length - 1] = { ...prev, count: prev.count + 1, detail: `${prev.detail}\n${r.detail}`, end: r.at };
      continue;
    }
    out.push(r);
  }
  return out.map(folded);
}

const foldable = (a: TlRow, b: TlRow) => a.kind === "scan" && b.kind === "scan" && a.text === b.text;

function folded(r: TlRow): TlRow {
  if (r.count < 2 || /^\d+ (parts received|earlier |.* times)/.test(r.text)) return r;
  if (r.kind === "received") return { ...r, text: `${r.count} parts received${r.text.match(/ from .*$/)?.[0] ?? ""}`, code: undefined };
  const [verb, ...rest] = r.text.split(" at ");
  return { ...r, text: `${verb} ${r.count} times${rest.length ? ` at ${rest.join(" at ")}` : ""}` };
}

export interface Day {
  key: string;
  at: string;
  /** The side the day starts on, for a "Factory / At the site" divider when it changes. */
  side: Side;
  rows: TlRow[];
}

/** Rows by day; an undated row joins the day of the row before it. */
export function byDay(rows: readonly TlRow[]): Day[] {
  const days: Day[] = [];
  for (const r of rows) {
    const k = r.undated && days.length ? days[days.length - 1].key : dayKey(r.at);
    const last = days.at(-1);
    if (last && last.key === k) last.rows.push(r);
    else days.push({ key: k, at: r.at, side: r.side, rows: [r] });
  }
  return days;
}

/** How many rows "Show all" adds. */
export const hiddenCount = (rows: readonly TlRow[], v: TlView) => visible(rows, { ...v, all: true }).length - visible(rows, v).length;
