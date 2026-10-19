// "Wiring design": the published wiring model for this site (simulated power, network and design
// materials), last on the page and collapsed. Its header says, as badges, that it's simulated and whether
// the runs follow this version of the design (the wiring hash check); the body keeps three facts and puts
// the loss budget, design materials, version hash and source behind More details.

import { Download, ExternalLink, FileText } from "lucide-react";
import { Code, MoreDetails, Status, Term, When, scenarioName, statusWord } from "../../ui/human";
import { Badge, Section, Sim } from "../../ui/flow";
import { openOutside } from "../../shell/external";
import type { RawConnection } from "./data";
import { metres } from "./design";
import { evidenceAlignment, type EvidenceLoad, type EvidencePlane } from "./evidence";

type Alignment = ReturnType<typeof evidenceAlignment>["status"];
import "./evidence.css";

const n = (value: number) => value.toLocaleString("en-US");
const kw = (w: number | null) => (w === null ? "Unknown" : `${(w / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })} kW`);
const SOURCE = "https://github.com/Exowatt-ExoDyne/wiring";

const PLANE_WORDS: Record<EvidencePlane, string> = { power_ac: "AC power", power_dc: "DC power", control: "Control", network: "Network", ground: "Ground" };

/** How the published runs relate to this design (the wiring hash check), as one badge. */
const ALIGN_BADGE: Record<Alignment, { tone: "good" | "warn" | "neutral"; label: string; tip: string }> = {
  aligned: { tone: "good", label: "Matches runs", tip: "The published cable runs carry this design's version." },
  mismatch: { tone: "warn", label: "Other version", tip: "The published cable runs come from a different version of the design." },
  unverified: { tone: "neutral", label: "Unverified", tip: "The runs don't say which design version they follow, so the match can't be checked." },
};

/** Evidence source statuses read through the spec_status words (derived → Calculated, unresolved → Not chosen yet). */
const SourceStatus = ({ value }: { value: string }) => <Status entity="spec_status" value={value} />;

