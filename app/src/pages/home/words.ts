// Plain words the Dashboard and At a glance need that the shared human layer (ui/human) doesn't have
// yet: site names without their "(sim)" tails, EMS site ids in words, unit names from work-order and
// lot codes. Each gap is also asked for in audit/requests.md so it can move into ui/human later.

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
