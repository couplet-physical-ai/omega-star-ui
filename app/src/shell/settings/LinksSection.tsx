// Settings › Links: where an Omega Star link opens in this browser (the desktop app first, as Slack
// does, or always here), and the ⌘⇧C reminder. The choice is per browser (localStorage), never synced.

import { useEffect, useState } from "react";
import { isDesktop } from "../../omega";
import { getLinkPref, onLinkPref, setLinkPref, type LinkPref } from "../share/handoff";
import { COPY_LINK_KEYS } from "../share/keys";
import { Card, Line, Seg } from "./Card";

type Choice = "auto" | "app" | "browser";
const toChoice = (p: LinkPref): Choice => p ?? "auto";

export function LinksSection() {
  const [pref, setPref] = useState<LinkPref>(getLinkPref);
  useEffect(() => onLinkPref(() => setPref(getLinkPref())), []);
  return (
    <div className="settings-body">
      <Card title="Copy">
        <Line title="Copy link to this view" sub="The link opens the same record or page, with its filters, for anyone at Exowatt.">
          <kbd>{COPY_LINK_KEYS}</kbd>
        </Line>
      </Card>
      <Card title="Open">
        <Line
          title="Open Omega Star links in"
          sub={
            isDesktop
              ? "Links you click in Omega Star always open here. This choice is for the browser."
              : "Automatic tries the desktop app when you have it on this computer, then opens here."
          }
          off={isDesktop}
        >
          <Seg<Choice>
            label="Open Omega Star links in"
            value={toChoice(pref)}
            disabled={isDesktop}
            options={[
              ["auto", "Automatic"],
              ["app", "The app"],
              ["browser", "This browser"],
            ]}
            onChange={(c) => setLinkPref(c === "auto" ? null : c)}
          />
        </Line>
      </Card>
    </div>
  );
}
