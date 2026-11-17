// procurement.inbound: what's arriving, what's waiting at receiving, and where it went (declutter
// DESIGN §5). One header (Sim, "N on hold", Export ▾, ⋯), the lot life as a strip (`stage=`, default
// Received when anything waits there), then lots grouped by arrival (PO, shipment or the supplier's
// day) or, once used, by the unit they went into. One line per lot; the code is on hover. Receive /
// Release for use / Put on hold stay in the lot panel (and a row's hover button), optimistic and resumable.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ListFilter, MoreHorizontal, Search } from "lucide-react";
import { GateSkeleton, SignInGate, useOsGate, type OsGate } from "../../shell/SignInGate";
import { data, parseOsError, useLookup, useRow, useTable, type Lot, type Part } from "../../omega/data";
import type { PageProps } from "../types";
import { count, MenuButton, statusWord, when, type MenuItemDef } from "../../ui/human";
import { Badge, FlowPage, GroupedList, PageHeader, StageStrip, toneOf, type GroupDef, type ListRow, type Mix, type Stage } from "../../ui/flow";
import { ErrorCard } from "./live/ErrorCard";
import { ExportMenu } from "./live/ExportMenu";
import { csvOf } from "./live/format";
import { LotPanel } from "./inbound/LotPanel";
import { PoPanel } from "./inbound/PoPanel";
import { useZipPoIndex } from "../zip/integrations";
import {
  ACTION_VERB,
  ACTIONS,
  byStageView,
  EXPORT_WIDTHS,
  filterLots,
  groupByPo,
  groupLots,
  HOLD_TONE,
  INB_HINT,
  INB_LABEL,
  INB_STAGES,
  lotWords,
  NEEDS_ACTION,
  stageCounts,
  stageFromParam,
  stageOfLot,
  supplierName,
  suppliersOf,
  toTable,
  waitingLong,
  type InbStage,
  type LotAction,
  type LotGroup,
} from "./inbound/model";
import { saveFile } from "./workbook/files";
import { encodeCsv, tableToXlsx } from "./workbook/xlsx";
import { useSections } from "../../platform/layout/hooks";
import { SectionList } from "../../platform/sections/SectionList";
import "./InventoryPage.css";
import "./InboundPage.css";

const byId = (p: Part) => p.id;
/** Sections: the lots list, the lot panel (its receipt block nested under it, see LotPanel) and the PO panel. */
const PAGE = "page:procurement.inbound";
const HOLD = toneOf(HOLD_TONE);
const TIP = "Supplier lots from arrival to use. A received lot waits for a check before it can be used.";
/** Up to this many lots, every group starts open. */
const OPEN_ALL_UNDER = 12;
/** Groups shown before "Show all N groups" (attention groups always show). */
const GROUP_CAP = 20;

interface PageFilter {
  q: string;
  supplier: string;
  hideSim: boolean;
}
const filterOf = (p: Record<string, string>): PageFilter => ({ q: p.q ?? "", supplier: p.supplier ?? "", hideSim: p.sim === "hide" });
const paramsOf = (f: PageFilter) => ({ q: f.q, supplier: f.supplier, sim: f.hideSim ? "hide" : "" });

function useInboundView(filter: PageFilter, stageParam: string | undefined, keep: string | null) {
  const lots = useTable("lots");
  const parts = useLookup("parts", byId);
  const searched = useMemo(() => {
    const base = filterLots(lots, { q: filter.q, supplier: filter.supplier, stage: "" }, parts);
    return filter.hideSim ? base.filter((l) => !lotWords(l, parts.get(l.part_id)).sim) : base;
  }, [lots, filter.q, filter.supplier, filter.hideSim, parts]);
  const counts = useMemo(() => stageCounts(searched), [searched]);
  const onHold = useMemo(() => searched.filter((l) => l.status === "quarantined").length, [searched]);
  const waiting = useMemo(() => {
    const now = Date.now();
    return searched.filter((l) => waitingLong(l, now)).length;
  }, [searched]);
  const stage = stageFromParam(stageParam, counts);
  const shown = useMemo(() => (stage ? searched.filter((l) => stageOfLot(l) === stage || l.id === keep) : byStageView(searched, "all", keep)), [searched, stage, keep]);
  const groups = useMemo(() => groupLots(shown, parts, stage === "consumed"), [shown, parts, stage]);
  const suppliers = useMemo(() => suppliersOf(lots), [lots]);
  const anySim = useMemo(() => lots.some((l) => lotWords(l, parts.get(l.part_id)).sim), [lots, parts]);
  const mixedSim = useMemo(() => anySim && lots.some((l) => !lotWords(l, parts.get(l.part_id)).sim), [lots, parts, anySim]);
  const allPos = useMemo(() => groupByPo(lots), [lots]);
  return { lots, parts, searched, counts, onHold, waiting, stage, shown, groups, suppliers, anySim, mixedSim, allPos };
}

