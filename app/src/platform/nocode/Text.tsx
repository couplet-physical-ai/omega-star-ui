// os.markdown (CommonMark + GFM through micromark; raw HTML is escaped and unsafe link protocols dropped,
// micromark's defaults) and os.links (pages in this app, or https links to Exowatt apps) — CONTRACT §6.4.
import { useNavigate } from "@exowatt/omegastar-sdk";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { useMemo, type MouseEvent } from "react";
import { catalog } from "../../omega";
import { openOutside } from "../../shell/external";
import { useNodeProps, type SectionProps } from "./types";

export const renderMarkdown = (text: string): string => micromark(text, { extensions: [gfm()], htmlExtensions: [gfmHtml()] });

export function OsMarkdown(props: SectionProps) {
  const { text } = useNodeProps<{ text?: string }>(props);
  const html = useMemo(() => renderMarkdown(text ?? ""), [text]);
  return <div className="nc-markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}

export interface LinkSpec {
  title: string;
  page?: string;
  params?: Record<string, string>;
  url?: string;
}

const appOrigins = (): Set<string> => {
  const out = new Set<string>();
  for (const a of catalog.apps ?? []) {
    try {
      out.add(new URL(a.url).origin);
    } catch {
      /* a malformed catalog url allows nothing */
    }
  }
  return out;
};

/** Only catalog apps' origins and `https://*.exowatt.com` may be linked. */
export function allowedUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (appOrigins().has(u.origin)) return true;
  return u.protocol === "https:" && u.hostname.endsWith(".exowatt.com") && !u.username && !u.password;
}

function UrlLink({ l }: { l: LinkSpec & { url: string } }) {
  const open = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    openOutside(l.url);
  };
  return (
    <a className="nc-link" href={l.url} target="_blank" rel="noreferrer noopener" onClick={open}>
      {l.title}
      <span aria-hidden> ↗</span>
      <span className="sr-only"> (opens outside Omega Star)</span>
    </a>
  );
}

export function OsLinks(props: SectionProps) {
  const { links } = useNodeProps<{ links?: LinkSpec[] }>(props);
  const nav = useNavigate();
  const shown = (links ?? []).filter((l) => l.title && (l.page || (l.url && allowedUrl(l.url))));
  if (!shown.length) return null;
  return (
    <nav aria-label={props.node.title ?? "Links"} className="nc-links">
      <ul>
        {shown.map((l, i) => (
          <li key={`${l.title}-${i}`}>
            {l.page ? (
              <button type="button" className="nc-link" onClick={() => nav.open({ kind: l.page!, params: l.params })}>
                {l.title}
              </button>
            ) : (
              <UrlLink l={l as LinkSpec & { url: string }} />
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
