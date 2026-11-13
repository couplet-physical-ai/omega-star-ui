// The embed allow-list: which URLs become an `embed` block, and the exact iframe URL each one gets.
import type { EmbedProvider } from "../schema/types";

export interface EmbedTarget {
  provider: EmbedProvider;
  /** The iframe src (always https, on the provider's own embed host). */
  src: string;
  /** Height / width of the default frame. */
  ratio: number;
  label: string;
}

const ID = /^[A-Za-z0-9_-]{6,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parse(url: string): URL | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password && (u.port === "" || u.port === "443") ? u : null;
  } catch {
    return null;
  }
}

const host = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, "");
const seg = (u: URL) => u.pathname.split("/").filter(Boolean);

function youtube(u: URL): EmbedTarget | null {
  const h = host(u);
  const s = seg(u);
  let id: string | null = null;
  if (h === "youtu.be") id = s[0] ?? null;
  else if (h === "youtube.com" || h === "m.youtube.com" || h === "youtube-nocookie.com") {
    if (s[0] === "watch") id = u.searchParams.get("v");
    else if (s[0] === "embed" || s[0] === "shorts" || s[0] === "live") id = s[1] ?? null;
  }
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  const t = Number.parseInt(u.searchParams.get("t") ?? u.searchParams.get("start") ?? "", 10);
  const start = Number.isFinite(t) && t > 0 ? `?start=${t}` : "";
  return { provider: "youtube", src: `https://www.youtube-nocookie.com/embed/${id}${start}`, ratio: 9 / 16, label: "YouTube" };
}

function loom(u: URL): EmbedTarget | null {
  const s = seg(u);
  if (host(u) !== "loom.com" || (s[0] !== "share" && s[0] !== "embed") || !s[1] || !/^[0-9a-f]{16,64}$/i.test(s[1])) return null;
  return { provider: "loom", src: `https://www.loom.com/embed/${s[1]}`, ratio: 9 / 16, label: "Loom" };
}

const GOOGLE: Record<string, { provider: EmbedProvider; tail: string; ratio: number; label: string }> = {
  document: { provider: "gdocs", tail: "preview", ratio: 1.3, label: "Google Docs" },
  spreadsheets: { provider: "gsheets", tail: "preview", ratio: 0.75, label: "Google Sheets" },
  presentation: { provider: "gslides", tail: "embed", ratio: 9 / 16 + 0.03, label: "Google Slides" },
};

function google(u: URL): EmbedTarget | null {
  const h = host(u);
  const s = seg(u);
  if (h === "drive.google.com" && s[0] === "file" && s[1] === "d" && s[2] && ID.test(s[2])) {
    return { provider: "gdrive", src: `https://drive.google.com/file/d/${s[2]}/preview`, ratio: 9 / 16, label: "Google Drive" };
  }
  const kind = GOOGLE[s[0] ?? ""];
  if (h !== "docs.google.com" || !kind || s[1] !== "d" || !s[2] || !ID.test(s[2])) return null;
  return { provider: kind.provider, src: `https://docs.google.com/${s[0]}/d/${s[2]}/${kind.tail}`, ratio: kind.ratio, label: kind.label };
}

function figma(u: URL): EmbedTarget | null {
  const s = seg(u);
  if (host(u) !== "figma.com" || !["file", "design", "proto", "board", "slides"].includes(s[0] ?? "") || !s[1] || !ID.test(s[1])) return null;
  const clean = `https://www.figma.com/${s.join("/")}${u.search}`;
  return { provider: "figma", src: `https://www.figma.com/embed?embed_host=omegastar&url=${encodeURIComponent(clean)}`, ratio: 9 / 16, label: "Figma" };
}

const CANVAS_HOSTS = new Set(["omegastar.exowatt.com"]);

function canvas(u: URL): EmbedTarget | null {
  const s = seg(u);
  const id = s[0] === "c" ? s[1] : s[0] === "app" && s[1] === "c" ? s[2] : null;
  if (!CANVAS_HOSTS.has(host(u)) || !id || !UUID.test(id)) return null;
  return { provider: "canvas", src: `https://omegastar.exowatt.com/c/${id.toLowerCase()}`, ratio: 9 / 16, label: "Omega Star canvas" };
}

const PARSERS = [youtube, loom, google, figma, canvas];

/** The embed for an allow-listed URL, or null (then it stays a link or a link card). */
export function parseEmbed(url: string): EmbedTarget | null {
  const u = parse(url.trim());
  if (!u) return null;
  for (const p of PARSERS) {
    const t = p(u);
    if (t) return t;
  }
  return null;
}

/** Iframe attributes for every embed: sandboxed, no referrer leak beyond the origin. */
export const EMBED_IFRAME = {
  sandbox: "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation allow-forms",
  allow: "fullscreen; picture-in-picture; encrypted-media; clipboard-write",
  referrerPolicy: "strict-origin-when-cross-origin" as const,
};
