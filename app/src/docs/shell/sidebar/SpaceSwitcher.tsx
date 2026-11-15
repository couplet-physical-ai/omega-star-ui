// The doc space the column is about, at the top of the list: its mark and name; clicking opens the switcher
// (find, starred, all spaces, your personal space, Create a space).

import { useMemo, useState } from "react";
import { ChevronsUpDown } from "lucide-react";
import type { DocSpace, Me } from "../../data/types";
import { docsRef } from "../nav";
import { Skeleton } from "../ui";
import { CreateSpaceDialog } from "./CreateSpaceDialog";
import type { Open } from "./here";
import { Popover } from "./Popover";
import { SpaceMark } from "./Rows";
import { SpacePicker } from "./SpacePicker";
import { spaceFailure } from "./spaceKey";
import { personalSpaceKey } from "./spaceActions";

export interface SpaceSwitcherProps {
  /** The space shown (null: none yet). */
  space: DocSpace | null;
  /** Every space, in switcher order. */
  spaces: DocSpace[];
  /** Nothing to name yet (a cold first load): a still placeholder instead of a jump. */
  cold: boolean;
  me: Me | undefined;
  onOpen: Open;
}

function useSwitcher(me: Me | undefined, onOpen: Open) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const go = (key: string) => {
    setAnchor(null);
    onOpen(docsRef.space(key));
  };
  const personal = () => {
    setBusy(true);
    setProblem(null);
    personalSpaceKey(me)
      .then(go)
      .catch((e) => setProblem(spaceFailure(e, "").words))
      .finally(() => setBusy(false));
  };
  const create = () => {
    setAnchor(null);
    setCreating(true);
  };
  return { anchor, setAnchor, creating, setCreating, busy, problem, go, personal, create };
}

export function SpaceSwitcher({ space, spaces, cold, me, onOpen }: SpaceSwitcherProps) {
  const s = useSwitcher(me, onOpen);
  const taken = useMemo(() => new Set(spaces.map((x) => x.key)), [spaces]);
  const name = space ? space.name || "Untitled space" : spaces.length ? "Choose a space" : "No spaces yet";
  return (
    <>
      {cold ? (
        <Skeleton rows={1} className="docs-skel docs-switch-skel" />
      ) : (
        <button
          type="button"
          className={`docs-switch${s.anchor ? " open" : ""}`}
          aria-haspopup="dialog"
          aria-expanded={!!s.anchor}
          aria-label={`${name}: switch space`}
          title="Switch space"
          onClick={(e) => {
            const el = e.currentTarget;
            s.setAnchor((a) => (a ? null : el));
          }}
        >
          {space ? <SpaceMark icon={space.icon} name={space.name} personal={space.kind === "personal"} /> : <SpaceMark name="?" />}
          <span className="tt">{name}</span>
          <ChevronsUpDown size={14} className="docs-switch-chev" aria-hidden />
        </button>
      )}
      {s.anchor && (
        <Popover anchor={s.anchor} placement="below" label="Switch space" width={300} onClose={() => s.setAnchor(null)} className="docs-pop-picker">
          <SpacePicker spaces={spaces} current={space?.key ?? null} busy={s.busy} problem={s.problem} onPick={s.go} onPersonal={s.personal} onCreate={s.create} />
        </Popover>
      )}
      {s.creating && (
        <CreateSpaceDialog
          taken={taken}
          onClose={() => s.setCreating(false)}
          onCreated={(created) => {
            s.setCreating(false);
            onOpen(docsRef.space(created.key));
          }}
        />
      )}
    </>
  );
}
