// Light entry for first paint: DocStatic only (no Tiptap, ProseMirror view code or Yjs). The live editor
// (`./index`, lazy) renders the same DOM and CSS, so it takes over without layout shift.
export { DocStatic } from "./DocStatic";
export type { DocServices, DocStaticProps, PageWidth } from "./types";
