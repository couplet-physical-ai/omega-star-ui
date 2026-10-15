import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { PageProps } from "../types";

const mem = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../../omega/store", async (orig) => {
  const actual = await orig<typeof import("../../omega/store")>();
  return {
    ...actual,
    store: {
      get: vi.fn(async (k: string) => mem.get(k)),
      set: vi.fn(async (k: string, v: unknown) => void mem.set(k, structuredClone(v))),
      delete: vi.fn(async (k: string) => void mem.delete(k)),
      keys: vi.fn(async () => [...mem.keys()]),
    },
  };
});

import TimelinePage from "./TimelinePage";

function props(params?: Record<string, string>): PageProps {
  return {
    tab: {
      id: "t-1",
      page: { kind: "deploy.timeline", params },
      title: "Deployment timeline",
      parent: null,
      createdAt: "",
      lastSeen: "",
    },
    space: {
      id: "deployment",
      name: "Deployment & Commissioning",
      icon: "truck",
      color: "blue",
      lifecycle: "03",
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
  };
}

beforeEach(() => {
  mem.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 14, 10, 0, 0));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("TimelinePage", () => {
  it("renders the seed in both bands and the table", async () => {
    render(<TimelinePage {...props()} />);
    const sofar = await screen.findByRole("region", { name: "So far" });
    const ahead = screen.getByRole("region", { name: "Road ahead" });
    within(sofar).getByRole("button", { name: /First real DEXI-5 flight/ });
    within(sofar).getByRole("button", { name: /Felipe's whiteboard/ });
    within(ahead).getByRole("button", { name: /A 10 MW site/ });
    expect(within(ahead).getAllByText("Q4")).toHaveLength(3);
    expect(within(sofar).getAllByText("Today").length).toBe(1);
    expect(screen.getAllByTestId("tl-row")).toHaveLength(14);
    expect(screen.getAllByText("Proposed").length).toBeGreaterThanOrEqual(5);
  });

  it("zoom Week shows only the so-far band and writes the param", async () => {
    const p = props({ zoom: "week" });
    render(<TimelinePage {...p} />);
    await screen.findByRole("region", { name: "So far" });
    expect(screen.queryByRole("region", { name: "Road ahead" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Quarter" }));
    expect(p.setParams).toHaveBeenCalledWith({ zoom: "quarter" });
  });

  it("loads a stored doc instead of the seed", async () => {
    mem.set("deploy.timeline/t-1", { v: 1, milestones: [{ id: "a", title: "Stored one", start: "2027-03-01", status: "planned" }] });
    render(<TimelinePage {...props()} />);
    await screen.findByRole("button", { name: /Stored one/ });
    expect(screen.getAllByTestId("tl-row")).toHaveLength(1);
    expect(screen.queryByText("Omega Star")).toBeNull();
  });

  it("adds a milestone and saves it", async () => {
    render(<TimelinePage {...props()} />);
    await screen.findByRole("region", { name: "So far" });
    fireEvent.click(screen.getByRole("button", { name: /Add milestone/ }));
    const panel = screen.getByRole("complementary", { name: "New milestone" });
    fireEvent.click(within(panel).getByRole("button", { name: "Save" }));
    within(panel).getByRole("alert");
    const title = within(panel).getAllByRole("textbox")[0];
    fireEvent.change(title, { target: { value: "First site walk" } });
    const dates = panel.querySelectorAll('input[type="date"]');
    expect((dates[0] as HTMLInputElement).value).toBe("2026-10-14");
    fireEvent.change(dates[0], { target: { value: "2027-04-02" } });
    fireEvent.change(within(panel).getByRole("combobox"), { target: { value: "planned" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Save" }));
    expect(screen.queryByRole("complementary")).toBeNull();
    within(screen.getByRole("region", { name: "Road ahead" })).getByRole("button", { name: /First site walk/ });
    expect(screen.getAllByTestId("tl-row")).toHaveLength(15);
    await waitFor(() => {
      const doc = mem.get("deploy.timeline/t-1") as { v: number; milestones: { title: string; start: string }[] };
      expect(doc?.v).toBe(1);
      expect(doc.milestones.find((m) => m.title === "First site walk")?.start).toBe("2027-04-02");
    });
  });

  it("edits and deletes a milestone", async () => {
    render(<TimelinePage {...props()} />);
    const btn = await screen.findByRole("button", { name: /EPS27 design freeze/ });
    fireEvent.click(btn);
    const panel = screen.getByRole("complementary", { name: "Edit milestone" });
    fireEvent.change(within(panel).getAllByRole("textbox")[0], { target: { value: "EPS27 freeze" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: /EPS27 freeze/ });

    fireEvent.click(screen.getByRole("button", { name: /EPS27 freeze/ }));
    const p2 = screen.getByRole("complementary", { name: "Edit milestone" });
    fireEvent.click(within(p2).getByRole("button", { name: /Delete/ }));
    await act(async () => {
      fireEvent.click(within(p2).getByRole("button", { name: /Click again to delete/ }));
    });
    expect(screen.queryByRole("button", { name: /EPS27/ })).toBeNull();
    expect(screen.getAllByTestId("tl-row")).toHaveLength(13);
  });

  it("tolerates a store that throws", async () => {
    const { store } = await import("../../omega/store");
    vi.mocked(store.get).mockRejectedValueOnce(new Error("no idb"));
    render(<TimelinePage {...props()} />);
    await screen.findByRole("button", { name: /Orb capture ships/ });
  });
});
