// space.home: each space's Dashboard (DESIGN.md §3a, §4). Click a space and know four things: this is
// its dashboard (the header), how the process is going (the stage strip and ≤4 KPIs), what needs
// someone (Needs attention) and where to go deeper (its pages, then other Exowatt apps, opened outside).
// The space's plan (goals, where it stands, milestones) sits collapsed at the foot; R&D, with no live
// data of its own, leads with it.

import { useEffect, useMemo, type ReactNode } from "react";
import { catalog, omega } from "../../omega";
import type { CatalogSpace, PageRef } from "../../omega/types";
import { isHiddenKind } from "../../omega/platform";
import { Icon } from "../../shell/Icon";
import { isGlobalKind, isNavKind, openNav, spaceNavItems } from "../../shell/nav";
import { clock, openAccountSettings } from "../../shell/osFormat";
import { blurbOf } from "../../shell/pageMeta";
import { Badge, DeeperLinks, Empty, FlowPage, GroupedList, OtherApps, PageHeader, Panel, type DeeperLink, type OtherApp } from "../../ui/flow";
import type { LayoutNode } from "../../platform/layout/types";
import { columnsBand, SectionList, titleOf } from "../../platform/sections";
import type { PageProps } from "../types";
import { activityParams } from "../changewatch/area";
import { dashKind, machineGroups, type Dash, type Target } from "./dash";
import { catalogSpace, personName, spacePurpose } from "./home";
import { Plan, useSpaceContent } from "./SpaceContent";
import { DashBadgeView, DashTop, NeedsAttention, toGroups, useNow, useSpaceDash } from "./SpaceDashboard";
import "./SpaceHome.css";

/** ≤ 4 words under each Go-deeper link. */
const BLURB: Record<string, string> = {
  "inventory.sheet": "Stock on hand",
  "procurement.inbound": "Arriving and received",
  "procurement.orders": "Orders and their status",
  "procurement.zip": "Your Zip requests",
  "mfg.sheet": "Every build, by stage",
  "build-check": "Inspections and results",
  "mfg.journey": "One unit, end to end",
  "cad.viewer": "Open and measure models",
  "deploy.transit": "Units on the road",
  "deploy.commission": "Scan a unit onto site",
  "deploy.sites": "Sites and their units",
  "deploy.connections": "Cables and materials",
  "deploy.timeline": "Installs and go-lives",
  "ops.board": "Faults, NCRs, planned work",
  "ops.ems": "Site health, SOC, SLA",
  "emu.global": "Every site in 3D",
  "emu.twin": "One site in 3D",
  "orb.studio": "The world graph",
  "exodyne.scenes": "Recorded sim scenes",
  canvas: "Notes and sketches",
  changewatch: "Every change, live",
};

/** Go-deeper links that aren't a nav page of their own: a view of one, or a page opened from here. */
const EXTRA: Record<string, { after: string; links: { key: string; label: string; to: PageRef }[] }> = {
  manufacturing: {
    after: "mfg.sheet",
    links: [
      { key: "build-check", label: "Build check", to: { kind: "mfg.sheet", params: { live: "bom" } } },
      { key: "mfg.journey", label: "P3 journey", to: { kind: "mfg.journey" } },
    ],
  },
};
const MAX_DEEPER = 6;

/** A nav page in its own tab (selected if open; a stage filter lands on that tab), like the sidebar. */
const goNav = async (spaceId: string, kind: string, params?: Record<string, string>) => openNav(await omega.session(), omega.call, kind, spaceId, params);

