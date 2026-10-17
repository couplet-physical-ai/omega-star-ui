import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("./api", () => ({
  agentApi: {
    onDrivers: () => () => {},
    drivers: async () => ({ drivers: [] }),
    driverStop: async () => {},
    driverResume: async () => {},
  },
}));

import { Activity, buildBlocks, groupEnded, stepError, toolIcon, workedFor, type ActivityGroup } from "./Activity";
import { fmtMs, fmtSpan, plainTool, statusLine, suggestionsFor } from "./format";
import { Bot, Eye, LayoutDashboard, MousePointerClick, PenLine, Plug, Table, Wrench } from "lucide-react";
import type { AgentItem, DriverRun } from "./types";

afterEach(cleanup);

let n = 0;
const item = (p: Partial<AgentItem> & Pick<AgentItem, "kind">): AgentItem => ({
  id: `i${++n}`,
  text: "",
  tool: "",
  ok: true,
  ms: 0,
  at: "2026-10-14T10:00:00.000Z",
  aside: false,
  running: false,
  title: "",
  warning: "",
  ...p,
});
const t = (s: number) => new Date(Date.UTC(2026, 9, 14, 10, 0, s)).toISOString();

describe("durations", () => {
  it("formats step times", () => {
    expect(fmtMs(380)).toBe("380 ms");
    expect(fmtMs(1400)).toBe("1.4 s");
    expect(fmtMs(12_000)).toBe("12 s");
    expect(fmtMs(72_000)).toBe("1 min 12 s");
  });
  it("formats spans with a floor of 1 s", () => {
    expect(fmtSpan(0.2)).toBe("1 s");
    expect(fmtSpan(4)).toBe("4 s");
    expect(fmtSpan(120)).toBe("2 min");
  });
});

describe("buildBlocks", () => {
  it("folds a question's steps, asides and quiet notes into one activity", () => {
    const items = [
      item({ kind: "user", text: "Q", at: t(0) }),
      item({ kind: "note", text: "About Orders", at: t(0) }),
      item({ kind: "tool", tool: "orders_query", ms: 400, at: t(1) }),
      item({ kind: "assistant", aside: true, text: "next", at: t(2) }),
      item({ kind: "note", text: "Retried once", at: t(2) }),
      item({ kind: "tool", tool: "page_click", ok: false, warning: "No e1", ms: 2000, at: t(10) }),
      item({ kind: "assistant", text: "Done.", at: t(13) }),
    ];
    const blocks = buildBlocks(items, false);
    expect(blocks.map((b) => b.type)).toEqual(["user", "note", "activity", "answer"]);
    const g = (blocks[2] as { group: ActivityGroup }).group;
    expect(g.items).toHaveLength(4);
    expect(g.started).toBe(t(0));
    expect(g.running).toBe(false);
    expect(groupEnded(g)).toBe(Date.parse(t(12)));
    expect(workedFor(g)).toBe("Worked for 12 s · 2 steps");
  });

  it("keeps failure notes as callouts and starts a new activity after them", () => {
    const blocks = buildBlocks(
      [
        item({ kind: "user", at: t(0) }),
        item({ kind: "tool", at: t(1) }),
        item({ kind: "note", ok: false, text: "Timed out", at: t(2) }),
        item({ kind: "tool", at: t(3) }),
      ],
      false,
    );
    expect(blocks.map((b) => b.type)).toEqual(["user", "activity", "note", "activity"]);
  });

  it("marks only the newest question's activity running, or adds a thinking row", () => {
    const asked = [item({ kind: "user", at: t(0) }), item({ kind: "tool", at: t(1), running: true })];
    const b = buildBlocks(asked, true);
    expect(b.map((x) => x.type)).toEqual(["user", "activity"]);
    expect((b[1] as { group: ActivityGroup }).group.running).toBe(true);
    expect(buildBlocks([item({ kind: "user", at: t(0) })], true).map((x) => x.type)).toEqual(["user", "thinking"]);
  });

  it("places an outside driver's card where it began", () => {
    const run: DriverRun = { id: "mcp-1", name: "Claude Code", kind: "mcp", state: "thinking", since: t(5), steps: [] };
    const blocks = buildBlocks([item({ kind: "user", at: t(0) }), item({ kind: "assistant", at: t(2) }), item({ kind: "user", at: t(9) })], false, [run]);
    expect(blocks.map((b) => b.type)).toEqual(["user", "answer", "run", "user"]);
  });
});

