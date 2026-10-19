// QA harness for the flow kit (not in the registry): from the dev server,
//   await (await import("/src/ui/flow/__demo__/mount.tsx")).mount("dashboard" | "list" | "record" | "states")
// draws the demo over the app; unmount() removes it.

import { Download, Factory, ScanLine } from "lucide-react";
import { useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  Badge, Columns, DeeperLinks, Empty, ErrorLine, FlowPage, GroupedList, groupBy, KpiTiles, Lifetime, mixOf, OtherApps, P3_LIFE, PageHeader, Panel, Section, StageStrip, StatusBadge,
} from "../index";

type View = "dashboard" | "list" | "record" | "states" | "tool";

function Dashboard() {
  const [stage, setStage] = useState<string | null>(null);
  return (
    <FlowPage>
      <PageHeader title="Manufacturing" icon={<Factory />} sim tip="How the build line is doing: work orders from parts to a finished P3, and what needs a look." />
      <StageStrip
        label="Build stages"
        noun="work order"
        value={stage}
        onSelect={setStage}
        stages={[
          { key: "kitted", label: "Kitted", count: 4 },
          { key: "not_started", label: "Not started", count: 1 },
          { key: "in_progress", label: "In build", count: 3, attention: 1, attentionLabel: "stuck" },
          { key: "check", label: "Build check", count: 2, attention: 2, attentionLabel: "failed", attentionTone: "bad" },
          { key: "complete", label: "Built", count: 108 },
        ]}
      />
      <KpiTiles items={[{ label: "In build", value: 3, onClick: () => {} }, { label: "Failed checks", value: 2, tone: "bad", onClick: () => {} }, { label: "Built this week", value: 14 }, { label: "Avg build", value: "14 min" }]} />
      <Columns
        main={
          <Panel title="Needs attention" count={3}>
            <GroupedList
              persistKey="demo.mfg.attention"
              groups={[
                { key: "failed", label: "Failed build check", attention: true, mix: [{ label: "failed", count: 2, tone: "bad" }], rows: [
                  { key: "a", title: "P3 #0100 · Middle East", badge: <Badge tone="bad" plain>Failed</Badge>, fact: "PCU torque · 22 h ago", onOpen: () => {} },
                  { key: "b", title: "P3 #0001 · Live demo 6", badge: <Badge tone="bad" plain>Failed</Badge>, fact: "Wiring continuity · 1 d ago", onOpen: () => {} },
                ] },
                { key: "stuck", label: "In build over a day", mix: [{ label: "stuck", count: 1, tone: "warn" }], rows: [
                  { key: "c", title: "P3 #0001 · Live demo 5", badge: <Badge tone="info" plain>In build</Badge>, fact: "6 of 9 stations", onOpen: () => {} },
                ] },
              ]}
            />
          </Panel>
        }
        side={
          <Panel title="Go deeper">
            <DeeperLinks
              links={[
                { key: "wo", label: "Work orders", blurb: "Every build, by stage", count: 112, onOpen: () => {} },
                { key: "check", label: "Build check", blurb: "Inspections and results", badge: <Badge tone="bad" count={2} plain>failed</Badge>, onOpen: () => {} },
                { key: "trav", label: "Travelers", blurb: "Printable build sheets", onOpen: () => {} },
                { key: "journey", label: "P3 journey", blurb: "One unit, parts to running", onOpen: () => {} },
              ]}
            />
          </Panel>
        }
      />
      <OtherApps apps={[
        { id: "gate", title: "Gate", url: "https://gate.apps.exowatt.com/", blurb: "Drawing approvals" },
        { id: "forge", title: "Forge", url: "https://forge.apps.exowatt.com/", blurb: "Measure CAD, make part records" },
        { id: "floor", title: "Floor", url: "https://floor.apps.exowatt.com/", blurb: "Shop-floor work instructions" },
        { id: "exodaip", title: "ExoDAIP", url: "https://exodaip.apps.exowatt.com/" },
        { id: "phimech", title: "PhiMech", url: "https://phimech.apps.exowatt.com/" },
        { id: "sld", title: "SLD editor", url: "https://sld-editor.apps.exowatt.com/" },
      ]} />
    </FlowPage>
  );
}

const KITS = ["PCU power-stage kit", "TESS thermal-core kit", "Controls + sensors kit", "Frame + brackets kit", "Wiring harness"];
const LOTS = Array.from({ length: 120 }, (_, i) => {
  const unit = 100 - Math.floor(i / 5);
  const stage = i < 10 ? "received" : i < 14 ? "expected" : "used";
  return { id: `lot${i}`, title: `${KITS[i % 5]} for P3 #${String(unit).padStart(4, "0")}`, unit, stage, late: i >= 10 && i < 12, truck: i < 10 ? "Inbound truck LV0021" : i < 14 ? "Inbound truck LV0022" : `Built into P3 #${String(unit).padStart(4, "0")}` };
});
const STAGE_WORD: Record<string, string> = { expected: "Expected", received: "Received", released: "Released", used: "Used" };

