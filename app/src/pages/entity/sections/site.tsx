// The site page: where the build stands in numbers (units, not checklist runs), one row per installed
// unit, open faults and quality reports, its documents by kind, its wiring in one line, and where it is.

import { useMemo, useState } from "react";
import { mirror, useQuery, type Commissioning, type Fault, type FunctionalLocation, type InstalledAsset, type Ncr, type Page, type Site } from "../../../omega/data";
import { count, isSimulated, scenarioOf, Status, statusWord, When, type Fact } from "../../../ui/human";
import type { RawConnection } from "../../wiring/data";
import { EntityChip, RefTable, Section, useEntityNav, type Col } from "../parts";
import { SiteDocuments } from "../records/documents";
import { inChangeWatch, inWiring } from "../records/links";
import { OpenIn, Tiles } from "../records/parts";
import { UnitChip } from "../records/units";
import { comparePositions, isSitePrep, nbspPosition, noSimTail, positionWords, shortDay, siteLede, siteTitle, type SiteCounts } from "../records/text";
import { by, statusSummary, useRelated } from "./common";
import type { TypeModule } from "./types";

// ---------- counting ----------

const isSlot = (f: Pick<FunctionalLocation, "kind">) => f.kind === "slot" || f.kind === "p3_slot";
const current = (a: InstalledAsset) => !a.valid_to;
const openFault = (f: Fault) => f.status !== "closed";
const ofSite = <T extends { site_id: string | null }>(type: "functional_locations" | "installed_assets" | "commissionings" | "faults" | "ncrs", id: string) =>
  (mirror.rows(type) as unknown as T[]).filter((r) => r.site_id === id);

/** Units in place, units with a finished commissioning, open faults, plan positions: counted once each. */
export function countsOf(row: Site, rows: { fls: readonly FunctionalLocation[]; assets: readonly InstalledAsset[]; cx: readonly Commissioning[]; faults: readonly Fault[] }): SiteCounts {
  const installed = new Set(rows.assets.filter(current).map((a) => a.serial_id));
  const done = new Set(rows.cx.filter((c) => c.status === "complete" && installed.has(c.serial_id)).map((c) => c.serial_id));
  return {
    status: row.status, simulated: isSimulated(row), scenario: scenarioOf(row) ?? null,
    positions: rows.fls.filter(isSlot).length, installed: installed.size, commissioned: done.size, openFaults: rows.faults.filter(openFault).length,
  };
}

const mirrorCounts = (r: Site) =>
  countsOf(r, { fls: ofSite<FunctionalLocation>("functional_locations", r.id), assets: ofSite<InstalledAsset>("installed_assets", r.id), cx: ofSite<Commissioning>("commissionings", r.id), faults: ofSite<Fault>("faults", r.id) });

const faultNoun = (c: SiteCounts) => (c.simulated && isSitePrep(c.scenario) ? "finding" : "fault");

const cableRuns = (fls: readonly FunctionalLocation[]) => fls.filter((f) => f.kind === "cable_run").length;

// ---------- units: one row per unit, its latest commissioning ----------

export interface UnitRow {
  id: string;
  serialId: string;
  posCode: string;
  installed: string | null;
  removed: string | null;
  latest: Commissioning | null;
  earlier: number;
}

const flCode = (id: string | null | undefined) => (mirror.row("functional_locations", id ?? null) as FunctionalLocation | null)?.code ?? "";
const cxTime = (c: Commissioning) => c.completed_at ?? c.updated_at ?? c.created_at;

/** Commissioning runs by unit, newest first. */
function runsBySerial(cx: readonly Commissioning[]): Map<string, Commissioning[]> {
  const out = new Map<string, Commissioning[]>();
  for (const c of cx) out.set(c.serial_id, [...(out.get(c.serial_id) ?? []), c]);
  for (const list of out.values()) list.sort((a, b) => cxTime(b).localeCompare(cxTime(a)));
  return out;
}

