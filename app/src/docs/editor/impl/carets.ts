// Remote carets and selections. The colour comes from the person (#rrggbb, validated by CollaborationCaret).
type CaretUser = { name?: string; color?: string; agent?: { name?: string } | null };

const name = (v: unknown) => (typeof v === "string" ? v.slice(0, 60) : "");
const label = (u: CaretUser) => (name(u.agent?.name) ? `${name(u.agent?.name)} (agent)` : name(u.name) || "Someone");

export function caretElement(u: Record<string, unknown>): HTMLElement {
  const user = u as CaretUser;
  const color = user.color && /^#[0-9a-f]{6}$/i.test(user.color) ? user.color : "transparent";
  const caret = document.createElement("span");
  caret.className = "os-caret";
  caret.style.setProperty("--caret", color);
  caret.setAttribute("aria-hidden", "true");
  const tag = document.createElement("span");
  tag.className = "os-caret-label";
  tag.textContent = label(user);
  caret.append(tag);
  return caret;
}

export function selectionAttrs(u: Record<string, unknown>): { style: string; class: string } {
  const color = typeof u.color === "string" && /^#[0-9a-f]{6}$/i.test(u.color) ? u.color : "#888888";
  return { style: `background-color: ${color}33`, class: "os-remote-selection" };
}
