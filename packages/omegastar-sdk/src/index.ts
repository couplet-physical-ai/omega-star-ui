// @exowatt/omegastar-sdk: the plugin ↔ host contract (CONTRACT §7.1).
export const SDK_VERSION: string = "1.0.0";
export type * from "./types";
export type { HostV1 } from "./host";
export { getHost } from "./host";
export {
  apiClient,
  coreRequest,
  toast,
  useActor,
  useApi,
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
