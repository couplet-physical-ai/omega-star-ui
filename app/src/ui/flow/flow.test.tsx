import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  Badge, DeeperLinks, Empty, ErrorLine, FlowPage, fmtCount, Group, GroupedList, GroupHead, Groups, groupBy, KpiTiles as Kpis, LiveStatus, Rows, KpiTiles, lifeStates, Lifetime, Meter, mixOf, OtherApps, P3_LIFE, PageHeader, Row, Section, Sim, StageStrip, stageName, stageParam, StatusBadge,
  type GroupDef, type Stage,
} from "./index";

afterEach(cleanup);
beforeEach(() => localStorage.clear());

describe("Badge", () => {
  it("leads with the count: 3 late", () => {
    render(<Badge tone="warn" count={3}>late</Badge>);
    const b = screen.getByText("late").closest(".f-badge")!;
    expect(b.textContent).toBe("3late");
    expect(b.className).toContain("warn");
  });
  it("is a tiny count chip alone, and nothing when empty", () => {
    const { container } = render(<><Badge count={12900} /><Badge /></>);
    const chips = container.querySelectorAll(".f-badge");
    expect(chips).toHaveLength(1);
    expect(chips[0].className).toContain("f-badge-n");
    expect(chips[0].textContent).toBe("12.9K");
  });
  it("Sim says it once, named for screen readers", () => {
    render(<Sim scenario="is-manufacturing-sim" />);
    const s = screen.getByRole("img", { name: /Simulated\. Made-up data from the Manufacturing simulation/ });
    expect(s.textContent).toBe("Sim");
  });
  it("StatusBadge words an enum and keeps its tone", () => {
    render(<StatusBadge entity="lot" value="on_hold" />);
    const b = document.querySelector(".f-badge")!;
    expect(b.textContent).toMatch(/hold/i);
    expect(b.className).toContain("warn");
  });
  it("plain badges are not focusable (they sit inside buttons)", () => {
    render(<Badge tone="warn" count={2} tip="Two lots are late" plain>late</Badge>);
    const b = document.querySelector(".f-badge")!;
    expect(b.hasAttribute("tabindex")).toBe(false);
    expect(b.getAttribute("title")).toBe("Two lots are late");
  });
  it("formats counts compactly past 9,999", () => {
    expect(fmtCount(1284)).toBe("1,284");
    expect(fmtCount(4_200_000)).toBe("4.2M");
  });
});

describe("PageHeader", () => {
  it("shows the title, at most 2 badges (Sim counts) and 2 actions", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(
      <PageHeader
        title="Inventory"
        sim
        badges={[<Badge key="a" tone="warn" count={3}>late</Badge>, <Badge key="b">extra</Badge>]}
        actions={[<button key="1">Export</button>, <button key="2">Scan</button>, <button key="3">Third</button>]}
        tip="Stock by part and place."
      />,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Inventory" })).toBeTruthy();
    const head = document.querySelector(".f-head")!;
    expect(head.querySelectorAll(".f-head-badges > *")).toHaveLength(2);
    expect(within(head as HTMLElement).queryByText("extra")).toBeNull();
    expect(screen.queryByRole("button", { name: "Third" })).toBeNull();
    expect(screen.getByRole("button", { name: "About this page" })).toBeTruthy();
    warn.mockRestore();
  });
  it("has no tip button without a tip", () => {
    render(<PageHeader title="Sites" />);
    expect(screen.queryByRole("button", { name: "About this page" })).toBeNull();
  });
});

const STAGES: Stage[] = [
  { key: "expected", label: "Expected", count: 4 },
  { key: "received", label: "Received", count: 10, attention: 3, attentionLabel: "late" },
  { key: "released", label: "Released", count: 0 },
  { key: "used", label: "Used", count: 653 },
];

