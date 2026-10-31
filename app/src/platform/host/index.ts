// Omega Star's implementation of the plugin host (`HostV1`, CONTRACT §5.6, §7.1). `installHost()` publishes
// it at `globalThis.__OMEGASTAR_HOST__` at boot, before any plugin loads; plugins reach it via the SDK.
import { useMemo } from "react";
import { createHostData, SDK_VERSION, type HostV1 } from "@exowatt/omegastar-sdk";
import type { BlobIO } from "../../omega/blobs";
import { SERVER_PREFIX, subscribe } from "../../omega/storeEvents";
import { getPlugin, me } from "../api";
import { baseFile } from "../layout/base";
import type { PlatformMe } from "../types";
import { createActorStore } from "./actor";
import { useHostRow, useHostTable } from "./mirror";
import { createNavigator, type Go } from "./navigate";
import { createSettingsStore, usePluginStorageHook, type LoadSettings } from "./plugin";
import { usePluginScope } from "./scope";
import { useHostTheme } from "./theme";
import { showToast } from "./toast";
import { createTransport, type Send } from "./transport";

export { PluginScope, pluginScopeContext, usePluginScope, type PluginScopeProps, type PluginScopeValue } from "./scope";
export { pluginStorage, storagePrefix } from "./plugin";
export { dismissToast, showToast } from "./toast";

/** What the host talks to; tests pass fakes, the app uses the defaults (connect.ts, deep links, the platform API). */
export interface HostDeps {
  send?: Send;
  /** File bytes (coreUpload/coreBlob); default: same-origin fetch on the web, Rust on desktop. */
  blobs?: BlobIO;
  go?: Go;
  me?: () => Promise<PlatformMe>;
  pluginSettings?: LoadSettings;
}

export interface OmegaStarHost extends HostV1 {
  /** Re-fetches mounted SDK hooks of API `slug` (or of the core), e.g. after a ChangeWatch event. */
  invalidate(slug?: string): void;
  /** The plugin runtime pushes each plugin's settings from the layout inputs here. */
  setPluginSettings(id: string, settings: Record<string, unknown>): void;
}

export function createHost(deps: HostDeps = {}): OmegaStarHost {
  const data = createHostData(createTransport(deps.send, Date.now, deps.blobs));
  const actor = createActorStore(deps.me ?? me);
  const settings = createSettingsStore(deps.pluginSettings ?? getPlugin);
  const go = deps.go;
  return {
    v: 1,
    appVersion: baseFile.version,
    sdkVersion: SDK_VERSION,
    ...data,
    useActor: actor.use,
    useTable: useHostTable,
    useRow: useHostRow,
    useNavigate() {
      const id = usePluginScope()?.id ?? null;
      return useMemo(() => createNavigator(id, go), [id]);
    },
    usePluginSettings: settings.use,
    usePluginStorage: usePluginStorageHook,
    useTheme: useHostTheme,
    toast: showToast,
    setPluginSettings: settings.set,
  };
}

let installed: OmegaStarHost | null = null;

/** Creates the window's host once and publishes it at `globalThis.__OMEGASTAR_HOST__`; returns it. */
export function installHost(): OmegaStarHost {
  if (!installed) {
    installed = createHost();
    invalidateOnServerChanges(installed);
  }
  globalThis.__OMEGASTAR_HOST__ = installed;
  return installed;
}

/** Server data the mirror synced (`os/<type>`) re-fetches the mounted core hooks, once per batch. */
function invalidateOnServerChanges(host: OmegaStarHost) {
  let queued = false;
  subscribe(SERVER_PREFIX, () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      host.invalidate();
    });
  });
}

/** The installed host, or null before `installHost()`. */
export const currentHost = (): OmegaStarHost | null => installed;
