// The Commission page in people's words, over flow.ts's agent-facing trace (which stays as is):
// four milestones for the seven steps, the run's status, every error as a title + one fix line +
// one action, and the activity list. Pure: no React, so the tests read it directly.

import { checkName, count, day, explainCode, siteName as kitSiteName, statusWord, unitName as kitUnitName, type Tone } from "../../ui/human";
import { failedStep, nextStep, openItems, outcome, STEP_IDS, type Run, type StepError, type StepId, type StepState } from "./flow";

// ---------- names ----------

/**
 * "X04R1-QR-P3-0001" → "P3 #0001"; anything else as given. Where series can mix on one screen, pass
 * `distinct` ("P3 #0001 · QR bench", the kit's unitName).
 */
export function unitName(serial: string | null | undefined, opts?: { distinct?: boolean }): string {
  if (!serial || serial === "—") return "This unit";
  if (opts?.distinct) return kitUnitName(serial, { distinct: true }) || serial;
  const info = explainCode(serial);
  return info?.kind === "serial" ? info.short : serial;
}

/** A simulated unit: the serial says so (sim run prefix) or the provisioning carries a scenario. */
export const isSimUnit = (serial: string | null | undefined, scenario?: string | null) => !!scenario || (!!serial && !!explainCode(serial)?.isSim);

/** "P3-QR-01" → "Slot 1"; other slot codes as given. */
export function slotName(code: string | null | undefined): string | null {
  if (!code) return null;
  const info = explainCode(code);
  return info?.kind === "position" ? info.short : code;
}

/** A site's name, the kit's (one name on every page, R5 F2): "Middle East deployment site", "P3 QR commissioning bench". */
export const siteName = (name: string | null | undefined, code?: string | null) => kitSiteName({ name, code }) || code || "its site";

/** "2026-10-16" → "Oct 16, 2026" (a calendar date: no time zone shift). */
export function builtOn(ymd: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd ?? "");
  return m ? day(new Date(+m[1], +m[2] - 1, +m[3])) : (ymd ?? "");
}

const ORD = ["", "1st", "2nd", "3rd"];
export const nth = (n: number) => ORD[n] ?? `${n}th`;

// ---------- milestones ----------

export type MilestoneId = "label" | "find" | "register" | "online";
export type MilestoneStatus = "idle" | "running" | "partial" | "ok" | "warn" | "fail";

export interface MilestoneInfo {
  id: MilestoneId;
  title: string;
  /** The pill while it runs. */
  doing: string;
  /** Before it runs (≤ 8 words). */
  blurb: string;
  steps: StepId[];
}

export const MILESTONES: MilestoneInfo[] = [
  { id: "label", title: "Read label", doing: "Reading the label…", blurb: "Reads the code on the label.", steps: ["parse"] },
  { id: "find", title: "Find its slot", doing: "Finding its slot…", blurb: "Looks up its site and slot.", steps: ["resolve", "locate"] },
  { id: "register", title: "Register the scan", doing: "Registering the scan…", blurb: "Saves the scan in Omega Star.", steps: ["scan"] },
  { id: "online", title: "Bring online", doing: "Bringing it online…", blurb: "The site adds it and reads it.", steps: ["enroll", "link", "done"] },
];

export const milestoneOf = (step: StepId): MilestoneInfo => MILESTONES.find((m) => m.steps.includes(step))!;

export interface Milestone extends MilestoneInfo {
  status: MilestoneStatus;
  /** One short line under the title. */
  detail: string;
}

function statusOf(states: StepState[]): MilestoneStatus {
  const st = states.map((s) => s.status);
  if (st.includes("fail")) return "fail";
  if (st.includes("running")) return "running";
  if (st.every((s) => s === "ok" || s === "warn")) return st.includes("warn") ? "warn" : "ok";
  return st.some((s) => s !== "idle") ? "partial" : "idle";
}

