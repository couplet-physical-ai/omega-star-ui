// The web pane's tools against the native registry: the same names, schemas and descriptions as
// the Rust providers (docs/agent-tools.json is generated from them; the app tools' words are
// checked against app/src-tauri), every native tool served or listed in NATIVE_ONLY with a reason,
// and the session tools change this window's session.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import coverage from "../../../../../docs/mcp-coverage.json";
import agentTools from "../../../../../docs/agent-tools.json";
import { omega } from "../../../omega";
import { setDataBackend } from "../../../omega/data/client";
import { fakeData, signedInStatus } from "../../../omega/data/fake";
import { WEB_HIDDEN_KINDS } from "../../../omega/platform";
import { pageTools } from "../../../pages/tools";
import { APP_TOOLS } from "./appTools";
import { paneCaller } from "./drivers";
import { createRuntime, type Runtime } from "./index";
import { NATIVE_ONLY, nativeDefs, PAGE_OPS } from "./tools";

const CLIENT = resolve(__dirname, "../../../../..");
const rust = (rel: string) => readFileSync(resolve(CLIENT, rel), "utf8");
const native = new Set((coverage.capabilities as { tools: string[] }[]).flatMap((c) => c.tools));
/** Page tools whose page kinds the web build leaves out (Orb, the EMU twins). */
const hiddenPageTool = (name: string) => pageTools.find((t) => t.name === name)?.kinds.every((k) => WEB_HIDDEN_KINDS.has(k)) ?? false;

let rt: Runtime;
beforeAll(async () => {
  setDataBackend(fakeData({ status: signedInStatus() }));
  rt = createRuntime({ fetch: (async () => new Response("{}", { status: 503 })) as typeof fetch, base: "/api/v1", startKeys: false, page: async () => null });
  await rt.ready;
});
afterEach(() => localStorage.clear());

describe("the web pane's tools", () => {
  it("serves every native tool a browser can, and says why for the rest", () => {
    const web = new Set(rt.tracker.tools().map((t) => t.name));
    const missing = [...native].filter((n) => !web.has(n) && !NATIVE_ONLY[n] && !hiddenPageTool(n));
    expect(missing, "native tools the web pane neither serves nor lists in NATIVE_ONLY").toEqual([]);
    for (const [name, why] of Object.entries(NATIVE_ONLY)) {
      expect(native.has(name), `${name} is not a native tool`).toBe(true);
      expect(web.has(name), `${name} is native-only but served`).toBe(false);
      expect(why.length).toBeGreaterThan(20);
    }
    const invented = [...web].filter((n) => !native.has(n));
    expect(invented, "tools the desktop doesn't have").toEqual([]);
  });

  it("uses the native definitions word for word", () => {
    const listed = new Map(rt.tracker.tools().map((t) => [t.name, t]));
    for (const d of (agentTools as { tools: { name: string; description: string; inputSchema: unknown; acts: boolean }[] }).tools) {
      if (NATIVE_ONLY[d.name]) continue;
      expect(listed.get(d.name), d.name).toEqual({ name: d.name, description: d.description, inputSchema: d.inputSchema, acts: d.acts });
    }
    expect(nativeDefs("page").every((d) => PAGE_OPS[d.name]), "every page_* tool has its page op").toBe(true);
    const src = rust("app/src-tauri/src/app_tools.rs") + rust("app/src-tauri/src/omegastar.rs");
    for (const t of APP_TOOLS) {
      expect(src, t.name).toContain(`"${t.name}"`);
      expect(src, `${t.name}'s description`).toContain(JSON.stringify(t.description).slice(1, -1));
    }
  });

  it("gives the page tools a reason, as the desktop's PageToolsProvider does", () => {
    const sheet = rt.tracker.tools().find((t) => t.name === "sheet_read")!;
    expect((sheet.inputSchema.properties as Record<string, unknown>).reason).toBeTruthy();
  });

  it("opens a page with omega_open_page in this window's session", async () => {
    const res = await rt.call("omega_open_page", { kind: "inventory.sheet", reason: "look" }, paneCaller());
    expect(res.isError).toBe(false);
    const s = await omega.session();
    const sp = s.spaces.find((x) => x.id === s.activeSpace)!;
    expect(s.tabsById[sp.activeTab!].page.kind).toBe("inventory.sheet");
    const v = JSON.parse((res.content[0] as { text: string }).text);
    expect(v.activeTab).toBe(sp.activeTab);
    expect(v.createdTabs ?? [v.shownTab]).toContain(sp.activeTab);
    const bad = await rt.call("omega_open_page", { kind: "nope" }, paneCaller());
    expect(bad.isError).toBe(true);
    expect((bad.content[0] as { text: string }).text).toMatch(/^no page kind "nope"; kinds: /);
    const retired = await rt.call("omega_tab_pin", {}, paneCaller());
    expect(JSON.parse((retired.content[0] as { text: string }).text)).toMatchObject({ changed: false });
  });

  it("refuses what only the person may change", async () => {
    const res = await rt.call("omega_settings_set", { passwords: { agentAccess: "all" } }, paneCaller());
    expect(res.isError).toBe(true);
    const ok = await rt.call("omega_settings_set", { appearance: { theme: "dark" }, reason: "dark" }, paneCaller());
    expect(ok.isError).toBe(false);
    expect((await omega.settings.get()).appearance.theme).toBe("dark");
  });
});
