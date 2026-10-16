import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { catalog } from "../../omega";
import { clearQueries, mirror, setDataBackend, SIGNED_OUT, type Machine, type Milestone, type Person, type SpaceGoal, type SpaceProfile } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import type { Space, Tab } from "../../omega/types";
import type { PageProps } from "../types";
import {
  appsFor, goalLink, goalsOf, lifecycles, machinesOf, machineState, milestonesOf, nextPosition, otherPages, pagesFor, personName, progress,
  shortDate, STALE_MS,
} from "./home";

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

  it("orders milestones by date and machines robots first", () => {
    const ms = [milestone("2", "2026-10-12", "B"), milestone("1", "2026-10-08", "A"), milestone("3", "2026-01-01", "other", { space_id: "rnd" })];
    expect(milestonesOf(ms, "dodo").map((m) => m.title)).toEqual(["A", "B"]);
    const mc = [machine("h", "sim-b", { kind: "sim_host" }), machine("r", "zed"), machine("h2", "sim-a", { kind: "sim_host" }), machine("o", "x", { space_id: null })];
    expect(machinesOf(mc, "dodo").map((m) => m.name)).toEqual(["zed", "sim-a", "sim-b"]);
  });

  it("reads a machine's status from its last heartbeat, unless it is stale", () => {
    const now = Date.parse(T);
    expect(machineState({ status: "unknown", last_heartbeat_at: null }, now)).toEqual({ label: "No heartbeat yet", tone: "", seen: null });
    expect(machineState({ status: "busy", last_heartbeat_at: new Date(now - 60_000).toISOString() }, now)).toEqual({ label: "Busy", tone: "ok", seen: "1m ago" });
    expect(machineState({ status: "fault", last_heartbeat_at: T }, now).tone).toBe("bad");
    const old = machineState({ status: "online", last_heartbeat_at: new Date(now - STALE_MS - 3 * 3_600_000).toISOString() }, now);
    expect(old).toEqual({ label: "Last seen 3h ago", tone: "", seen: "3h ago" });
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
  it("suggests the space's pages and the everywhere pages, never the overview", () => {
    const kinds = pagesFor(catalog, "deployment").map((p) => p.kind);
    expect(kinds).toEqual(expect.arrayContaining(["canvas", "deploy.timeline", "emu.twin"]));
    expect(kinds).not.toContain("space.home");
    expect(kinds).not.toContain("app");
    expect(pagesFor(catalog, "s-new").map((p) => p.kind)).toEqual(["exodyne.glance", "changewatch", "canvas"]);
    const all = [...pagesFor(catalog, "dodo"), ...otherPages(catalog, "dodo")];
    expect(kinds).not.toContain("web"); // web tabs come from bookmarks and the field, not the page list
    expect(new Set(all.map((p) => p.kind)).size).toBe(catalog.pages.length - 3);
  });
  it("lists apps and lifecycles", () => {
    expect(appsFor(catalog, "dodo").map((a) => a.id)).toEqual(["drone-simulator", "phifactory"]);
    expect(lifecycles(catalog).map((s) => s.lifecycle)).toEqual(["01", "02", "03", "04"]);
  });
  it("carries no content: no goals or summaries in the catalog spaces", () => {
    for (const s of catalog.spaces) {
      expect(Object.keys(s)).not.toContain("goals");
      expect(Object.keys(s)).not.toContain("summary");
    }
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

const deployment = () => props({ id: "deployment", name: "Deployment & Commissioning", color: "blue", lifecycle: "03" });

beforeEach(() => {
  mirror.dispose();
  clearQueries();
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("SpaceHome", () => {
  it("signed out: says goals live in Omegastar and shows no content of its own", async () => {
    setDataBackend((fake = fakeData({ status: { ...SIGNED_OUT } })));
    const { default: SpaceHome } = await import("./SpaceHome");
    const p = props({ id: "manufacturing", name: "Manufacturing", color: "orange", lifecycle: "02", icon: "sun" });
    render(<SpaceHome {...p} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Manufacturing");
    expect(document.querySelector(".home-hero .eyebrow")?.textContent).toBe("Build");
    expect(document.querySelectorAll(".home-rail-icon svg")).toHaveLength(4);
    expect(document.querySelector(".home-rail")?.textContent).not.toMatch(/0[1-4]/);
    await screen.findByText(/Goals are kept in Omegastar/);
    expect(document.querySelector(".home-meta")).toBeNull();
    expect(screen.queryByText(/Where it stands|Owner ·|Why us|Robots/)).toBeNull();
    fireEvent.click(screen.getByText("CAD viewer"));
    expect(p.open).toHaveBeenCalledWith({ kind: "cad.viewer" });
    fireEvent.click(screen.getByText("Gate"));
    expect(p.open).toHaveBeenCalledWith({ kind: "app", params: { app: "gate", url: "https://gate.apps.exowatt.com/" } });
  });

  it("draws the space's goals, owner, where it stands and links from Omegastar", async () => {
    const link = { label: "IS-Deployment", url: "https://github.com/Exowatt-ExoDyne/IS-Deployment", note: "Isaac model" };
    signedIn({
      people: [person("p1", "Ada Lovelace", "ada@exowatt.com")],
      space_goals: [goal("g2", "deployment", "Timeline", 2, { status: "done" }), goal("g1", "deployment", "Crane plan", 1, { owner_person_id: "p1", due_on: "2026-11-01" })],
      space_profiles: [profile({ owner_person_id: "p1", summary: "Getting P3s on site.", where_it_stands: "First site scanned.", links: [link] })],
    });
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...deployment()} />);
    await screen.findByText("Crane plan");
    expect(screen.getByText("Owner · Ada Lovelace")).toBeTruthy();
    expect(screen.getByText("1 of 2 goals done")).toBeTruthy();
    expect(screen.getByText("Getting P3s on site.")).toBeTruthy();
    expect(screen.getByText("First site scanned.")).toBeTruthy();
    expect(screen.getByText("Ada Lovelace · due 1 Nov")).toBeTruthy();
    expect(screen.getByText("IS-Deployment")).toBeTruthy();
    const titles = [...document.querySelectorAll(".home-goal .home-check")].map((b) => b.getAttribute("aria-label"));
    expect(titles).toEqual(["Crane plan", "Timeline"]);
  });

  it("edits goals through Omegastar: check, add, rename and remove", async () => {
    signedIn({ space_goals: [goal("g1", "deployment", "Vehicle logistics", 1)] });
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...deployment()} />);
    const box = await screen.findByRole("checkbox", { name: "Vehicle logistics" });
    fireEvent.click(box);
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Vehicle logistics" }).getAttribute("aria-checked")).toBe("true"));
    expect(fake.calls.find((c) => c.method === "PATCH")).toMatchObject({ path: "/space-goals/g1", body: { status: "done" } });

    fireEvent.change(screen.getByLabelText("Add a goal"), { target: { value: "  Crane plan " } });
    fireEvent.submit(screen.getByLabelText("Add a goal").closest("form")!);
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
    fireEvent.click(await screen.findByRole("checkbox", { name: "Vehicle logistics" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("checkbox", { name: "Vehicle logistics" }).getAttribute("aria-checked")).toBe("false");
  });

  it("empty: plain sentences, and writing where it stands creates the profile", async () => {
    signedIn({});
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...deployment()} />);
    await screen.findByText(/No goals yet/);
    expect(screen.getByText(/Not written yet/)).toBeTruthy();
    expect(document.querySelector(".home-meta")).toBeNull();
    expect(screen.queryByText("Milestones")).toBeNull();
    expect(screen.queryByText(/Robots/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit where it stands" }));
    fireEvent.change(screen.getByLabelText("Where it stands"), { target: { value: " First unit enrolled. " } });
    await act(async () => void fireEvent.submit(screen.getByLabelText("Where it stands").closest("form")!));
    await screen.findByText("First unit enrolled.");
    expect(fake.calls.find((c) => c.method === "POST")).toMatchObject({ path: "/space-profiles", body: { space_id: "deployment", where_it_stands: "First unit enrolled." } });
  });

  it("links a goal titled Enrollment → EMS to the commissioning guide", async () => {
    signedIn({ space_goals: [goal("g1", "deployment", "Enrollment → EMS", 1)] });
    const { default: SpaceHome } = await import("./SpaceHome");
    const p = deployment();
    render(<SpaceHome {...p} />);
    fireEvent.click(await screen.findByRole("button", { name: /One-scan commissioning/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "deploy.commission", params: { guide: "1" } });
  });

  it("opens P3 Commissioning, an app built into Omega Star, as its own page", async () => {
    const { default: SpaceHome } = await import("./SpaceHome");
    const p = props({ id: "deployment", name: "Deployment & Commissioning", color: "blue", lifecycle: "03" });
    render(<SpaceHome {...p} />);
    const tile = await screen.findByRole("button", { name: /P3 Commissioning/ });
    expect(tile.textContent).toContain("Omega Star");
    fireEvent.click(tile);
    expect(p.open).toHaveBeenCalledWith({ kind: "deploy.commission" });
  });

  it("opens P3 Transit, built into Omega Star, as the Transit page", async () => {
    const { default: SpaceHome } = await import("./SpaceHome");
    const p = props({ id: "deployment", name: "Deployment & Commissioning", color: "blue", lifecycle: "03" });
    render(<SpaceHome {...p} />);
    const tile = await screen.findByRole("button", { name: /P3 Transit/ });
    expect(tile.textContent).toContain("Omega Star");
    fireEvent.click(tile);
    expect(p.open).toHaveBeenCalledWith({ kind: "deploy.transit" });
  });

  it("Simulations: machines with their heartbeat status, and milestones", async () => {
    const fresh = new Date(Date.now() - 2 * 60_000).toISOString();
    signedIn({
      machines: [machine("m1", "dexi-5-01", { status: "busy", last_heartbeat_at: fresh, description: "Drone" }), machine("m2", "dodo-sim-2", { kind: "sim_host", host: "10.0.0.2" })],
      milestones: [milestone("s1", "2026-10-08", "First real flight", { url: "https://example.test/flight" }), milestone("s2", "2999-01-01", "Later", { status: "planned" })],
    });
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...props({ id: "dodo", name: "Simulations", color: "purple", icon: "orbit" })} />);
    await screen.findByText("dexi-5-01");
    expect(screen.getByText("Busy")).toBeTruthy();
    expect(screen.getByText("No heartbeat yet")).toBeTruthy();
    expect(screen.getByText(/10\.0\.0\.2/)).toBeTruthy();
    expect(screen.getByText("First real flight")).toBeTruthy();
    expect(document.querySelector(".home-sofar li.planned")?.textContent).toContain("Later");
    expect(screen.queryByText("Why us")).toBeNull();
  });

  it("Simulations with no machines says how they get there", async () => {
    signedIn({});
    const { default: SpaceHome } = await import("./SpaceHome");
    render(<SpaceHome {...props({ id: "dodo", name: "Simulations", color: "purple", icon: "orbit" })} />);
    await screen.findByText(/No machines report to this space yet/);
    expect(screen.queryByText(/DEXI-5|Unitree|dodo-sim/)).toBeNull();
  });

  it("lets a user-made space keep a description", async () => {
    signedIn({});
    const { default: SpaceHome } = await import("./SpaceHome");
    const p = props({ id: "s-123", name: "Side quest", color: "pink" });
    render(<SpaceHome {...p} />);
    expect(screen.getByText("Space")).toBeTruthy();
    fireEvent.click(screen.getByText("Add a description"));
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "  Crane research " } });
    await act(async () => void fireEvent.submit(screen.getByLabelText("Description").closest("form")!));
    expect(p.setParams).toHaveBeenCalledWith({ description: "Crane research" });
    await screen.findByText(/No goals yet/);
  });
});
