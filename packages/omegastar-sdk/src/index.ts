// @exowatt/omegastar-sdk: the plugin ↔ host contract (CONTRACT §7.1). Plugin code uses the hooks;
// host implementers use `HostV1`, `createHostData` and the error helpers.
export { SDK_VERSION } from "./version";
export type * from "./types";
export type { HostV1 } from "./host";
export { getHost } from "./host";
export { createHostData, queryString, stableKey, type HostData, type HostTransport } from "./kit";
export { OmegastarRequestError, toOmegastarError, toRequestError } from "./errors";
export { checkBlobId, inertBlob, inlineBlobType, MAX_UPLOAD_BYTES } from "./files";
export {
  apiClient,
  coreBlob,
  coreRequest,
  coreUpload,
  toast,
  useActor,
  useApi,
  useBlobUrl,
  useCollection,
  useCoreQuery,
  useEndpoint,
  useMutation,
  useNavigate,
  usePluginSettings,
  usePluginStorage,
  useRecord,
  useRow,
  useTable,
  useTheme,
} from "./hooks";