describe("StageStrip", () => {
  it("names each stage with its count and attention", () => {
    expect(stageName(STAGES[1], "lot")).toBe("Received, 10 lots, 3 late");
    render(<StageStrip stages={STAGES} label="Lot stages" noun="lot" onSelect={() => {}} />);
    expect(screen.getByRole("group", { name: "Lot stages" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Received, 10 lots, 3 late" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Used, 653 lots" })).toBeTruthy();
  });
  it("selects a stage, and a second click (or Show all) clears it", () => {
    const onSelect = vi.fn();
    const { rerender } = render(<StageStrip stages={STAGES} label="Lot stages" noun="lot" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: /^Received/ }));
    expect(onSelect).toHaveBeenLastCalledWith("received");
    rerender(<StageStrip stages={STAGES} value="received" label="Lot stages" noun="lot" onSelect={onSelect} />);
    const sel = screen.getByRole("button", { name: /^Received/ });
    expect(sel.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(sel);
    expect(onSelect).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });
  it("is one tab stop; arrows, Home / End move, Escape clears", () => {
    const onSelect = vi.fn();
    render(<StageStrip stages={STAGES} value="received" label="Lot stages" onSelect={onSelect} />);
    const btns = screen.getAllByRole("button").filter((b) => b.classList.contains("f-stage"));
    expect(btns.map((b) => b.tabIndex)).toEqual([-1, 0, -1, -1]);
    btns[1].focus();
    fireEvent.keyDown(btns[1], { key: "ArrowRight" });
    expect(document.activeElement).toBe(btns[2]);
    fireEvent.keyDown(btns[2], { key: "End" });
    expect(document.activeElement).toBe(btns[3]);
    fireEvent.keyDown(btns[3], { key: "ArrowRight" });
    expect(document.activeElement).toBe(btns[0]);
    fireEvent.keyDown(btns[0], { key: "ArrowLeft" });
    expect(document.activeElement).toBe(btns[3]);
    fireEvent.keyDown(btns[3], { key: "Escape" });
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });
  it("is read-only without onSelect", () => {
    render(<StageStrip stages={STAGES} label="Build stages" />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(document.querySelectorAll(".f-stage")).toHaveLength(4);
  });
});

const rows = (n: number, p: string) => Array.from({ length: n }, (_, i) => ({ key: `${p}${i}`, title: `${p} ${i}`, onOpen: () => {} }));

const GROUPS: GroupDef[] = [
  { key: "late", label: "Late", rows: rows(3, "late"), attention: true, mix: [{ label: "late", count: 2, tone: "warn" }, { label: "on hold", count: 0, tone: "warn" }] },
  { key: "ok", label: "On time", rows: rows(5, "ok"), fact: "Arrives Oct 21" },
  { key: "none", label: "Nothing", rows: [] },
];

