// Deployment › Wiring & cables (deploy.connections). One question: which cables are pulled, connected and
// tested at this site? The strip is the cable's life (Planned → Pulled → Connected → Tested) and filters the
// runs below; runs are grouped by the P3 unit they serve (plus the site's own cables), one line each. The
// topology diagram, the Materials table (kit · designed · pulled) and the published wiring design sit in
// collapsed sections after the runs. Designed runs (functional locations of kind cable_run) count as Planned
// until a cable operation record exists. Reads Omega Star through omega.data (SignInGate), GET only; the
// open site re-reads every 10 s while the page is on screen.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Cable } from "lucide-react";
import { GateSkeleton, SignInGate, useOsGate } from "../../shell/SignInGate";
import type { Site } from "../commission/contract";
import type { PageProps } from "../types";
import { distinctUnitNames, NoMatches, Segmented, scenarioName, statusWord } from "../../ui/human";
import { Badge, Empty, ErrorLine, FlowPage, Group, Groups, PageHeader, Row, Section, Sim, StageStrip, StatusBadge, type Mix } from "../../ui/flow";
import {
  CABLE_PENDING,
  CLASS_LABEL,
  exceptions,
  loadKitParts,
  loadSiteFacts,
  loadSites,
  loadWiring,
  majoritySource,
  toRows,
  type ConnectionRow,
  type End,
  type KitPartRow,
  type WiringData,
} from "./data";
import { dataCall } from "../../ui/dataCall";
import { defaultSite, factsLine, feederLine, isDesigned, materials, metres, pageRows, progressOf, unitTiles, type Materials, type SiteFacts } from "./design";
import { NODE_H, NODE_W, PLANES, defaultPlane, inPlane, layout, planeOf, type GEdge, type GNode, type Graph, type Plane } from "./graph";
import { DesignSection } from "./EvidenceCard";
import { siteIsSim, siteName, siteScenario } from "../deploy/siteName";
import { useSerialNos } from "../deploy/useSerialNos";
import { slotWords } from "../deploy/words";
import { SiteStageBadge } from "../deploy/SiteStage";
import { useFleet } from "../../omega/fleet";
import { useTable } from "../../omega/data";
import "./wiring.css";

const call = dataCall({ page: "Wiring & cables", maxAgeMs: 5_000 });
const REFRESH_MS = 10_000;
/** Ids kept in a link (open groups / nodes): enough to reproduce a view, small enough to share. */
const MAX_IDS = 10;
/** Rows an open group shows before "Show all". */
const ROW_CAP = 50;
const TIP = "Every cable run at one site, by the P3 unit it serves. A run counts as Planned until the crew records its pull; lengths come from the design until measured.";

const ids = (s: string | undefined) => new Set((s ?? "").split(",").filter(Boolean));
const toggle = (set: Set<string>, id: string) => (set.has(id) ? [...set].filter((x) => x !== id) : [...set, id]).slice(-MAX_IDS).join(",");
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** The cable's life, in order: the strip's stages (keys are the run statuses). */
const STAGES = [
  {
    key: "planned",
    label: "Planned",
    hint: "Designed or planned; no pull recorded yet",
  },
  {
    key: "pulled",
    label: "Pulled",
    hint: "Cable pulled through the trench, not yet terminated",
  },
  {
    key: "terminated",
    label: "Connected",
    hint: "Both ends terminated, not yet tested",
  },
  { key: "tested", label: "Tested", hint: "Tested end to end" },
] as const;
type StageKey = (typeof STAGES)[number]["key"];
/** A `stage` param, or an old `status` link (removed included), as the runs filter. */
const stageOf = (p: Record<string, string>): StageKey | "removed" | null => {
  const v = p.stage || p.status;
  return STAGES.some((s) => s.key === v) || v === "removed" ? (v as StageKey | "removed") : null;
};
const STATUS_WORD: Record<string, string> = {
  planned: "Planned",
  pulled: "Pulled",
  terminated: "Connected",
  tested: "Tested",
};

const PORT_WORDS: Record<string, string> = {
  tap: "trench tap",
  pe: "earth",
  bond: "bond",
  net: "network",
  pwr: "power in",
  lan: "network",
  aux_in: "aux in",
  dc_out: "DC out",
  access: "access",
};
const portWords = (p: string) => PORT_WORDS[p] ?? p.replace(/[-_]/g, " ");

