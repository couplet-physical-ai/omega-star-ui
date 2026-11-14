// Seed data for the dev-only QA server (server.mjs): spaces, a 3-level ENG tree with real content, comments,
// notifications, templates, trash, stars and recents. Ids are deterministic, so deep links survive restarts.

let blockSeq = 0;
const bid = () => (++blockSeq).toString(36).padStart(10, "0");

const text = (s, ...marks) => (marks.length ? { type: "text", text: s, marks: marks.map((m) => (typeof m === "string" ? { type: m } : m)) } : { type: "text", text: s });
const inl = (parts) => parts.map((x) => (typeof x === "string" ? text(x) : x));
const P = (...parts) => ({ type: "paragraph", attrs: { blockId: bid(), textAlign: null, indent: 0 }, content: inl(parts) });
const H = (level, s) => ({ type: "heading", attrs: { blockId: bid(), level, textAlign: null, indent: 0 }, content: [text(s)] });
const item = (s) => ({ type: "listItem", attrs: { blockId: bid() }, content: [P(...[s].flat())] });
const UL = (...xs) => ({ type: "bulletList", attrs: { blockId: bid() }, content: xs.map(item) });
const OL = (...xs) => ({ type: "orderedList", attrs: { blockId: bid(), start: 1, type: null }, content: xs.map(item) });
const TASKS = (...xs) => ({ type: "taskList", attrs: { blockId: bid() }, content: xs.map(([done, s]) => ({ type: "taskItem", attrs: { blockId: bid(), checked: done }, content: [P(s)] })) });
const PANEL = (kind, s) => ({ type: "panel", attrs: { blockId: bid(), kind, emoji: null }, content: [P(s)] });
const CODE = (language, s) => ({ type: "codeBlock", attrs: { blockId: bid(), language, title: null, wrap: false, lineNumbers: false }, content: [text(s)] });
const cell = (type, s) => ({ type, attrs: { colspan: 1, rowspan: 1, colwidth: null, background: null }, content: [P(s)] });
const TABLE = (head, rows) => ({
  type: "table",
  attrs: { blockId: bid(), numbered: false, layout: "default" },
  content: [{ type: "tableRow", content: head.map((h) => cell("tableHeader", h)) }, ...rows.map((r) => ({ type: "tableRow", content: r.map((c) => cell("tableCell", c)) }))],
});
const doc = (...blocks) => ({ type: "doc", content: blocks });
const IMAGE = (src, alt, w, h) => ({ type: "image", attrs: { blockId: bid(), attachmentId: null, blobId: null, src, alt, caption: alt, width: null, naturalWidth: w, naturalHeight: h, align: "center" } });
const CARD = (url) => ({ type: "linkCard", attrs: { blockId: bid(), url } });
const EMBED = (provider, url) => ({ type: "embed", attrs: { blockId: bid(), provider, url, height: null } });

/** The largest seed page (~600 top-level blocks): view-level, for frame times while someone else types. */
const longHandbook = () =>
  doc(
    P("Everything about working at Exowatt, in one long page. Sections are numbered so readers can find their place."),
    ...Array.from({ length: 120 }, (_, i) => [
      H(2, `${i + 1}. ${["Leave", "Travel", "Equipment", "Security", "Benefits", "Safety"][i % 6]} policy, part ${Math.floor(i / 6) + 1}`),
      P(`Section ${i + 1} explains what applies, who approves it and where the forms live. It is reviewed every quarter by the People team.`),
      P("If anything here conflicts with your offer letter, the offer letter wins. Ask in #people for help with a specific case."),
      UL("Who it applies to", "How to request it", "Who approves it"),
      P(`Last reviewed in week ${(i % 52) + 1}.`),
    ]).flat(),
  );

