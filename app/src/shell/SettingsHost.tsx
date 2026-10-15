// Settings (⌘,): the dialog frame lives in ./settings/SettingsDialog.tsx and draws the sections
// features register (../extensions registerSettingsSection): Look, Intelligence, Agents, Jev,
// Cloud, Keyboard. The props stay as App passes them.

import type { Session } from "../omega";
import type { Actions } from "./actions";
import { SettingsDialog } from "./settings/SettingsDialog";

export function Settings({ onClose, section }: { session: Session; actions: Actions; section?: string; onClose(): void }) {
  return <SettingsDialog onClose={onClose} initial={section} />;
}
