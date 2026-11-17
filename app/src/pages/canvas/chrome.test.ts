import { describe, expect, it } from "vitest";
import type { CanvasInfo, ShareLink } from "./api";
import { canvasLine } from "./CanvasHome";
import { canvasName, localState, syncState } from "./chrome";
import { checklistLine, linkLine, usesText } from "./SharePanel";

const st = (o: Partial<{ pending: number; synced: boolean; gone: number | null; refused: string | null }>) => ({ mode: "shared-live" as const, pending: 0, synced: false, gone: null, ...o });

describe("the board's one status", () => {
  it("says saved, saving, offline with a count, and lost access", () => {
    expect(syncState(st({ synced: true }), { waited: true }).text).toBe("Saved · live");
    expect(syncState(st({ synced: true }), { waited: true, personal: true }).text).toBe("Saved");
    expect(syncState(st({ synced: true, pending: 2 }), { waited: true }).text).toBe("Saving…");
    expect(syncState(st({ pending: 3 }), { waited: true }).text).toBe("Offline — 3 changes will sync");
    expect(syncState(st({ pending: 1 }), { waited: true }).text).toBe("Offline — 1 change will sync");
    expect(syncState(st({ gone: 4404 }), { waited: true })).toMatchObject({ tone: "bad", text: "You no longer have access" });
  });

  it("says a refused change isn't saved, why, and what to do", () => {
    const s = syncState(st({ refused: "room_update_unsupported", pending: 2 }), { waited: true });
    expect(s).toMatchObject({ tone: "bad", text: "Not saved — copy your work, then reload", short: "Not saved" });
    expect(s.hint).toBe("Omega Star couldn't store your latest changes because they hold content a canvas can't keep. Copy them, then reload the canvas.");
    expect(syncState(st({ refused: "room_too_deep", gone: 4403 }), { waited: true }).text).toBe("You no longer have access");
  });

  it("says Connecting… only for the first seconds, then admits it is offline", () => {
    expect(syncState(null, { waited: false }).text).toBe("Connecting…");
    expect(syncState(st({}), { waited: true }).text).toBe("Offline — showing your last copy");
    // A copy from before, because Omega Star didn't answer: never "Connecting…" forever.
    expect(syncState(st({}), { waited: false, stale: true }).text).toBe("Offline — showing your last copy");
  });

  it("never says Mac, and names where a local board lives", () => {
    expect(localState(false).text).toBe("Only in this browser");
    expect(localState(false, true).hint).not.toMatch(/desktop/);
    expect(localState(true).text).toBe("Only on this computer");
    for (const s of [localState(false), localState(true), syncState(null, { waited: true })]) expect(`${s.text} ${s.hint}`).not.toMatch(/Mac/);
  });
});

describe("list and panel lines", () => {
  const c = (o: Partial<CanvasInfo>): CanvasInfo =>
    ({ id: "c", name: "Plan", kind: "shared", role: "owner", owner: { id: "o", email: "puranjay@x", display_name: "Puranjay Patel" }, member_count: 3, created_at: "", updated_at: new Date().toISOString(), app_url: "", ...o }) as CanvasInfo;

  it("names the scratchpad and says who's on a canvas and when it changed", () => {
    expect(canvasName(c({ kind: "personal", name: "Personal" }))).toBe("My scratchpad");
    expect(canvasLine(c({ kind: "personal", member_count: 1 }))).toMatch(/^Only you can see it · edited just now$/);
    expect(canvasLine(c({}))).toBe("3 people · edited just now");
    expect(canvasLine(c({ role: "editor", member_count: 1 }))).toBe("Puranjay's · 1 person · edited just now");
  });

  it("says when a link was made, by whom, and how often it was used", () => {
    const l = { id: "l", role: "editor", created_by: "me", created_at: new Date().toISOString(), uses: 3 } as ShareLink;
    expect(linkLine(l, "you")).toBe("Link made just now by you · used 3 times");
    expect(usesText(0)).toBe("not used yet");
    expect(usesText(1)).toBe("used once");
  });

  it("counts checklist rows in words", () => {
    expect(checklistLine({ id: "x", title: "Walk", rows: 4, picked: 3, tally: [["Pass", 2], ["Fail", 1], ["N/A", 0]] })).toBe("3 of 4 checked · Pass 2, Fail 1");
  });
});
