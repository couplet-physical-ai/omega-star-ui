// Where the P3 fleet stands, defined once for every page that counts it: the Overview's tiles and
// site list (space.home, from the mirror), At a glance (exodyne.glance, over REST) and Sites
// (deploy.sites, per site). All call these, so "installed", "commissioned", "online" and "operating"
// mean the same thing, count units (not records), and say it in the same words.
//
// A unit's state is the serial page's own derivation (omega/data/operating.ts unitState):
//   online        installed, newest commissioning there complete with EMS-ONLINE passed, EMS link active
//                 (or the server already says "operating")
//   commissioning a commissioning is open, or complete with EMS-ONLINE still waiting
//   commissioned  its newest commissioning is complete (whether or not EMS reads it yet)
//   installed     it has an open install (installed_assets.valid_to null)
// A site's "operating" is the site record's own status, set by people; it is not derived from units.

import { pickUnit, unitState, type UnitState } from "../data/operating";

/** The rows the derivation reads, as either the mirror or a REST list has them. */
export interface InstallRow {
  id?: string;
  serial_id: string;
  site_id: string;
  valid_to: string | null;
}
export interface CommissioningRow {
  id: string;
  serial_id: string;
  site_id: string;
  ems_link_id: string | null;
  status: string;
  completed_at?: string | null;
  checklist?: readonly { code: string; status: string }[] | null;
}
export interface EmsLinkRow {
  id: string;
  serial_id: string;
  active: boolean;
  ems_site_id?: string | null;
}
export interface FleetRows {
  installs: readonly InstallRow[];
  commissionings: readonly CommissioningRow[];
  emsLinks: readonly EmsLinkRow[];
}

/** One unit, in the terms both pages use. */
export interface UnitFacts {
  serialId: string;
  /** The serial page's state (operating, commissioning, or the serial's own status when known). */
  state: UnitState | null;
  /** Online in a site EMS: the state is operating. */
  online: boolean;
  /** Its newest commissioning (at the site it is installed at) is complete. */
  commissioned: boolean;
  /** When that commissioning completed. */
  commissionedAt: string | null;
  /** It has an open install. */
  installed: boolean;
  /** Where it is installed, else where it was last commissioned. */
  siteId: string | null;
  /** The EMS site id its link names. */
  emsSiteId: string | null;
}

/** The words for "online" on every page that counts it. */
export const ONLINE_WORDS = "online in a site EMS";

/** Where a unit is on its way from installed to online; null when it isn't installed (or online). */
export type SiteStep = "install" | "commission" | "online";

/**
 * install: installed, no commissioning started; commission: installed, commissioned or under way, not
 * online yet; online. At a glance's rail, the Overview's "Needs you" and Sites all split units this way.
 */
export function siteStep(f: Pick<UnitFacts, "online" | "installed" | "commissioned" | "state">): SiteStep | null {
  if (f.online) return "online";
  if (!f.installed) return null;
  return f.commissioned || f.state === "commissioning" ? "commission" : "install";
}

/** Still to commission: installed, no commissioning done or under way (the "install" step). One definition for every page. */
export const isToCommission = (f: Pick<UnitFacts, "online" | "installed" | "commissioned" | "state">) => siteStep(f) === "install";
/** Commissioned (or under way) but not online yet: the "commission" step, waiting on the site EMS. */
export const isNotOnlineYet = (f: Pick<UnitFacts, "online" | "installed" | "commissioned" | "state">) => siteStep(f) === "commission";

const group = <T extends { serial_id: string }>(rows: readonly T[]) => {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const l = m.get(r.serial_id);
    if (l) l.push(r);
    else m.set(r.serial_id, [r]);
  }
  return m;
};

/** Serial → its rows, built once and asked per unit. */
export function fleetIndex(rows: FleetRows) {
  const installs = group(rows.installs);
  const comms = group(rows.commissionings);
  const links = group(rows.emsLinks);
  const linkById = new Map(rows.emsLinks.map((l) => [l.id, l]));
  const serials = new Set([...installs.keys(), ...comms.keys(), ...links.keys()]);
  /** One unit's facts; `status` is the serial's own status when the caller has it. */
  const of = (serialId: string, status?: string | null): UnitFacts => {
    const u = pickUnit(
      installs.get(serialId) as never,
      comms.get(serialId) as never,
      links.get(serialId) as never,
      (id) => (linkById.get(id) ?? null) as never,
    );
    const state = unitState(status ? { status } : null, u.openInstall, u.commissioning, u.link);
    const c = u.commissioning as CommissioningRow | null;
    const link = u.link as EmsLinkRow | null;
    const commissioned = c?.status === "complete";
    return {
      serialId,
      state,
      online: state === "operating",
      commissioned,
      commissionedAt: commissioned ? (c?.completed_at ?? null) : null,
      installed: !!u.openInstall && !u.openInstall.valid_to,
      siteId: u.openInstall?.site_id ?? c?.site_id ?? null,
      emsSiteId: link?.ems_site_id ?? null,
    };
  };
  return { of, serials };
}

const DAY = 86_400_000;

