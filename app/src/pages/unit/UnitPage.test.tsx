import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, OsError, setDataBackend } from "../../omega/data";
import { statusWord } from "../../ui/human";
import { fakeData, signedInStatus } from "../../omega/data/fake";
import type { PageProps } from "../types";
import UnitPage, { serialFromInput } from "./UnitPage";

const ID = "01a05bfb-7000-7a9a-9d22-3e907ef45331";
const serial18 = { id: ID, serial_no: "X04R1-P3-SIM-0018", part_id: "p", status: "in_deployment", attrs: { simulated: true, scenario: "mideast-deployment-sim/X04R1" } };
const journey18 = {
  serial_no: "X04R1-P3-SIM-0018",
  status_since: "2026-10-15T20:43:46Z",
  units: [
    { depth: 1, serial_id: "bb", serial_no: "X04R1-P3-SIM-0018-BB", part_number: "B", part_name: "Black box (P3 core module)", status: "built", role: "black_box", parent_serial_no: "X04R1-P3-SIM-0018", installed_at: "2026-10-15T20:38:47Z" },
    { depth: 1, serial_id: "l3", serial_no: "X04R1-P3-SIM-0018-LENS-3", part_number: "L", part_name: "Fresnel lens panel", status: "planned", role: "lens_panel", parent_serial_no: "X04R1-P3-SIM-0018", installed_at: "2026-10-15T20:40:30Z" },
  ],
  moves: [
    { kind: "ship", from: "X04R1-MFG-SIM-ST-SHIP", to: "truck (X04R1-SIM-TRK-CT-03)", to_kind: "vehicle", reference: "X04R1-SIM-BOL-LV0022", by: "x", at: "2026-10-15T20:40:46Z", valid_to: null },
    { kind: "move", from: "X04R1-SIM-TRK-CT-03", to: "yard (X04R1-SIM-MIDEAST-01-LAYDOWN/Y-04)", to_kind: "bin", reference: "SIM-STAGE-X04R1-P3-SIM-0018", by: "x", at: "2026-10-15T20:43:53Z", valid_to: null },
  ],
  deployment: { site: null, installs: [], scans: [], qr: null },
};
const history18 = [
  { at: "2026-10-15T20:43:53Z", kind: "stock_move", title: "move from X04R1-SIM-TRK-CT-03 to X04R1-SIM-MIDEAST-01-LAYDOWN/Y-04 SIM-STAGE-X04R1-P3-SIM-0018", ref: { kind: "move", id: "m", code: "move", title: "" }, agent_id: "a1" },
  { at: "2026-10-15T20:43:46Z", kind: "status", title: "Status -> in_deployment", ref: { kind: "status", id: "s", code: "", title: "" }, agent_id: "a1" },
  { at: "2026-10-15T20:41:43Z", kind: "measurement", title: "station_cycle_time 73.737 s", ref: { kind: "m", id: "c", code: "", title: "" } },
  { at: "2026-10-15T20:41:43Z", kind: "step", title: "station/ship pass", ref: { kind: "s", id: "p", code: "", title: "" } },
];

let answers: Record<string, unknown>;

function boot() {
  const fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: {} as never } });
  fake.onQuery = (path: string, q?: Record<string, unknown>) => {
    const key = [path, q?.serial_no && `serial_no=${String(q.serial_no)}`, q?.reference && `reference=${String(q.reference)}`, q?.status && `status=${String(q.status)}`].filter(Boolean).join("?");
    const a = answers[key];
    if (a instanceof Error) throw a;
    return a ?? { items: [], next_cursor: null };
  };
  setDataBackend(fake);
}

