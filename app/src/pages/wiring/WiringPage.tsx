// Deployment › Wiring & cables (deploy.connections): one site's cabling, for people. It answers, in
// order: how far along is the cabling (one lede line, one cumulative meter), what is left per unit
// (small multiples), which runs (grouped by unit, a detail row inline), what cable the site needs or
// has to buy (one Materials table: kit · designed · pulled, the gap in words), and which wiring design
// this is (last, one line). Designed runs (functional locations of kind cable_run) show as "Not pulled"
// until a cable operation record exists. Reads Omega Star through omega.data (SignInGate), GET only.

import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { ArrowUpRight, Cable, ChevronRight, Link2 } from "lucide-react";
import { GateSkeleton, SignInGate, useOsGate } from "../../shell/SignInGate";
import { copyViewLink } from "../../shell/share";
import type { Site } from "../commission/contract";
import type { PageProps } from "../types";
import {
  Code,
  distinctUnitNames,
  Empty,
  LivePill,
  MoreDetails,
  NextStep,
  NoMatches,
  NotYet,
  Problem,
  RowLink,
  Section,
  Segmented,
  SimBadge,
  Status,
  Term,
  rowLinkProps,
  scenarioName,
  statusWord,
} from "../../ui/human";
import { CABLE_PENDING, CLASS_LABEL, exceptions, loadKitParts, loadSiteFacts, loadSites, loadWiring, majoritySource, toRows, type ConnectionRow, type End, type KitPartRow, type WiringData } from "./data";
import { dataCall } from "../../ui/dataCall";
import { classMix, defaultSite, factsLine, feederLine, isDesigned, lede, materials, metres, pageRows, progressOf, stepLine, unitTiles, type Materials, type Progress, type SiteFacts, type UnitTile } from "./design";
import { NODE_H, NODE_W, PLANES, defaultPlane, inPlane, layout, planeOf, rowPlane, type GEdge, type GNode, type Graph, type Plane } from "./graph";
import { DesignNote, EvidenceCard } from "./EvidenceCard";
import { siteIsSim, siteName, siteScenario } from "../deploy/siteName";
import { useSerialNos } from "../deploy/useSerialNos";
import { slotWords } from "../deploy/words";
import { useTable } from "../../omega/data";
import "../commission/commission.css";
import "./wiring.css";

const call = dataCall({ page: "Wiring & cables", maxAgeMs: 5_000 });
const REFRESH_MS = 10_000;
/** Ids kept in a link (open groups / nodes): enough to reproduce a view, small enough to share. */
const MAX_IDS = 10;

const ids = (s: string | undefined) => new Set((s ?? "").split(",").filter(Boolean));
const toggle = (set: Set<string>, id: string) => (set.has(id) ? [...set].filter((x) => x !== id) : [...set, id]).slice(-MAX_IDS).join(",");
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** Run statuses for the filter, in lifecycle order; "planned" reads "Not pulled". */
const STATUS_FILTER = ["planned", "pulled", "terminated", "tested", "removed"] as const;
type StatusFilter = "" | (typeof STATUS_FILTER)[number];
const statusLabel = (s: string) => (s === "planned" ? "Not pulled" : s === "pulled" ? "Pulled" : statusWord("cable_connection", s).label);

const PORT_WORDS: Record<string, string> = { tap: "trench tap", pe: "earth", bond: "bond", net: "network", pwr: "power in", lan: "network", aux_in: "aux in", dc_out: "DC out", access: "access" };
const portWords = (p: string) => PORT_WORDS[p] ?? p.replace(/[-_]/g, " ");

/** An end in the words of its group: "Hive 1" or "Trench tap" inside Spot 5, else the full name. */
export function endWords(e: End, group: ConnectionRow["group"]): string {
  const port = e.port && !["in", "out"].includes(e.port) ? portWords(e.port) : "";
  if (group && e.id === group.id) return port ? cap(port) : e.label;
  if (group && e.label.startsWith(`${group.label} · `)) return e.label.slice(group.label.length + 3);
  return port && e.kind !== "design_end" ? `${e.label} ${port}` : e.label;
}