/** Every unit the three tables name, with its facts. */
export function fleetFacts(rows: FleetRows, operating?: ReadonlySet<string>): UnitFacts[] {
  const idx = fleetIndex(rows);
  return [...idx.serials].map((s) => idx.of(s, operating?.has(s) ? "operating" : null));
}

export interface FleetCounts {
  /** Units with an open install, and the sites they are at. */
  installed: number;
  installedSites: number;
  /** Units online in a site EMS, and the sites they are at. */
  online: number;
  onlineSites: number;
  /** Units whose newest commissioning completed in the window (default 30 days). */
  commissioned: number;
  /** Commissioning records (checklist runs) that completed in the window: many per unit. */
  checklistRuns: number;
  /** Units with a commissioning under way (open, or waiting on EMS-ONLINE). */
  commissioning: number;
  /** Installed units with no complete commissioning yet. */
  notCommissioned: number;
  /** Commissioned, installed units the site EMS doesn't read yet. */
  notOnline: number;
  /** Installed, no commissioning done or under way (isToCommission): the "to commission" every page says. */
  toCommission: number;
  /** Installed, commissioned or under way, not online yet (isNotOnlineYet). */
  notOnlineYet: number;
}

/**
 * The fleet's counts, by unit. `operating`: serial ids the server already marks operating (their
 * status passes through, as on the serial page); the Overview, which has no serials, asks for them.
 */
export function fleetCounts(rows: FleetRows, now: number, opts: { days?: number; operating?: ReadonlySet<string> } = {}): FleetCounts {
  const days = opts.days ?? 30;
  const facts = fleetFacts(rows, opts.operating);
  const recent = (iso: string | null | undefined) => !!iso && now - Date.parse(iso) <= days * DAY;
  const installed = facts.filter((f) => f.installed);
  return {
    installed: installed.length,
    installedSites: new Set(installed.map((f) => f.siteId)).size,
    online: facts.filter((f) => f.online).length,
    onlineSites: new Set(facts.filter((f) => f.online && f.siteId).map((f) => f.siteId)).size,
    commissioned: facts.filter((f) => f.commissioned && recent(f.commissionedAt)).length,
    checklistRuns: rows.commissionings.filter((c) => c.status === "complete" && recent(c.completed_at)).length,
    commissioning: facts.filter((f) => f.state === "commissioning").length,
    notCommissioned: installed.filter((f) => !f.commissioned && !f.online && f.state !== "commissioning").length,
    notOnline: installed.filter((f) => f.commissioned && !f.online && f.state !== "commissioning").length,
    toCommission: installed.filter(isToCommission).length,
    notOnlineYet: installed.filter(isNotOnlineYet).length,
  };
}

/** One site's units: installed there now, and how many of those are online or being commissioned. */
export interface SiteUnits {
  installed: number;
  online: number;
  commissioning: number;
  /** Installed here with no commissioning done or under way (isToCommission). */
  toCommission: number;
  /** Installed here, commissioned or under way, not online yet (isNotOnlineYet). */
  notOnlineYet: number;
  /** The installed units' facts, for pages that join them with their own rows (Sites). */
  units: UnitFacts[];
}

/**
 * Installed units per site, by where each is installed now. The derivation needs an open install to
 * say online, so the sites' `online` add up to the fleet's (only a server-marked unit could differ).
 */
export function unitsBySite(facts: readonly UnitFacts[]): Map<string, SiteUnits> {
  const out = new Map<string, SiteUnits>();
  for (const f of facts) {
    if (!f.installed || !f.siteId) continue;
    let s = out.get(f.siteId);
    if (!s) out.set(f.siteId, (s = { installed: 0, online: 0, commissioning: 0, toCommission: 0, notOnlineYet: 0, units: [] }));
    s.installed++;
    s.units.push(f);
    if (f.online) s.online++;
    if (isToCommission(f)) s.toCommission++;
    if (isNotOnlineYet(f)) s.notOnlineYet++;
    if (f.state === "commissioning") s.commissioning++;
  }
  return out;
}

/**
 * Is this unit online at this site? Sites asks it per provisioning row: online is a fact about the
 * unit (above), counted at the site it is installed at, never at a site it was only planned for.
 */
export function onlineAt(f: UnitFacts | null | undefined, siteId: string | null | undefined): boolean {
  return !!f?.online && (!f.siteId || !siteId || f.siteId === siteId);
}

// ---------- sites and faults ----------

export interface SiteRow {
  id: string;
  status: string;
}
export interface FaultRow {
  site_id: string | null;
  severity: string;
  status: string;
}

/** A fault nobody has closed. */
export const isActiveFault = (f: { status: string }) => f.status !== "closed";
/** Major or critical. */
export const isSeriousFault = (f: { severity: string }) => f.severity === "critical" || f.severity === "major";

/** Sites marked operating, and how many of them have no active serious fault. */
export function healthySites(sites: readonly SiteRow[], faults: readonly FaultRow[]) {
  const hurt = new Set(faults.filter((f) => isActiveFault(f) && isSeriousFault(f) && f.site_id).map((f) => f.site_id));
  const operating = sites.filter((s) => s.status === "operating");
  return { healthy: operating.filter((s) => !hurt.has(s.id)).length, operating: operating.length };
}
