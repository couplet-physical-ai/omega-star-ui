import { Download, ExternalLink, FileText, Network, Zap } from "lucide-react";
import type { RawConnection } from "./data";
import { fmtM } from "./data";
import { evidenceAlignment, type EvidenceLoad } from "./evidence";
import "./evidence.css";

const count = (value: number) => value.toLocaleString("en-US");
const watts = (value: number | null) => value === null ? "Unknown" : `${(value / 1000).toLocaleString("en-US", { maximumFractionDigits: 2 })} kW`;

export function EvidenceCard({ load, connections, onRecord }: {
  load: EvidenceLoad;
  connections: RawConnection[];
  onRecord(id: string): void;
}) {
  const e = load.evidence;
  if (!e) return (
    <section className="card wr-evidence" aria-label="Wiring design evidence">
      <h2>Power, network &amp; design BoM</h2>
      <p className="muted">{load.error ? `Design evidence is unavailable: ${load.error}` : "No wiring design evidence published for this site yet."}</p>
      <p className="wr-quiet">The wiring producer can publish its model here with <code>wiring omegastar-evidence</code>. Recorded cable operations and the site BOM remain separate.</p>
      {(load.rejected > 0 || load.truncated) && <p className="wr-evidence-warning" role="status">{load.rejected} invalid evidence documents ignored.{load.truncated && " Document history is partial."}</p>}
    </section>
  );
  const alignment = evidenceAlignment(e, connections);
  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(e, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `wiring-evidence-${e.variant}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <section className="card wr-evidence" aria-label="Wiring design evidence">
      <div className="wr-card-head">
        <h2>Power, network &amp; design BoM</h2>
        <span className="pill warn">Simulated design · {e.variant}</span>
      </div>
      <p className={`wr-evidence-${alignment.status === "aligned" ? "alignment" : "warning"}`} role="status">{alignment.message}</p>
      <div className="wr-evidence-metrics">
        <div><Zap size={18} aria-hidden /><h3>Modelled export at grid</h3><strong>{e.power.available ? watts(e.power.poi_w.value) : "Unavailable"}</strong>
          <p>{e.power.available ? `${e.power.poi_w.source_status} · ${count(e.power.modules.exporting)} / ${count(e.power.modules.total)} modules exporting` : "No power model for this variant"}</p>
        </div>
        <div><Network size={18} aria-hidden /><h3>Network design</h3><strong>{count(e.network.connections)} links</strong>
          <p>{count(e.network.endpoints)} endpoints · {count(e.network.rings)} rings</p>
        </div>
        <div><FileText size={18} aria-hidden /><h3>Design materials</h3><strong>{count(e.bom.cables.length)} cable specifications</strong>
          <p>{count(e.bom.equipment.length)} equipment types · quantities below</p>
          {e.bom.unspecified_connections > 0 && <p className="wr-evidence-warning">{count(e.bom.unspecified_connections)} connections have no cable specification and are excluded from cable quantities.</p>}
        </div>
      </div>
      <p className="wr-quiet">{e.power.note} {e.network.note}</p>
      {e.power.available && (
        <details className="wr-evidence-detail">
          <summary>Power basis &amp; loss budget</summary>
          <p className="wr-quiet">Grid export source: {e.power.poi_w.source}. {count(e.power.modules.energised)} modules energised; {count(e.power.modules.curtailed)} curtailed.</p>
          <div className="wr-evidence-table"><table className="table"><thead><tr><th>Stage</th><th>Loss</th><th>Source status</th><th>Basis</th></tr></thead>
            <tbody>{e.power.losses.map((loss, i) => <tr key={i}><td>{loss.stage}</td><td>{watts(loss.w.value)}</td><td>{loss.w.source_status}</td><td>{loss.w.source}</td></tr>)}</tbody>
          </table></div>
        </details>
      )}
      <details className="wr-evidence-detail">
        <summary>Design BoM · equipment &amp; cable schedule</summary>
        <p className="wr-quiet">{e.bom.note} Do not add these design quantities to the recorded site BOM below; they describe overlapping scope.</p>
        <div className="wr-evidence-table"><table className="table" aria-label="Design equipment BoM">
          <thead><tr><th>Equipment</th><th>Quantity</th><th>Source status</th></tr></thead>
          <tbody>{e.bom.equipment.map((item, i) => <tr key={i}><td>{item.label}<span className="wr-code">{item.type}</span></td><td>{count(item.count)} ea</td><td>{item.source_status}</td></tr>)}</tbody>
        </table></div>
        <div className="wr-evidence-table"><table className="table" aria-label="Design cable BoM">
          <thead><tr><th>Cable specification</th><th>Plane</th><th>Runs</th><th>Known length</th><th>Spec status</th></tr></thead>
          <tbody>{e.bom.cables.map((item, i) => <tr key={i}><td>{item.description}<span className="wr-code">{item.spec_id}{item.part_number ? ` · ${item.part_number}` : ""}</span></td><td>{item.plane}</td><td>{count(item.count)}</td><td>{fmtM(item.length_m)}<span className="wr-code">{item.length_source_status}</span>{item.length_unknown > 0 && <span className="wr-code">+ {count(item.length_unknown)} unknown lengths</span>}</td><td>{item.spec_status}</td></tr>)}</tbody>
        </table></div>
      </details>
      <div className="wr-evidence-source">
        <span>Published {new Date(e.publishedAt).toLocaleString()} · {e.scenario}</span>
        <code title={e.wiring_hash}>{e.wiring_hash}</code>
        <div className="cm-error-actions">
          <button className="btn ghost" onClick={() => onRecord(e.documentId)}><FileText size={14} /> Omegastar record</button>
          <button className="btn ghost" onClick={download}><Download size={14} /> Export evidence</button>
          <a className="btn ghost" href="https://github.com/Exowatt-ExoDyne/wiring" target="_blank" rel="noreferrer"><ExternalLink size={14} /> Source repository</a>
        </div>
      </div>
      {(load.rejected > 0 || load.truncated) && <p className="wr-evidence-warning" role="status">{load.rejected} invalid evidence documents ignored.{load.truncated && " History is partial; newer evidence may be outside this result."}</p>}
    </section>
  );
}