/** External media on one page: nothing here may be fetched from its own origin (signed proxy, click-to-load). */
const media = () =>
  doc(
    P("Every external thing on this page loads through Omega Star: images through the signed image proxy, embeds only after a click."),
    H(2, "An image from the web"),
    IMAGE("https://images.example.com/plant/solar-field.jpg", "The solar field at sunrise", 1600, 900),
    H(2, "A link card"),
    CARD("https://www.example.com/blog/thermal-storage"),
    H(2, "Embeds"),
    EMBED("youtube", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
    EMBED("loom", "https://www.loom.com/share/0123456789abcdef0123456789abcdef"),
    EMBED("gdocs", "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit"),
    EMBED("gsheets", "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit"),
    EMBED("gslides", "https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit"),
    EMBED("gdrive", "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/view"),
    EMBED("figma", "https://www.figma.com/file/AbCdEfGhIjKlMnOp/Plant-layout"),
    EMBED("canvas", "https://omegastar.exowatt.com/c/0190a000-0000-7000-8000-00000000c0de"),
    H(2, "A wide table"),
    TABLE(["Site", "Units", "Commissioned", "Storage (MWh)", "Peak (MW)", "Operator", "Region", "Notes"], [["Alpha", "12", "2026-03-02", "48", "6", "Exowatt Ops", "Texas", "First P3 site, full telemetry since day one"], ["Bravo", "24", "2026-07-19", "96", "12", "Exowatt Ops", "Arizona", "Dual feeder, curtailment study running"]]),
  );

const GRACE = { id: "0190a000-0000-7000-8000-00000000f001", email: "grace@exowatt.com", name: "Grace Hopper", avatar_url: null };
const KATHERINE = { id: "0190a000-0000-7000-8000-00000000f002", email: "katherine@exowatt.com", name: "Katherine Johnson", avatar_url: null };

/** A generic but real-looking page: intro, context, details list, next steps. */
function standard(title, intro, points, steps = []) {
  return doc(
    P(intro),
    H(2, "Context"),
    P(`${title} is maintained by the Software team. It records what we decided, what we run in production and what still needs an owner.`),
    P("If something here is wrong, fix it in place: every edit is versioned and the page history shows who changed what."),
    H(2, "Details"),
    UL(...points),
    ...(steps.length ? [H(2, "Next steps"), TASKS(...steps)] : []),
  );
}

const handbook = (me) =>
  doc(
    H(1, "Engineering handbook"),
    P("Welcome to the Engineering space. This is where the platform, controls and tooling teams keep their ", text("living", "italic"), " documentation."),
    PANEL("info", "New here? Start with the onboarding checklist under Team, then read the system overview."),
    H(2, "How this space is organised"),
    UL("Architecture: how the platform fits together", "Runbooks: what to do when production needs a human", "Decisions: the ADRs we keep coming back to", "Projects: one page per active project", "Team: onboarding, rituals and meeting notes"),
    H(2, "Owners"),
    TABLE(["Area", "Owner", "Channel"], [["Platform", "Grace Hopper", "#eng-platform"], ["Controls", "Katherine Johnson", "#eng-controls"], ["Docs", me.name, "#omega-star-docs"]]),
    H(2, "Conventions"),
    OL("Every page has an owner and a last-reviewed date.", "Runbooks are tested at least once a quarter.", "Decisions are never edited after acceptance; supersede them instead."),
  );

const overview = () =>
  doc(
    P("Omega Star is one Rust binary and one PostgreSQL database. Nine schemas map to nine areas; every write goes through an audited transaction."),
    H(2, "Request path"),
    OL("The browser or desktop app sends a request with a session cookie or an API key.", "Middleware resolves the actor once.", "The handler runs compile-checked SQL inside a transaction.", "The audit row doubles as the event outbox."),
    H(2, "Moving parts"),
    TABLE(["Component", "Runs on", "Notes"], [["API server", "app hosts", "Axum, sqlx, utoipa"], ["Database", "native PostgreSQL 18", "pgvector, pg_trgm"], ["Event fan-out", "same binary", "SSE + WebSocket rooms"]]),
    H(3, "Why one binary"),
    P("Fewer deploy units means fewer version skews. The cost is a slower build, which the Merkle build service mostly hides."),
    CODE("bash", "cargo run --release -- serve --port 8080"),
  );

const failover = () =>
  doc(
    PANEL("warning", "Restricted: only the platform on-call rotation can see this page."),
    H(2, "When to fail over"),
    P("Fail over only when the primary has been unreachable for more than five minutes and the replica lag is under thirty seconds."),
    H(2, "Steps"),
    OL("Page the database owner.", "Freeze deploys in #eng-platform.", "Promote the replica with the runbook script.", "Point the connection string at the new primary.", "Write the incident note."),
  );

const meetingNotes = (date) =>
  doc(
    P("Attendees: Grace, Katherine, Felipe, Ada."),
    H(2, "Agenda"),
    UL("Release train status", "Docs migration from Confluence", "On-call load"),
    H(2, "Notes"),
    P("The release train is on schedule. Docs import tooling handles 98% of pages; tables with merged cells still need a manual pass."),
    P("On-call load is down to two pages a week after the retry fix landed."),
    H(2, "Action items"),
    TASKS([true, "Grace: publish the release checklist"], [false, "Katherine: review the thermal limits page"], [false, `Everyone: read the ADR on live pages before ${date}`]),
  );

/** The ENG tree as [title, parent title | null, content builder, extra meta]. */
function engTree(me) {
  const s = standard;
  return [
    ["Engineering handbook", null, () => handbook(me)],
    ["Architecture", "Engineering handbook", () => s("Architecture", "How Omega Star is put together, from the request path to the database.", ["One binary, one database", "Nine areas, nine schemas", "Every write is audited"])],
    ["System overview", "Architecture", overview],
    ["Storage engine", "Architecture", () => s("Storage engine", "Native PostgreSQL 18 with pgvector and pg_trgm; no containers anywhere.", ["UUIDv7 primary keys", "Keyset pagination on id", "Optional filters pushed into SQL"], [[true, "Move search to pg_trgm"], [false, "Benchmark the 10k-page tree"]])],
    ["Event bus and outbox", "Architecture", () => s("Event bus and outbox", "The audit log is the outbox: every committed write becomes an event exactly once.", ["SSE for page and tree events", "WebSocket rooms for live editing", "No replay; clients refetch after `ready`"])],
    ["API conventions", "Architecture", () => s("API conventions", "One error shape, one cursor shape and one way to add an entity.", ["Errors are {error: {code, message, hint}}", "Lists are newest first", "Lifecycle changes are POST actions"])],
    ["Runbooks", "Engineering handbook", () => s("Runbooks", "What to do when production needs a human. Each runbook is tested once a quarter.", ["Deploys and rollbacks", "Database failover", "On-call"])],
    ["Deploying the platform", "Runbooks", () => s("Deploying the platform", "Every merge to main deploys through Roadrunner; this page covers the manual path.", ["Check the pipeline is green", "Watch the health endpoint", "Announce in #eng-platform"], [[true, "Automate the smoke test"], [false, "Add a canary stage"]])],
    ["Rolling back a release", "Runbooks", () => s("Rolling back a release", "Roll back by redeploying the previous release id; migrations are always forward-compatible.", ["Find the last good release id", "Redeploy it", "Open an incident note"])],
    ["Database failover", "Runbooks", failover, { restricted: true }],
    ["On-call handbook", "Runbooks", () => s("On-call handbook", "The rotation is weekly, Monday to Monday, with a secondary for escalations.", ["Acknowledge within 15 minutes", "Hand over with a written summary", "Never silence an alert without a ticket"])],
    ["Decisions", "Engineering handbook", () => s("Decisions", "Architecture decision records. Accepted ADRs are never edited; they are superseded.", ["ADR-001 UUIDv7 everywhere", "ADR-002 Native PostgreSQL only", "ADR-003 Yjs for live pages"])],
    ["ADR-001 UUIDv7 everywhere", "Decisions", () => s("ADR-001", "Every primary key is a UUIDv7 so ids sort by creation time and clients can mint them.", ["Status: accepted", "Keyset pagination needs no extra index", "Clients may supply their own id"])],
    ["ADR-002 Native PostgreSQL only", "Decisions", () => s("ADR-002", "We run PostgreSQL natively everywhere, including CI, and never in a container.", ["Status: accepted", "One fewer moving part in CI", "Extensions installed by the platform image"])],
    ["ADR-003 Yjs for live pages", "Decisions", () => s("ADR-003", "Pages are edited live through Yjs rooms speaking the y-websocket protocol.", ["Status: accepted", "Offline edits merge on reconnect", "Inline comments anchor to relative positions"])],
    ["Projects", "Engineering handbook", () => s("Projects", "One page per active project, with an owner and a target date.", ["Omega Star Docs", "Thermal storage controls", "Site commissioning tool"])],
    ["Omega Star Docs", "Projects", () => s("Omega Star Docs", "Replace Confluence with pages that live inside Omega Star, next to the records they describe.", ["Live editing with presence", "Entity links to parts, orders and sites", "Import from Confluence"], [[true, "Ship the web client"], [false, "Run the Confluence import"], [false, "Turn on search ranking"]])],
    ["Thermal storage controls", "Projects", () => s("Thermal storage controls", "Controls for the thermal battery: charge planning, discharge dispatch and safety interlocks.", ["Owner: Katherine Johnson", "Target: Q1", "Depends on the site controller release"])],
    ["Site commissioning tool", "Projects", () => s("Site commissioning tool", "A guided checklist that takes a new site from install to first dispatch.", ["Owner: Grace Hopper", "Target: Q2", "Pilot at the Texas site"])],
    ["Team", "Engineering handbook", () => s("Team", "How the Engineering team works: onboarding, rituals and notes.", ["Weekly planning on Monday", "Demo on Friday", "Notes live under this page"])],
    ["Onboarding checklist", "Team", () => s("Onboarding checklist", "Everything a new engineer needs in their first two weeks.", ["Laptop and SSO", "Repo access", "First deploy with a buddy"], [[true, "Get SSO access"], [false, "Ship a change to main"], [false, "Shadow an on-call week"]])],
    ["Meeting notes 2026-11-10", "Team", () => meetingNotes("2026-11-17")],
    ["Meeting notes 2026-11-03", "Team", () => meetingNotes("2026-11-10")],
  ];
}

/** Pages as [space, title, parent title | null, builder]. */
const OTHER = [
  ["OPS", "Field operations", null, () => standard("Field operations", "Site visits, install crews and spares for every Exowatt site.", ["Install schedule", "Spare parts", "Safety briefings"])],
  ["OPS", "Site visit checklist", "Field operations", () => standard("Site visit checklist", "Run through this list before leaving for any site.", ["PPE packed", "Access confirmed with the site owner", "Spares list checked"], [[false, "Print the site map"]])],
  ["OPS", "Spare parts inventory", "Field operations", () => standard("Spare parts inventory", "Where spares are kept and how to reorder them.", ["Warehouse A holds inverters", "Reorder below two units"])],
  ["HR", "People", null, () => standard("People", "Policies, benefits and how we hire.", ["Time off", "Benefits", "Hiring loop"])],
  ["HR", "Time off policy", "People", () => standard("Time off policy", "Request time off at least two weeks ahead for anything longer than three days.", ["Flexible PTO", "Company holidays", "Sick days need no approval"])],
  ["HR", "Hiring loop", "People", () => standard("Hiring loop", "Every candidate meets four people and gets an answer within a week.", ["Recruiter screen", "Technical interview", "Team lunch", "Debrief"])],
];

function addTree(s, rows, space, ids) {
  for (const [title, parent, build, extra] of rows) {
    const meta = s.addPage(space, title, parent ? ids.get(parent) : null, extra ?? {});
    s.stored(meta.id).content = build();
    ids.set(title, meta.id);
  }
}

function spaces(s) {
  const eng = s.addSpace("ENG", "Engineering", "admin");
  eng.description = "Architecture, runbooks and decisions for the platform and controls teams.";
  eng.starred = true;
  s.addSpace("OPS", "Field operations", "edit").description = "Site visits, install crews and spares.";
  s.addSpace("HR", "People", "view").description = "Policies, benefits and hiring.";
  const mine = s.addSpace(`~${s.me.email.split("@")[0]}`, s.me.name, "admin");
  mine.owner = s.me;
  mine.description = "Your own pages. Only you can see them unless you share them.";
  return { eng, mine };
}

/** Rich content for the "every block" page, straight from the schema fixture. */
async function everyNode() {
  const { readFile } = await import("node:fs/promises");
  return JSON.parse(await readFile(new URL("../../schema/fixtures/every-node.json", import.meta.url), "utf8"));
}

function relAnchor(Y, s, pageId, block, quote) {
  const doc = s.docOf(pageId);
  const frag = doc.getXmlFragment("default");
  const para = frag.get(block);
  const t = para.get(0);
  const at = t.toString().indexOf(quote);
  const start = Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(t, Math.max(0, at)));
  const end = Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(t, Math.max(0, at) + quote.length));
  return { start, end, quote };
}

