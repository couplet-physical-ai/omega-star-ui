// Picking and saving files. In the desktop app: the native dialogs and omega.readFile/writeFile.
// In a browser: an <input type=file> and a download link.

import { omega } from "../../../omega";

export interface PickedFile {
  name: string;
  bytes: Uint8Array;
}

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

export async function pickFile(extensions: string[], label = "Spreadsheets"): Promise<PickedFile | null> {
  if (omega.isDesktop) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const path = await open({ multiple: false, directory: false, filters: [{ name: label, extensions }] });
    if (!path || Array.isArray(path)) return null;
    return { name: baseName(path), bytes: await omega.readFile(path) };
  }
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

const MIME: Record<string, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv;charset=utf-8",
};

/** Saves bytes under a suggested name. Returns where it went (a path, or the name downloaded), or null if cancelled. */
export async function saveFile(suggested: string, bytes: Uint8Array): Promise<string | null> {
  const ext = suggested.split(".").pop() ?? "";
  if (omega.isDesktop) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({ defaultPath: suggested, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!path) return null;
    await omega.writeFile(path, bytes);
    return path;
  }
  const blob = new Blob([bytes as BlobPart], { type: MIME[ext] ?? "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = suggested;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return suggested;
}

/** A file name from a title: keeps letters, digits, spaces, dots, dashes. */
export const safeFileName = (s: string) => s.replace(/[^\w .-]+/g, "").trim() || "workbook";
