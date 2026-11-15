// The Notifications row in the Docs column: a bell, and the unread count in plain ink with a small dot (no badge).
// It opens the list beside the column.

import { useState } from "react";
import { Bell as BellGlyph } from "lucide-react";
import { Popover } from "../sidebar/Popover";
import type { Open } from "../sidebar/here";
import { NotificationsPanel } from "./NotificationsPanel";
import { prefetchNotifications, useUnreadCount } from "./useUnread";
import "./notifications.css";

export function NotificationsRow({ onOpen }: { onOpen: Open }) {
  const unread = useUnreadCount();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const label = unread ? `Notifications, ${unread} unread` : "Notifications";
  return (
    <>
      <button
        type="button"
        className={`tab docs-row docs-bell${anchor ? " open" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        aria-label={label}
        onPointerEnter={prefetchNotifications}
        onFocus={prefetchNotifications}
        onClick={(e) => {
          const el = e.currentTarget;
          setAnchor((a) => (a ? null : el));
        }}
      >
        <BellGlyph size={15} className="ti" aria-hidden />
        <span className="tt">Notifications</span>
        {unread > 0 && (
          <span className="docs-count" aria-hidden>
            <span className="docs-count-dot" />
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {anchor && (
        <Popover anchor={anchor} placement="beside" label="Notifications" width={380} onClose={() => setAnchor(null)} className="docs-pop-notes">
          <NotificationsPanel onOpen={onOpen} onClose={() => setAnchor(null)} />
        </Popover>
      )}
    </>
  );
}
