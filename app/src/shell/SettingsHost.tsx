// Settings (⌘,): the dialog frame lives in ./settings/SettingsDialog.tsx and draws the sections
// features register (../extensions registerSettingsSection), grouped like Copper's: Appearance,
// Keyboard, Connections, Intelligence, Agents, Jev, Cloud, Updates, About. Props as App passes them.

import type { Session } from "../omega";
import type { Actions } from "./actions";
import { SettingsDialog } from "./settings/SettingsDialog";

export function Settings({ onClose, section }: { session: Session; actions: Actions; section?: string; onClose(): void }) {
  return <SettingsDialog onClose={onClose} initial={section} />;
}