export default function WiringPage({ tab, setParams, setTitle, open, visible }: PageProps) {
  const gate = useOsGate();
  const live = gate.show;
  const p = tab.page.params ?? {};
  const [sites, setSites] = useState<Site[] | null>(null);
  const [facts, setFacts] = useState<Map<string, SiteFacts> | null>(null);
  const [designed, setDesigned] = useState<Record<string, number>>({});
  const [data, setData] = useState<WiringData | null>(null);
  const [parts, setParts] = useState<KitPartRow[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [manual, setManual] = useState(false);
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const partCache = useRef(new Map<string, KitPartRow>());
  const reload = () => (setManual(true), setReloads((n) => n + 1));

  useEffect(() => {
    if (!live) return;
    let alive = true;
    loadSites(call).then(
      async (s) => {
        if (!alive) return;
        setSites(s);
        const f = await loadSiteFacts(
          s.map((x) => x.id),
          call,
        ).catch(() => new Map());
        if (alive) setFacts(new Map([...f].map(([id, v]) => [id, { ...v, designed: 0 }])));
      },
      (e) => alive && (setError(e), setSites((x) => x ?? [])),
    );
    return () => {
      alive = false;
    };
  }, [live, reloads]);

  const factsOf = useMemo(() => {
    const m = new Map<string, SiteFacts>();
    for (const s of sites ?? []) m.set(s.id, { ...(facts?.get(s.id) ?? { recorded: 0, pulled: 0, kitM: null }), designed: designed[s.id] ?? 0 });
    return m;
  }, [sites, facts, designed]);
  const picked = sites?.find((s) => s.id === p.site) ?? null;
  // Without a site in the link, open the one with the most wiring (once the per-site facts are in).
  const site = picked ?? (sites && facts ? defaultSite(sites, factsOf, siteName) : null);
  const siteId = site?.id ?? null;

  useEffect(() => {
    if (!live || !site || !visible) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        const next = await loadWiring(site, call);
        const kit = await loadKitParts(next.bom, call, partCache.current);
        if (!alive) return;
        setData(next);
        setParts(kit);
        setError(null);
        setLoadedAt(new Date().toISOString());
        setDesigned((d) => ({ ...d, [site.id]: next.fls.filter((f) => f.kind === "cable_run").length }));
      } catch (e) {
        if (alive) setError(e);
      } finally {
        if (alive) {
          setManual(false);
          timer = setTimeout(refresh, REFRESH_MS);
        }
      }
    };
    void refresh();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [live, siteId, visible, reloads]);

  const current = data && data.site.id === siteId ? data : null;
  const name = site ? siteName(site) : "";
  useEffect(() => {
    setTitle(name ? `Wiring · ${name}` : "Wiring & cables");
  }, [name]);

  const pick = (id: string) => setParams({ site: id, conn: "", plane: "", open: "", groups: "", status: "" });
  return (
    <div className="page cm wr">
      <div className="toolbar">
        <Cable size={16} className="cm-ico" />
        <span className="title wr-hide-narrow">Wiring &amp; cables</span>
        {sites && sites.length > 1 && site && <SiteSwitch sites={sites} value={site.id} facts={factsOf} onPick={pick} />}
        <div className="spacer" />
        {live && current && <LivePill label="Updated" at={loadedAt} loading={manual} error={error} onRefresh={reload} />}
        <button type="button" className="btn ghost" aria-label="Copy link" title="Copy a link to this view" onClick={() => void copyViewLink({ page: tab.page })}>
          <Link2 size={14} aria-hidden /> <span className="wr-hide-narrow">Copy link</span>
        </button>
      </div>
      <SignInGate skeleton={<GateSkeleton rows={8} />}>
        <div className="cm-scroll">
          <div className="page-pad cm-pad wr-pad">
            {sites === null ? (
              error ? <Problem error={error} what="the sites" onRetry={reload} /> : <GateSkeleton rows={6} />
            ) : sites.length === 0 ? (
              error ? <Problem error={error} what="the sites" onRetry={reload} /> : <Empty title="No sites yet">Cable runs belong to a site. Sites show here once they're in Omega Star.</Empty>
            ) : !site ? (
              <GateSkeleton rows={6} />
            ) : (
              <SiteView
                site={site}
                data={current}
                parts={parts}
                error={error}
                params={p}
                sites={sites}
                facts={factsOf}
                setParams={setParams}
                onRetry={reload}
                onPick={pick}
                open={open}
              />
            )}
          </div>
        </div>
      </SignInGate>
    </div>
  );
}

function SiteSwitch({ sites, value, facts, onPick }: { sites: Site[]; value: string; facts: Map<string, SiteFacts>; onPick(id: string): void }) {
  const sorted = [...sites].sort((a, b) => siteName(a).localeCompare(siteName(b)));
  return (
    <label className="wr-switch">
      <span className="sr-only">Site</span>
      <select value={value} onChange={(e) => onPick(e.target.value)} aria-label="Site">
        {sorted.map((s) => {
          const line = factsLine(facts.get(s.id));
          return (
            <option key={s.id} value={s.id} title={s.code}>
              {siteName(s)}
              {line ? ` · ${line}` : ""}
            </option>
          );
        })}
      </select>
    </label>
  );
}

interface SiteViewProps {
  site: Site;
  data: WiringData | null;
  parts: KitPartRow[];
  error: unknown;
  params: Record<string, string>;
  sites: Site[];
  facts: Map<string, SiteFacts>;
  setParams(p: Record<string, string>): void;
  onRetry(): void;
  onPick(id: string): void;
  open: PageProps["open"];
}

