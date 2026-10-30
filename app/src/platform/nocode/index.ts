// The generic no-code components (`os.*`, CONTRACT §6.4), registered once in the component registry with the
// props hints the "+ Add section" form shows. `cfg:` pages render through os.page (pageHost.tsx).
import "./nocode.css";
import type { AnyComponent, ComponentKind } from "../registry";
import { registerComponent } from "../registry";
import type { FieldSchema } from "../types";

type Hint = Record<string, FieldSchema>;

const str = (title: string, required = false): FieldSchema => ({ type: "string", title, required });
const bool = (title: string): FieldSchema => ({ type: "boolean", title });
const names = (title: string): FieldSchema => ({ type: "array", title, items: { type: "string" } });
const api = str("API", true);

interface Def {
  ref: string;
  kind: ComponentKind;
  title: string;
  load(): Promise<AnyComponent>;
  propsHint: Hint;
}

const DEFS: Def[] = [
  { ref: "os.page", kind: "page", title: "Page", load: () => import("./Containers").then((m) => m.OsPage), propsHint: {} },
  {
    ref: "os.table", kind: "section", title: "Table", load: () => import("./Table").then((m) => m.OsTable),
    propsHint: {
      api, collection: str("Collection"), endpoint: str("Endpoint"), params: { type: "object", title: "Endpoint params" },
      columns: { type: "array", title: "Columns", items: { type: "object", fields: { field: str("Field", true), title: str("Title"), format: { type: "enum", values: ["text", "number", "currency", "percent", "date", "datetime"] } } } },
      filters: names("Filters"), search: bool("Search box"), create: bool("Create"), edit: bool("Edit"), delete: bool("Delete"),
      open: { type: "enum", title: "Row opens", values: ["drawer", "none"], default: "drawer" }, pageSize: { type: "integer", title: "Page size", min: 1, max: 200, default: 25 },
    },
  },
  {
    ref: "os.form", kind: "section", title: "Form", load: () => import("./FormSection").then((m) => m.OsForm),
    propsHint: {
      api, collection: str("Collection", true), mode: { type: "enum", title: "Mode", values: ["create", "edit"], default: "create" }, id: str("Record id"),
      fields: names("Fields"), submitLabel: str("Button label"), then: { type: "json", title: "After saving", description: '"reset", "close" or {"page": "<kind>"}' },
    },
  },
  { ref: "os.record", kind: "section", title: "Record", load: () => import("./Record").then((m) => m.OsRecord), propsHint: { api, collection: str("Collection", true), id: str("Record id", true), fields: names("Fields") } },
  {
    ref: "os.stat", kind: "widget", title: "Number", load: () => import("./Stat").then((m) => m.OsStat),
    propsHint: {
      api, endpoint: str("Endpoint"), collection: str("Collection"), field: str("Field"), agg: { type: "enum", title: "Aggregate", values: ["count", "sum", "min", "max"], default: "count" },
      label: str("Label", true), format: { type: "enum", title: "Format", values: ["number", "currency", "percent"] }, tone: { type: "enum", title: "Tone", values: ["neutral", "good", "warn", "bad", "info"] },
    },
  },
  {
    ref: "os.list", kind: "section", title: "List", load: () => import("./Stat").then((m) => m.OsList),
    propsHint: { api, endpoint: str("Endpoint"), collection: str("Collection"), titleField: str("Title field", true), subtitleField: str("Subtitle field"), groupBy: str("Group by"), limit: { type: "integer", title: "Limit", min: 1, max: 200, default: 20 } },
  },
  { ref: "os.markdown", kind: "section", title: "Text", load: () => import("./Text").then((m) => m.OsMarkdown), propsHint: { text: { type: "text", title: "Markdown", required: true } } },
  { ref: "os.tabs", kind: "section", title: "Tabs", load: () => import("./Containers").then((m) => m.OsTabs), propsHint: {} },
  { ref: "os.grid", kind: "section", title: "Grid", load: () => import("./Containers").then((m) => m.OsGrid), propsHint: { columns: { type: "integer", title: "Columns", min: 1, max: 4, default: 2 } } },
  {
    ref: "os.links", kind: "section", title: "Links", load: () => import("./Text").then((m) => m.OsLinks),
    propsHint: { links: { type: "array", title: "Links", items: { type: "object", fields: { title: str("Title", true), page: str("Page"), params: { type: "object" }, url: str("URL (Exowatt apps only)") } } } },
  },
];

export const NOCODE_REFS: readonly string[] = DEFS.map((d) => d.ref);

let done = false;

/** Registers every os.* component (idempotent). */
export function registerNocode(): void {
  if (done) return;
  done = true;
  for (const { ref, ...entry } of DEFS) registerComponent(ref, entry);
}