/** One row per unit (its newest install at this site), with its latest commissioning and how many ran before. */
export function unitRows(assets: readonly InstalledAsset[], cx: readonly Commissioning[], code = flCode): UnitRow[] {
  const runs = runsBySerial(cx);
  const newest = new Map<string, InstalledAsset>();
  for (const a of assets) if (!newest.has(a.serial_id) || a.valid_from > newest.get(a.serial_id)!.valid_from) newest.set(a.serial_id, a);
  const rows: UnitRow[] = [...newest.values()].map((a) => {
    const r = runs.get(a.serial_id) ?? [];
    return { id: a.id, serialId: a.serial_id, posCode: code(a.functional_location_id), installed: a.valid_from, removed: a.valid_to, latest: r[0] ?? null, earlier: Math.max(0, r.length - 1) };
  });
  for (const [serialId, r] of runs) {
    if (!newest.has(serialId)) rows.push({ id: r[0].id, serialId, posCode: code(r[0].functional_location_id), installed: null, removed: null, latest: r[0], earlier: r.length - 1 });
  }
  return rows.sort((a, b) => comparePositions(a.posCode, b.posCode));
}

const checks = (c: Commissioning) => {
  const list = c.checklist ?? [];
  return list.length ? `${list.filter((x) => x.status === "pass").length}/${list.length} checks` : "";
};

function CommissionedCell({ r }: { r: UnitRow }) {
  const c = r.latest;
  if (!c) return <span className="rec-muted">Not started</span>;
  const label = `${statusWord("commissioning", c.status).label}${c.completed_at ? ` ${shortDay(c.completed_at)}` : ""}`;
  return (
    <>
      <EntityChip type="commissioning" id={c.id} label={label} title={`Open commissioning · ${checks(c)}`} />
      {checks(c) && <span className="rec-runs">{checks(c)}</span>}
      {r.earlier > 0 && <span className="rec-runs">+{count(r.earlier, "earlier run")}</span>}
    </>
  );
}

/** "Dec 7, 2026 (simulated date)" for a sim install dated ahead of now; "" for none. */
const installedWords = (at: string | null, sim: boolean) => (at ? `${shortDay(at)}${sim && Date.parse(at) > Date.now() ? " (simulated date)" : ""}` : "");

const unitCols = (sim: boolean): Col<UnitRow>[] => [
  { label: "Position", cell: (r) => (r.posCode ? <span className="rec-pos" title={r.posCode}>{nbspPosition(positionWords(r.posCode))}</span> : <span className="rec-muted">Not placed</span>) },
  { label: "Unit", cell: (r) => (r.removed ? <><UnitChip id={r.serialId} /><span className="rec-runs">Removed {shortDay(r.removed)}</span></> : <UnitChip id={r.serialId} />) },
  { label: "Installed", cell: (r) => (r.installed ? <When ts={r.installed} sim={sim} future={sim ? undefined : "warn"} /> : null), same: (r) => installedWords(r.installed, sim) },
  { label: "Commissioning", cell: (r) => <CommissionedCell r={r} /> },
];

function SiteUnits({ row, assets, cx }: { row: Site; assets: readonly InstalledAsset[]; cx: readonly Commissioning[] }) {
  const [showRemoved, setShowRemoved] = useState(false);
  const all = useMemo(() => unitRows(assets, cx), [assets, cx]);
  const removed = all.filter((r) => r.removed);
  const rows = showRemoved ? all : all.filter((r) => !r.removed);
  const cols = useMemo(() => unitCols(isSimulated(row)), [row]);
  if (!all.length) return null;
  return (
    <Section title="Units" id="units" count={rows.length} countLabel={`${count(rows.length, "unit")}`}>
      <div className="rec-units">
      <RefTable rows={rows} cols={cols} empty="No units here." caption="Units at this site" />
      </div>
      {removed.length > 0 && (
        <button type="button" className="btn ghost rec-toggle" aria-pressed={showRemoved} onClick={() => setShowRemoved((v) => !v)}>
          {showRemoved ? "Hide removed units" : `Show ${count(removed.length, "removed unit")}`}
        </button>
      )}
    </Section>
  );
}

