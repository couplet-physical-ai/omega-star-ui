// Kit v3 additions (audit/requests.md lines 69, 75-109): step wording, delegation errors, bots, Tuesday
// "Not set", step results, skill levels, sim provenance notes, Section names, NextStep layout, Code wrap,
// data-* passthrough and MenuButton.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { explainCode, stepLabel } from "./codes";
import { Code, EntityTitle, NextStep, Section, Status } from "./components";
import { describeActor, initialsOf, isBotAccount, personName } from "./format";
import { errorText, isProducerNote, noteText } from "./helpers";
import { MenuButton, type MenuItemDef } from "./menu";
import { checkName, skillName, statusWord } from "./vocab";

afterEach(cleanup);

describe("stepLabel (v3)", () => {
  it("reads dotted stage codes with their acronyms (line 75)", () => {
    expect(stepLabel("p3.final_assembly")).toBe("P3 final assembly");
    expect(stepLabel("pcu.power_on")).toBe("PCU power on");
    expect(stepLabel("tess.charge-test")).toBe("TESS charge test");
  });
  it("names sub-assembly stations by what is built there (line 75)", () => {
    expect(stepLabel("station/sa-tess")).toBe("TESS sub-assembly station");
    expect(stepLabel("station/sa-pcu")).toBe("PCU sub-assembly station");
    expect(stepLabel("station/sa-harness")).toBe("Harness sub-assembly station");
  });
  it("keeps acronyms and reads route-step codes (line 107)", () => {
    expect(stepLabel("EOL-TEST")).toBe("End-of-line test");
    expect(stepLabel("TORQUE-LENS")).toBe("Torque lens panels");
    expect(stepLabel("build/htf-loop")).toBe("Build HTF loop");
    expect(stepLabel("build/tes-charge")).toBe("Build TES charge");
    expect(stepLabel("station/hvac")).toBe("HVAC station");
    expect(stepLabel("bms-check")).toBe("BMS check");
    expect(stepLabel("QA-INSPECT")).toBe("Quality check");
    expect(stepLabel("EMS-ENROLL")).toBe("EMS enroll");
  });
  it("keeps the place wording by default and reads station steps as events with as:'event' (line 107)", () => {
    expect(stepLabel("station/inbound")).toBe("Inbound station");
    expect(stepLabel("station/rfid")).toBe("RFID check station");
    expect(stepLabel("station/inbound", { as: "event" })).toBe("Received at inbound");
    expect(stepLabel("station/rfid", { as: "event" })).toBe("RFID tag checked");
    expect(stepLabel("station/putaway", { as: "event" })).toBe("Put away");
    expect(stepLabel("station/ship", { as: "event" })).toBe("Shipped");
    expect(stepLabel("station/p3", { as: "event" })).toBe("Final assembly");
    expect(stepLabel("station/sa-tess", { as: "event" })).toBe("TESS sub-assembly built");
    expect(stepLabel("station/odd-one", { as: "event" })).toBe("Odd one step");
    expect(stepLabel("build/sa-pcu/4", { as: "event" })).toBe("Build PCU sub-assembly · step 4");
    expect(stepLabel("test/eol", { as: "event" })).toBe("End-of-line test");
  });
  it("never returns '' for a real code and survives junk options", () => {
    expect(stepLabel("weird_thing/x")).not.toBe("");
    expect(stepLabel(null)).toBe("");
    expect(stepLabel("station/rfid", null as never)).toBe("RFID check station");
  });
});

describe("skillName / checkName (line 108)", () => {
  it("reads skill levels", () => {
    expect(skillName("torque-L2")).toBe("Torque, level 2");
    expect(skillName("TORQUE-L3")).toBe("Torque, level 3");
    expect(skillName("final-inspection")).toBe("Final inspection");
    expect(skillName("ems-commissioning")).toBe("EMS commissioning");
    expect(skillName("")).toBe("");
    expect(checkName("torque-L2")).toBe("Torque, level 2");
  });
});

