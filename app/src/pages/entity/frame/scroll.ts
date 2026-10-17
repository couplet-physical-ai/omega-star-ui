// Scroll the record's page (never the shell around it) so an element is in view: one read, one write.

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** `top`: the element near the top of the page; `center`: in the middle (a focused Activity row). */
export function revealInPage(el: HTMLElement, at: "top" | "center" = "top", smooth = false) {
  const page = el.closest<HTMLElement>(".page");
  if (!page) return;
  const box = el.getBoundingClientRect();
  const pb = page.getBoundingClientRect();
  const offset = at === "top" ? 12 : Math.max(12, (page.clientHeight - box.height) / 2);
  const top = box.top - pb.top + page.scrollTop - offset;
  page.scrollTo?.({ top: Math.max(0, top), behavior: smooth && !reducedMotion() ? "smooth" : "auto" });
}
