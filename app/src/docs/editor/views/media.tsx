// Block media: image, file, embed, link card. Editing chrome (resize handles, caption field) is registered by the
// lazy editor chunk in `mediaChrome`, so static paint never ships it; it renders only when editable.
import { Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type RefObject } from "react";
import { Download, ExternalLink, FileIcon, Globe, ImageOff, Play } from "lucide-react";
import { useKit, type ViewProps } from "./kit";
import { useLookup } from "./cache";
import { useFiles, useFileUrl } from "./files";
import { rememberHeight, reservedHeight } from "./reserve";
import { EMBED_PLAY, embedProvider, type EmbedProviderInfo } from "../embedInfo";
import type { EmbedTarget } from "../embeds";
import type { NodeAttrsMap } from "../../schema/types";

type P<K extends keyof NodeAttrsMap> = ViewProps<NodeAttrsMap[K]>;
type ImageAttrs = NodeAttrsMap["image"];
type EmbedAttrs = NodeAttrsMap["embed"];
const cls = (...xs: (string | false | undefined | null)[]) => xs.filter(Boolean).join(" ");

export interface ImageHandlesProps {
  attrs: ImageAttrs;
  frame: RefObject<HTMLDivElement | null>;
  onPreview(width: number | null): void;
  update(a: Partial<ImageAttrs>): void;
}
/** The caption slot when editable: the figcaption, or the in-place field while editing (editor chunk). */
export interface CaptionProps {
  attrs: ImageAttrs;
  update(a: Partial<ImageAttrs>): void;
}
export interface EmbedHandleProps {
  frame: RefObject<HTMLDivElement | null>;
  onPreview(height: number | null): void;
  update(a: Partial<EmbedAttrs>): void;
}

/** Filled by the editor chunk (impl/features/media); empty in static paint. */
export const mediaChrome: {
  ImageHandles?: ComponentType<ImageHandlesProps>;
  Caption?: ComponentType<CaptionProps>;
  EmbedHandle?: ComponentType<EmbedHandleProps>;
} = {};

/** Asks the editor overlay to open the viewer for the node at `pos` (DOM event, so views need no editor). */
export function requestView(el: Element, pos: number | undefined): void {
  if (pos !== undefined) el.dispatchEvent(new CustomEvent("os-media-view", { bubbles: true, detail: { pos } }));
}

