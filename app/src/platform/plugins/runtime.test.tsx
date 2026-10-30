// The plugin runtime end to end on a real federated build (fixture/dist, @module-federation/vite with
// externalRuntime): inputs → `plugin:` ref → PluginMount → loadRemote → a hook-using component on the
// host's React. Plus the failure card, the inputs seam with the layout store, compat and dev URLs.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getComponent, lazyComponent } from "../registry";
import type { PluginInput } from "../layout/types";
import { blockedReason } from "./compat";
import { contributionOps } from "./contributions";
import { isLoopbackUrl } from "./dev";
import { cachedPlugins, onLayoutRefreshRequest, pluginInputs, requestLayoutRefresh, resetPluginInputs, setPluginInputs } from "./inputs";
import { webEntry } from "./loader";
import { pillText } from "./SidebarPill";

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  layoutInputs: vi.fn(async () => ({ revision: "r", base_version: "0", overlays: [], plugins: [] })),
  pluginBundle: vi.fn(async () => ({ manifest: { host: { sdk: "^1.0.0", app: ">=0.1.0" } }, files: [] })),
  listPlugins: vi.fn(async () => []),
}));

const ENTRY = pathToFileURL(resolve(import.meta.dirname, "fixture/dist/remoteEntry.js")).href;

const fixture = (over: Partial<PluginInput> = {}): PluginInput => ({
  id: "exowatt.fixture",
  version: "1.0.0",
  digest: "d1",
  remote: { name: "omegastar_fixture", entry: ENTRY },
  exposes: { "./Hello": { kind: "section" } },
  contributes: {},
  settings: {},
  status: "installed",
  ...over,
});

afterEach(() => {
  cleanup();
  resetPluginInputs();
});

describe("plugin runtime", () => {
  it("loads a federated remote's expose through the plugin: resolver and renders it on the host's React", async () => {
    await import("./register");
    setPluginInputs([fixture()]);
    const entry = getComponent("plugin:exowatt.fixture/./Hello");
    expect(entry?.kind).toBe("section");
    const View = lazyComponent(entry!);
    render(createElement(View, { name: "fixture", node: { id: "hello" }, page: "x", params: {} }));
    const button = await screen.findByTestId("fixture-hello", {}, { timeout: 10_000 });
    expect(button.textContent).toBe("Hello, fixture · clicked 0");
    fireEvent.click(button);
    expect(button.textContent).toBe("Hello, fixture · clicked 1");
  });

  it("shows the compact failure card for an expose the plugin doesn't have, and Retry tries again", async () => {
    await import("./register");
    setPluginInputs([fixture()]);
    const View = lazyComponent(getComponent("plugin:exowatt.fixture/./Nope")!);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(createElement(View, { node: { id: "x" } }));
    expect(await screen.findByText("exowatt.fixture couldn't load")).toBeTruthy();
    expect(screen.getByText(/has no \.\/Nope/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByText("Retry")));
    expect(await screen.findByText("exowatt.fixture couldn't load")).toBeTruthy();
    spy.mockRestore();
  });
});

describe("inputs seam", () => {
  it("goes passive once the layout store feeds it, and routes refreshes to the store", async () => {
    const { layoutInputs } = await import("../api");
    setPluginInputs([fixture()]);
    const refetch = vi.fn();
    const off = onLayoutRefreshRequest(refetch);
    await requestLayoutRefresh();
    expect(refetch).toHaveBeenCalledOnce();
    expect(layoutInputs).not.toHaveBeenCalled();
    expect(pluginInputs().map((p) => p.id)).toEqual(["exowatt.fixture"]);
    off();
  });

  it("reads the store's cached inputs (either shape) and ignores junk", () => {
    expect(cachedPlugins(JSON.stringify({ plugins: [fixture()] }))?.length).toBe(1);
    expect(cachedPlugins(JSON.stringify({ inputs: { plugins: [fixture(), { id: 3 }] } }))?.length).toBe(1);
    expect(cachedPlugins("{oops")).toBeNull();
  });
});

describe("rules", () => {
  it("checks host.sdk and host.app ranges", () => {
    expect(blockedReason({ sdk: "^1.0.0", app: ">=0.4.0" }, { sdk: "1.0.0", app: "0.4.0" })).toBeNull();
    expect(blockedReason({ sdk: "^1.0.0", app: ">=0.5.0" }, { sdk: "1.0.0", app: "0.4.0" })).toMatch(/Needs a newer Omega Star/);
    expect(blockedReason({ sdk: "^2.0.0", app: "*" }, { sdk: "1.0.0", app: "0.4.0" })).toMatch(/SDK \^2\.0\.0/);
  });

  it("accepts only loopback http dev URLs", () => {
    expect(isLoopbackUrl("http://localhost:5173/omegastar-plugin.json")).toBe(true);
    expect(isLoopbackUrl("http://127.0.0.1:4000/x.json")).toBe(true);
    expect(isLoopbackUrl("https://localhost/x.json")).toBe(false);
    expect(isLoopbackUrl("http://evil.example/x.json")).toBe(false);
    expect(isLoopbackUrl("http://localhost.evil.example/x.json")).toBe(false);
  });

  it("keeps same-origin entries and converts contributions to ops", () => {
    expect(webEntry("/api/v1/platform/plugins/a.b/files/d/remoteEntry.js")).toMatch(/\/platform\/plugins\/a\.b\/files\/d\/remoteEntry\.js$/);
    const ops = contributionOps(
      {
        schema: "omegastar-plugin/1", id: "exowatt.pr", name: "PR", version: "1.0.0", host: { sdk: "^1", app: "*" },
        remote: { name: "pr", entry: "remoteEntry.js" }, exposes: { "./Page": { kind: "page" }, "./S": { kind: "section" } },
        contributes: {
          pages: [{ id: "requests", title: "Requests", component: "./Page" }],
          nav: [{ space: "procurement", page: "requests", after: "procurement.orders" }],
          sections: [{ page: "os.entity", parent: "page:os.entity", id: "s", component: "./S", title: "S", when: { entity: "part" } }],
        },
      },
      { dev: true },
    );
    expect(ops[0]).toMatchObject({ op: "add", parent: "page", node: { id: "plugin:exowatt.pr/requests", component: "plugin:exowatt.pr/./Page", title: "Requests · DEV" } });
    expect(ops[1]).toMatchObject({ op: "add", parent: "space:procurement", after: "procurement.orders", node: { id: "plugin:exowatt.pr/requests", page: "plugin:exowatt.pr/requests" } });
    expect(ops[2]).toMatchObject({ op: "add", parent: "page:os.entity", node: { id: "s", component: "plugin:exowatt.pr/./S", when: { entity: "part" } } });
  });

  it("words the sidebar pill", () => {
    expect(pillText(0, 0)).toBeNull();
    expect(pillText(1, 0)).toBe("1 plugin available");
    expect(pillText(3, 1)).toBe("Plugin update");
  });
});