describe("Activity row", () => {
  it("summarises collapsed and expands to the steps with the error", () => {
    const items = [
      item({ kind: "tool", tool: "jev_run", title: "Jev: create a PO", ms: 9000, at: t(1) }),
      item({ kind: "tool", tool: "page_type", ok: false, text: "typed\n→ Field is read-only", ms: 120, at: t(10) }),
    ];
    render(<Activity group={{ id: "g", items, started: t(0), running: false }} status="" />);
    const head = screen.getByRole("button", { name: /Worked for 10 s · 2 steps · 1 failed/ });
    fireEvent.click(head);
    expect(screen.getByText("Jev: create a PO")).toBeTruthy();
    expect(screen.getByText("Type")).toBeTruthy();
    expect(screen.getByText("Field is read-only")).toBeTruthy();
    expect(screen.getByText("9.0 s")).toBeTruthy();
    expect(screen.getByText("120 ms")).toBeTruthy();
  });

  it("says 'with errors' for steps that ran with a warning", () => {
    render(<Activity group={{ id: "g", items: [item({ kind: "tool", warning: "2 of 60 not applied", ms: 50, at: t(0) })], started: t(0), running: false }} status="" />);
    expect(screen.getByRole("button", { name: /1 step · 1 with errors/ })).toBeTruthy();
  });
});

describe("helpers", () => {
  it("maps tools to icons by prefix", () => {
    expect(toolIcon("page_snapshot")).toBe(Eye);
    expect(toolIcon("page_click")).toBe(MousePointerClick);
    expect(toolIcon("omega_tab_open")).toBe(LayoutDashboard);
    expect(toolIcon("jev_run")).toBe(Bot);
    expect(toolIcon("inventory_query")).toBe(Table);
    expect(toolIcon("canvas_apply")).toBe(PenLine);
    expect(toolIcon("feads__list")).toBe(Plug);
    expect(toolIcon("other")).toBe(Wrench);
  });
  it("words tools and errors", () => {
    expect(plainTool("page_snapshot")).toBe("Read the page");
    expect(plainTool("inventory_query")).toBe("Inventory query");
    expect(plainTool("feads__list_issues")).toBe("Feads: list issues");
    expect(plainTool("my-tools__do_it")).toBe("My tools: do it");
    expect(stepError(item({ kind: "tool", ok: false, text: "x\n→ boom" }))).toBe("boom");
  });
  it("says how a run ended", () => {
    const base: DriverRun = { id: "x", name: "Claude Code", kind: "mcp", state: "ended", since: t(0), steps: [{ tool: "a", ok: true, ms: 1, at: t(0) }] };
    expect(statusLine({ ...base, status: "done", note: "Found 3" }, false)).toBe("Done — Found 3");
    expect(statusLine({ ...base, status: "stopped" }, true)).toBe("Stopped by you");
    expect(statusLine({ ...base, status: "ended" }, false)).toBe("Finished · 1 step");
    expect(statusLine({ ...base, state: "acting" }, false)).toBe("Working · 1 step");
    expect(statusLine({ ...base, state: "thinking" as DriverRun["state"] }, false)).toBe("Working · 1 step");
    expect(statusLine({ ...base, status: "blocked", note: "Needs a login" }, false)).toBe("Blocked — Needs a login");
    expect(statusLine({ ...base, status: "error", note: "x" }, false)).toBe("Error — x");
  });
  it("picks suggestions by page-kind prefix with a generic fallback", () => {
    expect(suggestionsFor("procurement.orders")[0]).toBe("Which requests are waiting for approval?");
    expect(suggestionsFor("inventory.sheet")).toContain("Which items are below reorder?");
    expect(suggestionsFor("cad.viewer")[0]).toBe("What am I looking at?");
    expect(suggestionsFor("space.home")).toEqual(["Summarise this page", "What can I do here?", "List the main things on this page"]);
  });
});
