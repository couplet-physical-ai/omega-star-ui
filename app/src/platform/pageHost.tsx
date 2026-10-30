// Pages that aren't built in (CONTRACT §6.2): `cfg:<slug>` renders through `os.page`, `plugin:<id>/<page>`
// through the plugin runtime's registry entry; a page whose component isn't there gets a placeholder.
import type { PageProps } from "../pages/types";
import { usePageNode } from "./layout/hooks";
import type { PageNode } from "./layout/types";
import { registerNocode } from "./nocode";
import { pluginName, usePluginNames } from "./plugins/inputs";
import { lazyComponent, useComponent } from "./registry";

// Stage imports this module at startup, so `os.*` (os.page for `cfg:` pages, and os.* sections on any
// page) are registered even when nothing imports platform/index.ts. Idempotent.
registerNocode();

export const isPlatformKind = (kind: string): boolean => kind.startsWith("cfg:") || kind.startsWith("plugin:");

/** The plugin id of a `plugin:<id>/<page>` kind, else null. */
export function pluginOf(kind: string): string | null {
  if (!kind.startsWith("plugin:")) return null;
  const id = kind.slice("plugin:".length).split("/")[0];
  return id || null;
}

/** What a registered page component gets: the usual page props plus its layout node. */
export interface HostedPageProps extends PageProps {
  node: PageNode;
}

export interface PlatformPageProps extends PageProps {
  onClose(): void;
}

function componentRef(kind: string, node: PageNode | null): string | null {
  if (!node) return null;
  return kind.startsWith("cfg:") ? (node.component || "os.page") : node.component;
}

function Missing({ kind, node, onClose }: { kind: string; node: PageNode | null; onClose(): void }) {
  const plugin = pluginOf(kind);
  usePluginNames();
  const title = node?.title ?? kind;
  return (
    <div className="empty stage-problem">
      <div>
        <h2>This page isn't available here</h2>
        <p className="muted">
          {plugin ? `This page came from ${pluginName(node?.plugin ?? plugin)}, which isn't installed.` : `“${title}” isn't in your layout any more.`}
        </p>
        <div className="stage-actions">
          <button className="btn primary" onClick={onClose}>Close page</button>
        </div>
        <details className="stage-details">
          <summary>Details</summary>
          <p className="muted">
            Page type <code>{kind}</code>
          </p>
        </details>
      </div>
    </div>
  );
}

/** A `cfg:` or `plugin:` tab (Stage hands these here; built-in kinds never come). */
export function PlatformPageHost({ onClose, ...props }: PlatformPageProps) {
  const kind = props.tab.page.kind;
  const node = usePageNode(kind);
  const entry = useComponent(componentRef(kind, node));
  if (!entry || !node) return <Missing kind={kind} node={node} onClose={onClose} />;
  const Page = lazyComponent(entry);
  return <Page {...props} node={node} />;
}
