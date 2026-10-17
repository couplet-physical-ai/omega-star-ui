// Scenes in words: human titles and one-line ledes per scene slug, robot names, capture times.
// The document's own `scene.summary` (optional) wins over the lede here.

import type { PageRef } from "../../omega";
import { explainCode, timeOfDay } from "../../ui/human";
import { isHiddenKind } from "../../omega/platform";
import type { Scene, SceneMedia } from "./evidence";

export interface SceneWords {
  title: string;
  lede: string;
  /** Where to look when the scene has no clip of its own. */
  related?: { label: string; page: PageRef };
}

const page = (kind: string): PageRef => ({ kind, params: {} });

/** Keyed by scene slug (the documents' `scene.id`); titles written for someone new to the story. */
export const SCENE_WORDS: Record<string, SceneWords> = {
  orb: { title: "From site plan to 3D twin", lede: "The site's layout file (Orb) becomes a 3D twin the robots plan against.", related: { label: "Open Orb", page: page("orb.studio") } },
  manufacturing: { title: "Building the P3 in Austin", lede: "Technicians and a gantry assemble receivers and the core module into a power block on the Austin line.", related: { label: "Open the manufacturing sheet", page: page("mfg.sheet") } },
  transit: { title: "Transit: GPS and arrival time", lede: "The finished power block leaves Austin by truck, tracked by GPS with a live arrival estimate.", related: { label: "Open Transit", page: page("deploy.transit") } },
  arrival: { title: "Arrival at the site gate and yard", lede: "The power block passes the site gate and a straddle carrier moves it into the yard.", related: { label: "Open Transit", page: page("deploy.transit") } },
  survey: { title: "Site survey by drone and robot dog", lede: "A DEXI-5 drone and a Go2 robot dog record video and a 3D scan of the site before work starts." },
  siteworks: { title: "Site works: piling, trenching and cabling", lede: "Rigs turn in helical piles, an excavator digs the cable trench and a plow lays the row's cables.", related: { label: "Open the deployment timeline", page: page("deploy.timeline") } },
  assembly: { title: "Autonomous assembly and placement", lede: "Robots set each power block and its two Hives on their pile caps.", related: { label: "Open the deployment timeline", page: page("deploy.timeline") } },
  lifecycle: { title: "One P3's life, start to finish", lede: "Every step a single P3 goes through, from parts to operation, as Omega Star records it.", related: { label: "Open a P3's journey", page: page("mfg.journey") } },
  enrollment: { title: "Scan, enroll and commission a P3", lede: "A QR scan enrolls the P3 at its site, then commissioning checks bring it into service.", related: { label: "Open Commission", page: page("deploy.commission") } },
  operation: { title: "Operating the fleet: live status and faults", lede: "Project EMU shows the P3 field, one unit's live status card and the fleet on the globe.", related: { label: "Open the O&M board", page: page("ops.board") } },
  events: { title: "An Omega Star event and its readback", lede: "A change recorded in Omega Star, then read back to confirm what every system now knows.", related: { label: "Open ChangeWatch", page: page("changewatch") } },
  refresh: { title: "Refreshing the 3D twin", lede: "Simulated cameras and LiDAR rescan the site so the 3D twin stays current.", related: { label: "Open Orb", page: page("orb.studio") } },
};

/** The scene's words: ours by slug, else the document's own title (cleaned) and no lede. */
export function sceneWords(scene: Pick<Scene, "id" | "title"> & { summary?: string }): SceneWords {
  const w = SCENE_WORDS[scene.id];
  const related = w?.related && !isHiddenKind(w.related.page.kind) ? w.related : undefined;
  return { title: w?.title ?? plainTitle(scene.title), lede: scene.summary || w?.lede || "", related };
}

/** "Orb source → world graph" → "Orb source, then world graph"; "OmegaStar" → "Omega Star". */
export function plainTitle(t: string): string {
  return t.replace(/OmegaStar/g, "Omega Star").replace(/\s*→\s*/g, ", then ").replace(/\s+·\s+/g, ": ");
}

/** Short words for the scene list and pager. */
export const shortTitle = (s: Pick<Scene, "id" | "title">) => sceneWords(s).title;

/** Pipeline captions some clips carry, said for a newcomer (R4a-27); other captions pass through. */
const CAPTIONS: [RegExp, string][] = [[/^the site'?s orb description compiled to mujoco\b.*$/i, "The site layout turned into a 3D twin"]];

/** A clip's caption in words: "The site's Orb description compiled to MuJoCo (…)" → "The site layout turned into a 3D twin". */
export function clipCaption(label: string): string {
  const t = label.trim();
  return CAPTIONS.find(([re]) => re.test(t))?.[1] ?? plainTitle(t);
}

const RENDERERS: [RegExp, string][] = [[/isaac sim/i, "Rendered in Isaac Sim"], [/mujoco/i, "Simulated in MuJoCo"]];

/** "Rendered in Isaac Sim", "Screen recording of Project EMU": how the clip was made, in a few words. */
export function madeWith(m: Pick<SceneMedia, "classification" | "source">): string {
  const r = m.source.renderer ?? "";
  if (m.classification === "recorded_screen_capture") return r ? `Screen recording of ${r}` : "Screen recording";
  return RENDERERS.find(([re]) => re.test(r))?.[1] ?? (r ? `Rendered in ${r}` : "Simulation recording");
}

/** The kit's vehicle words (ui/human codes: "Go2 robot dog", "DEXI-5 drone"), so a robot has one name on every page (R5 F31). */
const vehicle = (code: string, fallback: string) => explainCode(`X04R1-VEH-${code}`)?.short ?? fallback;
const ROBOTS: Record<string, string> = { "dexi-5": vehicle("DEXI-5", "DEXI-5 drone"), go2: vehicle("GO2", "Go2 robot dog") };
const KINDS: Record<string, string> = { drone: "drone", "ground-robot": "ground robot", "ground_robot": "ground robot", truck: "truck" };

/** "dexi-5-sim" → "DEXI-5 drone"; "go2-sim (simulated)" → "Go2 ground robot"; unknown ids in words. */
export function robotName(id: string, kind?: string | null): string {
  const base = id.replace(/\s*\((?:sim|simulated)\)\s*$/i, "").replace(/-sim(?:-\d+)?$/i, "").trim();
  const known = ROBOTS[base.toLowerCase()];
  if (known) return known;
  const words = base.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
  const k = kind ? KINDS[kind] ?? kind.replace(/[-_]+/g, " ") : "";
  return k && !words.toLowerCase().includes(k) ? `${words} ${k}` : words;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 112.5 → "1 min 52 s"; 42 → "42 s". */
export function runLength(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const s = Math.floor(seconds);
  if (s < 1) return "under 1 s";
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`;
}

/** 42.3 → "0:42" (video time). */
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${pad(Math.floor(seconds % 60))}`;

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** "Oct 15, 17:37–17:39 (1 min 52 s)" in the viewer's time zone, on the kit's 24-hour clock like every other time (R3 P2 22). */
export function captureWords(start: string, end: string): string {
  const a = new Date(start), b = new Date(end);
  if (Number.isNaN(a.getTime())) return "";
  const length = Number.isNaN(b.getTime()) ? "" : runLength((b.getTime() - a.getTime()) / 1000);
  const from = timeOfDay(a), to = Number.isNaN(b.getTime()) ? "" : timeOfDay(b);
  const range = to && to !== from ? `${from}–${to}` : from;
  return `${DAY.format(a)}, ${range}${length ? ` (${length})` : ""}`;
}
