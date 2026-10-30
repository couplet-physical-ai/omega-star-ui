// owned by T-09
// Every plugin render (CONTRACT §5.6): Suspense + an error boundary, so a failed import or render shows a
// compact card "<Plugin> couldn't load · Retry · Details", never a blank page or a crashed shell.
import { Component, Suspense, use, useEffect, useMemo, useState, type ComponentType, type ReactNode } from "react";
import type { PluginInput } from "../layout/types";
import { markPluginPageOpened, openPluginSettings, updatePluginNow } from "./actions";
import { PluginLoadError } from "./compat";
import { devPluginInput, useDevPlugins } from "./dev";
import { isLoadable, pluginInput, pluginLatest, pluginName, usePluginInputs, usePluginNames } from "./inputs";
import { exposeKey, loadPluginComponent } from "./loader";
import { pluginScopeContext, type PluginScope } from "./scope";
import "./plugins.css";

interface BoundaryProps {
  plugin: string;
  version?: string;
  /** A name for the card (the manifest's, else the id). */
  name?: string;
  onRetry?(): void;
  children: ReactNode;
}

export class PluginBoundary extends Component<BoundaryProps, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  componentDidCatch(error: unknown) {
    console.error(`[plugins] ${this.props.plugin}@${this.props.version ?? "?"} failed`, error);
  }
  retry = () => {
    this.props.onRetry?.();
    this.setState({ error: null });
  };
  render() {
    const { error } = this.state;
    if (error === null) return <Suspense fallback={<PluginLoading />}>{this.props.children}</Suspense>;
    return <PluginFailed name={this.props.name ?? this.props.plugin} version={this.props.version} error={error} onRetry={this.retry} />;
  }
}

function PluginLoading() {
  return <div className="plg-loading" role="status" aria-label="Loading plugin" />;
}

/** A tab or section of a plugin this person no longer has (uninstalled, or a restored tab): a calm placeholder. */
export function PluginNotInstalled({ name }: { name: string }) {
  return (
    <div className="plg-failed is-missing" role="status">
      <div className="plg-failed-line">
        <b>{name} isn't installed</b>
        <button type="button" className="btn ghost" onClick={openPluginSettings}>
          Plugins…
        </button>
      </div>
      <p className="muted">Install it again from Settings › Plugins to see this page.</p>
    </div>
  );
}

function PluginFailed({ name, version, error, onRetry }: { name: string; version?: string; error: unknown; onRetry(): void }) {
  if (error instanceof PluginLoadError && error.code === "not_installed") return <PluginNotInstalled name={name} />;
  const needsNewer = error instanceof PluginLoadError && error.code === "needs_newer";
  const detail = error instanceof Error ? error.message : String(error);
  return (
    <div className="plg-failed" role="alert">
      <div className="plg-failed-line">
        <b>{needsNewer ? `${name} needs a newer Omega Star` : `${name} couldn't load`}</b>
        {!needsNewer && (
          <button type="button" className="btn ghost" onClick={onRetry}>
            Retry
          </button>
        )}
      </div>
      <details>
        <summary>Details</summary>
        <p className="muted">
          {version ? `Version ${version}. ` : ""}
          {detail}
        </p>
      </details>
    </div>
  );
}

const loads = new Map<string, Promise<ComponentType<any>>>();

function Loaded({ at, plugin, expose, props }: { at: string; plugin: string; expose: string; props: Record<string, unknown> }) {
  let p = loads.get(at);
  if (!p) loads.set(at, (p = loadPluginComponent(plugin, expose)));
  const C = use(p);
  return <C {...props} />;
}

function useInput(plugin: string): { input?: PluginInput; dev: boolean; name: string } {
  usePluginInputs();
  usePluginNames();
  const devs = useDevPlugins();
  const dev = devPluginInput(plugin);
  const name = devs.find((d) => d.manifest?.id === plugin)?.manifest?.name ?? pluginName(plugin);
  return { input: dev?.input ?? pluginInput(plugin), dev: !!dev, name };
}

/** On a plugin's page while a newer version is out: it keeps running the installed one until Update. */
function UpdateBanner({ plugin, name }: { plugin: string; name: string }) {
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const next = pluginLatest(plugin);
  const run = () => {
    setState("busy");
    updatePluginNow(plugin).then(() => setState("idle"), () => setState("failed"));
  };
  return (
    <div className="plg-update" role="status">
      <span>{state === "failed" ? `Couldn't update ${name}. Try again from Settings › Plugins.` : next ? `${name} ${next} is out.` : `A newer ${name} is out.`}</span>
      <button type="button" className="btn primary" disabled={state === "busy"} onClick={run}>
        {state === "busy" ? "Updating…" : "Update"}
      </button>
    </div>
  );
}

/** A plugin's expose, rendered inside its boundary and scope; Retry forgets the failed load and tries again. */
export function PluginMount({ plugin, expose, props }: { plugin: string; expose: string; props: Record<string, unknown> }) {
  const [attempt, setAttempt] = useState(0);
  const { input, dev, name } = useInput(plugin);
  const at = `${plugin}@${input && isLoadable(input) ? input.digest : "-"}/${exposeKey(expose)}`;
  const settings = input?.settings;
  const scope = useMemo<PluginScope>(() => ({ id: plugin, version: input?.version ?? "", settings: settings ?? {}, dev }), [plugin, input?.version, settings, dev]);
  const Scope = pluginScopeContext();
  const page = (props.node as { source?: string; id?: string } | undefined)?.source === "plugin" ? (props.node as { id: string }).id : null;
  useEffect(() => void (page && markPluginPageOpened(page)), [page]);
  const retry = () => {
    loads.delete(at);
    setAttempt((n) => n + 1);
  };
  return (
    <div className={`plg-mount${dev ? " is-dev" : ""}`} data-plugin={plugin}>
      {dev && <span className="plg-dev-badge" title="Loaded from a dev server on this device">DEV</span>}
      {page && !dev && input?.status === "update" && <UpdateBanner plugin={plugin} name={name} />}
      <PluginBoundary key={`${at}#${attempt}`} plugin={plugin} name={name} version={input?.version} onRetry={retry}>
        <Scope.Provider value={scope}>
          <Loaded at={at} plugin={plugin} expose={expose} props={props} />
        </Scope.Provider>
      </PluginBoundary>
    </div>
  );
}
