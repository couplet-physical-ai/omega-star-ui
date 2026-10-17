// Plain words the Overview and At a glance need that the shared human layer (ui/human) doesn't have
// yet: site names without their "(sim)" tails, EMS site ids in words, checklist codes, Tuesday boards
// per space, short page blurbs and one-line machine names. Each gap is also asked for in
// audit/requests.md so it can move into ui/human later.

import { explainCode, isSimulated, scenarioInfo, unitName as kitUnitName } from "../../ui/human";
import { siteName as kitSiteName, unitSeries } from "../../ui/human/helpers";

// ---------- sites ----------

/** A trailing "(sim)", "(simulated site prep)" or "(mideast-deployment-sim/X04R1)": provenance, shown as a Sim chip instead. */
const SIM_TAIL = /\s*\((?:sim|simulated(?: [^)]*)?|[a-z0-9]+(?:-[a-z0-9]+)*-(?:sim|demo|e2e)(?:\/[A-Za-z0-9-]+)?)\)\s*$/i;

/** A name or title without its simulation tail: "Marfa West candidate parcel (simulated site prep)" → "Marfa West candidate parcel". */
export function withoutSimTail(text: string): string {
  return text.replace(SIM_TAIL, "").trim() || text.trim();
}

/** A site in words: the kit's one siteName, so every page names a site the same way (R5 F2). */
export const siteName = (site: { name?: string | null; code?: string | null } | null | undefined): string => kitSiteName(site);

/** Whether a site is made up by a simulation (its attrs, or its code). */
export const isSimSite = (site: unknown) => isSimulated(site);

// ---------- EMS site ids ----------

/** A site EMS id in words: the Omegastar site that names it, else what the id says. */
export function emsSiteName(emsSiteId: string, sites: readonly { ems_site_id?: string | null; name?: string | null; code?: string | null }[] = []): string {
  const own = sites.find((s) => s.ems_site_id === emsSiteId);
  if (own) return `${siteName(own)} EMS`;
  if (emsSiteId === "site-exodyne-local") return "the local ExoDyne site EMS";
  const emu = emsSiteId.match(/^SIM-EMU-(.+?)(?:-main)?$/i);
  if (emu) {
    const info = scenarioInfo(`${emu[1]}-sim`) ?? scenarioInfo(emu[1]);
    return info ? `${info.name.replace(/ simulation$/i, "")} EMS (simulated)` : "a simulated site EMS";
  }
  const sim = emsSiteId.match(/^sim-(.+)$/i);
  if (sim) {
    const info = scenarioInfo(`${sim[1]}-sim`) ?? scenarioInfo(sim[1]);
    return info ? `${info.name} EMS (simulated)` : "a simulated site EMS";
  }
  return "an unnamed site EMS";
}

// ---------- units ----------

/** "P3 #0094" from a serial number (the kit's); `distinct` names the run where runs mix in one list. */
export const unitName = (serialNo: string | null | undefined, opts: { distinct?: boolean } = {}): string => kitUnitName(serialNo, opts);

/** A work order is named after the unit it builds: "WO-X04R1-P3-SIM-0094" → "X04R1-P3-SIM-0094". */
export const serialOfWo = (woNumber: string | null | undefined): string | null => {
  const m = (woNumber ?? "").match(/^WO-(.+)$/);
  return m ? m[1] : null;
};

// ---------- commissioning checks ----------

const CHECKS: Record<string, string> = {
  "QR-SCAN": "QR scan",
  "GPS-FIX": "GPS position",
  "EMS-ENROLL": "EMS enrollment",
  "EMS-ONLINE": "Online in EMS",
  "POWER-ON": "Power on",
  HANDOFF: "Handoff to operations",
  "FIRST-CHARGE": "First charge",
  "SAFETY-ESTOP": "E-stop safety",
  "ELEC-ISO": "Electrical isolation",
  "MECH-ANCHOR": "Mechanical anchoring",
};

/** A checklist code in words: "SAFETY-ESTOP" / "SIM-SAFETY-ESTOP" → "E-stop safety". */
export function checkLabel(code: string): string {
  const k = code.trim().toUpperCase().replace(/_/g, "-").replace(/^SIM-/, "");
  if (CHECKS[k]) return CHECKS[k];
  const w = k.toLowerCase().replace(/-/g, " ").replace(/\b(ems|gps|qr|pcu|tes|plc)\b/g, (m) => m.toUpperCase());
  return w.charAt(0).toUpperCase() + w.slice(1);
}

// ---------- Tuesday ----------

/**
 * Which space a Tuesday board's work belongs to, by the board's name. Only unambiguous names map:
 * "Purchasing" is procurement; software boards ("[I] Product SW", "[I] Internal Tools", …) belong to
 * no lifecycle space, so their items stay in My Tuesday rather than showing up in every space.
 */
