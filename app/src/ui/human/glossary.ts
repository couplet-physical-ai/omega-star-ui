// Omega Star's plain-English vocabulary: field labels + tiers, status words + meanings, domain terms,
// simulation names and part words. glossary.json (a copy of the human-UX pass's GLOSSARY.md data,
// ~/exowatt/reports/2026-10-16-omegastar-human-ux/glossary.json) is the source of truth for the
// statuses, fields and terms it covers; the LOCAL_* tables below fill what it doesn't and override a
// few generic labels that only make sense per entity. Refresh: copy the newer glossary.json over this one.

import json from "./glossary.json";

export type Tier = "core" | "secondary" | "details" | "internal";
export type Tone = "ok" | "info" | "warn" | "bad" | "neutral";

export interface FieldWord {
  label: string;
  tier: Tier;
  /** One line: what the value means (shown on hover of the label). */
  hint?: string;
}

const f = (label: string, tier: Tier, hint?: string): FieldWord => (hint ? { label, tier, hint } : { label, tier });

/** Any entity: column and attr keys in words (glossary.json wins unless the key is in PREFER_LOCAL). */
const LOCAL_FIELDS: Record<string, FieldWord> = {
  id: f("Record ID", "details", "Omega Star's internal ID; links and support use it."),
  created_at: f("Added", "details"),
  updated_at: f("Last changed", "details"),
  recorded_at: f("Recorded", "details"),
  attrs: f("Extra data", "internal"),
  meta: f("Extra data", "internal"),
  hash: f("Fingerprint", "internal"),
  status: f("Status", "core"),
  name: f("Name", "core"),
  title: f("Title", "core"),
  description: f("Description", "secondary"),
  notes: f("Notes", "secondary"),
  note: f("Note", "secondary"),
  part_id: f("Part", "core"),
  part_revision_id: f("Revision", "secondary", "The design version this was built to."),
  lot_id: f("Lot", "secondary"),
  serial_id: f("Unit", "core"),
  site_id: f("Site", "core"),
  location_id: f("Location", "core"),
  station_id: f("Station", "secondary"),
  functional_location_id: f("Position on site", "secondary"),
  person_id: f("Person", "secondary"),
  agent_id: f("Agent", "details"),
  owner_person_id: f("Owner", "secondary"),
  parent_id: f("Inside", "secondary"),
  part_number: f("Part number", "details"),
  lot_code: f("Lot code", "details", "The code printed on the case's RFID tag."),
  serial_no: f("Serial number", "details"),
  wo_number: f("Work order number", "details"),
  ncr_number: f("NCR number", "details"),
  code: f("Code", "details"),
  reference: f("Reference", "details"),
  rev: f("Revision", "core"),
  released_at: f("Released", "secondary"),
  supplier: f("From", "core"),
  supplier_lot: f("Supplier's lot number", "secondary"),
  qty_received: f("Quantity", "core"),
  qty: f("Quantity", "core"),
  received_at: f("Received", "core"),
  netsuite_po_ref: f("NetSuite PO", "secondary", "The purchase order in NetSuite."),
  netsuite_item_id: f("NetSuite item", "details"),
  firmware: f("Firmware", "secondary"),
  hw_version: f("Hardware version", "secondary"),
  manufactured_on: f("Built on", "core"),
  part_class: f("Type", "secondary"),
  trace_level: f("Tracked by", "secondary", "Whether each item has its own serial number or is tracked as a batch."),
  started_at: f("Started", "core"),
  completed_at: f("Finished", "core"),
  closed_at: f("Closed", "secondary"),
  acknowledged_at: f("Acknowledged", "secondary"),
  occurred_at: f("Happened", "core"),
  departed_at: f("Left", "core"),
  arrived_at: f("Arrived", "core"),
  planned_departure_at: f("Planned to leave", "secondary"),
  planned_arrival_at: f("Planned to arrive", "secondary"),
  valid_from: f("Installed", "core"),
  valid_to: f("Removed", "core"),
  severity: f("Severity", "core"),
  disposition: f("Decision", "core", "What we decided to do with the bad part."),
  disposition_note: f("Decision note", "secondary"),
  source: f("Source", "secondary"),
  ems_site_id: f("EMS site", "details", "The site's ID in the energy management system."),
  ems_event_ref: f("EMS event", "details"),
  ems_link_id: f("EMS link", "details"),
  photo_blob_ids: f("Photos", "secondary"),
  address: f("Address", "core"),
  lat: f("Latitude", "details"),
  lon: f("Longitude", "details"),
  kind: f("Kind", "secondary"),
  email: f("Email", "core"),
  department: f("Team", "core"),
  active: f("Active", "secondary"),
  bingo_id: f("Bingo ID", "internal"),
  synced_at: f("Synced from Bingo", "details"),
  checklist: f("Checklist", "core"),
  cable_class: f("Cable type", "core"),
  length_m: f("Length", "core"),
  from_port: f("From port", "secondary"),
  to_port: f("To port", "secondary"),
  test_blob_id: f("Test evidence", "secondary"),
  source_status: f("How we know", "details", "Measured, derived from other data, assumed, or illustrative only."),
  blob_id: f("File", "secondary"),
  entity_type: f("Record type", "details"),
  entity_id: f("Record", "details"),
  host: f("Host", "secondary"),
  last_heartbeat_at: f("Last seen", "core"),
  vehicle_location_id: f("Vehicle", "core"),
  origin_location_id: f("From", "core"),
  destination_site_id: f("To site", "core"),
  origin_lat: f("Start latitude", "details"),
  origin_lon: f("Start longitude", "details"),
  geofence_m: f("Arrival radius", "details", "How close the truck must get for Omega Star to count it as arrived."),
  // attrs (free-form keys the sims and integrations write)
  scenario: f("Simulation", "internal", "Which simulation wrote this record."),
  simulated: f("Simulated", "internal"),
  classification: f("Classification", "internal"),
  case: f("Kit for", "core", "The unit this case of parts was packed for."),
  for_serial: f("Kit for", "core", "The unit this case of parts was packed for."),
  pallet: f("Pallet", "secondary"),
  received_by: f("Received by", "details"),
  rfid_epc: f("RFID tag", "details", "The number the case's RFID tag broadcasts; readers match it to this lot."),
  carrier: f("Carried by", "secondary"),
  d_class: f("Site layout class", "details"),
  d_class_role: f("Role in the site layout", "details"),
  uom: f("Unit of measure", "details"),
  gauge: f("Wire gauge", "secondary"),
  spec_id: f("Spec", "details"),
  unit_kind: f("Unit type", "secondary"),
  labor: f("Crew", "details"),
  arrival_basis: f("Arrival counted from", "details"),
  departure_basis: f("Departure counted from", "details"),
  planned_basis: f("Plan taken from", "details"),
  backfill: f("Backfilled", "internal"),
  delay_s: f("Delay", "secondary"),
  load: f("Load", "details"),
  mode: f("Mode", "internal"),
  plan_hash: f("Plan fingerprint", "internal"),
  route_model: f("Route model", "details"),
  route_source_status: f("Route data", "details"),
  vehicle_class: f("Vehicle type", "secondary"),
  gpu: f("GPU", "secondary"),
  gpu_util_pct: f("GPU busy", "core"),
  instance_id: f("AWS instance", "details"),
  instance_type: f("Instance type", "details"),
  load1: f("Load", "secondary"),
  provider: f("Cloud", "secondary"),
  region: f("Region", "details"),
  ssh_alias: f("SSH name", "details"),
  uptime_s: f("Up for", "secondary"),
  control: f("Control", "details"),
  model: f("Model", "core"),
  serial: f("Serial number", "secondary"),
  vendor: f("Maker", "secondary"),
  fc: f("Flight controller", "details"),
  platform: f("Platform", "details"),
  wireguard: f("Network", "details"),
  inventree: f("InvenTree link", "details"),
};

