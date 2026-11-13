// Lazy chunk: KaTeX renders math only when a doc contains some.
import katex from "katex";
import "katex/dist/katex.min.css";
import { useLayoutEffect, useMemo, useRef } from "react";
import { rememberHeight } from "./reserve";

export default function Katex({ tex, display, reserveKey }: { tex: string; display: boolean; reserveKey?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const html = useMemo(() => {
    try {
      return { ok: true, html: katex.renderToString(tex || "\\,", { displayMode: display, throwOnError: true, trust: false, strict: "ignore", maxExpand: 200, maxSize: 50 }) };
    } catch (e) {
      return { ok: false, html: e instanceof Error ? e.message : "Invalid math" };
    }
  }, [tex, display]);
  useLayoutEffect(() => {
    if (reserveKey && html.ok && ref.current) rememberHeight(reserveKey, ref.current.getBoundingClientRect().height);
  }, [reserveKey, html]);
  if (!html.ok) return <span className="os-math-error" title={html.html}>{tex}</span>;
  // KaTeX output with trust:false contains no scripts, links or user HTML.
  return <span ref={ref} className="os-katex" dangerouslySetInnerHTML={{ __html: html.html }} />;
}
