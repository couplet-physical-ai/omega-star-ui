// The editor entry docs-app mounts: paints DocStatic at once, loads the Tiptap chunk, and swaps to the live editor
// once the Y.Doc is synced and the editor has painted underneath (identical DOM, so no layout shift).
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { DocStatic } from "./DocStatic";
import { yFragmentToJSON } from "../schema/yjson";
import { useLiveDoc } from "./liveDoc";
import type { DocEditorProps, SchemaMismatchInfo } from "./types";
import type { ImplProps } from "./impl/DocEditorImpl";

type Chunk = typeof import("./impl/DocEditorImpl");
let chunk: Promise<Chunk> | null = null;
let mod: Chunk | null = null;

/** Starts loading the editor chunk (on hover/intent); the promise resolves to the implementation. */
export function preloadDocEditor(): Promise<unknown> {
  chunk ??= import("./impl/DocEditorImpl").then((m) => (mod = m));
  return chunk;
}

function useImpl(): ComponentType<ImplProps> | null {
  const [impl, setImpl] = useState<ComponentType<ImplProps> | null>(() => mod?.default ?? null);
  useEffect(() => {
    if (impl) return;
    let live = true;
    void preloadDocEditor().then(() => live && setImpl(() => mod!.default));
    return () => {
      live = false;
    };
  }, [impl]);
  return impl;
}

const same = (a: SchemaMismatchInfo, b: SchemaMismatchInfo) => a.count === b.count && `${a.nodes}|${a.marks}` === `${b.nodes}|${b.marks}`;

/** While the content does not fit the schema: the page from the live Y.Doc, statically; back to live when it fits. */
function useSchemaLock(props: DocEditorProps, field: string, onLock: () => void) {
  const [info, setInfo] = useState<SchemaMismatchInfo | null>(null);
  const [gen, setGen] = useState(0);
  const host = useRef(props);
  host.current = props;
  const current = useRef<SchemaMismatchInfo | null>(null);
  const frag = props.ydoc.getXmlFragment(field);
  const report = useCallback((e: Error, next: SchemaMismatchInfo) => {
    if (current.current && same(current.current, next)) return;
    current.current = next;
    setInfo(next);
    host.current.onSchemaMismatch?.(e, next);
  }, []);
  const lock = useCallback((e: Error, next: SchemaMismatchInfo) => queueMicrotask(() => (onLock(), report(e, next))), [onLock, report]);
  const recheck = useCallback(() => {
    const next = mod?.fragmentProblem(frag);
    if (next === undefined) return;
    if (next) return report(new Error("Shared content does not fit the schema"), next);
    current.current = null;
    setInfo(null);
    setGen((g) => g + 1);
    host.current.onSchemaRecovered?.();
  }, [frag, report]);
  const doc = useLiveDoc(frag, !!info, recheck);
  return { info, gen, lock, doc };
}

export function DocEditor(props: DocEditorProps) {
  const Impl = useImpl();
  const [painted, setPainted] = useState(false);
  const [ownSlot, setOwnSlot] = useState<HTMLElement | null>(null);
  const field = props.field ?? "default";
  const unpaint = useCallback(() => setPainted(false), []);
  const schema = useSchemaLock(props, field, unpaint);
  const reserveSlot = props.toolbar !== false && !props.readOnly && !schema.info && props.toolbarSlot === undefined;
  const toolbarEl = props.toolbar === false ? null : (props.toolbarSlot ?? ownSlot);
  const live = !!Impl && props.synced && !schema.info;
  const showStatic = !live || !painted;
  const staticDoc = useMemo(() => {
    if (!showStatic) return null;
    const frag = props.ydoc.getXmlFragment(field);
    return props.synced && frag.length ? yFragmentToJSON(frag) : props.initial;
  }, [showStatic, schema.info, props.ydoc, props.synced, props.initial, field]);
  return (
    <div className="os-doc-host">
      {reserveSlot ? <div className="os-toolbar-slot" ref={setOwnSlot} /> : null}
      {showStatic ? <DocStatic doc={(schema.info && schema.doc) || staticDoc} width={props.width} services={props.services} pageId={props.pageId} /> : null}
      {live ? (
        <div className={painted ? "os-doc-live" : "os-doc-live os-doc-pending"} aria-hidden={painted ? undefined : true}>
          <Impl key={`${field}:${schema.gen}`} {...props} onSchemaMismatch={schema.lock} toolbarEl={toolbarEl} onMounted={() => setPainted(true)} />
        </div>
      ) : null}
    </div>
  );
}