function comments(ctx, ids) {
  const { s, mods, Y } = ctx;
  const seed = mods.comments?.seedComment;
  if (!seed) return null;
  const home = ids.get("Engineering handbook");
  const first = seed(s, home, { text: "Can we add the controls on-call rotation to the owners table?", author: GRACE });
  seed(s, home, { text: "Yes, I'll add it this week.", parent_id: first.id, thread_id: first.id, author: KATHERINE });
  seed(s, ids.get("Storage engine"), { text: "The 10k-page benchmark ran in 180 ms on the dev box.", author: KATHERINE });
  const page = ids.get("System overview");
  ctx.ensureDoc(page);
  const quote = "every write goes through an audited transaction";
  const thread = seed(s, page, { text: "Does this include the background jobs, or only request handlers?", kind: "inline", anchor: relAnchor(Y, s, page, 0, quote), author: GRACE });
  seed(s, page, { text: "Both: jobs open the same Tx and write the same audit row.", parent_id: thread.id, thread_id: thread.id, author: s.me });
  const long = ids.get("Employee handbook (long)");
  if (long) {
    ctx.ensureDoc(long);
    seed(s, long, { text: "Does this cover contractors too?", kind: "inline", anchor: relAnchor(Y, s, long, 0, "one long page"), author: KATHERINE });
  }
  return thread;
}