// ---------- faults and quality reports ----------

interface Problem {
  id: string;
  type: "fault" | "ncr";
  title: string;
  severity: string;
  status: string;
  at: string;
}

const problems = (faults: readonly Fault[], ncrs: readonly Ncr[]): Problem[] =>
  [
    ...faults.map((f) => ({ id: f.id, type: "fault" as const, title: noSimTail(f.title) || f.code || "Fault", severity: f.severity, status: f.status, at: f.occurred_at })),
    ...ncrs.map((n) => ({ id: n.id, type: "ncr" as const, title: noSimTail(n.title) || n.ncr_number, severity: n.severity, status: n.status, at: n.created_at })),
  ].sort((a, b) => Number(a.status === "closed") - Number(b.status === "closed") || b.at.localeCompare(a.at));

const problemCols: Col<Problem>[] = [
  { label: "What", cell: (p) => <EntityChip type={p.type} id={p.id} label={p.title} /> },
  { label: "Severity", cell: (p) => <Status entity={p.type} field="severity" value={p.severity} /> },
  { label: "Status", cell: (p) => <Status entity={p.type} value={p.status} /> },
  { label: "Found", cell: (p) => <When ts={p.at} /> },
];

function SiteProblems({ faults, ncrs }: { faults: readonly Fault[]; ncrs: readonly Ncr[] }) {
  const rows = useMemo(() => problems(faults, ncrs), [faults, ncrs]);
  if (!rows.length) return null;
  const open = rows.filter((p) => p.status !== "closed").length;
  return (
    <Section title="Faults and quality reports" id="faults" count={open} countLabel={`${open} open`} sub={open < rows.length ? `${rows.length - open} closed` : undefined}>
      <RefTable rows={rows} cols={problemCols} empty="" caption="Faults and quality reports at this site" />
    </Section>
  );
}

// ---------- wiring ----------

function SiteWiring({ row, fls }: { row: Site; fls: readonly FunctionalLocation[] }) {
  const nav = useEntityNav();
  const q = useQuery<Page<RawConnection>>("/connections", { site_id: row.id, limit: 500 }, { maxAgeMs: 60_000 });
  const conns = q.data?.items ?? [];
  const planned = cableRuns(fls);
  if (!conns.length && !planned) return null;
  const line = conns.length ? `${count(conns.length, "cable run")}: ${statusSummary("connection", conns.map((c) => c.status))}` : `${count(planned, "cable run")} on the plan, none recorded as pulled yet`;
  return (
    <Section title="Wiring and cables" id="wiring">
      <p className="rec-line">
        {line}
        <button type="button" className="btn ghost" onClick={() => nav.openPage?.(inWiring(row.id))}>Open in Wiring &amp; cables</button>
      </p>
    </Section>
  );
}

// ---------- the page ----------

function SiteSections({ row }: { row: Site }) {
  const fls = useRelated("functional_locations", by.site, row.id);
  const assets = useRelated("installed_assets", by.site, row.id);
  const cx = useRelated("commissionings", by.site, row.id);
  const faults = useRelated("faults", by.site, row.id);
  const ncrs = useRelated("ncrs", by.site, row.id);
  const docs = useQuery<Page<{ id: string }>>("/documents", { entity_type: "site", entity_id: row.id, limit: 200 }, { types: ["documents"] });
  const c = countsOf(row, { fls, assets, cx, faults });
  const nDocs = docs.data?.items.length ?? 0;
  return (
    <>
      <Tiles
        label="This site in numbers"
        tiles={[
          { key: "installed", value: c.installed, of: c.positions >= c.installed && c.positions ? c.positions : undefined, label: "units installed", section: c.installed ? "units" : undefined },
          c.installed > 0 && { key: "commissioned", value: c.commissioned, of: c.installed, label: "units commissioned", section: "units" },
          { key: "faults", value: c.openFaults, label: `open ${faultNoun(c)}${c.openFaults === 1 ? "" : "s"}`, warn: c.openFaults > 0, section: c.openFaults || faults.length ? "faults" : undefined },
          nDocs > 0 && { key: "docs", value: nDocs, label: nDocs === 1 ? "document" : "documents", section: "documents" },
        ]}
      />
      <SiteProblems faults={faults} ncrs={ncrs} />
      <SiteUnits row={row} assets={assets} cx={cx} />
      <SiteDocuments site={row} docs={docs} />
      <SiteWiring row={row} fls={fls} />
      {!siteStep(row) && <OpenIn links={[{ label: "Open in ChangeWatch", page: inChangeWatch("site", row.id) }]} />}
    </>
  );
}

