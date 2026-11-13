// A page out of Docs: Markdown or HTML as a file download named after the title, or PDF by printing the server's
// print-ready HTML (format=pdf-html) from a hidden frame that is removed once printing is done.

import { docs } from "../../../data/store";
import type { Page } from "../../../data/types";

export type ExportFormat = "markdown" | "html" | "pdf";

const FILES = { markdown: { ext: "md", mime: "text/markdown;charset=utf-8" }, html: { ext: "html", mime: "text/html;charset=utf-8" } } as const;
const RENDER_MS = 20_000;
const PRINT_GRACE_MS = 60_000;

/** The title as a file name: no path or reserved characters, at most 120 characters. */
export function exportFileName(title: string, ext: string): string {
  const base = (title || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  return `${base || "Untitled"}.${ext}`;
}

const asText = (body: unknown) => (typeof body === "string" ? body : JSON.stringify(body ?? ""));

/** Save `blob` as `name` through a temporary <a download>. */
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), PRINT_GRACE_MS);
}

export async function exportPage(page: Pick<Page, "id" | "title">, format: ExportFormat): Promise<void> {
  if (format === "pdf") return printPdf(page.id);
  const body = await docs().exportPage(page.id, format);
  download(new Blob([asText(body)], { type: FILES[format].mime }), exportFileName(page.title, FILES[format].ext));
}

/** The browser's print dialog on the print-ready HTML (save as PDF there); scripts in it never run. */
export async function printPdf(pageId: string): Promise<void> {
  const html = asText(await docs().exportPage(pageId, "pdf-html"));
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0";
  await new Promise<void>((ok, fail) => {
    const t = setTimeout(() => (frame.remove(), fail(new Error("The PDF didn't render"))), RENDER_MS);
    frame.onload = () => (clearTimeout(t), ok());
    frame.srcdoc = html;
    document.body.append(frame);
  });
  const w = frame.contentWindow;
  const gone = () => frame.remove();
  w?.addEventListener("afterprint", gone, { once: true });
  setTimeout(gone, PRINT_GRACE_MS);
  w?.focus();
  w?.print();
}
