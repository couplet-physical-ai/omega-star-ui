// The window's half of the MCP coverage check (docs/agents.md › Coverage; the Rust half is
// crates/omega-mcp/tests/coverage.rs). A capability a person gets in the UI must map to a tool in
// docs/mcp-coverage.json: palette commands, keyboard commands, Settings sections, page kinds,
// settings keys and the session ops the UI calls. Adding one without a tool fails here.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import coverage from "../../docs/mcp-coverage.json";
import { DEFAULT_SETTINGS } from "./omega/settings";
import { pageTools } from "./pages/tools";

const SRC = __dirname;
const src = (rel: string) => readFileSync(resolve(SRC, rel), "utf8");

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

const pageToolNames = new Set(pageTools.map((t) => t.name));
const tauriTools = new Set(Object.values(coverage.tauriCommands as Record<string, string>).filter((v) => !v.includes(": ")));
const capabilityTools = new Set((coverage.capabilities as { tools: string[] }[]).flatMap((c) => c.tools));
/** A tool the map knows (the Rust test checks that each of these exists). */
const known = (t: string) => capabilityTools.has(t);

/** Palette ids in a source file, up to their first template part: `cmd:split:${t.id}` → cmd:split. */
function paletteIds(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\bid: ["`]([a-z]+:[^"`]*)["`]/g)) {
    const id = m[1].split("${")[0].replace(/:$/, "");
    out.add(id);
  }
  return [...out];
}

describe("MCP coverage", () => {
  it("maps every palette command to a tool", () => {
    const ids = [...paletteIds(src("shell/App.tsx")), ...paletteIds(src("shell/Palette.tsx"))];
    // Search is pages, records, a few commands and the other apps (no addresses, spaces or pins).
    expect(ids.length).toBeGreaterThan(10);
    for (const gone of ["space", "web:url", "web:search", "cmd:pin", "cmd:layout", "cmd:new-easel"]) expect(ids).not.toContain(gone);
    const map = coverage.paletteCommands as Record<string, string>;
    for (const id of ids) {
      expect(map[id], `palette command ${id}: add it to docs/mcp-coverage.json › paletteCommands with its tool`).toBeTypeOf("string");
      expect(known(map[id]), `${id} → ${map[id]}`).toBe(true);
    }
  });

  it("lets omega_command_run run every keyboard command", () => {
    // ExtCommands are listed by omega_commands and run by omega_command_run (shell/settings/uiBridge.tsx).
    const ui = src("shell/settings/uiBridge.tsx");
    expect(ui).toContain("extensions.commands.find");
    expect(coverage.paletteCommands.ext).toBe("omega_command_run");
    const ids = files(resolve(SRC, "shell")).flatMap((f) => [...readFileSync(f, "utf8").matchAll(/registerCommand\(\{\s*id: "([^"]+)"/g)].map((m) => m[1]));
    expect(ids).toContain("agent.pane");
  });

  it("maps every Settings section to tools", () => {
    const ids = [...src("shell/settings/index.ts").matchAll(/registerSettingsSection\(\{\s*id: "([^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(8);
    const map = coverage.settingsSections as Record<string, string[]>;
    for (const id of ids) {
      expect(map[id], `Settings › ${id}: add it to docs/mcp-coverage.json › settingsSections`).toBeInstanceOf(Array);
      for (const t of map[id]) expect(known(t), `${id} → ${t}`).toBe(true);
    }
  });

  it("gives every page kind tools of its own", () => {
    const kinds = [...src("pages/registry.ts").matchAll(/^\s+"?([a-z.]+)"?: \(\) => (?:import|docsView)\(/gm)].map((m) => m[1]);
    expect(kinds.length).toBeGreaterThan(15);
    const map = coverage.pageKinds as Record<string, string[]>;
    for (const kind of kinds) {
      const tools = map[kind];
      expect(tools, `page kind ${kind}: add page tools for it (pages/<kind>/tools.ts) and list them in pageKinds`).toBeInstanceOf(Array);
      for (const t of tools) {
        if (!pageToolNames.has(t)) continue; // a Rust tool (checked there)
        expect(pageTools.find((x) => x.name === t)!.kinds, `${t} says it works on ${kind}`).toContain(kind);
      }
      expect(tools.some((t) => pageToolNames.has(t)), `${kind} has no page tool`).toBe(true);
    }
  });

  it("finds every settings key in the Rust schema omega_settings_set takes", () => {
    const rust = readFileSync(resolve(SRC, "../../crates/omega-core/src/settings.rs"), "utf8");
    const schema = rust.slice(rust.indexOf("pub fn patch_schema()"), rust.indexOf("/// Why a patch was refused."));
    const leaves: string[] = [];
    const walk = (v: unknown, path: string[]) => {
      if (v && typeof v === "object" && !Array.isArray(v)) for (const [k, x] of Object.entries(v)) walk(x, [...path, k]);
      else leaves.push(path.join("."));
    };
    const { version: _v, secrets: _s, ...rest } = DEFAULT_SETTINGS as unknown as Record<string, unknown>;
    walk(rest, []);
    for (const leaf of leaves) {
      if (leaf === "omegastar.clientId" || leaf.startsWith("omegastar.account")) continue; // the sign-in's own record
      const key = leaf.split(".").pop()!;
      expect(schema.includes(`"${key}":`), `settings.${leaf} isn't in patch_schema() (omega_settings_set can't change it)`).toBe(true);
    }
  });

  it("maps every session op the UI calls to a tool", () => {
    const ops = new Set<string>();
    for (const f of [...files(resolve(SRC, "shell")), ...files(resolve(SRC, "pages"))])
      for (const m of readFileSync(f, "utf8").matchAll(/(?:actions\.call|omega\.call|[^\w.]call)\("([a-z_]+)"/g)) ops.add(m[1]);
    expect(ops.has("tab_open")).toBe(true);
    const map = coverage.tauriCommands as Record<string, string>;
    for (const op of ops) {
      expect(map[op], `the UI calls ${op}: list it in tauriCommands`).toBeTypeOf("string");
      if (!map[op].includes(": ")) expect(tauriTools.has(map[op])).toBe(true);
    }
  });
});
