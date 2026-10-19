// InvenTree's live view of a part (GET /parts/{id}/inventree, fetched when the panel opens).
// Shown side by side with Omegastar's records, never merged into them.

import { ExternalLink, RotateCw } from "lucide-react";
import { useQuery } from "../../../omega/data";
import { Code, quantity } from "../../../ui/human";
import { OutsideLink } from "../live/OutsideLink";

interface ItLocation {
  location_id: number | null;
  location_path: string | null;
  quantity: number;
}
interface ItSupplier {
  supplier: string | null;
  sku: string | null;
  mpn: string | null;
}
export interface ItPart {
  id: number;
  ipn: string | null;
  name: string | null;
  description: string | null;
  revision: string | null;
  category_path: string | null;
  units: string | null;
  active: boolean;
  in_stock: number | null;
  url: string | null;
  stock?: { total: number; by_location: ItLocation[]; truncated?: boolean };
  suppliers?: ItSupplier[];
}
export interface PartInventree {
  part_id: string;
  part_number: string;
  link: { inventree_part_id: number; matched_by: string } | null;
  inventree: ItPart | null;
}

const MATCHED: Record<string, string> = { attr: "Linked on the part", ipn: "Matched by part number (IPN)" };

function errorText(status: number): string {
  if (status === 503) return "InvenTree isn't connected to Omega Star.";
  if (status === 502) return "InvenTree didn't answer.";
  return "Couldn't reach InvenTree.";
}

export function InvenTreeBody({ partId, partNumber }: { partId: string; partNumber: string }) {
  const q = useQuery<PartInventree>(`/parts/${partId}/inventree`, undefined, { maxAgeMs: 30_000, types: ["parts"] });
  if (q.loading && !q.data)
    return (
      <div className="lt-skel" aria-busy="true" aria-label="Loading InvenTree">
        <span style={{ width: "70%" }} />
        <span style={{ width: "50%" }} />
        <span style={{ width: "60%" }} />
      </div>
    );
  if (q.error && !q.data)
    return (
      <p className="lt-none" title={q.error.message}>
        {errorText(q.error.status)}
      </p>
    );
  const it = q.data?.inventree;
  if (!q.data?.link || !it)
    return (
      <p className="lt-none" title={`No InvenTree part has the part number ${partNumber}`}>
        Not linked to InvenTree.
      </p>
    );
  return <ItCard it={it} link={q.data.link} stale={q.stale} />;
}

function ItCard({ it, link, stale }: { it: ItPart; link: { inventree_part_id: number; matched_by: string }; stale: boolean }) {
  const stock = it.stock;
  return (
    <div className="inv-it-card">
      <div className="lt-sec-head">
        <b>{it.name ?? `InvenTree #${it.id}`}</b>
        <span className="spacer" />
        {stale && <RotateCw className="inv-it-spin" aria-label="Refreshing" />}
        {it.url && (
          <OutsideLink className="btn ghost inv-it-open" href={it.url}>
            Open in InvenTree <ExternalLink aria-hidden />
          </OutsideLink>
        )}
      </div>
      <dl className="lt-kv">
        <dt>InvenTree part</dt>
        <dd>
          <Code value={`#${link.inventree_part_id}`} noCopy explain="The part's number in InvenTree" />
          {it.ipn ? <> · part number <Code value={it.ipn} /></> : null}
        </dd>
        <dt>Link</dt>
        <dd>{MATCHED[link.matched_by] ?? link.matched_by}</dd>
        {it.category_path && (
          <>
            <dt>Category</dt>
            <dd>{it.category_path}</dd>
          </>
        )}
        <dt>In stock there</dt>
        <dd className="num-left">
          <b>{quantity(stock?.total ?? it.in_stock, it.units)}</b>
        </dd>
      </dl>
      {stock && stock.by_location.length > 0 && (
        <ul className="lt-list">
          {stock.by_location.map((l, i) => (
            <li key={`${l.location_id ?? "none"}-${i}`}>
              <span className="grow">{l.location_path ?? "No location"}</span>
              <span className="num">{quantity(l.quantity, it.units)}</span>
            </li>
          ))}
        </ul>
      )}
      {stock?.truncated && <p className="lt-none">InvenTree has more stock items than this summary reads.</p>}
      {(it.suppliers?.length ?? 0) > 0 && (
        <p className="lt-none">Suppliers: {it.suppliers!.map((s) => [s.supplier, s.sku].filter(Boolean).join(" ")).join(" · ")}</p>
      )}
      <p className="lt-none inv-it-note">Read live from InvenTree. Separate from Omega Star's numbers above; neither changes the other.</p>
    </div>
  );
}