export default function SpaceHome({ space, tab, setParams, setTitle, open }: PageProps) {
  const cs = catalogSpace(catalog, space.id);
  const kind = dashKind(space);
  const content = useSpaceContent(space.id);
  const { gate } = content;
  const { dash, pending } = useSpaceDash(space, kind, gate.show);
  const now = useNow();

  useEffect(() => setTitle("Dashboard"), [setTitle]);

  // Nav pages (and Activity) reuse their tab; records and other pages open as a trail from here.
  const go = useMemo(
    () => (to: Target) => {
      if (isNavKind(space.id, to.kind) || isGlobalKind(to.kind)) void goNav(space.id, to.kind, to.params).catch(() => {});
      else open(to);
    },
    [space.id, open],
  );

  const summary = content.profile?.summary || spacePurpose(cs) || (!cs ? tab.page.params?.description ?? "" : "");
  const owner = personName(content.people, content.profile?.owner_person_id ?? null);
  const tip = [summary, owner && `Owner: ${owner}.`].filter(Boolean).join(" ");

  const machines = kind === "sims" && gate.show ? (node: LayoutNode) => <Machines id={`machines-${space.id}`} title={titleOf(node, "Machines")} groups={machineGroups(content.machines, now)} go={go} /> : null;
  const plan = (node: LayoutNode) =>
    gate.show && (
      <Plan
        title={titleOf(node, "Plan")}
        spaceId={space.id}
        content={content}
        catalogSpace={!!cs}
        description={tab.page.params?.description ?? ""}
        onDescription={(description) => setParams({ description })}
        onOpen={(k, params) => go(params ? { kind: k, params } : { kind: k })}
        leads={kind === "rnd"}
      />
    );
  const live = gate.state !== "signed-out" && kind !== "rnd";
  // `when` on a section can pick spaces (`space`) or dashboard kinds (`dash`).
  const params = tab.page.params;
  const ctx = useMemo(() => ({ space: space.id, dash: kind, params: params ?? {} }), [space.id, kind, params]);

  // Sections in layout order (CONTRACT §6.3); attention, machines and Go deeper share the two columns.
  const render: Record<string, (node: LayoutNode) => ReactNode> = {
    header: () => (
      <PageHeader
        title={space.name}
        icon={<Icon name={space.icon} size={18} />}
        sim={dash?.sim}
        badges={gate.state === "offline" ? <Badge tone="warn" tip={`Showing what was synced at ${clock(gate.status.lastSyncAt)}.`}>Offline</Badge> : undefined}
        tip={tip || undefined}
      />
    ),
    kpis: () =>
      dash && kind !== "rnd" ? (
        <DashTop dash={dash} pending={pending} go={go} onStage={() => document.getElementById(`machines-${space.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" })} />
      ) : live ? (
        <div className="dash-sk-top os-sk" aria-hidden />
      ) : null,
    attention: (node) => {
      if (gate.state === "signed-out")
        return (
          <Empty action={<button type="button" className="btn" onClick={openAccountSettings}>Sign in</button>}>
            Sign in to see how {space.name} is doing
          </Empty>
        );
      if (kind === "rnd") return null;
      if (!dash) return <div className="dash-sk os-sk" aria-busy="true" aria-label="Loading" />;
      return <NeedsAttention dash={dash} go={go} spaceId={space.id} title={titleOf(node, "Needs attention")} />;
    },
    machines: (node) => (live && dash && machines ? machines(node) : null),
    deeper: (node) => (
      <Panel title={titleOf(node, "Go deeper")}>
        <DeeperLinks links={deeperLinks(space.id, dash, go)} />
      </Panel>
    ),
    plan,
    "other-apps": (node) => <OtherApps apps={outsideApps(cs, space.id)} label={titleOf(node, "Other Exowatt apps")} />,
  };

  return (
    <div className="dash-host" data-color={space.color}>
      <FlowPage className="dash">
        <SectionList address="page:space.home" render={render} ctx={ctx} arrange={kind === "rnd" ? leadWithPlan : undefined} bands={BANDS} />
      </FlowPage>
    </div>
  );
}

const BANDS = { columns: columnsBand };

/** R&D has no live data: its plan leads, in the main column where Needs attention sits elsewhere. */
export function leadWithPlan(nodes: LayoutNode[]): LayoutNode[] {
  const plan = nodes.find((n) => n.id === "plan");
  if (!plan) return nodes;
  const rest = nodes.filter((n) => n !== plan);
  const at = rest.findIndex((n) => n.props?.band === "columns" && n.props?.column !== "side");
  if (at < 0) return nodes;
  return [...rest.slice(0, at), { ...plan, props: { ...plan.props, band: "columns", column: "main" } }, ...rest.slice(at)];
}

/** Simulations: its sim computers and robots, each with its last heartbeat. */
function Machines({ id, title, groups, go }: { id: string; title: string; groups: ReturnType<typeof machineGroups>; go(to: Target): void }) {
  const total = groups.reduce((n, g) => n + g.count, 0);
  return (
    <Panel title={title} count={total || null} id={id} className="dash-machines">
      {total ? <GroupedList groups={toGroups(groups, go)} label="Machines" /> : <Empty>No robots or sim computers report here yet</Empty>}
    </Panel>
  );
}

/** The space's pages (sidebar order, Dashboard left out), each with one count or badge, then Activity. */
export function deeperLinks(spaceId: string, dash: Dash | null, go: (to: Target) => void): DeeperLink[] {
  const counts = dash?.deeper ?? {};
  const link = (key: string, label: string, to: Target): DeeperLink => {
    const c = counts[key];
    return {
      key,
      label,
      blurb: BLURB[key],
      // A zero says nothing a link needs to: only counts of something.
      count: c?.badge ? null : c?.count || null,
      badge: c?.badge ? <DashBadgeView b={c.badge} /> : undefined,
      onOpen: () => go(to),
    };
  };
  const out: DeeperLink[] = [];
  const extra = EXTRA[spaceId];
  for (const item of spaceNavItems(spaceId)) {
    if (item.kind === "space.home" || isHiddenKind(item.kind)) continue;
    out.push(link(item.kind, item.label, { kind: item.kind }));
    if (extra?.after === item.kind) for (const e of extra.links) if (!isHiddenKind(e.to.kind)) out.push(link(e.key, e.label, e.to));
  }
  // Activity on this space's changes (its strip stage), other filters cleared; a space with no area of its own gets all.
  const params = activityParams(spaceId);
  const activity = { ...link("changewatch", "Activity", { kind: "changewatch", params }), ...(params.stage ? { blurb: "Changes here, live" } : {}) };
  return [...out.slice(0, MAX_DEEPER - 1), activity];
}

/** Other Exowatt apps for this space, opened outside; the ones built into Omega Star are its own pages. */
export function outsideApps(cs: CatalogSpace | undefined, spaceId: string): OtherApp[] {
  if (!cs) return [];
  return catalog.apps
    .filter((a) => a.spaces.includes(spaceId) && !a.page && !/omegastar\.exowatt\.com/i.test(a.url))
    .map((a) => ({ id: a.id, title: a.title, url: a.url, blurb: blurbOf(a) || undefined }));
}

