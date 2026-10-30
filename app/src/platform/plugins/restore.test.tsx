// Plugin pages after a restart (links and tabs keep `plugin:<id>/<page>`, a gone plugin shows a calm
// placeholder), status handling (update renders its installed digest with an Update banner; available
// and dismissed never load) and settings pushed to the host.
import { act, cleanup, render, screen } from "@testing-library/react";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isLayoutPageKind } from "./kinds";
import { appLink, pageToLink, parseDeepLink, parseWebPath, webLink } from "../../shell/deepLink";
import { iconForTab } from "../../shell/pageMeta";
import { tabTitleFor } from "../../shell/tabTitle";
import * as hooks from "../layout/hooks";
import type { Layout, PageNode } from "../layout/types";
import { pluginProps } from "./adapt";
import type { PluginInput } from "../layout/types";
import { PluginMount } from "./PluginBoundary";
import { rememberPluginNames, resetPluginInputs, setPluginInputs } from "./inputs";

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  layoutInputs: vi.fn(async () => ({ revision: "r", base_version: "0", overlays: [], plugins: [] })),
  pluginBundle: vi.fn(async () => ({ manifest: { host: { sdk: "^1.0.0", app: ">=0.1.0" } }, files: [] })),
  listPlugins: vi.fn(async () => []),
}));

const ENTRY = pathToFileURL(resolve(import.meta.dirname, "fixture/dist/remoteEntry.js")).href;
const KIND = "plugin:exowatt.fixture/hello";

const fixture = (over: Partial<PluginInput> = {}): PluginInput => ({
  id: "exowatt.fixture",
  version: "1.0.0",
  digest: "d1",
  remote: { name: "omegastar_fixture", entry: ENTRY },
  exposes: { "./Hello": { kind: "page" } },
  contributes: {},
  settings: { greeting: "hi" },
  status: "installed",
  ...over,
});

const page = (plugin = "exowatt.fixture") =>
  act(async () => {
    render(createElement(PluginMount, { plugin, expose: "./Hello", props: { name: "fixture", node: { id: KIND, source: "plugin" } } }));
  });
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

afterEach(() => {
  cleanup();
  resetPluginInputs();
  vi.restoreAllMocks();
  delete (globalThis as { __OMEGASTAR_HOST__?: unknown }).__OMEGASTAR_HOST__;
});

describe("plugin page links survive a restart", () => {
  it("parses and builds desktop and web links to plugin and cfg pages, raw or percent-encoded", () => {
    const enc = encodeURIComponent(KIND);
    const l = parseDeepLink(`omegastar://page/${KIND}?space=procurement&view=all`);
    expect(l).toEqual({ kind: "page", page: { kind: KIND, params: { view: "all" } }, space: "procurement" });
    expect(appLink(l!)).toBe(`omegastar://page/${enc}?space=procurement&view=all`);
    expect(parseDeepLink(appLink(l!))).toEqual(l);
    expect(parseWebPath(`/app/p/${KIND}`, "?view=all")).toEqual({ kind: "page", page: { kind: KIND, params: { view: "all" } } });
    expect(parseWebPath(`/app/p/${enc}`, "")).toEqual({ kind: "page", page: { kind: KIND } });
    expect(parseWebPath("/app/", `?open=${enc}`)).toEqual({ kind: "page", page: { kind: KIND } });
    const web = webLink(pageToLink({ kind: KIND, params: { view: "all" } }, "procurement")!, "https://os.example");
    // Readable in the path: encoded, the kind would be one dotted segment the server 404s on a reload.
    expect(web).toBe(`https://os.example/app/p/${KIND}?space=procurement&view=all`);
    expect(parseWebPath(new URL(web).pathname, new URL(web).search)).toEqual({ ...l, page: { kind: KIND, params: { view: "all" } } });
    expect(parseDeepLink("omegastar://page/cfg:requests-table")).toEqual({ kind: "page", page: { kind: "cfg:requests-table" } });
    expect(parseDeepLink("omegastar://page/cfg%3Arequests-table")).toEqual({ kind: "page", page: { kind: "cfg:requests-table" } });
    expect(parseWebPath("/app/p/cfg:requests-table", "")).toEqual({ kind: "page", page: { kind: "cfg:requests-table" } });
  });

  it("refuses malformed plugin kinds", () => {
    for (const bad of ["plugin:exowatt/x", "plugin:Exowatt.x/y", "plugin:exowatt.x/", "plugin:exowatt.x/a/b", "plugin:exowatt.x/../y", "cfg:", "cfg:a/b", "cfg:%zz"]) {
      expect(isLayoutPageKind(bad), bad).toBe(false);
      expect(parseDeepLink(`omegastar://page/${bad}`), bad).toBeNull();
    }
    expect(isLayoutPageKind(KIND)).toBe(true);
  });

  it("shows 'isn't installed' (not an error) for a page whose plugin is gone", async () => {
    setPluginInputs([]);
    rememberPluginNames([{ id: "exowatt.gone", name: "Gone" }]);
    quiet();
    await page("exowatt.gone");
    expect(await screen.findByText("Gone isn't installed")).toBeTruthy();
    expect(screen.queryByText("Retry")).toBeNull();
  });
});