function SiteView({ site, data, parts, error, params: p, sites, facts, setParams, onRetry, onPick, open }: SiteViewProps) {
  const recorded = useMemo(() => (data ? toRows(data) : []), [data]);
  const rows = useMemo(() => (data ? pageRows(recorded, data.fls, parts) : []), [data, recorded, parts]);
  const plane = (PLANES.some((x) => x.id === p.plane) ? p.plane : defaultPlane(rows)) as Plane;
  const shown = useMemo(() => rows.filter((r) => inPlane(r, plane)), [rows, plane]);
  const mats = useMemo(() => materials(data?.bom ?? null, parts, rows), [data, parts, rows]);
  const progress = useMemo(() => progressOf(rows), [rows]);
  const majority = useMemo(() => majoritySource(rows), [rows]);
  const selected = rows.find((r) => r.id === p.conn) ?? null;
  const openRecord = (type: string, id: string) => open({ kind: "os.entity", params: { type, id } });
  const openUnit = (fl: string) => open({ kind: "deploy.unit", params: { fl } });
  const name = siteName(site);
  const sim = siteIsSim(site);
  const setPlane = (x: Plane) => setParams({ plane: x === defaultPlane(rows) ? "" : x, open: "", conn: "" });
  const nothing = data && rows.length === 0 && mats.rows.length === 0 && !data.evidence.evidence;
  const best = nothing ? defaultSite(sites, facts, siteName) : null;

  return (
    <>
      <header className="wr-head">
        <div className="eyebrow">Deployment</div>
        <h1 className="wr-h1">
          <span>{name}</span>
          {sim && <SimBadge scenario={siteScenario(site)} />}
          <Status entity="site" value={site.status} />
        </h1>
        {data && <p className="h-lede wr-lede">{lede(rows)}</p>}
      </header>

      <Problem error={error} what="this site's wiring" onRetry={onRetry} />

      {!data ? (
        error ? null : <GateSkeleton rows={6} />
      ) : nothing ? (
        <Empty
          title={`No cabling planned for ${name} yet`}
          action={
            best && best.id !== site.id ? (
              <button type="button" className="btn" onClick={() => onPick(best.id)}>
                See {siteName(best)}
              </button>
            ) : undefined
          }
          icon={Cable}
        >
          Runs show here once a cable schedule or wiring model is planned for this site.
        </Empty>
      ) : (
        <>
          {rows.length > 0 && <Meter progress={progress} majority={majority} designedOnly={rows.every(isDesigned)} />}
          {rows.length > 0 && <Units rows={shown} all={rows} plane={plane} onPlane={setPlane} params={p} setParams={setParams} onUnit={openUnit} siteId={site.id} />}
          {rows.length > 0 && (
            <DiagramSection
              rows={shown}
              fls={data.fls}
              all={rows}
              plane={plane}
              params={p}
              selected={selected?.id ?? null}
              setParams={setParams}
              onPlane={setPlane}
              onUnit={openUnit}
            />
          )}
          {rows.length > 0 && (
            <Runs
              rows={shown}
              majority={majority}
              params={p}
              selected={selected}
              setParams={setParams}
              onRecord={openRecord}
              onUnit={openUnit}
              planeNote={
                plane !== "all" && shown.length < rows.length ? (
                  <p className="wr-quiet wr-plane-note">
                    {PLANES.find((x) => x.id === plane)?.label} cables only: {shown.length.toLocaleString("en-US")} of {rows.length.toLocaleString("en-US")} runs.{" "}
                    <button type="button" className="wr-textbtn" onClick={() => setPlane("all")}>
                      Show every plane
                    </button>
                  </p>
                ) : null
              }
            />
          )}
          <MaterialsSection mats={mats} bomError={data.bomError} hasBom={!!data.bom} onPart={(id) => openRecord("part", id)} />
          <DesignSection data={data} fromLayout={rows.length > 0 && rows.every(isDesigned)} onRecord={(id) => openRecord("document", id)} />
          <NextStep
            action={
              <button type="button" className="btn" onClick={() => openRecord("site", site.id)} title={`Open ${name}`}>
                Open the site
              </button>
            }
          >
            {rows.length && rows.every(isDesigned)
              ? "Each run becomes trackable (pulled, terminated, tested) once electrical design publishes it."
              : progress.tested === progress.total && progress.total > 0
                ? "Every run is tested. The site's commissioning comes next."
                : "Record pulls and tests as the crew works; this page follows them."}
          </NextStep>
          <MoreDetails label="Technical details" className="wr-tech">
            <dl className="wr-tech-facts">
              <div>
                <dt>Site code</dt>
                <dd>
                  <Code value={site.code} />
                </dd>
              </div>
              {data.truncated.length > 0 && (
                <div>
                  <dt>Lists cut off</dt>
                  <dd>Only the first pages of {data.truncated.join(" and ")} were read.</dd>
                </div>
              )}
              {[...new Set(rows.map((r) => r.scenario).filter((s): s is string => !!s))].map((s) => (
                <div key={s}>
                  <dt>Simulation</dt>
                  <dd>{scenarioName(s)}</dd>
                </div>
              ))}
            </dl>
          </MoreDetails>
        </>
      )}
    </>
  );
}

// ---------- progress ----------

/** One cumulative meter: tested ⊂ terminated ⊂ pulled ⊂ all runs. */
function Meter({ progress: g, majority, designedOnly }: { progress: Progress; majority: string; designedOnly: boolean }) {
  const pct = (n: number) => (g.total ? (n / g.total) * 100 : 0);
  const src = statusWord("cable_source_status", majority);
  return (
    <div className="wr-meter-wrap">
      <div className="wr-meter" role="img" aria-label={`${g.pulled} of ${g.total} runs pulled, ${g.terminated} terminated, ${g.tested} tested`}>
        <i data-s="tested" style={{ width: `${pct(g.tested)}%` }} />
        <i data-s="terminated" style={{ width: `${pct(g.terminated - g.tested)}%` }} />
        <i data-s="pulled" style={{ width: `${pct(g.pulled - g.terminated)}%` }} />
      </div>
      <div className="wr-meter-legend">
        <span>
          <b>{g.pulled.toLocaleString("en-US")}</b> of {g.total.toLocaleString("en-US")} pulled
        </span>
        <span className={g.pulled ? "" : "zero"}>
          <i data-s="pulled" aria-hidden /> Pulled {g.pulled}
        </span>
        <span className={g.terminated ? "" : "zero"}>
          <i data-s="terminated" aria-hidden /> Terminated {g.terminated}
        </span>
        <span className={g.tested ? "" : "zero"}>
          <i data-s="tested" aria-hidden /> Tested {g.tested}
        </span>
        {g.removed > 0 && <span className="zero">{g.removed} removed</span>}
        <span className="wr-meter-note">
          {majority === "measured" ? (
            "Lengths measured"
          ) : (
            <Term name="lengths" def={`${src.label}: ${src.meaning || "not measured in place"}. ${designedOnly ? "Taken from the design." : ""}`.trim()}>
              Lengths are estimates
            </Term>
          )}
        </span>
      </div>
    </div>
  );
}

function MiniMeter({ progress: g }: { progress: Progress }) {
  const pct = (n: number) => (g.total ? (n / g.total) * 100 : 0);
  return (
    <span className="wr-mini" aria-hidden>
      <i data-s="tested" style={{ width: `${pct(g.tested)}%` }} />
      <i data-s="terminated" style={{ width: `${pct(g.terminated - g.tested)}%` }} />
      <i data-s="pulled" style={{ width: `${pct(g.pulled - g.terminated)}%` }} />
    </span>
  );
}

// ---------- by unit ----------

