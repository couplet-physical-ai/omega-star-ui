// Light entry for first paint: DocStatic (no Tiptap, ProseMirror view code or Yjs) and a lazily loaded DocDiff.
// The live editor (`./index`, lazy) renders the same DOM and CSS, so it takes over without layout shift.
export { DocStatic } from "./DocStatic";
export { DocDiff } from "./diff/lazy";
export type { DocDiffProps } from "./diff/DocDiff";
export type { DiffSummary } from "./diff/diff";
export type { DocServices, DocStaticProps, PageWidth } from "./types";
