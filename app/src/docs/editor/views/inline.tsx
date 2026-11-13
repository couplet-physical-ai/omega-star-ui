// Inline atoms: mention, page link, entity link, date, status, emoji, inline math.
import { lazy, Suspense } from "react";
import { FileText, Link2, Lock } from "lucide-react";
import { useKit, type ViewProps } from "./kit";
import { useLookup } from "./cache";
import type { NodeAttrsMap } from "../../schema/types";

type P<K extends keyof NodeAttrsMap> = ViewProps<NodeAttrsMap[K]>;

const cls = (...xs: (string | false | undefined)[]) => xs.filter(Boolean).join(" ");

export function MentionView({ attrs, selected }: P<"mention">) {
  const { Wrapper } = useKit();
  const label = attrs.label || attrs.email?.split("@")[0] || "someone";
  return (
    <Wrapper as="span" className={cls("os-mention", selected && "is-selected")} data-email={attrs.email ?? undefined} title={attrs.email ?? undefined}>
      @{label}
    </Wrapper>
  );
}

export function PageLinkView({ attrs, selected }: P<"pageLink">) {
  const { Wrapper, services } = useKit();
  const id = attrs.pageId;
  const entry = useLookup(id && services.resolvePage ? `page:${id}` : null, id && services.resolvePage ? () => services.resolvePage!(id) : null);
  const value = entry?.state === "done" ? entry.value : null;
  const noAccess = !!value && "noAccess" in value;
  const title = value && !("noAccess" in value) ? value.title || "Untitled" : entry?.state === "error" ? "Page not found" : "…";
  const icon = value && !("noAccess" in value) ? value.icon : null;
  const anchor = attrs.targetBlockId ? `b-${attrs.targetBlockId}` : undefined;
  const open = (e: React.MouseEvent) => {
    if (!id) return;
    e.preventDefault();
    if (noAccess) services.requestAccess?.(id);
    else services.openPage?.(id, anchor, { newTab: e.metaKey || e.ctrlKey });
  };
  return (
    <Wrapper as="span" className={cls("os-pagelink", noAccess && "is-locked", selected && "is-selected")} data-page-id={id ?? undefined}>
      <a href={id ? `#pg-${id}` : undefined} onClick={open} draggable={false} title={noAccess ? "You don't have access to this page. Click to request access." : undefined}>
        <span className="os-pagelink-icon" aria-hidden="true">{noAccess ? <Lock size={12} /> : icon ? icon : <FileText size={12} />}</span>
        <span className="os-pagelink-title">{noAccess ? "No access" : title}</span>
      </a>
    </Wrapper>
  );
}

export function EntityLinkView({ attrs, selected }: P<"entityLink">) {
  const { Wrapper, services } = useKit();
  const ok = !!attrs.kind && !!attrs.id;
  const key = ok && services.resolveEntity ? `entity:${attrs.kind}:${attrs.id}` : null;
  const entry = useLookup(key, key ? () => services.resolveEntity!(attrs.kind!, attrs.id!) : null);
  const title = entry?.state === "done" && entry.value ? entry.value.title : attrs.label || attrs.id || "Unknown";
  const open = (e: React.MouseEvent) => {
    e.preventDefault();
    if (ok) services.openEntity?.(attrs.kind!, attrs.id!);
  };
  return (
    <Wrapper as="span" className={cls("os-entitylink", selected && "is-selected")} data-kind={attrs.kind ?? undefined}>
      <a href={ok ? `#e-${attrs.kind}-${attrs.id}` : undefined} onClick={open} draggable={false}>
        <span className="os-pagelink-icon" aria-hidden="true"><Link2 size={12} /></span>
        <span className="os-pagelink-title">{title}</span>
      </a>
    </Wrapper>
  );
}

export function formatDate(iso: string | null): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "No date";
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function DateView({ attrs, selected }: P<"date">) {
  const { Wrapper } = useKit();
  return (
    <Wrapper as="span" className={cls("os-date", selected && "is-selected")}>
      <time dateTime={attrs.date ?? undefined}>{formatDate(attrs.date)}</time>
    </Wrapper>
  );
}

export function StatusView({ attrs, selected }: P<"status">) {
  const { Wrapper } = useKit();
  return (
    <Wrapper as="span" className={cls("os-status", selected && "is-selected")} data-tone={attrs.tone} role="status">
      <span className="os-status-dot" aria-hidden="true" />
      <span className="os-status-text">{attrs.text || "Set status"}</span>
    </Wrapper>
  );
}

export function EmojiView({ attrs }: P<"emoji">) {
  const { Wrapper } = useKit();
  return (
    <Wrapper as="span" className="os-emoji" role="img" aria-label={attrs.name ?? undefined} title={attrs.name ? `:${attrs.name}:` : undefined}>
      {attrs.char ?? "▫"}
    </Wrapper>
  );
}

const Katex = lazy(() => import("./katex"));

export function MathView({ attrs, selected }: P<"math">) {
  const { Wrapper } = useKit();
  const tex = attrs.latex || "";
  return (
    <Wrapper as="span" className={cls("os-math", selected && "is-selected")} data-latex={tex}>
      <Suspense fallback={<span className="os-math-src">{tex || "\\,"}</span>}>
        <Katex tex={tex} display={false} />
      </Suspense>
    </Wrapper>
  );
}