function List() {
  const [stage, setStage] = useState<string | null>("received");
  const shown = stage ? LOTS.filter((l) => l.stage === stage) : LOTS;
  const n = (s: string) => LOTS.filter((l) => l.stage === s).length;
  const groups = groupBy(shown, {
    by: (l) => (l.stage === "used" ? `P3 #${String(l.unit).padStart(4, "0")}` : l.truck),
    label: (k) => k,
    sort: (a, b) => b.key.localeCompare(a.key),
    row: (l) => ({ key: l.id, title: l.title, badge: <StatusBadge entity="lot" value={l.stage === "used" ? "consumed" : l.stage} plain />, fact: l.late ? <Badge tone="warn" plain>Late</Badge> : "22 h ago", hint: `X04R1-E280-6894-00${l.id.slice(3).padStart(2, "0")}-00A1`, onOpen: () => {} }),
    mix: (ls) => mixOf(ls, (l) => (l.late ? { label: "late", tone: "warn" } : null)),
    attention: (_, ls) => ls.some((l) => l.late) || ls[0]?.stage === "received",
    fact: (_, ls) => (ls[0]?.stage === "used" ? "Built Oct 16" : "Arrived 22 h ago"),
  });
  return (
    <FlowPage>
      <PageHeader title="Inbound & receiving" sim badges={<Badge tone="warn" count={2}>late</Badge>} actions={<><button type="button" className="btn"><Download size={14} aria-hidden /> Export</button><button type="button" className="btn primary"><ScanLine size={14} aria-hidden /> Receive</button></>} tip="What's arriving from suppliers, what's in, and where it went." />
      <StageStrip label="Lot stages" noun="lot" value={stage} onSelect={setStage} stages={[
        { key: "expected", label: "Expected", count: n("expected"), attention: 2, attentionLabel: "late" },
        { key: "received", label: "Received", count: n("received") },
        { key: "released", label: "Released", count: 0 },
        { key: "used", label: "Used", count: n("used") },
      ]} tools={<input type="search" className="field" placeholder="Search lots" aria-label="Search lots" />} />
      <GroupedList groups={groups.map((g) => ({ ...g, rows: g.rows.map((r) => (r.badge && stage !== "used" ? { ...r, actions: <button type="button" className="btn ghost">Release</button> } : r)) }))} label={stage ? STAGE_WORD[stage] : "All lots"} empty="No lots in this stage" />
    </FlowPage>
  );
}

function Record() {
  return (
    <FlowPage>
      <PageHeader title="P3 #0006" badges={<StatusBadge entity="serial" value="operating" />} sim actions={<button type="button" className="btn">Open site</button>} tip="One P3 unit across its whole life: parts, build, shipping, install, commissioning and running." />
      <Lifetime label="Life of P3 #0006" current="operate" stages={P3_LIFE.map((s, i) => ({ ...s, date: `2026-10-${String(10 + i).padStart(2, "0")}T15:00:00Z` }))} />
      <Panel title="Now">
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <Badge tone="good">Running</Badge>
          <span>Making 41 kW at Site 12 · Riyadh</span>
          <span className="muted">· updated 2 min ago</span>
        </div>
      </Panel>
      <div>
        <Section title="Details" defaultOpen={false} persistKey="demo.serial.details"><p className="muted">Serial, revision, firmware…</p></Section>
        <Section title="History" count={42} defaultOpen={false}><p className="muted">42 events</p></Section>
        <Section title="Inside" count={9} badges={<Badge tone="warn" count={1} plain>open NCR</Badge>} defaultOpen={false}><p className="muted">9 parts</p></Section>
        <Section title="Links" count={3} defaultOpen={false}><p className="muted">Site, shipment, work order</p></Section>
      </div>
    </FlowPage>
  );
}

function States() {
  return (
    <FlowPage>
      <PageHeader title="States" />
      <Empty>No lots on hold</Empty>
      <Empty good>Nothing needs a look</Empty>
      <ErrorLine error={{ status: 503, message: "upstream timeout" }} onRetry={() => {}} />
      <GroupedList groups={[]} empty="No shipments yet" />
      <StageStrip label="Read-only strip" stages={[{ key: "a", label: "Parts", count: 120 }, { key: "b", label: "Build", count: 3 }, { key: "c", label: "Ship", count: 2 }, { key: "d", label: "Install", count: 1 }, { key: "e", label: "Commission", count: 1 }, { key: "f", label: "Operate", count: 6 }]} />
    </FlowPage>
  );
}

function Tool() {
  return (
    <FlowPage tool>
      <PageHeader title="Canvas" actions={<><button type="button" className="btn">Share</button><a className="btn" href="#x">Open in the desktop app</a></>} />
      <div style={{ background: "repeating-linear-gradient(0deg, transparent 0 23px, var(--line) 23px 24px), repeating-linear-gradient(90deg, transparent 0 23px, var(--line) 23px 24px)", display: "grid", placeItems: "center" }}>
        <Empty>Shared canvases open in the desktop app</Empty>
      </div>
    </FlowPage>
  );
}

let root: Root | null = null;

export function mount(view: View = "dashboard", width?: number): string {
  unmount();
  const host = document.createElement("div");
  host.id = "flow-demo";
  host.style.cssText = `position:fixed;inset:0;z-index:99999;background:var(--bg);display:flex;justify-content:flex-start`;
  const box = document.createElement("div");
  box.style.cssText = `height:100%;width:${width ? `${width}px` : "100%"};background:var(--panel);border-right:1px solid var(--line)`;
  host.appendChild(box);
  document.body.appendChild(host);
  root = createRoot(box);
  const V = { dashboard: Dashboard, list: List, record: Record, states: States, tool: Tool }[view];
  root.render(<V />);
  return `mounted ${view}`;
}

export function unmount(): string {
  root?.unmount();
  root = null;
  document.getElementById("flow-demo")?.remove();
  return "unmounted";
}
