// Jev in the browser against a fake page and a fake Omegastar proxy (crates/omega-agent/tests/
// loop.rs's Jev case): observe → one System One request through POST /api/v1/intelligence/jev
// (no key in the browser) → act → settle, then DONE; the run shows as a driver and a stop ends it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDataBackend } from "../../../omega/data/client";
import { fakeData, signedInStatus } from "../../../omega/data/fake";
import { paneCaller } from "./drivers";
import { createRuntime } from "./index";
import { NEXT_ACTION } from "./jev";

const KEYS = { router: { key: "rk-1", url: "https://llm.test" }, jev: { key: "jev-secret", endpoint: "https://typesafe.test", model: "jev-latest" }, updated_at: "2026-11-01T00:00:00Z" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

function observation(marker: string) {
  return {
    url: "https://omegastar.test/app/",
    title: "Purchase orders",
    w: 1200,
    h: 800,
    text: "Purchase orders\nSearch",
    scroll: { y: 0, height: 800 },
    actions: [
      { id: "a1", kind: "click", label: "Search", node: 1, role: "button", rect: { x: 10, y: 10, w: 80, h: 24 } },
      { id: "scroll_down", kind: "scroll", label: "Scroll down", delta: 560 },
    ],
    marker,
    page_key: "k1",
    guards: { "1": "g1" },
    omitted_actions: 0,
  };
}

function rig(answers: unknown[]) {
  let marker = "m1";
  const acts: Record<string, unknown>[] = [];
  const asked: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  const page = vi.fn(async (op: string, args: Record<string, unknown>) => {
    if (op === "jev_observe") return observation(marker);
    if (op === "jev_check") return { fresh: args.marker === marker };
    if (op === "jev_act") {
      acts.push(args);
      marker = "m2";
      return { ok: true };
    }
    return null;
  });
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (url.endsWith("/intelligence")) return json(200, KEYS);
    asked.push({ url, body: JSON.parse(String(init.body)), headers: (init.headers ?? {}) as Record<string, string> });
    return json(200, answers.shift());
  }) as unknown as typeof globalThis.fetch;
  return { page, fetch, acts, asked };
}

const choice = (key: string) => ({ choice: key, confidence: 0.9, probabilities: { [key]: 0.9 } });

beforeEach(() => setDataBackend(fakeData({ status: signedInStatus() })));
afterEach(() => setDataBackend(null));

describe("Jev in the browser", () => {
  it("clicks what TypeSafe picks through Omegastar's proxy, then stops at DONE", async () => {
    const r = rig([{ answers: { operation: choice("CLICK"), click_target: choice("1") } }, { answers: { operation: choice("DONE") } }]);
    const rt = createRuntime({ fetch: r.fetch, base: "/api/v1", startKeys: false, page: r.page });
    await rt.ready;
    await rt.keys.refresh();
    expect(rt.chat().jevReady).toBe(true);
    const goals: string[] = [];
    rt.onDrivers((p) => p.drivers.forEach((d) => d.kind === "jev" && d.goal && goals.push(d.goal)));

    const out = await rt.call("jev_run", { goal: "Search for open requests", tab: "t-1" }, paneCaller());
    const text = (out.content[0] as { text: string }).text;
    expect(out.isError).toBe(false);
    expect(text).toMatch(/^### Jev run — done in /);
    expect(text).toContain("1. CLICK Search (90%");
    expect(text).toContain("→ page changed");

    expect(r.asked.map((a) => a.url)).toEqual(["/api/v1/intelligence/jev", "/api/v1/intelligence/jev"]);
    expect(r.asked[0].headers.Authorization).toBeUndefined();
    expect(JSON.stringify(r.asked)).not.toContain("jev-secret");
    const body = r.asked[0].body as { model: string; state: { elements: unknown[] }; questions: Record<string, { instructions: { rules: unknown } }> };
    expect(body.model).toBe("jev-latest");
    expect(body.questions.operation.instructions.rules).toBe(NEXT_ACTION);
    expect(Object.keys(body.questions)).toEqual(["operation", "click_target"]);
    expect(body.state.elements).toEqual([{ index: "1", label: "Search", operations: ["CLICK"], role: "button" }]);

    expect(r.acts).toEqual([{ action: observation("m1").actions[0], marker: "m1", page_key: "k1", guard: "g1" }]);
    expect(goals).toContain("Search for open requests · for Agent");
    expect(rt.drivers().drivers.map((d) => d.kind)).toEqual(["pane"]);
  });

  it("ends before its next action when the person stops it", async () => {
    const r = rig([{ answers: { operation: choice("CLICK"), click_target: choice("1") } }]);
    const rt = createRuntime({ fetch: r.fetch, base: "/api/v1", startKeys: false, page: r.page });
    await rt.ready;
    await rt.keys.refresh();
    rt.onDrivers((p) => {
      const jev = p.drivers.find((d) => d.kind === "jev");
      if (jev && jev.steps.some((s) => s.tool.startsWith("Jev said"))) void rt.driverStop(jev.id);
    });
    const out = await rt.call("jev_run", { goal: "Search", tab: "t-1" }, paneCaller());
    expect((out.content[0] as { text: string }).text).toMatch(/^### Jev run — stopped/);
    expect(r.acts).toEqual([]);
  });

  it("says so when Omegastar provides no Jev key", async () => {
    const r = rig([]);
    const fetch = (async () => json(200, { router: { key: "rk-1", url: "https://llm.test" }, jev: null })) as unknown as typeof globalThis.fetch;
    const rt = createRuntime({ fetch, base: "/api/v1", startKeys: false, page: r.page });
    await rt.ready;
    await rt.keys.refresh();
    const out = await rt.call("jev_run", { goal: "Search", tab: "t-1" }, paneCaller());
    expect(out.isError).toBe(true);
    expect((out.content[0] as { text: string }).text).toMatch(/No Jev \(TypeSafe\) key from Omegastar yet/);
  });
});
