// owned by T-09
// The host's props → the SDK's (CONTRACT §7.1). Sections (SectionList) and widgets already get the SDK shape;
// a page gets the Stage's page props, which carry the tab rather than its params.
import type { PluginPageProps } from "@exowatt/omegastar-sdk";
import { omega } from "../../omega";
import type { HostedPageProps } from "../pageHost";

const isHostedPage = (p: Record<string, unknown>): p is Record<string, unknown> & HostedPageProps =>
  typeof p.tab === "object" && p.tab !== null && typeof p.setTitle === "function";

function pageProps(p: HostedPageProps): PluginPageProps {
  return {
    params: p.tab.page.params ?? {},
    setParams: p.setParams,
    setTitle: p.setTitle,
    open: (ref, opts) => void (opts?.newTab ? omega.open(ref) : p.open(ref)),
    visible: p.visible,
    space: { id: p.space.id, title: p.space.name },
    node: p.node,
  };
}

/** The props a plugin component receives, whatever renders it. */
export function pluginProps(p: Record<string, unknown>): Record<string, unknown> {
  return isHostedPage(p) ? { ...pageProps(p) } : p;
}
