// The Deployment overview, At a glance and Sites count the same units the same way (audit
// commission-sites #41): pinned on a trimmed production snapshot and on the cases that once split them.
import { describe, expect, it } from "vitest";
import { readProvisioningRow, type ProvisioningRow } from "../../pages/commission/contract";
import { askFleet, siteSummaries, summaryLine } from "../../pages/commission/sitesModel";
import { stageCounts, units, type GlanceUnits } from "../../pages/glance/data";
import { buildDash, type Tables } from "../../pages/home/dash";
import snap from "./__fixtures__/prod-2026-10-16.json";
import { fleetCounts, fleetFacts, unitsBySite, type FleetRows } from "./fleet";

const NOW = Date.parse("2026-10-16T21:00:00Z");
type Snap = typeof snap;

/** Each page's numbers from the same rows, the way each page reads them. */
function pages(s: Snap) {
  const rows: FleetRows = { installs: s.installs, commissionings: s.commissionings, emsLinks: s.emsLinks };
  const operating = new Set(s.operating);
  const t = { work_orders: [], ncrs: [], lots: [], stock_levels: [], parts: [], faults: [], machines: [], sites: s.sites, commissionings: s.commissionings, installed_assets: s.installs, ems_links: s.emsLinks } as unknown as Tables;
  const overview = buildDash("deployment", t, NOW, { operating });
  // Sites: the same facts, asked per provisioning row (SitesPage's isOnline).
  const facts = fleetFacts(rows, operating);
  const bySerial = new Map(facts.map((f) => [f.serialId, f]));
  const prov = s.provisionings.map(readProvisioningRow).filter((r): r is ProvisioningRow => !!r);
  const ask = askFleet(bySerial);
  const sites = siteSummaries(prov, ask.isOnline, unitsBySite(facts), ask.stepOf);
  // At a glance: one row per serial, with the serial's own status.
  const g = { sites: s.sites, parts: [], serials: s.serials, commissionings: s.commissionings, emsLinks: s.emsLinks, installs: s.installs } as unknown as GlanceUnits;
  const gUnits = units(g);
  const glance = stageCounts(gUnits);
  return { overview, sites, glance, gUnits, counts: fleetCounts(rows, NOW, { operating }) };
}

const tileValue = (d: ReturnType<typeof buildDash>, id: string) => d.tiles.find((x) => x.id === id)!.value;
/** "12 units installed · 11 online" → 11 */
const onlineIn = (meta: string) => Number(/(\d+) online/.exec(meta)?.[1] ?? 0);

describe("one definition of installed / online across Overview, At a glance and Sites", () => {
  const p = pages(snap);

  it("agrees on production: 16 units online at 3 sites on every page", () => {
    expect(tileValue(p.overview, "online")).toBe(16);
    expect(p.overview.tiles.find((x) => x.id === "online")!.sub).toBe("at 3 sites");
    expect(p.glance.operate).toBe(16);
    expect([...p.sites.values()].reduce((n, s) => n + s.online, 0)).toBe(16);
    expect(tileValue(p.overview, "installed")).toBe(28);
    // Glance's installed units are the same 28; serials marked installed with no install record sit
    // off the rail as a data check (R1 #1), never in "on site".
    expect(p.gUnits.filter((u) => u.installed).length).toBe(28);
    expect(p.glance.deploy + p.glance.commission + p.glance.operate).toBe(28);
    expect([...p.sites.values()].reduce((n, s) => n + s.units, 0)).toBe(28);
  });

  it("splits the installed units one way: Overview Needs you = Glance's Install / Commission stages = fleetCounts", () => {
    // R1 #1 / #4 / #21: 5 installed and not commissioned, 7 commissioned but not online, 16 online.
    expect([p.counts.toCommission, p.counts.notOnlineYet, p.counts.online]).toEqual([5, 7, 16]);
    expect([p.glance.deploy, p.glance.commission, p.glance.operate]).toEqual([5, 7, 16]);
    // Sites, summed over its cards: the same split (R5 F1).
    const sum = (k: "todo" | "waiting" | "online" | "installed") => [...p.sites.values()].reduce((n, x) => n + x[k], 0);
    expect([sum("todo"), sum("waiting"), sum("online"), sum("installed")]).toEqual([5, 7, 16, 28]);
    const needs = Object.fromEntries(p.overview.needs.map((r) => [r.id, r.title]));
    expect(needs["not-commissioned"]).toBe("5 units installed, not commissioned yet");
    expect(needs["not-online"]).toBe("7 units commissioned but not online in EMS yet");
    // Each row opens At a glance on exactly those units.
    const to = Object.fromEntries(p.overview.needs.map((r) => [r.id, r.to]));
    expect(to["not-commissioned"]).toMatchObject({ kind: "exodyne.glance", params: { stage: "deploy" } });
    expect(to["not-online"]).toMatchObject({ kind: "exodyne.glance", params: { stage: "commission" } });
    // Per site, the same split sums back to the fleet.
    const by = unitsBySite(fleetFacts({ installs: snap.installs, commissionings: snap.commissionings, emsLinks: snap.emsLinks }, new Set(snap.operating)));
    expect([...by.values()].reduce((n, s) => n + s.toCommission + s.notOnlineYet + s.online, 0)).toBe(28);
  });

  it("puts sites by stage from their units, so Operating agrees with the sites that have units online", () => {
    const bars = Object.fromEntries(p.overview.breakdown!.bars.map((b) => [b.key, b.value]));
    expect(bars.operating).toBe(p.counts.onlineSites);
    // A record that lags its units says so on its row instead of standing as truth.
    const austin = snap.sites.find((s) => s.code === "SIM-AUSTIN-NUCLEUS")!;
    const row = p.overview.list!.rows.find((r) => r.id === austin.id)!;
    if (austin.status !== "operating") expect(row.badge).toMatchObject({ tone: "warn", label: expect.stringMatching(/^Still marked /) });
  });

  it("agrees site by site: the Overview's row and the Sites card say the same online count", () => {
    for (const row of p.overview.list!.rows) {
      const sum = p.sites.get(row.id);
      expect([row.title, onlineIn(row.meta)]).toEqual([row.title, sum?.online ?? 0]);
    }
    const austin = snap.sites.find((s) => s.code === "SIM-AUSTIN-NUCLEUS")!.id;
    expect(summaryLine(p.sites.get(austin))).toBe("12 installed · 11 online now · 1 not online yet");
    expect(p.overview.list!.rows.find((r) => r.id === austin)!.meta).toBe("12 units installed · 11 online");
  });

  it("counts units installed without a commissioning scan on Sites too (the live demo site)", () => {
    const live = snap.sites.find((s) => s.code === "LIVE-SITE-OMEGA-01")!.id;
    expect(p.sites.get(live)).toMatchObject({ units: 4, online: 4, unscanned: 4, unscannedOnline: 4 });
    expect(summaryLine(p.sites.get(live))).toBe("4 installed · 4 online now");
  });

  it("keeps agreeing when a unit is online with only retired scans, or the server alone says operating", () => {
    const s = structuredClone(snap) as Snap;
    // Retire every scan of Austin's online units: Sites still counts them online, like the Overview.
    for (const r of s.provisionings) r.status = "retired";
    const q = pages(s);
    expect([...q.sites.values()].reduce((n, x) => n + x.online, 0)).toBe(tileValue(q.overview, "online"));
    expect(q.glance.operate).toBe(tileValue(q.overview, "online"));
  });
});
