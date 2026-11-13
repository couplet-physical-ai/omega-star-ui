// The embed allow-list: which URLs become an `embed` block, and the exact iframe URL each one gets.
import type { EmbedProvider } from "../schema/types";

export interface EmbedTarget {
  provider: EmbedProvider;
  /** The iframe src (always https, on the provider's own embed host). */
  src: string;
  /** The canonical https page URL to store in `embed.url` (an `omegastar://` canvas link becomes its web page). */
  href: string;
  /** Height / width of the default frame. */
  ratio: number;
  label: string;
}

export interface EmbedProviderInfo {
  id: EmbedProvider;
  label: string;
}

export const EMBED_PROVIDERS: EmbedProviderInfo[] = [
  { id: "youtube", label: "YouTube" },
  { id: "loom", label: "Loom" },
  { id: "gdrive", label: "Google Drive" },
  { id: "gdocs", label: "Google Docs" },
  { id: "gsheets", label: "Google Sheets" },
  { id: "gslides", label: "Google Slides" },
  { id: "figma", label: "Figma" },
  { id: "canvas", label: "Omega Star canvas" },
];

export const embedProvider = (id: string | null | undefined): EmbedProviderInfo | undefined => EMBED_PROVIDERS.find((p) => p.id === id);


const ID = /^[A-Za-z0-9_-]{6,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CANVAS_DEEP = /^omegastar:\/\/canvas\/([0-9a-f-]{36})\/?(?:[?#].*)?$/i;
const CANVAS_HOST = "omegastar.exowatt.com";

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

/** `t=90`, `t=90s`, `t=1m30s`, `t=1h2m3s` → seconds. */
export function youtubeStart(raw: string | null): number {
  if (!raw) return 0;
  if (/^\d+s?$/.test(raw)) return Number.parseInt(raw, 10);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(raw);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
}

function youtubeId(u: URL): string | null {
  const h = host(u);
  const s = seg(u);
  if (h === "youtu.be") return s[0] ?? null;
  if (h !== "youtube.com" && h !== "m.youtube.com" && h !== "youtube-nocookie.com") return null;
  if (s[0] === "watch") return u.searchParams.get("v");
  return s[0] === "embed" || s[0] === "shorts" || s[0] === "live" || s[0] === "v" ? (s[1] ?? null) : null;
}

function youtube(u: URL): EmbedTarget | null {
  const id = youtubeId(u);
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  const t = youtubeStart(u.searchParams.get("t") ?? u.searchParams.get("start"));
  const start = t > 0 ? `?start=${t}` : "";
  return { provider: "youtube", src: `https://www.youtube-nocookie.com/embed/${id}${start}`, href: u.href, ratio: 9 / 16, label: "YouTube" };
}

function loom(u: URL): EmbedTarget | null {
  const s = seg(u);
  if (host(u) !== "loom.com" || (s[0] !== "share" && s[0] !== "embed") || !s[1] || !/^[0-9a-f]{16,64}$/i.test(s[1])) return null;
  return { provider: "loom", src: `https://www.loom.com/embed/${s[1]}`, href: u.href, ratio: 9 / 16, label: "Loom" };
}

const GOOGLE: Record<string, { provider: EmbedProvider; tail: string; ratio: number; label: string }> = {
  document: { provider: "gdocs", tail: "preview", ratio: 1.3, label: "Google Docs" },
  spreadsheets: { provider: "gsheets", tail: "preview", ratio: 0.75, label: "Google Sheets" },
  presentation: { provider: "gslides", tail: "embed", ratio: 9 / 16 + 0.03, label: "Google Slides" },
};

function drive(u: URL): EmbedTarget | null {
  const s = seg(u);
  const fileId = s[0] === "file" && s[1] === "d" ? s[2] : s[0] === "open" ? u.searchParams.get("id") : null;
  if (fileId && ID.test(fileId)) {
    return { provider: "gdrive", src: `https://drive.google.com/file/d/${fileId}/preview`, href: u.href, ratio: 9 / 16, label: "Google Drive" };
  }
  const folder = s[0] === "drive" && s[s.length - 2] === "folders" ? s[s.length - 1] : null;
  if (!folder || !ID.test(folder)) return null;
  return { provider: "gdrive", src: `https://drive.google.com/embeddedfolderview?id=${folder}#list`, href: u.href, ratio: 0.6, label: "Google Drive" };
}

function google(u: URL): EmbedTarget | null {
  const h = host(u);
  if (h === "drive.google.com") return drive(u);
  const s = seg(u);
  if (s[1] === "u" && /^\d+$/.test(s[2] ?? "")) s.splice(1, 2);
  const kind = GOOGLE[s[0] ?? ""];
  if (h !== "docs.google.com" || !kind || s[1] !== "d" || !s[2] || !ID.test(s[2])) return null;
  return { provider: kind.provider, src: `https://docs.google.com/${s[0]}/d/${s[2]}/${kind.tail}`, href: u.href, ratio: kind.ratio, label: kind.label };
}

function figma(u: URL): EmbedTarget | null {
  const s = seg(u);
  if (host(u) !== "figma.com" || !["file", "design", "proto", "board", "slides"].includes(s[0] ?? "") || !s[1] || !ID.test(s[1])) return null;
  const clean = `https://www.figma.com/${s.join("/")}${u.search}`;
  return { provider: "figma", src: `https://www.figma.com/embed?embed_host=omegastar&url=${encodeURIComponent(clean)}`, href: u.href, ratio: 9 / 16, label: "Figma" };
}

function canvasTarget(id: string): EmbedTarget {
  const page = `https://${CANVAS_HOST}/c/${id.toLowerCase()}`;
  return { provider: "canvas", src: page, href: page, ratio: 9 / 16, label: "Omega Star canvas" };
}

function canvas(u: URL): EmbedTarget | null {
  const s = seg(u);
  const id = s[0] === "c" ? s[1] : s[0] === "app" && s[1] === "c" ? s[2] : null;
  return host(u) === CANVAS_HOST && id && UUID.test(id) && s.length === (s[0] === "c" ? 2 : 3) ? canvasTarget(id) : null;
}

const PARSERS = [youtube, loom, google, figma, canvas];

/** The embed for an allow-listed URL, or null (then it stays a link or a link card). */
export function parseEmbed(url: string): EmbedTarget | null {
  const raw = url.trim();
  const deep = CANVAS_DEEP.exec(raw);
  if (deep && UUID.test(deep[1])) return canvasTarget(deep[1]);
  const u = parse(raw);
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
  allow: "autoplay; fullscreen; picture-in-picture; encrypted-media; clipboard-write",
  referrerPolicy: "strict-origin-when-cross-origin" as const,
};

/** Sent to an embed's frame (Enter on a selected embed) to load it; views need no editor. */
export const EMBED_PLAY = "os-embed-play";

/** The src once a reader has clicked to load it: video players start playing (the click is the gesture). */
export function playSrc(t: EmbedTarget): string {
  if (t.provider !== "youtube" && t.provider !== "loom") return t.src;
  const u = new URL(t.src);
  u.searchParams.set("autoplay", "1");
  return u.toString();
}
