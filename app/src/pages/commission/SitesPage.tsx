// Deployment › Sites: each site's build-out (Planned → Building → Commissioning → Operating, the strip)
// and the P3 units at each, grouped by site (collapsed; the header carries the status mix). One row per
// unit (./sitesModel.ts): its current provisioning, earlier attempts in the row's expand. Online, not online
// yet and to commission are the fleet's facts (omega/fleet), so Sites and the Deployment dashboard agree.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, BookOpen, Download, ExternalLink, MapPin, MapPinned, Printer, RotateCcw, ScanQrCode, SlidersHorizontal } from "lucide-react";
import { isDesktop } from "../../omega";
import { caps } from "../../omega/platform";
import { asConnectError, type ConnectError } from "../../omega/connect";
import { COMMISSIONING_TYPES, followTypes } from "../../omega/data/follow";
import { useUnitIndex } from "../../omega/data/operating";
import { useFleet } from "../../omega/fleet";
import { hasOmegastarKey } from "../../omega/settings";
import type { PageRef } from "../../omega/types";
import { useSettings } from "../../shell/agent/store";
import { openOutside } from "../../shell/external";
import { Badge, ErrorLine, FlowPage, Group, KpiTiles, Lifetime, PageHeader, Row, StageStrip, StatusBadge, type Tone } from "../../ui/flow";
import { Code, LivePill, MenuButton, MoreDetails, noteText, scenarioName, statusWord, When, type MenuItemDef } from "../../ui/human";
import type { PageProps } from "../types";
import type { ProvisioningRow, Site } from "./contract";
import { CommissionGuide } from "./Guide";
import { usePersonName, WEB_APP } from "./RunView";
import { liveTransport, viaRelay } from "./runtime";
import { labelSvg, loadAllProvisionings, loadProvisionings, loadSites } from "./sitesData";
import {
  askFleet, countUnits, filterFor, isSimSite, lagging, matches, selectionOf, SITE_STAGES, siteMix, siteStageOf, siteSummaries, unitsOf, unscannedAt, unscannedRows,
  type Bucket, type Filter, type SiteSummary, type UnitRow,
} from "./sitesModel";
import { builtOn, checklistWords, problemOf, siteName, slotName, unitName } from "./words";
import { useSerialNos } from "../deploy/useSerialNos";
import { useColumns } from "../../platform/layout/hooks";
import { SectionList } from "../../platform/sections/SectionList";
import "./commission.css";
import "./sites.css";