function useSelection(params: Record<string, string>, setParams: PageProps["setParams"]) {
  const [sel, setSel] = useState<string | null>(params.sel || null);
  const [action, setActionState] = useState<LotAction | null>(params.action && ["receive", "release", "quarantine"].includes(params.action) ? (params.action as LotAction) : null);
  const setAction = useCallback(
    (a: LotAction | null) => {
      setActionState(a);
      setParams({ action: a ?? "" });
    },
    [setParams],
  );
  const select = useCallback(
    (key: string | null, a: LotAction | null = null) => {
      setSel(key);
      setActionState(a);
      setParams({ sel: key ?? "", action: a ?? "" });
    },
    [setParams],
  );
  // A link into a tab that's already open (Purchase orders → "Track lots", sel=po:…) moves the selection.
  const want = params.sel;
  useEffect(() => {
    if (want !== undefined) setSel(want || null);
  }, [want]);
  const isPo = !!sel?.startsWith("po:");
  return { sel, action, setAction, select, lotId: isPo ? null : sel, poKey: isPo ? sel : null };
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(1200);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || 1200));
    ro.observe(el);
    setW(el.clientWidth || 1200);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const syncErrorOf = (g: OsGate) => (g.signedIn && g.status.online && g.status.error ? parseOsError(g.status.error) : null);

/** The next lot after `id` (wrapping) in the list that still needs someone. */
function nextNeeding(lots: readonly Lot[], id: string): string | null {
  const i = lots.findIndex((l) => l.id === id);
  const order = [...lots.slice(i + 1), ...lots.slice(0, Math.max(0, i))];
  return order.find((l) => NEEDS_ACTION.includes(l.status))?.id ?? null;
}

/** "PCU power-stage kit for P3 #0100"; under its unit's group just "PCU power-stage kit". */
function lotTitle(l: Lot, part: Part | undefined, inUnit = false) {
  const w = lotWords(l, part);
  return `${w.name}${w.unit && !inUnit ? ` for ${w.unit}` : ""}`;
}

const lotAt = (l: Lot) => (l.status === "consumed" ? l.updated_at : l.received_at);

/** The row's one fact: "×4" when more than one, and when it arrived (or was used) if its group's lots differ. */
function lotFact(l: Lot, withTime: boolean) {
  const qty = Number(l.qty_received) || 0;
  const at = withTime ? lotAt(l) : null;
  return [qty > 1 ? `×${qty.toLocaleString("en-US")}` : "", at ? when(at).rel : ""].filter(Boolean).join(" · ");
}

/** A row's status badge: dropped when the stage already says it (Received keeps "On hold"). */
function lotBadge(l: Lot, stage: InbStage | null) {
  if (stage && l.status === stage) return null;
  const w = statusWord("lot", l.status);
  return (
    <Badge tone={toneOf(w.tone)} tip={w.meaning || undefined} plain>
      {w.label}
    </Badge>
  );
}

const groupMix = (g: LotGroup, stage: InbStage | null): Mix[] => [
  { label: "on hold", count: g.counts.quarantined, tone: HOLD },
  { label: "waiting 2 d+", count: g.waiting, tone: "warn" },
  ...(stage ? [] : [{ label: "to check", count: g.counts.received - g.waiting, tone: "info" as const }, { label: "expected", count: g.counts.expected, tone: "neutral" as const }]),
];

function groupFact(g: LotGroup) {
  if (!g.lastAt) return g.counts.expected === g.lots.length ? "Not here yet" : "";
  // Mid-sentence: "Arrived yesterday 16:43", not "Arrived Yesterday".
  const d = when(g.lastAt).rel.replace(/^(Yesterday|Today|Tomorrow)\b/, (w) => w.toLowerCase());
  return g.counts.consumed === g.lots.length ? `Used ${d}` : `Arrived ${d}`;
}

