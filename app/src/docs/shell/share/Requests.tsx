// People asking for access to this page: who, what they asked for, their note, when; Grant (at a level) or Deny.
// Only page admins see it (GET /access-requests lists requests on what you administer).

import { memo, useCallback, useState } from "react";
import type { AccessRequest, Level } from "../../data/types";
import { Ago, Avatar, personLabel } from "../ui";
import { denyRequest, grantRequest, refusal, useAccessRequests, type Refusal } from "./access";
import { LevelSelect, RefusalLine } from "./parts";

const WANTS: Record<Level, string> = { view: "Wants to view", comment: "Wants to comment", edit: "Wants to edit", admin: "Wants to manage access" };
const OPEN = (r: AccessRequest) => r.status !== "granted" && r.status !== "denied";

export function PageRequests({ pageId }: { pageId: string }) {
  const q = useAccessRequests(true);
  const [problem, setProblem] = useState<Refusal | null>(null);
  const items = (q.data?.items ?? []).filter((r) => r.page?.id === pageId && OPEN(r));
  const act = useCallback((p: Promise<unknown>) => {
    setProblem(null);
    p.catch((e) => setProblem(refusal(e)));
  }, []);
  const onGrant = useCallback((r: AccessRequest, level: Level) => act(grantRequest(r, level)), [act]);
  const onDeny = useCallback((r: AccessRequest) => act(denyRequest(r)), [act]);
  if (!items.length && !problem) return null;
  return (
    <section className="dx-share-section" aria-labelledby={`req-${pageId}`}>
      <h3 className="dx-share-h" id={`req-${pageId}`}>
        Asking for access {items.length > 0 && <span className="dx-share-n">{items.length}</span>}
      </h3>
      <RefusalLine refusal={problem} />
      <ul className="dx-grants">
        {items.map((r) => (
          <RequestRow key={r.id} r={r} onGrant={onGrant} onDeny={onDeny} />
        ))}
      </ul>
    </section>
  );
}

const RequestRow = memo(function RequestRow({ r, onGrant, onDeny }: { r: AccessRequest; onGrant(r: AccessRequest, l: Level): void; onDeny(r: AccessRequest): void }) {
  const [level, setLevel] = useState<Level>(r.level);
  const name = personLabel(r.person);
  return (
    <li className="dx-req">
      <Avatar person={r.person} size={28} />
      <div className="dx-grant-who">
        <span className="dx-grant-name">{name}</span>
        <span className="dx-grant-sub">
          {WANTS[r.level]} · <Ago ts={r.created_at} />
        </span>
      </div>
      <div className="dx-req-actions">
        <LevelSelect value={level} onChange={setLevel} label={`Access to give ${name}`} />
        <button type="button" className="btn" onClick={() => onGrant(r, level)} aria-label={`Grant ${name} access`}>
          Grant
        </button>
        <button type="button" className="btn ghost" onClick={() => onDeny(r)} aria-label={`Deny ${name}`}>
          Deny
        </button>
      </div>
      {r.message?.trim() && <p className="dx-req-msg">“{r.message.trim()}”</p>}
    </li>
  );
});
