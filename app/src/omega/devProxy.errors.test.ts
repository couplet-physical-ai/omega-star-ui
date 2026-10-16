// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { devProxyMiddleware, simAnswer, type ProxyConfig } from "../../devProxy";

const servers: Server[] = [];
const dirs: string[] = [];
const fixtureKey = "synthetic-private-error-key";
const fixturePath = "/synthetic-private-config/secret.env";
const detail = `${fixturePath}: ${fixtureKey}\n    at privateHandler (private-stack.ts:19:7)`;
const config = (simDir: string | null = null): ProxyConfig => ({
  simDir, ems: {}, writes: false,
  omegastar: { url: "http://127.0.0.1:1", header: ["Authorization", `Bearer ${fixtureKey}`] },
});

async function proxy(cfg = config()): Promise<string> {
  const middleware = devProxyMiddleware(cfg);
  const server = createServer((req, res) => middleware(req, res, () => { res.statusCode = 404; res.end(); }));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fixture has no TCP address");
  return `http://127.0.0.1:${address.port}`;
}

function expectPrivate(text: string) {
  for (const secret of [fixtureKey, fixturePath, "private-stack.ts", "privateHandler", "Error:"])
    expect(text).not.toContain(secret);
}

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  })));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("dev proxy error privacy", () => {
  it.each(["request", "non-error", "response-body"])("keeps %s failure details out of HTTP responses and diagnostics", async (kind) => {
    const caller = fetch;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = new Error(detail);
    error.stack = detail;
    const upstream = new Response("unused", { headers: { "content-type": "application/json" } });
    vi.spyOn(upstream, "arrayBuffer").mockRejectedValue(error);
    const fetcher = vi.fn(async () => {
      if (kind === "response-body") return upstream;
      throw kind === "non-error" ? detail : error;
    });
    vi.stubGlobal("fetch", fetcher);
    const response = await caller(`${await proxy()}/__dev/omegastar/serials?private=${fixtureKey}`);
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    expectPrivate(text);
    expect(JSON.parse(text).error).toEqual({
      code: "unreachable", message: "The dev proxy couldn't reach the local service",
      hint: "Check the local service and the dev server diagnostics.",
    });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(warn.mock.calls).toEqual([["[omega-dev-proxy] upstream_request_failed"]]);
    expectPrivate(JSON.stringify(warn.mock.calls));
  });

  it.each(["/__dev/sim/state", "/__dev/sim/events", "/__dev/simlog"])("does not expose file-read exceptions on %s", (url) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const [code, body] = simAnswer(fixturePath, url, () => { throw new Error(detail); });
    expect(code).toBe(404);
    expectPrivate(JSON.stringify(body));
    expect(body).toEqual({ error: {
      code: "dev_proxy", message: "The sim driver's file isn't readable",
      hint: "Check the sim driver files and the dev server diagnostics.",
    } });
    expect(warn.mock.calls).toEqual([["[omega-dev-proxy] sim_read_failed"]]);
  });

  it("does not expose JSON parser snippets", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const [code, body] = simAnswer(fixturePath, "/__dev/sim/state", () => `{"private":"${fixtureKey}", broken`);
    expect(code).toBe(404);
    expectPrivate(JSON.stringify(body));
    expect(warn.mock.calls).toEqual([["[omega-dev-proxy] sim_read_failed"]]);
  });

  it("keeps actual missing-file paths and malformed file contents out of loopback HTTP errors", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const dir = mkdtempSync(join(tmpdir(), "omega-proxy-private-"));
    dirs.push(dir);
    const url = await proxy(config(dir));
    for (const malformed of [false, true]) {
      if (malformed) writeFileSync(join(dir, "driver-state.json"), `{"private":"${fixtureKey}", broken`);
      const response = await fetch(`${url}/__dev/sim/state`);
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const text = await response.text();
      expectPrivate(text);
      expect(text).not.toContain(dir);
      expect(JSON.parse(text).error.code).toBe("dev_proxy");
    }
    expect(warn.mock.calls).toEqual(Array(2).fill(["[omega-dev-proxy] sim_read_failed"]));
  });
});
