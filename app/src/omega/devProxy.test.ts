import { afterEach, describe, expect, it, vi } from "vitest";
import { configFrom, isLoopback, parseEnv, route, simAnswer, status } from "../../devProxy";
import { ConnectError, devProxy, emsRequest, probeDevProxy, request, setDevProxy } from "./connect";

const FILES = {
  "omegastar-local.env": "OMEGASTAR_URL=http://127.0.0.1:8080\nOMEGASTAR_KEY_ORB_OMEGASTAR=os_test_local\n",
  "omegastar-0004.env": "OMEGASTAR_URL=http://127.0.0.1:8082\nOMEGASTAR_KEY_ORB_OMEGASTAR=os_test_other\n",
  "omegastar-main.env": "OMEGASTAR_URL=https://omegastar.exowatt.com:18444\nOMEGASTAR_KEY_ORB_OMEGASTAR=os_test_main\n",
  "ems-site-local.env": "# the local sandbox\nEMS_SITE_URL=http://127.0.0.1:8610\nEMS_SITE_ID=site-exodyne-local\nexport EMS_SITE_API_KEY='exwk_test_a'\n",
  "wiring-bench.env":
    "EMS_SITE_URL=http://127.0.0.1:8611\nEMS_SITE_ID=site-exodyne-wiring\nWIRING_BENCH_OPERATOR_KEY=exwk_test_op\nWIRING_BENCH_API_KEY=exwk_test_b\n",
  "far.env": "EMS_SITE_URL=https://10.0.0.5\nEMS_SITE_ID=site-far\nEMS_SITE_API_KEY=exwk_test_c\n",
};

describe("the dev proxy's config (devProxy.ts)", () => {
  const cfg = configFrom(FILES);

  it("reads env files without running them", () => {
    expect(parseEnv("# c\nexport A='x y'\nB = \"z\"\nnot a line\n")).toEqual({ A: "x y", B: "z" });
  });

  it("takes the devbox Omegastar and every loopback site EMS, with read keys only", () => {
    expect(cfg.omegastar).toEqual({ url: "http://127.0.0.1:8080", header: ["Authorization", "Bearer os_test_local"] });
    expect(Object.keys(cfg.ems).sort()).toEqual(["site-exodyne-local", "site-exodyne-wiring"]);
    expect(cfg.ems["site-exodyne-wiring"].header).toEqual(["X-API-Key", "exwk_test_b"]);
    expect([isLoopback("http://localhost:1"), isLoopback("https://omegastar.exowatt.com"), isLoopback("file:///x")]).toEqual([true, false, false]);
  });

  it("routes by path and ems_site_id, GETs only, and never shows a key in its status", () => {
    expect(route(cfg, "GET", "/__dev/omegastar/sites?limit=1")).toEqual({
      target: "http://127.0.0.1:8080/api/v1/sites?limit=1",
      header: ["Authorization", "Bearer os_test_local"],
    });
    expect(route(cfg, "GET", "/__dev/ems/site-exodyne-wiring/systems/status")).toMatchObject({ target: "http://127.0.0.1:8611/api/v1/systems/status" });
    expect(route(cfg, "POST", "/__dev/ems/site-exodyne-local/commands")).toMatchObject({ status: 405 });
    expect(route(cfg, "POST", "/__dev/omegastar/stock-moves")).toMatchObject({ status: 405 });
    expect(route({ ...cfg, writes: true }, "POST", "/__dev/omegastar/stock-moves")).toMatchObject({ target: "http://127.0.0.1:8080/api/v1/stock-moves" });
    expect(route(cfg, "GET", "/__dev/ems/site-far/alarms")).toMatchObject({ status: 404 });
    expect(JSON.stringify(status(cfg))).not.toMatch(/exwk_|os_test|Bearer/);
    expect(status(cfg)).toEqual({ enabled: true, sim: false, omegastar: "127.0.0.1:8080", ems: ["site-exodyne-local", "site-exodyne-wiring"], writes: false });
  });

  it("reads the sim driver's journal and state, filtered and newest first", () => {
    const files: Record<string, string> = {
      "/sim/events.jsonl": [
        '{"at":"1","kind":"command","system_id":"a","why":"x"}',
        "not json",
        '{"at":"2","kind":"trip","system_id":"b"}',
        '{"at":"3","kind":"reset","system_id":"a"}',
        "",
      ].join("\n"),
      "/sim/driver-state.json": JSON.stringify({ at: "t", applied: true, units: { b: {}, a: {} } }),
    };
    const read = (p: string) => {
      if (!(p in files)) throw new Error("ENOENT");
      return files[p];
    };
    expect(simAnswer("/sim", "/__dev/simlog?system_id=a", read)).toEqual([
      200,
      {
        items: [
          { at: "3", kind: "reset", system_id: "a" },
          { at: "1", kind: "command", system_id: "a", why: "x" },
        ],
      },
    ]);
    expect(simAnswer("/sim", "/__dev/sim/events?limit=1", read)[1]).toEqual({ items: [{ at: "3", kind: "reset", system_id: "a" }] });
    expect(simAnswer("/sim", "/__dev/sim/state", read)).toEqual([200, { at: "t", applied: true, units: ["a", "b"] }]);
    expect(simAnswer(null, "/__dev/simlog", read)[0]).toBe(404);
    expect(simAnswer("/gone", "/__dev/simlog", read)[0]).toBe(404);
  });
});

