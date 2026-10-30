// @exowatt/omegastar-plugin: the Vite preset, the bundle/digest helpers Omegastar agrees with, and the CLI.
export { omegastarPlugin, omegastarPlugin as default, federationOptions, loadManifest, sharedRanges, DEFAULT_PORT, type OmegastarPluginOptions } from "./preset";
export { buildIndex, bundleProblems, contentType, pathProblem, readBundleDir, BUNDLE_SCHEMA, CONTENT_TYPES, LIMITS, MANIFEST_FILE } from "./bundle";
export type { BuiltIndex, BundleDir, BundleFile, BundleIndex, IndexEntry } from "./bundle";
export { canonicalJson, sha256Hex } from "./canonical";
export { validateManifest, formatProblems, MANIFEST_SCHEMA, EXPOSE_KINDS, type PluginManifest, type Problem, type ExposeKind } from "./manifest";
export { checkSharedRanges, pluginShared, packageOf, parseHostShared, HOST_SHARED, SHARED_MODULES, type SharedRanges } from "./shared";
export { satisfies, isValidRange, isStrictVersion, parseVersion } from "./semver";
export { packProject, validateProject, apiSpecs, unscopedSelectors, type Packed, type Report } from "./project";
export { zip, type ZipEntry } from "./zip";
export { runCli, USAGE } from "./cli/index";
