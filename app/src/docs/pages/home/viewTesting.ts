// Test helpers for Docs' list views: the props a page component gets from the stage.

import { vi } from "vitest";
import type { PageProps } from "../../../pages/types";

export function viewProps(kind: string, params?: Record<string, string>): PageProps {
  return {
    tab: { id: `t-${kind}`, page: { kind, params }, title: "", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "operations", name: "Operations", icon: "wrench", color: "blue", lifecycle: null, pinned: [], tabs: [], activeTab: null, split: null },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  };
}
