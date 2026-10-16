// Row shapes of the shared Omegastar backend (omega-star src/areas/**: the REST item shapes,
// which the sync feed mirrors verbatim) and the os_* bridge contract (design 03 §2).

/** A UUID string. */
export type Id = string;
/** An RFC 3339 timestamp, as the server sends it. */
export type Iso = string;
export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** Who changed a row (audit attribution); both null for system writes. */
interface Attributed {
  person_id: Id | null;
  agent_id: Id | null;
}
interface Stamped {
  created_at: Iso;
  updated_at: Iso;
}

// ---- catalog ----
export type TraceLevel = "none" | "lot" | "serial" | "lot_serial";
export interface Part extends Stamped {
  id: Id;
  part_number: string;
  name: string;
  description: string;
  /** Free text; "component" by default. */
  part_class: string;
  trace_level: TraceLevel;
  attrs: Record<string, Json>;
  netsuite_item_id: string | null;
}
export type RevisionStatus = "draft" | "released" | "obsolete";
export interface PartRevision extends Stamped {
  id: Id;
  part_id: Id;
  rev: string;
  status: RevisionStatus;
  released_at: Iso | null;
  notes: string;
}
export interface BomLine extends Stamped {
  id: Id;
  parent_revision_id: Id;
  child_part_id: Id;
  find_number: string;
  qty: number;
}

// ---- inventory ----
export type LocationKind = "warehouse" | "bin" | "station" | "vehicle" | "site";
export interface Location extends Stamped {
  id: Id;
  code: string;
  name: string;
  kind: LocationKind;
  parent_id: Id | null;
}
export type LotStatus = "expected" | "received" | "quarantined" | "released" | "consumed" | "scrapped";
export interface Lot extends Stamped {
  id: Id;
  lot_code: string;
  part_id: Id;
  part_revision_id: Id | null;
  supplier: string | null;
  supplier_lot: string | null;
  qty_received: number;
  received_at: Iso | null;
  netsuite_po_ref: string | null;
  status: LotStatus;
  attrs: Record<string, Json>;
}
/** `in_transit`, `in_deployment` and `operating` arrive with the server's 0026 (PR #21); older servers never send them. */
export type SerialStatus =
  | "planned" | "in_build" | "built" | "tested" | "shipped" | "in_transit" | "in_deployment" | "installed" | "operating" | "returned" | "retired";
/** Not mirrored: query `/serials` on demand (invalidated by `touched.serials`). */
export interface Serial extends Stamped {
  id: Id;
  serial_no: string;
  part_id: Id;
  part_revision_id: Id | null;
  lot_id: Id | null;
  status: SerialStatus;
  firmware: string | null;
  attrs: Record<string, Json>;
}
/** On-hand stock of one part at one location, per lot and/or serial; kept by the stock-move trigger. */
export interface StockLevel {
  id: Id;
  part_id: Id;
  location_id: Id;
  lot_id: Id | null;
  serial_id: Id | null;
  /** 0 once everything has moved out (the row stays). */
  qty: number;
  last_move_id: Id;
  updated_at: Iso;
}
export type StockMoveKind = "receive" | "move" | "issue" | "ship" | "adjust" | "return";
/** Not mirrored (touched.stock_moves). POST /stock-moves is how stock changes. */
export interface StockMove extends Attributed {
  id: Id;
  kind: StockMoveKind;
  lot_id: Id | null;
  serial_id: Id | null;
  qty: number;
  from_location_id: Id | null;
  to_location_id: Id | null;
  reference: string | null;
  occurred_at: Iso;
  recorded_at: Iso;
}
export type ScanKind = "sighting" | "checkin" | "checkout" | "lookup";
/** Not mirrored (touched.scans). */
export interface Scan extends Attributed {
  id: Id;
  payload: string;
  kind: ScanKind;
  entity_type: string | null;
  entity_id: Id | null;
  location_id: Id | null;
  meta: Record<string, Json>;
  occurred_at: Iso;
  recorded_at: Iso;
}

