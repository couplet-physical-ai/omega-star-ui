// A comment's body drawn as text: paragraphs, lists, quotes and code, the usual marks, @mentions in ink at
// weight 600, page links by their current title (per viewer, never stored). Nothing from the body runs as HTML.

import { memo, useContext, type MouseEvent, type ReactNode } from "react";
import { paths } from "../../../data/client";
import { useDocsQuery } from "../../../data/hooks";
import type { Page } from "../../../data/types";
import { urlAllowed } from "../../../schema/url";
import { docsHref, docsRef, isPlainClick } from "../../../shell/nav";
import { PageGlyph } from "../../../shell/ui";
import type { PMNode } from "./body";
import { CommentsCtx } from "./ctx";

const LINK_SCHEMES = ["http", "https", "mailto", "tel"];

function marked(text: string, marks: PMNode["marks"]): ReactNode {
  let out: ReactNode = text;
  for (const m of marks ?? []) {
    if (m.type === "bold") out = <strong>{out}</strong>;
    else if (m.type === "italic") out = <em>{out}</em>;
    else if (m.type === "underline") out = <u>{out}</u>;
    else if (m.type === "strike") out = <s>{out}</s>;
    else if (m.type === "code") out = <code>{out}</code>;
    else if (m.type === "link") out = linkTo(String(m.attrs?.href ?? ""), out);
  }
  return out;
}

function linkTo(href: string, children: ReactNode): ReactNode {
  if (!urlAllowed(href, LINK_SCHEMES)) return children;
  return <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>;
}

function PageLink({ id }: { id: string }) {
  const ctx = useContext(CommentsCtx);
  const q = useDocsQuery<Page>(`${paths.page(id)}?format=none&visit=false`, undefined, { maxAgeMs: 60_000 });
  const title = q.data ? q.data.title || "Untitled" : q.error ? "A page you can't open" : "Page";
  const open = (e: MouseEvent) => {
    if (!ctx?.openPage || !isPlainClick(e)) return;
    e.preventDefault();
    ctx.openPage(id);
  };
  return (
    <a className="cm-pagelink" href={docsHref(docsRef.page(q.data?.space_key ?? "_", id))} data-own-click={ctx?.openPage ? "" : undefined} onClick={open}>
      <PageGlyph icon={q.data?.icon} size={13} />
      {title}
    </a>
  );
}

function Inline({ n }: { n: PMNode }): ReactNode {
  switch (n.type) {
    case "text":
      return marked(n.text ?? "", n.marks);
    case "mention":
      return <span className="cm-mention">@{String(n.attrs?.label || n.attrs?.email || "someone")}</span>;
    case "hardBreak":
      return <br />;
    case "emoji":
      return String(n.attrs?.char ?? "");
    case "pageLink":
      return typeof n.attrs?.pageId === "string" ? <PageLink id={n.attrs.pageId} /> : null;
    default:
      return <Inlines n={n} />;
  }
}

function Inlines({ n }: { n: PMNode }) {
  return <>{(n.content ?? []).map((c, i) => <Inline key={i} n={c} />)}</>;
}

const Blocks = ({ n }: { n: PMNode }) => <>{(n.content ?? []).map((c, i) => <Block key={i} n={c} />)}</>;

function Block({ n }: { n: PMNode }): ReactNode {
  switch (n.type) {
    case "bulletList":
      return <ul><Blocks n={n} /></ul>;
    case "orderedList":
      return <ol><Blocks n={n} /></ol>;
    case "listItem":
      return <li><Blocks n={n} /></li>;
    case "blockquote":
      return <blockquote><Blocks n={n} /></blockquote>;
    case "codeBlock":
      return <pre><code>{(n.content ?? []).map((c) => c.text ?? "").join("")}</code></pre>;
    default:
      return <p><Inlines n={n} /></p>;
  }
}

/** The body as stored (ProseMirror JSON); its plain text when there is no JSON. */
export const CommentBody = memo(function CommentBody({ body, text }: { body: unknown; text: string }) {
  const doc = body as PMNode | null;
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.content)) return <div className="cm-body"><p>{text}</p></div>;
  return <div className="cm-body">{doc.content.map((n, i) => <Block key={i} n={n} />)}</div>;
});
