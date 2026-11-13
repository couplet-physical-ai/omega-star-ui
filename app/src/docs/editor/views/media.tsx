// Block media: image, file, embed, link card.
import { useEffect, useRef, useState } from "react";
import { Download, ExternalLink, FileIcon, Globe, ImageOff } from "lucide-react";
import { useKit, type ViewProps } from "./kit";
import { useLookup } from "./cache";
import { EMBED_IFRAME, parseEmbed } from "../embeds";
import type { NodeAttrsMap } from "../../schema/types";

type P<K extends keyof NodeAttrsMap> = ViewProps<NodeAttrsMap[K]>;
const cls = (...xs: (string | false | undefined | null)[]) => xs.filter(Boolean).join(" ");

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

export function ImageView({ attrs, selected }: P<"image">) {
  const { Wrapper, services } = useKit();
  const url = services.fileUrl?.({ attachmentId: attrs.attachmentId, blobId: attrs.blobId, src: attrs.src }) ?? null;
  const [broken, setBroken] = useState(false);
  const w = attrs.width ?? attrs.naturalWidth ?? undefined;
  return (
    <Wrapper as="figure" className={cls("os-image", selected && "is-selected")} data-align={attrs.align} data-block-id={attrs.blockId ?? undefined}>
      <div className="os-image-frame" style={w ? { width: `${w}px` } : undefined}>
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
      </div>
      {attrs.caption ? <figcaption>{attrs.caption}</figcaption> : null}
    </Wrapper>
  );
}

export function FileView({ attrs, selected }: P<"file">) {
  const { Wrapper, services } = useKit();
  const url = services.fileUrl?.({ attachmentId: attrs.attachmentId, blobId: attrs.blobId }, { download: true }) ?? null;
  const meta = [attrs.mime?.split("/").pop()?.toUpperCase(), formatBytes(attrs.size)].filter(Boolean).join(" · ");
  return (
    <Wrapper className={cls("os-file", selected && "is-selected")} data-block-id={attrs.blockId ?? undefined}>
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

function useInView<T extends Element>(on: boolean): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!on || seen || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [on, seen]);
  return [ref, seen];
}

export function EmbedView({ attrs, selected }: P<"embed">) {
  const { Wrapper, live, services } = useKit();
  const target = attrs.url ? parseEmbed(attrs.url) : null;
  const [ref, inView] = useInView<HTMLDivElement>(live && !!target);
  const ratio = target?.ratio ?? 9 / 16;
  const frameStyle = attrs.height ? { height: `${attrs.height}px` } : { paddingBottom: `${(ratio * 100).toFixed(3)}%` };
  return (
    <Wrapper className={cls("os-embed", selected && "is-selected")} data-provider={attrs.provider ?? undefined} data-block-id={attrs.blockId ?? undefined}>
      <div className="os-embed-frame" style={frameStyle} ref={ref}>
        {target && inView ? (
          <iframe title={target.label} src={target.src} loading="lazy" {...EMBED_IFRAME} />
        ) : (
          <div className="os-embed-poster">{target ? target.label : "This embed is not supported"}</div>
        )}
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

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function LinkCardView({ attrs, selected }: P<"linkCard">) {
  const { Wrapper, services } = useKit();
  const url = attrs.url;
  const key = url && services.unfurl ? `unfurl:${url}` : null;
  const entry = useLookup(key, key ? () => services.unfurl!(url!) : null);
  const p = entry?.state === "done" ? entry.value : null;
  const site = p?.site || (url ? hostOf(url) : "");
  const open = (e: React.MouseEvent) => {
    e.preventDefault();
    if (url) services.openLink?.(url);
  };
  return (
    <Wrapper className={cls("os-linkcard", selected && "is-selected", p?.image && "has-image")} data-block-id={attrs.blockId ?? undefined}>
      <a href={url ?? undefined} onClick={open} draggable={false} rel="noopener noreferrer nofollow" target="_blank">
        {p?.image ? (
          <span className="os-linkcard-thumb">
            <img src={p.image} alt="" loading="lazy" decoding="async" draggable={false} />
          </span>
        ) : null}
        <span className="os-linkcard-text">
          <span className="os-linkcard-site">
            {p?.favicon ? <img src={p.favicon} alt="" width={14} height={14} /> : <Globe size={14} aria-hidden="true" />}
            {site}
          </span>
          <span className="os-linkcard-title">{p?.title || url || "Link"}</span>
          {p?.description ? <span className="os-linkcard-desc">{p.description}</span> : null}
        </span>
      </a>
    </Wrapper>
  );
}