/** Where the run says the unit goes: "Slot 1 at P3 QR commissioning bench". */
export function placeOf(run: Run): string | null {
  const d = run.resolved?.deployment;
  if (!d) return null;
  const slot = slotName(d.slot_code);
  const site = siteName(d.site_name, d.site_code);
  return slot ? `${slot} at ${site}` : site;
}

export function milestones(run: Run | null, opts: { operating?: boolean } = {}): Milestone[] {
  return MILESTONES.map((m) => {
    if (!run) return { ...m, status: "idle" as const, detail: m.blurb };
    const status = statusOf(m.steps.map((id) => run.steps[id]));
    return { ...m, status, detail: detailOf(m.id, status, run, opts.operating === true) };
  });
}

function detailOf(id: MilestoneId, status: MilestoneStatus, run: Run, operating: boolean): string {
  const p = status === "fail" ? problemFor(run) : null;
  if (p) return p.short;
  const s = run.steps;
  switch (id) {
    case "label":
      if (status === "ok" || status === "warn") return [unitName(run.serial), run.manufacturedOn ? `built ${builtOn(run.manufacturedOn)}` : ""].filter(Boolean).join(" · ");
      return status === "running" ? "Reading…" : "Reads the code on the label.";
    case "find": {
      const place = placeOf(run);
      if (s.resolve.status === "running") return "Looking it up in Omega Star…";
      if (!place) return "Looks up its site and slot.";
      if (s.locate.status === "warn") return `${place} · no location`;
      // Found, its position not taken yet (the pause pill says "next: record its location").
      return s.resolve.status === "ok" && s.locate.status === "idle" ? `${place} · location next` : place;
    }
    case "register":
      if (status === "ok" || status === "warn") return "Saved in Omega Star";
      return status === "running" ? "Saving the scan…" : "Saves the scan in Omega Star.";
    case "online":
      if (s.enroll.status === "running") return run.relay ? "Waiting for the site to add it…" : "Adding it to the site…";
      if (s.link.status === "running") return "Updating the checklist…";
      if (status === "warn" && openItems(run).length) return "Waiting to come online";
      if (status === "ok" || status === "warn") return operating ? "Online" : "Commissioned";
      if (status === "partial") return s.enroll.status === "warn" ? "Added; not online yet" : "Added to the site";
      return "The site adds it and reads it.";
  }
}

// ---------- the run's lifetime (the page's stepper) ----------

export type RunStageId = "scan" | "locate" | "enroll" | "online";
export type RunStageState = "done" | "current" | "upcoming" | "problem";

export interface RunStage {
  key: RunStageId;
  label: string;
  state: RunStageState;
  /** ≤ 4 words under the step. */
  note: string;
  /** What the step does, on hover. */
  hint: string;
  steps: StepId[];
}

/** Scan → Locate → Enroll → Online: the seven flow steps as the four a person waits through. */
export const RUN_STAGES: readonly { key: RunStageId; label: string; hint: string; steps: StepId[] }[] = [
  { key: "scan", label: "Scan", hint: "Reads the code on the unit's label.", steps: ["parse"] },
  { key: "locate", label: "Find slot", hint: "Finds its site and slot in Omega Star and records where the scan happened.", steps: ["resolve", "locate"] },
  { key: "enroll", label: "Add to site", hint: "Saves the scan in Omega Star; the site adds the unit to its EMS.", steps: ["scan", "enroll"] },
  { key: "online", label: "Online", hint: "The site EMS reads the unit and the checklist is ticked.", steps: ["link", "done"] },
];

