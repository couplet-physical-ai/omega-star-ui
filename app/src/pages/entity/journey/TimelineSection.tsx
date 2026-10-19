// The timeline: milestones by day by default, every event on demand, filter chips (All · Factory · Site ·
// Status · Steps) and an "Include sub-units" switch, all kept in the tab's params; and a step's own lines.

import { ClipboardCheck, Cpu, Flag, Gauge, Link2, MapPin, PackageOpen, Puzzle, ScanLine, Truck, Wrench, Cable as CableIcon, type LucideIcon } from "lucide-react";
import { useMemo } from "react";
import { Empty, InfoTip } from "../../../ui/flow";
import { describeActor, Segmented } from "../../../ui/human";
import type { Provenance } from "./model";
import { LotChip } from "./links";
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

/** Every event, for the cross-cutting Timeline section (the steps list their own). */
export function TimelineBody({ j, p, view, setView }: { j: Journey; p: Provenance; view: TlView; setView(v: Partial<TlView>): void }) {
  const rows = useMemo(() => timelineRows(j, p), [j, p]);
  const shown = useMemo(() => visible(rows, view), [rows, view]);
  const more = view.filter === "all" && !view.all ? hiddenCount(rows, view) : 0;
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.value, visible(rows, { ...view, filter: f.value, all: true }).length])), [rows, view]);
  const lotIds = useMemo(() => new Map(j.materials.map((m) => [m.lot_code, m.lot_id])), [j.materials]);
  const days = byDay(shown);
  const note = p.simClock ? "Times in UTC · simulated run time" : `Times in ${zoneName()}`;
  return (
    <div className="jr-tl" id="jr-timeline">
      {rows.length > 0 && <div className="jr-tl-bar">
        <Segmented size="sm" label="Show" options={FILTERS.map((f) => ({ ...f, count: f.value === "all" ? undefined : counts[f.value] }))} value={view.filter} onChange={(filter) => setView({ filter })} />
        <label className="jr-toggle">
          <input type="checkbox" checked={view.sub} onChange={(e) => setView({ sub: e.target.checked })} /> Include sub-units
        </label>
        <InfoTip label={note} className="jr-tl-note">{note}</InfoTip>
      </div>}
      {days.length ? (
        <ol className="jr-days">
          {days.map((d, i) => (
            <li key={`${d.key}:${i}`} className="jr-day">
              <h3 className="jr-day-h"><time dateTime={d.key}>{shortDay(d.at)}</time></h3>
              <ul className="jr-events">
                {d.rows.map((r) => <Row key={r.key} r={r} lotId={r.code ? lotIds.get(r.code) : undefined} />)}
              </ul>
            </li>
          ))}
        </ol>
      ) : (
        <Empty>{rows.length ? "Nothing of this kind" : "No events yet"}</Empty>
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
    </div>
  );
}

/** A step's own events, one line each: day and time, the sentence; the raw record on hover. */
export function EventLines({ rows }: { rows: readonly TlRow[] }) {
  if (!rows.length) return null;
  return (
    <ul className="jr-lines" aria-label="Events">
      {rows.map((r) => {
        const Icon = ICON[r.kind] ?? Flag;
        return (
          <li key={r.key} className={`jr-line${r.failed ? " bad" : ""}`} title={r.detail}>
            <Icon size={13} aria-hidden className="jr-line-icon" />
            <span className="jr-line-text">{r.text}</span>
            <time className="jr-line-when" dateTime={r.at} title={fullTime(r.at)}>{shortDay(r.at)}{r.undated ? "" : ` ${clockText(r.at)}`}</time>
          </li>
        );
      })}
    </ul>
  );
}

/** One line an event: time · icon · what happened (a lot opens its record); who, how long and the raw record on hover. */
function Row({ r, lotId }: { r: TlRow; lotId?: string }) {
  const Icon = ICON[r.kind] ?? Flag;
  const time = r.undated ? "" : clockText(r.at);
  const who = r.whoText || (r.who ? describeActor(r.who).text : "");
  const tip = [
    r.undated ? "Only the time Omega Star recorded this is known" : fullTime(r.at),
    who && `By ${who}`,
    r.took && r.took !== "<1 s" ? `Took ${r.took}` : "",
    r.code && !lotId ? r.code : "",
    r.detail,
  ].filter(Boolean).join("\n");
  return (
    <li className={`jr-ev${r.milestone ? " milestone" : ""}${r.failed ? " bad" : ""}${r.sub ? " sub" : ""}`} title={tip}>
      <span className="jr-ev-time">{time || "·"}</span>
      <span className="jr-ev-icon" title={KIND_WORD[r.kind] ?? r.kind}><Icon size={13} aria-hidden /><span className="h-sr">{KIND_WORD[r.kind] ?? r.kind}: </span></span>
      <span className="jr-ev-text">
        <span className="jr-ev-words">{r.text}</span>
        {r.code && lotId && <LotChip id={lotId} code={r.code} />}
      </span>
    </li>
  );
}