export default function InboundPage({ tab, setParams, open }: PageProps) {
  const params = tab.page.params ?? {};
  const [filter, setFilterState] = useState<PageFilter>(() => filterOf(params));
  const setFilter = (f: PageFilter) => {
    setFilterState(f);
    setParams(paramsOf(f));
  };
  const [stageParam, setStageParam] = useState<string | undefined>(params.stage || undefined);
  const linkStage = params.stage;
  useEffect(() => {
    if (linkStage) setStageParam(linkStage);
  }, [linkStage]);
  const s = useSelection(params, setParams);
  const v = useInboundView(filter, stageParam, s.lotId);
  const gate = useOsGate();
  const [rootRef, width] = useWidth();
  const selLot = useRow("lots", s.lotId);
  const shownIds = useSections(PAGE).map((n) => n.id);
  const selPo = s.poKey ? v.allPos.find((g) => g.po && `po:${g.key}` === s.poKey) : undefined;
  const { select } = s;
  const lotShown = !!selLot && shownIds.includes("lot");
  const poShown = !selLot && !!selPo && shownIds.includes("po");
  const panel = lotShown || poShown;
  const sheet = width < 900;
  const syncError = syncErrorOf(gate);
  const flat = useMemo(() => v.groups.flatMap((g) => g.lots), [v.groups]);
  const next = selLot ? nextNeeding(flat, selLot.id) : null;
  const canWrite = gate.signedIn;
  const zip = useZipPoIndex(gate.signedIn);

  const pickStage = (k: string | null) => {
    const raw = k ?? "all";
    setStageParam(raw);
    setParams({ stage: raw });
  };
  const stages: Stage[] = INB_STAGES.map((k) => ({
    key: k,
    label: INB_LABEL[k],
    count: v.counts[k],
    hint: INB_HINT[k],
    ...(k === "received" && v.onHold ? { attention: v.onHold, attentionLabel: "on hold", attentionTone: HOLD } : {}),
  }));

  const rowOf = (g: LotGroup, withTime: boolean) => (l: Lot): ListRow => {
    const part = v.parts.get(l.part_id);
    const a = (ACTIONS[l.status] ?? []).find((x) => x !== "quarantine");
    return {
      key: l.id,
      title: lotTitle(l, part, g.kind === "unit"),
      badge: lotBadge(l, v.stage),
      sim: v.mixedSim && lotWords(l, part).sim,
      fact: lotFact(l, withTime),
      hint: `${l.lot_code}${l.supplier ? ` · ${supplierName(l.supplier)}` : ""}`,
      selected: s.lotId === l.id,
      onOpen: () => select(l.id),
      actions:
        a && canWrite ? (
          <button type="button" className="btn ghost" aria-label={`${a === "release" ? "Release" : ACTION_VERB[a]}… ${lotTitle(l, part)}`} onClick={() => select(l.id, a)}>
            {a === "release" ? "Release…" : `${ACTION_VERB[a]}…`}
          </button>
        ) : undefined,
    };
  };
  const few = v.shown.length <= OPEN_ALL_UNDER || v.groups.length === 1;
  const poAction = (g: LotGroup) =>
    g.kind === "po" ? (
      <button type="button" className="btn ghost" onClick={() => select(g.key)}>
        PO progress
      </button>
    ) : undefined;
  const groups: GroupDef[] = v.groups.map((g) => ({
    key: g.key,
    label: g.label,
    // A row says when only if its group's lots came in (or were used) at different times.
    rows: g.lots.map(rowOf(g, new Set(g.lots.map((l) => (lotAt(l) ?? "").slice(0, 13))).size > 1)),
    mix: groupMix(g, v.stage),
    fact: groupFact(g),
    attention: g.attention,
    open: few || g.lots.some((l) => l.id === s.lotId) || s.poKey === g.key,
    action: poAction(g),
  }));

  const exportAs = async (ext: "xlsx" | "csv") => {
    const table = toTable(flat, v.parts);
    const name = `Inbound lots ${new Date().toISOString().slice(0, 10)}.${ext}`;
    return saveFile(name, ext === "csv" ? encodeCsv(csvOf(table)) : tableToXlsx("Inbound lots", table, EXPORT_WIDTHS));
  };
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const flash = (text: string, bad = false) => {
    setNote({ text, bad });
    setTimeout(() => setNote((n) => (n?.text === text ? null : n)), 6000);
  };
  const exportRun = (ext: "xlsx" | "csv") => () =>
    void exportAs(ext).then(
      (where) => where && flash(`Exported ${count(flat.length, "lot")} to ${where}`),
      (e) => flash(`Couldn't export: ${e instanceof Error ? e.message : String(e)}`, true),
    );
  const more: MenuItemDef[] = [{ key: "refresh", label: "Refresh from Omega Star", onSelect: () => void data.syncNow() }];

  const list = (
    <div className="inb-list">
      <GroupedList
        key={v.stage ?? "all"}
        groups={groups}
        label="Inbound lots"
        rowCap={50}
        groupCap={GROUP_CAP}
        flush
        empty={<EmptyLine total={v.lots.length} filter={filter} stage={v.stage} onAll={() => pickStage(null)} onClear={() => setFilter({ q: "", supplier: "", hideSim: false })} />}
      />
    </div>
  );
  const lotPanel = selLot ? (
    <LotPanel lot={selLot} action={s.action} setAction={s.setAction} open={open} onClose={() => select(null)} canWrite={canWrite} onNext={next ? () => select(next) : undefined} sheet={sheet} mixedSim={v.mixedSim} />
  ) : null;
  const poPanel = !selLot && selPo ? (
    <PoPanel g={selPo} parts={v.parts} onPick={(id) => select(id)} onClose={() => select(null)} onShowAll={() => (setFilter({ ...filter, q: selPo.po ?? "" }), pickStage(null), select(null))} sheet={sheet} zip={zip} />
  ) : null;
  const side = lotShown ? lotPanel : poShown ? poPanel : null;

  return (
    <FlowPage width="wide" className={"inb" + (panel ? " has-panel" : "") + (sheet ? " is-sheet" : "")}>
      <PageHeader
        title="Inbound"
        sim={v.anySim}
        badges={
          v.onHold > 0 ? (
            <Badge tone={HOLD} count={v.onHold} tip="Lots kept out of builds until someone releases them.">
              on hold
            </Badge>
          ) : null
        }
        tip={TIP}
        actions={
          gate.signedIn
            ? [
                <ExportMenu
                  key="export"
                  title="The lots in this view"
                  disabled={!flat.length}
                  items={[
                    { label: "Spreadsheet (.xlsx)", run: exportRun("xlsx") },
                    { label: "CSV (.csv)", run: exportRun("csv") },
                  ]}
                />,
                <MenuButton key="more" label="More" button={<MoreHorizontal aria-hidden />} buttonClass="btn icon" align="end" items={more} />,
              ]
            : undefined
        }
      />
      <div className="inb-body" ref={rootRef}>
        <SignInGate skeleton={<GateSkeleton rows={10} />}>
          <StageStrip stages={stages} value={v.stage} onSelect={pickStage} label="Lot stages" noun="lot" tools={<Tools filter={filter} setFilter={setFilter} suppliers={v.suppliers} mixedSim={v.mixedSim} />} />
          {syncError && <ErrorCard error={syncError} since={gate.status.lastSyncAt} stale={v.lots.length > 0} onRetry={() => void data.syncNow()} />}
          {sheet && side ? (
            <div className="inb-sheet">{side}</div>
          ) : (
            <div className="lt-main inb-main">
              <SectionList address={PAGE} render={{ lots: () => list, lot: () => lotPanel, po: () => poPanel }} />
            </div>
          )}
        </SignInGate>
      </div>
      {note && (
        <div className={"inv-toast" + (note.bad ? " bad" : "")} role="status" title={note.text}>
          {note.text}
        </div>
      )}
    </FlowPage>
  );
}