function stageNote(key: RunStageId, status: MilestoneStatus, run: Run, operating: boolean): string {
  if (status === "fail") return problemFor(run)?.short ?? "Stopped";
  const s = run.steps;
  switch (key) {
    case "scan":
      return status === "ok" || status === "warn" ? unitName(run.serial) : status === "running" ? "Reading…" : "";
    case "locate": {
      if (s.resolve.status === "running") return "Looking it up…";
      const d = run.resolved?.deployment;
      const where = d ? (slotName(d.slot_code) ?? siteName(d.site_name, d.site_code)) : "";
      return s.locate.status === "warn" ? `${where ? `${where} · ` : ""}no location` : where;
    }
    case "enroll":
      if (s.enroll.status === "running") return run.relay ? "Site adding it…" : "Adding it…";
      if (s.scan.status === "running") return "Saving…";
      return status === "ok" || status === "warn" ? "Added" : status === "partial" ? "Saved" : "";
    case "online":
      if (s.link.status === "running") return "Checking…";
      if (openItems(run).length && (status === "ok" || status === "warn")) return "Not online yet";
      return status === "ok" || status === "warn" ? (operating ? "Online" : "Commissioned") : "";
  }
}

/**
 * The stepper's four stages for a run (no run: Scan is current). A failed step marks its stage as the
 * problem; the first stage not done yet is current; an enrolled unit the site can't read yet stays current.
 */
export function runStages(run: Run | null, opts: { operating?: boolean } = {}): RunStage[] {
  if (!run) return RUN_STAGES.map((m, i) => ({ ...m, state: i === 0 ? "current" : "upcoming", note: i === 0 ? "Ready" : "" }));
  const statuses = RUN_STAGES.map((m) => statusOf(m.steps.map((id) => run.steps[id])));
  const waiting = openItems(run).length > 0;
  let current = statuses.findIndex((st) => st === "fail" || st === "running" || st === "partial" || st === "idle");
  if (current < 0 && waiting) current = RUN_STAGES.length - 1;
  return RUN_STAGES.map((m, i) => {
    const st = statuses[i];
    const state: RunStageState = st === "fail" ? "problem" : i === current ? "current" : current >= 0 && i > current ? "upcoming" : "done";
    return { ...m, state, note: stageNote(m.key, st, run, opts.operating === true) };
  });
}

// ---------- the run's status ----------

export interface Pill {
  label: string;
  tone: Tone;
  busy?: boolean;
}

/** The pill next to the unit's name. `operating`: the mirror shows the unit online (OS 2.6). */
export function runPill(run: Run, busy: boolean, operating = false): Pill {
  const o = outcome(run);
  if (busy || o === "running") {
    const running = STEP_IDS.find((id) => run.steps[id].status === "running") ?? nextStep(run) ?? "done";
    return { label: milestoneOf(running).doing, tone: "info", busy: true };
  }
  if (o === "failed") {
    const p = problemFor(run);
    return { label: p ? `Stopped: ${p.short[0].toLowerCase()}${p.short.slice(1)}` : "Stopped", tone: "bad" };
  }
  if (o === "ready") {
    const next = nextStep(run)!;
    if (STEP_IDS.every((id) => run.steps[id].status === "idle")) return { label: "Ready", tone: "neutral" };
    // The pill names what's next on screen: Locate is part of "Find its slot", which already shows the place (R3 P1-7).
    if (next === "locate") return { label: "Paused — next: record its location", tone: "neutral" };
    if (run.steps.locate.status === "warn" && !run.gps) return { label: "Paused — no location yet", tone: "warn" };
    return { label: `Paused — next: ${milestoneOf(next).title.toLowerCase()}`, tone: "neutral" };
  }
  if (openItems(run).length) return { label: "Registered · waiting to come online", tone: "warn" };
  if (o === "warn") return { label: "Commissioned (see notes)", tone: "warn" };
  return { label: operating ? "Online" : "Commissioned", tone: "ok" };
}