function notifications(ctx, ids, thread) {
  const { s, mods } = ctx;
  const notify = mods.notifications?.notify;
  if (!notify) return;
  const ref = (id) => mods.notifications.pageRefOf(s, id);
  const space = s.spaceRef("ENG");
  const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
  notify(s, { kind: "mention", page: ref(ids.get("Omega Star Docs")), space, actor: GRACE, created_at: ago(12), excerpt: `@${s.me.name} can you own the import run?` });
  if (thread) notify(s, { kind: "reply", page: ref(ids.get("System overview")), space, actor: GRACE, comment_id: thread.id, thread_id: thread.id, created_at: ago(45), excerpt: "Does this include the background jobs?" });
  notify(s, { kind: "share", page: ref(ids.get("Database failover")), space, actor: KATHERINE, created_at: ago(26 * 60), read_at: ago(24 * 60) });
}

function templates(ctx) {
  const add = ctx.mods.views?.addTemplate;
  if (!add) return;
  add(ctx.s, "Meeting notes", { category: "Meetings", icon: "🗓️", description: "## Agenda\nWhat we will cover.\n## Notes\nWhat was said.\n## Action items\nWho does what by when." });
  add(ctx.s, "Decision record", { category: "Engineering", icon: "⚖️", description: "## Context\nWhy we need to decide.\n## Decision\nWhat we chose.\n## Consequences\nWhat changes." });
  add(ctx.s, "How-to guide", { category: "General", icon: "📘", description: "## Before you start\nWhat you need.\n## Steps\nOne thing per step.\n## Troubleshooting\nCommon problems." });
}