/** Image and favicon sources we render: https, or same-origin paths (signed proxy URLs); never data:/http:/js. */
export function safeSrc(s: string | null | undefined): string | null {
  if (!s) return null;
  if (s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\")) return s;
  try {
    return new URL(s).protocol === "https:" ? s : null;
  } catch {
    return null;
  }
}

/** Pages load nothing from third parties: same-origin paths as they are, any other URL only through the host's
 * proxy (`fileUrl`, which must return an Omega Star URL or null). */
export function ownSrc(fileUrl: ((ref: { src: string }) => string | null) | undefined, s: string | null | undefined): string | null {
  const safe = safeSrc(s);
  if (!safe || safe.startsWith("/")) return safe;
  const proxied = safeSrc(fileUrl?.({ src: safe }));
  return proxied === safe ? null : proxied;
}

export function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

const httpsOnly = (s: string | null | undefined) => (s && /^https:\/\//i.test(s) ? s : null);

/** An image stored without its size takes the file's shape once, and the editor writes the size back (edit level). */
function sizeOnce(img: HTMLImageElement, update: (a: Partial<ImageAttrs>) => void) {
  if (img.naturalWidth > 0 && img.naturalHeight > 0) update({ naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight });
}

/** Sizes from the document reach a style only as positive integers (the server's `int()` is the same rule). */
const posInt = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);
const ratioOf = (a: ImageAttrs) => {
  const w = posInt(a.naturalWidth);
  const h = posInt(a.naturalHeight);
  return w && h ? { aspectRatio: `${w} / ${h}` } : undefined;
};

/** An external image the host has not proxied (yet): a still box of the stored size, the host name and the
 * original. It is replaced in place when `subscribeFiles` brings the URL; otherwise it is the final state. */
function ImagePending({ src, alt, ratio, open }: { src: string; alt: string | null; ratio?: { aspectRatio: string }; open(e: React.MouseEvent): void }) {
  return (
    <div className="os-image-missing is-pending" role="img" aria-label={alt || `Image from ${hostOf(src)}`} style={ratio}>
      <span className="os-image-host">{hostOf(src)}</span>
      <a href={src} onClick={open} rel="noopener noreferrer nofollow" target="_blank" draggable={false}>Open original</a>
    </div>
  );
}

export function ImageView({ attrs, selected, update, getPos }: P<"image">) {
  const { Wrapper, services, editable, live } = useKit();
  const frame = useRef<HTMLDivElement>(null);
  const src = httpsOnly(attrs.src);
  const raw = useFileUrl(services, { attachmentId: attrs.attachmentId, blobId: attrs.blobId, src });
  const url = raw && raw === attrs.src ? null : raw;
  const pending = !url && !!src && !attrs.attachmentId && !attrs.blobId;
  const [broken, setBroken] = useState(false);
  const [dragW, setDragW] = useState<number | null>(null);
  const [hover, setHover] = useState(false);
  const C = editable && update ? mediaChrome : null;
  const bleed = attrs.align === "wide" || attrs.align === "full";
  const w = (bleed ? null : (dragW ?? posInt(attrs.width))) ?? posInt(attrs.naturalWidth) ?? undefined;
  const view = (e: React.MouseEvent) => live && requestView(e.currentTarget, getPos?.());
  const caption = attrs.caption ? <figcaption>{attrs.caption}</figcaption> : null;
  return (
    <Wrapper as="figure" className={cls("os-image", selected && "is-selected")} data-align={attrs.align} data-block-id={attrs.blockId ?? undefined}>
      <div
        className="os-image-frame"
        ref={frame}
        style={w ? { width: `${w}px` } : undefined}
        onDoubleClick={editable ? view : undefined}
        onClick={live && !editable ? view : undefined}
        onPointerEnter={C ? () => setHover(true) : undefined}
        onPointerLeave={C ? () => setHover(false) : undefined}
      >
        {url && !broken ? (
          <img
            src={url}
            alt={attrs.alt}
            width={posInt(attrs.naturalWidth) ?? undefined}
            height={posInt(attrs.naturalHeight) ?? undefined}
            style={ratioOf(attrs)}
            loading="lazy"
            decoding="async"
            draggable={false}
            onLoad={editable && update && !attrs.naturalWidth ? (e) => sizeOnce(e.currentTarget, update) : undefined}
            onError={() => setBroken(true)}
          />
        ) : pending && !broken ? (
          <ImagePending src={src!} alt={attrs.alt} ratio={ratioOf(attrs)} open={(e) => (e.preventDefault(), services.openLink?.(src!))} />
        ) : (
          <div className="os-image-missing" role="img" aria-label={attrs.alt || "Image unavailable"} style={ratioOf(attrs)}>
            <ImageOff size={16} aria-hidden="true" />
            <span>Image unavailable</span>
          </div>
        )}
        {C?.ImageHandles && (selected || hover || dragW !== null) && update ? (
          <Suspense fallback={null}>
            <C.ImageHandles attrs={attrs} frame={frame} onPreview={setDragW} update={update} />
          </Suspense>
        ) : null}
      </div>
      {C?.Caption && update ? (
        <Suspense fallback={caption}>
          <C.Caption attrs={attrs} update={update} />
        </Suspense>
      ) : (
        caption
      )}
    </Wrapper>
  );
}

export function FileView({ attrs, selected, getPos }: P<"file">) {
  const { Wrapper, services, live, editable } = useKit();
  const url = useFileUrl(services, { attachmentId: attrs.attachmentId, blobId: attrs.blobId }, { download: true });
  const meta = [attrs.mime?.split("/").pop()?.toUpperCase(), formatBytes(attrs.size)].filter(Boolean).join(" · ");
  const view = (e: React.MouseEvent) => {
    if (live && !(e.target as Element).closest("a")) requestView(e.currentTarget, getPos?.());
  };
  return (
    <Wrapper className={cls("os-file", selected && "is-selected")} data-block-id={attrs.blockId ?? undefined} onDoubleClick={editable ? view : undefined} onClick={live && !editable ? view : undefined}>
      <span className="os-file-icon" aria-hidden="true"><FileIcon size={18} /></span>
      <span className="os-file-text">
        <span className="os-file-name">{attrs.name || "Untitled file"}</span>
        {meta ? <span className="os-file-meta">{meta}</span> : null}
      </span>
      {url ? (
        <a className="os-file-action" href={url} download={attrs.name || true} aria-label={`Download ${attrs.name}`} draggable={false}>
          <Download size={16} />
        </a>
      ) : null}
    </Wrapper>
  );
}

type Loaded = { state: "poster" } | { state: "loading" } | { state: "frame"; target: EmbedTarget } | { state: "refused" };

/** Click-to-load: nothing third-party loads with the page. The URL parser (embeds.ts) and the iframe come on click
 * or Enter, once; an URL the allow-list refuses shows a notice instead. */
function useLoaded(frame: RefObject<HTMLDivElement | null>, url: string | null): [Loaded, () => void] {
  const [st, setSt] = useState<Loaded>({ state: "poster" });
  const play = useRef(() => {});
  play.current = () => {
    if (st.state !== "poster" || !url) return;
    setSt({ state: "loading" });
    void import("../embeds").then((m) => {
      const target = m.parseEmbed(url);
      setSt(target ? { state: "frame", target } : { state: "refused" });
    });
  };
  useEffect(() => {
    const el = frame.current;
    const go = () => play.current();
    el?.addEventListener(EMBED_PLAY, go);
    return () => el?.removeEventListener(EMBED_PLAY, go);
  }, [frame]);
  return [st, () => play.current()];
}

type PosterProps = { info: EmbedProviderInfo | undefined; title: string | null; url: string | null; thumb?: string | null; onPlay(): void };

/** A player's poster fills the frame box (no shift when its thumbnail arrives): thumbnail, scrim, play, title. */
function EmbedPoster({ info, title, url, thumb, onPlay }: PosterProps) {
  const [broken, setBroken] = useState(false);
  if (!info || !url) return <div className="os-embed-poster"><span className="os-embed-poster-text">This embed is not supported</span></div>;
  const shown = thumb && !broken ? thumb : null;
  return (
    <div className={cls("os-embed-poster", shown && "has-thumb")}>
      {shown ? <img className="os-embed-thumb" src={shown} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBroken(true)} /> : null}
      <button type="button" className="os-embed-play" onClick={onPlay} aria-label={`Load ${info.label}${title ? `: ${title}` : ""}`}>
        <span className="os-embed-play-glyph" aria-hidden="true"><Play size={18} /></span>
        <span className="os-embed-poster-text">
          <b>{info.label}</b>
          <span>{title ?? hostOf(url)}</span>
        </span>
      </button>
    </div>
  );
}