const EMS_CONSOLE = "https://cloud-ems.dev.example.internal/site-console";
const PAST_MAX = 40;
const PAGE = "page:deploy.sites";
/** A unit row's fields: the layout may hide its status, slot or action (a row always names its unit). */
const FIELDS_AT = `${PAGE}/section:table`;
const FIELDS = [{ id: "unit" }, { id: "status" }, { id: "where" }, { id: "action" }] as const;
const mapUrl = (lat: number, lon: number) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=18/${lat}/${lon}`;

const stageLabel = (k: string) => SITE_STAGES.find((s) => s.key === k)?.label ?? statusWord("site", k).label;

const FILTER_WORDS: Record<Filter, string> = { all: "All units", todo: "To commission", planned: "Planned here", failed: "Failed", waiting: "Not online yet", online: "Online" };

/** A list error in one line; a plain browser can't reach Omegastar at all: say so and offer the web app. */
function LoadProblem({ error, what, onRetry }: { error: ConnectError; what: string; onRetry(): void }) {
  if (error.code === "needs_desktop") {
    const p = problemOf("resolve", error);
    return (
      <div className="f-error st-error" role="alert" title={p.fix}>
        <AlertTriangle size={14} aria-hidden className="f-error-icon" />
        <span className="f-error-text">{p.title}</span>
        <button type="button" className="btn" onClick={() => openOutside(WEB_APP)}>
          Open the web app ↗
        </button>
        <button type="button" className="btn f-error-retry" onClick={onRetry}>
          Retry
        </button>
      </div>
    );
  }
  return <ErrorLine error={error} what={what} onRetry={onRetry} />;
}

/** One site's joined rows (serials, slot codes), asked only while its group is open. */
function useSiteRows(siteId: string, reloads: number, conn: string) {
  const [rows, setRows] = useState<ProvisioningRow[] | null>(null);
  const [error, setError] = useState<ConnectError | null>(null);
  useEffect(() => {
    let alive = true;
    loadProvisionings(liveTransport, siteId).then(
      (r) => alive && (setRows(r), setError(null)),
      (e) => alive && setError(asConnectError(e)),
    );
    return () => {
      alive = false;
    };
  }, [siteId, reloads, conn]);
  return { rows, error };
}

export default function SitesPage({ tab, setParams, setTitle, open, visible }: PageProps) {
  const [settings] = useSettings();
  const t = liveTransport;
  const conn = `${settings?.omegastar.url ?? ""}|${hasOmegastarKey(settings)}`;
  const p = tab.page.params ?? {};
  const [sites, setSites] = useState<Site[] | null>(null);
  const [all, setAll] = useState<ProvisioningRow[] | null>(null);
  const [error, setError] = useState<ConnectError | null>(null);
  const [loading, setLoading] = useState(false);
  const [at, setAt] = useState<number | null>(null);
  const [reloads, setReloads] = useState(0);
  const [guide, setGuide] = useState(false);
  const reload = useCallback(() => setReloads((n) => n + 1), []);

  // Units change when one is scanned or enrolled: follow Omegastar while the tab is on screen.
  useEffect(() => (visible ? followTypes(COMMISSIONING_TYPES, reload) : undefined), [visible, reload]);
  const seen = useRef(false);
  useEffect(() => {
    if (visible && seen.current) reload();
    seen.current = true;
  }, [visible, reload]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([loadSites(t), loadAllProvisionings(t)]).then(
      ([s, r]) => alive && (setSites(s), setAll(r), setError(null), setAt(Date.now()), setLoading(false)),
      (e) => alive && (setError(asConnectError(e)), setSites((cur) => cur ?? []), setLoading(false)),
    );
    return () => {
      alive = false;
    };
  }, [t, reloads, conn]);

  // Online, not online yet and to commission are the fleet's facts about the unit, at the site it is
  // installed at (omega/fleet): the dashboard's numbers. Until the fleet has loaded, the rows say it alone.
  const fleet = useFleet();
  const known = fleet.facts.length > 0;
  const { isOnline, stepOf } = useMemo(() => askFleet(fleet.bySerial), [fleet]);
  const sums = useMemo(() => siteSummaries(all ?? [], isOnline, known ? fleet.bySite : undefined, known ? stepOf : undefined), [all, isOnline, stepOf, known, fleet]);
  // Every site's units from the one unjoined list (an open site swaps in its joined rows).
  const unitsBySite = useMemo(() => {
    const by = new Map<string, ProvisioningRow[]>();
    for (const r of all ?? []) if (r.siteId) by.set(r.siteId, [...(by.get(r.siteId) ?? []), r]);
    return new Map([...by].map(([id, rows]) => [id, unitsOf(rows, isOnline, known ? stepOf : undefined)]));
  }, [all, isOnline, stepOf, known]);
  const allUnits = useMemo(() => [...unitsBySite.values()].flat(), [unitsBySite]);
  const counts = countUnits(allUnits);
  const { siteStage, filter: chosen } = selectionOf({ stage: p.stage, status: p.status }, counts);
  // A link that names a unit (and no status) shows it even when the filter would hide it.
  const { filter, unit: linked } = filterFor(p.status || (chosen !== "all" ? chosen : "all"), counts, allUnits, p.unit ?? "");
  const linkedSite = linked?.current.siteId ?? null;
  const past = p.past === "1";
  const mixed = counts.sim > 0 && counts.sim < counts.all;
  const hideSim = mixed && (p.sim === "hide" || p.units === "real");

  const stageOf = useCallback((s: Site) => siteStageOf(s.status, fleet.bySite.get(s.id)), [fleet]);
  const live = useMemo(() => (sites ?? []).filter((s) => s.status !== "decommissioned"), [sites]);
  const behind = live.filter((s) => lagging(s.status, stageOf(s))).length;
  const keep = (u: UnitRow) => u === linked || ((matches(u, filter) || (past && u.bucket === "past")) && !(hideSim && u.sim));
  // Installed units with no scan here have no provisioning row: the fleet's step is their bucket.
  const keepBucket = (bucket: Bucket, sim: boolean) => matches({ bucket } as UnitRow, filter) && !(hideSim && sim);
  const serialNos = useSerialNos();
  const fieldList = useColumns(FIELDS_AT, FIELDS);
  const fields = useMemo(() => new Set<string>(fieldList.map((f) => f.id)), [fieldList]);
  const shownSites = useMemo(
    () =>
      [...(sites ?? [])]
        .filter((s) => !siteStage || stageOf(s) === siteStage)
        .filter((s) => filter === "all" || s.id === linkedSite || (unitsBySite.get(s.id) ?? []).some(keep))
        .sort((a, b) => (sums.get(b.id)?.units ?? 0) - (sums.get(a.id)?.units ?? 0) || a.name.localeCompare(b.name)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sites, siteStage, stageOf, filter, linkedSite, unitsBySite, sums, past, hideSim],
  );

  // Open groups: the linked site, sites with a failed unit; then whatever the person opens.
  const focus = p.site || linkedSite || "";
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const isOpen = (id: string) => opened[id] ?? (id === focus || (sums.get(id)?.failed ?? 0) > 0 || shownSites.length === 1);
  useEffect(() => {
    if (focus) setOpened((o) => ({ ...o, [focus]: true }));
  }, [focus]);

  const site = focus ? (sites?.find((s) => s.id === focus) ?? null) : null;
  const titleName = site ? siteName(site.name, site.code) : "";
  useEffect(() => {
    setTitle(titleName ? `Sites · ${titleName}` : "Sites");
  }, [titleName, setTitle]);

  const simSites = live.filter((s) => isSimSite(s, sums.get(s.id))).length;
  const allSim = !!live.length && simSites === live.length;
  const fc = { installed: 0, online: 0, waiting: 0, todo: 0 };
  for (const s of sums.values()) (fc.installed += s.installed), (fc.online += s.online), (fc.waiting += s.waiting), (fc.todo += s.todo);
  const setFilter = (f: Filter) => setParams({ status: f === "all" ? "" : f, stage: siteStage ?? "", unit: "" });

  const stages = SITE_STAGES.map((st) => {
    const at = live.filter((s) => stageOf(s) === st.key);
    const lag = at.filter((s) => lagging(s.status, st.key)).length;
    return { key: st.key, label: st.label, count: at.length, hint: st.hint, attention: lag || undefined, attentionLabel: "behind" };
  });

  const filterMenu: MenuItemDef[] = [
    ...(["all", "todo", "planned", "failed", "waiting", "online"] as Filter[]).map((f) => ({
      key: f,
      label: FILTER_WORDS[f],
      hint: String(f === "all" ? counts.all : f === "todo" ? counts.todo + counts.failed : counts[f]),
      checked: filter === f,
      onSelect: () => setFilter(f),
    })),
    ...(counts.past > 0 ? [{ key: "past", label: past ? "Hide past attempts" : `Show past attempts (${counts.past})`, separator: true, onSelect: () => setParams({ past: past ? "" : "1" }) }] : []),
    ...(mixed ? [{ key: "sim", label: hideSim ? "Show simulated units" : "Hide simulated units", separator: counts.past === 0, onSelect: () => setParams({ sim: hideSim ? "" : "hide", units: "", unit: "" }) }] : []),
  ];

  const commission = (r: ProvisioningRow) => r.qr && open({ kind: "deploy.commission", params: { qr: r.qr } });

  return (
    <div className="cm-root">
      <FlowPage className="cm st">
        <PageHeader
          title="Sites"
          icon={<MapPinned size={18} aria-hidden />}
          sim={allSim}
          badges={
            behind > 0 ? (
              <Badge tone="warn" tip="These sites' records lag their units (units online at a site still marked Planned). Update the site's stage.">
                {behind} behind
              </Badge>
            ) : (
              <LivePill at={at} loading={loading} error={error} onRefresh={reload} />
            )
          }
          actions={
            <button type="button" className="btn" onClick={() => setGuide(true)}>
              <BookOpen /> Guide
            </button>
          }
          tip="Each site's build-out and the P3 units planned or installed there. A site's stage follows its units; open a site for its units and labels."
        />

        {error && <LoadProblem error={error} what="the sites" onRetry={reload} />}

        {sites === null ? (
          <div className="st-skels" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="cm-skel" aria-hidden />
            ))}
          </div>
        ) : live.length === 0 && !error ? (
          <ErrorLine>No sites yet</ErrorLine>
        ) : live.length > 0 ? (
          <>
            <StageStrip
              stages={stages}
              value={siteStage}
              onSelect={(k) => setParams({ stage: k ?? "", unit: "" })}
              label="Site stages"
              noun="site"
              tools={
                <MenuButton
                  label={`Show: ${FILTER_WORDS[filter]}`}
                  button={
                    <>
                      <SlidersHorizontal size={14} aria-hidden /> {FILTER_WORDS[filter]}
                    </>
                  }
                  buttonClass={`btn ghost st-filter${filter !== "all" ? " on" : ""}`}
                  align="end"
                  items={filterMenu}
                />
              }
            />
            {counts.all > 0 && (
              <KpiTiles
                label="Units"
                items={[
                  { key: "installed", label: "Installed", value: fc.installed, hint: "P3 units installed at a site now", onClick: () => setFilter("all") },
                  { key: "online", label: "Online", value: fc.online, hint: "The site EMS reads them now", onClick: () => setFilter("online") },
                  { key: "waiting", label: "Not online yet", value: fc.waiting, hint: "Commissioned or enrolled; the site EMS isn't reading them yet", onClick: () => setFilter("waiting") },
                  { key: "todo", label: "To commission", value: fc.todo + counts.failed, tone: counts.failed ? "bad" : "neutral", hint: "Installed, not commissioned yet; failed tries included", onClick: () => setFilter("todo") },
                ]}
              />
            )}
            <SectionList
              address={PAGE}
              render={{
                table: () => (
                  <div className="f-glist st-sites" role="region" aria-label="Sites and their units">
                    {shownSites.length === 0 ? (
                      <div className="f-empty" role="status">
                        No sites {siteStage ? `at ${SITE_STAGES.find((s) => s.key === siteStage)?.label.toLowerCase()}` : ""}
                        {filter !== "all" ? ` with units ${FILTER_WORDS[filter].toLowerCase()}` : ""}
                      </div>
                    ) : (
                      shownSites.map((s) => {
                        const sum = sums.get(s.id);
                        const stage = stageOf(s);
                        const lag = lagging(s.status, stage);
                        return (
                          <Group
                            key={s.id}
                            label={siteName(s.name, s.code)}
                            badge={!allSim && isSimSite(s, sum) ? <Badge tone="sim" plain dot={false}>Sim</Badge> : undefined}
                            count={sum?.units ?? 0}
                            mix={siteMix(sum)}
                            fact={lag ? <Badge tone="warn" plain tip={`The site's record says ${statusWord("site", s.status).label}; its units say ${stageLabel(stage)}.`}>Still marked {stageLabel(s.status)}</Badge> : <StatusBadge entity="site" value={stage} label={stageLabel(stage)} plain />}
                            attention={(sum?.failed ?? 0) > 0}
                            open={isOpen(s.id)}
                            onOpenChange={(v) => setOpened((o) => ({ ...o, [s.id]: v }))}
                            className="st-site"
                          >
                            <SiteBody
                              site={s}
                              stage={stage}
                              sum={sum}
                              fields={fields}
                              fallback={unitsBySite.get(s.id) ?? []}
                              keep={keep}
                              keepBucket={keepBucket}
                              serialNos={serialNos}
                              mixed={mixed}
                              reloads={reloads}
                              conn={conn}
                              openId={linked ? linked.current.id : (p.unit ?? "")}
                              onToggle={(id, on) => setParams({ unit: on ? id : "", site: s.id })}
                              onCommission={commission}
                              onOpen={(page) => open(page)}
                              isOnline={isOnline}
                              stepOf={known ? stepOf : undefined}
                              fleetSite={fleet.bySite.get(s.id)}
                            />
                          </Group>
                        );
                      })
                    )}
                  </div>
                ),
              }}
            />
          </>
        ) : null}
      </FlowPage>
      {guide && <CommissionGuide relay={!isDesktop || viaRelay(settings)} desktop={isDesktop && caps.directSiteEms} onClose={() => setGuide(false)} />}
    </div>
  );
}