/** Per entity type, where a key means something more specific. */
export const ENTITY_FIELDS: Record<string, Record<string, FieldWord>> = {
  lot: {
    part_id: f("What", "core"),
    supplier: f("From", "core"),
    qty_received: f("Quantity", "core"),
    received_at: f("Received", "core"),
    part_number: f("Part number", "internal"),
  },
  serial: {
    part_id: f("What", "core"),
    lot_id: f("Came in as lot", "secondary"),
    created_at: f("Serial assigned", "details"),
  },
  part: {
    name: f("Name", "core"),
    part_class: f("Type", "core"),
    trace_level: f("Tracked by", "core", "Whether each item has its own serial number or is tracked as a batch."),
    source: f("Source script", "internal"),
  },
  part_revision: { rev: f("Revision", "core"), notes: f("What changed", "core") },
  site: { code: f("Site code", "details"), status: f("Stage", "core") },
  installed_asset: { serial_id: f("Unit", "core"), note: f("Note", "secondary") },
  ncr: { serial_id: f("Unit", "core"), lot_id: f("Lot", "core"), created_at: f("Opened", "core"), description: f("What's wrong", "core") },
  fault: { source: f("Reported by", "core"), description: f("What happened", "core"), title: f("Fault", "core") },
  work_order: { serial_id: f("Unit being built", "core"), notes: f("Notes", "secondary"), part_revision_id: f("Product", "core", "The part and revision this build makes.") },
  commissioning: { serial_id: f("Unit", "core"), completed_at: f("Finished", "core") },
  location: { kind: f("Kind", "core"), parent_id: f("Inside", "core") },
  person: { active: f("Active", "core"), source: f("Synced from", "details") },
  connection: { cable_part_id: f("Cable", "core"), scenario: f("Simulation", "internal") },
  document: { entity_type: f("About a", "core"), kind: f("Kind", "core") },
  shipment: { reference: f("Bill of lading", "core"), kind: f("Load type", "secondary") },
  machine: { kind: f("Kind", "core"), status: f("Status", "core") },
};

export interface StatusWord {
  label: string;
  tone: Tone;
  meaning: string;
}

const s = (label: string, tone: Tone, meaning: string): StatusWord => ({ label, tone, meaning });

