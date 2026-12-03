// Settings › Appearance › Sidebar: how long a record (a lot, a unit, a site…) nobody has looked at
// stays in Recent before it drops into the reopen list. A space's own pages are never touched.

import { useEffect, useState } from "react";
import { omega, type Settings } from "../../omega";
import { ARCHIVE_AFTER, type ArchiveAfter } from "../../omega/settings";
import { shownKeys } from "../browserKeys";
import { Line } from "./Card";

const LABEL: Record<ArchiveAfter, string> = { "12h": "12 hours", "24h": "24 hours", "48h": "48 hours", "7d": "7 days", never: "Never" };

/** A touch screen (no keyboard to name shortcuts on). */
const coarse = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

export function RecentLine() {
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
    <Line title="Clear Recent after" labelFor="tabs-archive" sub={coarse() ? "Unvisited records drop off" : `Unvisited records drop off; ${shownKeys("mod+shift+t")} brings one back`}>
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
  );
}
