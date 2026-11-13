// Public API of the Omega Star Docs editor. Import only from docs page chunks: Tiptap loads lazily on mount.
export { DocEditor, preloadDocEditor } from "./DocEditor";
export { DocStatic } from "./DocStatic";
export { DocDiff, type DocDiffProps } from "./diff/DocDiff";
export { diffDocs, type DiffSummary } from "./diff/diff";
export { parseEmbed } from "./embeds";
export type {
  ChildPage,
  DocEditorApi,
  DocEditorProps,
  DocServices,
  DocStaticProps,
  DocUser,
  EntityHit,
  FileRef,
  InlineAnchor,
  InlineThread,
  CommentSelection,
  InsertOptions,
  LinkPreview,
  OutlineItem,
  PageHit,
  PageWidth,
  PersonHit,
  ResolvedPage,
  SelectionInfo,
  UploadResult,
} from "./types";
export { yFragmentToJSON } from "../schema/yjson";