function props(params?: Record<string, string>): PageProps {
  return {
    tab: { id: "t-un", page: { kind: "deploy.unit", params }, title: "Unit", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "deployment", name: "Deployment", icon: "truck", color: "blue", lifecycle: "03", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  };
}

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  answers = {};
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("deploy.unit", () => {
  it("reads Omegastar through the signed-in session and answers where, what and what's inside without a site controller", async () => {
    boot();
    answers["/serials?serial_no=X04R1-P3-SIM-0018"] = { items: [serial18] };
    answers[`/serials/${ID}/journey`] = journey18;
    answers[`/serials/${ID}/history`] = { items: history18, next_cursor: null };
    answers["/agents"] = { items: [{ id: "a1", name: "is-deployment-sim" }], next_cursor: null };
    answers["/shipments?reference=X04R1-SIM-BOL-LV0022"] = { items: [{ id: "ship-22" }] };
    const p = props({ serial: "X04R1-P3-SIM-0018" });
    render(<UnitPage {...p} />);
    expect(await screen.findByRole("heading", { level: 1, name: "P3 #0018 · Middle East" })).toBeTruthy();
    await waitFor(() => expect(p.setTitle).toHaveBeenCalledWith("P3 #0018 · Middle East"));
    // One header: Sim and its status as badges, no kind label or code; its life; one Now line.
    expect(screen.getAllByLabelText(/^Simulated/)).toHaveLength(1);
    expect(screen.queryByText("P3 unit")).toBeNull();
    expect(screen.queryByText("X04R1-P3-SIM-0018")).toBeNull();
    const life = screen.getByRole("list", { name: "Life of P3 #0018 · Middle East" });
    expect(within(life).getByText("Ship").closest("li")?.getAttribute("aria-current")).toBeNull();
    expect(life.querySelector('[aria-current="step"]')?.textContent).toMatch(/^Install/);
    const nowLine = screen.getByLabelText("Now");
    expect(within(nowLine).getByText("Not on EMS")).toBeTruthy();
    expect(nowLine.textContent).toMatch(/In the Middle East 01 laydown yard, bay Y-04 · arrived Oct 15/);
    fireEvent.click(await within(nowLine).findByRole("button", { name: "shipment LV0022 →" }));
    expect(p.open).toHaveBeenCalledWith({ kind: "deploy.transit", params: { shipment: "ship-22" } });
    // Details, History and Inside start collapsed; Inside holds what it's built with.
    const inside = screen.getByRole("heading", { name: /^Inside/ });
    expect(within(inside).getByRole("button").getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(within(inside).getByRole("button"));
    const built = screen.getByText("Black box").closest("button")!;
    fireEvent.click(built);
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "serial", id: "bb" } });
    screen.getByText("Lens panel 3");
    // The history in words, the station step folded with its time, agents named, one list (no source filter).
    const hist = await screen.findByRole("heading", { name: /^History/ });
    await waitFor(() => expect(hist.textContent).toMatch(/3/));
    fireEvent.click(within(hist).getByRole("button"));
    await screen.findByText("Unloaded from container truck 03 to the Middle East 01 laydown yard, bay Y-04");
    screen.getByText(`Now ${statusWord("serial", "in_deployment").label.toLowerCase()}`);
    screen.getByText("Shipping station passed (74 s)");
    expect(screen.getAllByText("Deployment simulation").length).toBeGreaterThan(0);
    expect(screen.queryByRole("group", { name: "Show history from" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/Status ->|station_cycle_time|nebula/);
    // the serial code lives in Details
    fireEvent.click(within(screen.getByRole("heading", { name: /^Details/ })).getByRole("button"));
    expect(p.setParams).toHaveBeenCalledWith({ more: "1" });
    // Full journey is the one primary action
    fireEvent.click(screen.getByRole("button", { name: "Full journey" }));
    expect(p.open).toHaveBeenCalledWith({ kind: "mfg.journey", params: { serial: "X04R1-P3-SIM-0018" } });
  });

  it("in a browser, an EMS-linked unit links to its site's EMS console instead of Connections", async () => {
    boot();
    answers["/serials?serial_no=X04R1-P3-SIM-0018"] = { items: [serial18] };
    answers[`/serials/${ID}/journey`] = journey18;
    answers["/ems-links"] = { items: [{ serial_id: ID, ems_site_id: "site-3ad8f5d8", ems_system_id: "p3-x", active: true }] };
    render(<UnitPage {...props({ serial: "X04R1-P3-SIM-0018" })} />);
    const nowLine = await screen.findByLabelText("Now");
    await within(nowLine).findByText("Live in EMS");
    const link = within(nowLine).getByRole("link", { name: "Open in EMS" });
    expect(link.getAttribute("href")).toBe("https://cloud-ems.dev.example.internal/site-console/site-3ad8f5d8/");
    expect(within(nowLine).queryByRole("button", { name: "How to connect" })).toBeNull();
  });

  it("offers a search and recent units when no unit is picked, and reads a scanned QR label", async () => {
    boot();
    answers["/serials?status=operating"] = { items: [{ id: "u6", serial_no: "X04R1-QR-P3-0006", status: "operating" }, { id: "bb", serial_no: "X04R1-QR-P3-0006-BB", status: "operating" }] };
    const p = props();
    render(<UnitPage {...p} />);
    await screen.findByRole("heading", { level: 1, name: "Find a P3" });
    fireEvent.click(await screen.findByRole("button", { name: "P3 #0006" }));
    expect(p.setParams).toHaveBeenCalledWith(expect.objectContaining({ serial: "X04R1-QR-P3-0006" }));
    expect(screen.queryByRole("button", { name: /Black box/ })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Serial number or QR label" }), { target: { value: "exowatt://p3-v0-5-1-20261016-X04R1-QR-P3-0005" } });
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(p.setParams).toHaveBeenLastCalledWith(expect.objectContaining({ serial: "X04R1-QR-P3-0005" }));
    expect(serialFromInput(" X04R1-P3-SIM-0018 ")).toBe("X04R1-P3-SIM-0018");
  });

  it("says plainly when there's no such unit, with the search right there", async () => {
    boot();
    render(<UnitPage {...props({ serial: "X04R1-P3-SIM-9999" })} />);
    await screen.findByRole("heading", { level: 1, name: "No P3 called X04R1-P3-SIM-9999" });
    expect((screen.getByRole("textbox", { name: "Serial number or QR label" }) as HTMLInputElement).value).toBe("X04R1-P3-SIM-9999");
  });

  it("shows a load failure in words with a retry", async () => {
    boot();
    answers["/serials?serial_no=X04R1-P3-SIM-0018"] = new OsError("upstream exploded", 500);
    render(<UnitPage {...props({ serial: "X04R1-P3-SIM-0018" })} />);
    await screen.findByText("Couldn't load this unit");
    screen.getByRole("button", { name: "Retry" });
  });
});
