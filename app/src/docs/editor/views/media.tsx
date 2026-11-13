// Block media: image, file, embed, link card. Editing chrome (resize handles, caption field) is registered by the
// lazy editor chunk in `mediaChrome`, so static paint never ships it; it renders only when editable.
import { Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type RefObject } from "react";
import { Download, ExternalLink, FileIcon, Globe, ImageOff } from "lucide-react";
import { useKit, type ViewProps } from "./kit";
import { useLookup } from "./cache";
import { rememberHeight, reservedHeight } from "./reserve";
import { EMBED_IFRAME, parseEmbed } from "../embeds";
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

export function ImageView({ attrs, selected, update, getPos }: P<"image">) {
  const { Wrapper, services, editable, live } = useKit();
  const frame = useRef<HTMLDivElement>(null);
  const url = services.fileUrl?.({ attachmentId: attrs.attachmentId, blobId: attrs.blobId, src: httpsOnly(attrs.src) }) ?? null;
  const [broken, setBroken] = useState(false);
  const [dragW, setDragW] = useState<number | null>(null);
  const [hover, setHover] = useState(false);
  const C = editable && update ? mediaChrome : null;
  const bleed = attrs.align === "wide" || attrs.align === "full";
  const w = (bleed ? null : (dragW ?? attrs.width)) ?? attrs.naturalWidth ?? undefined;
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
            width={attrs.naturalWidth ?? undefined}
            height={attrs.naturalHeight ?? undefined}
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={() => setBroken(true)}
          />
        ) : (
          <div className="os-image-missing" role="img" aria-label={attrs.alt || "Image unavailable"} style={attrs.naturalWidth && attrs.naturalHeight ? { aspectRatio: `${attrs.naturalWidth} / ${attrs.naturalHeight}` } : undefined}>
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
  const url = services.fileUrl?.({ attachmentId: attrs.attachmentId, blobId: attrs.blobId }, { download: true }) ?? null;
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

function useInView<T extends Element>(on: boolean): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!on || seen || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => document.visibilityState === "visible" && es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: "400px" });
    const again = () => {
      if (document.visibilityState !== "visible") return;
      io.unobserve(el);
      io.observe(el);
    };
    io.observe(el);
    document.addEventListener("visibilitychange", again);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", again);
    };
  }, [on, seen]);
  return [ref, seen];
}

/** The iframe ignores the pointer (page scroll, no focus theft) until it is clicked; a click elsewhere re-arms it. */
function useShield(frame: RefObject<HTMLDivElement | null>): [boolean, () => void] {
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (!active) return;
    const off = (e: PointerEvent) => {
      if (!frame.current?.contains(e.target as Node)) setActive(false);
    };
    window.addEventListener("pointerdown", off, true);
    return () => window.removeEventListener("pointerdown", off, true);
  }, [active, frame]);
  return [active, () => setActive(true)];
}

export function EmbedView({ attrs, selected, update }: P<"embed">) {
  const { Wrapper, live, services, editable } = useKit();
  const target = attrs.url ? parseEmbed(attrs.url) : null;
  const [ref, inView] = useInView<HTMLDivElement>(live && !!target);
  const [active, activate] = useShield(ref);
  const [dragH, setDragH] = useState<number | null>(null);
  const C = editable && update ? mediaChrome : null;
  const h = dragH ?? attrs.height;
  const ratio = target?.ratio ?? 9 / 16;
  const frameStyle = h ? { height: `${h}px` } : { paddingBottom: `${(ratio * 100).toFixed(3)}%` };
  const framed = !!target && inView;
  return (
    <Wrapper className={cls("os-embed", selected && "is-selected")} data-provider={attrs.provider ?? undefined} data-block-id={attrs.blockId ?? undefined}>
      <div className="os-embed-frame" style={frameStyle} ref={ref}>
        {framed ? (
          <iframe title={target.label} src={target.src} loading="lazy" {...EMBED_IFRAME} />
        ) : (
          <div className="os-embed-poster">{target ? target.label : "This embed is not supported"}</div>
        )}
        {framed && !active ? <div className="os-embed-shield" aria-hidden="true" onClick={activate} /> : null}
        {C?.EmbedHandle && selected && update ? (
          <Suspense fallback={null}>
            <C.EmbedHandle frame={ref} onPreview={setDragH} update={update} />
          </Suspense>
        ) : null}
      </div>
      {attrs.url ? (
        <div className="os-embed-foot">
          <span className="os-embed-label">{target?.label ?? "Embed"}</span>
          <a href={attrs.url} onClick={(e) => { e.preventDefault(); services.openLink?.(attrs.url!); }} draggable={false}>
            Open <ExternalLink size={12} aria-hidden="true" />
          </a>
        </div>
      ) : null}
    </Wrapper>
  );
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
  const image = failed ? null : safeSrc(p?.image);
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
            <Favicon src={safeSrc(p?.favicon)} />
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
