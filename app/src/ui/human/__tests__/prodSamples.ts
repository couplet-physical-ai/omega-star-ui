// Real production strings (read-only GETs through the QA proxy, 2026-10-16): Felipe's lot, its part,
// its audit/ChangeWatch events, one event of each common action, and a spread of lot codes / serials.
/* eslint-disable */

export const FELIPE_LOT = {"id": "01a05bfb-7000-7b0e-b4b9-7717cd953847", "lot_code": "X04R1-E280-6894-0058-00A4", "part_id": "01a05bfb-7000-7099-a765-ea3348459e1c", "part_revision_id": "01a05bfb-7000-78bc-8421-57075a9b6d76", "supplier": "simulated inbound truck", "supplier_lot": null, "qty_received": 1.0, "received_at": "2026-10-16T16:37:52.528Z", "netsuite_po_ref": null, "status": "consumed", "attrs": {"case": "X04R1-P3-SIM-0088/frame-kit", "classification": "simulated", "part_number": "X04R1-SIM-FRAME-KIT", "received_by": "Telescopic conveyor (equipment)", "rfid_epc": "E280-6894-0058-00A4", "scenario": "is-manufacturing-sim", "simulated": true}, "created_at": "2026-10-16T16:39:26.114730Z", "updated_at": "2026-10-16T16:45:54.829764Z"} as const;
export const FELIPE_PART = {"id": "01a05bfb-7000-7099-a765-ea3348459e1c", "part_number": "X04R1-SIM-FRAME-KIT", "name": "Frame + brackets", "description": "", "part_class": "simulated", "trace_level": "lot", "attrs": {"carrier": "dog", "classification": "simulated", "scenario": "is-manufacturing-sim", "simulated": true, "source": "is-manufacturing process.py"}, "netsuite_item_id": null, "created_at": "2026-10-15T12:10:02.897204Z", "updated_at": "2026-10-16T07:37:12.541303Z"} as const;
export const LOT_CONSUMED_EVENT = {"seq": 24715, "at": "2026-10-16T16:45:54.829764Z", "op": "edit", "action": "lot.status_changed", "entity_type": "lot", "label": "X04R1-E280-6894-0058-00A4", "summary": "Status changed to consumed", "changes": [{"field": "note", "from": null, "to": "sim mideast-deployment-sim/X04R1:X04R1-P3-SIM-0088:0052"}, {"field": "status", "from": "received", "to": "consumed"}], "actor": {"kind": "sim", "name": "is-manufacturing-sim", "on_behalf_of": "Puranjay Prashanth", "person_id": "01a13f5b-c1c4-7a74-8876-e7ba31dbd55f", "agent_id": "01a13f5b-c558-756d-a7d3-a21b9c21c166"}, "scenario": null};
export const LOT_CREATED_AUDIT = {"seq": 24644, "action": "lot.created", "entity_type": "lot", "payload": {"lot_code": "X04R1-E280-6894-0058-00A4", "status": "received", "qty_received": 1.0}, "occurred_at": "2026-10-16T16:39:26.114730Z"};
/** One ChangeWatch event per common action (object-valued changes trimmed). */
export const EVENTS = [
 {
  "seq": 26999,
  "at": "2026-10-15T19:48:52Z",
  "op": "event",
  "action": "vehicle_position.recorded",
  "entity_type": "vehicle_position",
  "label": "X04R1-SIM-TRK-FB-04 @ 2026-10-15 19:48:52",
  "summary": "Vehicle position recorded",
  "changes": [],
  "actor": {
   "kind": "sim",
   "name": "is-deployment-sim",
   "on_behalf_of": "Puranjay Prashanth",
   "person_id": "01a13f5b-c1c4-7a74-8876-e7ba31dbd55f",
   "agent_id": "01a13f5b-c1c6-7bd3-8638-3f38370605c1"
  },
  "scenario": "mideast-deployment-sim/X04R1"
 },
 {
  "seq": 26991,
  "at": "2026-10-15T19:48:38Z",
  "op": "edit",
  "action": "shipment.departed",
  "entity_type": "shipment",
  "label": "X04R1-SIM-BOL-LV0017",
  "summary": "Shipment X04R1-SIM-BOL-LV0017 departed",
  "changes": [
   {
    "field": "departed_at",
    "from": null,
    "to": "2026-10-15T19:48:38Z"
   },
   {
    "field": "note",
    "from": null,
    "to": "X04R1-SIM-BOL-LV0017 departs on X04R1-SIM-TRK-FB-04 (simulated)"
   },
   {
    "field": "status",
    "from": "planned",
    "to": "in_transit"
   }
  ],
  "actor": {
   "kind": "sim",
   "name": "is-deployment-sim",
   "on_behalf_of": "Puranjay Prashanth",
   "person_id": "01a13f5b-c1c4-7a74-8876-e7ba31dbd55f",
   "agent_id": "01a13f5b-c1c6-7bd3-8638-3f38370605c1"
  },
  "scenario": "mideast-deployment-sim/X04R1"
 },
 {
  "seq": 26989,
  "at": "2026-10-15T18:32:08Z",
  "op": "edit",
  "action": "shipment.arrived",
  "entity_type": "shipment",
  "label": "X04R1-SIM-BOL-LV0009",
  "summary": "Shipment X04R1-SIM-BOL-LV0009 arrived",
  "changes": [
   {
    "field": "arrived_at",
    "from": null,
    "to": "2026-10-15T18:32:08Z"
   },
   {
    "field": "note",
    "from": "X04R1-SIM-BOL-LV0009 departs on X04R1-SIM-TRK-FB-04 (simulated)",
    "to": "GPS fix 01a140d5-fc40-76c3-a852-a605b8bba043 within 0 m of the destination"
   },
   {
    "field": "status",
    "from": "in_transit",
    "to": "arrived"
   }
  ],
  "actor": {
   "kind": "sim",
   "name": "is-deployment-sim",
   "on_behalf_of": "Puranjay Prashanth",
   "person_id": "01a13f5b-c1c4-7a74-8876-e7ba31dbd55f",
   "agent_id": "01a13f5b-c1c6-7bd3-8638-3f38370605c1"
  },
  "scenario": "mideast-deployment-sim/X04R1"
 },
 {
  "seq": 26801,
  "at": "2026-10-16T17:07:44.604001Z",
  "op": "event",
  "action": "machine.heartbeat",
  "entity_type": "machine",
  "label": "dodo-sim-3",
  "summary": "Heartbeat: online",
  "changes": [],
  "actor": {
   "kind": "agent",
   "name": "heartbeat-dodo-sim-3",
   "on_behalf_of": "Felipe Arce",
   "person_id": "01a13ca2-e412-7d96-ba63-307a40d649a1",
   "agent_id": "01a14400-8300-70cb-ab1b-b5017237da18"
  },
  "scenario": null
 },
 {
  "seq": 26610,
  "at": "2026-10-16T17:07:38.428758Z",
  "op": "event",
  "action": "genealogy_event.recorded",
  "entity_type": "genealogy_event",
  "label": "X04R1-P3-SIM-0089",
  "summary": "Genealogy event recorded",
  "changes": [],
  "actor": {
   "kind": "sim",
   "name": "is-manufacturing-sim",
   "on_behalf_of": "Puranjay Prashanth",
   "person_id": "01a13f5b-c1c4-7a74-8876-e7ba31dbd55f",
   "agent_id": "01a13f5b-c558-756d-a7d3-a21b9c21c166"
  },
  "scenario": null
 },
 {
  "seq": 14999,
  "at": "2026-10-16T07:37:12.541303Z",
  "op": "edit",
  "action": "serial.updated",
  "entity_type": "serial",
  "label": "P3-QRSIM-0008",
  "summary": "Serial updated: attrs",
  "changes": [
   {
    "field": "attrs",
    "from": {
     "scenario": "p3-qr-sim"
    },
    "to": {
     "scenario": "p3-qr-sim"
    }
   }
  ],
  "actor": {
   "kind": "system",
   "name": null,
   "on_behalf_of": null,
   "person_id": null,
   "agent_id": null
  },
  "scenario": null
 },
 {
  "seq": 14559,
  "at": "2026-10-16T07:37:12.541303Z",
  "op": "edit",
  "action": "lot.updated",
  "entity_type": "lot",
  "label": "QRS1-E280-6894-0001-00A1",
  "summary": "Lot updated: attrs, qty_received, received_at",
  "changes": [
   {
    "field": "attrs",
    "from": {
     "scenario": "p3-qr-sim"
    },
    "to": {
     "scenario": "p3-qr-sim"
    }
   },
   {
    "field": "qty_received",
    "from": 1.0,
    "to": 1
   },
   {
    "field": "received_at",
    "from": "2026-10-12T14:19:00Z",
    "to": "2026-10-12T14:19:00+00:00"
   }
  ],
  "actor": {
   "kind": "system",
   "name": null,
   "on_behalf_of": null,
   "person_id": null,
   "agent_id": null
  },
  "scenario": null
 },
 {
  "seq": 4998,
  "at": "2026-10-15T11:58:43.580642Z",
  "op": "event",
  "action": "scan.recorded",
  "entity_type": "scan",
  "label": "exowatt://p3-v0-5-1-20261015-P3-QRSIM-0008",
  "summary": "Scan recorded",
  "changes": [],
  "actor": {
   "kind": "sim",
   "name": "p3-qr-sim",
   "on_behalf_of": "Felipe Arce",
   "person_id": "01a13ca2-e412-7d96-ba63-307a40d649a1",
   "agent_id": "01a13f0b-b974-7f5e-a5d9-596be54b2af4"
  },
  "scenario": "p3-qr-sim"
 },
 {
  "seq": 4997,
  "at": "2026-10-15T11:58:37.475244Z",
  "op": "edit",
  "action": "provisioning.enrolled",
  "entity_type": "provisioning",
  "label": "P3-QRSIM-0007",
  "summary": "Provisioning enrolled",
  "changes": [
   {
    "field": "last_result",
    "from": "{15 fields}",
    "to": "{15 fields}"
   }
  ],
  "actor": {
   "kind": "sim",
   "name": "p3-qr-sim",
   "on_behalf_of": "Felipe Arce",
   "person_id": "01a13ca2-e412-7d96-ba63-307a40d649a1",
   "agent_id": "01a13f0b-b974-7f5e-a5d9-596be54b2af4"
  },
  "scenario": "p3-qr-sim"
 },
 {
  "seq": 4995,
  "at": "2026-10-15T11:58:37.475244Z",
  "op": "edit",
  "action": "commissioning.item_recorded",
  "entity_type": "commissioning",
  "label": "P3-QRSIM-0007",
  "summary": "Checklist EMS-ONLINE: pass",
  "changes": [],
  "actor": {
   "kind": "sim",
   "name": "p3-qr-sim",
   "on_behalf_of": "Felipe Arce",
   "person_id": "01a13ca2-e412-7d96-ba63-307a40d649a1",
   "agent_id": "01a13f0b-b974-7f5e-a5d9-596be54b2af4"
  },
  "scenario": null
 },
 {
  "seq": 19987,
  "at": "2026-10-16T10:42:59.953121Z",
  "op": "event",
  "action": "measurement.created",
  "entity_type": "measurement",
  "label": "X04R1-P3-SIM-0064 station_cycle_time",
  "summary": "Measurement created",
  "changes": [],
  "actor": {
   "kind": "sim",
   "name": "is-manufacturing-sim",
   "on_behalf_of": "Puranjay Prashanth",
   "person_id": "01a13f5b-c1c4-7a74-8876-e7ba31dbd55f",
   "agent_id": "01a13f5b-c558-756d-a7d3-a21b9c21c166"
  },
  "scenario": null
 },
 {
  "seq": 19986,
  "at": "2026-10-16T10:42:58.886787Z",
  "op": "event",
  "action": "step_execution.created",
  "entity_type": "step_execution",
  "label": "X04R1-P3-SIM-0064 station/inbound",
  "summary": "Step execution created",
  "changes": [],
  "actor": {
   "kind": "sim",
   "name": "is-manufacturing-sim",
   "on_behalf_of": "Puranjay Prashanth",
   "person_id": "01a13f5b-c1c4-7a74-8876-e7ba31dbd55f",
   "agent_id": "01a13f5b-c558-756d-a7d3-a21b9c21c166"
  },
  "scenario": null
 },
 {
  "seq": 19982,
  "at": "2026-10-16T10:42:50.769199Z",
  "op": "add",
  "action": "lot.created",
  "entity_type": "lot",
  "label": "X04R1-E280-6894-0040-00A0",
  "summary": "Lot created",
  "changes": [],
  "actor": {
   "kind": "sim",
   "name": "is-manufacturing-sim",
   "on_behalf_of": "Puranjay Prashanth",
   "person_id": "01a13f5b-c1c4-7a74-8876-e7ba31dbd55f",
   "agent_id": "01a13f5b-c558-756d-a7d3-a21b9c21c166"
  },
  "scenario": null
 },
 {
  "seq": 19970,
  "at": "2026-10-16T10:42:03.920395Z",
  "op": "edit",
  "action": "serial.status_changed",
  "entity_type": "serial",
  "label": "X04R1-P3-SIM-0064",
  "summary": "Status changed to in_build",
  "changes": [
   {
    "field": "note",
    "from": null,
    "to": "sim mideast-deployment-sim/X04R1:X04R1-P3-SIM-0064:0001 at 2026-10-16T10:40:24.257Z"
   },
   {
    "field": "status",
    "from": "planned",
    "to": "in_build"
   }
  ],
  "actor": {
   "kind": "sim",
   "name": "is-manufacturing-sim",
   "on_behalf_of": "Puranjay Prashanth",
   "person_id": "01a13f5b-c1c4-7a74-8876-e7ba31dbd55f",
   "agent_id": "01a13f5b-c558-756d-a7d3-a21b9c21c166"
  },
  "scenario": null
 },
 {
  "seq": 19968,
  "at": "2026-10-16T10:41:50.467181Z",
  "op": "edit",
  "action": "work_order.started",
  "entity_type": "work_order",
  "label": "WO-X04R1-P3-SIM-0064",
  "summary": "Status changed to in_progress",
  "changes": [
   {
    "field": "started_at",
    "from": null,
    "to": "2026-10-16T10:40:24.257Z"
   },
   {
    "field": "status",
    "from": "open",
    "to": "in_progress"
   }
  ],
  "actor": {
   "kind": "sim",
   "name": "is-manufacturing-sim",
   "on_behalf_of": "Puranjay Prashanth",
   "person_id": "01a13f5b-c1c4-7a74-8876-e7ba31dbd55f",
   "agent_id": "01a13f5b-c558-756d-a7d3-a21b9c21c166"
  },
  "scenario": null
 },
 {
  "seq": 19746,
  "at": "2026-10-16T10:18:09.244533Z",
  "op": "event",
  "action": "intelligence.read",
  "entity_type": "intelligence",
  "label": null,
  "summary": "Intelligence read",
  "changes": [],
  "actor": {
   "kind": "agent",
   "name": "Omega Star (mac-mini)#e2eb58d2",
   "on_behalf_of": "Felipe Arce",
   "person_id": "01a13ca2-e412-7d96-ba63-307a40d649a1",
   "agent_id": "01a14392-3148-7b2a-992f-03d6b09c0147"
  },
  "scenario": null
 },
 {
  "seq": 19542,
  "at": "2026-10-16T10:14:54.501379Z",
  "op": "add",
  "action": "part.created",
  "entity_type": "part",
  "label": "CWT10161010-SIM-FLUID-KIT",
  "summary": "Part created",
  "changes": [],
  "actor": {
   "kind": "sim",
   "name": "p3-qr-sim",
   "on_behalf_of": "Felipe Arce",
   "person_id": "01a13ca2-e412-7d96-ba63-307a40d649a1",
   "agent_id": "01a13f0b-b974-7f5e-a5d9-596be54b2af4"
  },
  "scenario": null
 },
 {
  "seq": 9614,
  "at": "2026-10-15T20:56:06.397125Z",
  "op": "add",
  "action": "fault.created",
  "entity_type": "fault",
  "label": "X04R1-SP-POND-B",
  "summary": "Fault created",
  "changes": [],
  "actor": {
   "kind": "sim",
   "name": "p3-site-prep-sim",
   "on_behalf_of": "Puranjay Prashanth",
   "person_id": "01a13f5b-c1c4-7a74-8876-e7ba31dbd55f",
   "agent_id": "01a14154-2361-7c91-8c99-3a73a71f5057"
  },
  "scenario": "site-prep-sim/X04R1"
 },
 {
  "seq": 23947,
  "at": "2026-10-16T15:42:36.354200Z",
  "op": "add",
  "action": "installed_asset.installed",
  "entity_type": "installed_asset",
  "label": "LIVE3-P3-SIM-0001 @ LIVE3-P3-SLOT-01",
  "summary": "Installed asset installed",
  "changes": [],
  "actor": {
   "kind": "sim",
   "name": "omega-live-sim",
   "on_behalf_of": "Felipe Arce",
   "person_id": "01a13ca2-e412-7d96-ba63-307a40d649a1",
   "agent_id": "01a14527-7e6a-749e-b92c-b062e4d428ee"
  },
  "scenario": null
 }
];
/** Lot codes with the case / serial they were packed for. */
export const LOTS = [
 {
  "lot_code": "QRS1-E280-6894-0001-00A1",
  "case": null,
  "for_serial": "P3-QRSIM-0001",
  "part_number": null
 },
 {
  "lot_code": "QRS1-E280-6894-0001-00A0",
  "case": null,
  "for_serial": "P3-QRSIM-0001",
  "part_number": null
 },
 {
  "lot_code": "QRS1-E280-6894-0001-00A2",
  "case": null,
  "for_serial": "P3-QRSIM-0001",
  "part_number": null
 },
 {
  "lot_code": "X04R1-E280-6894-0038-00A3",
  "case": "X04R1-P3-SIM-0056/controls",
  "for_serial": null,
  "part_number": "X04R1-SIM-CONTROLS"
 },
 {
  "lot_code": "X04R1-E280-6894-004E-00A1",
  "case": "X04R1-P3-SIM-0078/harness",
  "for_serial": null,
  "part_number": "X04R1-SIM-HARNESS"
 },
 {
  "lot_code": "X04R1-E280-6894-0036-00A2",
  "case": "X04R1-P3-SIM-0054/tess-kit",
  "for_serial": null,
  "part_number": "X04R1-SIM-TESS-KIT"
 },
 {
  "lot_code": "X04R1-E280-6894-0017-00A5",
  "case": "X04R1-P3-SIM-0023/fluid-kit",
  "for_serial": null,
  "part_number": "X04R1-SIM-FLUID-KIT"
 },
 {
  "lot_code": "X04R1-E280-6894-0026-00A4",
  "case": "X04R1-P3-SIM-0038/frame-kit",
  "for_serial": null,
  "part_number": "X04R1-SIM-FRAME-KIT"
 },
 {
  "lot_code": "X04R1-E280-6894-0002-00A0",
  "case": "X04R1-P3-SIM-0002/pcu-kit",
  "for_serial": null,
  "part_number": null
 },
 {
  "lot_code": "CWT10161010-E280-6894-0001-00A5",
  "case": "CWT10161010-P3-SIM-0001/fluid-kit",
  "for_serial": null,
  "part_number": "CWT10161010-SIM-FLUID-KIT"
 },
 {
  "lot_code": "LIVE0-E280-6894-0001-00A5",
  "case": "LIVE0-P3-SIM-0001/fluid-kit",
  "for_serial": null,
  "part_number": "LIVE0-SIM-FLUID-KIT"
 },
 {
  "lot_code": "LIVE3-E280-6894-0001-00A1",
  "case": "LIVE3-P3-SIM-0001/harness",
  "for_serial": null,
  "part_number": "LIVE3-SIM-HARNESS"
 },
 {
  "lot_code": "LIVE2-E280-6894-0001-00A5",
  "case": "LIVE2-P3-SIM-0001/fluid-kit",
  "for_serial": null,
  "part_number": "LIVE2-SIM-FLUID-KIT"
 },
 {
  "lot_code": "LIVE2-E280-6894-0001-00A4",
  "case": "LIVE2-P3-SIM-0001/frame-kit",
  "for_serial": null,
  "part_number": "LIVE2-SIM-FRAME-KIT"
 }
];
/** One serial number of each shape in production. */
export const SERIALS = [
 "CWT10161010-P3-SIM-0001",
 "LIVE0-P3-SIM-0001-SA-PCU",
 "LIVE4-P3-SIM-0001-SA-TESS",
 "P3-QRSIM-0001",
 "X04R1-P3-SIM-0001-LENS-3",
 "X04R1-P3-SIM-0003-SA-PCU",
 "X04R1-P3-SIM-0006-BB",
 "X04R1-P3-SIM-0007-SA-TESS",
 "X04R1-P3-SIM-0008-SA-HARNESS",
 "X04R1-P3-SIM-0011",
 "X04R1-QR-P3-0001"
];
