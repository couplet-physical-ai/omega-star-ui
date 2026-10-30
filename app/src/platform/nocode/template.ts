// String props of no-code components accept `{{params.x}}` (the tab's params) and `{{record.id}}` /
// `{{record.kind}}` (inside record pages) — CONTRACT §6.4. No expressions; an unknown name becomes "".

export interface TemplateCtx {
  params?: Record<string, string>;
  record?: { kind: string; id: string };
}

const TPL = /\{\{\s*(params|record)\.([A-Za-z0-9_-]+)\s*\}\}/g;

function lookup(ctx: TemplateCtx, root: string, key: string): string {
  if (root === "params") return ctx.params?.[key] ?? "";
  if (key === "id" || key === "kind") return ctx.record?.[key] ?? "";
  return "";
}

export const fill = (text: string, ctx: TemplateCtx): string => text.replace(TPL, (_m, root: string, key: string) => lookup(ctx, root, key));

/** Fills every string inside `value` (objects and arrays included); other values pass through. */
export function fillProps<T>(value: T, ctx: TemplateCtx): T {
  if (typeof value === "string") return fill(value, ctx) as T;
  if (Array.isArray(value)) return value.map((v) => fillProps(v, ctx)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillProps(v, ctx)])) as T;
  }
  return value;
}