describe("GroupedList", () => {
  it("collapses every group but the attention one, and hides empty groups", () => {
    render(<GroupedList groups={GROUPS} label="Inbound" />);
    const heads = screen.getAllByRole("button", { expanded: false }).concat(screen.getAllByRole("button", { expanded: true })).filter((b) => b.classList.contains("f-group-head"));
    expect(heads).toHaveLength(2);
    expect(screen.getByRole("button", { name: /^Late/ }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: /^On time/ }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getAllByText(/^late \d$/)).toHaveLength(3);
    expect(screen.queryByText(/^ok \d$/)).toBeNull();
    expect(screen.queryByText("Nothing")).toBeNull();
  });
  it("shows count + non-zero mix badges + fact in the header", () => {
    render(<GroupedList groups={GROUPS} />);
    const late = screen.getByRole("button", { name: /^Late/ });
    expect(late.querySelector(".f-group-count")!.textContent).toBe("3");
    expect(late.querySelectorAll(".f-mix .f-badge")).toHaveLength(1);
    expect(screen.getByRole("button", { name: /^On time/ }).textContent).toContain("Arrives Oct 21");
  });
  it("one mix badge covering every row says the count once: the badge, no count pill", () => {
    render(<GroupedList groups={[{ key: "n", label: "Commissioned", rows: rows(6, "n"), mix: [{ label: "not online yet", count: 6, tone: "warn" }] }, { key: "m", label: "Mixed", rows: rows(3, "m"), mix: [{ label: "late", count: 3, tone: "warn" }, { label: "on hold", count: 1 }] }]} />);
    const n = screen.getByRole("button", { name: /^Commissioned/ });
    expect(n.querySelector(".f-group-count")).toBeNull();
    expect(n.textContent).toBe("Commissioned6not online yet");
    // Two kinds: the count stays.
    expect(screen.getByRole("button", { name: /^Mixed/ }).querySelector(".f-group-count")!.textContent).toBe("3");
  });
  it("opens and closes on click and with ← / →, and remembers it", () => {
    const onToggle = vi.fn();
    const { unmount } = render(<GroupedList groups={GROUPS} persistKey="test.inbound" onToggle={onToggle} />);
    const ok = screen.getByRole("button", { name: /^On time/ });
    fireEvent.click(ok);
    expect(ok.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByText(/^ok \d$/)).toHaveLength(5);
    expect(onToggle).toHaveBeenLastCalledWith("ok", true);
    const late = screen.getByRole("button", { name: /^Late/ });
    fireEvent.keyDown(late, { key: "ArrowLeft" });
    expect(late.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(late, { key: "ArrowRight" });
    fireEvent.keyDown(late, { key: "ArrowLeft" });
    unmount();
    render(<GroupedList groups={GROUPS} persistKey="test.inbound" />);
    expect(screen.getByRole("button", { name: /^On time/ }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: /^Late/ }).getAttribute("aria-expanded")).toBe("false");
  });
  it("handles 500 rows: closed groups render nothing, open ones cap at rowCap", () => {
    const big: GroupDef[] = Array.from({ length: 10 }, (_, g) => ({ key: `g${g}`, label: `Build ${g}`, rows: rows(50, `u${g}-`), open: g === 0 }));
    big[0] = { ...big[0], rows: rows(120, "u0-") };
    render(<GroupedList groups={big} rowCap={50} />);
    expect(document.querySelectorAll(".f-row")).toHaveLength(50);
    fireEvent.click(screen.getByRole("button", { name: "Show all 120" }));
    expect(document.querySelectorAll(".f-row")).toHaveLength(120);
  });
  it("rows are one line: title, badge, fact, and open on click", () => {
    const onOpen = vi.fn();
    render(<GroupedList groups={[{ key: "a", label: "A", open: true, rows: [{ key: "r", title: "P3 #0006", badge: <Badge tone="good">Operating</Badge>, fact: "Site 12", hint: "01a142d9", onOpen }] }]} />);
    const r = screen.getByRole("button", { name: /P3 #0006/ });
    expect(r.getAttribute("title")).toBe("01a142d9");
    expect(r.textContent).toContain("Operating");
    fireEvent.click(r);
    expect(onOpen).toHaveBeenCalled();
  });
  it("says one line when there is nothing", () => {
    render(<GroupedList groups={[{ key: "x", label: "X", rows: [] }]} empty="No lots yet" />);
    expect(screen.getByRole("status").textContent).toBe("No lots yet");
  });
  it("Group works on its own (uncontrolled)", () => {
    render(<Group label="Spares" count={2}><p>inside</p></Group>);
    expect(screen.queryByText("inside")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Spares/ }));
    expect(screen.getByText("inside")).toBeTruthy();
  });
});

describe("groupBy / mixOf", () => {
  const lots = [
    { id: "1", stage: "received", late: true },
    { id: "2", stage: "expected", late: false },
    { id: "3", stage: "received", late: true },
    { id: "4", stage: "used", late: false },
  ];
  it("groups in the given order and counts the mix", () => {
    const g = groupBy(lots, {
      by: (l) => l.stage,
      order: ["expected", "received", "used"],
      row: (l) => ({ key: l.id, title: `Lot ${l.id}` }),
      mix: (ls) => mixOf(ls, (l) => (l.late ? { label: "late", tone: "warn" } : null)),
      attention: (_, ls) => ls.some((l) => l.late),
    });
    expect(g.map((x) => x.key)).toEqual(["expected", "received", "used"]);
    expect(g[1].rows).toHaveLength(2);
    expect(g[1].mix).toEqual([{ label: "late", tone: "warn", count: 2 }]);
    expect(g.map((x) => x.attention)).toEqual([false, true, false]);
  });
});

