// One broad test of the parts Omegastar must agree with: the canonical index + digest (the shared fixture), the
// deterministic pack read back with an independent zip reader, manifest rules, shared ranges and CSS scoping.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildIndex, MANIFEST_FILE } from "../src/bundle";
import { validateManifest } from "../src/manifest";
import { BASE_SPACE_IDS, SPACE_ICONS } from "../src/spaces";
import { packProject, validateProject, unscopedSelectors } from "../src/project";
import { satisfies, isValidRange } from "../src/semver";
import { checkSharedRanges, pluginShared } from "../src/shared";
import { parseArgs } from "../src/cli/args";
import { devLinks, remoteReport } from "../src/cli/commands";
import { localLinks, namesFor, scaffold } from "../../create-omegastar-plugin/src/index";

const fixture = JSON.parse(readFileSync(join(__dirname, "fixtures", "plugin-digest-fixture.json"), "utf8")) as {
  manifest: Record<string, unknown>;
  files: Record<string, string>;
  index: string;
  digest: string;
};
const fixtureFiles = Object.entries(fixture.files).map(([path, text]) => ({ path, bytes: new TextEncoder().encode(text) }));

/** Reads a zip's central directory and inflates every entry: an independent check of what pack wrote. */
function unzip(buf: Buffer): Map<string, Buffer> {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    const [method, csize, nameLen, extra, comment, local] = [10, 20, 28, 30, 32, 42].map((o, j) => (j === 1 || j === 5 ? buf.readUInt32LE(at + o) : buf.readUInt16LE(at + o)));
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + csize);
    out.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    at += 46 + nameLen + extra + comment;
  }
  return out;
}

function writeDist(extra: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "osp-plugin-test-"));
  const dist = join(root, "dist");
  mkdirSync(join(dist, "assets"), { recursive: true });
  const mf = { shared: Object.entries(pluginShared({ react: "^19.3.0", sdk: "^1.0.0", ui: "^1.0.0" })).map(([name, s]) => ({ name, ...s })), exposes: [{ path: "./Page" }] };
  const files: Record<string, string> = { ...fixture.files, "mf-manifest.json": JSON.stringify(mf), "index.html": "<!doctype html>", ...extra };
  for (const [p, text] of Object.entries(files)) writeFileSync(join(dist, p), text);
  const manifest = JSON.stringify(fixture.manifest, null, 2);
  writeFileSync(join(root, MANIFEST_FILE), manifest);
  writeFileSync(join(dist, MANIFEST_FILE), manifest);
  return root;
}

describe("bundle index and digest", () => {
  it("reproduces the shared server fixture byte for byte", () => {
    const built = buildIndex(fixture.manifest, fixtureFiles);
    expect(built.json).toBe(fixture.index);
    expect(built.digest).toBe(fixture.digest);
    expect(buildIndex(fixture.manifest, [...fixtureFiles].reverse()).digest).toBe(fixture.digest);
  });

  it("rejects what the server rejects", () => {
    expect(() => buildIndex(fixture.manifest, [{ path: "../x.js", bytes: new Uint8Array() }])).toThrow(/segment|match/);
    expect(() => buildIndex(fixture.manifest, [{ path: "index.html", bytes: new Uint8Array() }])).toThrow(/extension/);
    expect(() => buildIndex(fixture.manifest, [{ path: "a.JS", bytes: new Uint8Array() }])).toThrow(/extension/);
    expect(() => buildIndex(fixture.manifest, [fixtureFiles[0], fixtureFiles[0]])).toThrow(/twice/);
  });

  it("packs deterministically; the zip holds the manifest and every accepted file, and its digest recomputes", () => {
    const root = writeDist({ "assets/big.json": JSON.stringify({ pad: "x".repeat(200_000) }) });
    const report = validateProject(root);
    expect(report.errors).toEqual([]);
    expect(report.warnings.map((w) => w.message).join("\n")).toMatch(/index\.html/);
    const a = packProject(root);
    const b = packProject(root);
    expect(a.zipBytes.equals(b.zipBytes)).toBe(true);
    expect(a.zipPath).toBe(join(root, "dist", "exowatt.hello-1.0.0.zip"));
    const entries = unzip(readFileSync(a.zipPath));
    expect([...entries.keys()]).toEqual(["assets/big.json", "assets/page.css", "mf-manifest.json", MANIFEST_FILE, "remoteEntry.js"]);
    const files = [...entries].filter(([p]) => p !== MANIFEST_FILE).map(([path, bytes]) => ({ path, bytes: new Uint8Array(bytes) }));
    const again = buildIndex(JSON.parse(entries.get(MANIFEST_FILE)!.toString("utf8")), files);
    expect(again.digest).toBe(a.digest);
    expect(createHash("sha256").update(again.json).digest("hex")).toBe(a.digest);
  });
});

