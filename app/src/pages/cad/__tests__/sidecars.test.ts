// A .gltf with separate files opens from picked files, a folder or a drop (browser), or a folder on
// disk (desktop), through one resolver; a file that isn't there is named, not guessed.
// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadModel } from "../loaders";
import { dropped, fileResolver, fromFileList, locate, MissingFiles, normalizeRel, pathResolver, primaryModel, recording, storedResolver, type PickedFile } from "../sidecars";

// three's FileLoader reports progress with ProgressEvent, which Node lacks.
(globalThis as { ProgressEvent?: unknown }).ProgressEvent ??= class extends Event {
  constructor(type: string, init: object = {}) {
    super(type);
    Object.assign(this, init);
  }
};

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../__fixtures__/${name}`, import.meta.url)));
const file = (name: string, bytes: Uint8Array | string = "x") => new File([bytes as BlobPart], name);
const picked = (path: string, bytes?: Uint8Array | string): PickedFile => ({ path, file: file(path.split("/").pop()!, bytes) });
const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe("relative paths", () => {
  it("normalise slashes and dots", () => {
    expect(normalizeRel("./a\\b/../c.bin")).toBe("a/c.bin");
    expect(normalizeRel("/models//scene.bin")).toBe("models/scene.bin");
  });

  it("resolve next to the model, then by a unique name anywhere", async () => {
    const files = [picked("pack/models/scene.gltf"), picked("pack/models/scene.bin", "BIN"), picked("pack/tex/wood.png", "PNG"), picked("pack/a/dup.png"), picked("pack/b/dup.png")];
    const r = fileResolver(files, "pack/models/scene.gltf");
    expect(text(await r("scene.bin"))).toBe("BIN");
    expect(text(await r("./Scene.BIN"))).toBe("BIN");
    expect(text(await r("../tex/wood.png"))).toBe("PNG");
    expect(text(await r("textures/wood.png"))).toBe("PNG");
    await expect(r("dup.png")).rejects.toThrow(/wasn't among/);
    await expect(r("missing.bin")).rejects.toThrow(/wasn't among/);
  });

  it("desktop joins the model's folder with the file's own separators", async () => {
    const seen: string[] = [];
    const read = async (p: string) => (seen.push(p), new Uint8Array());
    await pathResolver("/Users/olga/models", read)("./tex/a.png");
    await pathResolver("C:\\models", read)("tex/a.png");
    expect(seen).toEqual(["/Users/olga/models/tex/a.png", "C:\\models\\tex\\a.png"]);
  });
});

describe("which file is the model", () => {
  it("a glTF first, then the shallowest", () => {
    expect(primaryModel([picked("x/scene.bin"), picked("x/old/part.stl"), picked("x/scene.gltf")])?.path).toBe("x/scene.gltf");
    expect(primaryModel([picked("x/deep/a.stl"), picked("x/b.stl")])?.path).toBe("x/b.stl");
    expect(primaryModel([picked("a.bin"), picked("b.png")])).toBeNull();
  });

  it("a model opened first is found again in its folder by name", () => {
    expect(locate([picked("root/x/scene.gltf"), picked("root/scene.gltf")], "scene.gltf")).toBe("root/scene.gltf");
    expect(locate([], "scene.gltf")).toBe("scene.gltf");
  });

  it("an input with webkitdirectory keeps the folder path", () => {
    const f = file("scene.bin");
    Object.defineProperty(f, "webkitRelativePath", { value: "pack/scene.bin" });
    expect(fromFileList([f, file("a.gltf")]).map((p) => p.path)).toEqual(["pack/scene.bin", "a.gltf"]);
  });
});

describe("drops", () => {
  it("walk a dropped folder", async () => {
    const entry = (fullPath: string) => ({ isFile: true, isDirectory: false, name: fullPath.split("/").pop(), fullPath, file: (ok: (f: File) => void) => ok(file(fullPath.split("/").pop()!)) });
    let read = false;
    const dir = {
      isFile: false,
      isDirectory: true,
      name: "pack",
      fullPath: "/pack",
      createReader: () => ({ readEntries: (ok: (e: unknown[]) => void) => ok(read ? [] : ((read = true), [entry("/pack/scene.gltf"), entry("/pack/scene.bin")])) }),
    };
    const dt = { items: [{ kind: "file", webkitGetAsEntry: () => dir }], files: [] } as unknown as DataTransfer;
    expect((await dropped(dt)).map((p) => p.path)).toEqual(["pack/scene.gltf", "pack/scene.bin"]);
  });

  it("plain files when entries aren't available", async () => {
    const dt = { items: [], files: [file("a.gltf"), file("a.bin")] } as unknown as DataTransfer;
    expect((await dropped(dt)).map((p) => p.path)).toEqual(["a.gltf", "a.bin"]);
  });
});

describe("loading a .gltf with a separate .bin", () => {
  const gltf = fixture("triangle.gltf");
  const bin = fixture("triangle.bin");

  it("names the missing file when none were given", async () => {
    const err = await loadModel(gltf, "triangle.gltf").catch((e) => e);
    expect(err).toBeInstanceOf(MissingFiles);
    expect(err.missing).toEqual(["triangle.bin"]);
    expect(err.message).not.toMatch(/desktop/i);
  });

  it("names the missing file when the given files don't have it", async () => {
    const err = await loadModel(gltf, "triangle.gltf", { resolve: fileResolver([picked("triangle.gltf", gltf)], "triangle.gltf") }).catch((e) => e);
    expect(err).toBeInstanceOf(MissingFiles);
    expect(err.missing).toEqual(["triangle.bin"]);
  });

  it("renders from the picked files, and reopens from what it kept", async () => {
    const files = [picked("triangle.gltf", gltf), picked("triangle.bin", bin)];
    const kept: Record<string, Uint8Array> = {};
    const m = await loadModel(gltf, "triangle.gltf", { resolve: recording(fileResolver(files, "triangle.gltf"), kept) });
    expect(m.stats).toEqual({ meshes: 1, triangles: 1 });
    expect(Object.keys(kept)).toEqual(["triangle.bin"]);
    const again = await loadModel(gltf, "triangle.gltf", { resolve: storedResolver(kept) });
    expect(again.stats.triangles).toBe(1);
  });
});
