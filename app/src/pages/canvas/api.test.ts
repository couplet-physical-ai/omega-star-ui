import { describe, expect, it, vi } from "vitest";
import { agentFailure, all, canvasApi, canvasError, failure, qs, splitCanvases, type CanvasInfo, type Transport } from "./api";

const ID = "0190a000-0000-7000-8000-00000000000a";
const PERSON = "0190a000-0000-7000-8000-0000000000b0";

/** A transport that answers like Omegastar would and records each call. */
function mockServer(answers: Record<string, unknown> = {}) {
  const calls: [string, string, unknown][] = [];
  const t: Transport = async (method, path, body) => {
    calls.push([method, path, body]);
    const key = `${method} ${path.split("?")[0]}`;
    if (key in answers) return answers[key];
    return { items: [], next_cursor: null };
  };
  return { t, calls };
}

describe("canvasApi", () => {
  it("sends every call to its /api/v1/canvases path", async () => {
    const { t, calls } = mockServer();
    const api = canvasApi(t);
    await api.list();
    await api.list("CUR", 10);
    await api.create("Plan");
    await api.rename(ID, "New");
    await api.remove(ID);
    await api.members(ID);
    await api.removeMember(ID, PERSON);
    await api.invite(ID, { person_id: PERSON });
    await api.invite(ID, { email: "a@exowatt.com" });
    await api.revokeInvite(ID, "inv");
    await api.myInvites();
    await api.acceptInvite("inv");
    await api.declineInvite("inv");
    await api.createLink(ID);
    await api.links(ID);
    await api.revokeLink(ID, "lnk");
    await api.revokeAllLinks(ID);
    await api.people("  ada lovelace ");
    await api.mentions();
    await api.markRead({ canvas_id: ID });
    await api.mention(ID, { message_id: "m1", user_ids: [PERSON], excerpt: "hi" });
    await api.read(ID);
    expect(calls).toEqual([
      ["GET", "/api/v1/canvases?limit=50", undefined],
      ["GET", "/api/v1/canvases?limit=10&cursor=CUR", undefined],
      ["POST", "/api/v1/canvases", { name: "Plan" }],
      ["PATCH", `/api/v1/canvases/${ID}`, { name: "New" }],
      ["DELETE", `/api/v1/canvases/${ID}`, undefined],
      ["GET", `/api/v1/canvases/${ID}/members?limit=200`, undefined],
      ["DELETE", `/api/v1/canvases/${ID}/members/${PERSON}`, undefined],
      ["POST", `/api/v1/canvases/${ID}/invites`, { person_id: PERSON }],
      ["POST", `/api/v1/canvases/${ID}/invites`, { email: "a@exowatt.com" }],
      ["DELETE", `/api/v1/canvases/${ID}/invites/inv`, undefined],
      ["GET", "/api/v1/canvases/invites?limit=50", undefined],
      ["POST", "/api/v1/canvases/invites/inv/accept", undefined],
      ["POST", "/api/v1/canvases/invites/inv/decline", undefined],
      ["POST", `/api/v1/canvases/${ID}/links`, { role: "editor" }],
      ["GET", `/api/v1/canvases/${ID}/links?limit=50`, undefined],
      ["DELETE", `/api/v1/canvases/${ID}/links/lnk`, undefined],
      ["DELETE", `/api/v1/canvases/${ID}/links`, undefined],
      ["GET", "/api/v1/canvases/people?q=ada%20lovelace&limit=20", undefined],
      ["GET", "/api/v1/canvases/mentions?unread=1&limit=50", undefined],
      ["POST", "/api/v1/canvases/mentions/read", { canvas_id: ID }],
      ["POST", `/api/v1/canvases/${ID}/mentions`, { message_id: "m1", user_ids: [PERSON], excerpt: "hi" }],
      ["GET", `/api/v1/canvases/${ID}/read`, undefined],
    ]);
  });

  it("keeps a share token inside its own path segment", async () => {
    const { t, calls } = mockServer();
    const api = canvasApi(t);
    await api.preview("a/b?c");
    await api.join("tok-_0");
    expect(calls.map((c) => c[1])).toEqual(["/api/v1/canvases/links/a%2Fb%3Fc", "/api/v1/canvases/links/tok-_0/join"]);
  });

  it("goes through omegastar_request by default (the key stays in Rust)", async () => {
    vi.resetModules();
    const request = vi.fn(async () => ({ status: 200, body: { items: [], next_cursor: null }, contentType: "application/json", ms: 1 }));
    vi.doMock("../../omega/connect", () => ({ request }));
    const { canvasApi: fresh } = await import("./api");
    expect(await fresh().list()).toEqual({ items: [], next_cursor: null });
    expect(request).toHaveBeenCalledWith("omegastar", "GET", "/api/v1/canvases?limit=50", undefined);
    vi.doUnmock("../../omega/connect");
  });
});

describe("helpers", () => {
  it("builds query strings from the set values only", () => {
    expect(qs({})).toBe("");
    expect(qs({ a: 1, b: null, c: undefined, d: "", e: "x y&z" })).toBe("?a=1&e=x%20y%26z");
  });

  it("reads every page", async () => {
    const pages: Record<string, { items: number[]; next_cursor: string | null }> = {
      "": { items: [1, 2], next_cursor: "p2" },
      p2: { items: [3], next_cursor: "p3" },
      p3: { items: [4], next_cursor: null },
    };
    const seen: (string | null)[] = [];
    expect(await all(async (c) => (seen.push(c), pages[c ?? ""]))).toEqual([1, 2, 3, 4]);
    expect(seen).toEqual([null, "p2", "p3"]);
    expect(await all(async (c) => pages[c ?? ""], 2)).toEqual([1, 2]);
  });

  it("splits mine from shared with me", () => {
    const c = (id: string, role: "owner" | "editor") => ({ id, role }) as CanvasInfo;
    expect(splitCanvases([c("a", "owner"), c("b", "editor"), c("c", "owner")])).toEqual({
      mine: [c("a", "owner"), c("c", "owner")],
      shared: [c("b", "editor")],
    });
  });

  it("says what failed in words, never the server's agent hint", () => {
    const invitee = { status: 422, code: "invitee_not_signed_in", message: "invitee has not signed in", hint: "call people_search first" };
    expect(failure(invitee)).toBe("They haven't signed in to Omega Star yet. Ask them to sign in once, then invite them again.");
    expect(failure(invitee)).not.toContain("people_search");
    const gone = canvasError({ status: 404, code: "not_found", message: "canvas 0190… not found" });
    expect(gone.title).toBe("This canvas was deleted, or you were removed from it.");
    expect(gone.details).toContain("0190");
    expect(canvasError({ status: 404, code: "link_not_found", message: "share link not found" }).title).toBe("This link doesn't work any more.");
    expect(canvasError({ status: 403, code: "canvas_owner_only", message: "only the owner can rename" }).title).toBe("Only the canvas's owner can do that.");
    expect(canvasError({ status: 429, code: "rate_limited", message: "slow down" }).action).toBe("retry");
    expect(failure(new Error("That board is empty: there is nothing to move."))).toBe("That board is empty: there is nothing to move.");
    expect(failure(new Error("boom"))).not.toBe("");
    // Page tools still tell the agent what to do next.
    expect(agentFailure(invitee)).toBe("invitee has not signed in. call people_search first");
  });
});
