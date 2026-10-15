// The read-only "InvenTree (warehouse)" group a part line shows in Procurement: InvenTree's on
// hand, its suppliers (supplier · SKU · MPN) and a link, shown beside Omegastar's records.

import { ExternalLink } from "lucide-react";
import { fmtQty } from "./format";
import type { Column } from "./DataTable";
import { useWarehouse, type ItSupplier, type PartRef, type Warehouse } from "./inventree";
import "./Warehouse.css";

export const WAREHOUSE_GROUP = "InvenTree (warehouse)";

const supplierText = (s: ItSupplier) => [s.supplier, s.sku, s.mpn].filter(Boolean).join(" · ");

const QUIET_TITLE: Record<Exclude<Warehouse["kind"], "ok">, string> = {
  none: "Not in InvenTree",
  "signed-out": "Sign in to Omegastar to see InvenTree",
  unavailable: "InvenTree unavailable",
};

/** A cell with no number: one muted dash, the reason on hover (the rows stay quiet). */
function Quiet({ w }: { w: Warehouse | null }) {
  if (!w) return <span className="it-wh-skel" aria-label="Loading InvenTree" />;
  if (w.kind === "ok") return null;
  const title = w.kind === "unavailable" ? w.why : QUIET_TITLE[w.kind];
  return (
    <span className="muted it-wh-quiet" title={title} aria-label={QUIET_TITLE[w.kind]}>
      —
    </span>
  );
}

/** The panel line spells the reason out once. */
function QuietLine({ w }: { w: Warehouse | null }) {
  if (!w || w.kind === "ok" || w.kind === "signed-out") return <Quiet w={w} />;
  return <span className="muted it-wh-quiet">{QUIET_TITLE[w.kind]}</span>;
}

export function WarehouseQty({ part }: { part: PartRef | null }) {
  const w = useWarehouse(part);
  if (w?.kind !== "ok") return <Quiet w={w} />;
  return (
    <span title={w.truncated ? "InvenTree has more stock items than this total reads" : "On hand in InvenTree"}>
      {w.total === null ? "—" : fmtQty(w.total)}
      {w.units && <span className="it-wh-uom">{w.units}</span>}
    </span>
  );
}

export function WarehouseSuppliers({ part }: { part: PartRef | null }) {
  const w = useWarehouse(part);
  if (w?.kind !== "ok") return w ? null : <Quiet w={w} />;
  if (!w.suppliers.length) return <span className="muted">No supplier parts</span>;
  const all = w.suppliers.map(supplierText).filter(Boolean);
  return (
    <span title={all.join("\n")}>
      {all[0]}
      {all.length > 1 && <span className="muted"> +{all.length - 1}</span>}
    </span>
  );
}

export function WarehouseLink({ part }: { part: PartRef | null }) {
  const w = useWarehouse(part);
  if (w?.kind !== "ok" || !w.url) return null;
  return (
    <a className="it-wh-open" href={w.url} target="_blank" rel="noopener noreferrer" title={`Open in InvenTree (part #${w.id})`} aria-label="Open in InvenTree" onClick={(e) => e.stopPropagation()}>
      <ExternalLink aria-hidden />
    </a>
  );
}

/** The group's three columns for a DataTable whose rows have a part (null: no part on this row). */
export function warehouseColumns<R>(refOf: (r: R) => PartRef | null): Column<R>[] {
  return [
    { key: "it-qty", group: WAREHOUSE_GROUP, label: "On hand", width: "96px", num: true, cell: (r) => <WarehouseQty part={refOf(r)} /> },
    { key: "it-sup", group: WAREHOUSE_GROUP, label: "Supplier part", width: "minmax(150px, 1fr)", cell: (r) => <WarehouseSuppliers part={refOf(r)} /> },
    { key: "it-open", group: WAREHOUSE_GROUP, label: "", width: "40px", cell: (r) => <WarehouseLink part={refOf(r)} /> },
  ];
}

/** One line item's group as a compact line (the Purchase orders panel). */
export function WarehouseLine({ part }: { part: PartRef }) {
  const w = useWarehouse(part);
  return (
    <div className="it-wh-line" aria-label={`${WAREHOUSE_GROUP} for ${part.partNumber}`}>
      <span className="it-wh-tag">{WAREHOUSE_GROUP}</span>
      {w?.kind === "ok" ? (
        <>
          <span>
            <b>
              <WarehouseQty part={part} />
            </b>{" "}
            on hand
          </span>
          <span className="it-wh-sup">
            <WarehouseSuppliers part={part} />
          </span>
          {w.url && (
            <a className="it-wh-link" href={w.url} target="_blank" rel="noopener noreferrer">
              Open in InvenTree <ExternalLink aria-hidden />
            </a>
          )}
        </>
      ) : (
        <QuietLine w={w} />
      )}
    </div>
  );
}
