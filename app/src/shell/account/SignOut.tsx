// "Sign out?" in the app's own dialog (never the browser's confirm()), shared by the account menu,
// the top-bar pill and Settings › Account.

import { useState, type ReactElement } from "react";
import { data } from "../../omega/data";
import { ConfirmDialog } from "../../ui/human";
import { SIGN_OUT_CONFIRM, SIGN_OUT_TITLE } from "../osFormat";

export function useSignOut(): { ask(): void; dialog: ReactElement } {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const dialog = (
    <ConfirmDialog
      open={open}
      title={SIGN_OUT_TITLE}
      verb="Sign out"
      // Cancel takes focus first (Enter doesn't sign anyone out by accident).
      danger
      busy={busy}
      onCancel={() => setOpen(false)}
      onConfirm={() => {
        setBusy(true);
        void data
          .signOut()
          .catch(() => {})
          .finally(() => {
            setBusy(false);
            setOpen(false);
          });
      }}
    >
      {SIGN_OUT_CONFIRM}
    </ConfirmDialog>
  );
  return { ask: () => setOpen(true), dialog };
}