describe("statuses", () => {
  it("renders an update plugin's installed digest with an Update banner naming the new version", async () => {
    setPluginInputs([fixture({ status: "update" })]);
    rememberPluginNames([{ id: "exowatt.fixture", name: "Fixture", current_version: "1.1.0" }]);
    await page();
    expect(await screen.findByTestId("fixture-hello", {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByText("Fixture 1.1.0 is out.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Update" })).toBeTruthy();
  }, 15_000);

  it("never loads an available or dismissed plugin", async () => {
    quiet();
    for (const status of ["available", "dismissed"] as const) {
      setPluginInputs([fixture({ status })]);
      await page();
      expect(await screen.findByText(/isn't installed$/)).toBeTruthy();
      expect(screen.queryByTestId("fixture-hello")).toBeNull();
      cleanup();
    }
  });
});

it("pushes each plugin's settings to the host", () => {
  const setPluginSettings = vi.fn();
  (globalThis as { __OMEGASTAR_HOST__?: unknown }).__OMEGASTAR_HOST__ = { v: 1, setPluginSettings };
  setPluginInputs([fixture(), fixture({ id: "exowatt.other", settings: undefined as never })]);
  expect(setPluginSettings).toHaveBeenCalledWith("exowatt.fixture", { greeting: "hi" });
  expect(setPluginSettings).toHaveBeenCalledWith("exowatt.other", {});
});

describe("layout tabs read as their layout page", () => {
  const withPages = (pages: Record<string, Partial<PageNode>>) =>
    vi.spyOn(hooks, "currentLayout").mockReturnValue({ ...hooks.currentLayout(), pages: { ...hooks.currentLayout().pages, ...pages } } as Layout);

  it("takes title and icon from the layout node now, not the title frozen at open", () => {
    withPages({ [KIND]: { id: KIND, title: "Hello (renamed)", icon: "rocket" }, "cfg:requests-table": { id: "cfg:requests-table", title: "Requests" } });
    expect(tabTitleFor({ title: "Hello", page: { kind: KIND } }).title).toBe("Hello (renamed)");
    expect(tabTitleFor({ title: "cfg:requests-table", page: { kind: "cfg:requests-table" } }).title).toBe("Requests");
    expect(iconForTab({ page: { kind: KIND } })).toBe("rocket");
    expect(iconForTab({ page: { kind: "cfg:requests-table" } })).toBe("layout-dashboard");
  });

  it("keeps a title the plugin page set, and the last known one for a page that is gone", () => {
    withPages({ [KIND]: { id: KIND, title: "Hello" } });
    const setTitle = vi.fn();
    const props = pluginProps({ tab: { id: "t1", page: { kind: KIND } }, setTitle, setParams: vi.fn(), open: vi.fn(), space: { id: "s", name: "S" }, visible: true, node: {} });
    (props.setTitle as (t: string) => void)("Request #42");
    expect(setTitle).toHaveBeenCalledWith("Request #42");
    expect(tabTitleFor({ id: "t1", title: "Request #42", page: { kind: KIND } } as never).title).toBe("Request #42");
    expect(tabTitleFor({ title: "Gone page", page: { kind: "plugin:exowatt.gone/x" } }).title).toBe("Gone page");
    expect(tabTitleFor({ title: "plugin:exowatt.gone/x", page: { kind: "plugin:exowatt.gone/x" } }).title).toBe("Page");
    expect(iconForTab({ page: { kind: "plugin:exowatt.gone/x" } })).toBe("package");
  });
});
