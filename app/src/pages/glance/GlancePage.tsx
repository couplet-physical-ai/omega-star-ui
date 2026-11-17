// Home (exodyne.glance): where every P3 is in its life and which space needs someone. The P3 life as a
// strip (a stage opens its units, grouped by site or run), four numbers, what needs someone (grouped,
// worst first), the spaces, and a folded list of where the data comes from. Pure logic: ./home.ts.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Gauge } from "lucide-react";
import { currentCatalog, omega } from "../../omega";
import { landingKind } from "../../omega/ops";
import { asConnectError, reachableEmsSites, type ConnectError } from "../../omega/connect";
import { useMirrorMeta, useOsStatus, useTable } from "../../omega/data";
import { COMMISSIONING_TYPES, followTypes } from "../../omega/data/follow";
import { omegastarReady } from "../../omega/osRest";
import { isHiddenKind } from "../../omega/platform";
import type { PageRef } from "../../omega/types";
import { useSettings } from "../../shell/agent/store";
import { navLabel, navSpaceOf, navTabs } from "../../shell/nav";
import { openAccountSettings } from "../../shell/osFormat";
import { dataCall } from "../../ui/dataCall";
import {
  Badge, DeeperLinks, Empty, ErrorLine, FlowPage, GroupedList, KpiTiles, PageHeader, Panel, Section, StageStrip, StatusBadge, stageParam,
  type DeeperLink, type GroupDef,
} from "../../ui/flow";
import { LivePill } from "../../ui/human";
import { useLayout } from "../../platform/layout/hooks";
import type { LayoutNode } from "../../platform/layout/types";
import { columnsBand, SectionList, titleOf } from "../../platform/sections";
import { emsSiteName, unitName } from "../home/words";
import { emsCall, siteLive, type SiteLive } from "../unit/data";
import type { PageProps } from "../types";
import { MY_ZIP, ZipGlanceLine } from "../zip/integrations";
import { feedStats, loadGlance, omegastarCall, STAGES, units, unreachableLinks, type GlanceSnapshot, type GlanceUnits } from "./data";
import {
  homeAttention, homeFacts, homeKpis, homeStrip, NO_MIRROR, sourceRows, SPACE_BLURB, spaceBadges, stageGroups, stageOf, stagePage,
  type BadgeSpec, type Freshness, type HomeMirror, type SpaceId,
} from "./home";
import "./glance.css";

const TIP = "Every P3 unit from parts to running, and what needs someone in each space.";
const openSettings = (section = "connections") => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section } }));

/** A nav page in the space whose navigation lists it, reusing its tab (with `params`, e.g. a stage). */
async function goTo(page: PageRef, spaceId?: string) {
  const s = await omega.session();
  const sid = spaceId ?? navSpaceOf(page.kind, s.activeSpace) ?? s.activeSpace;
  const sp = s.spaces.find((x) => x.id === sid);
  const tab = sp ? navTabs(s, sp).get(page.kind) : undefined;
  if (!tab) return omega.call("tab_open", { page, space: sp?.id });
  if (page.params) await omega.call("tab_update", { id: tab.id, params: page.params });
  return omega.call("tab_select", { id: tab.id });
}
const go = (page: PageRef, spaceId?: string) => void goTo(page, spaceId).catch(() => {});

function badgeOf(b: BadgeSpec | null) {
  if (!b) return undefined;
  if ("entity" in b) return <StatusBadge entity={b.entity} field={b.field} value={b.value} plain />;
  return (
    <Badge tone={b.tone} tip={b.tip} plain>
      {b.label}
    </Badge>
  );
}

/** The mirror tables Home reads (work orders, quality reports, lots) and the part names lots need. */
function useHomeMirror(): HomeMirror {
  const meta = useMirrorMeta();
  const workOrders = useTable("work_orders");
  const ncrs = useTable("ncrs");
  const lots = useTable("lots");
  const parts = useTable("parts");
  return useMemo(() => {
    const names = new Map(parts.map((p) => [p.id, p.name]));
    return { loaded: meta.loaded, workOrders, ncrs, lots, partName: (id: string) => names.get(id) ?? "" };
  }, [meta.loaded, workOrders, ncrs, lots, parts]);
}

type SitesLive = { live: (SiteLive | { site: string; error: string })[]; reachable: string[] };

