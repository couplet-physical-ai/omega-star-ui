import { afterEach, describe, expect, it } from "vitest";
import { demoChangewatch, freshDemoState } from "./demoBackend";
import { persistDemoMode } from "./mode";
import { parsePage } from "../omega/changewatch/types";
import { transportKind } from "../omega/changewatch/transport";
import { depsFor, liveGaps } from "../pages/commission/runtime";

afterEach(() => persistDemoMode(false));

describe("the offline demo's Activity and Commission", () => {
  it("serves Activity from the seed: a backfill, then nothing new after the head", () => {
    const state = freshDemoState();
    const first = parsePage(demoChangewatch(state, { limit: 50 }));
    expect(first.items.length).toBeGreaterThan(3);
    expect(first.head).toBe(first.items.length);
    expect(first.items.every((e) => e.actor.name === "Demo Reviewer")).toBe(true);
    expect(parsePage(demoChangewatch(state, { after: first.head, limit: 500 })).items).toEqual([]);
  });

  it("polls the demo backend instead of opening a socket, and commissions against the simulated servers", () => {
    persistDemoMode(true);
    expect(transportKind()).toBe("poll");
    expect(liveGaps(null)).toEqual([]);
    expect(depsFor("demo", null).transport.mode).toBe("demo");
    expect(depsFor("live", null).transport.mode).toBe("live");
  });
});

describe("the offline demo's My Zip", () => {
  it("answers the My Zip summary and requests for the demo person", async () => {
    const { queryDemoSeed } = await import("./demoBackend");
    const s = queryDemoSeed("/zip/me") as { enabled: boolean; zip_user: { name: string } };
    expect(s.enabled).toBe(true);
    expect(s.zip_user.name).toBe("Demo Reviewer");
    expect((queryDemoSeed("/zip/me/requests") as { items: unknown[] }).items.length).toBeGreaterThan(0);
  });
});
