// os.table (CONTRACT §6.4): a config collection (keyset pages, "Load more") or a query endpoint (offset pages)
// in a DataTable, with filters, search, and a drawer to view / create / edit / delete records.
import { useCollection, useEndpoint } from "@exowatt/omegastar-sdk";
import { Button, DataTable, Field, Glyph, SearchInput, Toolbar, ToolbarSpacer, type Column } from "@exowatt/omegastar-ui";
import { useMemo, useState, type ReactNode } from "react";
import { ErrorLine } from "../../ui/flow";
import { errorText } from "../../ui/human";
import type { ApiCollection, FieldSchema } from "../types";
import { defaultColumns, fieldTitle, formatValue, humanize, type Format } from "./fields";
import type { Row } from "./RecordForm";
import { collectionOf, endpointOf, outputFields, useApiSpec } from "./spec";
import { TableDrawer, type DrawerState } from "./TableDrawer";
import { useNodeProps, type SectionProps } from "./types";

export interface TableColumn {
  field: string;
  title?: string;
  format?: Format;
}

export interface TableProps {
  api: string;
  collection?: string;
  endpoint?: string;
  params?: Record<string, unknown>;
  columns?: TableColumn[];
  filters?: string[];
  search?: boolean;
  create?: boolean;
  edit?: boolean;
  delete?: boolean;
  open?: "drawer" | "none";
  pageSize?: number;
}

interface Data {
  rows: Row[];
  loading: boolean;
  error: unknown;
  refresh(): void;
  footer: ReactNode;
  /** An endpoint's own keys (its first row's), for default columns. */
  keys?: string[];
}

const PAGE = 25;
const clampPage = (n?: number) => Math.max(1, Math.min(Math.trunc(n ?? PAGE), 200));
const expandedTitle = (row: Row, field: string) => (row._expand as Record<string, { title?: string; code?: string }> | undefined)?.[field];

export function toColumns(cols: TableColumn[], fields: Record<string, FieldSchema>): Column<Row>[] {
  return cols.map((c) => ({
    id: c.field,
    title: c.title ?? fieldTitle(c.field, fields[c.field]),
    value: (r: Row) => r[c.field],
    render: (r: Row) => {
      const ex = expandedTitle(r, c.field);
      // A person without a name shows their email (the code).
      return ex?.title || ex?.code || formatValue(r[c.field], fields[c.field], c.format);
    },
    align: isNumeric(c, fields[c.field]) ? ("end" as const) : undefined,
  }));
}

const isNumeric = (c: TableColumn, f?: FieldSchema) =>
  c.format === "number" || c.format === "currency" || c.format === "percent" || f?.type === "integer" || f?.type === "number";

/** Ref fields to entity kinds and person fields among the columns: listed in `expand` so cells show titles, not ids. */
function expandOf(cols: TableColumn[], fields: Record<string, FieldSchema>): string | undefined {
  const refs = cols.map((c) => c.field).filter((n) => fields[n]?.type === "person" || (fields[n]?.type === "ref" && !fields[n].to?.startsWith("collection:")));
  return refs.length ? refs.join(",") : undefined;
}

function Filters({ names, fields, value, onChange }: { names: string[]; fields: Record<string, FieldSchema>; value: Record<string, string>; onChange(v: Record<string, string>): void }) {
  return names.map((n) => {
    const f = fields[n];
    const set = (v: string) => onChange({ ...value, [n]: v });
    const label = fieldTitle(n, f);
    if (f?.type === "enum") {
      return <Field key={n} type="select" label={label} hideLabel placeholder={`Any ${label.toLowerCase()}`} options={(f.values ?? []).map((v) => ({ value: v, label: humanize(v) }))} value={value[n] ?? ""} onChange={set} className="nc-filter" />;
    }
    return <Field key={n} label={label} hideLabel placeholder={label} value={value[n] ?? ""} onChange={set} className="nc-filter" />;
  });
}

function useCollectionData(p: TableProps, query: Record<string, string | number>): Data {
  const c = useCollection<Row>(p.api, p.collection ?? "", query);
  const footer = (
    <>
      <span role="status">{c.items.length.toLocaleString("en-US")} shown</span>
      {c.more && (
        <Button size="sm" onClick={c.next} pending={c.loading}>
          Load more
        </Button>
      )}
    </>
  );
  return { rows: c.items, loading: c.loading, error: c.error, refresh: c.refresh, footer };
}

interface QueryPage {
  items: Row[];
  next_offset: number | null;
}

