// @vitest-environment node
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("node:http", () => ({ request }));
import { evidencePath, forwardEvidence } from "./sceneEvidenceProxy";

function response() {
  const headers = new Map<string, unknown>();
  return Object.assign(new EventEmitter(), { headersSent: false, headers, writeHead: vi.fn(), end: vi.fn(),
    setHeader: vi.fn((key, value) => headers.set(key, value)), removeHeader: vi.fn((key) => headers.delete(key)), destroy: vi.fn() });
}
function send(method: string, url: string, headers = {}, address = "127.0.0.1") {
  const res = response();
  forwardEvidence({ method, url, headers, socket: { remoteAddress: address } } as IncomingMessage, res as unknown as ServerResponse);
  return res;
}
beforeEach(() => {
  request.mockReset().mockImplementation(() => Object.assign(new EventEmitter(), { setTimeout: vi.fn(), end: vi.fn(), destroy: vi.fn() }));
});

describe("scene evidence boundary", () => {
  it("rejects remote clients before upstream access even when launch mode exposes Vite", () => {
    for (const address of ["100.64.0.1", "10.0.0.1", "192.168.1.8", "203.0.113.7", "::ffff:203.0.113.7", ""]) {
      const res=send("GET", "/manifest", { "x-forwarded-for": "127.0.0.1", "forwarded": "for=127.0.0.1", authorization: "Bearer test-only", cookie: "os_session=test-only" },address);
      expect(res.writeHead).toHaveBeenCalledWith(403, expect.anything());
    }
    expect(request).not.toHaveBeenCalled();
    for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) send("GET", "/manifest", {}, address);
    expect(request).toHaveBeenCalledTimes(3);
  });
  it("refuses writes, arbitrary targets, query parameters and encoded traversal before contacting the adapter", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) expect(send(method, "/manifest").writeHead).toHaveBeenCalledWith(405, expect.anything());
    for (const path of ["/media/../secret", "/media/%2e%2e", "/manifest?url=https://example.org", "http://example.org/manifest", "/api/v1/serials", "/evidence/.env"]) {
      expect(send("GET", path).writeHead).toHaveBeenCalledWith(404, expect.anything());
    }
    expect(request).not.toHaveBeenCalled();
    expect(evidencePath("/media/film-d")).toBe("/story/media/film-d");
  });
  it("keeps seeking but never forwards person/session credentials", () => {
    send("GET", "/media/film-d", { range: "bytes=0-1023", authorization: "Bearer test-only", cookie: "os_session=test-only", host: "elsewhere" });
    expect(request).toHaveBeenCalledWith({ hostname: "127.0.0.1", port: 8300, path: "/story/media/film-d", method: "GET", headers: { range: "bytes=0-1023" } }, expect.any(Function));
  });
  it("rejects redirects rather than following to another host", () => {
    const res = send("HEAD", "/manifest");
    const callback = request.mock.calls[0][1];
    const reply = { statusCode: 302, resume: vi.fn() };
    callback(reply);
    expect(reply.resume).toHaveBeenCalled();
    expect(res.writeHead).toHaveBeenCalledWith(502, expect.anything());
    expect(request).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])("handles an upstream stream failure with headersSent=%s", (sent) => {
    const res = send("GET", "/media/film-d");
    const reply = Object.assign(new EventEmitter(), { statusCode: 206, pipe: vi.fn(),
      headers: { "content-type": "video/mp4", "content-length": "1000000", "content-range": "bytes 0-999999/2000000",
        "accept-ranges": "bytes", etag: "old-video", "last-modified": "old-time", "cache-control": "max-age=60" } });
    request.mock.calls[0][1](reply);
    expect(res.headers.get("content-length")).toBe("1000000");
    res.headersSent = sent;
    reply.emit("error", new Error("adapter disconnected"));
    if (sent) {
      expect(res.destroy).toHaveBeenCalledOnce();
      expect(res.writeHead).not.toHaveBeenCalled();
      expect(res.end).not.toHaveBeenCalled();
    } else {
      expect(res.headers.size).toBe(0);
      expect(res.writeHead).toHaveBeenCalledWith(502, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      expect(JSON.parse(res.end.mock.calls[0][0])).toEqual({ error: "Evidence stream unavailable" });
    }
  });
});
