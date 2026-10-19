// The site page: where the build stands in numbers (units, not checklist runs), one row per installed
// unit, open faults and quality reports, its documents by kind, its wiring in one line, and where it is.

import { useMemo, useState } from "react";
import { mirror, useQuery, type Commissioning, type EmsLink, type Fault, type FunctionalLocation, type InstalledAsset, type Ncr, type Page, type Site } from "../../../omega/data";
import { fleetFacts, unitsBySite, type FleetRows } from "../../../omega/fleet";
import { Badge, Group, Groups, Row, StatusBadge } from "../../../ui/flow";
import { count, isSimulated, scenarioOf, Status, When, type Fact } from "../../../ui/human";
import type { RawConnection } from "../../wiring/data";
import { NowLine } from "../frame/Now";
import { EntityChip, RefTable, Section, useEntityNav, type Col } from "../parts";
import { SiteDocuments } from "../records/documents";
import { siteLag, siteLife, siteNowText, type SiteProgress } from "../records/life";
import { inChangeWatch, inWiring } from "../records/links";
import { unitWords } from "../serial/words";
import { useEntity } from "../useEntity";
import { comparePositions, isSitePrep, noSimTail, positionWords, shortDay, siteLede, siteTitle, type SiteCounts } from "../records/text";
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

/** Units in and commissioned, with the first of each (the site's lifetime dates). */
export function siteProgress(row: Site, assets: readonly InstalledAsset[], cx: readonly Commissioning[], links: readonly EmsLink[] = emsLinksOf(assets)): SiteProgress {
  const c = countsOf(row, { fls: [], assets, cx, faults: [] });
  const first = (xs: (string | null | undefined)[]) => xs.filter((x): x is string => !!x).sort()[0] ?? null;
  // Online / not online yet by the fleet's rule, so the record's stage is the one Sites and the Dashboard show.
  const u = unitsBySite(fleetFacts({ installs: assets, commissionings: cx, emsLinks: links } as unknown as FleetRows)).get(row.id);
  return {
    installed: c.installed, commissioned: c.commissioned, online: u?.online ?? 0, notOnlineYet: u?.notOnlineYet ?? 0,
    firstInstall: first(assets.map((a) => a.valid_from)), firstCommissioned: first(cx.filter((x) => x.status === "complete").map((x) => x.completed_at)),
  };
}

/** The EMS links of the units installed here (the fleet needs them to say online). */
function emsLinksOf(assets: readonly InstalledAsset[]): EmsLink[] {
  const ids = new Set(assets.map((a) => a.serial_id));
  return (mirror.rows("ems_links") as unknown as EmsLink[]).filter((l) => ids.has(l.serial_id));
}

const mirrorProgress = (r: Site) => siteProgress(r, ofSite<InstalledAsset>("installed_assets", r.id), ofSite<Commissioning>("commissionings", r.id));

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

/** "Passed Oct 15" / "Failed" / "Checking" for a unit's latest run, as one plain badge. */
function RunBadge({ c }: { c: Commissioning | null }) {
  if (!c) return <Badge plain>Not started</Badge>;
  return <StatusBadge entity="commissioning" value={c.status} plain />;
}

/** "Block 00 · Row 0" (the unit's row on the plan), else "Not placed". */
export const rowOf = (posCode: string) => {
  const w = posCode ? positionWords(posCode) : "";
  const parts = w.split(" · ");
  return parts.length > 2 ? parts.slice(0, -1).join(" · ") : w || "Not placed";
};

/**
 * One unit a line: its name, its run's badge (none when every unit says the same: the header's badge says it),
 * when; the position and earlier runs on hover. The line opens the run (else the unit): no chip inside it.
 */
