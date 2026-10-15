// A NetSuite PO reference as Omegastar sees it: the lots registered against it, by stage.

import { X } from "lucide-react";
import type { Part } from "../../../omega/data";
import { fmtQty, fmtStamp } from "../live/format";
import { StagePill } from "./LotPanel";
import { STAGE_LABEL, STAGE_TONE, STAGES, type PoGroup } from "./model";

interface Props {
  g: PoGroup;
  parts: Map<string, Part>;
  onPick(lotId: string): void;
  onClose(): void;
}

export function PoPanel({ g, parts, onPick, onClose }: Props) {
  return (
    <aside className="lt-panel ord-panel" aria-label={`PO ${g.key}`}>
      <div className="lt-panel-head">
        <span className="eyebrow">NetSuite PO</span>
        <span className="spacer" />
        <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onClose}>
          <X aria-hidden />
        </button>
      </div>
      <h2 className="mono">{g.po ?? "No PO reference"}</h2>
      <p className="sub">{g.suppliers.join(", ") || "No supplier recorded"}</p>
      <div className="ord-stagebar" role="img" aria-label={STAGES.filter((s) => g.counts[s]).map((s) => `${g.counts[s]} ${STAGE_LABEL[s]}`).join(", ")}>
        {STAGES.filter((s) => g.counts[s]).map((s) => (
          <span key={s} className={`seg ${STAGE_TONE[s] || "done"}`} style={{ flexGrow: g.counts[s] }} title={`${g.counts[s]} ${STAGE_LABEL[s]}`} />
        ))}
      </div>
      <dl className="lt-kv">
        {STAGES.filter((s) => g.counts[s]).map((s) => (
          <Count key={s} label={STAGE_LABEL[s]} n={g.counts[s]} />
        ))}
        <dt>Last activity</dt>
        <dd>{fmtStamp(g.lastAt)}</dd>
      </dl>
      <section className="lt-sec">
        <span className="eyebrow">Lots</span>
        <ul className="lt-list">
          {g.lots.map((l) => (
            <li key={l.id}>
              <button type="button" className="lt-link mono" onClick={() => onPick(l.id)}>
                {l.lot_code}
              </button>
              <span className="grow muted">{parts.get(l.part_id)?.part_number ?? ""}</span>
              <span className="num">{fmtQty(Number(l.qty_received))}</span>
              <StagePill lot={l} />
            </li>
          ))}
        </ul>
      </section>
      <p className="lt-none">The PO's lines, prices and payment are in NetSuite / Zip; Omegastar keeps the PO reference on each lot it receives.</p>
    </aside>
  );
}

const Count = ({ label, n }: { label: string; n: number }) => (
  <>
    <dt>{label}</dt>
    <dd>{n}</dd>
  </>
);