function EmptyLine({ total, filter, stage, onAll, onClear }: { total: number; filter: PageFilter; stage: InbStage | null; onAll(): void; onClear(): void }) {
  if (!total) return <>Nothing arriving yet. Lots appear here when a NetSuite PO is linked.</>;
  if (filter.q || filter.supplier || filter.hideSim)
    return (
      <>
        No lots match.{" "}
        <button type="button" className="btn ghost" onClick={onClear}>
          Clear filters
        </button>
      </>
    );
  if (stage)
    return (
      <>
        No lots {INB_LABEL[stage].toLowerCase()} right now.{" "}
        <button type="button" className="btn ghost" onClick={onAll}>
          Show all
        </button>
      </>
    );
  return <>No lots.</>;
}

/** The strip's filter row: search, and a Filter menu when there's more than one supplier or real and simulated lots mix. */
function Tools({ filter, setFilter, suppliers, mixedSim }: { filter: PageFilter; setFilter(f: PageFilter): void; suppliers: string[]; mixedSim: boolean }) {
  const items: MenuItemDef[] = [];
  if (suppliers.length > 1) {
    items.push({ key: "sup:", label: "All suppliers", checked: !filter.supplier, onSelect: () => setFilter({ ...filter, supplier: "" }) });
    for (const s of suppliers) items.push({ key: `sup:${s}`, label: supplierName(s), checked: filter.supplier === s, onSelect: () => setFilter({ ...filter, supplier: s }) });
  }
  if (mixedSim || filter.hideSim) items.push({ key: "sim", label: "Show simulated lots", checked: !filter.hideSim, separator: items.length > 0, onSelect: () => setFilter({ ...filter, hideSim: !filter.hideSim }) });
  const active = (filter.supplier ? 1 : 0) + (filter.hideSim ? 1 : 0);
  return (
    <>
      <div className="lt-search inv-search">
        <Search aria-hidden />
        <input className="field" type="search" placeholder="Search part, lot or PO" aria-label="Search lots" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
      </div>
      {items.length > 0 && (
        <MenuButton
          label="Filter"
          buttonClass={"btn ghost inv-filter" + (active ? " on" : "")}
          align="end"
          items={items}
          button={
            <>
              <ListFilter aria-hidden /> Filter{active ? <span className="h-count">{active}</span> : null}
            </>
          }
        />
      )}
    </>
  );
}