describe("statusWord (lines 86, 106)", () => {
  it("step results read Passed / Failed in their tones", () => {
    expect(statusWord("step_execution", "pass")).toMatchObject({ label: "Passed", tone: "ok" });
    expect(statusWord("step_execution", "fail")).toMatchObject({ label: "Failed", tone: "bad" });
    expect(statusWord("step_execution", "pass", "result")).toMatchObject({ label: "Passed", tone: "ok" });
    expect(statusWord("step", "fail")).toMatchObject({ label: "Failed", tone: "bad" });
  });
  it("vehicle in use is info; an empty Tuesday status is 'Not set'", () => {
    expect(statusWord("vehicle", "in_use")).toMatchObject({ label: "In use", tone: "info" });
    expect(statusWord("tuesday", "none")).toMatchObject({ label: "Not set", tone: "neutral" });
    expect(statusWord("tuesday", "no_status")).toMatchObject({ label: "Not set", tone: "neutral" });
    expect(statusWord("tuesday", "in_progress").label).not.toBe("Not set");
  });
});

describe("errorText (line 84)", () => {
  it("409 requires_delegation asks for the person, not a reload", () => {
    const w = errorText({ status: 409, code: "requires_delegation", message: "needs delegated identity" });
    expect(w).toMatchObject({ kind: "forbidden", title: "This needs you signed in as yourself", action: null });
    expect(w.detail).toContain("requires_delegation");
  });
  it("other 409s are unchanged", () => {
    expect(errorText({ status: 409, code: "conflict" })).toMatchObject({ kind: "conflict", title: "Someone changed this at the same time", action: "retry" });
    expect(errorText({ status: 409 })).toMatchObject({ kind: "conflict" });
  });
});

describe("bot accounts (line 87)", () => {
  it("names automation accounts as bots", () => {
    expect(personName("hypergoose@exowatt.com")).toBe("Hypergoose (bot)");
    expect(personName("tuesday-bot@exowatt.com")).toBe("Tuesday (bot)");
    expect(personName("ada.lovelace@exowatt.com")).toBe("Ada Lovelace");
    expect(personName("Hypergoose")).toBe("Hypergoose");
    expect(isBotAccount("hypergoose@exowatt.com")).toBe(true);
    expect(isBotAccount("robot.arm@exowatt.com")).toBe(false);
    expect(initialsOf("Hypergoose (bot)")).toBe("HY");
    expect(describeActor({ kind: "person", name: "hypergoose@exowatt.com" })).toMatchObject({ primary: "Hypergoose (bot)", initials: "HY" });
    expect(describeActor({ kind: "llm", name: "claude", onBehalfOf: "hypergoose@exowatt.com" }).primary).toBe("Hypergoose (bot)");
  });
});

describe("noteText sim provenance (line 109)", () => {
  it("reads 'Simulated build (is-manufacturing)' as who recorded it", () => {
    expect(noteText("Simulated build (is-manufacturing)")).toMatchObject({ text: "Recorded by the manufacturing simulation", producer: true });
    expect(noteText("Simulated receipt (dodo-sim)")).toMatchObject({ text: "Recorded by the Dodo warehouse simulation", producer: true });
    expect(noteText("Simulated build (mystery-thing)")).toMatchObject({ text: "Recorded by the mystery thing simulation", producer: true });
    expect(isProducerNote("Simulated build (is-manufacturing)")).toBe(true);
    expect(noteText("Lens cracked on arrival")).toMatchObject({ producer: false });
  });
});

describe("vehicle codes", () => {
  it("names road trucks by body", () => {
    expect(explainCode("QRS1-VEH-FLATBED-01")).toMatchObject({ kind: "vehicle", short: "Flatbed truck 01" });
  });
});