/** An end in the words of its group: "Hive 1" or "Trench tap" inside Spot 5, else the full name. */
export function endWords(e: End, group: ConnectionRow["group"]): string {
  const port = e.port && !["in", "out"].includes(e.port) ? portWords(e.port) : "";
  if (group && e.id === group.id) return port ? cap(port) : e.label;
  if (group && e.label.startsWith(`${group.label} · `)) return e.label.slice(group.label.length + 3);
  return port && e.kind !== "design_end" ? `${e.label} ${port}` : e.label;
}

/** A run's one-line name: "LV power to Hive 1" from the unit's own tap, else "MV power: Combiner → Substation". */
export function runTitle(r: ConnectionRow): string {
  const cls = CLASS_LABEL[r.cls] ?? cap(r.cls);
  const g = r.group;
  if (g && r.from.id === g.id) return `${cls} to ${endWords(r.to, g)}`;
  if (g && r.to.id === g.id) return `${cls} from ${endWords(r.from, g)}`;
  return `${cls}: ${endWords(r.from, g)} → ${endWords(r.to, g)}`;
}

/** The run's facts for its hover: code, cable, test, unusual length basis, simulation. */
function runHint(r: ConnectionRow, majority: string): string {
  const test = r.testBlobId ? "Test result recorded" : r.status === "tested" ? "Tested; no result file" : "No test result yet";
  const odd = exceptions(r, majority).map((x) => x.replace(/^(\w+) length$/, (_m, s: string) => `${statusWord("cable_source_status", s).label} length`));
  return [r.code, r.part ?? CABLE_PENDING, test, ...odd, r.trenches.length ? `Trench ${r.trenches.join(", ")}` : "", r.scenario ? scenarioName(r.scenario) : ""].filter(Boolean).join(" · ");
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
  const [reloads, setReloads] = useState(0);
  const partCache = useRef(new Map<string, KitPartRow>());
  const reload = () => setReloads((n) => n + 1);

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
    for (const s of sites ?? [])
      m.set(s.id, {
        ...(facts?.get(s.id) ?? { recorded: 0, pulled: 0, kitM: null }),
        designed: designed[s.id] ?? 0,
      });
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
        setDesigned((d) => ({
          ...d,
          [site.id]: next.fls.filter((f) => f.kind === "cable_run").length,
        }));
      } catch (e) {
        if (alive) setError(e);
      } finally {
        if (alive) timer = setTimeout(refresh, REFRESH_MS);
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

  const pick = (id: string) =>
    setParams({
      site: id,
      conn: "",
      plane: "",
      open: "",
      groups: "",
      status: "",
      stage: "",
    });
  const sim = !!site && siteIsSim(site);
  const fleet = useFleet();
  return (
    <SignInGate
      skeleton={
        <FlowPage className="wr">
          <PageHeader title="Wiring & cables" icon={<Cable />} tip={TIP} />
          <GateSkeleton rows={8} />
        </FlowPage>
      }
    >
      <FlowPage className="wr">
        <PageHeader
          title="Wiring & cables"
          icon={<Cable />}
          sim={sim ? (siteScenario(site!) ?? true) : false}
          // The stage in Sites' words (its units move it on), not the record's raw status.
          badges={site ? <SiteStageBadge status={site.status} units={fleet.bySite.get(site.id)} /> : null}
          tip={TIP}
          actions={
            site && sites ? (
              <>
                {sites.length > 1 && <SiteSwitch sites={sites} value={site.id} facts={factsOf} onPick={pick} />}
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    open({
                      kind: "os.entity",
                      params: { type: "site", id: site.id },
                    })
                  }
                >
                  Open site
                </button>
              </>
            ) : null
          }
        />
        {sites === null ? (
          error ? (
            <ErrorLine error={error} what="the sites" onRetry={reload} />
          ) : (
            <GateSkeleton rows={6} />
          )
        ) : sites.length === 0 ? (
          error ? (
            <ErrorLine error={error} what="the sites" onRetry={reload} />
          ) : (
            <Empty icon={Cable}>No sites yet</Empty>
          )
        ) : !site ? (
          <GateSkeleton rows={6} />
        ) : (
          <SiteView site={site} data={current} parts={parts} error={error} params={p} sites={sites} facts={factsOf} setParams={setParams} onRetry={reload} onPick={pick} open={open} sim={sim} />
        )}
      </FlowPage>
    </SignInGate>
  );
}