/** Status / enum values per entity (or enum family); glossary.json wins value by value. */
const LOCAL_STATUSES: Record<string, Record<string, StatusWord>> = {
  lot: {
    expected: s("Expected", "neutral", "Announced or ordered; not here yet."),
    received: s("Received", "info", "Here at the warehouse; not yet released for builds."),
    quarantined: s("On hold", "bad", "Held back for a quality problem. Don't use it."),
    released: s("Ready to use", "ok", "Checked and cleared for builds."),
    consumed: s("Used", "neutral", "Built into a unit. Nothing of it is left in stock."),
    scrapped: s("Scrapped", "bad", "Thrown away."),
  },
  serial: {
    planned: s("Planned", "neutral", "Serial number reserved; the build hasn't started."),
    in_build: s("Being built", "info", "On the line now."),
    built: s("Built", "info", "Assembled; waiting for its end-of-line test."),
    tested: s("Tested", "ok", "Passed its end-of-line test; ready to ship."),
    shipped: s("Shipped", "info", "Left the factory."),
    in_transit: s("On the way", "info", "On a truck to its site."),
    in_deployment: s("Being installed", "info", "At its site and being installed; not mounted yet."),
    installed: s("Installed", "ok", "Mounted at its position on site."),
    operating: s("Operating", "ok", "Running and reporting to EMS."),
    returned: s("Returned", "warn", "Sent back from site."),
    retired: s("Retired", "neutral", "Out of service for good."),
  },
  part_revision: {
    draft: s("Draft", "neutral", "Being designed; not approved for builds."),
    released: s("Released", "ok", "Approved; new builds use it."),
    obsolete: s("Obsolete", "neutral", "Replaced by a newer revision. Don't build new units with it."),
  },
  work_order: {
    open: s("Not started", "neutral", "Planned work nobody has started."),
    in_progress: s("In progress", "info", "Someone is building it now."),
    complete: s("Done", "ok", "The build is finished."),
    cancelled: s("Cancelled", "neutral", "Called off."),
  },
  site: {
    planned: s("Planned", "neutral", "Chosen; nothing built yet."),
    constructing: s("Under construction", "info", "Crews are building it."),
    commissioning: s("Commissioning", "info", "Built; being tested before it runs."),
    operating: s("Operating", "ok", "Producing power."),
    decommissioned: s("Decommissioned", "neutral", "Shut down for good."),
  },
  ncr: {
    open: s("Open", "warn", "A problem was reported; nobody has reviewed it yet."),
    review: s("In review", "warn", "Being looked at to decide what to do."),
    dispositioned: s("Decided", "info", "A fix was decided; it's being carried out."),
    closed: s("Closed", "ok", "Dealt with."),
  },
  fault: {
    open: s("Open", "warn", "Reported; nobody has picked it up yet."),
    acknowledged: s("Acknowledged", "info", "Someone is on it."),
    closed: s("Closed", "ok", "Fixed or dismissed."),
  },
  fault_severity: {
    info: s("Info", "neutral", "For the record; nothing to fix."),
    minor: s("Minor", "warn", "Worth fixing; doesn't stop work."),
    major: s("Major", "bad", "Stops or risks the work until fixed."),
    critical: s("Critical", "bad", "Safety or site-down: fix now."),
  },
  commissioning: {
    open: s("In progress", "info", "Checks are still being run."),
    complete: s("Complete", "ok", "Every check passed; the unit is handed over."),
    failed: s("Failed", "bad", "A check failed; the unit isn't handed over."),
  },
  commissioning_checklist: {
    pass: s("Passed", "ok", "This check passed."),
    fail: s("Failed", "bad", "This check failed."),
    na: s("Not needed", "neutral", "This check doesn't apply here."),
    pending: s("Not run yet", "neutral", "This check hasn't been run."),
  },
  provisioning: {
    planned: s("Planned", "neutral", "Waiting for its QR code to be scanned on site."),
    scanned: s("QR scanned", "info", "Its QR code was scanned; enrolling with EMS."),
    enrolled: s("Enrolled", "ok", "Registered with EMS; ready to commission."),
    failed: s("Failed", "bad", "Enrollment failed; see the last result."),
    retired: s("Retired", "neutral", "Replaced by a newer enrollment."),
  },
  cable_connection: {
    planned: s("Planned", "neutral", "Designed; no cable pulled yet."),
    pulled: s("Pulled", "info", "Cable is in the trench; ends not connected."),
    terminated: s("Connected", "info", "Both ends are connected; not tested yet."),
    tested: s("Tested", "ok", "Connected and passed its test."),
    removed: s("Removed", "neutral", "Taken out."),
  },
  shipment: {
    planned: s("Planned", "neutral", "Booked; hasn't left yet."),
    in_transit: s("On the way", "info", "On the road to its site."),
    arrived: s("Arrived", "ok", "Checked in at the site gate."),
    cancelled: s("Cancelled", "neutral", "Called off."),
  },
  workspace_machine: {
    unknown: s("Unknown", "neutral", "No check-in from it yet."),
    online: s("Online", "ok", "Checked in recently and ready."),
    busy: s("Busy", "info", "Online and running a job."),
    fault: s("Fault", "bad", "Reported a problem."),
    offline: s("Offline", "warn", "Hasn't checked in lately."),
  },
  vehicle: {
    available: s("Available", "ok", "Free to use."),
    in_use: s("In use", "info", "Out on a job."),
    released: s("Released", "neutral", "Handed back after a job; free again."),
    retired: s("Retired", "neutral", "Out of service."),
  },
  purchase_order: {
    requested: s("Requested", "neutral", "Asked for; waiting for approval."),
    approved: s("Approved", "info", "Approved; not ordered yet."),
    ordered: s("Ordered", "info", "Ordered from the supplier."),
    received: s("Received", "ok", "Everything arrived."),
    closed: s("Closed", "neutral", "Finished."),
    rejected: s("Rejected", "bad", "Not approved."),
    cancelled: s("Cancelled", "neutral", "Called off."),
  },
  installed_asset: {
    installed: s("Installed", "ok", "In place at this position now."),
    removed: s("Removed", "neutral", "Was here; taken out."),
  },
  person: {
    active: s("Active", "ok", "Works at Exowatt now."),
    inactive: s("No longer active", "warn", "Left the company directory."),
  },
  task: {
    open: s("Open", "neutral", "Still to do."),
    planned: s("Planned", "neutral", "Scheduled; not done yet."),
    done: s("Done", "ok", "Finished."),
  },
  invite: {
    pending: s("Pending", "neutral", "Sent; not answered yet."),
    accepted: s("Accepted", "ok", "Joined."),
    declined: s("Declined", "neutral", "Said no."),
    revoked: s("Revoked", "neutral", "Withdrawn."),
  },
  ncr_disposition: {
    use_as_is: s("Use as is", "ok", "Good enough to use unchanged."),
    rework: s("Rework", "info", "Fix it by redoing the work."),
    repair: s("Repair", "info", "Fix it with a repair."),
    scrap: s("Scrap", "bad", "Throw it away."),
    return_to_vendor: s("Return to supplier", "warn", "Send it back to whoever made it."),
  },
  stock_move_kind: {
    receive: s("Received", "info", "Came into stock."),
    move: s("Moved", "neutral", "Moved between locations."),
    issue: s("Issued to a build", "neutral", "Taken out of stock for a build."),
    ship: s("Shipped", "info", "Left in a shipment."),
    adjust: s("Count corrected", "warn", "Stock count corrected by hand."),
    return: s("Returned", "neutral", "Came back into stock."),
  },
  scan_kind: {
    sighting: s("Seen", "neutral", "A reader saw its tag."),
    checkin: s("Checked in", "info", "Scanned on arrival."),
    checkout: s("Checked out", "neutral", "Scanned on the way out."),
    lookup: s("Looked up", "neutral", "Scanned to look it up."),
  },
  genealogy: {
    install: s("Installed into", "info", "Built into a bigger assembly."),
    remove: s("Removed from", "neutral", "Taken out of an assembly."),
    consume: s("Used in", "neutral", "Used up building a unit."),
  },
  location_kind: {
    warehouse: s("Warehouse", "neutral", "A building that holds stock."),
    bin: s("Shelf / bin", "neutral", "A spot that holds stock."),
    station: s("Workstation", "neutral", "A place on the line where work is done."),
    vehicle: s("Vehicle", "neutral", "A truck, drone or robot that carries stock."),
    site: s("Site", "neutral", "A customer or project site."),
  },
  trace_level: {
    none: s("Not tracked", "neutral", "We don't track individual items."),
    lot: s("Batch (lot)", "neutral", "Tracked as a batch that arrived together."),
    serial: s("Serial number", "neutral", "Each item has its own serial number."),
    lot_serial: s("Batch and serial", "neutral", "Each item has a serial number and belongs to a batch."),
  },
  part_class: {
    component: s("Component", "neutral", "A single bought or made part."),
    kit: s("Kit", "neutral", "A box of parts that ship together."),
    cable: s("Cable", "neutral", "A cable type for site wiring."),
    assembly: s("Assembly", "neutral", "Built from other parts."),
    simulated: s("Simulated part", "neutral", "A made-up part the simulations use."),
  },
  source: {
    ems: s("EMS", "neutral", "The energy management system reported it."),
    robot: s("Robot", "neutral", "A robot reported it."),
    human: s("A person", "neutral", "Someone reported it by hand."),
    test: s("Test", "neutral", "A test rig reported it."),
    sim: s("Simulation", "neutral", "A simulation wrote it."),
    manual: s("By hand", "neutral", "Typed in by a person."),
    gateway: s("Gateway", "neutral", "Sent by a site gateway."),
    rig: s("Test rig", "neutral", "Measured by a test rig."),
    gps: s("GPS", "neutral", "From a GPS fix."),
    telematics: s("Telematics", "neutral", "From the truck's tracker."),
    phone: s("Phone", "neutral", "From a phone's location."),
    bingo: s("Bingo", "neutral", "Synced from Bingo, Exowatt's people directory."),
    sso: s("Sign-in", "neutral", "Added when they first signed in."),
    omegastar: s("Omega Star", "neutral", "Entered in Omega Star."),
    ramp: s("Ramp", "neutral", "From Ramp."),
    inventree: s("InvenTree", "neutral", "From InvenTree."),
  },
  evidence_source_status: {
    measured: s("Measured", "ok", "Measured on site."),
    derived: s("Derived", "neutral", "Worked out from other data."),
    assumed: s("Assumed", "warn", "A placeholder value; not measured."),
    illustrative: s("Illustrative", "warn", "For demos only; not real data."),
    unresolved: s("Unresolved", "warn", "Not settled yet."),
  },
  spec_status: {
    unresolved: s("Not chosen yet", "warn", "No cable spec picked for this run yet."),
    engineering: s("Engineering spec", "info", "From an engineering reference; check its revision."),
    illustrative: s("Illustrative", "warn", "An example spec to explain the plan; not approved."),
    assumed: s("Assumed", "warn", "An assumed spec, not verified."),
    derived: s("Calculated", "info", "Worked out from other inputs."),
    measured: s("Measured", "ok", "Checked on site."),
    as_built: s("As built", "ok", "What was actually installed."),
  },
  ems_link: {
    active: s("On EMS", "ok", "Linked to its system in EMS; telemetry flows."),
    inactive: s("EMS link removed", "neutral", "This EMS link was switched off or replaced."),
    true: s("On EMS", "ok", "Linked to its system in EMS; telemetry flows."),
    false: s("EMS link removed", "neutral", "This EMS link was switched off or replaced."),
  },
  // Tuesday items with no status (pages pass the empty-status marker they use).
  tuesday: {
    none: s("Not set", "neutral", "Nobody has set a status on this Tuesday task yet."),
    no_status: s("Not set", "neutral", "Nobody has set a status on this Tuesday task yet."),
    unset: s("Not set", "neutral", "Nobody has set a status on this Tuesday task yet."),
    not_set: s("Not set", "neutral", "Nobody has set a status on this Tuesday task yet."),
  },
  step_execution: {
    pass: s("Passed", "ok", "This step was done and passed its check."),
    fail: s("Failed", "bad", "This step failed its check."),
    na: s("Not needed", "neutral", "This step doesn't apply to this unit."),
    skip: s("Skipped", "warn", "This step was skipped."),
    skipped: s("Skipped", "warn", "This step was skipped."),
    rework: s("Rework", "warn", "This step has to be redone."),
  },
  agent_kind: {
    llm: s("AI agent", "neutral", "An AI assistant working through MCP."),
    robot: s("Robot", "neutral", "A robot."),
    gateway: s("Gateway", "neutral", "A site gateway."),
    oauth_client: s("Omega Star app", "neutral", "Someone's Omega Star app."),
    service: s("Service", "neutral", "An automated service."),
    sim: s("Simulation", "neutral", "A simulation that writes made-up records."),
  },
};

