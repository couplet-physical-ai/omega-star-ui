// The unit a fault or quality report is about: the unit itself and where it is now, what it's built into
// (only when it is), and the other units made with the same lot (which may have the same problem).

import { useMemo } from "react";
import { mirror, useIndex, useQuery, type FunctionalLocation, type InstalledAsset, type Page } from "../../../omega/data";
import { count, When } from "../../../ui/human";
import { GENEALOGY, TREE_PARAMS, whereUsedPath } from "../Genealogy";
import { unitWords } from "../serial/words";
import { useEntity } from "../useEntity";
import { EntityChip, RefTable, Section, type Col } from "../parts";
import { nbspPosition, positionWords, siteTitle } from "./text";

interface SiteRef {
  site_id: string;
  site_code: string;
  functional_location_code: string;
}

/** "Middle East deployment site · Block 00 · Row 0 · Unit 1" as a chip to the site. */
function WhereChip({ site }: { site: SiteRef | null }) {
  if (!site) return <span className="rec-muted">At the factory</span>;
  const name = siteTitle((mirror.row("sites", site.site_id) as { name?: string } | null)?.name) || site.site_code;
  const pos = positionWords(site.functional_location_code);
  return <EntityChip type="site" id={site.site_id} label={name} sub={pos || undefined} title={`${site.site_code} · open site`} />;
}

const NONE: InstalledAsset[] = [];

/** A unit chip that reads "P3 #0001" (the serial in its tooltip) once the serial has loaded. */
interface SerialNo {
  serial_no?: string;
}

export function UnitChip({ id }: { id: string }) {
  const { row } = useEntity<SerialNo>("serial", id);
  const no = row?.serial_no;
  const short = unitWords(no);
  return <EntityChip type="serial" id={id} label={short || undefined} title={no && short !== no ? `${no} · open unit` : undefined} />;
}

/** The unit, and where it's installed now (site and position) when it is; `siteId` (the record's own site, already a fact) isn't repeated. */
export function ThisUnit({ serialId, siteId, title = "This unit" }: { serialId: string; siteId?: string | null; title?: string }) {
  const bySerial = useIndex("installed_assets", (a) => a.serial_id);
  const now = (bySerial.get(serialId) ?? NONE).find((a) => !a.valid_to) ?? null;
  const fl = now ? (mirror.row("functional_locations", now.functional_location_id) as FunctionalLocation | null) : null;
  return (
    <Section title={title} id="unit">
      <p className="rec-line">
        <UnitChip id={serialId} />
        {now ? (
          <>
            installed{now.site_id === siteId ? " at this site" : <> at <EntityChip type="site" id={now.site_id} label={siteTitle((mirror.row("sites", now.site_id) as { name?: string } | null)?.name) || undefined} /></>}
            {fl && <span className="rec-pos" title={fl.code}>{nbspPosition(positionWords(fl.code))}</span>}
            <When ts={now.valid_from} prefix="since" />
          </>
        ) : (
          <span className="rec-muted">Not installed at a site.</span>
        )}
      </p>
    </Section>
  );
}

interface UsedIn {
  serial_id: string;
  serial_no: string;
  depth: number;
  current: boolean;
  site: SiteRef | null;
}

const usedCols: Col<UsedIn & { id: string }>[] = [
  { label: "Unit", cell: (r) => <UnitChip id={r.serial_id} /> },
  { label: "Where", cell: (r) => <WhereChip site={r.site} /> },
  { label: "", cell: (r) => (r.current ? null : <span className="rec-muted">Removed</span>), same: (r) => (r.current ? "" : "x") },
];

/** "Built into": the units this one is fitted into; nothing at all when it's a top-level unit. */
export function BuiltInto({ serialId }: { serialId: string }) {
  const q = useQuery<Page<UsedIn>>(whereUsedPath(serialId), TREE_PARAMS, { types: GENEALOGY });
  const rows = useMemo(() => (q.data?.items ?? []).map((r) => ({ ...r, id: `${r.serial_id}:${r.depth}` })), [q.data]);
  if (!rows.length) return null;
  return (
    <Section title="Built into" count={rows.length}>
      <RefTable rows={rows} cols={usedCols} empty="" caption="Units this one is built into" />
    </Section>
  );
}

interface AffectedUnit {
  serial_id: string;
  serial_no: string;
  status: string;
  site: SiteRef | null;
  consumed_at: string;
}

const siblingCols: Col<AffectedUnit & { id: string }>[] = [
  { label: "Unit", cell: (r) => <UnitChip id={r.serial_id} /> },
  { label: "Where", cell: (r) => <WhereChip site={r.site} /> },
  { label: "Used on", cell: (r) => <When ts={r.consumed_at} /> },
];

/** "Other units with this lot (may be affected)": every unit that used the lot, except `except`. */
export function LotSiblings({ lotId, except }: { lotId: string; except?: string | null }) {
  const q = useQuery<Page<AffectedUnit>>(`/lots/${lotId}/affected-units`, TREE_PARAMS, { types: GENEALOGY });
  const rows = useMemo(() => (q.data?.items ?? []).filter((r) => r.serial_id !== except).map((r) => ({ ...r, id: r.serial_id })), [q.data, except]);
  if (!q.data && q.loading) return <Section title="Other units with this lot"><div className="ent-loading" aria-busy="true" /></Section>;
  if (!rows.length) return null;
  return (
    <Section title="Other units with this lot" count={rows.length} sub={`${count(rows.length, "unit")} used the same lot and may have the same problem.`}>
      <RefTable rows={rows} cols={siblingCols} empty="" caption="Other units with this lot" />
    </Section>
  );
}
