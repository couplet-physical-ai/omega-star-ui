import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Code, EntityTitle, Empty, ErrorNote, EventLine, Facts, factsFrom, Lede, middle, NextStep, RecordTitle, Section, SimBadge, Status, Term, When, Who } from "./components";
import { humanTitle } from "./titles";
import { FELIPE_LOT, LOT_CONSUMED_EVENT } from "./__tests__/prodSamples";
import type { EventInput } from "./events";

afterEach(cleanup);

const focusVisible = (el: Element) => {
  // jsdom has no :focus-visible; keyboard focus is what the Tip listens for.
  const orig = el.matches.bind(el);
  Object.defineProperty(el, "matches", { value: (s: string) => (s === ":focus-visible" ? true : orig(s)), configurable: true });
  act(() => fireEvent.focus(el));
};

describe("Code", () => {
  let writeText: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  });
  it("copies the code on click and says so", async () => {
    render(<Code value="X04R1-E280-6894-0058-00A4" />);
    const b = screen.getByRole("button", { name: /Copy X04R1-E280-6894-0058-00A4/ });
    await act(async () => fireEvent.click(b));
    expect(writeText).toHaveBeenCalledWith("X04R1-E280-6894-0058-00A4");
    expect(b.textContent).toContain("Copied");
  });
  it("explains the code on keyboard focus", () => {
    render(<Code value="X04R1-E280-6894-0058-00A4" />);
    const b = screen.getByRole("button");
    focusVisible(b);
    const tip = screen.getByRole("tooltip");
    expect(tip.textContent).toContain("frame + brackets kit case packed for P3 #0088");
    expect(b.getAttribute("aria-describedby")).toBe(tip.id);
    act(() => fireEvent.keyDown(window, { key: "Escape" }));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
  it("can show the short name instead of the code", () => {
    render(<Code value="X04R1-P3-SIM-0088" short />);
    expect(screen.getByRole("button").textContent).toContain("P3 #0088");
  });
});

describe("Status", () => {
  it("is a sentence-case pill in its tone with the meaning on focus", () => {
    render(<Status entity="lot" value="consumed" />);
    const pill = screen.getByText("Used in a build");
    expect(pill.className).toContain("h-status");
    focusVisible(pill);
    expect(screen.getByRole("tooltip").textContent).toContain("follow genealogy");
  });
  it("takes the tone class", () => {
    render(<Status entity="serial" value="operating" />);
    expect(screen.getByText("Operating").className).toContain("ok");
  });
  it("renders nothing without a value", () => {
    const { container } = render(<Status entity="lot" value={null} />);
    expect(container.textContent).toBe("");
  });
});