/** Documents, sheets, designs: a compact row (glyph, title, host, Open, Load); Load opens the full frame. */
function EmbedRow({ info, title, url, onPlay, open }: PosterProps & { info: EmbedProviderInfo; url: string; open(e: React.MouseEvent): void }) {
  return (
    <div className="os-embed-row">
      <span className="os-embed-row-glyph" aria-hidden="true"><FileIcon size={18} /></span>
      <span className="os-embed-poster-text">
        <b>{title ?? info.label}</b>
        <span>{title ? `${info.label} · ${hostOf(url)}` : hostOf(url)}</span>
      </span>
      <a className="os-embed-row-open" href={url} onClick={open} draggable={false}>
        Open<ExternalLink size={12} aria-hidden="true" />
      </a>
      <button type="button" className="os-embed-play" onClick={onPlay} aria-label={`Load ${info.label}${title ? `: ${title}` : ""}`}>Load</button>
    </div>
  );
}

function useEmbedMeta(url: string | null, on: boolean) {
  const { services } = useKit();
  const key = url && on && services.unfurl ? `unfurl:${url}` : null;
  const meta = useLookup(key, key ? () => services.unfurl!(url!) : null);
  const value = meta?.state === "done" ? meta.value : null;
  const thumb = useFiles(services, () => ownSrc(services.fileUrl && ((r) => services.fileUrl!(r)), value?.image));
  return { title: value?.title || null, thumb };
}

