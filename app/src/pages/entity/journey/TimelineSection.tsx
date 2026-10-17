// The timeline: milestones by day by default, every event on demand, filter chips (All · Factory · Site ·
// Status · Steps) and an "Include sub-units" switch, all kept in the tab's params. Simulated time is said
// once, above the list.

import { ClipboardCheck, Cpu, Flag, Gauge, Link2, MapPin, PackageOpen, Puzzle, ScanLine, Truck, Wrench, Cable as CableIcon, type LucideIcon } from "lucide-react";
import { useMemo } from "react";
import { Empty, Section, Segmented, Who } from "../../../ui/human";
import { looseWords, type Provenance } from "./model";
import { CodeChip, LotChip } from "./links";
import type { Journey } from "./types";
import { byDay, hiddenCount, timelineRows, visible, type TlFilter, type TlRow, type TlView } from "./timeline";
import { clockText, fullTime, shortDay, zoneName } from "./words";

const ICON: Record<string, LucideIcon> = {
  received: PackageOpen, consumed: Puzzle, step: Wrench, installed_into: Puzzle, status: Flag, move: Truck, site_install: MapPin,
  test: Gauge, cable: CableIcon, provisioning: Cpu, commissioning: ClipboardCheck, scan: ScanLine, ems: Link2,
};
const KIND_WORD: Record<string, string> = {
  received: "Parts in", consumed: "Parts used", step: "Step", installed_into: "Fitted", status: "Status", move: "Move", site_install: "Install",
  test: "Check", cable: "Cable", provisioning: "Controller", commissioning: "Commissioning", scan: "Scan", ems: "EMS",
};

const FILTERS: { value: TlFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "factory", label: "Factory" },
  { value: "site", label: "Site" },
  { value: "status", label: "Status" },
  { value: "steps", label: "Steps" },
];

export function TimelineSection({ j, p, view, setView }: { j: Journey; p: Provenance; view: TlView; setView(v: Partial<TlView>): void }) {
  const rows = useMemo(() => timelineRows(j, p), [j, p]);
  const shown = useMemo(() => visible(rows, view), [rows, view]);
  const more = view.filter === "all" && !view.all ? hiddenCount(rows, view) : 0;
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.value, visible(rows, { ...view, filter: f.value, all: true }).length])), [rows, view]);
  const lotIds = useMemo(() => new Map(j.materials.map((m) => [m.lot_code, m.lot_id])), [j.materials]);
  const days = byDay(shown);
  const note = p.simClock ? "Times in UTC · simulated run time" : `Times in ${zoneName()}`;
  return (
    <Section id="jr-timeline" title="Timeline" count={rows.filter((r) => view.sub || !r.sub).length}>
      {rows.length > 0 && <div className="jr-tl-bar">
        <Segmented size="sm" label="Show" options={FILTERS.map((f) => ({ ...f, count: f.value === "all" ? undefined : counts[f.value] }))} value={view.filter} onChange={(filter) => setView({ filter })} />
        <label className="jr-toggle">
          <input type="checkbox" checked={view.sub} onChange={(e) => setView({ sub: e.target.checked })} /> Include sub-units
        </label>
        <span className="jr-tl-note">{note}</span>
      </div>}
      {days.length ? (
        <ol className="jr-days">
          {days.map((d, i) => (
            <li key={`${d.key}:${i}`} className="jr-day">
              {(i === 0 || days[i - 1].side !== d.side) && <div className={`jr-side ${d.side}`}>{d.side === "factory" ? "Factory" : "Delivery & site"}</div>}
              <h3 className="jr-day-h"><time dateTime={d.key}>{shortDay(d.at)}</time></h3>
              <ul className="jr-events">
                {d.rows.map((r) => <Row key={r.key} r={r} lotId={r.code ? lotIds.get(r.code) : undefined} />)}
              </ul>
            </li>
          ))}
        </ol>
      ) : (
        <Empty compact title={rows.length ? "Nothing of this kind." : j.loose?.length ? `No events on the unit itself yet; ${looseWords(j.loose)} built for it (see Parts).` : "No events recorded yet."} />
      )}
      {more > 0 && (
        <button type="button" className="btn jr-more" onClick={() => setView({ all: true })}>
          Show all {more + shown.length} events
        </button>
      )}
      {view.all && view.filter === "all" && (
        <button type="button" className="btn ghost jr-more" onClick={() => setView({ all: false })}>
          Milestones only
        </button>
      )}
    </Section>
  );
}

function Row({ r, lotId }: { r: TlRow; lotId?: string }) {
  const Icon = ICON[r.kind] ?? Flag;
  const time = r.undated ? "" : clockText(r.at);
  return (
    <li className={`jr-ev${r.milestone ? " milestone" : ""}${r.failed ? " bad" : ""}${r.sub ? " sub" : ""}`}>
      <span className="jr-ev-time" title={r.undated ? "Only the time Omega Star recorded this is known" : fullTime(r.at)}>{time || "·"}</span>
      <span className="jr-ev-icon" title={KIND_WORD[r.kind] ?? r.kind}><Icon size={13} aria-hidden /><span className="h-sr">{KIND_WORD[r.kind] ?? r.kind}: </span></span>
      <div className="jr-ev-main">
        <span className="jr-ev-text">
          {r.text}
          {r.code && (lotId ? <LotChip id={lotId} code={r.code} /> : <CodeChip value={r.code} short />)}
        </span>
        <span className="jr-ev-meta">
          {r.whoText ? <span>{r.whoText}</span> : r.who ? <Who actor={r.who} compact /> : null}
          {r.took && r.took !== "<1 s" && <span>took {r.took}</span>}
          {r.detail && (
            <details className="jr-ev-raw">
              <summary>Details</summary>
              <pre>{r.detail}</pre>
            </details>
          )}
        </span>
      </div>
    </li>
  );
}