describe("Section names its region (line 76)", () => {
  it("is findable by its heading with or without an id", () => {
    render(
      <>
        <Section title="Parts">x</Section>
        <Section title="Steps" id="steps">y</Section>
      </>,
    );
    expect(screen.getByRole("region", { name: "Parts" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Steps" }).getAttribute("aria-labelledby")).toBe("steps-h");
  });
});

describe("NextStep (line 78)", () => {
  it("groups text and actions so they wrap as a block", () => {
    const { container } = render(<NextStep action="Show it" onClick={() => {}} more={<a href="#x">Open in ChangeWatch</a>}>Do the thing next.</NextStep>);
    const body = container.querySelector(".h-next-body")!;
    expect(body.querySelector(".h-next-text")!.textContent).toBe("Do the thing next.");
    expect(body.querySelector(".h-next-acts button")!.textContent).toBe("Show it");
    expect(body.querySelector(".h-next-acts .h-next-more")!.textContent).toBe("Open in ChangeWatch");
    expect(container.querySelector(".h-next")!.classList.contains("has-acts")).toBe(true);
  });
});

describe("Code wrap and data passthrough (lines 69, 93)", () => {
  it("wrap adds the class and keeps the full text", () => {
    const { container } = render(<Code value="X04R1-E280-6894-005E-00A1-LONG" wrap noCopy />);
    expect(container.querySelector(".h-code.wrap")).toBeTruthy();
  });
  it("EntityTitle and Status pass data-* through", () => {
    const { container } = render(<EntityTitle title="P3 #0094" kind="serial" status={{ value: "in_build" }} headProps={{ "data-present": "header" }} statusProps={{ "data-present": "status" }} />);
    expect(container.querySelector('header[data-present="header"]')).toBeTruthy();
    expect(container.querySelector('.h-status[data-present="status"]')!.textContent).toBe(statusWord("serial", "in_build").label);
    const s = render(<Status entity="lot" value="released" attrs={{ "data-testid": "pill" }} />);
    expect(s.getByTestId("pill").textContent).toBe("Ready to use");
  });
});

describe("MenuButton (line 85)", () => {
  const setup = (over: Partial<MenuItemDef>[] = []) => {
    const picks: string[] = [];
    const base: MenuItemDef[] = [
      { key: "a", label: "Not started", onSelect: () => picks.push("a"), checked: false },
      { key: "b", label: "In progress", onSelect: () => picks.push("b"), checked: true },
      { key: "c", label: "Done", onSelect: () => picks.push("c"), checked: false },
    ];
    const items = base.map((it, i) => ({ ...it, ...over[i] }));
    render(
      <>
        <MenuButton label="Status: In progress" items={items} />
        <button type="button">after</button>
      </>,
    );
    return { picks, button: screen.getByRole("button", { name: "Status: In progress" }) };
  };
  it("opens a menu of radio items with the checked one focused", () => {
    const { button } = setup();
    expect(button.getAttribute("aria-haspopup")).toBe("menu");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const menu = screen.getByRole("menu", { name: "Status: In progress" });
    expect(button.getAttribute("aria-controls")).toBe(menu.id);
    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((i) => i.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    expect(document.activeElement).toBe(items[1]);
  });
  it("moves with arrows, Home/End and letters; Enter picks and returns focus", () => {
    const { button, picks } = setup();
    fireEvent.click(button);
    const menu = screen.getByRole("menu");
    const items = screen.getAllByRole("menuitemradio");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[2]);
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement).toBe(items[2]);
    fireEvent.keyDown(menu, { key: "Home" });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(menu, { key: "End" });
    expect(document.activeElement).toBe(items[2]);
    fireEvent.keyDown(menu, { key: "i" });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.click(items[0]);
    expect(picks).toEqual(["a"]);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(button);
  });
  it("Escape closes and refocuses the button; Tab and outside clicks close", () => {
    const { button } = setup();
    fireEvent.click(button);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Tab" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    fireEvent.mouseDown(screen.getByRole("button", { name: "after" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });
  it("ArrowUp on the button opens at the last item; disabled items are skipped and can't be picked", () => {
    const { button, picks } = setup([{}, {}, { disabled: true }]);
    fireEvent.keyDown(button, { key: "ArrowUp" });
    const items = screen.getAllByRole("menuitemradio");
    expect(document.activeElement).toBe(items[1]);
    fireEvent.click(items[2]);
    expect(picks).toEqual([]);
    expect(screen.getByRole("menu")).toBeTruthy();
  });
  it("plain actions are menuitems with no aria-checked", () => {
    const fn = vi.fn();
    render(<MenuButton label="More actions" items={[{ key: "x", label: "Open in Tuesday", onSelect: fn }, { key: "y", label: "Unlink", onSelect: fn, danger: true, separator: true }]} />);
    act(() => screen.getByRole("button", { name: "More actions" }).click());
    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(2);
    expect(items[0].hasAttribute("aria-checked")).toBe(false);
    expect(screen.getByRole("separator")).toBeTruthy();
    expect(document.activeElement).toBe(items[0]);
  });
});
