// The link card (hover or caret): title over URL, then Open, Copy, Use page title, Edit, Remove. Every action
// re-resolves its link from the document at click time (`resolve()`), never from what the card opened with (bug 6).
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Check, Copy, ExternalLink, LoaderCircle, Pencil, Type, Unlink } from "lucide-react";
import { tipProps, TipLayer } from "../ui/tips";
import type { LinkRange } from "./ranges";
import { displayHref, isBareLinkText, isPerViewerLink, linkLabel, pageRefOf } from "./url";

export type CardStatus = "copied" | "loading" | "no-title" | null;

export interface LinkCardProps {
  link: LinkRange;
  /** Waiting for its smart title. */
  pending: boolean;
  editable: boolean;
  /** The link as the document has it now (null once it is gone). */
  resolve(): LinkRange | null;
  onOpen(href: string): void;
  onEdit(link: LinkRange): void;
  onRemove(link: LinkRange): void;
  /** Re-fetch the page title and use it as the text (one undo step); resolves false when there is none. */
  onUseTitle(link: LinkRange): Promise<boolean>;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

/** The title line: the link's own text unless it is the URL or its automatic label. */
export function cardTitle(link: LinkRange, pending: boolean): string | null {
  if (pending) return null;
  const text = link.text.trim();
  if (text === "" || isBareLinkText(text, link.href) || text === link.href || text === linkLabel(link.href)) return null;
  return text;
}

const STATUS_TEXT: Record<Exclude<CardStatus, null>, string> = { copied: "Link copied", loading: "", "no-title": "No page title found" };

function useStatus() {
  const [status, setStatus] = useState<CardStatus>(null);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const flash = (next: CardStatus, ms: number) => {
    window.clearTimeout(timer.current);
    setStatus(next);
    if (next && ms > 0) timer.current = window.setTimeout(() => setStatus(null), ms);
  };
  return [status, flash] as const;
}

const keep = (e: MouseEvent) => e.preventDefault();

export function LinkCard(p: LinkCardProps) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [status, flash] = useStatus();
  const title = cardTitle(p.link, p.pending);
  const url = displayHref(p.link.href);
  const internal = pageRefOf(p.link.href) !== null || isPerViewerLink(p.link.href);
  const act = (fn: (l: LinkRange) => void) => () => {
    const now = p.resolve();
    if (now) fn(now);
  };
  const copy = act((l) => void copyText(l.href).then((ok) => ok && flash("copied", 1600)));
  const useTitle = act((l) => {
    flash("loading", 0);
    void p.onUseTitle(l).then((ok) => flash(ok ? null : "no-title", ok ? 0 : 2600));
  });
  return (
    <div ref={setRoot} className="os-fmt-card" onMouseDown={keep}>
      <button type="button" className="os-fmt-card-link" onClick={act((l) => p.onOpen(l.href))} title={p.link.href} aria-label={`Open ${title ?? p.link.href}`}>
        {p.pending ? <span className="os-fmt-card-title is-pending">Fetching title…</span> : title ? <span className="os-fmt-card-title">{title}</span> : null}
        <span className="os-fmt-card-url">
          <span className="os-fmt-card-host">{url.host}</span>
          {url.rest}
        </span>
      </button>
      <span className="os-fmt-card-status" role="status" aria-live="polite">{status ? STATUS_TEXT[status] : ""}</span>
      <div className="os-fmt-card-actions" role="group" aria-label="Link actions">
        <button type="button" className="os-ib" onClick={act((l) => p.onOpen(l.href))} {...tipProps("Open link")}>
          <ExternalLink size={16} strokeWidth={2} aria-hidden="true" />
        </button>
        <button type="button" className="os-ib" onClick={copy} {...tipProps(status === "copied" ? "Copied" : "Copy link")}>
          {status === "copied" ? <Check size={16} strokeWidth={2} aria-hidden="true" /> : <Copy size={16} strokeWidth={2} aria-hidden="true" />}
        </button>
        {p.editable && !internal ? (
          <button type="button" className="os-ib" onClick={useTitle} disabled={status === "loading" || p.pending} aria-busy={status === "loading" || undefined} {...tipProps("Use page title")}>
            {status === "loading" ? <LoaderCircle size={16} strokeWidth={2} aria-hidden="true" /> : <Type size={16} strokeWidth={2} aria-hidden="true" />}
          </button>
        ) : null}
        {p.editable ? (
          <>
            <button type="button" className="os-ib" onClick={act(p.onEdit)} {...tipProps("Edit link", "link")}>
              <Pencil size={16} strokeWidth={2} aria-hidden="true" />
            </button>
            <button type="button" className="os-ib" onClick={act(p.onRemove)} {...tipProps("Remove link")}>
              <Unlink size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          </>
        ) : null}
      </div>
      <TipLayer root={root} />
    </div>
  );
}