function frameStyleOf(row: boolean, h: number | null | undefined, ratio: number) {
  if (row) return undefined;
  return h ? { height: `${h}px` } : { paddingBottom: `${(ratio * 100).toFixed(3)}%` };
}

export function EmbedView({ attrs, selected, update }: P<"embed">) {
  const { Wrapper, services, editable } = useKit();
  const info = embedProvider(attrs.provider);
  const ref = useRef<HTMLDivElement>(null);
  const [st, play] = useLoaded(ref, attrs.url);
  const { title, thumb } = useEmbedMeta(attrs.url, !!info);
  const [dragH, setDragH] = useState<number | null>(null);
  const C = editable && update ? mediaChrome : null;
  const row = !!info && !info.video && !!attrs.url && (st.state === "poster" || st.state === "loading");
  const ratio = st.state === "frame" ? st.target.ratio : (info?.ratio ?? 9 / 16);
  const open = (e: React.MouseEvent) => {
    e.preventDefault();
    services.openLink?.(attrs.url!);
  };
  return (
    <Wrapper className={cls("os-embed", row && "is-row", selected && "is-selected")} data-provider={attrs.provider ?? undefined} data-block-id={attrs.blockId ?? undefined}>
      <div className="os-embed-frame" style={frameStyleOf(row, dragH ?? attrs.height, ratio)} ref={ref}>
        {st.state === "frame" ? (
          <iframe title={st.target.label} src={embedSrc(st.target)} loading="lazy" {...EMBED_FRAME} />
        ) : st.state === "refused" ? (
          <EmbedPoster info={undefined} title={null} url={null} onPlay={play} />
        ) : row ? (
          <EmbedRow info={info!} title={title} url={attrs.url!} onPlay={play} open={open} />
        ) : (
          <EmbedPoster info={info} title={title} url={attrs.url} thumb={thumb} onPlay={play} />
        )}
        {C?.EmbedHandle && selected && update && !row ? (
          <Suspense fallback={null}>
            <C.EmbedHandle frame={ref} onPreview={setDragH} update={update} />
          </Suspense>
        ) : null}
      </div>
      {attrs.url && !row ? (
        <div className="os-embed-foot">
          <span className="os-embed-label">{info?.label ?? "Embed"}</span>
          <a href={attrs.url} onClick={open} draggable={false}>
            Open <ExternalLink size={12} aria-hidden="true" />
          </a>
        </div>
      ) : null}
    </Wrapper>
  );
}

/** Iframe attributes for every embed: sandboxed, no referrer leak beyond the origin (kept here: static-safe). */
const EMBED_FRAME = {
  sandbox: "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation allow-forms",
  allow: "autoplay; fullscreen; picture-in-picture; encrypted-media; clipboard-write",
  referrerPolicy: "strict-origin-when-cross-origin" as const,
};

