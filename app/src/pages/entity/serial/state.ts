// A serial's state in words, from the row and the mirror (synchronous, so the header can use it):
// the lede, the next step and the key facts' values. Installs, commissionings, EMS links, work
// orders, sites and positions are mirrored; the genealogy is not, so a component's lede names the
// unit its code says it was made for (the rail shows where it is actually fitted).

import type { PageRef } from "../../../omega";
import { mirror, type Commissioning, type EmsLink, type FunctionalLocation, type HistoryItem, type InstalledAsset, type Serial, type Site, type Station, type WorkOrder } from "../../../omega/data";
import { finishedAt } from "../lifecycle";
import { checkName, explainCode, statusWord, type Fact } from "../../../ui/human";
import type { NowSpec } from "../frame/Now";
import { componentWords, moment, siteName, slotName, unitWords } from "./words";

const bySerial = <T extends { serial_id: string | null }>(type: string, serialId: string): T[] =>
  (mirror.rows(type) as unknown as readonly T[]).filter((r) => r.serial_id === serialId);
const newestFirst = <T extends { created_at?: string; id: string }>(rows: T[]) => rows.sort((a, b) => (b.created_at ?? b.id).localeCompare(a.created_at ?? a.id));

export interface SerialPlace {
  install: InstalledAsset | null;
  site: Site | null;
  slot: FunctionalLocation | null;
}

/** Where the unit is installed now (null parts when it isn't). */
export function placeOf(serialId: string): SerialPlace {
  const install = bySerial<InstalledAsset>("installed_assets", serialId).filter((i) => !i.valid_to).sort((a, b) => b.valid_from.localeCompare(a.valid_from))[0] ?? null;
  const site = install ? (mirror.row("sites", install.site_id) as Site | null) : null;
  const slot = install ? (mirror.row("functional_locations", install.functional_location_id) as FunctionalLocation | null) : null;
  return { install, site, slot };
}

/** "Austin Lighthouse - Nucleus · Slot 1" (the slot's one name, as on the Journey). */
export function placeWords(p: SerialPlace): string {
  const s = p.site ? siteName(p.site) : "";
  // "Slot 1" holds together when a lede wraps.
  const slot = p.slot ? slotName(p.slot).replace(/^(Slot|Block|Row) (\S+)$/, "$1\u00a0$2") : "";
  return [s, slot].filter(Boolean).join(" · ");
}

export const commissioningsOf = (serialId: string) => newestFirst(bySerial<Commissioning>("commissionings", serialId));
export const workOrdersOf = (serialId: string) => newestFirst(bySerial<WorkOrder>("work_orders", serialId));
export const emsLinksOf = (serialId: string) => newestFirst(bySerial<EmsLink & { created_at?: string }>("ems_links", serialId));

/** The commissioning that matters now: an open one, else the newest. */
export const currentCommissioning = (cxs: readonly Commissioning[]) => cxs.find((c) => c.status === "open") ?? cxs[0] ?? null;

const stationName = (id: string | null | undefined) => {
  const s = id ? (mirror.row("stations", id) as Station | null) : null;
  return s ? s.name || explainCode(s.code)?.short || s.code : null;
};

/** The unit a component's code says it was made for ("P3 #0088"), else null. */
export function madeFor(serialNo: string | null | undefined): string | null {
  const info = serialNo ? explainCode(serialNo) : null;
  return info?.unit && componentWords(serialNo) ? `P3 #${info.unit.padStart(4, "0")}` : null;
}

const checksDone = (c: Commissioning) => c.checklist.filter((i) => i.status === "pass").length;
const nextCheck = (c: Commissioning) => c.checklist.find((i) => i.status !== "pass" && i.status !== "na") ?? null;
const failedCheck = (c: Commissioning) => c.checklist.find((i) => i.status === "fail") ?? null;
const onlineAt = (c: Commissioning | null) => c?.checklist.find((i) => i.code === "EMS-ONLINE" && i.status === "pass")?.at ?? c?.completed_at ?? null;

