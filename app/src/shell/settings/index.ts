// Settings sections register here (Account, Look, Intelligence, Agents, Jev, Connections, Cloud, Keyboard). See docs/agents.md.
// The dialog frame renders registered sections in `order`; each component draws only its body.

import { registerSettingsSection } from "../extensions";
import { LookSection } from "./LookSection";
import { KeyboardSection } from "./KeyboardSection";
import "./uiBridge";
import { IntelligenceSection } from "./IntelligenceSection";
import { AgentsSection } from "./AgentsSection";
import { JevSection } from "./JevSection";
import { CloudSection } from "./CloudSection";
import { AccountSection } from "./AccountSection";
import { ConnectionsSection } from "./ConnectionsSection";

registerSettingsSection({ id: "account", title: "Account", order: 5, component: AccountSection });
registerSettingsSection({ id: "look", title: "Look", order: 10, component: LookSection });
registerSettingsSection({ id: "keyboard", title: "Keyboard", order: 90, component: KeyboardSection });
registerSettingsSection({ id: "intelligence", title: "Intelligence", order: 20, component: IntelligenceSection });
registerSettingsSection({ id: "agents", title: "Agents", order: 30, component: AgentsSection });
registerSettingsSection({ id: "jev", title: "Jev", order: 40, component: JevSection });
registerSettingsSection({ id: "connections", title: "Connections", order: 45, component: ConnectionsSection });
registerSettingsSection({ id: "cloud", title: "Cloud", order: 50, component: CloudSection });