export default function GlancePage({ tab, setParams, setTitle, open, visible }: PageProps) {
  const [settings] = useSettings();
  const os = useOsStatus();
  // The dashboards' session (desktop key, web cookie or dev proxy) first; the desktop's own key otherwise.
  const viaData = os.signedIn;
  const ready = viaData || omegastarReady(settings);
  const conn = `${viaData}|${ready}|${settings?.omegastar.url ?? ""}|${settings?.secrets.omegastarKey ?? false}|${settings?.secrets.omegastarToken ?? false}`;
  const [snap, setSnap] = useState<{ data: GlanceSnapshot; now: number } | null>(null);
  const [early, setEarly] = useState<{ data: GlanceUnits; now: number } | null>(null);
  const [error, setError] = useState<ConnectError | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [stageKey, setStage] = stageParam(tab.page.params, setParams);
  const stage = stageOf(stageKey);
  const mirror = useHomeMirror();
  const m = viaData ? mirror : NO_MIRROR;

  // The catalog still calls it "At a glance"; the sidebar and the page say Home.
  useEffect(() => {
    setTitle("Home");
  }, [setTitle]);

  const seen = useRef(false);
  useEffect(() => {
    if (visible && seen.current) setReloads((n) => n + 1);
    seen.current = true;
  }, [visible]);

  // Live and on screen: a scan, an enrollment or a fault anywhere refreshes the page.
  useEffect(() => (ready && visible ? followTypes([...COMMISSIONING_TYPES, "faults"], () => setReloads((n) => n + 1)) : undefined), [ready, visible]);

  useEffect(() => {
    if (!ready) return setSnap(null);
    let alive = true;
    const now = Date.now();
    const call = viaData ? dataCall({ page: "Home", maxAgeMs: reloads ? 0 : 10_000 }) : omegastarCall;
    setLoading(true);
    loadGlance(call, now, (u) => alive && setEarly({ data: u, now })).then(
      (data) => alive && (setSnap({ data, now }), setError(null), setLoading(false)),
      (e) => alive && (setError(asConnectError(e)), setLoading(false)),
    );
    return () => {
      alive = false;
    };
  }, [viaData, ready, reloads, conn]);

  const [sites, setSites] = useState<SitesLive | null>(null);
  useEffect(() => {
    if (!ready) return setSites(null);
    let alive = true;
    reachableEmsSites()
      .then((ids) => Promise.all(ids.map((id) => siteLive(emsCall, id).catch((e) => ({ site: id, error: asConnectError(e).message })))).then((live) => ({ live, reachable: ids })))
      .then(
        (s) => alive && setSites(s),
        () => alive && setSites({ live: [], reachable: [] }),
      );
    return () => {
      alive = false;
    };
  }, [ready, reloads, conn]);

  const openUnit = useCallback((serial: string) => open({ kind: "deploy.unit", params: { serial } }), [open]);
  const base = snap ?? early;
  const now = base?.now ?? 0;
  const us = useMemo(() => (base ? units(base.data) : []), [base]);
  const facts = useMemo(() => (base ? homeFacts(base.data, us, m, now) : null), [base, us, m, now]);
  const attn = useMemo(() => (snap && facts ? homeAttention(facts, m, snap.data.sites, now) : []), [snap, facts, m, now]);
  const params = tab.page.params;
  const ctx = useMemo(() => ({ params: params ?? {} }), [params]);

  const signIn = (
    <Empty
      action={
        <button type="button" className="btn primary" onClick={openAccountSettings}>
          Sign in
        </button>
      }
    >
      Sign in to see where every unit is
    </Empty>
  );
  const errorLine = error && (
    <div className="gl-error">
      <ErrorLine error={error} what="Omega Star" onRetry={() => setReloads((n) => n + 1)}>
        {error.hint || undefined}
      </ErrorLine>
      {!viaData && (
        <button type="button" className="btn ghost" onClick={() => openSettings()}>
          Connection settings
        </button>
      )}
    </div>
  );
  // Sections in layout order (CONTRACT §6.3); signed out, only the header shows, and says so.
  const render: Record<string, (node: LayoutNode) => ReactNode> = {
    header: () => (
      <>
        <PageHeader
          title="Home"
          icon={<Gauge />}
          sim={facts?.allSim}
          badges={ready && <LivePill at={snap?.now ?? null} loading={loading} error={error} onRefresh={() => setReloads((n) => n + 1)} />}
          tip={TIP}
        />
        {ready ? errorLine : signIn}
        {viaData && <ZipGlanceLine enabled={viaData} onOpen={() => go({ kind: MY_ZIP }, "procurement")} />}
      </>
    ),
    life: () => (
      <>
        <StageStrip label="P3 life" noun="unit" value={stage} onSelect={(k) => setStage(k)} stages={homeStrip(facts)} />
        {stage && facts && <StageUnits stage={stage} facts={facts} now={now} sites={base?.data.sites ?? []} onUnit={openUnit} />}
      </>
    ),
    kpis: () => (
      <KpiTiles
        label="How it's going"
        items={homeKpis(facts, snap?.data ?? null, m, now).map((k) => ({ key: k.key, label: k.label, value: k.value, tone: k.tone, hint: k.hint, onClick: k.to ? () => go(k.to!) : undefined }))}
      />
    ),
    attention: (node) => <NeedsAttention title={titleOf(node, "Needs attention")} groups={snap ? attn : null} onOpen={(to) => (to.kind === "deploy.unit" || to.kind === "os.entity" ? open(to) : go(to))} />,
    spaces: (node) => <Spaces title={titleOf(node, "Spaces")} badges={spaceBadges(attn, facts, m)} />,
    sources: (node) => snap && <Sources title={titleOf(node, "Data sources")} snap={snap.data} now={now} sites={sites} onOpen={(to) => (to.kind === "deploy.unit" ? open(to) : go(to))} />,
  };

  return (
    <FlowPage className="gl">
      <SectionList address="page:exodyne.glance" render={render} ctx={ctx} bands={BANDS} arrange={ready ? undefined : headerOnly} />
    </FlowPage>
  );
}

