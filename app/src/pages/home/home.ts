// The overview's content (from Felipe's "ExoDyne · Omega Star" whiteboard, 14 Oct 2026) and the
// goal-list logic. Kept apart from the component so it can be read, edited and tested alone.

import type { Catalog, CatalogApp, CatalogPage, CatalogSpace } from "../../omega/types";
import { isHiddenKind } from "../../omega/platform";

export const GH = "https://github.com/Exowatt-ExoDyne/";
export const EMU_GLOBAL = "https://cloud-ems.dev.example.internal/emu";

export interface HomeLink {
  label: string;
  note: string;
  url: string;
  kind: "repo" | "twin";
  /** Open as this page kind instead of the URL (the EMU pages have their own). */
  page?: string;
}

export interface LifecycleInfo {
  owner: string | null;
  /** Where it stands today, one or two sentences. */
  now: string;
  /** Work that exists already. */
  work: string[];
  /** A figure worth putting up front. */
  stat?: { value: string; label: string };
  links: HomeLink[];
}

const repo = (name: string, note: string): HomeLink => ({ label: name, note, url: GH + name, kind: "repo" });
const emuGlobal: HomeLink = { label: "EMU Global", note: "The fleet twin across sites", url: EMU_GLOBAL, kind: "twin", page: "emu.global" };
/** EMU Global, where this build has it (the web build leaves the EMU pages out). */
const emu: HomeLink[] = isHiddenKind("emu.global") ? [] : [emuGlobal];
const omegaStar = repo("omega-star", "This workspace");
/** A repo in the Exowatt-Labs org (the products, as opposed to ExoDyne's own tooling). */
const labsRepo = (name: string, note: string): HomeLink => ({ label: name, note, url: "https://github.com/Exowatt-Labs/" + name, kind: "repo" });

export const LIFECYCLE: Record<string, LifecycleInfo> = {
  procurement: {
    owner: null,
    now: "NetSuite inventory integration, tied into the controller DB so the robots know what we have.",
    work: ["NetSuite inventory integration", "Controller DB tie-in for robotics"],
    links: [repo("drone-inventory", "RFID inventory by drone"), omegaStar],
  },
  manufacturing: {
    owner: null,
    now: "PhiMech / PhiCAD, Xit → ExoWalls and ExoLoop are running on the line; next is a rough arm model in OrbLang.",
    work: ["PhiMech / PhiCAD", "Xit → ExoWalls", "ExoLoop"],
    links: [repo("is-manufacturing", "Isaac Sim models of the line"), omegaStar],
  },
  rnd: {
    owner: null,
    now: "The solar sim and its curves (LabVIEW → MATLAB), the receiver / storage / PCU model, OrbLang twins of everything, and the design tools: PhiMech (mechanical) and PhiCAD (PCB).",
    work: ["Solar sim curves", "System model (Simulink)", "OrbLang → Isaac Sim and MuJoCo", "PhiMech and PhiCAD design tools"],
    links: [labsRepo("PhiMech", "Component-driven enclosure synthesis"), labsRepo("PhiCad-Platform", "PhiCAD: Studio, Circuit Engine, Verify"), repo("orb", "OrbLang and the orb CLI"), repo("dodo-sim", "Isaac Sim and MuJoCo twins"), omegaStar],
  },
  deployment: {
    owner: "Puranjay",
    now: "One scan of a P3's QR now records it in Omegastar and enrolls it in the site EMS (Commission, Sites). IS-Deployment models the autonomous P3 install in Isaac Sim.",
    work: ["Commission and Sites: one-scan P3 commissioning, Omegastar → site EMS", "IS-Deployment: Isaac Sim model of an autonomous P3 install"],
    links: [repo("IS-Deployment", "Autonomous P3 install in Isaac Sim"), ...emu, omegaStar],
  },
  operations: {
    owner: null,
    now: "Nothing yet. Hive lens cleaning is the biggest single task, and the first place for a robot.",
    work: [],
    stat: { value: "≈60%", label: "of lifecycle labor value is O&M" },
    links: [...emu, repo("drone-inventory", "RFID inventory by drone"), omegaStar],
  },
  dodo: {
    owner: null,
    now: "DEXI-5 drones fly under Jev, and the sim boxes run the Isaac Sim and MuJoCo twins.",
    work: [],
    links: [repo("dodo-sim", "Isaac Sim and MuJoCo twins"), repo("orb", "OrbLang → the twins"), repo("drone-inventory", "RFID inventory by drone"), omegaStar],
  },
};

export const OWNER_POOL = "Felipe, Collin, Anthony, Tim";

/** Goals that have a page doing them: the goal links there (a goal's text, however it's typed). */
export interface GoalLink {
  label: string;
  kind: string;
  params?: Record<string, string>;
}
const GOAL_LINKS: Record<string, GoalLink> = {
  "enrollment → ems": { label: "One-scan commissioning", kind: "deploy.commission", params: { guide: "1" } },
};
export function goalLink(text: string): GoalLink | null {
  const k = text.trim().toLowerCase().replace(/\s*(->|=>|→)\s*/g, " → ").replace(/\s+/g, " ");
  const link = GOAL_LINKS[k];
  return link && !isHiddenKind(link.kind) ? link : null;
}

export interface Robot {
  name: string;
  role: string;
  detail: string;
  status: { label: string; tone: "ok" | "warn" | "" };
  icon: "plane" | "bot";
}

