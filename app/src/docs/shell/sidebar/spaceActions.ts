// Making spaces from the switcher: a team space (Create a space) and your own personal space (made on first use).

import { mutate } from "../../data/cache";
import { paths } from "../../data/client";
import { cache, docs } from "../../data/store";
import type { DocSpace, ListOut, Me, NewSpace } from "../../data/types";

/** The new space joins the cached list and Me at once, so the switcher shows it before the refetch lands. */
function settleSpace(space: DocSpace) {
  cache.set(paths.space(space.key), space);
  cache.set<ListOut<DocSpace>>(paths.spaces(), (l) => (l ? { ...l, items: [space, ...l.items.filter((s) => s.key !== space.key)] } : l));
  if (space.kind === "personal")
    cache.set<Me>(paths.me(), (m) => (m ? { ...m, personal_space: { id: space.id, key: space.key, name: space.name, icon: space.icon } } : m));
}

export function createSpace(b: NewSpace): Promise<DocSpace> {
  return mutate(cache, {
    run: () => docs().createSpace(b),
    settle: (_c, space) => settleSpace(space),
    invalidate: [paths.spaces(), paths.me()],
  });
}

/** Your personal space's key: the one you have, else made now (POST /spaces {kind: personal} answers it if it exists). */
export async function personalSpaceKey(me: Me | undefined): Promise<string> {
  if (me?.personal_space) return me.personal_space.key;
  const name = me?.person?.name || me?.person?.email || "My space";
  return (await createSpace({ kind: "personal", name })).key;
}