describe("manifest and build checks", () => {
  it("accepts the fixture manifest and names the JSON path of each problem", () => {
    expect(validateManifest(fixture.manifest).errors).toEqual([]);
    const bad = {
      ...fixture.manifest,
      id: "Hello",
      version: "1.0",
      remote: { name: "9bad", entry: "remoteEntry.js" },
      exposes: { "./Page": { kind: "page" }, "./W": { kind: "gadget" } },
      contributes: { pages: [{ id: "hello", title: "Hello", component: "./Nope" }], nav: [{ space: "procurement", page: "other", before: "a", after: "b" }] },
      apis: ["Bad Slug"],
    };
    const paths = validateManifest(bad).errors.map((e) => e.path);
    expect(paths).toEqual(["id", "version", "remote.name", "exposes../W.kind", "contributes.pages[0].component", "contributes.nav[0].page", "contributes.nav[0].label", "contributes.nav[0]", "apis[0]"]);
  });

  it("checks plugin spaces like the server: own id, words, icon, palette, a home page of its own", () => {
    const pages = [{ id: "home", title: "Overview", component: "./Page" }];
    const space = { id: "exotree", name: "ExoTree", purpose: "Every serial.", icon: "git-fork", color: "green", home: "home", after: "operations" };
    const ok = { ...fixture.manifest, contributes: { spaces: [space], pages, nav: [{ space: "exotree", page: "home", label: "Overview" }] } };
    expect(validateManifest(ok).errors).toEqual([]);
    const bad = { ...space, id: "procurement", name: "", icon: "unicorn", color: "teal", home: "nope", index: 1 };
    const paths = validateManifest({ ...ok, contributes: { spaces: [bad, { ...space, id: "Bad" }], pages } }).errors.map((e) => e.path);
    const at = "contributes.spaces[0].";
    expect(paths).toEqual([`${at}id`, `${at}name`, `${at}icon`, `${at}color`, `${at}home`, "contributes.spaces[0]", "contributes.spaces[1].id"]);
    expect(validateManifest(ok, { icons: ["box"] }).errors.map((e) => e.path)).toEqual([`${at}icon`]);
  });

  it("validate --remote asks the server: its icon list, and each apis/*.json through /platform/apis/validate", async () => {
    const root = writeDist();
    const m = { ...fixture.manifest, contributes: { spaces: [{ id: "lab", name: "Lab", purpose: "x", icon: "new-icon", color: "red", home: "hello" }], pages: [{ id: "hello", title: "Hello", component: "./Page" }] } };
    writeFileSync(join(root, MANIFEST_FILE), JSON.stringify(m));
    mkdirSync(join(root, "apis"));
    const spec = { schema: "omegastar-api/1", slug: "hello", rules: [{ id: "r" }], sequence: {}, tools: [{ name: "t" }] };
    writeFileSync(join(root, "apis", "hello.json"), JSON.stringify(spec));
    const calls: string[] = [];
    const json = async <T,>(method: string, path: string): Promise<T> => {
      calls.push(`${method} ${path}`);
      const out = path.endsWith(".json") ? { $defs: { SpaceIcon: { enum: ["new-icon"] } } } : { errors: [{ path: "collections", hint: "collections: required" }], warnings: [] };
      return out as T;
    };
    const r = await remoteReport(root, {}, { json: json as never });
    expect(calls).toEqual(["GET /platform/schemas/plugin-manifest.json", "POST /platform/apis/validate"]);
    expect(r.errors.filter((e) => e.path.startsWith("apis/") || e.path.includes("spaces"))).toEqual([
      { path: "apis/hello.json: collections", message: "collections: required" },
    ]);
  });

  it("keeps its copies of the catalog's space ids and icon names equal to the app's", () => {
    const catalog = (f: string) => JSON.parse(readFileSync(join(__dirname, "..", "..", "..", "catalog", f), "utf8"));
    expect(BASE_SPACE_IDS).toEqual(catalog("spaces.json").spaces.map((s: { id: string }) => s.id));
    expect(SPACE_ICONS).toEqual(catalog("icons.json").icons);
  });

  it("refuses non-integer numbers anywhere, so the digest has one canonical text", () => {
    const m = { ...fixture.manifest, settings: { ratio: { type: "number", default: 0.5 } } };
    expect(validateManifest(m).errors).toEqual([{ path: "settings.ratio.default", message: "use an integer or a string" }]);
  });

  it("checks shared ranges against the host versions and flags unscoped CSS", () => {
    const mf = { shared: [{ name: "react", singleton: true, requiredVersion: "^20.0.0" }, { name: "@exowatt/omegastar-sdk", singleton: true, requiredVersion: "^1.0.0" }] };
    expect(checkSharedRanges(mf).map((p) => p.message)).toEqual(["needs ^20.0.0, the host provides 19.3.1"]);
    const root = writeDist({ "assets/page.css": "body{margin:0}.exowatt_hello-x,h1{color:red}@media (x){.exowatt_hello-y{a:b}}@keyframes k{from{a:b}to{a:c}}" });
    expect(validateProject(root).warnings.find((w) => w.path === "assets/page.css")?.message).toMatch(/2 selector\(s\).*body \| h1/);
    expect(unscopedSelectors(".exowatt_hello-a .b, .exowatt_hello-c:hover{x:y}", "exowatt_hello")).toEqual([]);
  });

  it("matches ranges like node-semver", () => {
    const cases: [string, string, boolean][] = [
      ["19.3.1", "^19.3.0", true], ["20.0.0", "^19.3.0", false], ["1.0.0", "^1.0.0", true], ["0.5.0", ">=0.5.0", true],
      ["0.4.9", ">=0.5.0", false], ["0.2.5", "^0.2.1", true], ["0.3.0", "^0.2.1", false], ["1.2.9", "~1.2.3", true],
      ["1.3.0", "~1.2.3", false], ["2.1.0", "1.x || 2.1", true], ["1.5.0", "1.2.0 - 1.4", false], ["1.4.7", "1.2.0 - 1.4", true],
      ["1.0.0-beta.1", "^1.0.0", false], ["1.0.0-beta.2", ">=1.0.0-beta.1 <2", true], ["3.0.0", "*", true], ["1.2.3", ">1.2", false],
    ];
    for (const [v, r, want] of cases) expect([v, r, satisfies(v, r)]).toEqual([v, r, want]);
    expect(isValidRange("^1.0.0 || >=2 <3")).toBe(true);
    expect(isValidRange("not a range")).toBe(false);
  });

  it("parses CLI flags and builds the dev links", () => {
    expect(parseArgs(["publish", "--current", "--flight", "a@exowatt.com,b@exowatt.com", "--server=https://x.test"])).toEqual({
      cmd: "publish",
      flags: { current: true, flight: "a@exowatt.com,b@exowatt.com", server: "https://x.test" },
      rest: [],
    });
    expect(devLinks(5173, "https://omegastar.exowatt.com").desktop).toBe("omegastar://plugin-dev?url=http%3A%2F%2Flocalhost%3A5173%2Fomegastar-plugin.json");
  });
});