/** Entity or field → the status family its values read from (glossary.json's names). */
export const STATUS_FAMILY: Record<string, string> = {
  revision: "part_revision",
  check: "commissioning_checklist",
  checklist: "commissioning_checklist",
  connection: "cable_connection",
  machine: "workspace_machine",
  goal: "workspace_goal",
  milestone: "workspace_milestone",
  stock_move: "stock_move_kind",
  scan: "scan_kind",
  source_status: "evidence_source_status",
  connection_source_status: "cable_source_status",
  measurement_source: "measurement_source",
  severity: "fault_severity",
  ncr_severity: "ncr_severity",
  fault_severity: "fault_severity",
  disposition: "ncr_disposition",
  ncr_disposition: "ncr_disposition",
  fault_source: "fault_source",
  agent: "agent_kind",
  agent_kind: "agent_kind",
  purchase: "purchase_order",
  po: "purchase_order",
  canvas_invite: "invite",
  tuesday_link: "tuesday",
  tuesday_status: "tuesday",
  step: "step_execution",
  step_execution_result: "step_execution",
  step_result: "step_execution",
  cable_connection_source_status: "cable_source_status",
  cable_source: "cable_source_status",
  length_source_status: "evidence_source_status",
  route_source_status: "evidence_source_status",
  wiring_spec_status: "spec_status",
  evidence_spec_status: "spec_status",
  cable_spec_status: "spec_status",
  ems_link_status: "ems_link",
  ems_link_active: "ems_link",
};

