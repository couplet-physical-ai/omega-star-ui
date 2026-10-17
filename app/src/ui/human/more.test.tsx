import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { X } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventLine, When } from "./components";
import { Callout, Capped, ConfirmDialog, CopyButton, EmbedState, FileCard, IconButton, InlineConfirm, kindIcon, LivePill, MoreDetails, Named, NoMatches, NotApplicable, NotYet, Person, Problem, Qty, RowLink, rowLinkProps, SavedNote, Segmented, SimNotice } from "./more";

afterEach(cleanup);

describe("kit v2 components", () => {
  it("Problem shows people's words, one action, raw detail behind Details", () => {
    const retry = vi.fn();
    render(<Problem error={{ status: 503, code: "error", message: "upstream down", hint: "Call GET /health first" }} onRetry={retry} />);
    expect(screen.getByRole("alert").textContent).toContain("Omega Star had a problem");
    expect(screen.getByText("Details")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).not.toContain("GET /health");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalled();
  });
  it("Problem renders nothing without an error", () => {
    const { container } = render(<Problem error={null} />);
    expect(container.innerHTML).toBe("");
  });
  it("MoreDetails is a closed disclosure", () => {
    const { container } = render(<MoreDetails>raw id 01a0</MoreDetails>);
    expect(container.querySelector("details")?.open).toBe(false);
    expect(screen.getByText("More details")).toBeTruthy();
  });
  it("clickable rows open on click but not from inner controls", () => {
    const open = vi.fn();
    const inner = vi.fn();
    render(
      <table><tbody><tr {...rowLinkProps(open, { selected: true })} data-testid="row">
        <td><RowLink onOpen={open}>Lot A</RowLink></td><td>plain</td><td><button type="button" onClick={inner}>Other</button></td>
      </tr></tbody></table>,
    );
    fireEvent.click(screen.getByText("plain"));
    expect(open).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Other" }));
    expect(open).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Lot A" }));
    expect(open).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("row").className).toContain("is-selected");
  });
  it("LivePill says when the data is from", () => {
    render(<LivePill at={new Date()} />);
    expect(screen.getByText(/^Live · /)).toBeTruthy();
    cleanup();
    render(<LivePill at={null} error={new Error("x")} onRefresh={() => {}} />);
    expect(screen.getByRole("button").textContent).toContain("Couldn't load");
  });
  it("Named puts the name first, the code muted", () => {
    const { container } = render(<Named name="Wiring harness" code="X04R1-E280-6894-005E-00A1" />);
    expect(container.textContent).toContain("Wiring harness");
    expect(container.textContent).toContain("X04R1-…-005E-00A1");
  });
  it("SimNotice counts and toggles", () => {
    const t = vi.fn();
    render(<SimNotice count={28} total={40} onToggle={t} />);
    expect(screen.getByRole("note").textContent).toContain("28 of 40 rows are simulated");
    fireEvent.click(screen.getByRole("button", { name: "Hide simulated" }));
    expect(t).toHaveBeenCalledWith(true);
  });
  it("Segmented uses aria-pressed and hides empty options", () => {
    const ch = vi.fn();
    render(<Segmented label="Show" value="all" onChange={ch} options={[{ value: "all", label: "All", count: 5 }, { value: "late", label: "Late", count: 0 }, { value: "open", label: "Open", count: 2 }]} />);
    expect(screen.queryByRole("button", { name: /Late/ })).toBeNull();
    expect(screen.getByRole("button", { name: /All/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Open/ }));
    expect(ch).toHaveBeenCalledWith("open");
  });
  it("InlineConfirm asks once in place", () => {
    const yes = vi.fn();
    render(<InlineConfirm label="Remove" question="Remove this lot?" onConfirm={yes} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByText("Remove this lot?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(yes).toHaveBeenCalledTimes(1);
  });
  it("IconButton has a name", () => {
    render(<IconButton icon={X} label="Close" />);
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });
  it("FileCard, Qty and Capped", () => {
    render(<FileCard name="report.pdf" size={1234567} contentType="application/pdf" />);
    expect(screen.getByText("PDF · 1.2 MB")).toBeTruthy();
    cleanup();
    render(<Qty n={-3} />);
    expect(screen.getByText("−3 · Check count")).toBeTruthy();
    cleanup();
    render(<Capped items={Array.from({ length: 20 }, (_, i) => i)} cap={5} noun="row" render={(xs) => <ul>{xs.map((x) => <li key={x}>{x}</li>)}</ul>} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "Show all 20 rows" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(20);
  });
  it("When flags future dates in warn mode", () => {
    const { container } = render(<When ts={Date.now() + 40 * 86_400_000} future="warn" />);
    expect(container.textContent).toContain("future date");
  });
});

describe("kit v2 components, part 2", () => {
  it("ConfirmDialog asks with a verb and cancels on Escape", () => {
    const yes = vi.fn();
    const no = vi.fn();
    render(<ConfirmDialog open title="Delete this canvas?" verb="Delete" danger onConfirm={yes} onCancel={no}>It can't be undone.</ConfirmDialog>);
    const d = screen.getByRole("alertdialog", { name: "Delete this canvas?" });
    expect(document.activeElement?.textContent).toBe("Cancel");
    fireEvent.keyDown(d, { key: "Escape" });
    expect(no).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(yes).toHaveBeenCalled();
  });
  it("NoMatches, NotYet, SavedNote, Person, EmbedState", () => {
    const clear = vi.fn();
    render(<NoMatches onClear={clear} hidden={4} />);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(clear).toHaveBeenCalled();
    cleanup();
    render(<NotYet>Not pulled</NotYet>);
    expect(screen.getByText("Not pulled").className).toBe("h-notyet");
    cleanup();
    const undo = vi.fn();
    render(<SavedNote onUndo={undo} />);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalled();
    cleanup();
    render(<Person name="Puranjay Prashanth" email="pprashanth@exowatt.com" title="Engineer" department="Software" />);
    expect(screen.getByText("Engineer · Software")).toBeTruthy();
    expect(screen.queryByText("pprashanth@exowatt.com")).toBeNull();
    cleanup();
    render(<EmbedState status="refused" app="Grafana" onOpen={() => {}} />);
    expect(screen.getByText("Grafana can't be shown inside Omega Star")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open in its own window" })).toBeTruthy();
  });
  it("kindIcon gives one icon per kind", () => {
    expect(kindIcon("lot")).toBe(kindIcon("lot"));
    expect(kindIcon("lot")).not.toBe(kindIcon("serial"));
    expect(kindIcon("nope")).toBeTruthy();
  });
});

describe("kit v2 components, part 3", () => {
  it("CopyButton copies and NotApplicable explains itself", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText } });
    render(<CopyButton value="https://omegastar.exowatt.com/e/lot/1" label="Copy link" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith("https://omegastar.exowatt.com/e/lot/1");
    expect(await screen.findByText("Copied")).toBeTruthy();
    cleanup();
    render(<NotApplicable reason="Not a top-level unit." />);
    expect(screen.getByLabelText("Not applicable. Not a top-level unit.").textContent).toBe("—");
  });
});

describe("kit v2 components, part 4", () => {
  it("Callout says it in words with an icon, and EventLine can drop a repeated actor", () => {
    const { container } = render(<Callout tone="bad" title="Stock below zero here" action={<button type="button">Count it</button>}>The books say −3; someone should count the shelf.</Callout>);
    const note = screen.getByRole("note");
    expect(note.className).toContain("tone-bad");
    expect(note.textContent).toContain("Stock below zero here");
    expect(container.querySelector("svg")).toBeTruthy();
    cleanup();
    const ev = { action: "lot.updated", label: "X04R1-E280-6894-005E-00A1", actor: { kind: "person", name: "Felipe Arce" } };
    const { container: c2 } = render(<><EventLine event={ev} at="2026-10-16T16:40:00Z" /><EventLine event={ev} at="2026-10-16T16:41:00Z" actor={false} /></>);
    expect(c2.querySelectorAll(".h-who").length).toBe(1);
  });
});

describe("SimNotice note", () => {
  it("takes the page's own sentence and plural nouns", () => {
    render(<SimNotice count={106} total={106} noun="work order" note="All 106 work orders here come from simulation runs." />);
    expect(screen.getByRole("note").textContent).toBe("All 106 work orders here come from simulation runs.");
    cleanup();
    render(<SimNotice count={3} total={9} noun="entry" />);
    expect(screen.getByRole("note").textContent).toBe("3 of 9 entries are simulated.");
  });
});