describe("create-omegastar-plugin", () => {
  it("scaffolds a project that passes validate, with names Omegastar accepts and local links on request", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "osp-create-")), "Hello World");
    const files = await scaffold(dir, { links: localLinks("/x/packages") });
    expect(files).toEqual(expect.arrayContaining([".npmrc", ".gitignore", "AGENTS.md", "apis/hello-world.json", "omegastar-plugin.json", "src/Page.tsx", "src/Page.test.tsx"]));
    expect(namesFor(dir)).toEqual({ id: "exowatt.hello-world", name: "Hello World", remote: "exowatt_hello_world", slug: "hello-world", pkg: "hello-world" });
    const report = validateProject(dir);
    expect(report.errors).toEqual([]);
    expect(report.warnings.map((w) => w.path)).toEqual(["dist"]);
    const all = files.map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
    expect(all).not.toMatch(/__OSP_[A-Z]+__/);
    expect(readFileSync(join(dir, ".npmrc"), "utf8")).toBe("@exowatt:registry=https://npm.dev.example.internal/\n");
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    expect(pkg.devDependencies["@exowatt/omegastar-sdk"]).toBe("file:/x/packages/omegastar-sdk");
    expect(pkg.peerDependencies["@exowatt/omegastar-sdk"]).toBe("^1.1.0");
    await expect(scaffold(dir)).rejects.toThrow(/not empty/);
    expect(() => namesFor(dir, { id: "Bad" })).toThrow(/plugin id/);
  });
});
