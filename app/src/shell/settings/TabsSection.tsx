// Settings › Tabs: Copper's "Archive Today after". Today's tabs (web tabs, easels, pages opened
// below the line) nobody has looked at for this long are closed into the reopen list; pinned
// pages, bookmarks and whatever is on screen are never touched.

import { useEffect, useState } from "react";
import { omega, type Settings } from "../../omega";
import { ARCHIVE_AFTER, type ArchiveAfter } from "../../omega/settings";

const LABEL: Record<ArchiveAfter, string> = { "12h": "12 hours", "24h": "24 hours", "48h": "48 hours", "7d": "7 days", never: "Never" };

export function TabsSection() {
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => {
    let alive = true;
    omega.settings.get().then((s) => alive && setSettings(s));
    const off = omega.settings.onChange((s) => alive && setSettings(s));
    return () => {
      alive = false;
      off();
    };
  }, []);
  const value = settings?.tabs.archiveAfter ?? "24h";
  return (
    <div className="settings-body">
      <div className="row">
        <label htmlFor="tabs-archive">Archive Today after</label>
        <select
          id="tabs-archive"
          className="field"
          value={value}
          onChange={(e) => void omega.settings.set({ tabs: { archiveAfter: e.target.value as ArchiveAfter } })}
        >
          {ARCHIVE_AFTER.map((a) => (
            <option key={a} value={a}>
              {LABEL[a]}
            </option>
          ))}
        </select>
      </div>
      <p className="muted">
        Tabs under the line (web tabs, easels, pages you opened) that nobody has looked at for this long are closed into
        Reopen Closed Tab, as Copper does: at launch, every half hour and when you switch space. Pinned pages, bookmarks
        and the tab in front are never archived.
      </p>
    </div>
  );
}