function trashAndLists(ctx, ids, viewState) {
  const { s } = ctx;
  const day = (n) => new Date(Date.now() - n * 86_400_000).toISOString();
  for (const [title, ago] of [["Old deploy notes (2025)", 3], ["Draft: Q3 planning", 9]]) {
    const m = s.addPage("ENG", title, ids.get("Runbooks"));
    m.deleted_at = day(ago);
    ids.set(title, m.id);
  }
  for (const t of ["Engineering handbook", "System overview", "On-call handbook"]) s.stars.add(ids.get(t));
  const recent = ["System overview", "Omega Star Docs", "Engineering handbook", "Meeting notes 2026-11-10", "Database failover", "Time off policy"];
  s.visits = recent.map((t, i) => ({ id: ids.get(t), at: day(i * 0.2) }));
  for (const t of ["Omega Star Docs", "Meeting notes 2026-11-10"]) viewState?.edited.add(ids.get(t));
}

/** Seeds `s`; returns the ids worth a deep link. */
export async function seed(ctx, mode) {
  const { s } = ctx;
  const { eng, mine } = spaces(s);
  const ids = new Map();
  addTree(s, engTree(s.me), "ENG", ids);
  const kitchen = s.addPage("ENG", "Editor reference: every block", ids.get("Architecture"));
  s.stored(kitchen.id).content = await everyNode();
  ids.set("Editor reference: every block", kitchen.id);
  const mediaPage = s.addPage("ENG", "Media and links", ids.get("Architecture"));
  s.stored(mediaPage.id).content = media();
  ids.set("Media and links", mediaPage.id);
  eng.home_page_id = ids.get("Engineering handbook");
  const hidden = s.addPage("ENG", "Incident 2026-10-28 retrospective", ids.get("Runbooks"), { detached: true });
  s.stored(hidden.id).content = standard("Incident retrospective", "Its real parent (a restricted incident folder) is hidden from you, so it shows under Runbooks.", ["Duration: 42 minutes", "Cause: an expired certificate", "Fix: automatic renewal"]);
  ids.set("Incident 2026-10-28 retrospective", hidden.id);
  for (const [space, title, parent, build] of OTHER) {
    const m = s.addPage(space, title, parent ? ids.get(parent) : null);
    s.stored(m.id).content = build();
    ids.set(title, m.id);
    if (!parent) s.space(space).home_page_id = m.id;
  }
  const long = s.addPage("HR", "Employee handbook (long)", ids.get("Time off policy") ?? null);
  s.stored(long.id).content = longHandbook();
  ids.set("Employee handbook (long)", long.id);
  const review = s.addPage("ENG", "Release checklist (review only)", ids.get("Runbooks"), { my_level: "comment" });
  s.stored(review.id).content = standard("Release checklist", "You can comment on this page but not edit it.", ["Freeze at noon", "Tag the release", "Post the notes"]);
  ids.set("Release checklist (review only)", review.id);
  const home = s.addPage(mine.key, "My notes");
  s.stored(home.id).content = standard("My notes", "Scratch space for drafts before they move to a team space.", ["Docs QA checklist", "Questions for Grace"]);
  mine.home_page_id = home.id;
  ctx.share?.restrict(ids.get("Database failover"), [{ principal: "team:platform", level: "edit" }, { principal: `person:${s.me.email}`, level: "admin" }]);
  const thread = comments(ctx, ids);
  notifications(ctx, ids, thread);
  templates(ctx);
  trashAndLists(ctx, ids, ctx.viewState);
  for (const id of s.pages.keys()) ctx.ensureDoc(id);
  if (mode === "big") s.bulk("ENG", 10_000);
  return {
    root: ids.get("Engineering handbook"), restricted: ids.get("Database failover"), detached: ids.get("Incident 2026-10-28 retrospective"),
    inlineThread: ids.get("System overview"), everyBlock: kitchen.id, media: mediaPage.id, long: long.id, commentOnly: review.id, trashed: [ids.get("Old deploy notes (2025)"), ids.get("Draft: Q3 planning")],
  };
}
