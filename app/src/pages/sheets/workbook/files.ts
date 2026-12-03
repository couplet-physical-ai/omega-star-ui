// Picking and saving files. In the desktop app: the native dialogs and omega.readFile/writeFile.
// In a browser: the File System Access pickers where there are (Chromium), else an
// <input type=file> and a download link. Cancelling any of them is quiet (null).

import { omega } from "../../../omega";
import { caps } from "../../../omega/platform";

export interface PickedFile {
  name: string;
  bytes: Uint8Array;
}

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

const MIME: Record<string, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xlsm: "application/vnd.ms-excel.sheet.macroEnabled.12",
  xls: "application/vnd.ms-excel",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  csv: "text/csv",
};
const mimeOf = (ext: string) => MIME[ext] ?? "application/octet-stream";

interface PickerType {
  description: string;
  accept: Record<string, string[]>;
}
interface FsHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(b: Blob): Promise<void>; close(): Promise<void> }>;
}
interface FsPickers {
  showOpenFilePicker?(o: { id?: string; multiple?: boolean; types?: PickerType[] }): Promise<FsHandle[]>;
  showSaveFilePicker?(o: { id?: string; suggestedName?: string; types?: PickerType[] }): Promise<FsHandle>;
}
const pickers = () => globalThis as unknown as FsPickers;

/** The person closed the picker: not an error. */
export const isCancel = (e: unknown) => (e as Error | null)?.name === "AbortError";

/** One picker type listing every extension (grouped by MIME, as the API wants). */
function pickerTypes(label: string, extensions: string[]): PickerType[] {
  const accept: Record<string, string[]> = {};
  for (const e of extensions) (accept[mimeOf(e)] ??= []).push("." + e);
  return [{ description: label, accept }];
}

/** A File System Access picker's result, null if cancelled, `undefined` if there is none or it was
 *  refused here (no user gesture, a sandbox), so the caller falls back. */
async function tryPicker<T>(run: (() => Promise<T>) | undefined): Promise<T | null | undefined> {
  if (!run) return undefined;
  try {
    return await run();
  } catch (e) {
    if (isCancel(e)) return null;
    return undefined;
  }
}

export async function pickFile(extensions: string[], label = "Spreadsheets"): Promise<PickedFile | null> {
  if (caps.nativePaths) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const path = await open({ multiple: false, directory: false, filters: [{ name: label, extensions }] });
    if (!path || Array.isArray(path)) return null;
    return { name: baseName(path), bytes: await omega.readFile(path) };
  }
  const p = pickers();
  const opts = { id: "omega-sheets", multiple: false, types: pickerTypes(label, extensions) };
  const handles = await tryPicker(p.showOpenFilePicker && (() => p.showOpenFilePicker!(opts)));
  if (handles === null) return null;
  if (handles?.[0]) {
    const f = await handles[0].getFile();
    return { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) };
  }
  return pickWithInput(extensions);
}

function pickWithInput(extensions: string[]): Promise<PickedFile | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = extensions.map((e) => "." + e).join(",");
    input.style.display = "none";
    document.body.appendChild(input);
    const done = (v: PickedFile | null) => {
      input.remove();
      resolve(v);
    };
    input.addEventListener("cancel", () => done(null));
    input.addEventListener("change", async () => {
      const f = input.files?.[0];
      if (!f) return done(null);
      done({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
    });
    input.click();
  });
}

/** Saves bytes under a suggested name. Returns where it went (a path, or the file's name), or null if cancelled. */
export async function saveFile(suggested: string, bytes: Uint8Array): Promise<string | null> {
  const ext = suggested.split(".").pop() ?? "";
  if (caps.nativePaths) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({ defaultPath: suggested, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!path) return null;
    await omega.writeFile(path, bytes);
    return path;
  }
  const blob = new Blob([bytes as BlobPart], { type: ext === "csv" ? "text/csv;charset=utf-8" : mimeOf(ext) });
  const p = pickers();
  const opts = { id: "omega-sheets", suggestedName: suggested, types: pickerTypes(ext.toUpperCase(), [ext]) };
  const handle = await tryPicker(p.showSaveFilePicker && (() => p.showSaveFilePicker!(opts)));
  if (handle === null) return null;
  if (handle) {
    const w = await handle.createWritable();
    await w.write(blob);
    await w.close();
    return handle.name;
  }
  downloadBlob(blob, suggested);
  return suggested;
}

/** A browser download of `blob` as `name`; the browser decides where it goes. */
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A file name from a title: keeps letters, digits, spaces, dots, dashes. */
export const safeFileName = (s: string) => s.replace(/[^\w .-]+/g, "").trim() || "workbook";
