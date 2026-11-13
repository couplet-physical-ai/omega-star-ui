// Docs mode's list: the space switcher, Starred, Recent, the current space's page tree, Templates and Trash.

import type { Session } from "../../../omega";
import type { Actions } from "../../../shell/actions";
import { frontTab } from "../../../shell/docsMode";
import { docsRef, goDocs, lastDocsSpace, spaceOfRef } from "../nav";

export function DocsSidebarBody({ session, actions }: { session: Session; actions: Actions }) {
  const front = frontTab(session);
  const space = spaceOfRef(front?.page) ?? lastDocsSpace();
  const go = (ref: ReturnType<typeof docsRef.home>) => void goDocs(session, actions.call, ref);
  return (
    <div className="side-scroll docs-side">
      <button className="tab" onClick={() => go(docsRef.home())}>
        <span className="tt">Docs home</span>
      </button>
      {space && (
        <button className="tab" onClick={() => go(docsRef.space(space))}>
          <span className="tt">{space}</span>
        </button>
      )}
      <button className="tab" onClick={() => go(docsRef.templates(space))}>
        <span className="tt">Templates</span>
      </button>
      <button className="tab" onClick={() => go(docsRef.trash(space))}>
        <span className="tt">Trash</span>
      </button>
    </div>
  );
}