/** One sentence: where the unit stands and where it is. */
export function serialLede(row: Serial, history?: readonly HistoryItem[]): string | null {
  const status = row.status;
  const comp = componentWords(row.serial_no);
  if (comp) {
    const unit = madeFor(row.serial_no);
    const word = statusWord("serial", status).label;
    return unit ? `${word} for ${unit}.` : `${word}.`;
  }
  const place = placeOf(row.id);
  const where = placeWords(place);
  const cxs = commissioningsOf(row.id);
  const cx = currentCommissioning(cxs);
  const wo = workOrdersOf(row.id)[0] ?? null;
  const station = stationName(wo?.station_id);
  switch (status) {
    case "planned":
      return "Planned. Its build hasn't started.";
    case "in_build":
      return `Being built${station ? ` at the ${station.replace(/^./, (c) => c.toLowerCase())}` : ""}${wo?.started_at ? ` · started ${moment(wo.started_at)}` : ""}.`;
    case "built":
    case "tested": {
      // The same event the rail and the timeline read: the status change, else the work order's end.
      const at = finishedAt(history, status) ?? wo?.completed_at;
      const done = at ? ` ${moment(at)}` : "";
      return `${status === "tested" ? "Passed final test" : "Built"}${done} · at the factory, not shipped yet.`;
    }
    case "shipped":
    case "in_transit":
      return "Shipped from the factory · on its way to site.";
    case "in_deployment":
      return where ? `Arrived at ${where} · being installed.` : "Arrived on site · being installed.";
    default:
      break;
  }
  const live = !!cx && cx.status === "complete" && cx.checklist.some((i) => i.code === "EMS-ONLINE" && i.status === "pass") && emsLinksOf(row.id).some((l) => l.active);
  if (status === "operating" || live) {
    const since = live ? onlineAt(cx) : null;
    return `Operating${where ? ` at ${where}` : ""}${live ? " · online in the site EMS" : ""}${since ? ` since ${moment(since)}` : ""}.`;
  }
  if (status === "installed" || place.install) {
    if (cx?.status === "open") return `Installed${where ? ` at ${where}` : ""} · commissioning under way (${checksDone(cx)} of ${cx.checklist.length} checks).`;
    if (cx?.status === "failed") return `Installed${where ? ` at ${where}` : ""} · commissioning failed.`;
    return `Installed${where ? ` at ${where}` : ""} · not commissioned yet.`;
  }
  if (status === "returned" || status === "retired" || status === "scrapped") return `${statusWord("serial", status).label}.`;
  return null;
}

/**
 * The Now line (DESIGN §5 serial): where the unit stands in one sentence, since when, and a badge only for what
 * the header's status doesn't say (online in the EMS, a failed or running commissioning, an open fault).
 */
export function serialNow(row: Serial, history?: readonly HistoryItem[]): NowSpec | null {
  const status = row.status;
  // A component not fitted yet (a fitted one reads its unit: componentNow).
  if (componentWords(row.serial_no)) {
    if (status === "planned") return { text: "Build not started" };
    if (status === "in_build") return { text: "In build" };
    return { text: "Not fitted into a unit yet" };
  }
  const where = placeWords(placeOf(row.id));
  const cx = currentCommissioning(commissioningsOf(row.id));
  const wo = workOrdersOf(row.id)[0] ?? null;
  const faults = bySerial<{ serial_id: string | null; status: string }>("faults", row.id).filter((f) => f.status !== "closed").length;
  const fault = faults ? { label: `${faults} open fault${faults === 1 ? "" : "s"}`, tone: "warn" as const } : null;
  const station = stationName(wo?.station_id);
  switch (status) {
    case "planned":
      return { text: "Build not started", badge: fault };
    case "in_build":
      return { text: station ? `In build at the ${station.replace(/^./, (c) => c.toLowerCase())}` : "In build", at: wo?.started_at ?? null, atWord: "since", badge: fault };
    case "built":
    case "tested":
      return { text: "At the factory, not shipped yet", at: finishedAt(history, status) ?? wo?.completed_at ?? null, atWord: "since", badge: fault };
    case "shipped":
    case "in_transit":
      return { text: "On the way to site", badge: fault };
    case "in_deployment":
      return { text: where ? `Being installed at ${where}` : "Being installed on site", badge: fault };
    default:
      break;
  }
  const live = !!cx && cx.status === "complete" && cx.checklist.some((i) => i.code === "EMS-ONLINE" && i.status === "pass") && emsLinksOf(row.id).some((l) => l.active);
  if (status === "operating" || live) {
    return {
      text: where ? `Running at ${where}` : "Running",
      at: live ? onlineAt(cx) : null,
      atWord: "since",
      badge: fault ?? (live ? { label: "Online", tone: "good", tip: "The site's EMS reads this unit now (its online check passed and its EMS link is active)" } : null),
    };
  }
  if (status === "installed" || placeOf(row.id).install) {
    const at = where ? `Installed at ${where}` : "Installed";
    if (cx?.status === "open") return { text: at, badge: fault ?? { label: `${checksDone(cx)} of ${cx.checklist.length} checks`, tone: "info", tip: "Commissioning is under way" } };
    if (cx?.status === "failed") return { text: at, badge: fault ?? { label: "Checks failed", tone: "bad" }, at: cx.completed_at ?? null };
    return { text: `${at}, not commissioned yet`, badge: fault };
  }
  return fault ? { text: statusWord("serial", status).label, badge: fault } : null;
}