/** Domain words a newcomer won't know (glossary.json wins for the terms it defines). */
const LOCAL_TERMS: Record<string, { term: string; def: string }> = {
  lot: { term: "Lot", def: "A batch of the same part that arrived together, tracked as one. Here usually one RFID-tagged case." },
  serial: { term: "Serial", def: "One item with its own serial number: a P3 unit or one of its sub-assemblies." },
  unit: { term: "Unit", def: "One P3: a complete Exowatt power module, tracked by its serial number." },
  part: { term: "Part", def: "A kind of thing we buy or build, identified by its part number." },
  part_number: { term: "Part number", def: "The catalog code for a kind of part, the same on every copy of it." },
  revision: { term: "Revision", def: "One version of a part's design (rev A, rev B…). Units are built to a released revision." },
  p3: { term: "P3", def: "Exowatt's modular power unit: it stores heat from the sun in a thermal core and turns it into electricity on demand." },
  tess: { term: "TESS", def: "Thermal energy storage system: the P3's heat-storing core." },
  pcu: { term: "PCU", def: "Power conversion unit: turns stored heat into electricity." },
  hive: { term: "Hive", def: "A group of P3 units installed together on site." },
  black_box: { term: "Black box", def: "The P3's core module." },
  lens: { term: "Fresnel lens", def: "The flat lens panels that concentrate sunlight onto a P3." },
  kit: { term: "Kit", def: "A case of parts packed for one unit's build (frame kit, fluid kit…)." },
  sub_assembly: { term: "Sub-assembly", def: "A piece built first and then installed into the unit (TESS, PCU, harness)." },
  case: { term: "Case", def: "The tagged box a kit ships in. One case is one lot." },
  bom: { term: "Parts list (BOM)", def: "Bill of materials: every part, and how many, that goes into an assembly." },
  ncr: { term: "NCR", def: "Non-conformance report: a record that something was built or received wrong, and what we'll do about it." },
  fault: { term: "Fault", def: "A problem reported on site or by EMS (an alarm, a damaged part, a failed check)." },
  disposition: { term: "Decision", def: "What we decided to do with a bad part: use as is, rework, repair, scrap or return it." },
  work_order: { term: "Work order", def: "The job of building one unit or assembly, from start to finish." },
  station: { term: "Station", def: "A place on the production line where one step of the build is done." },
  commissioning: { term: "Commissioning", def: "The checks a unit passes on site before it's handed over to run." },
  provisioning: { term: "Enrollment", def: "Registering a unit with EMS by scanning its QR label on site." },
  genealogy: { term: "Build history", def: "Which lots and sub-assemblies went into which unit (genealogy)." },
  installed_asset: { term: "Installed unit", def: "A unit mounted at a specific position on a site." },
  functional_location: { term: "Position on site", def: "A named spot on a site where a unit or device goes (a slot, a pad)." },
  stock_move: { term: "Stock move", def: "Parts moving into, out of or between locations." },
  trace_level: { term: "Tracking", def: "Whether each item gets its own serial number or is tracked as a batch (lot)." },
  rfid_epc: { term: "RFID tag", def: "A radio tag on the case. Readers and drones read its number (the EPC) to find the lot without a barcode." },
  qr_label: { term: "QR label", def: "The QR sticker on a unit. Scanning it on site enrolls the unit with EMS." },
  ems: { term: "EMS", def: "Energy management system: the software that runs and monitors units on site." },
  // (v4) The one EMS pair every page uses (R3 P1-5; the deploy pages' EMS_TERMS, lifted).
  enrolled: { term: "Enrolled", def: "The site's EMS has this unit on its list (an active EMS link)." },
  online_now: { term: "Online now", def: "The site's EMS is reading this unit right now." },
  bol: { term: "Bill of lading", def: "The shipping document for one truckload; its number identifies the shipment." },
  laydown: { term: "Laydown yard", def: "The area on site where deliveries are unloaded and staged." },
  bos: { term: "Balance of system", def: "Everything on site besides the units themselves: cables, trenches, combiners." },
  simulation: { term: "Simulation", def: "A program that writes made-up but realistic records so we can test and demo Omega Star." },
  scenario: { term: "Simulation run", def: "One run of a simulation; every record it writes is marked simulated." },
  run: { term: "Run code", def: "The prefix on simulated codes (X04R1, LIVE3…) that says which simulation run made them." },
  sim_step: { term: "Simulation step", def: "The simulation's own event number. Only useful when debugging the simulation." },
  agent: { term: "Agent", def: "Software acting for a person: an AI assistant, a simulation, a robot or someone's Omega Star app." },
  heartbeat: { term: "Heartbeat", def: "A regular 'I'm alive' check-in from a machine." },
  changewatch: { term: "ChangeWatch", def: "The live feed of every change anyone or anything makes in Omega Star." },
  tuesday: { term: "Tuesday", def: "Exowatt's work tracker. Link a record to a Tuesday item to track work on it." },
  netsuite: { term: "NetSuite", def: "Exowatt's finance and purchasing system." },
  inventree: { term: "InvenTree", def: "The warehouse stock system that runs alongside Omega Star." },
  bingo: { term: "Bingo", def: "Exowatt's people directory." },
  quarantine: { term: "On hold", def: "Stock held back for a quality problem; nobody may use it until it's released." },
  consumed: { term: "Used", def: "All of the lot went into builds; none is left in stock." },
  as_of: { term: "As of", def: "This page shows the record the way it was at that moment, not now." },
  record_id: { term: "Record ID", def: "Omega Star's internal ID for a record. Links use it; you never need to read it." },
};

