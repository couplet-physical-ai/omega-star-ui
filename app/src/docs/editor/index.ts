// Public API of the Omega Star Docs editor. Import only from docs page chunks: Tiptap loads lazily on mount.
export { DocEditor, preloadDocEditor } from "./DocEditor";
export { DocStatic } from "./DocStatic";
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
