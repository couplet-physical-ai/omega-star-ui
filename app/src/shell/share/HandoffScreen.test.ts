import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { showHandoff, type HandoffScreen } from "./HandoffScreen";

const ID = "0190a000-0000-7000-8000-00000000000a";
const query = vi.hoisted(() => vi.fn());
vi.mock("../../omega/data/client", () => ({ data: { query } }));

function screen(over: Partial<HandoffScreen> = {}, answer: boolean | null = null) {
  let reply: (v: boolean) => void = () => {};
  const h = {
    link: { kind: "entity", type: "serial", id: ID },
    label: "Serial",
    app: `omegastar://open/serial/${ID}?handoff=h123456789`,
    wait: 2000,
    answer: vi.fn(() => (answer === null ? new Promise<boolean>((r) => (reply = r)) : Promise.resolve(answer))),
    answered: vi.fn(),
    here: vi.fn(),
    decline: vi.fn(),
    always: vi.fn(),
    launch: vi.fn(),
    ...over,
  } satisfies HandoffScreen;
  return { h, remove: showHandoff(h), reply: (v: boolean) => reply(v) };
}
const text = (sel: string) => document.querySelector(sel)?.textContent;
const click = (sel: string) => document.querySelector<HTMLButtonElement>(sel)!.click();

describe("the handoff screen", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    query.mockResolvedValue({ level: "Serial", title: "LIVE1-P3-SIM-0001", headline: "P3 #0001 · Live demo 1", kindLabel: "Unit", lede: "P3 unit, installed at the live demo site." });
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("launch: asks the app once painted, and names the record in words", async () => {
    const { h } = screen();
    expect(text(".handoff-status")).toBe("Opening in Omega Star…");
    expect(text(".handoff-title")).toBe("Serial");
    await vi.advanceTimersByTimeAsync(50);
    expect(h.launch).toHaveBeenCalledWith(h.app);
    expect(query).toHaveBeenCalledWith("/unfurl", { url: `omegastar://open/serial/${ID}` });
    expect(text(".handoff-title")).toBe("P3 #0001 · Live demo 1");
    expect(text(".handoff-sub")).toBe("Unit · P3 unit, installed at the live demo site.");
  });

  it("launch, no answer: the link opens here, without a word, and the browser forgets the app", async () => {
    const { h, reply } = screen();
    await vi.advanceTimersByTimeAsync(50);
    reply(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.answered).toHaveBeenCalledWith(false);
    expect(h.here).toHaveBeenCalledOnce();
    expect(document.querySelector(".handoff")).toBeNull();
  });

  it("losing focus is not an answer; the app's answer is", async () => {
    const { h, reply } = screen();
    await vi.advanceTimersByTimeAsync(50);
    window.dispatchEvent(new Event("blur"));
    expect(text(".handoff-status")).toBe("Opening in Omega Star…");
    reply(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(text(".handoff-status")).toBe("Opened in the Omega Star app");
    expect(document.querySelector<HTMLElement>(".handoff")!.dataset.state).toBe("opened");
    expect(h.answered).toHaveBeenCalledWith(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.here).not.toHaveBeenCalled(); // it stays: the person may come back to this tab
    click(".handoff-always");
    expect(h.always).toHaveBeenCalledOnce();
    expect(document.querySelector(".handoff")).toBeNull();
  });

  it("offer: nothing launches until the person chooses the desktop app", async () => {
    const { h, reply } = screen({ offer: true });
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.launch).not.toHaveBeenCalled();
    expect(text(".handoff-app")).toBe("Open in the desktop app");
    click(".handoff-app");
    expect(h.launch).toHaveBeenCalledWith(h.app);
    expect(text(".handoff-status")).toBe("Opening in Omega Star…");
    reply(false);
    await vi.advanceTimersByTimeAsync(0);
    // It may have opened signed out: say so, never jump to the web view by itself.
    expect(text(".handoff-status")).toBe("The desktop app didn't answer");
    expect(h.here).not.toHaveBeenCalled();
    click(".handoff-here");
    expect(h.here).toHaveBeenCalledOnce();
  });

  it("offer: Open here (or Escape) declines for now", async () => {
    const { h } = screen({ offer: true });
    click(".handoff-here");
    expect(h.decline).toHaveBeenCalledOnce();
    expect(h.here).not.toHaveBeenCalled();
    const second = screen({ offer: true });
    document.querySelector(".handoff")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(second.h.decline).toHaveBeenCalledOnce();
  });

  it("Open here instead, or Escape, at any moment", async () => {
    const { h } = screen();
    click(".handoff-here");
    expect(h.here).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.here).toHaveBeenCalledOnce();
    expect(h.launch).not.toHaveBeenCalled();
    const second = screen();
    document.querySelector(".handoff")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(second.h.here).toHaveBeenCalledOnce();
  });

  it("pages have no server name; the label stays", async () => {
    screen({ link: { kind: "page", page: { kind: "deploy.sites" } }, label: "Sites", app: "omegastar://page/deploy.sites" });
    await vi.advanceTimersByTimeAsync(50);
    expect(query).not.toHaveBeenCalled();
    expect(text(".handoff-title")).toBe("Sites");
  });
});
