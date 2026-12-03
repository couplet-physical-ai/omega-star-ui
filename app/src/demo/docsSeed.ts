// Demo-only Folio workspace: everything is served by FakeDocsServer in this browser window.
import * as Y from "yjs";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import { FakeDocsServer, type FakeMeta } from "../docs/data/fake";
import { installPageRoutes } from "../docs/pages/page/rail/fakePage";
import { installCommentRoutes } from "../docs/pages/page/comments/fakeComments";
import { installViewRoutes } from "../docs/pages/home/fakeViews";
import { installSpacesRoutes } from "../docs/shell/sidebar/fakeSpaces";
import { installNotificationsRoutes } from "../docs/shell/notifications/fakeNotifications";
import { pmSchema } from "../docs/schema/pm";
import { SCHEMA_VERSION } from "../docs/schema/spec";
import { DEMO_IDS } from "./seed";
import type { DocsTransport } from "../docs/data/transport";

type JsonNode = { type: string; attrs?: Record<string, unknown>; text?: string; content?: JsonNode[] };
let block = 0;
const blockId = () => `demo${(++block).toString(36).padStart(6, "0")}`;
const text = (value: string): JsonNode => ({ type: "text", text: value });
const para = (value: string): JsonNode => ({ type: "paragraph", attrs: { blockId: blockId(), textAlign: null, indent: 0 }, content: [text(value)] });
const heading = (level: number, value: string): JsonNode => ({ type: "heading", attrs: { blockId: blockId(), level, textAlign: null, indent: 0 }, content: [text(value)] });
const list = (...items: string[]): JsonNode => ({ type: "bulletList", attrs: { blockId: blockId() }, content: items.map((value) => ({ type: "listItem", attrs: { blockId: blockId() }, content: [para(value)] })) });
const tasks = (...items: [boolean, string][]): JsonNode => ({ type: "taskList", attrs: { blockId: blockId() }, content: items.map(([checked, value]) => ({ type: "taskItem", attrs: { blockId: blockId(), checked }, content: [para(value)] })) });
const doc = (...content: JsonNode[]) => ({ type: "doc", content });

const PAGES: { title: string; content: ReturnType<typeof doc> }[] = [
  {
    title: "P3 thermal battery · pilot specification",
    content: doc(
      para("Fictional review material for the offline demo workspace. This spec describes the sample P3 unit shown in the seed data."),
      heading(2, "System outline"),
      para("Four solar-collector hives charge an insulated thermal storage module. The power block dispatches stored heat when the site asks for power."),
      para("Unit family: P3 pilot"),
      para("Build site: Austin line 1"),
      para("Traceability: serialized assemblies and supplier lots"),
      para("Field locations: Marfa and Alpine sample sites"),
      heading(2, "Records in this workspace"),
      para("P3-000001 is operating at Marfa, P3-000002 is in the Alpine commissioning checklist, and P3-000003 is represented by a synthetic shipment."),
    ),
  },
  {
    title: "Field review · Marfa sample",
    content: doc(
      para("Meeting notes from a fictional field-quality review. All people, measurements and events in this page are synthetic."),
      heading(2, "Discussion"),
      list("Review the Hive 3 temperature delta from the sample EMS event.", "Keep LOT-2026-0917 quarantined while the supplier analysis is open.", "Use the replacement lot for the next build after incoming inspection."),
      heading(2, "Actions"),
      tasks([true, "Record the inspection photos against the sample fault"], [false, "Compare clamp-ring torque records"], [false, "Close the supplier review after the replacement-lot check"]),
    ),
  },
  {
    title: "P3 site commissioning checklist",
    content: doc(
      para("A local, editable checklist for the synthetic Alpine pilot unit. Changes stay inside this demo session."),
      tasks([true, "Anchor bolts torqued and paint-marked"], [true, "DC insulation resistance measured above 1 GΩ"], [false, "EMS telemetry soak test complete"], [false, "E-stop and fire-panel interlock witnessed"], [false, "First solar charge recorded"]),
      heading(2, "Before handover"),
      para("Confirm each item with the site lead, then record the EMS link and the first-charge observation."),
    ),
  },
];

function storedPage(server: FakeDocsServer, meta: FakeMeta, content: ReturnType<typeof doc>) {
  const p = server.stored(meta.id);
  p.meta.schema_version = SCHEMA_VERSION;
  p.content = content;
  p.doc.destroy();
  p.doc = new Y.Doc();
  // A deterministic client id prevents duplicate initial structs if an editor reconnects in this session.
  p.doc.clientID = [...meta.id].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 7) || 1;
  p.doc.transact(() => prosemirrorJSONToYXmlFragment(pmSchema(), content, p.doc.getXmlFragment("default")));
  return p;
}

export function createDemoDocsServer(): FakeDocsServer & DocsTransport {
  const server = new FakeDocsServer();
  server.me = { id: DEMO_IDS.reviewer, email: "demo@exowatt.com", name: "Demo Reviewer", avatar_url: null };
  server.personalOnMe = false;
  server.people.set(DEMO_IDS.reviewer, { id: DEMO_IDS.reviewer, email: "demo@exowatt.com", name: "Demo Reviewer", active: true });
  installViewRoutes(server);
  installPageRoutes(server);
  installCommentRoutes(server);
  installNotificationsRoutes(server);
  installSpacesRoutes(server);

  const space = server.addSpace("P3", "P3 Pilot", "admin");
  space.description = "Fictional pilot specifications, meeting notes and checklists for reviewer exploration.";
  const overview = server.addPage("P3", "Overview");
  space.home_page_id = overview.id;
  storedPage(server, overview, doc(
    heading(2, "P3 Pilot documents"),
    para("These sample Folio pages are served locally. Edits are temporary and are discarded when you exit the demo workspace."),
    list("Pilot specification", "Marfa field review notes", "Alpine commissioning checklist"),
  ));
  for (const [i, seed] of PAGES.entries()) {
    const meta = server.addPage("P3", seed.title, null, { schema_version: SCHEMA_VERSION });
    storedPage(server, meta, seed.content);
    if (i === 0) {
      server.stars.add(meta.id);
      // Sub-pages two levels deep, so the tree has something to drill into.
      const hive = server.addPage("P3", "Hive sub-assembly", meta.id, { schema_version: SCHEMA_VERSION });
      storedPage(server, hive, doc(
        para("Each P3 unit carries four solar-collector hives. This page collects the sample hive build notes."),
        list("Fresnel lens array, PMMA", "Receiver and heat-transfer loop", "Tracker drive and limit switches"),
      ));
      const lens = server.addPage("P3", "Fresnel lens inspection", hive.id, { schema_version: SCHEMA_VERSION });
      storedPage(server, lens, doc(
        para("Sample inspection record for the PMMA lens lot on hold. All values are fictional."),
        tasks([true, "Visual check for crazing and scratches"], [false, "Transmission measured at three points"], [false, "Supplier analysis attached"]),
      ));
      const tsm = server.addPage("P3", "Thermal storage module", meta.id, { schema_version: SCHEMA_VERSION });
      storedPage(server, tsm, doc(para("Sample notes on the insulated thermal storage module: charge and discharge limits, sensors and service access.")));
    }
    server.visits.push({ id: meta.id, at: `2026-12-03T07:${String(20 + i).padStart(2, "0")}:00.000Z` });
  }
  return server;
}