const BANDS = { columns: columnsBand };

/** Signed out: the header alone (hidden or not), since it carries the Sign in. */
const headerOnly = (nodes: LayoutNode[]): LayoutNode[] => [nodes.find((n) => n.id === "header") ?? { id: "header" }];

/** The selected stage's units, grouped by site (Install on) or by the run that made them. */
function StageUnits({ stage, facts, now, sites, onUnit }: { stage: NonNullable<ReturnType<typeof stageOf>>; facts: NonNullable<ReturnType<typeof homeFacts>>; now: number; sites: GlanceSnapshot["sites"]; onUnit(serial: string): void }) {
  const label = STAGES.find((s) => s.id === stage)!.label;
  const page = stagePage(stage);
  const groups: GroupDef[] = useMemo(
    () =>
      stageGroups(stage, facts, now, sites).map((g, _i, all) => ({
        key: g.key,
        label: g.label,
        attention: g.attention,
        // A lone group is the list itself: open.
        open: all.length === 1,
        mix: g.mix,
        fact: g.fact,
        badge: badgeOf(g.badge ?? null),
        rows: g.rows.map((r) => ({
          key: r.unit.id,
          title: r.title ?? r.unit.name,
          badge: badgeOf(r.badge),
          fact: r.fact,
          sim: facts.someSim && r.unit.simulated,
          hint: r.unit.serial,
          onOpen: () => onUnit(r.unit.serial),
        })),
      })),
    [stage, facts, now, sites, onUnit],
  );
  const n = facts.units.filter((u) => u.stage === stage).length;
  return (
    <Panel
      title={label}
      count={n}
      action={
        <button type="button" className="btn ghost" onClick={() => go(page)}>
          Open {navLabel(page.kind)} ›
        </button>
      }
    >
      <GroupedList groups={groups} persistKey={`exodyne.glance.stage.${stage}`} rowCap={10} label={`${label} units`} empty={<Empty>No units here</Empty>} />
    </Panel>
  );
}

function NeedsAttention({ title, groups, onOpen }: { title: string; groups: ReturnType<typeof homeAttention> | null; onOpen(to: PageRef): void }) {
  const total = groups?.reduce((n, g) => n + g.rows.length, 0) ?? null;
  const defs: GroupDef[] = (groups ?? []).map((g) => ({
    key: g.key,
    label: g.label,
    attention: g.attention,
    tone: g.tone === "bad" ? "bad" : undefined,
    fact: g.fact,
    badge: badgeOf(g.badge),
    content: g.page && !isHiddenKind(g.page.kind) && (
      <button type="button" className="btn ghost sm gl-go" onClick={() => onOpen(g.page!)}>
        Open {navLabel(g.page.kind)} ›
      </button>
    ),
    rows: g.rows.map((r) => ({ key: r.key, title: r.title, badge: badgeOf(r.badge), fact: r.fact, hint: r.hint, sim: r.sim, onOpen: () => onOpen(r.to) })),
  }));
  return (
    <Panel title={title} count={total}>
      {groups === null ? <Empty>Checking…</Empty> : <GroupedList groups={defs} persistKey="exodyne.glance.attention" rowCap={5} label="Needs attention" empty={<Empty good>Nothing needs a look</Empty>} />}
    </Panel>
  );
}

