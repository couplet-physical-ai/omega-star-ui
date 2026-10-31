// The host side of the contract: Omega Star publishes `globalThis.__OMEGASTAR_HOST__` before it loads
// any plugin, and every SDK function calls through it, so plugins never see a token (CONTRACT §5.6, §7.1).
import type {
  Actor,
  CollectionState,
  CoreBlob,
  DataState,
  HttpMethod,
  Navigator,
  PluginStorage,
  RecordState,
  ToastOptions,
  UploadData,
  UploadOptions,
} from "./types";

/** What a host implements (version 1). The `use*` members are React hooks and follow the hook rules. */
export interface HostV1 {
  v: 1;
  /** The Omega Star client version ("0.5.0") and the SDK version it implements ("1.0.0"). */
  appVersion: string;
  sdkVersion: string;
  useActor(): Actor | null;
  /** One config-API call: `path` is relative to `/api/v1/x/<slug>/` (e.g. `requests/<id>`). */
  apiRequest<T>(slug: string, method: HttpMethod, path: string, body?: unknown): Promise<T>;
  /** Calls endpoint `name` with the method its spec declares (query endpoints: GET with params). */
  apiCall<T>(slug: string, name: string, args?: Record<string, unknown>): Promise<T>;
  useCollection<T>(slug: string, collection: string, query?: Record<string, string | number>): CollectionState<T>;
  useRecord<T>(slug: string, collection: string, id: string | null): RecordState<T>;
  useEndpoint<T>(slug: string, name: string, params?: Record<string, unknown>, opts?: { skip?: boolean }): DataState<T>;
  useTable<T>(kind: string): readonly T[];
  useRow<T>(kind: string, id: string | null): T | null;
  useCoreQuery<T>(path: string, query?: Record<string, string | number | boolean>): DataState<T>;
  /** A core Omegastar call: `path` is relative to `/api/v1` (e.g. `/parts?limit=5`). */
  coreRequest<T>(method: HttpMethod, path: string, body?: unknown): Promise<T>;
  /** Stores a file as the signed-in person (`POST /api/v1/blobs`, at most 64 MiB). Since SDK 1.1 / Omega Star 0.6. */
  coreUpload(data: UploadData, opts?: UploadOptions): Promise<CoreBlob>;
  /** A stored file's bytes and type (`GET /api/v1/blobs/<id>/content`). Since SDK 1.1 / Omega Star 0.6. */
  coreBlob(id: string): Promise<Blob>;
  useNavigate(): Navigator;
  /** The calling plugin's settings and device-local storage (the host knows which plugin renders). */
  usePluginSettings<T>(): T;
  usePluginStorage(): PluginStorage;
  useTheme(): { theme: "light" | "dark" };
  toast(text: string, opts?: ToastOptions): void;
}

declare global {
  var __OMEGASTAR_HOST__: HostV1 | undefined;
}

/** The host this plugin runs in. Throws when there is none (rendered outside Omega Star, or a test without a fake host). */
export function getHost(): HostV1 {
  const host = globalThis.__OMEGASTAR_HOST__;
  if (!host) {
    throw new Error(
      "@exowatt/omegastar-sdk: no Omega Star host (globalThis.__OMEGASTAR_HOST__ is not set). Render plugins inside Omega Star, or use renderWithHost from @exowatt/omegastar-sdk/testing.",
    );
  }
  if (host.v !== 1) throw new Error(`@exowatt/omegastar-sdk: host speaks v${String(host.v)}, this SDK needs v1`);
  return host;
}
