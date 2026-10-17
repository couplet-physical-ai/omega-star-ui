// A serial's lifecycle (OS 3.2): which phase each history kind belongs to, and the rail's six
// stages (parts → build → ship → install → commission → operate) with what proves each one.
// Pure: the rail and the timeline feed it history they already hold. The rail itself prefers the
// server's Journey stages (serial/rail.ts); railOf is its fallback (replay, older servers).

import type { Commissioning, HistoryItem, InstalledAsset } from "../../omega/data";

export type StageId = "procure" | "build" | "ship" | "deploy" | "commission" | "operate";
export type Phase = StageId | "quality" | "other";

/** Six headings people know ("Procure" is a purchasing word: on a unit it means its parts came in). */
export const STAGES: readonly { id: StageId; label: string }[] = [
  { id: "procure", label: "Parts" },
  { id: "build", label: "Build" },
  { id: "ship", label: "Ship" },
  { id: "deploy", label: "Install" },
  { id: "commission", label: "Commission" },
  { id: "operate", label: "Operate" },
];

/** Filter chips, in lifecycle order; quality (faults, NCRs) and anything unknown come last. */
export const PHASES: readonly { id: Phase; label: string }[] = [...STAGES, { id: "quality", label: "Quality" }, { id: "other", label: "Other" }];

const KIND_PHASE: Record<string, Phase> = {
  consume: "procure",
  install: "build", remove: "build", installed_in: "build", removed_from: "build", step: "build", measurement: "build",
  shipped: "ship", stock_move: "ship",
  site_install: "deploy", site_remove: "deploy",
  qr_planned: "commission", qr_scan: "commission", ems_enroll: "commission", qr_retired: "commission",
  commissioning_created: "commission", commission_item: "commission", ems_linked: "commission", commissioning_completed: "commission",
  ems_link_created: "commission", ems_link_updated: "commission",
  ems_online: "operate",
  fault: "quality", ncr: "quality",
};

/**
 * The history kinds a phase's rows can have, for a server-side filter (`kinds`): its own kinds plus
 * status changes (phaseOf files those by the status). Null for "other" (anything unknown).
 */
export function phaseKinds(phase: Phase): string[] | null {
  if (phase === "other") return null;
  const own = Object.keys(KIND_PHASE).filter((k) => KIND_PHASE[k] === phase);
  return phase === "quality" || phase === "commission" ? own : [...own, "status"];
}

/** Serial statuses by the stage they belong to (in_transit, in_deployment, operating are PR #21's). */
export const STATUS_STAGE: Record<string, StageId> = {
  planned: "procure", in_build: "build", built: "build", tested: "build", shipped: "ship", in_transit: "ship",
  in_deployment: "deploy", installed: "deploy", operating: "operate",
};
/** Statuses that mean a stage is under way rather than finished. */
const UNDER_WAY = new Set(["planned", "in_build", "in_transit", "in_deployment"]);

/** Unique per row: `key_id` on D4 servers; older ones only have the ref (and a kind + time to tell rows apart). */
export const itemKey = (h: HistoryItem) => `${h.kind}:${h.key_id ?? h.ref.id}:${h.at}`;

/** The kinds that prove a stage: the rail asks for only these (`kinds`, D4 Rev 2), past any soak-test noise. */
export const MILESTONE_KINDS = [
  "consume", "step", "status", "shipped", "stock_move", "site_install", "commissioning_completed", "ems_online", "installed_in", "removed_from",
] as const;

/**
 * The rail's evidence, newest first: the milestones answer joined with the rows the timeline has
 * loaded. An older server ignores `kinds` and answers its first page, which adds nothing new.
 */
