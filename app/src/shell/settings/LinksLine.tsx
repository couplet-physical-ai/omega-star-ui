// Settings › About › This browser: where an Omega Star link opens in this browser (the desktop app
// first, as Slack does, or always here). Per browser (localStorage), never synced; the app has no choice.

import { useEffect, useState } from "react";
import { getLinkPref, onLinkPref, setLinkPref, type LinkPref } from "../share/handoff";
import { Line, Seg } from "./Card";

type Choice = "auto" | "app" | "browser";
const toChoice = (p: LinkPref): Choice => p ?? "auto";

export function LinksLine() {
  const [pref, setPref] = useState<LinkPref>(getLinkPref);
  useEffect(() => onLinkPref(() => setPref(getLinkPref())), []);
  return (
    <Line title="Open Omega Star links in" sub="Automatic tries the desktop app first">
      <Seg<Choice>
        label="Open Omega Star links in"
        value={toChoice(pref)}
        options={[
          ["auto", "Automatic"],
          ["app", "The app"],
          ["browser", "This browser"],
        ]}
        onChange={(c) => setLinkPref(c === "auto" ? null : c)}
      />
    </Line>
  );
}
