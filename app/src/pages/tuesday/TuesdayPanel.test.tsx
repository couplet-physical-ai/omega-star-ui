import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import type { TuesdayLinkRow, TuesdayStatus } from "../../omega/tuesday";
import { TuesdayPanel, tuesdayBadges } from "./TuesdayPanel";
import { boardName, humanPart, kindNoun, newTaskTitle, personLabel, relationLabel, resolvePerson } from "./words";

const stamp = { created_at: "2026-10-01T10:00:00Z", updated_at: "2026-10-14T10:00:00Z" };
const status = (identity: TuesdayStatus["identity"]): TuesdayStatus => ({
  enabled: true, identity, server_identity: "service", tuesday_web_url: "https://tuesday.test", principal: null, service_spaces: [], circuit_open: false, error: null,
});
const link = (patch: Partial<TuesdayLinkRow> = {}): TuesdayLinkRow => ({
  id: "tl1", entity_type: "ncr", entity_id: "n1", object_type: "node", object_id: 77, space_slug: "ops", relation: "tracks", aliased: false,
  snapshot: { kind: "node", id: 77, title: "Replace lens on P3-000001", status: "in_progress", owner_email: "ada@exowatt.com", end_date: "2026-10-10", state: "ok", url: "https://tuesday.test/s/ops/nodes/77", board: "[I] Field ops" },
  snapshot_at: null, active: true, ...stamp, person_id: null, agent_id: null, ...patch,
});
const PEOPLE = [
  { id: "p-ada", email: "ada@exowatt.com", name: "Ada Lovelace", active: true },
  { id: "p-bo", email: "bo@exowatt.com", name: "Bo Diddley", active: true },
];

let fake: FakeData;
let answers: Record<string, unknown>;
function boot(links: TuesdayLinkRow[]) {
  fake = fakeData({ status: signedInStatus(), mirror: { seq: 2, entities: { tuesday_links: links as never, people: PEOPLE as never } } });
  fake.onQuery = (path) => answers[path] ?? null;
  fake.onWrite = (_m, _p, body) => body ?? {};
  setDataBackend(fake);
}
const LABEL = "Cracked lens · NCR-000001-S";

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 15, 9, 0, 0));
  answers = { "/tuesday/boards": { items: [{ id: 3, title: "[I] Field ops", groups: [{ id: 30, title: "This week" }, { id: 31, title: "Later" }] }], default_group_id: 31 } };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mirror.dispose();
  setDataBackend(null);
});