// ---- production ----
export interface Station extends Stamped {
  id: Id;
  code: string;
  name: string;
  location_id: Id | null;
}
export type ToolKind = "torque" | "test_rig" | "gauge" | "other";
export interface Tool extends Stamped {
  id: Id;
  asset_tag: string;
  name: string;
  kind: ToolKind;
  serial_no: string | null;
  station_id: Id | null;
}
export interface Qualification {
  id: Id;
  person_id: Id;
  skill: string;
  granted_at: Iso;
  expires_at: Iso | null;
  created_at: Iso;
}
export type WorkOrderStatus = "open" | "in_progress" | "complete" | "cancelled";
export interface WorkOrder extends Stamped {
  id: Id;
  wo_number: string;
  part_revision_id: Id;
  serial_id: Id | null;
  station_id: Id | null;
  status: WorkOrderStatus;
  started_at: Iso | null;
  completed_at: Iso | null;
  notes: string;
}

// ---- deploy ----
export type SiteStatus = "planned" | "constructing" | "commissioning" | "operating" | "decommissioned";
export interface Site extends Stamped {
  id: Id;
  code: string;
  name: string;
  ems_site_id: string | null;
  address: string;
  lat: number | null;
  lon: number | null;
  status: SiteStatus;
}
export interface FunctionalLocation extends Stamped {
  id: Id;
  site_id: Id;
  code: string;
  name: string;
  kind: string;
  parent_id: Id | null;
}
/** A serial installed at a functional location; `valid_to` null while it is still there. */
export interface InstalledAsset extends Attributed {
  id: Id;
  functional_location_id: Id;
  site_id: Id;
  serial_id: Id;
  valid_from: Iso;
  valid_to: Iso | null;
  note: string;
  recorded_at: Iso;
}
export interface ChecklistItem {
  code: string;
  title: string;
  status: string;
  by?: Json;
  at?: Iso | null;
  note: string;
}
export type CommissioningStatus = "open" | "complete" | "failed";
export interface Commissioning extends Stamped {
  id: Id;
  serial_id: Id;
  site_id: Id;
  functional_location_id: Id | null;
  ems_link_id: Id | null;
  checklist: ChecklistItem[];
  status: CommissioningStatus;
  completed_at: Iso | null;
}
export interface EmsLink extends Stamped, Attributed {
  id: Id;
  serial_id: Id;
  ems_site_id: string;
  ems_system_id: string;
  tag_map: Record<string, Json>;
  active: boolean;
}

// ---- quality ----
export type FaultSource = "ems" | "robot" | "human" | "test";
export type FaultSeverity = "info" | "minor" | "major" | "critical";
export type FaultStatus = "open" | "acknowledged" | "closed";
export interface Fault extends Stamped, Attributed {
  id: Id;
  serial_id: Id | null;
  site_id: Id | null;
  functional_location_id: Id | null;
  source: FaultSource;
  severity: FaultSeverity;
  code: string | null;
  title: string;
  description: string;
  photo_blob_ids: Id[];
  ems_event_ref: string | null;
  status: FaultStatus;
  acknowledged_at: Iso | null;
  closed_at: Iso | null;
  occurred_at: Iso;
  recorded_at: Iso;
}
export type NcrSeverity = "minor" | "major" | "critical";
export type NcrStatus = "open" | "review" | "dispositioned" | "closed";
export type Disposition = "use_as_is" | "rework" | "repair" | "scrap" | "return_to_vendor";
export interface Ncr extends Stamped, Attributed {
  id: Id;
  ncr_number: string;
  title: string;
  description: string;
  serial_id: Id | null;
  lot_id: Id | null;
  part_revision_id: Id | null;
  fault_id: Id | null;
  site_id: Id | null;
  severity: NcrSeverity;
  status: NcrStatus;
  disposition: Disposition | null;
  disposition_note: string;
  record_blob_ids: Id[];
  closed_at: Iso | null;
}

