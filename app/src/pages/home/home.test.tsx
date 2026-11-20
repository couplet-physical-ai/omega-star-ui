import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { catalog, omega } from "../../omega";
import { clearQueries, mirror, setDataBackend, SIGNED_OUT, type Machine, type Milestone, type Person, type SpaceGoal, type SpaceProfile } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import type { Space, Tab } from "../../omega/types";
import type { PageProps } from "../types";
import { catalogSpace, goalLink, goalsOf, machinesOf, milestonesOf, nextPosition, personName, progress, shortDate, spacePurpose } from "./home";

// ---------- rows as the server sends them (test fakes, never shown by the app) ----------

const T = "2026-10-16T10:00:00Z";
const goal = (id: string, space_id: string, title: string, position: number, patch: Partial<SpaceGoal> = {}): SpaceGoal => ({
  id, space_id, title, position, status: "open", owner_person_id: null, due_on: null, created_at: T, updated_at: T, ...patch,
});
const person = (id: string, name: string, email: string): Person => ({
  id, name, email, bingo_id: null, department: null, active: true, source: "bingo", synced_at: T, created_at: T, updated_at: T,
});
const machine = (id: string, name: string, patch: Partial<Machine> = {}): Machine => ({
  id, name, kind: "robot", space_id: "dodo", description: "", host: null, agent_id: null, status: "unknown", last_heartbeat_at: null,
  attrs: {}, created_at: T, updated_at: T, ...patch,
});
const milestone = (id: string, date: string, title: string, patch: Partial<Milestone> = {}): Milestone => ({
  id, space_id: "dodo", date, title, status: "done", url: null, created_at: T, updated_at: T, ...patch,
});
const profile = (patch: Partial<SpaceProfile> = {}): SpaceProfile => ({
  id: "pr1", space_id: "deployment", owner_person_id: null, summary: "", where_it_stands: "", links: [], created_at: T, updated_at: T, ...patch,
});

describe("workspace logic", () => {
  it("orders a space's goals and counts progress", () => {
    const rows = [goal("b", "deployment", "B", 2, { status: "done" }), goal("x", "rnd", "X", 1), goal("a", "deployment", "A", 1)];
    const mine = goalsOf(rows, "deployment");
    expect(mine.map((g) => g.title)).toEqual(["A", "B"]);
    expect(progress(mine)).toEqual({ done: 1, total: 2 });
    expect(nextPosition(mine)).toBe(3);
    expect(nextPosition([])).toBe(1);
  });

  it("orders milestones by date, and machines reporting now first, then robots before sim computers", () => {
    const ms = [milestone("2", "2026-10-12", "B"), milestone("1", "2026-10-08", "A"), milestone("3", "2026-01-01", "other", { space_id: "rnd" })];
    expect(milestonesOf(ms, "dodo").map((m) => m.title)).toEqual(["A", "B"]);
    const now = Date.parse(T);
    const mc = [machine("h", "sim-b", { kind: "sim_host" }), machine("r", "zed"), machine("h2", "sim-a", { kind: "sim_host" }), machine("o", "x", { space_id: null })];
    expect(machinesOf(mc, "dodo", now).map((m) => m.name)).toEqual(["zed", "sim-a", "sim-b"]);
    mc[0] = machine("h", "sim-b", { kind: "sim_host", status: "online", last_heartbeat_at: T });
    expect(machinesOf(mc, "dodo", now).map((m) => m.name)).toEqual(["sim-b", "zed", "sim-a"]);
  });

  it("names people from Bingo, else by email", () => {
    const people = new Map([["p1", person("p1", "Ada Lovelace", "ada@exowatt.com")], ["p2", person("p2", "", "bob@exowatt.com")]]);
    expect([personName(people, "p1"), personName(people, "p2"), personName(people, "p3"), personName(people, null)]).toEqual([
      "Ada Lovelace", "bob@exowatt.com", null, null,
    ]);
  });

  it("formats dates and links goals to pages", () => {
    expect(shortDate("2026-10-08")).toBe("8 Oct");
    expect(shortDate("bad")).toBe("bad");
    expect(goalLink("Enrollment -> EMS")?.kind).toBe("deploy.commission");
    expect(goalLink("Vehicle logistics")).toBeNull();
  });
});