describe("Tuesday panel", () => {
  it("read-only with nothing linked: nothing at all (the record page hides the section)", async () => {
    answers["/tuesday/status"] = status("service");
    boot([]);
    const { container } = render(<TuesdayPanel kind="ncr" id="n1" label={LABEL} openUrl={vi.fn()} />);
    await waitFor(() => expect(fake.calls.some((c) => c.path === "/tuesday/status")).toBe(true));
    await waitFor(() => expect(container.textContent).toBe(""));
    expect(screen.queryByRole("region", { name: "Tuesday" })).toBeNull();
  });

  it("read-only with a link: one line (title ↗, late badge, due date), the rest on hover, opens in Tuesday outside Omega Star", async () => {
    answers["/tuesday/status"] = status("service");
    boot([link()]);
    const win = vi.spyOn(window, "open").mockReturnValue(null);
    const openUrl = vi.fn();
    render(<TuesdayPanel kind="ncr" id="n1" label={LABEL} openUrl={openUrl} />);
    const panel = await screen.findByRole("region", { name: "Tuesday" });
    const title = await within(panel).findByRole("button", { name: /^Replace lens on P3-000001/ });
    within(panel).getByText("5 d late");
    within(panel).getByText("Oct 10");
    expect(title.getAttribute("title")).toBe("Tracks this NCR · Field ops · Ada Lovelace · Opens in Tuesday");
    await within(panel).findByText(/Read-only here/);
    expect(within(panel).queryByRole("button", { name: /^Status:/ })).toBeNull();
    expect(within(panel).queryByRole("button", { name: /New task/ })).toBeNull();
    fireEvent.click(title);
    expect(win).toHaveBeenCalledWith("https://tuesday.test/s/ops/nodes/77", "_blank", "noopener,noreferrer");
    expect(openUrl).not.toHaveBeenCalled();
    // Comments stay readable from the ⋯ menu; no edits or Unlink in it.
    fireEvent.click(within(panel).getByRole("button", { name: "More actions" }));
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Comments", "Open in Tuesday ↗"]);
    vi.restoreAllMocks();
  });

  it("badges for the record's section header: late and deleted", () => {
    const view = (p: Partial<TuesdayLinkRow["snapshot"]>) => ({ ...link(), item: { ...link().snapshot, ...p } }) as never;
    render(<div data-testid="b">{tuesdayBadges([view({}), view({ end_date: "2026-10-20" }), view({ state: "deleted" })], new Date(2026, 9, 15))}</div>);
    expect(screen.getByTestId("b").textContent).toBe("1late1deleted");
    expect(tuesdayBadges([view({ end_date: "2026-10-20" })], new Date(2026, 9, 15))).toBeNull();
  });

  it("delegated: New task opens labelled fields with a Fix: title, and the owner is picked by name", async () => {
    answers["/tuesday/status"] = status("delegated");
    boot([]);
    render(<TuesdayPanel kind="ncr" id="n1" label={LABEL} openUrl={vi.fn()} />);
    const panel = await screen.findByRole("region", { name: "Tuesday" });
    await within(panel).findByText(/No Tuesday tasks yet\. Create one, or link one that exists\./);
    fireEvent.click(within(panel).getByRole("button", { name: /New task/ }));
    const form = within(panel).getByRole("form", { name: "New Tuesday task" });
    expect((within(form).getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("Fix: Cracked lens");
    await waitFor(() => expect((within(form).getByRole("combobox", { name: "List" }) as HTMLSelectElement).value).toBe("31"));
    within(form).getByRole("option", { name: "Field ops" });
    within(form).getByRole("combobox", { name: "Status" });
    within(form).getByLabelText("Due");
    const owner = within(form).getByRole("combobox", { name: "Owner" }) as HTMLInputElement;
    expect(owner.value).toBe("Ada Lovelace");
    fireEvent.change(owner, { target: { value: "Nobody Known" } });
    fireEvent.click(within(form).getByRole("button", { name: "Create task" }));
    within(form).getByText("Pick someone from the list, or type an email.");
    fireEvent.change(owner, { target: { value: "Bo Diddley" } });
    fireEvent.click(within(form).getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(fake.calls.find((c) => c.path === "/ncrs/n1/tuesday-item")).toMatchObject({ method: "POST", body: { title: "Fix: Cracked lens", group_id: 31, owner_email: "bo@exowatt.com" } }));
  });

  it("delegated: Unlink lives in the ⋯ menu, happens at once, and can be undone", async () => {
    answers["/tuesday/status"] = status("delegated");
    boot([link()]);
    render(<TuesdayPanel kind="ncr" id="n1" label={LABEL} openUrl={vi.fn()} />);
    const panel = await screen.findByRole("region", { name: "Tuesday" });
    await within(panel).findByText("Replace lens on P3-000001");
    expect(within(panel).queryByRole("button", { name: "Unlink" })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Unlink from this NCR" }));
    await waitFor(() => expect(fake.calls.find((c) => c.path === "/tuesday-links/tl1")).toMatchObject({ method: "PATCH", body: { active: false } }));
    await within(panel).findByText(/Unlinked “Replace lens on P3-000001” from this NCR/);
    fireEvent.click(within(panel).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(fake.calls.find((c) => c.path === "/ncrs/n1/tuesday")).toMatchObject({ method: "POST", body: { object_type: "node", object_id: 77, relation: "tracks" } }));
  });

  it("delegated: the owner commits on Enter or Save; leaving the field cancels", async () => {
    answers["/tuesday/status"] = status("delegated");
    boot([link()]);
    render(<TuesdayPanel kind="ncr" id="n1" label={LABEL} openUrl={vi.fn()} />);
    const panel = await screen.findByRole("region", { name: "Tuesday" });
    await within(panel).findByText("Replace lens on P3-000001");
    const owner = () => {
      fireEvent.click(within(panel).getByRole("button", { name: "More actions" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Change owner…" }));
    };
    owner();
    const input = within(panel).getByRole("combobox", { name: "Owner" });
    fireEvent.change(input, { target: { value: "Bo Diddley" } });
    fireEvent.blur(input, { relatedTarget: document.body });
    expect(within(panel).queryByRole("combobox", { name: "Owner" })).toBeNull();
    expect(fake.calls.some((c) => c.method === "PATCH")).toBe(false);
    owner();
    const again = within(panel).getByRole("combobox", { name: "Owner" });
    fireEvent.change(again, { target: { value: "Bo Diddley" } });
    fireEvent.keyDown(again, { key: "Enter" });
    await waitFor(() => expect(fake.calls.find((c) => c.path === "/tuesday/items/node/77")).toMatchObject({ method: "PATCH", body: { owner_email: "bo@exowatt.com" } }));
  });

  it("delegated: Link existing starts from the record's title, hits have Link buttons, and Close closes", async () => {
    answers["/tuesday/status"] = status("delegated");
    answers["/tuesday/search"] = { q: "Cracked lens", groups: [{ kind: "item", items: [{ id: 9, kind: "item", title: "Lens order", subtitle: "[I] Field ops · Not started" }] }] };
    boot([]);
    render(<TuesdayPanel kind="ncr" id="n1" label={LABEL} openUrl={vi.fn()} />);
    const panel = await screen.findByRole("region", { name: "Tuesday" });
    fireEvent.click(await within(panel).findByRole("button", { name: /Link existing/ }));
    const box = within(panel).getByRole("search", { name: "Link a Tuesday task" });
    expect((within(box).getByRole("searchbox", { name: "Find" }) as HTMLInputElement).value).toBe("Cracked lens");
    within(box).getByRole("option", { name: "Tracks this NCR" });
    const hit = await within(box).findByText("Lens order");
    expect(within(box).getByText("Field ops · Not started")).toBeTruthy();
    expect(hit.closest("li")?.textContent).not.toMatch(/^item/);
    fireEvent.click(within(box).getByRole("button", { name: "Link “Lens order”" }));
    await waitFor(() => expect(fake.calls.find((c) => c.path === "/ncrs/n1/tuesday")).toMatchObject({ method: "POST", body: { object_id: 9, relation: "related" } }));
  });
});

describe("Tuesday panel, form in the page's params", () => {
  it("opens the form named by the param and reports toggles", async () => {
    answers["/tuesday/status"] = status("delegated");
    boot([]);
    const onForm = vi.fn();
    render(<TuesdayPanel kind="ncr" id="n1" label={LABEL} openUrl={vi.fn()} form="create" onForm={onForm} />);
    const panel = await screen.findByRole("region", { name: "Tuesday" });
    await within(panel).findByRole("form", { name: "New Tuesday task" });
    fireEvent.click(within(panel).getByRole("button", { name: /Link existing/ }));
    expect(onForm).toHaveBeenCalledWith("link");
  });
});

describe("tuesday words", () => {
  it("board names, relations, titles and people", () => {
    expect(boardName("[I] Exowatt Foundry")).toBe("Exowatt Foundry");
    expect(boardName("Purchasing")).toBe("Purchasing");
    expect(relationLabel("tracks", "fault", true)).toBe("Tracks this fault");
    expect(relationLabel("related", "fault", true)).toBe("Related");
    expect(relationLabel("tracks", "site", false)).toBe("Tracks");
    expect(humanPart("Run-on: a flow path · X04R1-SP-DRAIN-01")).toBe("Run-on: a flow path");
    expect(humanPart("X04R1-SP-DRAIN-01")).toBe("X04R1-SP-DRAIN-01");
    expect(newTaskTitle("fault", "Run-on: a flow path · X04R1-SP-DRAIN-01")).toBe("Fix: Run-on: a flow path");
    expect(newTaskTitle("lot", "Hive cable · LOT-1")).toBe("Hive cable");
    expect(newTaskTitle("fault", "Drain 1 (simulated site prep) · X04R1-SP-DRAIN-01")).toBe("Fix: Drain 1");
    expect([personLabel("hypergoose@exowatt.com"), personLabel("purchasing@exowatt.com"), personLabel(null)]).toEqual(["Hypergoose (bot)", "Purchasing", "Unassigned"]);
    expect([kindNoun("ncr"), kindNoun("installed_asset")]).toEqual(["NCR", "installed unit"]);
    expect(resolvePerson("someone@exowatt.com")).toBe("someone@exowatt.com");
    expect(resolvePerson("")).toBeNull();
  });
});
