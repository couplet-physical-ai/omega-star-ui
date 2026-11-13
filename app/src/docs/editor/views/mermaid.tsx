// Lazy chunk: mermaid renders diagrams only when a doc contains one, in strict security mode.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import mermaid from "mermaid";
import { rememberHeight } from "./reserve";

let seq = 0;
let ready = false;

function theme(): "dark" | "default" {
  return document.documentElement.dataset.theme === "light" ? "default" : "dark";
}

const cache = new Map<string, string>();

export default function Mermaid({ source, reserveKey }: { source: string; reserveKey?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const key = `${theme()}\n${source}`;
  const [svg, setSvg] = useState<string | null>(cache.get(key) ?? null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (cache.has(key)) {
      setSvg(cache.get(key) ?? null);
      return;
    }
    let live = true;
    if (!ready) {
      mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: theme(), htmlLabels: false, flowchart: { htmlLabels: false } });
      ready = true;
    }
    seq += 1;
    mermaid
      .render(`os-mermaid-${seq}`, source)
      .then(({ svg: out }) => {
        cache.set(key, out);
        if (live) {
          setSvg(out);
          setError(null);
        }
      })
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message.split("\n")[0] : "Invalid diagram"));
    return () => {
      live = false;
    };
  }, [key, source]);
  useLayoutEffect(() => {
    if (reserveKey && svg && ref.current) rememberHeight(reserveKey, ref.current.getBoundingClientRect().height);
  }, [reserveKey, svg]);
  if (error) return <pre className="os-math-error" title={error}>{source}</pre>;
  if (!svg) return <pre className="os-math-src">{source}</pre>;
  // mermaid securityLevel "strict" sanitizes labels with DOMPurify and disables click handlers.
  return <div ref={ref} className="os-mermaid" dangerouslySetInnerHTML={{ __html: svg }} />;
}