const BOARD_SPACE: [RegExp, string][] = [
  [/purchas|procure|supply chain|inventory|receiving/i, "procurement"],
  [/manufactur|production|factory|assembly line/i, "manufacturing"],
  [/deploy|commission|install|construct/i, "deployment"],
  [/\bo&m\b|operations|maintenance|field service/i, "operations"],
  [/\br&d\b|research/i, "rnd"],
  [/simulat|dodo|robot/i, "dodo"],
];

export function boardSpace(board: string | null | undefined): string | null {
  if (!board) return null;
  return BOARD_SPACE.find(([re]) => re.test(board))?.[1] ?? null;
}

/** "[I] Exowatt Foundry" → "Exowatt Foundry". */
export const boardLabel = (board: string | null | undefined) => (board ?? "").replace(/^\s*\[[A-Z]\]\s*/, "").trim();

// ---------- pages ----------

/**
 * The words on a page tile: the catalog's own `blurb` (pages.json now has one per page), else the description's
 * first clause, cut at 8 words. The full description stays for agents and the tile's tooltip.
 */
export function pageBlurb(p: { kind: string; description?: string; blurb?: string }): string {
  if (p.blurb) return p.blurb;
  const first = (p.description ?? "").split(/(?<=[.:;])\s/)[0].replace(/[.:;]$/, "");
  const ws = first.split(/\s+/);
  return ws.length > 9 ? `${ws.slice(0, 8).join(" ")}…` : first;
}

/** An app's place in words: "Exowatt app", "Omega Star", "GitHub" or "External site" (the host goes in the tooltip). */
export function appWhere(url: string): string {
  try {
    const host = new URL(url).host;
    if (/^omegastar\.exowatt\.com$/.test(host)) return "Omega Star";
    if (/\.apps\.exowatt\.com$/.test(host)) return "Exowatt app";
    if (/(^|\.)github\.com$/.test(host)) return "GitHub";
    if (/\.exowatt\.com$/.test(host)) return "Exowatt site";
    return "External site";
  } catch {
    return "Link";
  }
}

// ---------- machines ----------

/** A machine in a few words: its description's first clause ("Unitree Go2 Pro robot dog"), else its name. */
export function machineLabel(m: { name: string; description?: string | null }): string {
  const d = (m.description ?? "").trim();
  if (!d) return m.name;
  const first = d.split(/\s*[(;,]|\.\s|\s[-–—]\s/)[0].trim().replace(/\.$/, "");
  return first.length >= 3 && first.length <= 60 ? first : m.name;
}

/** A tag number (RFID EPC, "…-E280-6894-0063-00A3") inside a code. */
const EPC = /(^|-)E2[0-9A-F]{2}-[0-9A-F]{4}-[0-9A-F]{4}/i;

/**
 * The code a row shows as a chip, or null: a lot code built from a case's RFID tag says nothing a person
 * reads at a glance, so the row's words carry it and the code stays in the record (R5 F8).
 */
export const chipCode = (code: string | null | undefined): string | null => (code && !EPC.test(code) ? code : null);

/** The P3 a code is about, as {short "P3 #0001", series "Middle East"}: a serial, or a lot / work-order code naming one. */
export function unitOfCode(code: string | null | undefined): { short: string; series: string } | null {
  const c = (code ?? "").trim().split(/\s+/)[0];
  const info = c ? explainCode(c) : null;
  if (!info?.unit) return null;
  const serial = info.kind === "serial" ? c : info.run ? `${info.run}-P3-SIM-${info.unit}` : "";
  const series = unitSeries(serial);
  return series ? { short: `P3 #${info.unit}`, series } : null;
}

/**
 * Titles in one list where two units share a number get their run after it ("PCU kit for P3 #0001 · Live demo 2"),
 * the rest stay short (R1 #22, R5 F9). `code` is what names each row's unit.
 */
export function distinctTitles<T extends { title: string }>(rows: readonly T[], code: (r: T) => string | null | undefined): T[] {
  const units = rows.map((r) => unitOfCode(code(r)));
  const series = new Map<string, Set<string>>();
  for (const u of units) if (u) (series.get(u.short) ?? series.set(u.short, new Set()).get(u.short)!).add(u.series);
  return rows.map((r, i) => {
    const u = units[i];
    if (!u || (series.get(u.short)?.size ?? 0) < 2) return r;
    const at = r.title.indexOf(u.short);
    if (at < 0 || r.title.startsWith(" ·", at + u.short.length)) return r;
    const end = at + u.short.length;
    return { ...r, title: `${r.title.slice(0, end)} · ${u.series}${r.title.slice(end)}` };
  });
}
