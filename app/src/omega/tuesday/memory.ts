// The create-item picker remembers the last board/group per user (D3), in localStorage.

export interface GroupChoice {
  board_id: number;
  group_id: number;
}

const KEY = "omega-star.tuesday.group.v1";
const keyFor = (email: string | null | undefined) => `${KEY}:${(email ?? "").toLowerCase()}`;

export function lastGroup(email: string | null | undefined): GroupChoice | null {
  try {
    const v = JSON.parse(localStorage.getItem(keyFor(email)) ?? "null") as GroupChoice | null;
    return v && typeof v.group_id === "number" && typeof v.board_id === "number" ? v : null;
  } catch {
    return null;
  }
}

export function rememberGroup(email: string | null | undefined, choice: GroupChoice) {
  try {
    localStorage.setItem(keyFor(email), JSON.stringify(choice));
  } catch {
    /* private mode: the picker just forgets */
  }
}
