// Workbook files in a browser: the save/open pickers where the browser has them, a download or a
// file input where it doesn't, and a cancelled picker is quiet.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../omega", () => ({ omega: { isDesktop: false } }));

const { pickFile, saveFile } = await import("./files");

type G = Record<string, unknown>;
const g = globalThis as unknown as G;
const abort = () => Object.assign(new Error("The user aborted a request."), { name: "AbortError" });

afterEach(() => {
  delete g.showSaveFilePicker;
  delete g.showOpenFilePicker;
  vi.doUnmock("../../../omega");
  vi.doUnmock("../../../omega/platform");
  vi.doUnmock("@tauri-apps/plugin-dialog");
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("saving", () => {
  it("writes through the save picker, under the name the person chose", async () => {
    const written: Blob[] = [];
    const close = vi.fn(async () => {});
    g.showSaveFilePicker = vi.fn(async () => ({ name: "Inventory final.xlsx", createWritable: async () => ({ write: async (b: Blob) => void written.push(b), close }) }));
    expect(await saveFile("Inventory 2026-11-17.xlsx", new Uint8Array([1, 2, 3]))).toBe("Inventory final.xlsx");
    expect(g.showSaveFilePicker).toHaveBeenCalledWith(
      expect.objectContaining({ suggestedName: "Inventory 2026-11-17.xlsx", types: [{ description: "XLSX", accept: { "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"] } }] }),
    );
    expect(written[0].size).toBe(3);
    expect(close).toHaveBeenCalled();
  });

  it("a cancelled save picker saves nothing and says nothing", async () => {
    g.showSaveFilePicker = vi.fn(async () => Promise.reject(abort()));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click");
    expect(await saveFile("a.csv", new Uint8Array())).toBeNull();
    expect(click).not.toHaveBeenCalled();
  });

  it("downloads where there is no picker, or it is refused", async () => {
    URL.createObjectURL ??= () => "blob:x";
    URL.revokeObjectURL ??= () => {};
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    expect(await saveFile("a.csv", new Uint8Array([1]))).toBe("a.csv");
    g.showSaveFilePicker = vi.fn(async () => Promise.reject(Object.assign(new Error("no gesture"), { name: "SecurityError" })));
    expect(await saveFile("b.xlsx", new Uint8Array([1]))).toBe("b.xlsx");
    expect(names).toEqual(["a.csv", "b.xlsx"]);
  });
});

describe("opening", () => {
  it("reads the file the open picker returns", async () => {
    g.showOpenFilePicker = vi.fn(async () => [{ name: "counts.csv", getFile: async () => new File(["Part,Qty\n"], "counts.csv") }]);
    const f = await pickFile(["xlsx", "csv"]);
    expect(f?.name).toBe("counts.csv");
    expect(new TextDecoder().decode(f!.bytes)).toBe("Part,Qty\n");
    const types = vi.mocked(g.showOpenFilePicker as (o: { types: unknown }) => unknown).mock.calls[0][0].types;
    expect(types).toEqual([{ description: "Spreadsheets", accept: { "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"], "text/csv": [".csv"] } }]);
  });

  it("a cancelled open picker is null, with no file input", async () => {
    g.showOpenFilePicker = vi.fn(async () => Promise.reject(abort()));
    const click = vi.spyOn(HTMLInputElement.prototype, "click");
    expect(await pickFile(["csv"])).toBeNull();
    expect(click).not.toHaveBeenCalled();
  });

  it("falls back to a file input", async () => {
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) {
      expect(this.accept).toBe(".csv");
      this.dispatchEvent(new Event("cancel"));
    });
    expect(await pickFile(["csv"])).toBeNull();
  });

  it("a Tauri mobile app reads in-memory files and downloads without desktop path dialogs", async () => {
    vi.resetModules();
    const open = vi.fn(async () => "/tmp/mobile.csv");
    const save = vi.fn(async () => "/tmp/mobile.csv");
    vi.doMock("../../../omega", () => ({ omega: { isDesktop: true, readFile: vi.fn(), writeFile: vi.fn() } }));
    vi.doMock("../../../omega/platform", async () => {
      const actual = await vi.importActual<typeof import("../../../omega/platform")>("../../../omega/platform");
      return { ...actual, isMobileApp: true, caps: { ...actual.caps, nativePaths: false } };
    });
    vi.doMock("@tauri-apps/plugin-dialog", () => ({ open, save }));
    const mobile = await import("./files");
    const source = new File(["Part,Qty\n"], "mobile.csv");
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) {
      Object.defineProperty(this, "files", { value: [source], configurable: true });
      this.dispatchEvent(new Event("change"));
    });
    URL.createObjectURL ??= () => "blob:mobile";
    URL.revokeObjectURL ??= () => {};
    const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const picked = await mobile.pickFile(["csv"]);
    expect(picked?.name).toBe("mobile.csv");
    expect(new TextDecoder().decode(picked!.bytes)).toBe("Part,Qty\n");
    expect(await mobile.saveFile("export.csv", new Uint8Array([1, 2]))).toBe("export.csv");
    expect(download).toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
});
