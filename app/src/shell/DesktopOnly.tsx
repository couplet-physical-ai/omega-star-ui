// One card for "this works in the desktop app": a desktop-only page opened in the browser (a link, a
// restored tab), Orb on the web, a shared canvas in the web app. Always something to press.

import type { ReactNode } from "react";
import { MonitorDown } from "lucide-react";
import { omega, type PageRef } from "../omega";
import { appLinkFor } from "./share/linkFor";

export function DesktopOnly({
  title,
  page,
  tabId,
  lede,
  link,
  children,
}: {
  /** What can't open here, in words ("Orb Studio", "This canvas"). */
  title: string;
  /** The page the desktop app should open (its omegastar:// link). */
  page?: PageRef;
  /** The tab to close; no Close button without it. */
  tabId?: string;
  lede?: ReactNode;
  /** The desktop link, when it isn't the page's own (a canvas or a join link). */
  link?: string | null;
  children?: ReactNode;
}) {
  const href = link ?? (page ? appLinkFor({ page }) : null);
  return (
    <div className="empty stage-problem desktop-only" role="region" aria-label={`${title} opens in the desktop app`}>
      <div>
        <MonitorDown size={28} className="desktop-only-icon" aria-hidden />
        <h2>{title} opens in the Omega Star desktop app</h2>
        <p className="muted">{lede ?? "It needs the desktop app on this computer. Your other tabs work here as usual."}</p>
        <div className="stage-actions">
          {href && (
            <a className="btn primary" href={href}>
              Open in the desktop app
            </a>
          )}
          {tabId && (
            <button className={`btn${href ? "" : " primary"}`} onClick={() => void omega.call("tab_close", { id: tabId })}>
              Close page
            </button>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}
