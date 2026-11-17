// Web "Open" for a stored file: PDFs, raster images, video and text open in a new browser tab; the
// rest download. The server sends every non-image as an attachment (and sandboxed), so the bytes are
// fetched same-origin and shown from a blob URL with a type that can't run script here.

const RASTER = /^image\/(png|jpeg|gif|webp|avif)$/;
const VIDEO = /^video\/(mp4|webm|ogg|quicktime)$/;
const TEXT = /^(text\/[\w.+-]+|application\/(json|x-ndjson|ndjson|xml|yaml|x-yaml|toml))$/;
const BY_EXT: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" };
const TEXT_EXT = /\.(txt|md|csv|tsv|log|json|jsonl|ndjson|yaml|yml|toml|xml)$/i;
const PLAIN = "text/plain;charset=utf-8";

/** The type to show a file as in a browser tab, or null when it should download instead. */
export function previewType(contentType: string | null | undefined, name?: string | null): string | null {
  const t = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (t === "application/pdf" || RASTER.test(t) || VIDEO.test(t)) return t;
  // Any text, HTML and SVG included, shows as plain text: a blob URL is this origin, so nothing may run.
  if (TEXT.test(t) || t === "image/svg+xml") return PLAIN;
  if (t && t !== "application/octet-stream") return null;
  const n = (name ?? "").toLowerCase();
  if (TEXT_EXT.test(n)) return PLAIN;
  return BY_EXT[n.split(".").pop() ?? ""] ?? null;
}

/** The same-origin content URL that streams the bytes instead of redirecting to storage. */
export const streamUrl = (href: string) => href + (href.includes("?") ? "&" : "?") + "stream=true";

const REVOKE_MS = 5 * 60_000;

/**
 * Opens the file in a new tab. The tab is opened now, inside the click (else popup blockers win), and
 * pointed at the bytes once fetched. Resolves false when the browser blocked the tab.
 */
export async function openBlobInTab(href: string, type: string): Promise<boolean> {
  const tab = window.open("", "_blank");
  if (!tab) return false;
  tab.opener = null;
  try {
    const r = await fetch(streamUrl(href), { credentials: "same-origin" });
    if (!r.ok) throw new Error(`the server answered ${r.status}`);
    const url = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type }));
    tab.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_MS);
    return true;
  } catch (e) {
    tab.close();
    throw e;
  }
}
