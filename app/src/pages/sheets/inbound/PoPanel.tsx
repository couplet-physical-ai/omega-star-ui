// A NetSuite PO as Omegastar sees it: how far its lots have got, and the first ones that still need
// someone (the rest are a click away in the table). Lots without a PO have no panel: that group
// filters the table instead.

import { X } from "lucide-react";
import type { Part } from "../../../omega/data";
import { count, num, quantity, When } from "../../../ui/human";
import { StagePill } from "./LotPanel";
import { ZipPoReceipts, type ZipPoIndex } from "../../zip/integrations";
import { lotWords, NEEDS_ACTION, poTitle, STAGE_LABEL, STAGES, type PoGroup } from "./model";

const FIRST = 10;
const SEG: Record<string, string> = { expected: "pending", received: "info", quarantined: "warn", released: "ok", consumed: "done", scrapped: "bad" };

interface Props {
  g: PoGroup;
  parts: Map<string, Part>;
  onPick(lotId: string): void;
  onClose(): void;
  /** Show this PO's lots that need action in the table. */
  onShowAll(): void;
  sheet?: boolean;
  /** My Zip POs: the panel shows this PO's Zip receipts and invoice status when it is one of mine. */
  zip?: ZipPoIndex;
}

export function PoPanel({ g, parts, onPick, onClose, onShowAll, sheet, zip }: Props) {
  const open = g.lots.filter((l) => NEEDS_ACTION.includes(l.status));
  const stages = STAGES.filter((s) => g.counts[s]);
  return (
    <aside className={"lt-panel ord-panel" + (sheet ? " lt-sheet" : "")} aria-label={poTitle(g.key)}>
      <div className="lt-panel-head">
        <span className="eyebrow">NetSuite PO</span>
        <span className="spacer" />
        <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onClose}>
          <X aria-hidden />
        </button>
      </div>
      <h2>{poTitle(g.po ?? g.key)}</h2>
      <p className="sub">
        {[g.suppliers.join(", "), count(g.lots.length, "lot")].filter(Boolean).join(" · ")}
        {g.lastAt && (
          <>
            {" · "}
            <When ts={g.lastAt} prefix="updated" />
          </>
        )}
      </p>
      <div className="ord-stagebar" role="img" aria-label={stages.map((s) => `${num(g.counts[s])} ${STAGE_LABEL[s].toLowerCase()}`).join(", ")}>
        {stages.map((s) => (
          <span key={s} className={`seg ${SEG[s]}`} style={{ flexGrow: g.counts[s] }} title={`${num(g.counts[s])} ${STAGE_LABEL[s].toLowerCase()}`} />
        ))}
      </div>
      <p className="ord-po-counts">{stages.map((s) => `${num(g.counts[s])} ${STAGE_LABEL[s].toLowerCase()}`).join(" · ")}</p>
      {zip && <ZipPoReceipts poNumber={g.po} index={zip} />}
      <section className="lt-sec">
        <span className="eyebrow">Needs action</span>
        {open.length === 0 ? (
          <p className="lt-none">Nothing waiting on this PO.</p>
        ) : (
          <ul className="lt-list">
            {open.slice(0, FIRST).map((l) => {
              const w = lotWords(l, parts.get(l.part_id));
              return (
                <li key={l.id}>
                  <button type="button" className="lt-link grow ord-po-lot" onClick={() => onPick(l.id)}>
                    {w.name}
                    {w.unit && <span className="muted"> for {w.unit}</span>}
                  </button>
                  <span className="num">{quantity(Number(l.qty_received))}</span>
                  <StagePill lot={l} />
                </li>
              );
            })}
          </ul>
        )}
        {open.length > FIRST && (
          <button type="button" className="lt-link ord-more" onClick={onShowAll}>
            Show all {num(open.length)} in the table
          </button>
        )}
      </section>
    </aside>
  );
}
