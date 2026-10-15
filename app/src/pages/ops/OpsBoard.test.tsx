import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const mem = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../../omega/store", () => ({
  store: {
    get: async (k: string) => mem.get(k),
    set: async (k: string, v: unknown) => void mem.set(k, structuredClone(v)),
    delete: async (k: string) => void mem.delete(k),
    keys: async (p: string) => [...mem.keys()].filter((k) => k.startsWith(p)),
  },
  debounce: <A extends unknown[]>(fn: (...a: A) => void) => {
    const d = (...a: A) => fn(...a);
    d.flush = () => {};
    return d;
  },
}));

import OpsBoard from "./OpsBoard";
import type { PageProps } from "../types";
import type { BoardData } from "./board";

const props = (): PageProps =>
  ({
    tab: { id: "t-1", page: { kind: "ops.board" }, title: "O&M board", parent: null, createdAt: "", lastSeen: "" },
    space: {
      id: "operations",
      name: "Continued Ops",
      icon: "activity",
      color: "green",
      lifecycle: "04",
      pinned: [],
      tabs: [],
      activeTab: null,
      split: null,
      bookmarks: [],
    },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  }) as PageProps;

const column = (label: string) => screen.getByRole("region", { name: `${label} column` });
const cardsIn = (label: string) => within(column(label)).queryAllByRole("button", { name: /Open to edit/ });

beforeEach(() => mem.clear());
afterEach(cleanup);

describe("OpsBoard", () => {
  it("renders the sample board with columns, counts and the sample label", async () => {
    render(<OpsBoard {...props()} />);
    expect(await screen.findByText("Sample data")).toBeTruthy();
    expect(screen.getByText("Continued Ops", { exact: false })).toBeTruthy();
    for (const l of ["Planned", "Scheduled", "In progress", "Done"]) expect(cardsIn(l).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Hive lens cleaning").length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText("Robot").length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText("Person").length).toBeGreaterThan(0);
    // seeded board is persisted under the tab key
    await act(async () => {});
    expect((mem.get("ops.board/t-1") as BoardData).sample).toBe(true);
  });

  it("filters by site and by assignee type", async () => {
    render(<OpsBoard {...props()} />);
    await screen.findByText("Sample data");
    const all = screen.getAllByRole("button", { name: /Open to edit/ }).length;
    fireEvent.change(screen.getByLabelText("Filter by site"), { target: { value: "Austin HQ" } });
    const hq = screen.getAllByRole("button", { name: /Open to edit/ });
    expect(hq.length).toBeGreaterThan(0);
    expect(hq.length).toBeLessThan(all);
    for (const c of hq) expect(c.getAttribute("aria-label")).toContain("Austin HQ");

    fireEvent.change(screen.getByLabelText("Filter by site"), { target: { value: "all" } });
    fireEvent.click(screen.getByRole("button", { name: "Robots" }));
    const robots = screen.getAllByRole("button", { name: /Open to edit/ });
    expect(robots.length).toBeLessThan(all);
    expect(screen.queryAllByLabelText("Person")).toHaveLength(0);
  });

  it("moves a card to the next column with the arrow control and saves", async () => {
    render(<OpsBoard {...props()} />);
    await screen.findByText("Sample data");
    const before = cardsIn("Planned").length;
    const blower = within(column("Planned")).getByRole("button", { name: /^Blower service/ });
    expect(blower).toBeTruthy();
    fireEvent.click(within(column("Planned")).getByRole("button", { name: "Move Blower service to Scheduled" }));
    expect(cardsIn("Planned").length).toBe(before - 1);
    expect(within(column("Scheduled")).getByRole("button", { name: /^Blower service/ })).toBeTruthy();
    await act(async () => {});
    const saved = mem.get("ops.board/t-1") as BoardData;
    expect(saved.cards.find((c) => c.title === "Blower service")!.status).toBe("scheduled");
  });

  it("adds, edits and deletes a card", async () => {
    render(<OpsBoard {...props()} />);
    await screen.findByText("Sample data");
    fireEvent.click(screen.getByRole("button", { name: "Add task to Done" }));
    const dlg = screen.getByRole("dialog", { name: "Add task" });
    fireEvent.change(within(dlg).getByLabelText("Title"), { target: { value: "Receiver wash test" } });
    fireEvent.change(within(dlg).getByLabelText("Assignee"), { target: { value: "Go2" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Add task" }));
    const added = within(column("Done")).getByRole("button", { name: /^Receiver wash test/ });

    fireEvent.click(added);
    const edit = screen.getByRole("dialog", { name: "Edit task" });
    expect((within(edit).getByLabelText("Assignee type") as HTMLSelectElement).value).toBe("robot");
    fireEvent.change(within(edit).getByLabelText("Status"), { target: { value: "planned" } });
    fireEvent.click(within(edit).getByRole("button", { name: "Save" }));
    expect(within(column("Planned")).getByRole("button", { name: /^Receiver wash test/ })).toBeTruthy();

    fireEvent.click(within(column("Planned")).getByRole("button", { name: /^Receiver wash test/ }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.queryByRole("button", { name: /^Receiver wash test/ })).toBeNull();
  });

  it("loads a saved board, and clearing drops the sample label", async () => {
    mem.set("ops.board/t-1", {
      v: 1,
      sample: false,
      cards: [{ id: "x", title: "PCU inspection", site: "Plant 1", due: "", assignee: "Ana", status: "in_progress" }],
    });
    render(<OpsBoard {...props()} />);
    expect(await screen.findByText("PCU inspection")).toBeTruthy();
    expect(screen.queryByText("Sample data")).toBeNull();
    expect(cardsIn("In progress")).toHaveLength(1);
    window.confirm = () => true;
    fireEvent.click(screen.getByRole("button", { name: /Clear/ }));
    expect(screen.getByText("No tasks yet")).toBeTruthy();
  });

  it("tolerates a store that fails", async () => {
    const { store } = await import("../../omega/store");
    const spy = vi.spyOn(store, "get").mockRejectedValueOnce(new Error("no idb"));
    render(<OpsBoard {...props()} />);
    expect(await screen.findByText("Sample data")).toBeTruthy();
    spy.mockRestore();
  });
});
