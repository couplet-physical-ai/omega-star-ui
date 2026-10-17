// "Wiring design": the published wiring model for this site (simulated power, network and design
// materials), after the cable progress and materials. One line says what it is and whether the runs
// follow it; the loss budget, design materials, version hash and source sit behind More details.

import { Download, ExternalLink, FileText } from "lucide-react";
import { Code, MoreDetails, SimBadge, Status, Term, When, scenarioName, statusWord } from "../../ui/human";
import type { RawConnection } from "./data";
import { metres } from "./design";
import { evidenceAlignment, type EvidenceLoad, type EvidencePlane } from "./evidence";
import "./evidence.css";

const n = (value: number) => value.toLocaleString("en-US");
const kw = (w: number | null) => (w === null ? "Unknown" : `${(w / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })} kW`);

const PLANE_WORDS: Record<EvidencePlane, string> = { power_ac: "AC power", power_dc: "DC power", control: "Control", network: "Network", ground: "Ground" };

/** How the published runs relate to this design, in words. */
const ALIGN_WORDS = { aligned: "Matches the cable runs", mismatch: "The runs come from a different design version", unverified: "Can't tell which design the runs follow" } as const;

/** Evidence source statuses read through the spec_status words (derived → Calculated, unresolved → Not chosen yet). */
const SourceStatus = ({ value }: { value: string }) => <Status entity="spec_status" value={value} />;

/** The design's evidence problems (unreadable, invalid documents) as one quiet line; nothing when all is well. */
export function DesignNote({ load, fromLayout = false }: { load: EvidenceLoad; /** The runs on the page come from the site layout (designed, none published). */ fromLayout?: boolean }) {
  if (load.evidence) return null;
  if (!load.error && !load.rejected && !load.truncated) {
    const term = <Term name="wiring design" def="The wiring model's power, network and cable plan for this site. The wiring tool publishes it to Omega Star; until then this page shows the runs and the kit only.">wiring design</Term>;
    return fromLayout ? (
      <p className="wr-quiet">No electrical {term} is published for this site yet: the runs above come from the site layout.</p>
    ) : (
      <p className="wr-quiet">No {term} published for this site.</p>
    );
  }
  return (
    <p className="wr-evidence-warning" role="status">
      {load.error ? "Couldn't read the wiring design. " : ""}
      {load.rejected ? `${n(load.rejected)} wiring design ${load.rejected === 1 ? "document was" : "documents were"} unreadable and left out. ` : ""}
      {load.truncated ? "Older design history wasn't read." : ""}
    </p>
  );
}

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
  const line = [
    ALIGN_WORDS[alignment.status],
    p.available ? `${kw(p.poi_w.value)} at the grid (modelled)` : "",
    `${n(e.network.connections)} network link${e.network.connections === 1 ? "" : "s"}`,
  ].filter(Boolean);
  return (
    <section className="card wr-evidence" aria-labelledby="wr-design-h">
      <div className="wr-card-head">
        <h2 id="wr-design-h">Wiring design</h2>
        <SimBadge scenario={e.scenario} />
      </div>
      <p className="wr-design-line" role="status" data-align={alignment.status}>
        {line.join(" · ")}
      </p>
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
          <button className="btn ghost" onClick={() => onRecord(e.documentId)}>
            <FileText size={14} /> Open record
          </button>
          <button className="btn ghost" onClick={download}>
            <Download size={14} /> Download
          </button>
          <a className="btn ghost" href="https://github.com/Exowatt-ExoDyne/wiring" target="_blank" rel="noreferrer">
            <ExternalLink size={14} /> Wiring model source
          </a>
        </div>
      </MoreDetails>
      {(load.rejected > 0 || load.truncated) && (
        <p className="wr-evidence-warning" role="status">
          {load.rejected > 0 && `${n(load.rejected)} unreadable design ${load.rejected === 1 ? "document was" : "documents were"} left out. `}
          {load.truncated && "Older design history wasn't read; a newer design may exist."}
        </p>
      )}
    </section>
  );
}