export interface SimInfo {
  name: string;
  /** What it simulates, one line. */
  what: string;
}

/** Simulation slugs (agents, `attrs.scenario`) → names. Slugs with a "/run" suffix keep the run. */
export const SIMULATIONS: Record<string, SimInfo> = {
  "is-manufacturing-sim": { name: "Manufacturing simulation", what: "a simulated P3 production line where kits arrive and sub-assemblies and units get built and tested." },
  "is-manufacturing": { name: "Manufacturing simulation", what: "a simulated P3 production line." },
  "is-deployment-sim": { name: "Deployment simulation", what: "simulated trucks taking units to a site, and the install that follows." },
  "mideast-deployment-sim": { name: "Middle East deployment simulation", what: "a simulated build-and-deliver run for a Middle East site." },
  "p3-qr-sim": { name: "P3 QR commissioning simulation", what: "units scanned by their QR label on site, enrolled with EMS and commissioned." },
  "p3-qr-commissioning": { name: "P3 QR commissioning simulation", what: "units scanned by their QR label on site, enrolled with EMS and commissioned." },
  "omega-live-sim": { name: "Live demo", what: "the live demo that builds and installs a few units end to end (runs LIVE0 to LIVE4)." },
  "omega-live": { name: "Live demo", what: "the live demo that builds and installs a few units end to end (runs LIVE0 to LIVE4)." },
  "omega-demo": { name: "Omega Star demo", what: "a scripted demo of one unit's journey." },
  "dodo-sim": { name: "Dodo warehouse simulation", what: "simulated warehouse robots and drones reading RFID tags." },
  "web-commissioning-demo": { name: "Web commissioning demo", what: "a local six-unit walkthrough with simulated EMS values." },
  "p3-site-prep-sim": { name: "Site prep simulation", what: "a simulated survey and ground preparation of a candidate site." },
  "site-prep-sim": { name: "Site prep simulation", what: "a simulated survey and ground preparation of a candidate site." },
  "commissioner-sim": { name: "Commissioning simulation", what: "simulated on-site commissioning checks." },
  "ems-sim": { name: "EMS simulation", what: "simulated EMS telemetry from running units." },
  "exodyne-e2e": { name: "ExoDyne end-to-end test", what: "an automated test of the whole system." },
  "exodyne-showcase": { name: "ExoDyne showcase", what: "a showcase dataset for demos." },
  "orb-omegastar": { name: "Orb simulation", what: "the Orb robotics simulation writing what its robots do." },
};