/** The sentence under the unit's name: what happened and what happens next. */
export function runLede(run: Run, busy: boolean, operating = false): string {
  const o = outcome(run);
  if (o === "failed") return problemFor(run)?.title ?? "It stopped.";
  if (busy || o === "running") {
    if (run.steps.enroll.status === "running") return run.relay ? "Waiting for the site to add it and bring it online (up to 3 min)." : "Waiting for the site to bring it online.";
    return "Working on it…";
  }
  if (o === "ready") return STEP_IDS.every((id) => run.steps[id].status === "idle") ? "Ready to start." : "Paused after a step. Continue when you're ready.";
  if (openItems(run).length) return "The site can't read its controller yet. It goes online once the controller answers.";
  if (o === "warn") return "Commissioned. Some steps left notes; see Activity.";
  return operating ? "Commissioned and online in the site EMS." : "All four checks passed.";
}

// ---------- errors ----------

export type ProblemAction = "scan-again" | "retry" | "keep-waiting" | "continue" | "sign-in" | "open-sites" | "settings" | "open-web";

export interface RunProblem {
  /** What happened, in a sentence. */
  title: string;
  /** Three or four words for the milestone line. */
  short: string;
  /** What to do, one line. */
  fix: string;
  action: ProblemAction | null;
  /** Running the step again can work (a timeout, the relay not done yet); a 404 can't. */
  retryable: boolean;
  /** Status, code, message and the server's hint, for More details. */
  detail: string;
}

export const ACTION_LABEL: Record<ProblemAction, string> = {
  "scan-again": "Scan another unit",
  retry: "Try again",
  "keep-waiting": "Keep waiting",
  continue: "Continue",
  "sign-in": "Sign in again",
  "open-sites": "Open on Sites",
  settings: "Open settings",
  "open-web": "Open the web app",
};

const RETRYABLE = new Set<ProblemAction>(["retry", "keep-waiting", "continue"]);

export interface ProblemContext {
  unit?: string;
  site?: string | null;
  /** The step talks to the site EMS (not Omega Star). */
  site_ems?: boolean;
  /** The hosted web app (signs in with the browser session; no Settings › Connections). */
  web?: boolean;
}