export function railItems(milestones: readonly HistoryItem[] | undefined, loaded: readonly HistoryItem[]): readonly HistoryItem[] {
  if (!milestones?.length) return loaded;
  const seen = new Set(loaded.map(itemKey));
  const extra = milestones.filter((h) => !seen.has(itemKey(h)));
  if (!extra.length) return loaded;
  return [...loaded, ...extra].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** "Status -> in_transit" → "in_transit". */
export function statusOf(h: Pick<HistoryItem, "kind" | "title">): string | null {
  if (h.kind !== "status") return null;
  const m = /(?:->|→)\s*(.+?)\s*$/.exec(h.title);
  return m ? m[1].toLowerCase().replace(/\s+/g, "_") : null;
}

export function phaseOf(h: Pick<HistoryItem, "kind" | "title">): Phase {
  const status = statusOf(h);
  if (status) return STATUS_STAGE[status] ?? "other";
  return KIND_PHASE[h.kind] ?? "other";
}

// ---------- the rail ----------

export type StageState = "done" | "active" | "gap" | "todo";

export interface StageView {
  id: StageId;
  label: string;
  /** done; active (under way now); gap (a later stage happened, this one has no record); todo. */
  state: StageState;
  current: boolean;
  /** When it happened (or started), if known. */
  at: string | null;
  /** A short fact under the label ("Commissioning open", "Online now"). */
  note: string | null;
}

export interface RailInputs {
  /** The serial's own status. */
  status: string | null;
  /** History loaded so far (newest first). */
  items: readonly HistoryItem[];
  /** When the first lot went into the build tree (from /trace), or null for none. */
  lotAt: string | null;
  /** When the last component was built in (from /trace), or null for none. */
  builtAt?: string | null;
  openInstall: InstalledAsset | null;
  commissioning: Commissioning | null;
  operating: boolean;
}

interface Evidence {
  done: boolean;
  active: boolean;
  at: string | null;
  note: string | null;
}
const none = (): Evidence => ({ done: false, active: false, at: null, note: null });

/** Earliest for procure (when it began), latest elsewhere (when it was last proven). */
const pick = (stage: StageId, a: string | null, b: string | null) => (!a ? b : !b ? a : stage === "procure" ? (a < b ? a : b) : a > b ? a : b);

function fromStatus(ev: Record<StageId, Evidence>, status: string | null) {
  const stage = status ? STATUS_STAGE[status] : undefined;
  if (!stage) return;
  if (UNDER_WAY.has(status!)) ev[stage].active = true;
  else ev[stage].done = true;
}

/** Kinds whose presence finishes their stage (others only add to the timeline). */
function finishes(h: HistoryItem, phase: Phase): boolean {
  if (phase === "procure" || phase === "deploy") return h.kind === "consume" || h.kind === "site_install";
  if (phase === "build") return h.kind === "step" || h.kind === "measurement" || h.kind === "install" || statusDone(h);
  if (phase === "ship") return h.kind === "shipped" || (h.kind === "stock_move" && /^ship\b/i.test(h.title)) || statusOf(h) === "shipped";
  if (phase === "commission") return h.kind === "commissioning_completed";
  return false;
}
const statusDone = (h: HistoryItem) => ["built", "tested"].includes(statusOf(h) ?? "");

/** When the build finished, one event for the lede, the rail and the timeline: the "tested" (else "built") status change. */
export function finishedAt(items: readonly HistoryItem[] | undefined, status: "built" | "tested" = "tested"): string | null {
  const of = (s: string) => items?.filter((h) => statusOf(h) === s).reduce<string | null>((a, h) => (!a || h.at > a ? h.at : a), null) ?? null;
  return of(status) ?? (status === "tested" ? of("built") : null);
}

function fromHistory(ev: Record<StageId, Evidence>, items: readonly HistoryItem[]) {
  for (const h of items) {
    const phase = phaseOf(h);
    if (phase === "quality" || phase === "other" || phase === "operate") continue;
    const e = ev[phase];
    if (finishes(h, phase)) e.done = true;
    const status = statusOf(h);
    if (status && UNDER_WAY.has(status)) e.active = true;
    e.at = pick(phase, e.at, h.at);
  }
  // Build reads the moment it passed final test (the timeline's "Passed final test"), not a later station row.
  const done = finishedAt(items);
  if (done) ev.build.at = done;
}

function fromMirror(ev: Record<StageId, Evidence>, x: RailInputs) {
  if (x.lotAt) (ev.procure.done = true), (ev.procure.at = pick("procure", ev.procure.at, x.lotAt));
  if (x.builtAt) (ev.build.done = true), (ev.build.at = pick("build", ev.build.at, x.builtAt));
  if (x.openInstall && !x.openInstall.valid_to) {
    ev.deploy.done = true;
    ev.deploy.at ??= x.openInstall.valid_from;
  }
  const c = x.commissioning;
  if (c?.status === "complete") (ev.commission.done = true), (ev.commission.at = c.completed_at ?? ev.commission.at);
  // The run that matters now decides: an earlier run that passed doesn't finish commissioning while a new one is
  // open or failed (else Operate would read "Now" mid-run).
  else if (c?.status === "open") (ev.commission.done = false), (ev.commission.active = true), (ev.commission.note = "Commissioning open");
  else if (c?.status === "failed") (ev.commission.done = false), (ev.commission.note = "Commissioning failed");
}

function operateEvidence(x: RailInputs): Evidence {
  const online = x.items.find((h) => h.kind === "ems_online")?.at ?? null;
  if (x.operating || x.status === "operating") return { done: true, active: false, at: online, note: "Online now" };
  // Not operating yet: no note, so the rail never says "online" beside a run whose online check is still open.
  return { ...none(), at: online, note: null };
}

/** The rail: each stage's state, with Current on the stage the unit is in now. */
export function railOf(x: RailInputs): StageView[] {
  const ev = { procure: none(), build: none(), ship: none(), deploy: none(), commission: none(), operate: operateEvidence(x) };
  fromHistory(ev, x.items);
  fromStatus(ev, x.status);
  fromMirror(ev, x);
  const furthest = (keep: (e: Evidence) => boolean) => STAGES.reduce((n, s, i) => (keep(ev[s.id]) ? i : n), -1);
  const lastDone = furthest((e) => e.done);
  const active = furthest((e) => e.active && !e.done);
  const last = Math.max(lastDone, active);
  // Under way beyond the last finished stage, else the stage after it (operate once it holds). Operate is "Now"
  // only once the latest commissioning passed (or the record says operating).
  const open = ev.commission.active && !ev.commission.done;
  const end = STAGES.length - 1;
  const current = ev.operate.done && !open ? end : open ? STAGES.findIndex((s) => s.id === "commission") : active > lastDone ? active : Math.min(lastDone + 1, end);
  return STAGES.map((s, i) => {
    const e = ev[s.id];
    const state: StageState = e.done || (e.active && i < lastDone) ? "done" : e.active ? "active" : i < last ? "gap" : "todo";
    return { id: s.id, label: s.label, state, current: i === current, at: e.at, note: e.note };
  });
}
