// omega/data: the shared Omegastar backend for pages (docs/omegastar-ui.md). Import hooks from
// here; `data` (also window.omega.data) is the imperative client under them.

export { data, setDataBackend, type OmegaData } from "./client";
export { mirror, MirrorStore, type LocalChange, type LocalHandle, type MirrorMeta } from "./mirror";
export { useIndex, useLookup, useMirrorMeta, useOsStatus, usePending, useRow, useTable, useTypeVersion, useWrite, type UseWriteOpts, type WriteState } from "./hooks";
export { useQuery, clearQueries, typeOfPath, type QueryState, type UseQueryOpts } from "./query";
export { OsError, parseOsError, toOsError, uuidv7, type DataBackend, type QueryOpts, type WriteOpts } from "./backend";
export * from "./types";