/** Video players start playing once loaded: the reader's click is the gesture. */
function embedSrc(t: EmbedTarget): string {
  if (t.provider !== "youtube" && t.provider !== "loom") return t.src;
  const u = new URL(t.src);
  u.searchParams.set("autoplay", "1");
  return u.toString();
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export interface ImageSize {
  width: number;
  height: number;
}
export type CardVariant = "banner" | "thumb" | "text";

/** Tuesday's web-card rule: a banner needs a wide (≥ 1.6:1), real (≥ 400 px) image; under 48 px is an icon. */
export function cardVariant(hasImage: boolean, size: ImageSize | null): CardVariant {
  if (!hasImage) return "text";
  if (size === null) return "thumb";
  if (size.width < 48 || size.height < 48) return "text";
  return size.width >= 400 && size.width / size.height >= 1.6 ? "banner" : "thumb";
}

/** Width ÷ height of the banner box: og:image's 1.91 by default, clamped to 1.75–2.4. */
export const bannerRatio = (size: ImageSize | null): number => (size ? Math.min(2.4, Math.max(1.75, size.width / size.height)) : 1.91);

function Favicon({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <Globe size={14} aria-hidden="true" />;
  return (
    <span className="os-linkcard-favicon" aria-hidden="true">
      <img src={src} alt="" width={14} height={14} decoding="async" draggable={false} onError={() => setFailed(true)} />
    </span>
  );
}

function CardImage({ src, onSize, onFail }: { src: string; onSize(s: ImageSize): void; onFail(): void }) {
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onLoad={(e) => e.currentTarget.naturalWidth > 0 && onSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
      onError={onFail}
    />
  );
}

export function LinkCardView({ attrs, selected }: P<"linkCard">) {
  const { Wrapper, services, editable, live } = useKit();
  const url = attrs.url;
  const key = url && services.unfurl ? `unfurl:${url}` : null;
  const entry = useLookup(key, key ? () => services.unfurl!(url!) : null);
  const [failed, setFailed] = useState(false);
  const [natural, setNatural] = useState<ImageSize | null>(null);
  const card = useRef<HTMLAnchorElement>(null);
  const p = entry?.state === "done" ? entry.value : null;
  const loading = !!key && (!entry || entry.state === "pending");
  const domain = url ? hostOf(url) : "";
  const site = p?.site && p.site.toLowerCase() !== domain.toLowerCase() ? p.site : null;
  const own = (x: string | null | undefined) => ownSrc(services.fileUrl && ((r) => services.fileUrl!(r)), x);
  const [ownImage, ownFavicon] = useFiles(services, () => `${own(p?.image) ?? ""}\n${own(p?.favicon) ?? ""}`).split("\n");
  const image = failed ? null : ownImage || null;
  const size = p?.imageWidth && p.imageHeight ? { width: p.imageWidth, height: p.imageHeight } : natural;
  const variant = loading ? "loading" : cardVariant(!!image, size);
  const reserveKey = url ? `card:${url}` : "";
  useLayoutEffect(() => {
    if (live && variant !== "loading" && card.current) rememberHeight(reserveKey, card.current.offsetHeight);
  });
  const open = (e: React.MouseEvent) => {
    e.preventDefault();
    if (url && (!editable || e.metaKey || e.ctrlKey)) services.openLink?.(url);
  };
  const picture = image ? <CardImage src={image} onFail={() => setFailed(true)} onSize={(s) => setNatural((x) => x ?? s)} /> : null;
  const reserved = loading && reserveKey ? reservedHeight(reserveKey) : undefined;
  return (
    <Wrapper className={cls("os-linkcard", selected && "is-selected")} data-variant={variant} data-block-id={attrs.blockId ?? undefined}>
      <a ref={card} href={url ?? undefined} onClick={open} draggable={false} rel="noopener noreferrer nofollow" target="_blank" aria-busy={loading || undefined} style={reserved ? { minHeight: `${reserved}px` } : undefined}>
        {variant === "banner" ? <span className="os-linkcard-banner" style={{ paddingBottom: `${(100 / bannerRatio(size)).toFixed(3)}%` }}>{picture}</span> : null}
        {variant === "thumb" || variant === "loading" ? <span className="os-linkcard-thumb">{picture}</span> : null}
        <span className="os-linkcard-text">
          <span className="os-linkcard-site">
            <Favicon src={ownFavicon || null} />
            <span className="os-linkcard-domain">{site ? <><b>{site}</b> · {domain}</> : <b>{domain}</b>}</span>
          </span>
          <span className="os-linkcard-title">{p?.title || url || "Link"}</span>
          {p?.description ? <span className="os-linkcard-desc">{p.description}</span> : null}
          {loading ? <span className="os-linkcard-desc">Loading preview…</span> : null}
        </span>
      </a>
    </Wrapper>
  );
}