function PlaneFilter({ all, plane, onPlane }: { all: ConnectionRow[]; plane: Plane; onPlane(p: Plane): void }) {
  const counts = Object.fromEntries(PLANES.map((x) => [x.id, all.filter((r) => inPlane(r, x.id)).length]));
  const used = PLANES.filter((x) => x.id !== "all" && counts[x.id] > 0);
  if (used.length < 2) return null;
  return <Segmented size="sm" label="Cable plane" value={plane} onChange={onPlane} options={PLANES.map((x) => ({ value: x.id, label: x.label, count: counts[x.id] }))} />;
}

/**
 * Slot id → the name of the unit installed in it ("P3 #0001"), so a tile is named by its unit the way the
 * Unit page and Timeline name it (R3 P1-4); empty slots keep their place ("Spot 4").
 */
function useUnitsInSlots(siteId: string): ReadonlyMap<string, string> {
  const installs = useTable("installed_assets");
  const serialNos = useSerialNos();
  return useMemo(() => {
    const at = new Map<string, string>();
    for (const a of installs) {
      const no = !a.valid_to && a.site_id === siteId ? serialNos.get(a.serial_id) : undefined;
      if (no) at.set(a.functional_location_id, no);
    }
    const names = distinctUnitNames([...at.values()]);
    return new Map([...at].map(([fl, no]) => [fl, names.get(no) ?? no]));
  }, [installs, serialNos, siteId]);
}