function UnitLine({ r, sim, same }: { r: UnitRow; sim: boolean; same: boolean }) {
  const nav = useEntityNav();
  const slot = r.posCode ? positionWords(r.posCode) : "";
  const fact = r.removed ? `Removed ${shortDay(r.removed)}` : r.latest?.completed_at ? shortDay(r.latest.completed_at) : r.installed ? `In ${shortDay(r.installed)}${sim && Date.parse(r.installed) > Date.now() ? " (sim)" : ""}` : undefined;
  return (
    <Row
      title={<UnitName id={r.serialId} />}
      badge={same ? undefined : <RunBadge c={r.latest} />} fact={fact} hint={[slot, r.posCode, r.earlier ? `${count(r.earlier, "earlier run")}` : ""].filter(Boolean).join(" · ") || undefined}
      onOpen={() => nav.open(r.latest ? "commissioning" : "serial", r.latest?.id ?? r.serialId)}
    />
  );
}

function UnitName({ id }: { id: string }) {
  const no = useEntity<{ serial_no?: string }>("serial", id).row?.serial_no;
  return <span className="rec-unit-name">{unitWords(no) || no || "Unit"}</span>;
}

function SiteUnits({ row, assets, cx }: { row: Site; assets: readonly InstalledAsset[]; cx: readonly Commissioning[] }) {
  const [showRemoved, setShowRemoved] = useState(false);
  const all = useMemo(() => unitRows(assets, cx), [assets, cx]);
  const removed = all.filter((r) => r.removed);
  const rows = showRemoved ? all : all.filter((r) => !r.removed);
  const groups = useMemo(() => {
    const by = new Map<string, UnitRow[]>();
    for (const r of rows) by.set(rowOf(r.posCode), [...(by.get(rowOf(r.posCode)) ?? []), r]);
    return [...by.entries()];
  }, [rows]);
  const sim = isSimulated(row);
  if (!all.length) return null;
  const failed = rows.filter((r) => r.latest?.status === "failed").length;
  const done = rows.filter((r) => r.latest?.status === "complete").length;
  // Every unit in the same state: the header's badge says it once, the rows don't each say it again.
  const same = rows.length > 1 && rows.every((r) => (r.latest?.status ?? "") === (rows[0].latest?.status ?? "") && !r.removed);
  return (
    <Section
      title="Units" id="units" count={rows.length} countLabel={`${count(rows.length, "unit")}`} defaultOpen={failed > 0}
      badges={<>{failed > 0 && <Badge plain tone="bad" count={failed}>failed</Badge>}{done > 0 && <Badge plain tone="good" count={done}>commissioned</Badge>}</>}
      aside={removed.length > 0 ? (
        <button type="button" className="btn ghost" aria-pressed={showRemoved} onClick={() => setShowRemoved((v) => !v)}>
          {showRemoved ? "Hide removed" : `Show ${removed.length} removed`}
        </button>
      ) : undefined}
    >
      {groups.length === 1 ? (
        <div className="rec-rows">{groups[0][1].map((r) => <UnitLine key={r.id} r={r} sim={sim} same={same} />)}</div>
      ) : (
        <Groups label="Units by row">
          {groups.map(([label, rs]) => (
            <Group key={label} label={label} count={rs.length} attention={rs.some((r) => r.latest?.status === "failed")}
              mix={[{ label: "failed", tone: "bad", count: rs.filter((r) => r.latest?.status === "failed").length }, { label: "not started", tone: "neutral", count: rs.filter((r) => !r.latest).length }]}>
              {rs.map((r) => <UnitLine key={r.id} r={r} sim={sim} same={same} />)}
            </Group>
          ))}
        </Groups>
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
    <Section
      title="Faults and quality reports" id="faults" count={rows.length} defaultOpen={open > 0}
      badges={open ? <Badge plain tone="warn" count={open}>open</Badge> : <Badge plain tone="good">All closed</Badge>}
    >
      <RefTable rows={rows} cols={problemCols} empty="" caption="Faults and quality reports at this site" />
    </Section>
  );
}

// ---------- wiring ----------

function SiteWiring({ row, fls }: { row: Site; fls: readonly FunctionalLocation[] }) {
  const q = useQuery<Page<RawConnection>>("/connections", { site_id: row.id, limit: 500 }, { maxAgeMs: 60_000 });
  const conns = q.data?.items ?? [];
  const planned = cableRuns(fls);
  if (!conns.length && !planned) return null;
  const tested = conns.filter((c) => c.status === "tested").length;
  const total = conns.length || planned;
  return (
    <Section
      title="Wiring" id="wiring" count={total} countLabel={count(total, "cable run")} collapsible={conns.length > 0}
      badges={<Badge plain tone={total && tested === total ? "good" : "neutral"}>{conns.length ? `${tested} of ${total} tested` : "None pulled"}</Badge>}
    >
      {/* Nothing pulled: the count and the badge say it all ("80 · None pulled"); pulled runs say how they stand. */}
      {conns.length > 0 && <p className="rec-line">{statusSummary("connection", conns.map((c) => c.status))}</p>}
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
  return (
    <>
      <SiteUnits row={row} assets={assets} cx={cx} />
      <SiteProblems faults={faults} ncrs={ncrs} />
      <SiteWiring row={row} fls={fls} />
      <SiteDocuments site={row} docs={docs} />
    </>
  );
}

/** "4 units, 3 commissioned · 1 open fault", with "Marked Planned" when the record lags its units. */
function SiteNow({ row }: { row: Site }) {
  const fls = useRelated("functional_locations", by.site, row.id);
  const assets = useRelated("installed_assets", by.site, row.id);
  const cx = useRelated("commissionings", by.site, row.id);
  const faults = useRelated("faults", by.site, row.id);
  const c = countsOf(row, { fls, assets, cx, faults });
  const lag = siteLag(row.status, siteProgress(row, assets, cx));
  // The header already says the record's status: the badge says only that it is behind, the words in the hover.
  const badge = lag ? { label: "Out of date", tone: "warn" as const, tip: `${lag}: the site's record is behind what its units show` } : null;
  return <NowLine text={siteNowText(c, faultNoun(c))} badge={badge} tip={siteLede(c)} />;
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

/** Open faults first ("3 open findings need review"), else cable runs on the plan; ChangeWatch always in ⋯. */
function siteStep(r: Site) {
  const c = mirrorCounts(r);
  const cw = { label: "Open in Activity", page: inChangeWatch("site", r.id) };
  const wiring = { label: "Open wiring", page: inWiring(r.id) };
  if (c.openFaults) {
    const noun = faultNoun(c);
    const label = c.openFaults === 1 ? `1 open ${noun} needs review` : `${c.openFaults} open ${noun}s need review`;
    return { label, page: { kind: "ops.board", params: { kind: "fault", site: r.id } }, action: "Review faults", more: runsOf(r) ? [wiring, cw] : [cw] };
  }
  const runs = runsOf(r);
  if (runs && (r.status === "planned" || r.status === "constructing")) {
    return { label: `${count(runs, "cable run")} on the plan`, detail: "Record pulls, connections and tests in Wiring & cables.", page: inWiring(r.id), action: "Open wiring", more: [cw] };
  }
  return { label: "", more: runs ? [wiring, cw] : [cw] };
}

const runsOf = (r: Site) => cableRuns(ofSite<FunctionalLocation>("functional_locations", r.id));

export const module: TypeModule<Site> = {
  Sections: SiteSections,
  life: (r) => siteLife(r, mirrorProgress(r)),
  Now: SiteNow,
  tip: "A site is a place where P3 units are installed: its build-out, its units and anything wrong there.",
  title: (r) => siteTitle(r.name) || null,
  lede: (r) => siteLede(mirrorCounts(r)),
  keyFields: ["coordinates", "address", "ems_site_id"],
  hiddenFields: ["name", "code", "lat", "lon"],
  facts: siteFacts,
  nextStep: siteStep,
};