function useEndpointData(p: TableProps, size: number): Data {
  const [offset, setOffset] = useState(0);
  const params = useMemo(() => ({ ...p.params, limit: size, offset }), [p.params, size, offset]);
  const e = useEndpoint<QueryPage | Row[]>(p.api, p.endpoint ?? "", params);
  const items = Array.isArray(e.data) ? e.data : (e.data?.items ?? []);
  const rows = items.map((r, i) => ({ ...r, id: r.id === undefined ? `#${i + offset}` : String(r.id) }));
  const next = Array.isArray(e.data) ? null : (e.data?.next_offset ?? null);
  const footer = (
    <>
      <span role="status">{rows.length ? `${offset + 1}–${offset + rows.length}` : "0"} shown</span>
      <span>
        <Button size="sm" disabled={offset === 0 || e.loading} onClick={() => setOffset(Math.max(0, offset - size))}>
          Previous
        </Button>{" "}
        <Button size="sm" disabled={next === null || e.loading} onClick={() => next !== null && setOffset(next)}>
          Next
        </Button>
      </span>
    </>
  );
  return { rows, loading: e.loading, error: e.error, refresh: e.refresh, footer, keys: Object.keys(items[0] ?? {}) };
}

function TableView({ p, data, columns, fields, coll, toolbar }: { p: TableProps; data: Data; columns: Column<Row>[]; fields: Record<string, FieldSchema>; coll: ApiCollection | null; toolbar: ReactNode }) {
  const [drawer, setDrawer] = useState<DrawerState>(null);
  const canOpen = !!coll && (p.open ?? "drawer") === "drawer";
  const title = coll?.title ?? humanize(p.collection ?? p.endpoint ?? "records");
  const create = coll && p.create ? (
    <Button variant="primary" icon={<Glyph name="plus" />} onClick={() => setDrawer({ mode: "create" })}>
      New {title.toLowerCase()}
    </Button>
  ) : null;
  return (
    <div className="nc-table">
      {(toolbar || create) && (
        <Toolbar label={`${title} tools`}>
          {toolbar}
          <ToolbarSpacer />
          {create}
        </Toolbar>
      )}
      <DataTable
        label={title}
        columns={columns}
        rows={data.rows}
        rowKey={(r) => r.id}
        rowLabel={coll?.title_field ? (r) => String(r[coll.title_field!] ?? r.id) : undefined}
        loading={data.loading}
        error={data.error ? errorText(data.error, { what: title.toLowerCase() }).title : null}
        onRetry={data.refresh}
        empty={`No ${title.toLowerCase()} yet`}
        onRowClick={canOpen ? (row) => setDrawer({ mode: "view", row }) : undefined}
        footer={data.footer}
      />
      {coll && <TableDrawer state={drawer} setState={setDrawer} api={p.api} collection={p.collection!} coll={coll} fields={fields} edit={!!p.edit} remove={!!p.delete} onChanged={data.refresh} />}
    </div>
  );
}

function CollectionTable({ p, coll }: { p: TableProps; coll: ApiCollection }) {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");
  const cols = useMemo(() => p.columns ?? defaultColumns(coll.fields).map((field) => ({ field })), [p.columns, coll]);
  const columns = useMemo(() => toColumns(cols, coll.fields), [cols, coll]);
  const query = useMemo(() => {
    const out: Record<string, string | number> = { limit: clampPage(p.pageSize) };
    for (const [k, v] of Object.entries(filters)) if (v) out[k] = v;
    if (q) out.q = q;
    const expand = expandOf(cols, coll.fields);
    if (expand) out.expand = expand;
    return out;
  }, [filters, q, p.pageSize, cols, coll]);
  const data = useCollectionData(p, query);
  const names = (p.filters ?? []).filter((n) => coll.fields[n]);
  const toolbar = names.length || p.search ? (
    <>
      <Filters names={names} fields={coll.fields} value={filters} onChange={setFilters} />
      {p.search && <SearchInput value={q} onChange={setQ} label={`Search ${(coll.title ?? p.collection ?? "").toLowerCase()}`} />}
    </>
  ) : null;
  return <TableView p={p} data={data} columns={columns} fields={coll.fields} coll={coll} toolbar={toolbar} />;
}

function EndpointTable({ p, out }: { p: TableProps; out: Record<string, FieldSchema> }) {
  const data = useEndpointData(p, clampPage(p.pageSize));
  const keys = (data.keys ?? []).join(",");
  const cols = useMemo(
    () => p.columns ?? (Object.keys(out).length ? Object.keys(out) : keys.split(",").filter(Boolean)).map((field) => ({ field })),
    [p.columns, out, keys],
  );
  return <TableView p={p} data={data} columns={toColumns(cols, out)} fields={out} coll={null} toolbar={null} />;
}

export function OsTable(props: SectionProps) {
  const p = useNodeProps<TableProps>(props);
  const { spec, error, retry } = useApiSpec(p.api);
  if (error) return <ErrorLine error={error} what={`the ${p.api} API`} onRetry={retry} />;
  if (!spec) return <p className="muted" role="status">Loading…</p>;
  const coll = collectionOf(spec, p.collection);
  if (coll) return <CollectionTable p={p} coll={coll} />;
  const ep = endpointOf(spec, p.endpoint);
  if (ep) return <EndpointTable p={p} out={outputFields(ep)} />;
  return <ErrorLine>{`Nothing named “${p.collection ?? p.endpoint ?? ""}” in ${p.api}`}</ErrorLine>;
}