/** Every space's Dashboard, lifecycle spaces first, with what needs someone there. */
function Spaces({ title, badges }: { title: string; badges: ReturnType<typeof spaceBadges> }) {
  const link = (s: (typeof omega.catalog.spaces)[number]): DeeperLink => {
    const b = badges[s.id as SpaceId];
    return {
      key: s.id,
      label: s.name,
      blurb: SPACE_BLURB[s.id] ?? s.short,
      badge: b ? (
        <Badge tone={b.tone} count={b.count} dot={false} plain>
          {b.label}
        </Badge>
      ) : undefined,
      onOpen: () => go({ kind: landingKind(currentCatalog(), s.id) }, s.id),
    };
  };
  const layout = useLayout();
  // The layout's visible spaces, in its order and with its names; a space the layout hides is not offered here.
  const spaces = layout.spaces.flatMap((n) => {
    const s = omega.catalog.spaces.find((c) => c.id === n.id);
    return s && !n.hidden ? [{ ...s, name: n.title || s.name }] : [];
  });
  const life = spaces.filter((s) => s.lifecycle).map(link);
  const more = [...spaces.filter((s) => !s.lifecycle).map(link), { key: "activity", label: "Activity", blurb: "Every change, live", onOpen: () => go({ kind: "changewatch" }) }];
  return (
    <Panel title={title}>
      <DeeperLinks links={life} label="Spaces" />
      <DeeperLinks links={more} label="More" className="gl-more" />
    </Panel>
  );
}

const FRESH: Record<Freshness, { label: string; tone: "good" | "neutral"; tip: string }> = {
  live: { label: "Live", tone: "good", tip: "Wrote in the last 15 minutes" },
  idle: { label: "Idle", tone: "neutral", tip: "Wrote in the last 2 hours" },
  quiet: { label: "Quiet", tone: "neutral", tip: "Nothing for 2 hours or more" },
};

/** Where the data comes from: workstreams writing to Omega Star, the site EMSs, other writers. Folded. */
function Sources({ title, snap, now, sites, onOpen }: { title: string; snap: GlanceSnapshot; now: number; sites: SitesLive | null; onOpen(to: PageRef): void }) {
  const feeds = useMemo(() => feedStats(snap, now), [snap, now]);
  const { rows, mix } = useMemo(() => sourceRows(feeds, now), [feeds, now]);
  const away = sites ? unreachableLinks(snap.emsLinks, sites.reachable, snap.sites) : [];
  const failed = (sites?.live ?? []).filter((s): s is { site: string; error: string } => "error" in s);
  const live = (sites?.live ?? []).filter((s): s is SiteLive => !("error" in s));
  const groups: GroupDef[] = [
    {
      key: "workstreams",
      label: "Workstreams",
      open: true,
      rows: rows.map((r) => ({
        key: r.key,
        title: r.name,
        badge: (
          <Badge tone={FRESH[r.fresh].tone} tip={FRESH[r.fresh].tip} plain>
            {FRESH[r.fresh].label}
          </Badge>
        ),
        fact: r.fact,
        hint: feeds.truncated ? `${r.writes}. Counts with + are at least that many.` : r.writes,
        onOpen: () => onOpen({ kind: r.page }),
      })),
    },
    ...live.map((s) => ({
      key: `ems:${s.site}`,
      label: emsSiteName(s.site, snap.sites),
      mix: [{ label: "online", count: s.online, tone: "good" as const }],
      fact: `${s.kw.toLocaleString("en-US", { maximumFractionDigits: s.kw < 10 ? 1 : 0 })} kW${s.avgSoc === null ? "" : `, battery ${Math.round(s.avgSoc)} %`}`,
      rows: s.systems.map((id) => ({ key: id, title: unitName(id.replace(/^p3-/i, "")), hint: s.phrase ?? s.headline ?? id, onOpen: () => onOpen({ kind: "deploy.unit", params: { system: id, ems: s.site } }) })),
    })),
    {
      key: "away",
      label: "Site EMSs out of reach",
      rows: [
        ...failed.map((s) => ({ key: s.site, title: emsSiteName(s.site, snap.sites), fact: "Didn't answer", hint: s.error })),
        ...away.map((a) => ({ key: a.site, title: a.name, fact: `${a.units.toLocaleString("en-US")} ${a.units === 1 ? "unit" : "units"}`, hint: a.site })),
      ],
    },
    {
      key: "others",
      label: "Also writing",
      rows: feeds.others.map((o) => ({ key: o.name, title: o.name, fact: `${o.lastHour.toLocaleString("en-US")} ${o.lastHour === 1 ? "change" : "changes"}`, hint: "In the last hour" })),
    },
  ];
  const unreachable = away.length + failed.length;
  return (
    <Section
      title={title}
      count={rows.length}
      defaultOpen={false}
      persistKey="exodyne.glance.sources"
      badges={
        <>
          {mix.live > 0 ? (
            <Badge tone="good" count={mix.live} dot={false} plain>
              live
            </Badge>
          ) : (
            <Badge plain>All quiet</Badge>
          )}
          {unreachable > 0 && (
            <Badge tone="warn" count={unreachable} dot={false} plain tip="Site EMSs this computer can't reach">
              EMS unreachable
            </Badge>
          )}
        </>
      }
    >
      <GroupedList groups={groups} persistKey="exodyne.glance.sources.groups" label="Data sources" />
    </Section>
  );
}
