import "./dist-DgqHfe2B.js";
//#region \0virtual:mf-localSharedImportMap:__mfe_internal__omegastar_fixture__mf_owner__1
var __mfHostOnly = (name) => async () => {
	throw new Error(`[Module Federation] Shared module '${name}' must be provided by host`);
};
var __mfLazyShares = "__MF_LAZY_CONSUME_ONLY_SHARES__";
var __mfIsLazyShare = (name) => Array.isArray(__mfLazyShares) && __mfLazyShares.includes(name);
var __mfConsumeOnly = (name, version, scope, materialize, shareConfig) => ({
	name,
	version,
	scope: [scope],
	loaded: false,
	materialize: materialize && !__mfIsLazyShare(name),
	lazy: __mfIsLazyShare(name),
	eager: shareConfig.eager,
	from: "omegastar_fixture",
	canLiveRebind: true,
	get: __mfHostOnly(name),
	shareConfig: {
		...shareConfig,
		import: false
	}
});
var usedShared = {
	"react": __mfConsumeOnly("react", "19.3.1", "default", true, {
		singleton: true,
		requiredVersion: "^19.0.0",
		strictVersion: false,
		eager: false
	}),
	"react/jsx-runtime": __mfConsumeOnly("react/jsx-runtime", "19.3.1", "default", true, {
		singleton: true,
		requiredVersion: "^19.0.0",
		strictVersion: false,
		eager: false
	})
};
var usedRemotes = [];
//#endregion
export { usedRemotes, usedShared };