export const ROBOTS: Robot[] = [
  {
    name: "DEXI-5",
    role: "Drones, supervised by Jev",
    detail: "First real flight 8 Oct 2026 from the flight app; a square mission with Jev the same day.",
    status: { label: "Flying", tone: "ok" },
    icon: "plane",
  },
  {
    name: "Unitree Go2",
    role: "Quadruped for ground work",
    detail: "Twinned in Isaac Sim and MuJoCo on the sim boxes.",
    status: { label: "In sim", tone: "" },
    icon: "bot",
  },
];

export const SIM_BOXES = [
  { name: "dodo-sim-2", detail: "Isaac Sim · MuJoCo", since: "13 Oct 2026" },
  { name: "dodo-sim-3", detail: "Isaac Sim · MuJoCo", since: "13 Oct 2026" },
];

export const SO_FAR = [
  { date: "2026-10-08", text: "First real DEXI-5 flight; a square mission with Jev the same day" },
  { date: "2026-10-12", text: "Orb capture ships" },
  { date: "2026-10-13", text: "Sim boxes dodo-sim-2 and -3 live; the Austin HQ twin built in Orb" },
  { date: "2026-10-14", text: "ExoDyne GitHub org, Omega Star, the end-to-end demo video and the whiteboard" },
];

export const WHY_US = [
  { title: "EMS ⇄ ExoDyne", text: "The EMS already runs our sites; robots plug into the same loop." },
  { title: "Our own ERP", text: "Our own hardware records, vertically integrated, the way Tesla runs Warp." },
  { title: "Software is easy now", text: "So it's a good time to do robots." },
  { title: "Close to the problem", text: "We design, build, deploy and operate the P3 ourselves." },
  { title: "Simulate everything", text: "OrbLang → Isaac Sim and MuJoCo twins." },
];

// ---------- catalog lookups ----------

export const catalogSpace = (c: Catalog, id: string): CatalogSpace | undefined => c.spaces.find((s) => s.id === id);

/** The generic kinds: the overview itself, an internal app's frame, a web tab (those come from bookmarks and the field). */
const GENERIC = new Set(["space.home", "app", "web"]);

/** Pages suggested for this space (not the overview itself, not the generic app or web page). */
export function pagesFor(c: Catalog, spaceId: string): CatalogPage[] {
  return c.pages.filter((p) => !GENERIC.has(p.kind) && (p.spaces.includes(spaceId) || p.spaces.includes("*")));
}

/** Every other page (any page opens in any space). */
export function otherPages(c: Catalog, spaceId: string): CatalogPage[] {
  const mine = new Set(pagesFor(c, spaceId).map((p) => p.kind));
  return c.pages.filter((p) => !GENERIC.has(p.kind) && !mine.has(p.kind));
}

export const appsFor = (c: Catalog, spaceId: string): CatalogApp[] =>
  c.apps.filter((a) => a.spaces.includes(spaceId) || a.spaces.includes("*"));

export const otherApps = (c: Catalog, spaceId: string): CatalogApp[] =>
  c.apps.filter((a) => !a.spaces.includes(spaceId) && !a.spaces.includes("*"));

/** The four lifecycles in order, for the rail. */
export const lifecycles = (c: Catalog): CatalogSpace[] =>
  c.spaces.filter((s) => s.lifecycle).sort((a, b) => a.lifecycle!.localeCompare(b.lifecycle!));

// ---------- goals ----------

export interface Goal {
  id: string;
  text: string;
  done: boolean;
}
export interface GoalsDoc {
  v: 1;
  goals: Goal[];
}

let seq = 0;
export const goalId = () => `g-${Date.now().toString(36)}-${(seq++).toString(36)}`;

export const seedGoals = (texts: string[]): GoalsDoc => ({
  v: 1,
  goals: texts.map((text, i) => ({ id: `seed-${i}`, text, done: false })),
});

/** A stored value as a GoalsDoc, or null when there is none (or it's unreadable). */
export function normalizeGoals(raw: unknown): GoalsDoc | null {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as GoalsDoc).goals)) return null;
  const goals = (raw as GoalsDoc).goals
    .filter((g): g is Goal => !!g && typeof g === "object" && typeof g.text === "string")
    .map((g, i) => ({ id: typeof g.id === "string" && g.id ? g.id : `g-${i}`, text: g.text, done: g.done === true }));
  return { v: 1, goals };
}

export const toggleGoal = (d: GoalsDoc, id: string): GoalsDoc => ({
  v: 1,
  goals: d.goals.map((g) => (g.id === id ? { ...g, done: !g.done } : g)),
});

export function addGoal(d: GoalsDoc, text: string): GoalsDoc {
  const t = text.trim();
  return t ? { v: 1, goals: [...d.goals, { id: goalId(), text: t, done: false }] } : d;
}

/** Renames a goal; an empty name removes it. */
export function editGoal(d: GoalsDoc, id: string, text: string): GoalsDoc {
  const t = text.trim();
  if (!t) return removeGoal(d, id);
  return { v: 1, goals: d.goals.map((g) => (g.id === id ? { ...g, text: t } : g)) };
}

export const removeGoal = (d: GoalsDoc, id: string): GoalsDoc => ({ v: 1, goals: d.goals.filter((g) => g.id !== id) });

export const progress = (d: GoalsDoc) => ({ done: d.goals.filter((g) => g.done).length, total: d.goals.length });

/** "2026-10-08" → "8 Oct" */
export function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]}`;
}