describe("connect.ts and the proxy", () => {
  afterEach(() => {
    setDevProxy(null);
    vi.unstubAllGlobals();
  });

  it("without the proxy, a browser call is refused as before (needs the desktop app)", async () => {
    expect(await probeDevProxy(async () => new Response("<html>", { headers: { "content-type": "text/html" } }), true)).toBeNull();
    expect(devProxy()).toBeNull();
    await expect(request("omegastar", "GET", "/api/v1/sites")).rejects.toMatchObject({ code: "needs_desktop" });
    await expect(emsRequest("site-exodyne-local", "GET", "/api/v1/alarms")).rejects.toMatchObject({ code: "needs_desktop" });
  });

  it("asks nothing when the page isn't on the dev server", async () => {
    const get = vi.fn();
    expect(await probeDevProxy(get, false)).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it("with the proxy, Omegastar and each site EMS go through /__dev/, and errors keep their shape", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(url);
      if (url.includes("missing"))
        return new Response(JSON.stringify({ detail: "Missing can_view_logs", code: "permission_denied" }), {
          status: 403,
          headers: { "content-type": "application/json" },
        });
      return new Response(JSON.stringify({ items: [] }), { headers: { "content-type": "application/json" } });
    });
    const d = await probeDevProxy(
      async () =>
        new Response(JSON.stringify({ enabled: true, omegastar: "127.0.0.1:8080", ems: ["site-exodyne-local", "site-exodyne-wiring"], writes: false }), {
          headers: { "content-type": "application/json" },
        }),
      true,
    );
    expect(d?.ems).toEqual(["site-exodyne-local", "site-exodyne-wiring"]);
    await request("omegastar", "GET", "/api/v1/sites?limit=1");
    await emsRequest("site-exodyne-wiring", "GET", "/api/v1/alarms?system_id=p3-x04r1-wir-p3-0003");
    expect(seen).toEqual(["/__dev/omegastar/sites?limit=1", "/__dev/ems/site-exodyne-wiring/alarms?system_id=p3-x04r1-wir-p3-0003"]);
    const err = await emsRequest("site-exodyne-local", "GET", "/api/v1/missing").catch((e) => e);
    expect(err).toBeInstanceOf(ConnectError);
    expect(err).toMatchObject({ status: 403, code: "permission_denied", message: "Missing can_view_logs" });
  });
});