function Units({ rows, all, plane, onPlane, params: p, setParams, onUnit, siteId }: { rows: ConnectionRow[]; all: ConnectionRow[]; plane: Plane; onPlane(p: Plane): void; params: Record<string, string>; setParams(p: Record<string, string>): void; onUnit(fl: string): void; siteId: string }) {
  const { units, site } = useMemo(() => unitTiles(rows), [rows]);
  const unitIn = useUnitsInSlots(siteId);
  const feeder = useMemo(() => feederLine(all, unitTiles(all).units), [all]);
  const groups = ids(p.groups);
  if (!units.length && !site.length) return null;
  const show = (id: string) => {
    setParams({ groups: groups.has(id) ? p.groups : toggle(groups, id) });
    requestAnimationFrame(() => document.getElementById(`wr-g-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  };
  return (
    <Section id="units" title="By unit" count={units.length || undefined} action={<PlaneFilter all={all} plane={plane} onPlane={onPlane} />}>
      {units.length > 0 && (
        <ul className="wr-tiles">
          {units.map((u) => (
            <UnitTileView key={u.id} u={u} unit={unitIn.get(u.id) ?? null} open={groups.has(u.id)} onShow={() => show(u.id)} onUnit={() => onUnit(u.id)} />
          ))}
        </ul>
      )}
      {(site.length > 0 || feeder) && (
        <div className="wr-site-lines">
          {site.length > 0 && <SiteCables rows={site} onShow={() => show("site")} />}
          {feeder && <p className="wr-quiet">{feeder}.</p>}
        </div>
      )}
    </Section>
  );
}

function UnitTileView({ u, unit, open, onShow, onUnit }: { u: UnitTile; /** The unit installed in this slot ("P3 #0001"). */ unit: string | null; open: boolean; onShow(): void; onUnit(): void }) {
  const name = unit ?? u.label;
  const place = slotWords(u.code);
  return (
    <li className="wr-tile" data-open={open || undefined}>
      <button type="button" className="wr-tile-main" onClick={onShow} aria-label={`${name}${unit ? ` (${u.label})` : ""}: ${stepLine(u.progress)}. Show its runs`} title={place ?? undefined}>
        <span className="wr-tile-name">
          {name}
          {unit && <span className="wr-tile-place">{u.label}</span>}
        </span>
        <span className="wr-tile-step">{stepLine(u.progress)}</span>
        <MiniMeter progress={u.progress} />
        <span className="wr-tile-mix">{u.mix}</span>
        <span className="wr-tile-len">{metres(u.progress.metres)}</span>
      </button>
      {u.kind !== "subblock" && (
        <button type="button" className="wr-tile-open" onClick={onUnit} aria-label={`Open ${name}`} title={`Open ${name}`}>
          <ArrowUpRight size={14} aria-hidden />
        </button>
      )}
    </li>
  );
}

/** "Site cables: Block 0 combiner → Substation · MV power · 273 m · Not pulled" (one line each, at most three). */
function SiteCables({ rows, onShow }: { rows: ConnectionRow[]; onShow(): void }) {
  const head = rows.slice(0, 3);
  return (
    <p className="wr-site-cables">
      <span className="wr-site-label">Site cables</span>
      {head.map((r) => (
        <span key={r.id} className="wr-site-run">
          {endWords(r.from, null)} → {endWords(r.to, null)} · {CLASS_LABEL[r.cls] ?? r.cls} · {metres(r.lengthM)} · {statusLabel(r.status).toLowerCase()}
        </span>
      ))}
      {rows.length > 3 && (
        <button type="button" className="btn ghost sm" onClick={onShow}>
          All {rows.length}
        </button>
      )}
    </p>
  );
}

// ---------- diagram ----------

/** Draw the topology only when it says something: three or more links between different places. */
export function worthDrawing(g: Graph): boolean {
  return new Set(g.edges.filter((e) => !e.from.startsWith("design:") && !e.to.startsWith("design:")).map((e) => `${e.from}|${e.to}`)).size >= 3;
}

interface DiagramSectionProps {
  rows: ConnectionRow[];
  fls: WiringData["fls"];
  all: ConnectionRow[];
  plane: Plane;
  params: Record<string, string>;
  selected: string | null;
  setParams(p: Record<string, string>): void;
  onPlane(p: Plane): void;
  onUnit(fl: string): void;
}

function DiagramSection({ rows, fls, all, plane, params: p, selected, setParams, onPlane, onUnit }: DiagramSectionProps) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const expanded = useMemo(() => ids(p.open), [p.open]);
  const graph = useMemo(() => layout(rows, fls, expanded, { width: width || undefined }), [rows, fls, expanded, width]);
  const bundled = useMemo(() => layout(all, fls), [all, fls]);
  if (!worthDrawing(bundled)) return null;
  return (
    <Section id="diagram" title="Diagram" className="wr-graph-card">
      <div ref={box} className="wr-graph-box">
        {rows.length ? (
          <Diagram
            graph={graph}
            rows={rows}
            plane={plane}
            selected={selected}
            onPlane={onPlane}
            onSelect={(id) => setParams({ conn: p.conn === id ? "" : id })}
            onToggle={(id) => setParams({ open: toggle(expanded, id) })}
            onCollapse={() => setParams({ open: "" })}
            onUnit={onUnit}
          />
        ) : (
          <NoMatches what="No run" onClear={() => onPlane("all")} />
        )}
      </div>
    </Section>
  );
}

interface EdgeTipState {
  edge: GEdge;
  x: number;
  y: number;
}

interface DiagramProps {
  graph: Graph;
  rows: ConnectionRow[];
  plane: Plane;
  selected: string | null;
  onPlane(p: Plane): void;
  onSelect(id: string): void;
  onToggle(nodeId: string): void;
  onCollapse(): void;
  onUnit(flId: string): void;
}

function Diagram({ graph, rows, plane, selected, onPlane, onSelect, onToggle, onCollapse, onUnit }: DiagramProps) {
  const [tip, setTip] = useState<EdgeTipState | null>(null);
  const [node, setNode] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const nodes = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const focus = tip?.edge.id ?? graph.edges.find((e) => selected && e.runs.includes(selected))?.id ?? null;
  const lit = (e: GEdge) => (node ? e.from === node || e.to === node : focus ? e.id === focus : true);
  const dim = !!(node || focus);
  const near = new Set(graph.edges.filter((e) => dim && lit(e)).flatMap((e) => [e.from, e.to]));
  if (node) near.add(node);
  const place = (ev: MouseEvent, edge: GEdge) => {
    const b = wrap.current?.getBoundingClientRect();
    if (!b) return;
    const x = ev.clientX - b.left,
      y = ev.clientY - b.top;
    setTip({ edge, x: x > b.width - 340 ? Math.max(4, x - 334) : x + 14, y: y > b.height - 90 ? y - 82 : y + 12 });
  };
  // A bundle of runs opens its folded ends; a single run is selected.
  const clickEdge = (e: GEdge) => {
    if (e.runs.length === 1) return onSelect(e.runs[0]);
    for (const id of [e.from, e.to]) if (nodes.get(id)?.expandable) onToggle(id);
  };
  const anyOpen = graph.nodes.some((n) => n.expanded);
  const classes = [...new Set(rows.map((r) => r.cls))];
  return (
    <>
      <div className="wr-graph-head">
        <span className="wr-hint">Click a unit to see its cables · ↗ opens the unit.</span>
        {anyOpen && (
          <button type="button" className="btn ghost sm" onClick={onCollapse}>
            Fold all
          </button>
        )}
      </div>
      <div className="wr-graph-frame" ref={wrap} onMouseLeave={() => (setTip(null), setNode(null))}>
        <div className="wr-graph">
          <svg width="100%" viewBox={`0 0 ${graph.width} ${graph.height}`} style={{ maxWidth: graph.width }} role="group" aria-label={`Wiring diagram: ${rows.length} runs between ${graph.nodes.length} places. The Runs table lists them.`}>
            {graph.columns.map((c) => (
              <text key={c.id} className="wr-col" x={c.x} y={14}>
                {c.label}
              </text>
            ))}
            <g className="wr-edges" aria-hidden>
              {graph.edges.map((e) => (
                <g key={e.id} className={`wr-edge${lit(e) && dim ? " lit" : ""}${dim && !lit(e) ? " dim" : ""}`} data-cls={e.cls}>
                  <path className="wr-line" d={e.d} />
                  <path className="wr-hit" d={e.d} onMouseMove={(ev) => place(ev, e)} onMouseLeave={() => setTip(null)} onClick={() => clickEdge(e)} />
                  {e.runs.length > 1 && (
                    <g className="wr-badge" transform={`translate(${e.mid[0]} ${e.mid[1]})`}>
                      <rect x={-11} y={-8} width={22} height={16} rx={8} />
                      <text y={4}>{e.runs.length}</text>
                    </g>
                  )}
                </g>
              ))}
            </g>
            <g className="wr-nodes">
              {graph.nodes.map((n) => (
                <NodeBox key={n.id} n={n} dim={dim && !near.has(n.id)} onHover={setNode} onToggle={onToggle} onUnit={onUnit} />
              ))}
            </g>
          </svg>
        </div>
        {tip && <EdgeTip tip={tip} nodes={nodes} rows={byId} />}
      </div>
      <Legend classes={classes} plane={plane} onPlane={onPlane} />
    </>
  );
}

const isUnitNode = (n: GNode) => n.kind === "slot" || n.kind === "p3_slot";

function NodeBox({ n, dim, onHover, onToggle, onUnit }: { n: GNode; dim: boolean; onHover(id: string | null): void; onToggle(id: string): void; onUnit(flId: string): void }) {
  const badge = n.members > 1 ? `${n.members} units` : n.inner > 0 ? `${n.inner} run${n.inner === 1 ? "" : "s"}` : null;
  const clickable = n.expandable || n.expanded;
  const unit = isUnitNode(n);
  const act = () => (clickable ? onToggle(n.id) : unit && onUnit(n.id));
  const key = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      act();
    }
  };
  const label = `${n.name}${badge ? `, ${badge}` : ""}. ${n.expandable ? "Press Enter to show its cables." : n.expanded ? "Press Enter to fold it." : unit ? "Press Enter to open it." : ""}`;
  const name = n.name.length > (badge ? 15 : 22) ? `${n.name.slice(0, badge ? 14 : 21)}…` : n.name;
  const interactive = clickable || unit;
  return (
    <g
      className={`wr-node${dim ? " dim" : ""}${clickable ? " can" : ""}${n.expanded ? " open" : ""}`}
      transform={`translate(${n.x} ${n.y - NODE_H / 2})`}
      onMouseEnter={() => onHover(n.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(n.id)}
      onBlur={() => onHover(null)}
      onClick={act}
      onKeyDown={interactive ? key : undefined}
      tabIndex={interactive ? 0 : undefined}
      role={interactive ? "button" : "img"}
      aria-label={label}
      aria-expanded={clickable ? n.expanded : undefined}
    >
      <title>{n.name}</title>
      <rect width={NODE_W} height={NODE_H} rx={6} />
      <text className="wr-node-name" x={9} y={unit ? 20 : 20}>
        {name}
      </text>
      {unit && (
        <g className="wr-node-open" transform={`translate(${NODE_W - 28} 4)`} onClick={(e) => (e.stopPropagation(), onUnit(n.id))}>
          <title>Open this unit</title>
          <rect width={24} height={24} rx={4} />
          <text x={12} y={16}>
            ↗
          </text>
        </g>
      )}
      {badge && (
        <text className="wr-node-badge" textAnchor="end" x={NODE_W - (unit ? 32 : 8)} y={20}>
          {badge}
          {n.expandable ? " ›" : ""}
        </text>
      )}
    </g>
  );
}

function EdgeTip({ tip, nodes, rows }: { tip: EdgeTipState; nodes: Map<string, GNode>; rows: Map<string, ConnectionRow> }) {
  const e = tip.edge;
  const runs = e.runs.map((id) => rows.get(id)).filter((r): r is ConnectionRow => !!r);
  const m = runs.reduce((n, r) => n + r.lengthM, 0);
  const one = runs.length === 1 ? runs[0] : null;
  return (
    <div className="wr-tip" style={{ left: tip.x, top: tip.y }} role="tooltip">
      <div className="wr-tip-head">
        <i className="wr-swatch" data-cls={e.cls} aria-hidden />
        {CLASS_LABEL[e.cls] ?? e.cls} · {runs.length === 1 ? "1 run" : `${runs.length} runs`} · {metres(m)}
      </div>
      <div>
        {nodes.get(e.from)?.name} → {nodes.get(e.to)?.name}
      </div>
      {one ? (
        <div className="muted">
          {endWords(one.from, null)} → {endWords(one.to, null)} · {statusLabel(one.status)}
        </div>
      ) : (
        <div className="muted">Click to show the units at its ends.</div>
      )}
    </div>
  );
}

/** The classes drawn, each a button that keeps only its plane (again = all). */
function Legend({ classes, plane, onPlane }: { classes: string[]; plane: Plane; onPlane(p: Plane): void }) {
  return (
    <div className="wr-legend" role="group" aria-label="Cable classes (filter by plane)">
      {classes.map((cls) => {
        const pl = planeOf(cls);
        const on = plane !== "all" && plane === pl;
        return (
          <button key={cls} type="button" className="wr-legend-item" data-cls={cls} aria-pressed={on} onClick={() => onPlane(on ? "all" : pl)} title={on ? "Show all planes" : `Show the ${PLANES.find((x) => x.id === pl)?.label.toLowerCase() ?? ""} plane only`}>
            <svg width="26" height="8" aria-hidden>
              <path className="wr-line" d="M1 4 H25" />
            </svg>
            {CLASS_LABEL[cls] ?? cls}
          </button>
        );
      })}
    </div>
  );
}

// ---------- runs ----------

interface RunGroupView {
  id: string;
  label: string;
  rows: ConnectionRow[];
  progress: Progress;
}

function runGroups(rows: ConnectionRow[]): RunGroupView[] {
  const { units, site } = unitTiles(rows);
  const out: RunGroupView[] = units.map((u) => ({ id: u.id, label: u.label, rows: u.rows, progress: u.progress }));
  if (site.length) out.push({ id: "site", label: "Site cables", rows: site, progress: progressOf(site) });
  return out;
}

const byEnds = (a: ConnectionRow, b: ConnectionRow) => endWords(a.to, a.group).localeCompare(endWords(b.to, b.group), undefined, { numeric: true }) || a.cls.localeCompare(b.cls);

function Runs({ rows, majority, params: p, selected, setParams, onRecord, onUnit, planeNote }: { rows: ConnectionRow[]; majority: string; params: Record<string, string>; selected: ConnectionRow | null; setParams(p: Record<string, string>): void; onRecord(type: string, id: string): void; onUnit(fl: string): void; planeNote?: ReactNode }) {
  const status = (STATUS_FILTER as readonly string[]).includes(p.status) ? (p.status as StatusFilter) : "";
  const filtered = useMemo(() => (status ? rows.filter((r) => r.status === status) : rows), [rows, status]);
  const groups = useMemo(() => runGroups(filtered), [filtered]);
  const open = ids(p.groups);
  const counts = Object.fromEntries(STATUS_FILTER.map((s) => [s, rows.filter((r) => r.status === s).length]));
  const options = [{ value: "" as StatusFilter, label: "All", count: rows.length }, ...STATUS_FILTER.map((s) => ({ value: s as StatusFilter, label: statusLabel(s), count: counts[s] }))];
  const isOpen = (id: string) => open.has(id) || groups.length === 1 || !!status || groups.some((g) => g.id === id && g.rows.some((r) => r.id === selected?.id));
  const select = (id: string) => setParams({ conn: selected?.id === id ? "" : id });
  return (
    <Section id="runs" title="Runs" count={filtered.length} action={<Segmented size="sm" label="Run status" value={status} onChange={(v) => setParams({ status: v })} options={options} />}>
      {planeNote}
      {filtered.length === 0 ? (
        <NoMatches what="No run" onClear={() => setParams({ status: "" })} />
      ) : (
        <table className="table wr-table">
          <thead>
            <tr>
              <th scope="col">Run</th>
              <th scope="col" className="wr-c-cls">
                Cable
              </th>
              <th scope="col" className="wr-c-len num">
                Length
              </th>
              <th scope="col" className="wr-c-st">
                Status
              </th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => {
              const on = isOpen(g.id);
              return (
                <Fragment key={g.id}>
                  <tr className={`wr-group${on ? " open" : ""}`} id={`wr-g-${g.id}`}>
                    <td>
                      <button type="button" className="wr-group-btn" aria-expanded={on} onClick={() => setParams({ groups: toggle(open, g.id) })}>
                        <ChevronRight size={14} className="wr-chev" aria-hidden />
                        <span className="wr-group-name">{g.label}</span>
                      </button>
                    </td>
                    <td className="wr-c-cls">
                      <span className="wr-mix">{classMix(g.rows)}</span>
                    </td>
                    <td className="num">{metres(g.progress.metres)}</td>
                    <td className="wr-c-st">
                      <span className="wr-group-step">
                        <MiniMeter progress={g.progress} />
                        {stepLine(g.progress)}
                      </span>
                    </td>
                  </tr>
                  {on &&
                    [...g.rows].sort(byEnds).map((r) => (
                      <Fragment key={r.id}>
                        <tr {...rowLinkProps(() => select(r.id), { selected: selected?.id === r.id, className: "wr-row" })} data-s={r.status}>
                          <td>
                            <RowLink onOpen={() => select(r.id)} current={selected?.id === r.id}>
                              <span className="wr-ends">
                                {endWords(r.from, r.group)} → {endWords(r.to, r.group)}
                              </span>
                            </RowLink>
                          </td>
                          <td className="wr-c-cls">
                            <span className="wr-cls" data-cls={r.cls}>
                              <i className="wr-swatch" aria-hidden />
                              {CLASS_LABEL[r.cls] ?? r.cls}
                            </span>
                            {exceptions(r, majority).map((x) => (
                              <span key={x} className="wr-exc">
                                {x.replace(/^(\w+) length$/, (_m, s: string) => `${statusWord("cable_source_status", s).label} length`)}
                              </span>
                            ))}
                          </td>
                          <td className="num">{metres(r.lengthM)}</td>
                          <td className="wr-c-st">
                            <RunStatus status={r.status} />
                          </td>
                        </tr>
                        {selected?.id === r.id && (
                          <tr className="wr-detail-row">
                            <td colSpan={4}>
                              <RunDetail row={r} onClose={() => setParams({ conn: "" })} onRecord={onRecord} onUnit={onUnit} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </Section>
  );
}

function RunStatus({ status }: { status: string }) {
  if (status === "planned") return <NotYet title="Designed; no pull recorded yet.">Not pulled</NotYet>;
  return <Status entity="cable_connection" value={status} label={status === "pulled" ? "Pulled" : undefined} />;
}

function RunDetail({ row: r, onClose, onRecord, onUnit }: { row: ConnectionRow; onClose(): void; onRecord(type: string, id: string): void; onUnit(fl: string): void }) {
  const src = statusWord("cable_source_status", r.sourceStatus);
  const designed = isDesigned(r);
  const title = `${endWords(r.from, r.group)} → ${endWords(r.to, r.group)} · ${CLASS_LABEL[r.cls] ?? r.cls}`;
  const plane = rowPlane(r);
  return (
    <div className="wr-detail" role="region" aria-label={`Run ${title}`}>
      <div className="wr-detail-head">
        <strong>
          <i className="wr-swatch" data-cls={r.cls} aria-hidden /> {title}
        </strong>
        <button type="button" className="btn ghost sm" onClick={onClose}>
          Close
        </button>
      </div>
      <dl className="wr-detail-facts">
        <div>
          <dt>Status</dt>
          <dd>
            <RunStatus status={r.status} />
          </dd>
        </div>
        <div>
          <dt>Length</dt>
          <dd>
            {metres(r.lengthM)} <span className="muted">({src.label.toLowerCase()})</span>
          </dd>
        </div>
        <div>
          <dt>Cable</dt>
          <dd>
            {r.part ? (
              <Code value={r.part} />
            ) : (
              <Term name="cable not chosen" def="Electrical design picks this run's cable (type and gauge). Until then the run has a class and a length only.">
                {CABLE_PENDING}
              </Term>
            )}
          </dd>
        </div>
        <div>
          <dt>Test</dt>
          <dd>{r.testBlobId ? "Test result recorded" : r.status === "tested" ? "Tested; no result file attached" : "No test result yet"}</dd>
        </div>
        <div>
          <dt>From</dt>
          <dd>{endWords(r.from, null)}</dd>
        </div>
        <div>
          <dt>To</dt>
          <dd>{endWords(r.to, null)}</dd>
        </div>
      </dl>
      <div className="wr-detail-actions">
        {!designed && (
          <button type="button" className="btn ghost sm" onClick={() => onRecord("connection", r.id)}>
            Open record
          </button>
        )}
        {r.lotId && (
          <button type="button" className="btn ghost sm" onClick={() => onRecord("lot", r.lotId!)}>
            Open cable lot
          </button>
        )}
        {r.group && r.group.kind !== "subblock" && (
          <button type="button" className="btn ghost sm" onClick={() => onUnit(r.group!.id)}>
            Open {r.group.label}
          </button>
        )}
      </div>
      <MoreDetails>
        <dl className="wr-detail-facts">
          <div>
            <dt>Run code</dt>
            <dd>
              <Code value={r.code} truncate="middle" explain={designed ? "The design's id for this run. It counts hives from 0; the names above count from 1." : undefined} />
            </dd>
          </div>
          {r.spec && (
            <div>
              <dt>Cable spec</dt>
              <dd>
                <Code value={r.spec.replace(/^spec:/, "")} />
              </dd>
            </div>
          )}
          {r.plane === "network" && r.cls === "control" && (
            <div>
              <dt>Plane</dt>
              <dd>Network (copper Ethernet, stored as a control cable)</dd>
            </div>
          )}
          {plane !== "all" && r.plane !== "network" && (
            <div>
              <dt>Plane</dt>
              <dd>{PLANES.find((x) => x.id === plane)?.label}</dd>
            </div>
          )}
          {r.trenches.length > 0 && (
            <div>
              <dt>Trenches</dt>
              <dd>{r.trenches.join(", ")}</dd>
            </div>
          )}
          {r.scenario && (
            <div>
              <dt>Simulation</dt>
              <dd>{scenarioName(r.scenario)}</dd>
            </div>
          )}
          {designed && (
            <div>
              <dt>Source</dt>
              <dd>Designed run (not yet published as a cable operation)</dd>
            </div>
          )}
        </dl>
      </MoreDetails>
    </div>
  );
}

// ---------- materials ----------

const CHECK_ICON: Record<string, string> = { ok: "✓", warn: "⚠", bad: "⚠", neutral: "" };

function MaterialsSection({ mats, bomError, hasBom, onPart }: { mats: Materials; bomError: string | null; hasBom: boolean; onPart(id: string): void }) {
  const anyKit = mats.rows.some((r) => r.kitM !== null);
  const anyPulled = mats.rows.some((r) => r.pulledM > 0);
  const recordedOnly = mats.rows.every((r) => r.kitM === null);
  // Several lines with far more kit than design: one roll-up line, each row keeps only its ratio (R3 P2 12).
  const OVER = /^Kit is about (.+?) the design\. Check the kit\.$/;
  const over = mats.rows.filter((m) => m.check.tone === "warn" && OVER.test(m.check.text));
  const rollUp = over.length >= 2;
  const checkText = (t: string) => (rollUp ? t.replace(OVER, "About $1 the design") : t);
  return (
    <Section
      id="materials"
      title="Materials"
      count={mats.rows.length || undefined}
      action={mats.simulated ? <SimBadge compact /> : undefined}
    >
      {bomError && <p className="wr-evidence-warning">Couldn't read the site kit. Showing the runs' own lengths.</p>}
      {rollUp && (
        <p className="wr-evidence-warning" role="note">
          The kit holds far more cable than the design on {over.length === mats.rows.length ? `all ${over.length}` : `${over.length} of ${mats.rows.length}`} lines. Check the kit.
        </p>
      )}
      {mats.rows.length === 0 ? (
        <Empty compact title={hasBom ? "No cable in the site kit or the runs yet" : "No site kit yet"} />
      ) : (
        <table className="table wr-mat">
          <thead>
            <tr>
              <th scope="col">Cable</th>
              {anyKit && (
                <th scope="col" className="num">
                  In kit
                </th>
              )}
              <th scope="col" className="num">
                {recordedOnly ? "Run length" : "Designed"}
              </th>
              <th scope="col" className="num">
                Pulled
              </th>
              {anyKit && <th scope="col">Check</th>}
            </tr>
          </thead>
          <tbody>
            {mats.rows.map((m) => (
              <tr key={m.key}>
                <td>
                  <span className="wr-mat-name">
                    {m.cls && <i className="wr-swatch" data-cls={m.cls} aria-hidden />}
                    {m.partId ? (
                      <button type="button" className="h-row-link-main wr-link" onClick={() => onPart(m.partId!)}>
                        {m.name}
                      </button>
                    ) : (
                      m.name
                    )}
                  </span>
                  {m.partNumber && <Code value={m.partNumber} className="wr-mat-code" />}
                </td>
                {anyKit && <td className="num" data-label="In kit">{m.kitM === null ? <span className="muted">Not in kit</span> : metres(m.kitM)}</td>}
                <td className="num" data-label={recordedOnly ? "Run length" : "Designed"}>
                  {m.designedRuns ? (
                    <>
                      {metres(m.designedM)} <span className="muted">({m.designedRuns})</span>
                    </>
                  ) : (
                    <span className="muted">None</span>
                  )}
                </td>
                <td className="num" data-label="Pulled">{m.pulledM > 0 ? metres(m.pulledM) : anyPulled ? "0 m" : <NotYet>None yet</NotYet>}</td>
                {anyKit && (
                  <td className={`wr-check ${m.check.tone}`}>
                    {m.check.text && (
                      <>
                        <span aria-hidden>{CHECK_ICON[m.check.tone]} </span>
                        {checkText(m.check.text)}
                      </>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {mats.pending > 0 && (
        <p className="wr-quiet">
          <Term name="cable not chosen" def="Electrical design picks each cable's type and gauge. Until then the kit and the runs carry lengths and classes only.">
            {mats.pending === mats.rows.length ? `${CABLE_PENDING} for any of these` : `${CABLE_PENDING} for ${mats.pending} of these`}
          </Term>
          : electrical design picks the gauge.
        </p>
      )}
      {mats.slots && (
        <p className="wr-quiet">
          Units: {mats.slots.installed} of {mats.slots.planned} installed{mats.slots.mismatched ? ` · ${mats.slots.mismatched} not the part the kit names` : ""}.
        </p>
      )}
    </Section>
  );
}

// ---------- design ----------

function DesignSection({ data, fromLayout, onRecord }: { data: WiringData; fromLayout: boolean; onRecord(id: string): void }) {
  if (data.evidence.evidence) return <EvidenceCard load={data.evidence} connections={data.connections} onRecord={onRecord} />;
  return <DesignNote load={data.evidence} fromLayout={fromLayout} />;
}
