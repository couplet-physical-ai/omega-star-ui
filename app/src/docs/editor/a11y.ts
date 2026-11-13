// Screen-reader labels shared by the live editor and DocStatic.
export function taskItemLabel(text: string, checked: boolean): string {
  const t = text.trim().slice(0, 80);
  return `${checked ? "Completed" : "Open"} task${t ? `: ${t}` : ""}`;
}
