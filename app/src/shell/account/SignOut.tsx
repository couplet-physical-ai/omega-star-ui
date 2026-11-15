// "Sign out?" in the app's own dialog (never the browser's confirm()), shared by the account menu,
// the top-bar pill and Settings › Account.

import { useState, type ReactElement } from "react";
import { data } from "../../omega/data";
import { isDesktop } from "../../omega";
import { DOCS_UNCHECKED, docsForget, docsLeaving, type Leaving } from "../docsLeave";
import { ConfirmDialog } from "../../ui/human";
import { SIGN_OUT_CONFIRM, SIGN_OUT_TITLE } from "../osFormat";

export function useSignOut(): { ask(): void; dialog: ReactElement } {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // Web only: the Docs check (its words) and, once it answered, what a sign-out may remove.
  const [docs, setDocs] = useState<[string | null, Leaving | null] | null>(null);
  const ask = () => {
    setOpen(true);
    setDocs(null);
    const l = docsLeaving(isDesktop);
    void l?.mod.then((m) => setDocs(m ? [m.unsentWords(l.owner), l] : [DOCS_UNCHECKED, null]));
  };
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
        // Nothing is removed unless Docs' check answered before the click.
        void docsForget(docs?.[1] ?? null)
          .then(() => data.signOut())
          .catch(() => {})
          .finally(() => {
            setBusy(false);
            setOpen(false);
          });
      }}
    >
      {SIGN_OUT_CONFIRM}
      {docs?.[0] && <p style={{ margin: "8px 0 0" }}>{docs[0]}</p>}
    </ConfirmDialog>
  );
  return { ask, dialog };
}