/** The design's load problems (unreadable, invalid or cut-off documents) as one line; nothing when all is well. */
function loadWarning(load: EvidenceLoad): string {
  return [
    load.error && !load.evidence ? "Couldn't read the wiring design." : "",
    load.rejected ? `${n(load.rejected)} unreadable design ${load.rejected === 1 ? "document was" : "documents were"} left out.` : "",
    load.truncated ? (load.evidence ? "Older design history wasn't read; a newer design may exist." : "Older design history wasn't read.") : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** The design's evidence problems or absence as one quiet line (the body of the section when nothing is published). */
export function DesignNote({ load, fromLayout = false }: { load: EvidenceLoad; /** The runs on the page come from the site layout (designed, none published). */ fromLayout?: boolean }) {
  if (load.evidence) return null;
  const warn = loadWarning(load);
  if (!warn) {
    const term = <Term name="wiring design" def="The wiring model's power, network and cable plan for this site. The wiring tool publishes it to Omega Star; until then this page shows the runs and the kit only.">wiring design</Term>;
    return fromLayout ? (
      <p className="wr-quiet">No electrical {term} is published for this site yet: the cables above come from the site layout.</p>
    ) : (
      <p className="wr-quiet">No {term} published for this site.</p>
    );
  }
  return (
    <p className="wr-evidence-warning" role="status">
      {warn}
    </p>
  );
}

interface DesignSectionProps {
  load: EvidenceLoad;
  connections: RawConnection[];
  fromLayout?: boolean;
  /** Open at first (e.g. when the site has no runs and the design is all there is). */
  defaultOpen?: boolean;
  onRecord(id: string): void;
}

/** The collapsed "Wiring design" section: Sim + hash-check badges in its header, the design inside. */
export function DesignSection({ load, connections, fromLayout = false, defaultOpen = false, onRecord }: DesignSectionProps) {
  const e = load.evidence;
  const align = e ? ALIGN_BADGE[evidenceAlignment(e, connections).status] : null;
  const partial = !!e && (load.rejected > 0 || load.truncated);
  const badges = e ? (
    <>
      <Sim compact scenario={e.scenario} />
      {partial ? (
        <Badge tone="warn" tip={loadWarning(load)}>
          Partial
        </Badge>
      ) : (
        <Badge tone={align!.tone} tip={align!.tip}>
          {align!.label}
        </Badge>
      )}
    </>
  ) : load.error || load.rejected ? (
    <Badge tone="warn" tip={loadWarning(load)}>
      Unreadable
    </Badge>
  ) : (
    <Badge tip="The wiring tool hasn't published a design for this site">Not published</Badge>
  );
  return (
    <Section id="design" title="Wiring design" badges={badges} defaultOpen={defaultOpen} persistKey={defaultOpen ? undefined : "deploy.connections.design"} className="wr-evidence">
      {e ? <EvidenceCard load={load} connections={connections} onRecord={onRecord} /> : <DesignNote load={load} fromLayout={fromLayout} />}
    </Section>
  );
}

/** The published design's body: three facts, the rest behind More details. */
export function EvidenceCard({ load, connections, onRecord }: { load: EvidenceLoad; connections: RawConnection[]; onRecord(id: string): void }) {
  const e = load.evidence;
  if (!e) return null;
  const alignment = evidenceAlignment(e, connections);
  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(e, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `wiring-design-${e.variant}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const p = e.power;
  const warn = loadWarning(load);
  return (
    <div className="wr-design" data-align={alignment.status}>
      <dl className="wr-design-facts">
        <div>
          <dt>Power at the grid</dt>
          <dd>
            <strong>{p.available ? kw(p.poi_w.value) : "No power model"}</strong>
            {p.available && <span className="muted">{n(p.modules.exporting)} of {n(p.modules.total)} units exporting · modelled</span>}
          </dd>
        </div>
        <div>
          <dt>Network</dt>
          <dd>
            <strong>{n(e.network.connections)} links</strong>
          </dd>
        </div>
        <div>
          <dt>Design materials</dt>
          <dd>
            <strong>
              {n(e.bom.cables.length)} cable type{e.bom.cables.length === 1 ? "" : "s"} · {n(e.bom.equipment.length)} equipment type{e.bom.equipment.length === 1 ? "" : "s"}
            </strong>
            {e.bom.unspecified_connections > 0 && (
              <span className="wr-design-warn">
                {n(e.bom.unspecified_connections)} run{e.bom.unspecified_connections === 1 ? " has" : "s have"} no cable chosen yet; not counted in lengths.
              </span>
            )}
          </dd>
        </div>
      </dl>
      {warn && (
        <p className="wr-evidence-warning" role="status">
          {warn}
        </p>
      )}
      <MoreDetails>
        {p.available && (
          <>
            <h3 className="wr-h3">Power losses</h3>
            <p className="wr-quiet">
              {n(p.modules.energised)} units energised, {n(p.modules.curtailed)} curtailed. Grid export: {p.poi_w.source}.
            </p>
            <div className="wr-evidence-table">
              <table className="table">
                <thead>
                  <tr>
                    <th>Stage</th>
                    <th className="num">Loss</th>
                    <th>Basis</th>
                  </tr>
                </thead>
                <tbody>
                  {p.losses.map((loss, i) => (
                    <tr key={i}>
                      <td>{loss.stage}</td>
                      <td className="num">{kw(loss.w.value)}</td>
                      <td>
                        <SourceStatus value={loss.w.source_status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <h3 className="wr-h3">Design materials</h3>
        <p className="wr-quiet">The design's own quantities. They overlap the site kit above, so don't add the two.</p>
        <div className="wr-evidence-table">
          <table className="table" aria-label="Design equipment">
            <thead>
              <tr>
                <th>Equipment</th>
                <th className="num">Quantity</th>
                <th>Basis</th>
              </tr>
            </thead>
            <tbody>
              {e.bom.equipment.map((item, i) => (
                <tr key={i}>
                  <td>{item.label}</td>
                  <td className="num">{n(item.count)}</td>
                  <td>
                    <SourceStatus value={item.source_status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="wr-evidence-table">
          <table className="table" aria-label="Design cables">
            <thead>
              <tr>
                <th>Cable</th>
                <th>Plane</th>
                <th className="num">Runs</th>
                <th className="num">Known length</th>
                <th>Cable choice</th>
              </tr>
            </thead>
            <tbody>
              {e.bom.cables.map((item, i) => (
                <tr key={i}>
                  <td>
                    {item.description}
                    <span className="wr-chips">
                      <Code value={item.spec_id} />
                      {item.part_number && <Code value={item.part_number} />}
                    </span>
                  </td>
                  <td>{PLANE_WORDS[item.plane] ?? statusWord(null, item.plane).label}</td>
                  <td className="num">{n(item.count)}</td>
                  <td className="num">
                    {metres(item.length_m)} <span className="muted">({statusWord("spec_status", item.length_source_status).label.toLowerCase()})</span>
                    {item.length_unknown > 0 && <span className="wr-design-warn">{n(item.length_unknown)} length{item.length_unknown === 1 ? "" : "s"} unknown</span>}
                  </td>
                  <td>
                    <SourceStatus value={item.spec_status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <dl className="wr-design-meta">
          <div>
            <dt>Published</dt>
            <dd>
              <When ts={e.publishedAt} />
            </dd>
          </div>
          <div>
            <dt>Simulation</dt>
            <dd>{scenarioName(e.scenario)}</dd>
          </div>
          <div>
            <dt>Design version</dt>
            <dd>
              <Code value={e.wiring_hash} truncate="middle" explain="The wiring model's fingerprint. Runs published from the same model carry the same one." />
            </dd>
          </div>
        </dl>
        <div className="wr-design-actions">
          <button type="button" className="btn ghost" onClick={() => onRecord(e.documentId)}>
            <FileText size={14} /> Open record
          </button>
          <button type="button" className="btn ghost" onClick={download}>
            <Download size={14} /> Download
          </button>
          <button type="button" className="btn ghost" onClick={() => openOutside(SOURCE)}>
            <ExternalLink size={14} /> Wiring model source
          </button>
        </div>
      </MoreDetails>
    </div>
  );
}
