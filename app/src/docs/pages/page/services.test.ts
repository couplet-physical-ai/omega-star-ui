// The editor's file addresses: same-origin or null, never a third-party URL; external images signed in batches.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectError } from "../../../omega/connect";
import { FakeDocsServer } from "../../data/fake";
import { setDocsTransport } from "../../data/store";
import { resetSigned } from "../../data/images";
import { makeServices } from "./services";

let s: FakeDocsServer;
const tick = () => new Promise((r) => setTimeout(r, 0));
const sameOrigin = (u: string | null | undefined) => u === null || u === undefined || (u.startsWith("/") && !u.startsWith("//"));
const openers = { openPage: () => {}, openLink: () => {} };

beforeEach(() => {
  resetSigned();
  s = new FakeDocsServer();
  setDocsTransport(s);
});
afterEach(() => setDocsTransport(null));

describe("page services: files and images", () => {
  it("attachments and blobs are page routes; an external src is null until signed, then the proxy path", async () => {
    const sv = makeServices("0190a000-0000-7000-8000-000000000001", "ENG", openers, { "https://cdn.example.com/a.png": "/api/v1/docs/unfurl/image?u=a&sig=1" });
    expect(sv.fileUrl!({ attachmentId: "x1" })).toBe("/api/v1/docs/attachments/x1/content");
    expect(sv.fileUrl!({ blobId: "b1" })).toBe("/api/v1/docs/pages/0190a000-0000-7000-8000-000000000001/files/b1");
    expect(sv.fileUrl!({ src: "https://cdn.example.com/a.png" })).toBe("/api/v1/docs/unfurl/image?u=a&sig=1");
    const told = vi.fn();
    const stop = sv.subscribeFiles(told);
    const srcs = ["https://img.example.org/1.jpg", "https://img.example.org/2.jpg", "https://img.example.org/1.jpg"];
    expect(srcs.map((src) => sv.fileUrl!({ src }))).toEqual([null, null, null]);
    await tick();
    await tick();
    expect(s.calls.filter((c) => c.startsWith("POST /unfurl/sign"))).toHaveLength(1);
    expect(told).toHaveBeenCalledOnce();
    const now = srcs.map((src) => sv.fileUrl!({ src }));
    expect(now.every((u) => u?.startsWith("/api/v1/docs/unfurl/image?u="))).toBe(true);
    stop();
  });

  it("a refused src stays null and is never asked again", async () => {
    const sv = makeServices("p", "ENG", openers);
    for (const src of ["https://10.0.0.1/x.png", "https://intranet.local/x.png"]) expect(sv.fileUrl!({ src })).toBeNull();
    await tick();
    await tick();
    for (let i = 0; i < 3; i++) {
      expect(sv.fileUrl!({ src: "https://10.0.0.1/x.png" })).toBeNull();
      await tick();
    }
    expect(s.calls.filter((c) => c.startsWith("POST /unfurl/sign"))).toHaveLength(1);
  });

  it("a server without the image proxy: external images stay null (a link row in the editor), asked once, never loaded", async () => {
    s.on("POST", /^\/unfurl\/sign$/, () => {
      throw new ConnectError({ status: 503, code: "docs_proxy_off", message: "No image proxy here", hint: "" });
    });
    const sv = makeServices("p", "ENG", openers);
    expect(sv.fileUrl!({ src: "https://img.example.org/a.jpg" })).toBeNull();
    await tick();
    await tick();
    for (const src of ["https://img.example.org/a.jpg", "https://img.example.org/b.jpg"]) expect(sv.fileUrl!({ src })).toBeNull();
    await tick();
    await tick();
    expect(s.calls.filter((c) => c.startsWith("POST /unfurl/sign"))).toHaveLength(1);
  });

  it("never hands the editor a third-party address: data:, http: junk and unfurl images all come back same-origin or null", async () => {
    const sv = makeServices("p", "ENG", openers);
    for (const src of ["data:image/png;base64,AAAA", "javascript:alert(1)", "//evil.example/x.png", "https://evil.example/x.png"]) expect(sameOrigin(sv.fileUrl!({ src }))).toBe(true);
    const card = await sv.unfurl("https://www.example.com/post");
    expect(card?.title).toBeTruthy();
    expect(sameOrigin(card?.image)).toBe(true);
    expect(sameOrigin(card?.favicon)).toBe(true);
    expect(card?.image).toMatch(/^\/api\/v1\/docs\/unfurl\/image\?u=/);
  });
});