/** Run prefixes on simulated codes. Unknown prefixes still read as "run XYZ". */
export const RUNS: Record<string, string> = {
  X04R1: "the X04R1 simulation run",
  QRS1: "the QR commissioning demo",
};

/** Part-number tails → plain names (the sim parts' catalog names; real parts carry their own). */
export const PART_WORDS: Record<string, string> = {
  "FRAME-KIT": "Frame + brackets kit",
  "FLUID-KIT": "Manifold + fittings kit",
  "PCU-KIT": "PCU power-stage kit",
  "TESS-KIT": "TESS thermal-core kit",
  HARNESS: "Wiring harness",
  CONTROLS: "Controls + sensors kit",
  "SA-HARNESS": "Harness + manifold sub-assembly",
  "SA-PCU": "PCU sub-assembly",
  "SA-TESS": "TESS sub-assembly",
  "P3-BB": "Black box",
  "P3-LENS": "Fresnel lens panel",
  P3: "P3 unit",
  "P3-QRSIM-ASSY": "P3 assembly",
  "QRSIM-ASSY": "P3 assembly",
  "QRSIM-KIT-TESS": "TESS thermal-core kit",
  "QRSIM-KIT-PCU": "PCU power-stage kit",
  "QRSIM-KIT-HARNESS": "Wiring harness kit",
  BOS: "Balance-of-system kit",
  "CBL-HIVE-CONTROL": "Hive control cable",
  "CBL-HIVE-POWER": "Hive power cable",
  "CBL-BLOCK-TRUNK": "Block trunk cable",
  "CBL-ROW-FEEDER": "Row feeder cable",
  "CBL-PCU-EXPORT": "PCU export cable",
};

/** The six kit cases a simulated P3 build receives, by the last part of the case's RFID tag. */
export const KIT_BY_TAG: Record<string, string> = {
  "00A0": "PCU power-stage kit",
  "00A1": "Wiring harness",
  "00A2": "TESS thermal-core kit",
  "00A3": "Controls + sensors kit",
  "00A4": "Frame + brackets kit",
  "00A5": "Manifold + fittings kit",
};

/** Sub-assembly suffixes on serial numbers. */
export const SERIAL_PARTS: Record<string, string> = {
  "SA-TESS": "TESS sub-assembly",
  "SA-PCU": "PCU sub-assembly",
  "SA-HARNESS": "Harness sub-assembly",
  BB: "Black box",
  LENS: "Lens panel",
};

/** Location / station code tails → words. */
export const PLACE_WORDS: Record<string, string> = {
  "RECV-STOP": "Receiving stop",
  "RECV-CONVEYOR": "Receiving conveyor",
  RACK: "Rack",
  BENCH: "Bench",
  DOCK: "Dock",
  LINE: "Production line",
  "OPTICS-STAGING": "Optics staging",
  "ST-SHIP": "Shipping station",
  "ST-P3-FINAL": "P3 final assembly station",
  "ST-BLACKBOX": "Black box station",
  "ST-SUBASSY": "Sub-assembly station",
  "ST-INBOUND": "Inbound station",
  "ST-PUTAWAY": "Put-away station",
  "ST-RFID": "RFID check station",
  "ST-EOL": "End-of-line test station",
  "ST-HIVE": "Hive station",
  "VEH-TRUCK-OUT": "Outbound truck",
  "VEH-FORKLIFT": "Forklift",
  "VEH-DEXI": "DEXI drone",
  "VEH-DOG": "Robot dog",
  LAYDOWN: "Laydown yard",
};

/** Commissioning checklist codes → what was checked. */
export const CHECKS: Record<string, string> = {
  "QR-SCAN": "QR label scanned",
  "GPS-FIX": "GPS position recorded",
  "EMS-ENROLL": "Enrolled with EMS",
  "EMS-ONLINE": "Online in EMS",
  HANDOFF: "Handed over",
  "POWER-ON": "Powered on",
  "PLC-LINK": "Controller connected",
  TORQUE: "Bolts torqued",
  "INSULATION-TEST": "Insulation tested",
  "VISUAL-INSPECTION": "Visual inspection",
  "FIRST-CHARGE": "First charge done",
  "SAFETY-ESTOP": "Emergency stop tested",
  "ELEC-ISO": "Electrical isolation checked",
  "MECH-ANCHOR": "Anchoring checked",
};

/** Truck classes in vehicle codes (…-TRK-FB-04). */
export const TRUCK_WORDS: Record<string, string> = { FB: "Flatbed truck", CT: "Container truck" };

