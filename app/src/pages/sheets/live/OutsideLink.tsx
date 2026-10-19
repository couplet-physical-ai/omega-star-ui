// A link to another app (InvenTree, Ramp, NetSuite): a real <a href> so it can be copied and
// middle-clicked, but a plain click goes through openOutside: the default browser on desktop, a new
// browser tab on the web (never a webview tab inside Omega Star). Declutter W1-BRIEF: other apps open outside.

import type { MouseEvent, ReactNode } from "react";
import { openOutside } from "../../../shell/external";

export function OutsideLink({ href, className, title, children, onClick, "aria-label": ariaLabel }: { href: string; className?: string; title?: string; children: ReactNode; onClick?(e: MouseEvent<HTMLAnchorElement>): void; "aria-label"?: string }) {
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    openOutside(href);
  };
  return (
    <a href={href} target="_blank" rel="noreferrer" className={className} title={title} aria-label={ariaLabel} onClick={click}>
      {children}
    </a>
  );
}
