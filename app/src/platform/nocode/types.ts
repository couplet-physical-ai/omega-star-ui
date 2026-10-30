// What a no-code section gets (the same props SectionList hands any registered section) and its props,
// with `{{params.x}}` / `{{record.*}}` filled in.
import { useMemo } from "react";
import type { LayoutNode } from "../layout/types";
import { fillProps } from "./template";

export interface SectionProps {
  node: LayoutNode;
  /** The page id the section sits on. */
  page: string;
  params: Record<string, string>;
  record?: { kind: string; id: string };
}

/** The node's props with templates filled from the tab's params and the record in view. Stable while their
 *  content is (keyed by JSON), so data hooks below don't refetch on every render. */
export function useNodeProps<P>(p: SectionProps): P {
  const key = JSON.stringify([p.node.props ?? {}, p.params ?? {}, p.record ?? null]);
  return useMemo(() => {
    const [props, params, record] = JSON.parse(key) as [P, Record<string, string>, SectionProps["record"] | null];
    return fillProps(props, { params, record: record ?? undefined });
  }, [key]);
}