// ---------- one site (an open group) ----------

interface SiteBodyProps {
  site: Site;
  stage: string;
  sum: SiteSummary | undefined;
  /** The row fields the layout shows (`unit` always). */
  fields: ReadonlySet<string>;
  /** Units from the unjoined list, until this site's own rows answer. */
  fallback: UnitRow[];
  keep(u: UnitRow): boolean;
  keepBucket(bucket: Bucket, sim: boolean): boolean;
  /** Serial id → serial number, to name installed units that were never scanned here. */
  serialNos: ReadonlyMap<string, string>;
  mixed: boolean;
  reloads: number;
  conn: string;
  openId: string;
  onToggle(id: string, open: boolean): void;
  onCommission(r: ProvisioningRow): void;
  onOpen(page: PageRef): void;
  isOnline(r: ProvisioningRow): boolean;
  stepOf?: Parameters<typeof unitsOf>[2];
  fleetSite: Parameters<typeof unscannedAt>[1];
}

function SiteBody({ site, stage, sum, fields, fallback, keep, keepBucket, serialNos, mixed, reloads, conn, openId, onToggle, onCommission, onOpen, isOnline, stepOf, fleetSite }: SiteBodyProps) {
  const own = useSiteRows(site.id, reloads, conn);
  const units = useMemo(() => (own.rows ? unitsOf(own.rows, isOnline, stepOf) : fallback), [own.rows, fallback, isOnline, stepOf]);
  const shown = units.filter(keep);
  const extra = unscannedRows(unscannedAt(units, fleetSite), serialNos).filter((x) => keepBucket(x.bucket, x.sim));
  // Every row the same ("6 not online yet"): the group's mix says it once, the rows don't repeat it (§1.4).
  const words = new Set([...shown.map((u) => unitWord(u).label), ...extra.map((x) => FACT_WORDS[x.bucket].label)]);
  const same = shown.length + extra.length > 1 && words.size === 1;
  const life = SITE_STAGES.map((s) => ({ key: s.key, label: s.label, hint: s.hint }));
  return (
    <div className="st-body">
      <div className="st-site-head">
        <Lifetime stages={life} current={SITE_STAGES.some((s) => s.key === stage) ? stage : null} label={`Build-out of ${siteName(site.name, site.code)}`} className="st-life" />
        <div className="st-site-acts">
          <button type="button" className="btn ghost" onClick={() => onOpen({ kind: "os.entity", params: { type: "site", id: site.id } })} title={site.address || site.code}>
            <MapPin /> Open site
          </button>
          {site.ems_site_id && (
            <button type="button" className="btn ghost" onClick={() => openOutside(`${EMS_CONSOLE}/${encodeURIComponent(site.ems_site_id!)}/`)} title={`Site EMS id ${site.ems_site_id}`}>
              <ExternalLink /> Cloud EMS ↗
            </button>
          )}
        </div>
      </div>
      {own.error && !own.rows && fallback.length === 0 ? (
        <ErrorLine error={own.error} what="this site's units" />
      ) : shown.length === 0 && extra.length === 0 ? (
        <div className="f-empty" role="status">
          {units.length === 0 && !sum?.unscanned ? "No units planned here yet" : "No units match"}
        </div>
      ) : (
        <ul className="f-rows st-units" aria-label={`Units at ${siteName(site.name, site.code)}`}>
          {shown.map((u) => {
            const r = u.current;
            const isOpen = openId === r.id;
            return (
              <li key={u.key} className={isOpen ? "st-unit is-open" : "st-unit"}>
                <Row
                  title={unitName(r.serial)}
                  sim={u.sim && mixed}
                  badge={same || !fields.has("status") ? undefined : <UnitBadge u={u} />}
                  fact={fields.has("where") ? (slotName(r.slot) ?? (r.lastScan?.at ? <When ts={r.lastScan.at} sim={!!r.scenario} /> : null)) : null}
                  hint={[r.serial, slotName(r.slot)].filter(Boolean).join(" · ")}
                  selected={isOpen}
                  onOpen={() => onToggle(r.id, !isOpen)}
                  actions={fields.has("action") ? <RowAction u={u} onCommission={onCommission} /> : undefined}
                />
                {isOpen && <UnitPanel u={u} onCommission={onCommission} onOpen={onOpen} />}
              </li>
            );
          })}
          {extra.map((x) => (
            <li key={x.f.serialId} className="st-unit">
              <Row
                title={x.name}
                sim={x.sim && mixed}
                badge={same || !fields.has("status") ? undefined : <FactBadge bucket={x.bucket} />}
                hint={[x.serialNo, "Installed without a commissioning scan here"].filter(Boolean).join(" · ")}
                onOpen={() => onOpen(x.serialNo ? { kind: "deploy.unit", params: { serial: x.serialNo } } : { kind: "os.entity", params: { type: "serial", id: x.f.serialId } })}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const FACT_WORDS: Record<Bucket, { label: string; tone: Tone; tip: string }> = {
  online: { label: "Online", tone: "good", tip: "Installed and online: the site EMS reads it." },
  waiting: { label: "Not online yet", tone: "info", tip: "Commissioned; the site EMS isn't reading it yet." },
  todo: { label: "To commission", tone: "warn", tip: "Installed here; its label hasn't been scanned yet." },
  planned: { label: "Planned", tone: "neutral", tip: "" },
  failed: { label: "Failed", tone: "bad", tip: "" },
  past: { label: "Past attempt", tone: "neutral", tip: "" },
};

function FactBadge({ bucket }: { bucket: Bucket }) {
  const w = FACT_WORDS[bucket];
  return (
    <Badge tone={w.tone} plain tip={w.tip}>
      {w.label}
    </Badge>
  );
}

// ---------- units ----------

function unitWord(u: UnitRow): { label: string; tone: Tone; tip: string } {
  const r = u.current;
  if (u.bucket === "past") return { label: "Past attempt", tone: "neutral", tip: "Only past attempts: this unit isn't planned here any more." };
  if (u.online) return { label: "Online", tone: "good", tip: "Commissioned and online: the site EMS reads it." };
  if (u.bucket === "waiting")
    return {
      label: "Not online yet",
      tone: "info",
      tip: r.status === "enrolled" ? "Enrolled in the site EMS; the EMS isn't reading it yet." : "Commissioned here, but no longer enrolled: scan it again to enroll it.",
    };
  if (u.bucket === "planned") return { label: "Planned", tone: "neutral", tip: "Planned for this site; not installed yet. Commission it once it's in its slot." };
  if (u.bucket === "failed") return { label: "Failed", tone: "bad", tip: "The last try stopped before it was added to the site. Scan it again." };
  if (r.status === "scanned") return { label: "Scanned", tone: "info", tip: "Scanned; the site hasn't added it yet. Scan it again if it stays here." };
  return { label: "To commission", tone: "warn", tip: "Installed here; its label hasn't been scanned yet." };
}

function UnitBadge({ u }: { u: UnitRow }) {
  const w = unitWord(u);
  return (
    <Badge tone={w.tone} plain tip={w.tip}>
      {w.label}
    </Badge>
  );
}

/** The one action a row offers, by where the unit stands (#20). */
function RowAction({ u, onCommission }: { u: UnitRow; onCommission(r: ProvisioningRow): void }) {
  const r = u.current;
  const name = unitName(r.serial);
  if ((u.bucket === "todo" || u.bucket === "planned") && r.qr)
    return (
      <button type="button" className="btn ghost st-act" onClick={() => onCommission(r)} aria-label={`Commission ${name}`}>
        <ScanQrCode /> Commission
      </button>
    );
  if (u.bucket === "failed" && r.qr)
    return (
      <button type="button" className="btn ghost st-act" onClick={() => onCommission(r)} aria-label={`Try ${name} again`}>
        <RotateCcw /> Try again
      </button>
    );
  return null;
}

function PastRow({ r }: { r: ProvisioningRow }) {
  return (
    <span className="st-past-text">
      Planned <When ts={r.createdAt} />
      {r.lastScan?.at && (
        <>
          {" "}
          · scanned <When ts={r.lastScan.at} />
        </>
      )}
      {r.status !== "retired" && ` · ${statusWord("provisioning", r.status).label}`}
    </span>
  );
}

// ---------- one unit (a row's expand) ----------

function UnitPanel({ u, onCommission, onOpen }: { u: UnitRow; onCommission(r: ProvisioningRow): void; onOpen(page: PageRef): void }) {
  const r = u.current;
  const who = usePersonName();
  const index = useUnitIndex();
  const cx = r.serialId ? index.of(r.serialId).commissioning : null;
  const checks = checklistWords(cx?.checklist ?? []);
  const name = unitName(r.serial);
  const scan = r.lastScan;
  const lastError = r.lastError ? problemOf("enroll", { status: 0, code: "error", message: r.lastError, hint: "" }) : null;
  const primary =
    u.bucket === "todo" || u.bucket === "planned" || u.bucket === "failed" ? (
      <button className="btn primary" disabled={!r.qr} onClick={() => onCommission(r)}>
        {u.bucket === "failed" ? <RotateCcw /> : <ScanQrCode />} {u.bucket === "failed" ? "Try again" : `Commission ${name}`}
      </button>
    ) : null;
  return (
    <div className="st-detail">
      <LabelBox row={r} />
      <div className="st-detail-main">
        {r.lastError && (
          <p className="st-last-error">
            <AlertTriangle size={14} aria-hidden /> Last attempt failed: {lastError && lastError.title !== "Something went wrong" ? lastError.title : r.lastError}
          </p>
        )}
        <dl className="st-facts">
          <div>
            <dt>Slot</dt>
            <dd>{slotName(r.slot) ?? "Not set"}</dd>
          </div>
          <div>
            <dt>Last scanned</dt>
            <dd>
              {scan?.at ? (
                <>
                  <When ts={scan.at} sim={!!r.scenario} />
                  {scan.operator && ` by ${who(scan.operator)}`}
                </>
              ) : (
                "Not yet"
              )}
            </dd>
          </div>
          <div>
            <dt>Location</dt>
            <dd>
              {scan && scan.lat !== null && scan.lon !== null ? (
                <button type="button" className="cm-link st-map" onClick={() => openOutside(mapUrl(scan.lat!, scan.lon!))}>
                  <MapPin size={13} aria-hidden /> Recorded{scan.accuracy !== null ? ` (±${Math.round(scan.accuracy)}\u00a0m)` : ""} ↗
                </button>
              ) : (
                <span className="muted">Not recorded</span>
              )}
            </dd>
          </div>
          <div>
            <dt>Built</dt>
            <dd>{r.manufacturedOn ? builtOn(r.manufacturedOn) : <span className="muted">Unknown</span>}</dd>
          </div>
        </dl>
        {checks.length > 0 && (
          <ul className="cm-checks st-checks" aria-label="Commissioning checklist">
            {checks.map((c) => (
              <li key={c.code} data-tone={c.tone} title={`${c.name}: ${c.label}`}>
                {c.status === "pass" ? (
                  <span className="st-tick" aria-hidden>
                    ✓
                  </span>
                ) : (
                  <span className="cm-check-open" aria-hidden />
                )}
                <span>{c.name}</span>
                {c.status !== "pass" && <span className="cm-check-st">{c.label}</span>}
              </li>
            ))}
          </ul>
        )}
        <div className="st-detail-acts">
          {primary}
          {r.serial !== "—" && (
            <button className={`btn${primary ? "" : " primary"}`} onClick={() => onOpen({ kind: "deploy.unit", params: { serial: r.serial } })}>
              Open unit
            </button>
          )}
          {cx && (
            <button className="btn" onClick={() => onOpen({ kind: "os.entity", params: { type: "commissioning", id: cx.id } })}>
              Checklist
            </button>
          )}
          {(u.bucket === "online" || u.bucket === "waiting") && r.qr && (
            <button className="btn ghost" onClick={() => onCommission(r)}>
              <ScanQrCode /> Scan again
            </button>
          )}
        </div>
        {u.past.length > 0 && (
          <MoreDetails label={u.past.length === 1 ? "1 earlier attempt" : `${u.past.length} earlier attempts`}>
            <ul className="st-past-list">
              {u.past.slice(0, PAST_MAX).map((x) => (
                <li key={x.id}>
                  <PastRow r={x} />
                </li>
              ))}
              {u.past.length > PAST_MAX && <li className="muted">and {u.past.length - PAST_MAX} older</li>}
            </ul>
          </MoreDetails>
        )}
        <MoreDetails>
          <dl className="cm-ids">
            {(
              [
                ["Serial", r.serial],
                ["Controller address", r.host ? `${r.host}:${r.port ?? "—"} (${r.protocol === "opcua" ? "OPC UA" : r.protocol})` : null],
                ["Controller integration version", r.contract],
                ["EMS module number", r.moduleId === null ? null : String(r.moduleId)],
                ["Site EMS system identifier", r.emsSystemId],
                ["Hardware version", r.hw],
                ["Simulation", r.scenario ? scenarioName(r.scenario) : null],
                ["Provisioning record", r.id],
                ["Label code", r.qr],
                ["Scanned with", r.device ?? null],
              ] as [string, string | null][]
            )
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{k === "Simulation" || k === "Scanned with" ? v : <Code value={v!} wrap />}</dd>
                </div>
              ))}
            {r.scanNote && (
              <div>
                <dt>Scan note</dt>
                <dd>{noteText(r.scanNote).text || r.scanNote}</dd>
              </div>
            )}
          </dl>
        </MoreDetails>
      </div>
    </div>
  );
}

/** The printable label: Omegastar's qr.svg, else drawn here from the serial. */
function LabelBox({ row }: { row: ProvisioningRow }) {
  const [label, setLabel] = useState<{ svg: string; source: string } | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    setLabel(undefined);
    labelSvg(liveTransport, row).then(
      (l) => alive && setLabel(l),
      () => alive && setLabel(null),
    );
    return () => {
      alive = false;
    };
  }, [row]);
  const name = unitName(row.serial);
  const src = label ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(label.svg)}` : "";
  const print = () => {
    if (!label) return;
    const f = document.createElement("iframe");
    f.style.cssText = "position:fixed;width:0;height:0;border:0;opacity:0";
    document.body.appendChild(f);
    const d = f.contentDocument!;
    d.open();
    d.write(`<!doctype html><title>${name} label</title><style>@page{margin:10mm}body{margin:0;display:grid;place-items:center}svg{width:60mm;height:auto}</style>${label.svg}`);
    d.close();
    setTimeout(() => {
      f.contentWindow?.print();
      setTimeout(() => f.remove(), 1000);
    }, 50);
  };
  return (
    <figure className="st-label">
      {label === undefined ? (
        <span className="st-label-wait" aria-label="Loading the label" />
      ) : label ? (
        <>
          <img src={src} alt={`Label for ${name}`} title={label.source === "omegastar" ? "Printable label" : "Label drawn from the serial"} />
          <figcaption>
            <span className="st-label-acts">
              <button type="button" className="btn ghost" onClick={print}>
                <Printer /> Print
              </button>
              <a className="btn ghost" href={src} download={`${row.serial}-label.svg`}>
                <Download /> Download
              </a>
            </span>
          </figcaption>
        </>
      ) : (
        <span className="muted st-label-none" title="The unit's hardware version and build date are missing in Omega Star.">
          No label yet
        </span>
      )}
    </figure>
  );
}