/** Entity kinds in words (the eyebrow above a title) and the term that explains each. */
export const KIND_WORDS: Record<string, { label: string; term?: string }> = {
  lot: { label: "Lot", term: "lot" },
  serial: { label: "Serial", term: "serial" },
  part: { label: "Part", term: "part" },
  part_revision: { label: "Revision", term: "revision" },
  site: { label: "Site" },
  installed_asset: { label: "Installed unit", term: "installed_asset" },
  ncr: { label: "NCR", term: "ncr" },
  fault: { label: "Fault", term: "fault" },
  work_order: { label: "Work order", term: "work_order" },
  commissioning: { label: "Commissioning", term: "commissioning" },
  location: { label: "Location" },
  person: { label: "Person" },
  connection: { label: "Cable run" },
  document: { label: "Document" },
  shipment: { label: "Shipment", term: "bol" },
  machine: { label: "Machine" },
  stock_move: { label: "Stock move", term: "stock_move" },
  scan: { label: "Scan" },
  measurement: { label: "Measurement" },
  step_execution: { label: "Build step" },
  genealogy_event: { label: "Build history", term: "genealogy" },
  provisioning: { label: "Enrollment", term: "provisioning" },
  ems_link: { label: "EMS link", term: "ems" },
  bom_line: { label: "Parts list line", term: "bom" },
  station: { label: "Station", term: "station" },
  functional_location: { label: "Position on site", term: "functional_location" },
  tool: { label: "Tool" },
  blob: { label: "File" },
  agent: { label: "Agent", term: "agent" },
  api_key: { label: "API key" },
  vehicle_position: { label: "Vehicle position" },
  tuesday_link: { label: "Tuesday link", term: "tuesday" },
};

// ---------- merged with glossary.json ----------

const TONE: Record<string, Tone> = { success: "ok", ok: "ok", info: "info", warning: "warn", warn: "warn", danger: "bad", bad: "bad", neutral: "neutral" };
const TIER: Record<string, Tier> = { core: "core", secondary: "secondary", "hide-behind-details": "details", details: "details", "internal-only": "internal", internal: "internal" };

/** Keys whose glossary.json label is generic or a note rather than a label; ours read better on a page. */
/** (v4) Statuses whose JSON label reads badly ("On site; deploying"): the local word wins. */
const PREFER_LOCAL_STATUS = new Set(["serial.in_deployment"]);
const PREFER_LOCAL = new Set(["status", "description", "source", "note", "kind", "received_by", "netsuite_po_ref", "length_m", "geofence_m", "simulated", "scenario", "classification", "case", "supplier", "part_id", "serial_id", "agent_id", "entity_id", "created_at"]);

interface JsonGlossary {
  codes: { name: string; regex: string; example: string; explain: string }[];
  statuses: Record<string, Record<string, { label: string; meaning: string; tone: string }>>;
  fields: Record<string, { label: string; tier: string }>;
  terms: Record<string, string>;
}
const G = json as JsonGlossary;

export const FIELDS: Record<string, FieldWord> = { ...LOCAL_FIELDS };
for (const [k, v] of Object.entries(G.fields)) {
  if (PREFER_LOCAL.has(k) && LOCAL_FIELDS[k]) continue;
  FIELDS[k] = { ...LOCAL_FIELDS[k], label: v.label, tier: TIER[v.tier] ?? "secondary" };
}

export const STATUSES: Record<string, Record<string, StatusWord>> = {};
for (const fam of new Set([...Object.keys(LOCAL_STATUSES), ...Object.keys(G.statuses)])) {
  const out: Record<string, StatusWord> = { ...LOCAL_STATUSES[fam] };
  for (const [v, w] of Object.entries(G.statuses[fam] ?? {})) {
    if (PREFER_LOCAL_STATUS.has(`${fam}.${v}`) && out[v]) continue;
    out[v] = { label: w.label, tone: TONE[w.tone] ?? "neutral", meaning: w.meaning };
  }
  STATUSES[fam] = out;
}

const termKey = (t: string) => t.trim().toLowerCase().replace(/[\s-]+/g, "_");
const ACRONYM = /^[A-Z0-9]{2,}$|^[A-Z][a-z]+[A-Z]/;
const cap = (t: string) => (ACRONYM.test(t) ? t : t.charAt(0).toUpperCase() + t.slice(1));

/** The reader-facing part of a glossary definition: its first clause (the rest are notes for builders). */
const firstClause = (d: string) => {
  const c = d.split(/;\s/)[0].trim();
  return /[.!?]$/.test(c) ? c : c + ".";
};

export interface TermDef {
  term: string;
  /** One short sentence for the tooltip. */
  def: string;
  /** The glossary's full note, caveats included. */
  more?: string;
}

export const TERMS: Record<string, TermDef> = { ...LOCAL_TERMS };
for (const [t, def] of Object.entries(G.terms)) {
  const k = termKey(t);
  TERMS[k] = { term: LOCAL_TERMS[k]?.term ?? cap(t), def: firstClause(def), more: def };
}

/** glossary.json's code patterns that are specific enough to name a code on their own (the generic ones are left out). */
const GENERIC_CODES = new Set(["Manufacturing simulation part number", "Simulation run prefix", "Part revision", "Manual supplier lot or PO reference", "Agent display name", "Audit sequence", "Simulation scenario name", "Dodo 96-bit RFID hex", "Document ID", "Internal UUIDv7"]);
export const CODE_PATTERNS: { name: string; re: RegExp; explain: string }[] = G.codes
  .filter((c) => !GENERIC_CODES.has(c.name))
  .flatMap((c) => {
    try {
      return [{ name: c.name, re: new RegExp(c.regex), explain: c.explain }];
    } catch {
      return [];
    }
  });