/** A fitted component's Now line: where its unit is ("In P3 #0012, operating at Alpine"), since it was fitted. */
export function componentNow(unitNo: string, siteId: string | null, unitStatus: string | null, fittedAt: string | null): NowSpec {
  const site = siteId ? (mirror.row("sites", siteId) as Site | null) : null;
  const state = unitStatus ? statusWord("serial", unitStatus).label.toLowerCase() : "";
  const at = site ? ` at ${siteName(site)}` : "";
  return { text: `In ${unitWords(unitNo)}${state ? `, ${state}` : ""}${at}`, at: fittedAt, atWord: "since" };
}

const open = (type: string, id: string): PageRef => ({ kind: "os.entity", params: { type, id } });

/** The one thing that needs a person now, if any. */
export function serialNext(row: Serial): { label: string; detail?: string; page?: PageRef; action?: string } | null {
  if (componentWords(row.serial_no)) return null;
  const faults = bySerial<{ id: string; serial_id: string | null; status: string; title: string }>("faults", row.id).filter((f) => f.status !== "closed");
  if (faults.length) return { label: faults.length === 1 ? `Open fault: ${faults[0].title}` : `${faults.length} open faults`, page: open("fault", faults[0].id), action: "Open fault" };
  const cx = currentCommissioning(commissioningsOf(row.id));
  if (cx?.status === "failed") {
    const f = failedCheck(cx);
    return { label: "Commissioning failed", detail: f ? `at “${checkName(f.code) || f.title}”.` : undefined, page: open("commissioning", cx.id), action: "Open commissioning" };
  }
  if (cx?.status === "open") {
    const n = nextCheck(cx);
    return { label: "Finish commissioning", detail: n ? `Next check: ${n.title || checkName(n.code)}.` : undefined, page: open("commissioning", cx.id), action: "Open commissioning" };
  }
  if ((row.status === "installed" || placeOf(row.id).install) && !cx) return { label: "Commission this unit", detail: "Scan its QR label on site to start." };
  return null;
}

/** Key-fact values computed from the mirror (keys are new, so they don't clash with columns). */
export function serialFactValues(row: Serial) {
  const wos = workOrdersOf(row.id);
  const wo = wos.find((w) => w.status === "complete") ?? wos[0] ?? null;
  const place = placeOf(row.id);
  const links = emsLinksOf(row.id);
  const cx = currentCommissioning(commissioningsOf(row.id));
  const online = !!cx && cx.checklist.some((i) => i.code === "EMS-ONLINE" && i.status === "pass") && links.some((l) => l.active);
  return {
    wo,
    builtAt: wo?.completed_at ?? null,
    place,
    live: links.length ? (online ? "Online in the site EMS" : links.some((l) => l.active) ? "Linked to the site EMS, not online yet" : "EMS link inactive") : null,
  };
}

/** A label (and tier) for a column the frame already renders; its value stays the frame's. */
export const relabel = (key: string, label: string, tier?: Fact["tier"]): Fact => ({ key, label, ...(tier ? { tier } : {}) }) as Fact;
