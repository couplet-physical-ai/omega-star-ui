// The editor entry docs-app mounts: paints DocStatic at once, loads the Tiptap chunk, and swaps to the live editor
// once the Y.Doc is synced and the editor has painted underneath (identical DOM, so no layout shift).
import { useEffect, useMemo, useState, type ComponentType } from "react";
import { DocStatic } from "./DocStatic";
import { yFragmentToJSON } from "../schema/yjson";
import type { DocEditorProps } from "./types";
import type { ImplProps } from "./impl/DocEditorImpl";

let chunk: Promise<{ default: ComponentType<ImplProps> }> | null = null;
let loaded: ComponentType<ImplProps> | null = null;

/** Starts loading the editor chunk (on hover/intent); the promise resolves to the implementation. */
export function preloadDocEditor(): Promise<unknown> {
  chunk ??= import("./impl/DocEditorImpl").then((m) => {
    loaded = m.default;
    return m;
  });
  return chunk;
}

function useImpl(): ComponentType<ImplProps> | null {
  const [impl, setImpl] = useState<ComponentType<ImplProps> | null>(() => loaded);
  useEffect(() => {
    if (impl) return;
    let live = true;
    void preloadDocEditor().then(() => live && setImpl(() => loaded));
    return () => {
      live = false;
    };
  }, [impl]);
  return impl;
}

export function DocEditor(props: DocEditorProps) {
  const Impl = useImpl();
  const [painted, setPainted] = useState(false);
  const [ownSlot, setOwnSlot] = useState<HTMLElement | null>(null);
  const reserveSlot = props.toolbar !== false && !props.readOnly && props.toolbarSlot === undefined;
  const toolbarEl = props.toolbar === false ? null : (props.toolbarSlot ?? ownSlot);
  const live = !!Impl && props.synced;
  const showStatic = !live || !painted;
  const field = props.field ?? "default";
  const staticDoc = useMemo(() => {
    if (!showStatic) return null;
    const frag = props.ydoc.getXmlFragment(field);
    return props.synced && frag.length ? yFragmentToJSON(frag) : props.initial;
  }, [showStatic, props.ydoc, props.synced, props.initial, field]);
  return (
    <div className="os-doc-host">
      {reserveSlot ? <div className="os-toolbar-slot" ref={setOwnSlot} /> : null}
      {showStatic ? <DocStatic doc={staticDoc} width={props.width} services={props.services} pageId={props.pageId} /> : null}
      {live ? (
        <div className={painted ? "os-doc-live" : "os-doc-live os-doc-pending"} aria-hidden={painted ? undefined : true}>
          <Impl key={`${field}`} {...props} toolbarEl={toolbarEl} onMounted={() => setPainted(true)} />
        </div>
      ) : null}
    </div>
  );
}