// ---------- facts, lede, next step ----------

const NO_PLACE = /no real location|not a surveyed/i;

/** "Modeled location · uses the Marfa West candidate parcel's coordinates (30.319, -104.096)" for a made-up site. */
export function locationFact(r: Pick<Site, "id" | "lat" | "lon" | "address">, sites: readonly Pick<Site, "id" | "lat" | "lon" | "address" | "name">[]): Fact | null {
  if (r.lat == null || r.lon == null) return null;
  const at = `${r.lat.toFixed(3)}, ${r.lon.toFixed(3)}`;
  if (!/no real location/i.test(r.address ?? "")) return { key: "coordinates", label: "Coordinates", value: at, tier: "secondary" };
  const twin = sites.find((s) => s.id !== r.id && s.lat === r.lat && s.lon === r.lon && !/no real location/i.test(s.address ?? ""));
  return { key: "coordinates", label: "Location", value: `Modeled location · uses ${twin ? `the ${siteTitle(twin.name)}'s` : "made-up"} coordinates (${at})`, tier: "core", wide: true };
}

function siteFacts(r: Site): Fact[] {
  const fake = /no real location/i.test(r.address ?? "");
  return [
    locationFact(r, mirror.rows("sites") as unknown as Site[]),
    { key: "address", label: NO_PLACE.test(r.address ?? "") && !fake ? "Where" : "Address", value: fake ? null : r.address || null },
    // "Linked" (the EMS's id on hover), not a truncated raw id chip.
    { key: "ems_site_id", label: "Site EMS", value: r.ems_site_id ? <span title={r.ems_site_id}>Linked</span> : null, tier: "details" },
  ].filter((f): f is Fact => !!f);
}

/** Open faults first ("3 open findings need review"), else cable runs on the plan. */
function siteStep(r: Site) {
  const c = mirrorCounts(r);
  const cw = { label: "Open in ChangeWatch", page: inChangeWatch("site", r.id) };
  if (c.openFaults) {
    const noun = faultNoun(c);
    const label = c.openFaults === 1 ? `1 open ${noun} needs review` : `${c.openFaults} open ${noun}s need review`;
    return { label, page: { kind: "ops.board", params: { kind: "fault", site: r.id } }, action: "Review on the O&M board", more: [cw] };
  }
  const runs = cableRuns(ofSite<FunctionalLocation>("functional_locations", r.id));
  if (runs && (r.status === "planned" || r.status === "constructing")) {
    return { label: `${count(runs, "cable run")} on the plan`, detail: "Record pulls, connections and tests in Wiring & cables.", page: inWiring(r.id), action: "Open wiring", more: [cw] };
  }
  return null;
}

export const module: TypeModule<Site> = {
  Sections: SiteSections,
  title: (r) => siteTitle(r.name) || null,
  lede: (r) => siteLede(mirrorCounts(r)),
  keyFields: ["coordinates", "address", "ems_site_id"],
  hiddenFields: ["name", "code", "lat", "lon"],
  facts: siteFacts,
  nextStep: siteStep,
};