function SiteSwitch({ sites, value, facts, onPick }: { sites: Site[]; value: string; facts: Map<string, SiteFacts>; onPick(id: string): void }) {
  const sorted = [...sites].sort((a, b) => siteName(a).localeCompare(siteName(b)));
  return (
    <label className="wr-switch">
      <span className="sr-only">Site</span>
      <select value={value} onChange={(e) => onPick(e.target.value)} aria-label="Site">
        {sorted.map((s) => {
          // "80 runs" or "No wiring yet": enough to pick a site, short enough for the header
          const line = factsLine(facts.get(s.id)).split(" · ")[0];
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
  /** The page header already says Sim. */
  sim: boolean;
}

function SiteView({ site, data, parts, error, params: p, sites, facts, setParams, onRetry, onPick, open, sim }: SiteViewProps) {
  const recorded = useMemo(() => (data ? toRows(data) : []), [data]);
  const rows = useMemo(() => (data ? pageRows(recorded, data.fls, parts) : []), [data, recorded, parts]);
  const plane = (PLANES.some((x) => x.id === p.plane) ? p.plane : defaultPlane(rows)) as Plane;
  const shown = useMemo(() => rows.filter((r) => inPlane(r, plane)), [rows, plane]);
  const mats = useMemo(() => materials(data?.bom ?? null, parts, rows), [data, parts, rows]);
  const selected = rows.find((r) => r.id === p.conn) ?? null;
  const openRecord = (type: string, id: string) => open({ kind: "os.entity", params: { type, id } });
  const openUnit = (fl: string) => open({ kind: "deploy.unit", params: { fl } });
  const name = siteName(site);
  const setPlane = (x: Plane) => setParams({ plane: x === defaultPlane(rows) ? "" : x, open: "", conn: "" });
  const nothing = data && rows.length === 0 && mats.rows.length === 0 && !data.evidence.evidence;
  const best = nothing ? defaultSite(sites, facts, siteName) : null;
  const stage = stageOf(p);
  const counts = useMemo(() => Object.fromEntries(STAGES.map((s) => [s.key, shown.filter((r) => r.status === s.key).length])) as Record<StageKey, number>, [shown]);
  const filtered = useMemo(() => (stage ? shown.filter((r) => r.status === stage) : shown), [shown, stage]);

  return (
    <>
      {error !== null && error !== undefined && (
        <ErrorLine error={error} onRetry={onRetry}>
          {data ? "Couldn't update this site's wiring" : undefined}
        </ErrorLine>
      )}
      {!data ? (
        error ? null : (
          <GateSkeleton rows={6} />
        )
      ) : nothing ? (
        <Empty
          icon={Cable}
          action={
            best && best.id !== site.id ? (
              <button type="button" className="btn ghost sm" onClick={() => onPick(best.id)}>
                See {siteName(best)}
              </button>
            ) : undefined
          }
        >
          No cabling planned for {name} yet
        </Empty>
      ) : (
        <>
          {rows.length > 0 && (
            <StageStrip
              label="Cable life"
              noun="run"
              value={stage === "removed" ? null : stage}
              onSelect={(v) => setParams({ stage: v ?? "", status: "", conn: "" })}
              stages={STAGES.map((s) => ({
                key: s.key,
                label: s.label,
                count: counts[s.key],
                hint: s.hint,
              }))}
              tools={<PlaneFilter all={rows} plane={plane} onPlane={setPlane} />}
            />
          )}
          {rows.length > 0 && (
            <RunGroups
              rows={filtered}
              all={rows}
              stage={stage}
              majority={majoritySource(rows)}
              siteId={site.id}
              params={p}
              selected={selected}
              setParams={setParams}
              onRecord={openRecord}
              onUnit={openUnit}
              onPlane={plane !== "all" && shown.length < rows.length ? () => setPlane("all") : null}
            />
          )}
          {rows.length > 0 && (
            <DiagramSection rows={shown} fls={data.fls} all={rows} plane={plane} params={p} selected={selected?.id ?? null} setParams={setParams} onPlane={setPlane} onUnit={openUnit} />
          )}
          <MaterialsSection mats={mats} bomError={data.bomError} hasBom={!!data.bom} sim={sim} defaultOpen={rows.length === 0 && !data.evidence.evidence} onPart={(id) => openRecord("part", id)} />
          <DesignSection
            load={data.evidence}
            connections={data.connections}
            fromLayout={rows.length > 0 && rows.every(isDesigned)}
            defaultOpen={rows.length === 0}
            onRecord={(id) => openRecord("document", id)}
          />
          {data.truncated.length > 0 && <p className="wr-quiet">Only the first pages of {data.truncated.join(" and ")} were read.</p>}
        </>
      )}
    </>
  );
}

function PlaneFilter({ all, plane, onPlane }: { all: ConnectionRow[]; plane: Plane; onPlane(p: Plane): void }) {
  const counts = Object.fromEntries(PLANES.map((x) => [x.id, all.filter((r) => inPlane(r, x.id)).length]));
  const used = PLANES.filter((x) => x.id !== "all" && counts[x.id] > 0);
  if (used.length < 2) return null;
  return (
    <Segmented
      size="sm"
      label="Cable plane"
      value={plane}
      onChange={onPlane}
      options={PLANES.map((x) => ({
        value: x.id,
        label: x.label,
        count: counts[x.id],
      }))}
    />
  );
}

// ---------- runs, grouped by unit ----------

/**
 * Slot id → the name of the unit installed in it ("P3 #0001"), so a group is named by its unit the way the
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

interface RunGroup {
  id: string;
  label: string;
  /** The slot's place in words, on hover. */
  place: string | null;
  /** A unit slot (opens the Unit page); sub-blocks and site cables don't. */
  unit: boolean;
  rows: ConnectionRow[];
}

function runGroups(rows: ConnectionRow[], unitIn: ReadonlyMap<string, string>): RunGroup[] {
  const { units, site } = unitTiles(rows);
  const out: RunGroup[] = units.map((u) => ({
    id: u.id,
    label: unitIn.get(u.id) ?? u.label,
    place: [unitIn.has(u.id) ? u.label : null, slotWords(u.code)].filter(Boolean).join(" · ") || null,
    unit: u.kind !== "subblock",
    rows: u.rows,
  }));
  if (site.length)
    out.push({
      id: "site",
      label: "Site cables",
      place: null,
      unit: false,
      rows: site,
    });
  return out;
}

const byTitle = (a: ConnectionRow, b: ConnectionRow) =>
  endWords(a.to, a.group).localeCompare(endWords(b.to, b.group), undefined, {
    numeric: true,
  }) || a.cls.localeCompare(b.cls);

/** Status mix of a group's runs: what moved past Planned (zeros hidden). */
function runMix(rows: readonly ConnectionRow[]): Mix[] {
  const n = (s: string) => rows.filter((r) => r.status === s).length;
  return [
    { label: "tested", count: n("tested"), tone: "good" },
    { label: "connected", count: n("terminated"), tone: "info" },
    { label: "pulled", count: n("pulled"), tone: "info" },
    {
      label: "removed",
      count: n("removed"),
      tone: "neutral",
      tip: "Removed runs leave the kit",
    },
  ];
}

interface RunGroupsProps {
  rows: ConnectionRow[];
  all: ConnectionRow[];
  stage: string | null;
  majority: string;
  siteId: string;
  params: Record<string, string>;
  selected: ConnectionRow | null;
  setParams(p: Record<string, string>): void;
  onRecord(type: string, id: string): void;
  onUnit(fl: string): void;
  /** Some planes are hidden: show them all. */
  onPlane: (() => void) | null;
}

function RunGroups({ rows, all, stage, majority, siteId, params: p, selected, setParams, onRecord, onUnit, onPlane }: RunGroupsProps) {
  const unitIn = useUnitsInSlots(siteId);
  const groups = useMemo(() => runGroups(rows, unitIn), [rows, unitIn]);
  const feeder = useMemo(() => feederLine(all, unitTiles(all).units), [all]);
  const open = ids(p.groups);
  const isOpen = (g: RunGroup) => open.has(g.id) || groups.length === 1 || g.rows.some((r) => r.id === selected?.id);
  useEffect(() => {
    if (!selected) return;
    requestAnimationFrame(() => document.getElementById(`wr-run-${selected.id}`)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }));
  }, [selected?.id]);
  if (!rows.length)
    return (
      <Groups label="Runs" className="wr-runs">
        <NoMatches what="No run" onClear={() => (stage ? setParams({ stage: "", status: "" }) : onPlane?.())} />
      </Groups>
    );
  return (
    <Groups label="Runs" className="wr-runs">
      {groups.map((g) => (
        <Group
          key={g.id}
          label={<span title={g.place ?? undefined}>{g.label}</span>}
          count={g.rows.length}
          mix={stage ? [] : runMix(g.rows)}
          fact={metres(progressOf(g.rows).metres)}
          open={isOpen(g)}
          onOpenChange={() => setParams({ groups: toggle(open, g.id) })}
        >
          <GroupRuns g={g} stage={stage} majority={majority} selected={selected} onRecord={onRecord} />
          {(g.unit || (g.id === "site" && feeder)) && (
            <div className="wr-group-foot">
              {g.id === "site" && feeder && <span className="wr-quiet">{feeder}</span>}
              {g.unit && (
                <button type="button" className="btn ghost sm" onClick={() => onUnit(g.id)}>
                  Open {g.label}
                </button>
              )}
            </div>
          )}
        </Group>
      ))}
      {onPlane && (
        <button type="button" className="btn ghost sm wr-planes" onClick={onPlane}>
          Show every plane
        </button>
      )}
    </Groups>
  );
}

function GroupRuns({ g, stage, majority, selected, onRecord }: { g: RunGroup; stage: string | null; majority: string; selected: ConnectionRow | null; onRecord(type: string, id: string): void }) {
  const [all, setAll] = useState(false);
  const sorted = useMemo(() => [...g.rows].sort(byTitle), [g.rows]);
  const over = sorted.length > ROW_CAP + 5;
  const shown = all || !over ? sorted : sorted.slice(0, ROW_CAP);
  return (
    <>
      <ul className="f-rows">
        {shown.map((r) => (
          <li key={r.id} id={`wr-run-${r.id}`}>
            <Row
              title={runTitle(r)}
              // the stage filter already says the status; Planned is the quiet default
              badge={!stage && r.status !== "planned" ? <StatusBadge entity="cable_connection" value={r.status} label={STATUS_WORD[r.status]} plain /> : undefined}
              fact={metres(r.lengthM)}
              hint={runHint(r, majority)}
              selected={selected?.id === r.id}
              onOpen={isDesigned(r) ? undefined : () => onRecord("connection", r.id)}
              actions={
                r.lotId ? (
                  <button type="button" className="btn ghost sm" onClick={() => onRecord("lot", r.lotId!)}>
                    Cable lot
                  </button>
                ) : undefined
              }
            />
          </li>
        ))}
      </ul>
      {over && (
        <button type="button" className="btn ghost f-rows-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${sorted.length}`}
        </button>
      )}
    </>
  );
}

// ---------- materials ----------

const CHECK_ICON: Record<string, string> = {
  ok: "✓",
  warn: "⚠",
  bad: "⚠",
  neutral: "",
};
const OVER = /^Kit is about (.+?) the design\. Check the kit\.$/;

function MaterialsSection({
  mats,
  bomError,
  hasBom,
  sim,
  defaultOpen,
  onPart,
}: {
  mats: Materials;
  bomError: string | null;
  hasBom: boolean;
  sim: boolean;
  defaultOpen: boolean;
  onPart(id: string): void;
}) {
  const anyKit = mats.rows.some((r) => r.kitM !== null);
  const anyPulled = mats.rows.some((r) => r.pulledM > 0);
  const recordedOnly = mats.rows.every((r) => r.kitM === null);
  // Lines with far more kit than design: one badge, each row keeps only its ratio (R3 P2 12).
  const over = mats.rows.filter((m) => m.check.tone === "warn" && OVER.test(m.check.text));
  const checkText = (t: string) => t.replace(OVER, "About $1 the design");
  const badges = (
    <>
      {mats.simulated && !sim && <Sim compact />}
      {over.length > 0 && (
        <Badge tone="warn" count={over.length} tip="Lines where the kit holds far more cable than the design. Check the kit.">
          over design
        </Badge>
      )}
      {!over.length && mats.pending > 0 && (
        <Badge count={mats.pending} tip="Electrical design picks each cable's type and gauge. Until then the kit and runs carry lengths and classes only.">
          not chosen
        </Badge>
      )}
    </>
  );
  return (
    <Section id="materials" title="Materials" count={mats.rows.length || undefined} badges={badges} defaultOpen={defaultOpen} persistKey={defaultOpen ? undefined : "deploy.connections.materials"}>
      {bomError && <ErrorLine>Couldn't read the site kit; showing the runs' own lengths</ErrorLine>}
      {mats.rows.length === 0 ? (
        <Empty>{hasBom ? "No cable in the site kit or the runs yet" : "No site kit yet"}</Empty>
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
                <td title={[m.partNumber, m.partId ? null : CABLE_PENDING].filter(Boolean).join(" · ") || undefined}>
                  {m.partId ? (
                    <button type="button" className="h-row-link-main wr-link" onClick={() => onPart(m.partId!)}>
                      {m.name}
                    </button>
                  ) : (
                    m.name
                  )}
                </td>
                {anyKit && (
                  <td className="num" data-label="In kit">
                    {m.kitM === null ? <span className="muted">Not in kit</span> : metres(m.kitM)}
                  </td>
                )}
                <td className="num" data-label={recordedOnly ? "Run length" : "Designed"}>
                  {m.designedRuns ? (
                    <>
                      {metres(m.designedM)} <span className="muted">({m.designedRuns})</span>
                    </>
                  ) : (
                    <span className="muted">None</span>
                  )}
                </td>
                <td className="num" data-label="Pulled">
                  {m.pulledM > 0 ? metres(m.pulledM) : anyPulled ? "0 m" : <span className="muted">None yet</span>}
                </td>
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
      {mats.slots && (
        <p className="wr-quiet">
          {mats.slots.installed} of {mats.slots.planned} units installed
          {mats.slots.mismatched ? ` · ${mats.slots.mismatched} not the kit's part` : ""}
        </p>
      )}
    </Section>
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
  const expanded = useMemo(() => ids(p.open), [p.open]);
  const bundled = useMemo(() => layout(all, fls), [all, fls]);
  if (!worthDrawing(bundled)) return null;
  return (
    <Section id="diagram" title="Diagram" className="wr-graph-card" defaultOpen={false} persistKey="deploy.connections.diagram">
      <DiagramBox rows={rows} fls={fls} expanded={expanded} plane={plane} params={p} selected={selected} setParams={setParams} onPlane={onPlane} onUnit={onUnit} />
    </Section>
  );
}

/** The drawing itself: mounted only while the Diagram section is open, so its layout costs nothing closed. */
function DiagramBox({ rows, fls, expanded, plane, params: p, selected, setParams, onPlane, onUnit }: Omit<DiagramSectionProps, "all"> & { expanded: Set<string> }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const graph = useMemo(() => layout(rows, fls, expanded, { width: width || undefined }), [rows, fls, expanded, width]);
  return (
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
    setTip({
      edge,
      x: x > b.width - 340 ? Math.max(4, x - 334) : x + 14,
      y: y > b.height - 90 ? y - 82 : y + 12,
    });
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
      {anyOpen && (
        <div className="wr-graph-head">
          <button type="button" className="btn ghost sm" onClick={onCollapse}>
            Fold all
          </button>
        </div>
      )}
      <div className="wr-graph-frame" ref={wrap} onMouseLeave={() => (setTip(null), setNode(null))}>
        <div className="wr-graph">
          <svg
            width="100%"
            viewBox={`0 0 ${graph.width} ${graph.height}`}
            style={{ maxWidth: graph.width }}
            role="group"
            aria-label={`Wiring diagram: ${rows.length} runs between ${graph.nodes.length} places. The runs list above has them all.`}
          >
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
          {endWords(one.from, null)} → {endWords(one.to, null)} · {STATUS_WORD[one.status] ?? statusWord("cable_connection", one.status).label}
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
          <button
            key={cls}
            type="button"
            className="wr-legend-item"
            data-cls={cls}
            aria-pressed={on}
            onClick={() => onPlane(on ? "all" : pl)}
            title={on ? "Show all planes" : `Show the ${PLANES.find((x) => x.id === pl)?.label.toLowerCase() ?? ""} plane only`}
          >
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
