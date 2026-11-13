// Who else is on the page: the room's awareness states as people (one entry per person, agents marked), and the
// caret colour each person wears (stable from their id, readable on both themes).

import { useEffect, useState } from "react";
import type { Awareness } from "y-protocols/awareness";

export interface Present {
  id: string;
  name: string;
  email: string;
  color: string;
  avatar?: string;
  agent?: string;
}

// Caret colours: mid-lightness hues that read on white and on near-black (presence only, never borders).
const COLORS = ["#d9480f", "#2b8a3e", "#1c7ed6", "#9c36b5", "#c2255c", "#0b7285", "#e67700", "#5f3dc4", "#5c940d", "#364fc7"];

export function userColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return COLORS[h % COLORS.length];
}

type State = { user?: { id?: string; name?: string; email?: string; color?: string; avatar?: string }; agent?: { id?: string; name?: string } };

/** The people in the room other than this window (deduped by person; an agent writing for someone shows as them + agent). */
export function present(aw: Awareness, selfId: string): Present[] {
  const out = new Map<string, Present>();
  for (const [client, raw] of aw.getStates()) {
    if (client === aw.clientID) continue;
    const s = raw as State;
    const u = s.user;
    if (!u?.id) continue;
    const key = s.agent?.id ? `${u.id}:${s.agent.id}` : u.id;
    if (u.id === selfId && !s.agent?.id) continue;
    out.set(key, { id: u.id, name: u.name || u.email || "Someone", email: u.email ?? "", color: u.color || userColor(u.id), ...(u.avatar ? { avatar: u.avatar } : {}), ...(s.agent?.name ? { agent: s.agent.name } : {}) });
  }
  return [...out.values()];
}

/** Presence while mounted (re-renders only when the set of people changes, never on cursor moves). */
export function usePresence(aw: Awareness | null, selfId: string): Present[] {
  const [list, setList] = useState<Present[]>([]);
  useEffect(() => {
    if (!aw) return setList([]);
    let last = "";
    const read = () => {
      const next = present(aw, selfId);
      const sig = next.map((p) => `${p.id}|${p.agent ?? ""}|${p.name}`).join(",");
      if (sig === last) return;
      last = sig;
      setList(next);
    };
    read();
    aw.on("change", read);
    return () => aw.off("change", read);
  }, [aw, selfId]);
  return list;
}