describe("Facts", () => {
  const facts = [
    { key: "status", value: FELIPE_LOT.status },
    { key: "qty_received", value: FELIPE_LOT.qty_received },
    { key: "received_at", value: FELIPE_LOT.received_at },
    { key: "supplier", value: FELIPE_LOT.supplier },
    { key: "supplier_lot", value: FELIPE_LOT.supplier_lot },
    { key: "netsuite_po_ref", value: FELIPE_LOT.netsuite_po_ref },
    { key: "received_by", value: FELIPE_LOT.attrs.received_by },
    { key: "rfid_epc", value: FELIPE_LOT.attrs.rfid_epc },
    { key: "id", value: FELIPE_LOT.id, tier: "details" as const },
  ];
  it("hides empty facts, shows core first and the rest behind More details", () => {
    const { container } = render(<Facts entity="lot" facts={facts} />);
    const [top] = container.querySelectorAll(".h-facts > dl");
    const labels = [...top.querySelectorAll("dt")].map((d) => d.textContent);
    expect(labels).toEqual(["Status", "Quantity", "Received", "From"]);
    expect(container.textContent).not.toContain("Supplier's batch number");
    expect(container.textContent).not.toContain("NetSuite");
    const more = container.querySelector("details")!;
    expect(within(more).getByText("More details")).toBeTruthy();
    expect([...more.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["RFID tag code", "Received by", "Internal record ID"]);
  });
  it("caps the fold at max", () => {
    const { container } = render(<Facts entity="lot" facts={facts} max={2} />);
    expect(container.querySelectorAll(".h-facts > dl .h-fact")).toHaveLength(2);
  });
  it("builds facts from a record, dropping sim keys", () => {
    const f = factsFrom(FELIPE_LOT as unknown as Record<string, unknown>);
    const keys = f.map((x) => x.key);
    expect(keys).toContain("case");
    expect(keys).not.toContain("simulated");
    expect(keys).not.toContain("classification");
    expect(keys).not.toContain("scenario");
  });
});

describe("EntityTitle: Felipe's lot", () => {
  it("leads with what it is; code, status and sim sit small above", () => {
    render(
      <EntityTitle kind="lot" title={humanTitle("lot", FELIPE_LOT)} code={FELIPE_LOT.lot_code} status={{ value: FELIPE_LOT.status }} sim scenario={FELIPE_LOT.attrs.scenario}>
        <Lede>Received Oct 16 from the simulated inbound truck and used in P3 #0088.</Lede>
      </EntityTitle>,
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Frame + brackets kit for P3 #0088");
    expect(screen.getByRole("button", { name: /Copy X04R1-E280-6894-0058-00A4/ })).toBeTruthy();
    expect(screen.getByText("Used in a build")).toBeTruthy();
    expect(screen.getByText("Simulated")).toBeTruthy();
    expect(screen.getByText(/used in P3 #0088\.$/)).toBeTruthy();
  });
});

describe("RecordTitle", () => {
  it("derives everything from the row", () => {
    render(<RecordTitle kind="lot" row={FELIPE_LOT as unknown as Record<string, unknown>} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Frame + brackets kit for P3 #0088");
    expect(screen.getByText("Used in a build")).toBeTruthy();
    expect(screen.getByText("Simulated")).toBeTruthy();
    expect(screen.getByText("Lot")).toBeTruthy();
  });
});

describe("the small pieces", () => {
  it("Who shows the sim with its icon, and people with initials", () => {
    const { container } = render(<Who actor={LOT_CONSUMED_EVENT.actor} />);
    expect(container.textContent).toBe("Manufacturing simulationfor Puranjay Prashanth");
    expect(container.querySelector(".h-avatar.sim svg")).toBeTruthy();
    cleanup();
    const p = render(<Who actor={{ kind: "person", name: "felipe.arce@exowatt.com" }} />);
    expect(p.container.textContent).toBe("FAFelipe Arce");
  });
  it("Code can middle-truncate long codes", () => {
    expect(middle("X04R1-E280-6894-005E-00A1")).toBe("X04R1-…-005E-00A1");
    render(<Code value="X04R1-E280-6894-005E-00A1" truncate="middle" />);
    expect(screen.getByRole("button").textContent).toContain("X04R1-…-005E-00A1");
  });
  it("ErrorNote leads with words and hides the detail", () => {
    render(<ErrorNote title="Couldn't load this lot" detail="404 not_found">Check the link, or search for the lot.</ErrorNote>);
    const a = screen.getByRole("alert");
    expect(a.textContent).toContain("Couldn't load this lot");
    expect(a.querySelector("details")!.open).toBe(false);
  });
  it("When renders a <time> with the absolute date as its title", () => {
    render(<When ts={FELIPE_LOT.received_at} />);
    const t = document.querySelector("time")!;
    expect(t.getAttribute("dateTime")).toBe("2026-10-16T16:37:52.528Z");
    expect(t.title).toMatch(/Oct 16, 2026/);
  });
  it("SimBadge explains itself", () => {
    render(<SimBadge scenario="is-manufacturing-sim" />);
    focusVisible(screen.getByText("Simulated"));
    expect(screen.getByRole("tooltip").textContent).toBe("Made-up data from the Manufacturing simulation. Not real hardware.");
  });
  it("Term underlines and defines", () => {
    render(<Term name="lot" />);
    const t = screen.getByText("Lot");
    expect(t.className).toBe("h-term");
    focusVisible(t);
    expect(screen.getByRole("tooltip").textContent).toMatch(/A received batch of parts/);
  });
  it("Term without a definition is plain text", () => {
    const { container } = render(<Term name="zorp">Zorp</Term>);
    expect(container.innerHTML).toBe("Zorp");
  });
  it("Section has a heading, count and action", () => {
    render(<Section id="moves" title="Moves" count={4} action={<button>Add</button>}>x</Section>);
    expect(screen.getByRole("region", { name: /Moves/ })).toBeTruthy();
    expect(screen.getByText("4")).toBeTruthy();
  });
  it("Empty and NextStep", () => {
    render(<><Empty title="No moves yet">It hasn't left the dock.</Empty><NextStep action="Open P3 #0088" onClick={() => {}}>This kit is in P3 #0088 now.</NextStep></>);
    expect(screen.getByRole("status").textContent).toContain("No moves yet");
    expect(screen.getByRole("button", { name: "Open P3 #0088" })).toBeTruthy();
  });
  it("NextStep carries secondary links", () => {
    const { container } = render(<NextStep action="Decide" onClick={() => {}} more={<a href="#cw">Open in ChangeWatch</a>}>Decide what happens to the lens.</NextStep>);
    expect(container.querySelector(".h-next-more")!.textContent).toBe("Open in ChangeWatch");
  });
  it("EventLine reads as a sentence", () => {
    const { container } = render(<EventLine event={LOT_CONSUMED_EVENT as EventInput} at={LOT_CONSUMED_EVENT.at} />);
    expect(container.querySelector(".h-event-text")!.textContent).toBe("Frame + brackets kit was used in P3 #0088");
    expect(container.textContent).toContain("Puranjay Prashanth");
  });
  it("EventLine shows a burst count", () => {
    const { container } = render(<EventLine event={{ ...LOT_CONSUMED_EVENT, action: "stock_move.recorded", changes: [] } as EventInput} count={4} />);
    expect(container.querySelector(".h-event-text")!.textContent).toBe("Frame + brackets kit for P3 #0088 was moved 4 times");
  });
});