describe("catalog lookups", () => {
  it("carries no content (no goals or summaries), only a one-line purpose per space for the header's tip", () => {
    for (const s of catalog.spaces) {
      expect(Object.keys(s)).not.toContain("goals");
      expect(Object.keys(s)).not.toContain("summary");
      const purpose = spacePurpose(s);
      expect(purpose.length, s.id).toBeGreaterThan(10);
      expect(purpose.split(/\s+/).length, s.id).toBeLessThanOrEqual(14);
      expect(purpose, s.id).toMatch(/\.$/);
    }
    expect(spacePurpose(catalogSpace(catalog, "s-unknown"))).toBe("");
  });
});

// ---------- the page, over a fake Omegastar ----------

function props(space: Partial<Space> & { id: string }, params: Record<string, string> = {}) {
  const tab: Tab = { id: "t-1", page: { kind: "space.home", params }, title: "Overview", parent: null, createdAt: "", lastSeen: "" };
  return {
    tab,
    space: { name: space.id, icon: "folder", color: "orange", lifecycle: null, pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [], ...space } as Space,
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  } satisfies PageProps;
}

let fake: FakeData;
function signedIn(entities: Record<string, unknown[]>) {
  fake = fakeData({ status: signedInStatus({ seq: 9, lastSyncAt: T }), mirror: { seq: 9, entities: entities as never } });
  setDataBackend(fake);
}

const deployment = () => props({ id: "deployment", name: "Deployment", color: "blue", lifecycle: "03" });

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

/** Opens the Dashboard's Plan section (collapsed at the foot, open on R&D). */
const openPlan = async () => fireEvent.click(await screen.findByRole("button", { name: /^Plan/ }));