/** The browser a web scan runs in, for the Location (and Camera) steps people follow: they differ by browser. */
export type Browser = "safari-ios" | "safari" | "chrome" | "firefox" | "other";
export function browserOf(ua: string): Browser {
  if (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && /Mobile\//.test(ua))) return /CriOS|FxiOS|EdgiOS/.test(ua) ? "other" : "safari-ios";
  if (/Firefox\//.test(ua)) return "firefox";
  if (/Chrome\/|Chromium\/|Edg\//.test(ua)) return "chrome";
  if (/Safari\//.test(ua)) return "safari";
  return "other";
}

const LOCATION_HOW: Record<Browser, string> = {
  "safari-ios": "tap aA › Website Settings › Location › Allow",
  safari: "Safari › Settings for This Website › Location › Allow",
  chrome: "click the site-info icon left of the address › Location › Allow",
  firefox: "click the permissions icon left of the address › allow Location",
  other: "allow Location for this site in your browser's site settings",
};

/**
 * The one line a missing position earns: its consequence and the fix where the scan happens, in the
 * steps of the browser it runs in (R3 P1-8). The desktop app has its own default position.
 */
export function noLocation(web: boolean, ua: string = typeof navigator === "undefined" ? "" : navigator.userAgent): string {
  if (!web) return "No location. Commissioning can't finish without one: allow Location, or set one in Settings › Connections › Location when GPS is off.";
  return `No location. Commissioning can't finish without one: ${LOCATION_HOW[browserOf(ua)]}, then scan again.`;
}

/** One error in people's words. Server hints with HTTP verbs, paths or the retired demo mode are dropped. */
export function problemOf(step: StepId, e: StepError, ctx: ProblemContext = {}): RunProblem {
  const unit = ctx.unit ?? "This unit";
  const code = (e.code || "error").toLowerCase();
  const st = e.status || 0;
  const server = ctx.site_ems ? "the site's control system" : "Omega Star";
  // API recipes ("POST /api/v1/serials …") stay in More details › server calls, never on the card.
  const hint = e.hint && !/demo mode|\b(GET|POST|PUT|PATCH|DELETE)\b|\/api\//i.test(e.hint) ? e.hint : "";
  const detail = [[st || "", code].filter(Boolean).join(" · "), e.message, hint].filter(Boolean).join("\n");
  const make = (title: string, short: string, fix: string, action: ProblemAction | null): RunProblem => ({
    title,
    short,
    fix,
    action,
    retryable: !!action && RETRYABLE.has(action),
    detail,
  });
  if (code === "interrupted") return make("This run was interrupted", "Interrupted", "It's safe to carry on from where it stopped.", "continue");
  if (step === "parse" || code === "bad_qr") return make("This label's code is incomplete or isn't a P3 label", "Not a P3 label", "Scan it again, or type the code printed under the QR.", "scan-again");
  if (code === "qr_mismatch") return make("This label belongs to a different unit", "Label doesn't match", "Check you scanned the label on this unit.", "scan-again");
  if (code === "needs_desktop")
    return make("This browser can't reach Omega Star", "Can't reach Omega Star", "Open Omega Star at omegastar.exowatt.com/app, or use the desktop app.", "open-web");
  if (code === "not_data")
    return make("Omega Star answered with a web page instead of data", "Signed out?", "Sign in again, or finish the Wi-Fi login page, then try again.", "sign-in");
  if (st === 401 || /unauthori[sz]ed|auth_failed/.test(code)) return make("You're signed out", "Signed out", "Sign in again, then try again.", ctx.web ? "sign-in" : "settings");
  if (st === 403 || code === "forbidden") return make("You don't have access to commission units", "No access", "Ask an Omega Star admin for access.", null);
  if (code === "relay_pending")
    return make("The site hasn't picked it up yet", "Site hasn't added it", "The scan is saved. Keep waiting, or check that the site relay is running.", "keep-waiting");
  if (code === "wrong_site") return make(`${unit} is planned for a different site`, "Planned elsewhere", "Commission it at its own site, or move it in Omega Star.", "open-sites");
  if (code === "endpoint_taken")
    return make("Another unit already uses this unit's controller address", "Address in use", "Fix the address on Sites, or remove the other unit from the site.", "open-sites");
  if (code === "system_id_taken" || code === "enrolled_as_other")
    return make(
      "The site already knows this unit under another id",
      "Id already in use",
      "Make its site EMS id match in Omega Star, or remove the old entry on the site.",
      "open-sites",
    );
  if (code === "unsupported_contract" || code === "unsupported_protocol")
    return make(
      "The site can't talk to this unit's controller",
      "Controller not supported",
      "Update the site controller, or fix the unit's controller settings in Omega Star.",
      "open-sites",
    );
  if (code === "outside_site_network")
    return make("This unit's controller address isn't on the site network", "Address off-site", "Fix the unit's controller address in Omega Star, then try again.", "open-sites");
  if (code === "ems_unavailable") return make("The site's control system is starting up", "Site starting up", "Wait a minute, then try again.", "retry");
  if (code === "not_configured")
    return make(
      ctx.site_ems ? "No site EMS is set up on this computer" : "Omega Star isn't set up on this computer",
      "Not set up",
      "Add the connection in Settings, then try again.",
      "settings",
    );
  if (code === "tls") return make(`Can't make a secure connection to ${server}`, "Secure connection failed", "Check the address in Settings, then try again.", "settings");
  if (code === "schema_major") return make("This app is older than the server", "App out of date", "Update Omega Star, then try again.", "retry");
  if (code === "bad_document") return make(`${unit}'s plan in Omega Star is incomplete`, "Plan incomplete", "Check the unit on Sites, then scan again.", "open-sites");
  if (code === "out_of_order") return make("This run lost track of a step", "Start over", "Scan the unit again to start over.", "scan-again");
  if (st === 404 || code === "not_found") {
    if (step === "resolve")
      return make(`${unit} isn't planned at any site`, "Not planned in Omega Star", "Ask the deployment lead to plan it in Omega Star, then scan again.", "scan-again");
    return make(`${unit}'s record is gone from ${server}`, "Record gone", "Check the unit on Sites, then scan again.", "open-sites");
  }
  if (st === 409 || code === "conflict") return make(`It conflicts with what ${server} already has`, "Conflict", "Check the unit on Sites, then try again.", "open-sites");
  if (st === 422 || code === "unprocessable")
    return make(`${server[0].toUpperCase()}${server.slice(1)} couldn't accept this unit's details`, "Details refused", "Check the unit on Sites.", "open-sites");
  if (st === 429 || code === "rate_limited") return make("Too many requests just now", "Busy", "Wait a few seconds, then try again.", "retry");
  if (st >= 500 || code === "server_error")
    return make(`${server[0].toUpperCase()}${server.slice(1)} had a problem`, "Server problem", "Try again in a moment. If it keeps happening, tell the Omega Star team.", "retry");
  if (!st && /timeout|unreachable|network|offline/.test(code)) return make(`Can't reach ${server}`, "Can't reach it", "Check the Wi-Fi or VPN, then try again.", "retry");
  return make("Something went wrong", "Stopped", "Try again. If it keeps happening, tell the Omega Star team.", "retry");
}

/** The failed step's error in people's words (null when nothing failed). */
export function problemFor(run: Run, opts: { web?: boolean } = {}): RunProblem | null {
  const id = failedStep(run);
  const e = id ? run.steps[id].error : undefined;
  if (!id || !e) return null;
  const d = run.resolved?.deployment;
  return problemOf(id, e, {
    unit: unitName(run.serial),
    site: d?.site_name ?? null,
    site_ems: id === "enroll" && !run.relay && e.status !== 0 && e.code !== "relay_pending",
    web: opts.web,
  });
}

// ---------- activity ----------

export interface Activity {
  at: string;
  step: StepId;
  tone: "ok" | "warn" | "bad" | "info";
  text: string;
}

const plus = (iso: string | undefined, ms: number | undefined) => (iso ? new Date(new Date(iso).getTime() + (ms ?? 0)).toISOString() : "");

/** What happened, one line per step that ran, in people's words (the HTTP log stays in More details). */
export function activity(run: Run, opts: { web?: boolean; operating?: boolean } = {}): Activity[] {
  const out: Activity[] = [];
  const unit = unitName(run.serial);
  for (const id of STEP_IDS) {
    const s = run.steps[id];
    if (s.status === "idle") continue;
    const at = s.status === "running" ? (s.startedAt ?? "") : plus(s.startedAt, s.ms);
    const again = s.tries > 1 ? ` (${nth(s.tries)} try)` : "";
    const add = (tone: Activity["tone"], text: string) => out.push({ at, step: id, tone, text: text + again });
    if (s.status === "fail") {
      const p = s.error
        ? problemOf(id, s.error, { unit, web: opts.web, site_ems: id === "enroll" && !run.relay && s.error.status !== 0 && s.error.code !== "relay_pending" })
        : null;
      add("bad", p ? `${p.title}. ${p.fix}` : "It stopped.");
      continue;
    }
    if (s.status === "running") {
      const text: Partial<Record<StepId, string>> = {
        parse: "Reading the label…",
        resolve: `Looking up ${unit} in Omega Star…`,
        locate: "Getting this device's location…",
        scan: "Registering the scan in Omega Star…",
        enroll: run.relay ? `Waiting for the site to add ${unit} (up to 3 min)…` : `Adding ${unit} to the site…`,
        link: "Updating the checklist…",
      };
      add("info", text[id] ?? "Working…");
      continue;
    }
    const warn = s.status === "warn";
    switch (id) {
      case "parse":
        add("ok", `Label read: ${unit}${run.manufacturedOn ? `, built ${builtOn(run.manufacturedOn)}` : ""}`);
        break;
      case "resolve":
        add(warn ? "warn" : "ok", `Found it: ${placeOf(run) ?? "its site"}${warn ? ` (${count(s.warnings.length, "note")})` : ""}`);
        break;
      case "locate":
        if (!run.gps) add("warn", "No location recorded");
        else add("ok", `Location recorded${run.gps.accuracy_m !== null ? ` (±${Math.round(run.gps.accuracy_m)}\u00a0m)` : ""}`);
        break;
      case "scan":
        add("ok", "Scan registered in Omega Star");
        break;
      case "enroll":
        add(warn ? "warn" : "ok", run.result?.connected ? `The site added ${unit}; it's online` : `The site added ${unit}; it isn't online yet`);
        break;
      case "link": {
        const list = run.linked?.checklist ?? [];
        const passed = list.filter((c) => c.status === "pass").length;
        add(warn ? "warn" : "ok", list.length ? `Checklist updated: ${passed} of ${list.length} checks passed` : "Checklist updated");
        break;
      }
      case "done":
        add(
          warn ? "warn" : "ok",
          openItems(run).length ? `${unit} is registered; waiting to come online` : opts.operating ? `${unit} is commissioned and online` : `${unit} is commissioned`,
        );
        break;
    }
  }
  return out;
}

// ---------- checklist, history ----------

export interface CheckWords {
  code: string;
  name: string;
  status: string;
  label: string;
  tone: Tone;
  note: string | null;
}

/** The commissioning checklist with the shared names and status words. */
export function checklistWords(items: readonly { code: string; title?: string | null; status: string; note?: string | null }[]): CheckWords[] {
  return items.map((c) => {
    const w = statusWord("commissioning_checklist", c.status);
    return { code: c.code, name: checkName(c.code) || c.title || c.code, status: c.status, label: w.label, tone: w.tone, note: c.note ?? null };
  });
}

/** A history entry's outcome ("failed at resolve" → "Not planned in Omega Star"). */
export function outcomeWords(h: { outcome: string; failedStep: StepId | null; error?: StepError | null; openItems?: string[] }): { label: string; tone: Tone } {
  if (h.outcome === "done") return { label: "Commissioned", tone: "ok" };
  if (h.outcome === "warn") return h.openItems?.length ? { label: "Waiting to come online", tone: "warn" } : { label: "Commissioned (see notes)", tone: "warn" };
  if (h.outcome === "failed") {
    if (h.failedStep && h.error) return { label: problemOf(h.failedStep, h.error).short, tone: "bad" };
    return { label: "Stopped", tone: "bad" };
  }
  if (h.outcome === "running") return { label: "Running", tone: "info" };
  return { label: "Paused", tone: "neutral" };
}

/** The seven steps in More details, in words (flow.ts keeps its titles for agents). */
export const STEP_WORD: Record<StepId, string> = {
  parse: "Read the label",
  resolve: "Look it up",
  locate: "Get the location",
  scan: "Register the scan",
  enroll: "Add it to the site EMS",
  link: "Update the checklist",
  done: "Finish",
};
export const WHERE_WORD: Record<string, string> = { "This machine": "on this device", Omegastar: "Omega Star server", "Site EMS": "site EMS", "Site relay": "site relay" };

/** Field labels for the step trace in More details (flow.ts keeps its own for agents). */
export const FACT_LABEL: Record<string, string> = {
  Endpoint: "Controller address",
  Contract: "Controller integration version",
  Module: "EMS module number",
  "EMS system": "Site EMS system identifier",
  "EMS site": "Site EMS identifier",
  Provisioning: "Provisioning record",
  Commissioning: "Commissioning record",
  "EMS link": "EMS ids",
  Controller: "Site controller version",
};