// ---- identity ----
export type PersonSource = "bingo" | "sso" | "hypergoose" | "seed";
export interface Person extends Stamped {
  id: Id;
  email: string;
  name: string;
  bingo_id: string | null;
  department: string | null;
  active: boolean;
  source: PersonSource;
  synced_at: Iso | null;
}
export type AgentKind = "llm" | "robot" | "gateway" | "oauth_client" | "service" | "sim";
export interface Agent extends Stamped {
  id: Id;
  name: string;
  kind: AgentKind;
  owner_person_id: Id | null;
  meta: Record<string, Json>;
}

// ---- genealogy: GET /serials/{id}/history ----
/** Who did it: a person, an agent ("sim" when the agent is a simulator), or the system. */
export interface HistoryActor {
  kind: "person" | "agent" | "sim" | "system";
  id: Id | null;
  name: string | null;
  /** The person an agent acted for. */
  on_behalf_of: string | null;
}
export interface HistoryProvenance {
  source: string | null;
  scenario: string | null;
}
/**
 * One thing that happened to a serial. `key_id`, `actor` and `provenance` are newer (D4): an
 * older server omits them, so readers fall back to `person_id` / `agent_id`.
 */
export interface HistoryItem {
  at: Iso;
  kind: string;
  title: string;
  ref: { kind: string; id: Id; code: string; title: string };
  person_id?: Id | null;
  agent_id?: Id | null;
  key_id?: Id | null;
  actor?: HistoryActor | null;
  provenance?: HistoryProvenance | null;
}

// ---- workspace: a space's Overview content (omega-star src/areas/workspace) ----
export type GoalStatus = "open" | "done";
export interface SpaceGoal extends Stamped {
  id: Id;
  /** A catalog space id, e.g. "deployment". */
  space_id: string;
  title: string;
  status: GoalStatus;
  owner_person_id: Id | null;
  /** "YYYY-MM-DD" */
  due_on: string | null;
  position: number;
}
export interface ProfileLink {
  label: string;
  url: string;
  note: string;
}
export interface SpaceProfile extends Stamped {
  id: Id;
  space_id: string;
  owner_person_id: Id | null;
  summary: string;
  where_it_stands: string;
  links: ProfileLink[];
}
export type MilestoneStatus = "planned" | "done";
export interface Milestone extends Stamped {
  id: Id;
  space_id: string;
  /** "YYYY-MM-DD" */
  date: string;
  title: string;
  status: MilestoneStatus;
  url: string | null;
}
export type MachineKind = "robot" | "sim_host";
/** What the last heartbeat said; "unknown" until the first one. */
export type MachineStatus = "unknown" | "online" | "busy" | "fault" | "offline";
export interface Machine extends Stamped {
  id: Id;
  name: string;
  kind: MachineKind;
  space_id: string | null;
  description: string;
  host: string | null;
  agent_id: Id | null;
  status: MachineStatus;
  last_heartbeat_at: Iso | null;
  attrs: Record<string, Json>;
}

/** Document metadata (blob store); the bytes are fetched on demand. */
export interface DocumentMeta {
  id: Id;
  [k: string]: Json;
}

/** Tuesday link snapshot (srv-tuesday); shape settles with that branch. */
export interface TuesdayLink {
  id: Id;
  [k: string]: Json;
}

