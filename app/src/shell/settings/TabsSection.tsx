// Settings › Tabs: Copper's "Archive Today after", in words: open tabs nobody has looked at for
// this long are closed into the reopen list (at launch, every half hour and on a space switch);
// pinned pages, bookmarks and whatever is on screen are never touched.

import { useEffect, useState } from "react";
import { omega, type Settings } from "../../omega";
import { ARCHIVE_AFTER, type ArchiveAfter } from "../../omega/settings";
import { keys as shortcut } from "../../ui/human";
import { Card, Line } from "./Card";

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
    <div className="set-page" aria-label="Tabs settings">
      <Card>
        <Line
          title="Close unused tabs after"
          labelFor="tabs-archive"
          sub={`Open tabs you haven't looked at are closed. Pinned pages and bookmarks stay. Reopen with ${shortcut("mod+shift+t")}.`}
        >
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
        </Line>
      </Card>
    </div>
  );
}