describe("KpiTiles", () => {
  it("shows at most 4 big numbers; clickable ones are buttons", () => {
    const go = vi.fn();
    render(<KpiTiles items={[{ label: "Late", value: 3, tone: "warn", onClick: go }, { label: "In build", value: 12900 }, { label: "On hold", value: null }, { label: "Ready", value: 1 }, { label: "Fifth", value: 5 }]} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.queryByText("Fifth")).toBeNull();
    expect(screen.getByText("12.9K")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Late: 3" }));
    expect(go).toHaveBeenCalled();
  });
});

describe("Lifetime", () => {
  it("derives done / current / upcoming from the current stage", () => {
    expect(lifeStates(P3_LIFE, "ship").map((s) => s.state)).toEqual(["done", "done", "current", "upcoming", "upcoming", "upcoming"]);
    expect(lifeStates(P3_LIFE, null).every((s) => s.state === "upcoming")).toBe(true);
  });
  it("marks the current step and shows dates or notes", () => {
    const year = new Date().getFullYear();
    render(<Lifetime label="Life of P3 #0006" current="operate" stages={P3_LIFE.map((s) => (s.key === "build" ? { ...s, date: `${year}-10-16T15:00:00Z` } : s.key === "ship" ? { ...s, note: "LV0017" } : s))} />);
    const list = screen.getByRole("list", { name: "Life of P3 #0006" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(6);
    expect(items[5].getAttribute("aria-current")).toBe("step");
    expect(items[1].textContent).toMatch(/Oct 1[56]/);
    expect(items[1].textContent).not.toContain(String(year));
    expect(items[2].textContent).toContain("LV0017");
    expect(items[0].textContent).toContain("done");
  });
});

describe("Section", () => {
  it("can start collapsed; content renders only when open", () => {
    render(<Section title="History" count={42} defaultOpen={false}><p>rows</p></Section>);
    const h = screen.getByRole("button", { name: /History/ });
    expect(h.getAttribute("aria-expanded")).toBe("false");
    expect(h.textContent).toContain("42");
    expect(screen.queryByText("rows")).toBeNull();
    fireEvent.click(h);
    expect(screen.getByText("rows")).toBeTruthy();
    expect(screen.getByRole("region", { name: /History/ })).toBeTruthy();
  });
  it("remembers its state with persistKey", () => {
    const { unmount } = render(<Section title="Inside" defaultOpen={false} persistKey="serial.inside"><p>parts</p></Section>);
    fireEvent.click(screen.getByRole("button", { name: /Inside/ }));
    unmount();
    render(<Section title="Inside" defaultOpen={false} persistKey="serial.inside"><p>parts</p></Section>);
    expect(screen.getByText("parts")).toBeTruthy();
  });
  it("non-collapsible sections are always open, with no toggle", () => {
    render(<Section title="Now" collapsible={false}><p>summary</p></Section>);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("summary")).toBeTruthy();
  });
});

describe("Empty / ErrorLine", () => {
  it("Empty is one status line", () => {
    render(<Empty good>Nothing needs a look</Empty>);
    expect(screen.getByRole("status").textContent).toBe("Nothing needs a look");
  });
  it("ErrorLine words the error, keeps the raw detail on hover, and retries", () => {
    const retry = vi.fn();
    render(<ErrorLine error={{ status: 404, code: "not_found", message: "lot 9 missing" }} what="this lot" onRetry={retry} />);
    const a = screen.getByRole("alert");
    expect(a.textContent).toContain("This lot doesn't exist anymore");
    expect(a.getAttribute("title")).toContain("lot 9 missing");
    fireEvent.click(within(a).getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalled();
  });
  it("ErrorLine renders nothing without an error", () => {
    const { container } = render(<ErrorLine error={null} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("DeeperLinks / OtherApps", () => {
  it("links go deeper with one number each", () => {
    const open = vi.fn();
    render(<DeeperLinks links={[{ key: "inv", label: "Inventory", blurb: "Stock by part", count: 663, onOpen: open }]} />);
    fireEvent.click(screen.getByRole("button", { name: /Inventory/ }));
    expect(open).toHaveBeenCalled();
  });
  it("other apps say they open outside Omega Star", () => {
    const open = vi.fn();
    render(<OtherApps apps={[{ id: "gate", title: "Gate", url: "https://gate.apps.exowatt.com/" }]} onOpen={open} />);
    const a = screen.getByRole("link"); expect(a.textContent).toContain("Gate (opens outside Omega Star)");
    expect(a.getAttribute("target")).toBe("_blank");
    act(() => {
      fireEvent.click(a);
    });
    expect(open).toHaveBeenCalledWith("https://gate.apps.exowatt.com/");
  });
});

describe("kit additions", () => {
  it("LiveStatus says every connection state in words; reconnect counts down; retry is a button", () => {
    vi.useFakeTimers();
    const retry = vi.fn();
    render(
      <>
        <LiveStatus state="reconnecting" retryAt={Date.now() + 12_000} onRetry={retry} />
        <LiveStatus state="paused" newCount={3} />
        <LiveStatus state="signed-out" />
        <LiveStatus state="unavailable" />
      </>,
    );
    expect(screen.getByRole("button", { name: /Reconnecting · 12 s/ })).toBeTruthy();
    act(() => { vi.advanceTimersByTime(2000); });
    expect(screen.getByRole("button", { name: /Reconnecting · 10 s/ })).toBeTruthy();
    expect(screen.getByText("Paused · 3 new")).toBeTruthy();
    expect(screen.getByText("Signed out")).toBeTruthy();
    expect(screen.getByText("Not available")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Reconnecting/ }));
    expect(retry).toHaveBeenCalled();
    vi.useRealTimers();
  });
  it("GroupHead alone, KpiTiles keys not spread, strip without arrows", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const toggle = vi.fn();
    render(
      <>
        <GroupHead label="Today" count={14} open={false} onToggle={toggle} />
        <Kpis items={[{ key: "a", label: "Late", value: 3 }]} />
        <StageStrip label="Machines" arrows={false} stages={[{ key: "a", label: "A", count: 1 }, { key: "b", label: "B", count: 2 }]} />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Today/ }));
    expect(toggle).toHaveBeenCalled();
    expect(err.mock.calls.some((c) => String(c[0]).includes("key"))).toBe(false);
    expect(document.querySelector(".f-stage-arrow")).toBeNull();
    err.mockRestore();
  });

  it("flush list, dim row, always-shown actions, small count badge", () => {
    const { container } = render(
      <>
        <GroupedList flush groups={[{ key: "a", label: "A", open: true, rows: [{ key: "r", title: "Done thing", dim: true, actions: <button type="button">Accept</button>, showActions: true }] }]} />
        <Badge count={4} size="sm" />
      </>,
    );
    expect(container.querySelector(".f-glist.is-flush")).toBeTruthy();
    expect(container.querySelector(".f-row.is-dim")).toBeTruthy();
    expect(container.querySelector(".f-row-wrap.show-actions")).toBeTruthy();
    expect(container.querySelector(".f-badge-sm.f-badge-n")).toBeTruthy();
  });

  it("Rows: a plain list; StageStrip sets 2 narrow columns for 4 stages", () => {
    render(<><Rows label="Inside" rows={[{ key: "a", title: "PCU", onOpen: () => {} }]} /><StageStrip label="Stages" stages={[{ key: "a", label: "A", count: 1 }, { key: "b", label: "B", count: 1 }, { key: "c", label: "C", count: 1 }, { key: "d", label: "D", count: 1 }]} /></>);
    expect(screen.getByRole("region", { name: "Inside" }).querySelector(".f-row")?.textContent).toContain("PCU");
    expect((document.querySelector(".f-strip-list") as HTMLElement).style.getPropertyValue("--nn")).toBe("2");
  });

  it("GroupedList: groupCap keeps attention groups, ↑/↓ walk heads and rows, group action outside its button", () => {
    const gs: GroupDef[] = Array.from({ length: 8 }, (_, i) => ({
      key: `g${i}`, label: `Group ${i}`, attention: i === 6, rows: [{ key: `r${i}`, title: `Row ${i}`, onOpen: () => {} }],
      action: i === 0 ? <button type="button" className="btn ghost">PO progress</button> : undefined,
    }));
    render(<GroupedList groups={gs} groupCap={3} label="POs" />);
    expect(screen.getByRole("button", { name: /Group 6/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Group 4/ })).toBeNull();
    const head0 = screen.getByRole("button", { name: /Group 0/ });
    expect(head0.contains(screen.getByRole("button", { name: "PO progress" }))).toBe(false);
    head0.focus();
    fireEvent.keyDown(head0, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toContain("Group 1");
    const g6 = screen.getByRole("button", { name: /Group 6/ });
    g6.focus();
    fireEvent.keyDown(g6, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toContain("Row 6");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(g6);
    fireEvent.click(screen.getByRole("button", { name: "Show all 8 groups" }));
    expect(screen.getByRole("button", { name: /Group 4/ })).toBeTruthy();
  });

  it("Row external says it opens outside", () => {
    render(<Row title="Order cable ties" external href="https://tuesday.apps.exowatt.com/i/1" />);
    expect(screen.getByRole("link").textContent).toContain("Order cable ties (opens outside Omega Star)");
  });

  it("FlowPage tool = full width, is-tool", () => {
    const { container } = render(<FlowPage tool><PageHeader title="Canvas" /><div>board</div></FlowPage>);
    const page = container.querySelector(".f-page")!;
    expect(page.className).toContain("is-tool");
    expect(page.className).toContain("w-full");
  });

  it("Badge tone=sim keeps its own words with the sim look; bare sim tone still renders Sim", () => {
    render(<><Badge tone="sim" plain>Demo</Badge><Badge tone="sim" plain /></>);
    const marks = document.querySelectorAll(".f-sim");
    expect(marks.length).toBe(2);
    expect(marks[0].textContent).toBe("Demo");
    expect(marks[1].textContent).toBe("Sim");
  });

  it("Group badge + GroupDef content (rendered only when open) + Groups container", () => {
    render(
      <>
        <GroupedList label="Sites" groups={[{ key: "a", label: "Marfa West", rows: [], badge: <Badge tone="warn" plain>Marked Planned</Badge>, content: <p>timeline</p> }]} />
        <Groups label="Hand"><Group label="Spares" count={2}><p>x</p></Group></Groups>
      </>,
    );
    const head = screen.getByRole("button", { name: /Marfa West/ });
    expect(head.textContent).toContain("Marked Planned");
    expect(screen.queryByText("timeline")).toBeNull();
    fireEvent.click(head);
    expect(screen.getByText("timeline")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Hand" })).toBeTruthy();
  });

  it("Meter spells its value out and clamps the bar", () => {
    render(<><Meter value={6} max={9} label="6 of 9 stations" /><Meter value={12} max={10} /></>);
    const [a, b] = screen.getAllByRole("meter");
    expect(a.getAttribute("aria-valuetext")).toBe("6 of 9 stations");
    expect(b.getAttribute("aria-valuenow")).toBe("10");
    expect(b.textContent).toBe("12 of 10");
  });

  it("OtherApps opens outside by default (window.open on web)", () => {
    const spy = vi.spyOn(window, "open").mockImplementation(() => null);
    render(<OtherApps apps={[{ id: "floor", title: "Floor", url: "https://floor.apps.exowatt.com/" }]} />);
    fireEvent.click(screen.getByRole("link"));
    expect(spy).toHaveBeenCalledWith("https://floor.apps.exowatt.com/", "_blank", "noopener,noreferrer");
    spy.mockRestore();
  });

  it("stageParam: absent → fallback, cleared → null, set writes the key", () => {
    const writes: Record<string, string>[] = [];
    const set = (p: Record<string, string>) => writes.push(p);
    expect(stageParam(undefined, set, "received")[0]).toBe("received");
    expect(stageParam({ stage: "" }, set, "received")[0]).toBeNull();
    const [v, setV] = stageParam({ stage: "used" }, set);
    expect(v).toBe("used");
    setV(null);
    setV("expected");
    expect(writes).toEqual([{ stage: "" }, { stage: "expected" }]);
  });

  it("Row actions sit outside the row's own button", () => {
    let opened = 0;
    let released = 0;
    render(<Row title="PCU kit" onOpen={() => opened++} actions={<button type="button" className="btn ghost" onClick={() => released++}>Release</button>} />);
    const main = screen.getByRole("button", { name: /PCU kit/ });
    const action = screen.getByRole("button", { name: "Release" });
    expect(main.contains(action)).toBe(false);
    fireEvent.click(action);
    fireEvent.click(main);
    expect([opened, released]).toEqual([1, 1]);
  });
});
