// The agent pane (⌘E), Jev, and who-is-driving (pill, ring, timeline). See docs/agents.md.
// Everything plugs into the shell through ../extensions at import time:
//   - panel "agent": the pane beside the stage (AgentPane)
//   - overlay "driver": the pill and the ring over the stage (DriverOverlay)
//   - commands: ⌘E the pane, ⌘⇧E ask about this page, ⌥⌘J agent activity (the driver timeline), New chat
// The settings sections (Intelligence, Agents, Jev) register from ../settings/index.ts.

import { registerCommand, registerOverlay, registerPanel } from "../extensions";
import { registerPageOp } from "../../omega/bridge";
import { installJev } from "../../omega/bridge/jev";
import { isMac } from "../session";
import { keys as shortcut } from "../../ui/human";
import { agentApi } from "./api";
import { AgentPane } from "./AgentPane";
import { DriverOverlay } from "./DriverOverlay";
import { driverStore, requestFocus, requestReveal } from "./store";
import "./agent.css";

const mod = (e: KeyboardEvent) => (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);
/** By code as well as key: ⌥ turns J into "∆" on a Mac. */
const is = (e: KeyboardEvent, letter: string) => e.key.toLowerCase() === letter || e.code === `Key${letter.toUpperCase()}`;

// Jev's page ops (jev_observe / jev_check / jev_act / jev_trail) ride the page bridge.
installJev(registerPageOp);

registerPanel({ id: "agent", width: 400, minWidth: 320, component: AgentPane });
registerOverlay({ id: "driver", component: DriverOverlay });

registerCommand({
  id: "agent.pane",
  title: "Agent pane",
  icon: "bot",
  keys: shortcut("mod+e"),
  match: (e) => mod(e) && !e.shiftKey && !e.altKey && is(e, "e"),
  run: (ctx) => ctx.setPanel(ctx.panel === "agent" ? null : "agent"),
});

registerCommand({
  id: "agent.ask-page",
  title: "Ask about this page",
  icon: "bot",
  keys: shortcut("mod+shift+e"),
  match: (e) => mod(e) && e.shiftKey && !e.altKey && is(e, "e"),
  run: (ctx) => {
    ctx.setPanel("agent");
    requestFocus(true);
    agentApi.setSettings({ agent: { pageContext: true } }).catch(() => {});
  },
});

registerCommand({
  id: "agent.driver-timeline",
  title: "Agent activity",
  icon: "activity",
  keys: shortcut("mod+alt+j"),
  match: (e) => mod(e) && e.altKey && !e.shiftKey && is(e, "j"),
  run: (ctx) => {
    ctx.setPanel("agent");
    requestReveal(null);
  },
});

registerCommand({
  id: "agent.new-chat",
  title: "New chat",
  icon: "bot",
  run: () => {
    driverStore.clearEnded();
    agentApi.newChat().catch(() => {});
  },
});
