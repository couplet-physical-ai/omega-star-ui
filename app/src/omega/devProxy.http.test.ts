// @vitest-environment node
import { createServer, type IncomingMessage, type RequestListener, type Server, type ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { devProxyMiddleware, type ProxyConfig } from "../../devProxy";

const servers: Server[] = [];
const fixtureKey = "synthetic-proxy-fixture";
const config = (url = "http://127.0.0.1:1"): ProxyConfig => ({
  simDir: null,
  omegastar: { url, header: ["Authorization", `Bearer ${fixtureKey}`] },
  ems: { fixture: { url, header: ["X-API-Key", fixtureKey] } },
  writes: false,
});

async function listen(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fixture server has no TCP address");
  return `http://127.0.0.1:${address.port}`;
}

async function proxy(cfg: ProxyConfig): Promise<string> {
  const middleware = devProxyMiddleware(cfg);
  return listen((req, res) => middleware(req, res, () => { res.statusCode = 404; res.end(); }));
}

function invoke(peer: string | undefined, url: string, method = "GET", cfg = config()) {
  const req = { url, method, socket: { remoteAddress: peer }, headers: {
    "x-forwarded-for": "127.0.0.1", forwarded: "for=127.0.0.1", host: "localhost",
    authorization: "Bearer caller-fixture", cookie: "fixture-session",
  } } as unknown as IncomingMessage;
  const res = { statusCode: 0, setHeader: vi.fn(), end: vi.fn() };
  const next = vi.fn();
  devProxyMiddleware(cfg)(req, res as unknown as ServerResponse, next);
  return { res, next };
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  })));
});

describe("dev proxy caller boundary", () => {
  it("refuses every dev route for remote or missing peers despite spoofed headers and enabled writes", () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const cfg = { ...config(), simDir: "/unused-synthetic-sim-fixture", writes: true };
    for (const peer of ["100.64.0.1", "10.0.0.1", "192.168.1.8", "203.0.113.7", "::ffff:203.0.113.7", "", undefined]) {
      for (const path of ["status", "simlog", "sim/state", "sim/events", "omegastar/serials", "ems/fixture/systems/status", "unknown"]) {
        for (const method of ["GET", "POST"]) {
          const { res, next } = invoke(peer, `/__dev/${path}`, method, cfg);
          expect(res.statusCode).toBe(403);
          expect(res.setHeader).toHaveBeenCalledWith("cache-control", "no-store");
          expect(next).not.toHaveBeenCalled();
          expect(res.end).toHaveBeenCalledOnce();
          expect(JSON.parse(res.end.mock.calls[0][0]).error.code).toBe("dev_proxy");
        }
      }
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("accepts actual loopback peer forms and leaves unrelated paths alone", () => {
    for (const peer of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      const { res } = invoke(peer, "/__dev/status");
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.end.mock.calls[0][0])).toMatchObject({ enabled: true, writes: false });
      expect(res.end.mock.calls[0][0]).not.toContain(fixtureKey);
    }
    const { res, next } = invoke("203.0.113.7", "/app/");
    expect(next).toHaveBeenCalledOnce();
    expect(res.end).not.toHaveBeenCalled();
  });

  it("forwards a real local read with only the configured credential", async () => {
    const seen: IncomingMessage["headers"][] = [];
    const upstream = await listen((req, res) => {
      seen.push(req.headers);
      expect(req.url).toBe("/api/v1/systems/status");
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ready: true }));
    });
    const url = await proxy(config(upstream));
    const response = await fetch(`${url}/__dev/ems/fixture/systems/status`, {
      headers: { authorization: "Bearer caller-fixture", cookie: "fixture-session", "x-api-key": "caller-fixture" },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ready: true });
    expect(seen).toHaveLength(1);
    expect(seen[0]["x-api-key"]).toBe(fixtureKey);
    expect(seen[0].authorization).toBeUndefined();
    expect(seen[0].cookie).toBeUndefined();
  });

  it("keeps local write gates while allowing explicitly enabled Omegastar writes", async () => {
    const seen: { path?: string; body: string }[] = [];
    const upstream = await listen(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      seen.push({ path: req.url, body: Buffer.concat(chunks).toString() });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ accepted: true }));
    });
    const readOnly = await proxy(config(upstream));
    const enabled = await proxy({ ...config(upstream), writes: true });
    const blocked = await fetch(`${readOnly}/__dev/omegastar/stock-moves`, { method: "POST" });
    expect(blocked.status).toBe(405);
    await blocked.arrayBuffer();
    const ems = await fetch(`${enabled}/__dev/ems/fixture/commands`, { method: "POST" });
    expect(ems.status).toBe(405);
    await ems.arrayBuffer();
    expect(seen).toHaveLength(0);
    const accepted = await fetch(`${enabled}/__dev/omegastar/stock-moves`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fixture: true }),
    });
    expect(accepted.status).toBe(200);
    await accepted.arrayBuffer();
    expect(seen).toEqual([{ path: "/api/v1/stock-moves", body: '{"fixture":true}' }]);
  });
});

describe("dev proxy redirects", () => {
  it.each([300, 301, 304, 399])("refuses HTTP %s even without a Location header", async (code) => {
    const upstream = await listen((_req, res) => { res.writeHead(code); res.end(); });
    const url = await proxy(config(upstream));
    const response = await fetch(`${url}/__dev/omegastar/serials`);
    expect(response.status).toBe(502);
    expect((await response.json()).error.code).toBe("unreachable");
  });

  it.each([301, 302, 303, 307, 308])("refuses HTTP %s before a custom EMS key reaches another origin", async (code) => {
    const destination = vi.fn((_req: IncomingMessage, res: ServerResponse) => res.end("unexpected redirect"));
    const target = await listen(destination);
    const headers: IncomingMessage["headers"][] = [];
    const redirect = await listen((req, res) => {
      headers.push(req.headers);
      res.writeHead(code, { location: `${target}/received` });
      res.end();
    });
    const url = await proxy(config(redirect));
    const response = await fetch(`${url}/__dev/ems/fixture/systems/status`);
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.text();
    expect(body).not.toContain(fixtureKey);
    expect(headers).toHaveLength(1);
    expect(headers[0]["x-api-key"]).toBe(fixtureKey);
    expect(destination).not.toHaveBeenCalled();
  });

  it("also refuses relative same-origin redirects carrying the backend bearer", async () => {
    const paths: string[] = [];
    const upstream = await listen((req, res) => {
      paths.push(req.url ?? "");
      res.writeHead(302, { location: "/received" });
      res.end();
    });
    const url = await proxy(config(upstream));
    const response = await fetch(`${url}/__dev/omegastar/serials`);
    expect(response.status).toBe(502);
    await response.arrayBuffer();
    expect(paths).toEqual(["/api/v1/serials"]);
  });
});