describe("SpaceHome: the Dashboard's plan and links", () => {
  it("signed out: the header, its purpose behind the tip, and no plan of its own", async () => {
    setDataBackend((fake = fakeData({ status: { ...SIGNED_OUT } })));
    const { default: SpaceHome } = await import("./SpaceHome");
    const p = props({ id: "manufacturing", name: "Manufacturing", color: "orange", lifecycle: "02", icon: "sun" });
    render(<SpaceHome {...p} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Manufacturing");
    // The catalog's purpose is the header's tip, never a lede.
    expect(screen.queryByText("Building P3 units on the line and keeping quality in check.")).toBeNull();
    expect(screen.getByRole("button", { name: /About this page|More about/i }) ?? document.querySelector(".f-head [data-tip]")).toBeTruthy();
    await screen.findByText(/Sign in to see how Manufacturing is doing/);
    expect(screen.queryByText(/Where it stands|Owner ·|Robots|No goals|^Plan/)).toBeNull();
    // Go deeper still says where to go: the space's pages (and a view of one), then Activity.
    const deeper = screen.getByRole("heading", { name: "Go deeper" }).closest("section")!;
    expect([...deeper.querySelectorAll(".f-deeper-label, .f-link-label")].map((e) => e.textContent)).toEqual(["Work orders", "Build check", "P3 journey", "CAD viewer", "Activity"]);
    fireEvent.click(screen.getByRole("button", { name: /P3 journey/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "mfg.journey" });
  });

  it("draws the space's goals, owner, where it stands and links from Omegastar, behind Plan", async () => {
    const link = { label: "IS-Deployment", url: "https://github.com/Exowatt-PhysicalAI/IS-Deployment", note: "Isaac model" };
    signedIn({
      people: [person("p1", "Ada Lovelace", "ada@exowatt.com")],
      space_goals: [goal("g2", "deployment", "Timeline", 2, { status: "done" }), goal("g1", "deployment", "Crane plan", 1, { owner_person_id: "p1", due_on: "2026-11-01" })],
      space_profiles: [profile({ owner_person_id: "p1", summary: "Getting P3s on site.", where_it_stands: "First site scanned.", links: [link] })],
    });
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...deployment()} />);
    // Above the fold: no goals; the Plan section says how many.
    const plan = await screen.findByRole("button", { name: /^Plan/ });
    await waitFor(() => expect(plan.textContent).toMatch(/2.*1 done/));
    expect(screen.queryByText("Crane plan")).toBeNull();
    await openPlan();
    await screen.findByText("Crane plan");
    expect(screen.getByText("First site scanned.")).toBeTruthy();
    expect(screen.getByText("Ada Lovelace · due 1 Nov")).toBeTruthy();
    expect(screen.getByText("IS-Deployment")).toBeTruthy();
    const titles = [...document.querySelectorAll(".home-goal .home-check")].map((b) => b.getAttribute("aria-label"));
    expect(titles).toEqual(["Crane plan", "Timeline"]);
    // The summary and owner are the header's tip, not a paragraph on the page.
    expect(screen.queryByText("Getting P3s on site.")).toBeNull();
  });

  it("edits goals through Omegastar: check, add, rename and remove", async () => {
    signedIn({ space_goals: [goal("g1", "deployment", "Vehicle logistics", 1)] });
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...deployment()} />);
    await openPlan();
    const box = await screen.findByRole("checkbox", { name: "Vehicle logistics" });
    fireEvent.click(box);
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Vehicle logistics" }).getAttribute("aria-checked")).toBe("true"));
    expect(fake.calls.find((c) => c.method === "PATCH")).toMatchObject({ path: "/space-goals/g1", body: { status: "done" } });

    fireEvent.click(screen.getByRole("button", { name: "Add a goal" }));
    fireEvent.change(screen.getByLabelText("New goal"), { target: { value: "  Crane plan " } });
    fireEvent.submit(screen.getByLabelText("New goal").closest("form")!);
    await screen.findByText("Crane plan");
    const post = fake.calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe("/space-goals");
    expect(post.body).toMatchObject({ space_id: "deployment", title: "Crane plan", position: 2 });
    expect((post.opts as { idempotencyKey?: string }).idempotencyKey).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Rename Vehicle logistics" }));
    const input = screen.getByLabelText("Goal");
    fireEvent.change(input, { target: { value: "Vehicle logistics v2" } });
    fireEvent.blur(input);
    await screen.findByText("Vehicle logistics v2");
    expect(fake.calls.filter((c) => c.method === "PATCH").at(-1)).toMatchObject({ body: { title: "Vehicle logistics v2" } });

    fireEvent.click(screen.getByRole("button", { name: "Remove Crane plan" }));
    await waitFor(() => expect(screen.queryByText("Crane plan")).toBeNull());
    expect(fake.calls.find((c) => c.method === "DELETE")?.path).toMatch(/^\/space-goals\//);
  });

  it("puts a goal back and says why when Omegastar refuses it", async () => {
    signedIn({ space_goals: [goal("g1", "deployment", "Vehicle logistics", 1)] });
    fake.onWrite = () => Promise.reject(new Error("space_id must be a catalog space id"));
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...deployment()} />);
    await openPlan();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Vehicle logistics" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("checkbox", { name: "Vehicle logistics" }).getAttribute("aria-checked")).toBe("false");
  });

  it("empty: one line with one button, and writing where it stands creates the profile", async () => {
    signedIn({});
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...deployment()} />);
    await openPlan();
    const line = await screen.findByText(/No plan yet/);
    expect(line.closest(".f-empty")!.textContent).toBe("No plan yetStart the plan");
    expect(screen.queryByLabelText("New goal")).toBeNull();
    expect(screen.queryByText("Milestones")).toBeNull();
    expect(screen.queryByRole("button", { name: "Write a summary" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start the plan" }));
    expect(screen.getByLabelText("New goal")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit where it stands" }));
    fireEvent.change(screen.getByLabelText("Where it stands"), { target: { value: " First unit enrolled. " } });
    await act(async () => void fireEvent.submit(screen.getByLabelText("Where it stands").closest("form")!));
    await screen.findByText("First unit enrolled.");
    expect(fake.calls.find((c) => c.method === "POST")).toMatchObject({ path: "/space-profiles", body: { space_id: "deployment", where_it_stands: "First unit enrolled." } });
  });

  it("links a goal titled Enrollment → EMS to the commissioning guide", async () => {
    signedIn({ space_goals: [goal("g1", "deployment", "Enrollment → EMS", 1)] });
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...deployment()} />);
    await openPlan();
    fireEvent.click(await screen.findByRole("button", { name: /One-scan commissioning/ }));
    // Commission is a Deployment page: its own tab, opened on the guide.
    await waitFor(async () => {
      const s = await omega.session();
      const sp = s.spaces.find((x) => x.id === "deployment")!;
      expect(s.tabsById[sp.activeTab!]?.page).toMatchObject({ kind: "deploy.commission", params: { guide: "1" } });
    });
  });

  it("P3 Commissioning and P3 Transit are Omega Star's own pages: Go deeper, never Other apps", async () => {
    signedIn({});
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...deployment()} />);
    const deeper = (await screen.findByRole("heading", { name: "Go deeper" })).closest("section")!;
    expect(deeper.textContent).toMatch(/Transit.*Commission/);
    const apps = screen.queryByRole("navigation", { name: /Other Exowatt apps/ });
    expect(apps?.textContent ?? "").not.toMatch(/P3 Commissioning|P3 Transit/);
  });

  it("Simulations: milestones in the Plan; its machines on the Dashboard", async () => {
    const fresh = new Date(Date.now() - 2 * 60_000).toISOString();
    signedIn({
      machines: [machine("m1", "dexi-5-01", { status: "busy", last_heartbeat_at: fresh, description: "Drone" }), machine("m2", "dodo-sim-2", { kind: "sim_host", host: "10.0.0.2" })],
      milestones: [milestone("s1", "2026-10-08", "First real flight", { url: "https://example.test/flight" }), milestone("s2", "2999-01-01", "Later", { status: "planned" })],
    });
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...props({ id: "dodo", name: "Simulations", color: "purple", icon: "orbit" })} />);
    await screen.findByText("dexi-5-01");
    expect(screen.getByText("dexi-5-01").closest("button, li, [role=row], .f-row")!.textContent).toContain("Running");
    expect(screen.getByText("Never connected")).toBeTruthy();
    // The address and description sit on hover.
    expect(screen.getByText("dodo-sim-2").closest("[title]")?.getAttribute("title")).toMatch(/10\.0\.0\.2/);
    await openPlan();
    expect(screen.getByText("First real flight")).toBeTruthy();
    expect(document.querySelector(".home-sofar li.planned")?.textContent).toContain("Later");
  });

  it("Simulations with no machines says how they get there", async () => {
    signedIn({});
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...props({ id: "dodo", name: "Simulations", color: "purple", icon: "orbit" })} />);
    await screen.findByText(/No robots or sim computers report here yet/);
    expect(screen.queryByText(/DEXI-5|Unitree|dodo-sim/)).toBeNull();
  });

  it("R&D has no live numbers of its own: its Plan leads, open", async () => {
    signedIn({ space_goals: [goal("g1", "rnd", "Orb v2", 1)] });
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...props({ id: "rnd", name: "R&D", color: "pink", icon: "flask" })} />);
    await screen.findByText("Orb v2");
    expect(document.querySelector(".f-kpis, .f-strip")).toBeNull();
  });

  it("lets a user-made space keep a description", async () => {
    signedIn({});
    const { default: SpaceHome } = await import("./SpaceHome");
    const p = props({ id: "s-123", name: "Side quest", color: "pink" });
    render(<SpaceHome {...p} />);
    await openPlan();
    fireEvent.click(await screen.findByRole("button", { name: "Start the plan" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a description" }));
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "  Crane research " } });
    await act(async () => void fireEvent.submit(screen.getByLabelText("Description").closest("form")!));
    expect(p.setParams).toHaveBeenCalledWith({ description: "Crane research" });
  });

  it("a catalog space's owner can replace the purpose with their own summary", async () => {
    signedIn({});
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...deployment()} />);
    await openPlan();
    fireEvent.click(await screen.findByRole("button", { name: "Start the plan" }));
    fireEvent.click(screen.getByRole("button", { name: "Write a summary" }));
    fireEvent.change(screen.getByLabelText("Summary"), { target: { value: "Six P3s live by December." } });
    await act(async () => void fireEvent.submit(screen.getByLabelText("Summary").closest("form")!));
    await waitFor(() => expect(fake.calls.find((c) => c.method === "POST")).toMatchObject({ path: "/space-profiles", body: { space_id: "deployment", summary: "Six P3s live by December." } }));
    expect(screen.getByRole("button", { name: "Edit the summary" })).toBeTruthy();
  });

  it("other Exowatt apps sit in one quiet row, opened outside Omega Star", async () => {
    signedIn({});
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...props({ id: "dodo", name: "Simulations", color: "purple", icon: "orbit" })} />);
    const apps = await screen.findByRole("navigation", { name: /Other Exowatt apps/ });
    expect(apps.textContent).toMatch(/Drone simulator/i);
    expect(document.querySelector(".home-tile")).toBeNull();
  });
});