// ---- procurement (vendors, purchase orders and their lines; created here or imported) ----
export type ProcurementSource = "omegastar" | "ramp" | "inventree";
export type PurchaseOrderStatus = "requested" | "approved" | "ordered" | "received" | "closed" | "rejected" | "cancelled";
export interface Vendor extends Stamped, Attributed {
  id: Id;
  name: string;
  legal_name: string | null;
  source: ProcurementSource;
  ramp_vendor_id: string | null;
  inventree_company_id: number | null;
  netsuite_vendor_id: string | null;
  active: boolean;
  attrs: Record<string, Json>;
}
export interface PurchaseOrder extends Stamped, Attributed {
  id: Id;
  /** The issuing system's number, or minted here (PO-000042-X); null when the source has none. */
  po_number: string | null;
  title: string;
  vendor_id: Id | null;
  status: PurchaseOrderStatus;
  requester_person_id: Id | null;
  requester_name: string | null;
  project: string;
  category: string;
  currency: string;
  /** null = unknown (unpriced lines, or an import without amounts). */
  total: number | null;
  /** yyyy-mm-dd: need-by date, or the vendor's promise date on an import. */
  due_date: string | null;
  ordered_at: Iso | null;
  source: ProcurementSource;
  ramp_po_id: string | null;
  inventree_po_id: number | null;
  netsuite_po_ref: string | null;
  external_url: string | null;
  notes: string;
  attrs: Record<string, Json>;
}
export interface PurchaseOrderLine extends Stamped, Attributed {
  id: Id;
  purchase_order_id: Id;
  line_no: number;
  part_id: Id | null;
  sku: string;
  description: string;
  /** null = the source does not say. */
  qty: number | null;
  unit_price: number | null;
  received_qty: number | null;
  ramp_line_id: string | null;
  inventree_line_id: number | null;
  inventree_part_id: number | null;
}

/** Every mirrored type (snake_case = the sync feed's key) and its row. */
export interface MirrorRows {
  people: Person;
  agents: Agent;
  parts: Part;
  part_revisions: PartRevision;
  bom_lines: BomLine;
  locations: Location;
  stations: Station;
  tools: Tool;
  qualifications: Qualification;
  sites: Site;
  functional_locations: FunctionalLocation;
  stock_levels: StockLevel;
  lots: Lot;
  work_orders: WorkOrder;
  commissionings: Commissioning;
  installed_assets: InstalledAsset;
  faults: Fault;
  ncrs: Ncr;
  ems_links: EmsLink;
  documents: DocumentMeta;
  tuesday_links: TuesdayLink;
  vendors: Vendor;
  purchase_orders: PurchaseOrder;
  purchase_order_lines: PurchaseOrderLine;
  space_goals: SpaceGoal;
  space_profiles: SpaceProfile;
  milestones: Milestone;
  machines: Machine;
}
export type MirrorType = keyof MirrorRows;

/** Never mirrored: query on demand; a write to one arrives as `touched`. */
export type TouchedType = "serials" | "genealogy_edges" | "genealogy_events" | "stock_moves" | "scans" | "measurements" | "step_executions" | "tool_calibrations";
export type DataType = MirrorType | TouchedType;

/** Any row: every synced row has a string `id`. */
export interface Row {
  id: Id;
}

/** A list endpoint's page (`limit` + opaque `cursor`). */
export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

// ---- the os_* bridge (Tauri commands/events; the web backend speaks the same) ----

export interface OsAccount {
  email: string;
  name: string;
  personId: Id | null;
}

export interface OsStatus {
  serverUrl: string;
  signedIn: boolean;
  account: OsAccount | null;
  /** How the key was obtained: "oauth" (in-app SSO), "personal" (pasted key), "dev" (web dev key). */
  via: string | null;
  online: boolean;
  syncing: boolean;
  seq: number;
  lastSyncAt: Iso | null;
  counts: Record<string, number>;
  error: string | null;
}

/** os_mirror: the whole mirror. */
export interface OsMirror {
  seq: number;
  entities: Partial<Record<string, Row[]>>;
}

/** os_delta: what changed since the previous seq. */
export interface OsDelta {
  seq: number;
  upserts?: Partial<Record<string, Row[]>>;
  removed?: Partial<Record<string, Id[]>>;
  touched?: Partial<Record<string, Id[]>>;
}

export type QueryParams = Record<string, string | number | boolean | null | undefined>;
export type WriteMethod = "POST" | "PUT" | "PATCH" | "DELETE";

export const SIGNED_OUT: OsStatus = {
  serverUrl: "",
  signedIn: false,
  account: null,
  via: null,
  online: false,
  syncing: false,
  seq: 0,
  lastSyncAt: null,
  counts: {},
  error: null,
};

/** REST collection path for a type: snake_case key → kebab path segment. */
export const restPath = (type: DataType | string) => `/${type.replace(/_/g, "-")}`;
