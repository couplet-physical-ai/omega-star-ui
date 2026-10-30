//#region \0virtual:mf:__mfe_internal__omegastar_fixture__mf_owner__142405911575145__loadShare__react__loadShare__.js
var __mfPromiseGlobalKey$1 = "__mf_init__virtual:mf:__mfe_internal__omegastar_fixture__mf_owner__142405911575145__mf_v__runtimeInit__mf_v__.js__";
var __mfPromiseState$1 = globalThis[__mfPromiseGlobalKey$1];
if (!__mfPromiseState$1) {
	let initResolve, initReject;
	const initPromise = new Promise((re, rj) => {
		initResolve = re;
		initReject = rj;
	});
	__mfPromiseState$1 = globalThis[__mfPromiseGlobalKey$1] = {
		initPromise,
		initResolve,
		initReject
	};
}
var initPromise$1 = __mfPromiseState$1.initPromise;
var __mfCacheGlobalKey$1 = "__mf_module_cache__";
globalThis[__mfCacheGlobalKey$1] ||= {
	share: {},
	remote: {}
};
globalThis[__mfCacheGlobalKey$1].share ||= {};
globalThis[__mfCacheGlobalKey$1].remote ||= {};
var __mfModuleCache$1 = globalThis[__mfCacheGlobalKey$1];
var __mfTrackPendingShareLoad$1 = (promise) => {
	const pendingShareLoads = __mfModuleCache$1.pendingShareLoads ||= [];
	pendingShareLoads.push(promise);
	const cleanup = () => {
		const index = pendingShareLoads.indexOf(promise);
		if (index !== -1) pendingShareLoads.splice(index, 1);
	};
	promise.then(cleanup, cleanup);
	return promise;
};
for (const __mfShareKey of Object.keys(__mfModuleCache$1.share)) if (__mfShareKey.startsWith("default:")) {
	const __mfLegacyShareKey = __mfShareKey.slice(8);
	if (__mfModuleCache$1.share[__mfLegacyShareKey] === void 0) __mfModuleCache$1.share[__mfLegacyShareKey] = __mfModuleCache$1.share[__mfShareKey];
} else if (!__mfShareKey.includes(":")) {
	const __mfDefaultShareKey = "default:" + __mfShareKey;
	if (__mfModuleCache$1.share[__mfDefaultShareKey] === void 0) __mfModuleCache$1.share[__mfDefaultShareKey] = __mfModuleCache$1.share[__mfShareKey];
}
var __mfReadSharedCache$1 = (cache, descriptor) => {
	const value = cache[descriptor.canonical];
	if (value !== void 0) return value;
	const aliases = descriptor.aliases || [];
	for (const alias of aliases) {
		if (!Object.prototype.hasOwnProperty.call(cache, alias)) continue;
		const aliasValue = cache[alias];
		if (aliasValue !== void 0) {
			cache[descriptor.canonical] = aliasValue;
			return aliasValue;
		}
	}
};
var __mf_0$1;
var __mfApplyHostProvidedExports$1 = (exportModule) => {
	__mf_0$1 = exportModule["useState"];
	exportModule.default;
};
var exportModule$1 = __mfReadSharedCache$1(__mfModuleCache$1.share, {
	"canonical": "default:react",
	"aliases": ["react"]
});
if (exportModule$1 === void 0) __mfTrackPendingShareLoad$1(initPromise$1.then(() => {
	exportModule$1 = __mfReadSharedCache$1(__mfModuleCache$1.share, {
		"canonical": "default:react",
		"aliases": ["react"]
	});
	if (exportModule$1 === void 0 && typeof __mfPromiseState$1.loadLazyShares === "function") return __mfPromiseState$1.loadLazyShares(["react"]).then(() => {
		exportModule$1 = __mfReadSharedCache$1(__mfModuleCache$1.share, {
			"canonical": "default:react",
			"aliases": ["react"]
		});
	});
}).then(() => {
	if (exportModule$1 === void 0) throw new Error("[Module Federation] Shared module react was imported before federation bootstrap finished.");
	__mfApplyHostProvidedExports$1(exportModule$1);
}));
else __mfApplyHostProvidedExports$1(exportModule$1);
//#endregion
//#region \0virtual:mf:__mfe_internal__omegastar_fixture__mf_owner__142405911575145__loadShare__react_mf_1_jsx_mf_2_runtime__loadShare__.js
var __mfPromiseGlobalKey = "__mf_init__virtual:mf:__mfe_internal__omegastar_fixture__mf_owner__142405911575145__mf_v__runtimeInit__mf_v__.js__";
var __mfPromiseState = globalThis[__mfPromiseGlobalKey];
if (!__mfPromiseState) {
	let initResolve, initReject;
	const initPromise = new Promise((re, rj) => {
		initResolve = re;
		initReject = rj;
	});
	__mfPromiseState = globalThis[__mfPromiseGlobalKey] = {
		initPromise,
		initResolve,
		initReject
	};
}
var initPromise = __mfPromiseState.initPromise;
var __mfCacheGlobalKey = "__mf_module_cache__";
globalThis[__mfCacheGlobalKey] ||= {
	share: {},
	remote: {}
};
globalThis[__mfCacheGlobalKey].share ||= {};
globalThis[__mfCacheGlobalKey].remote ||= {};
var __mfModuleCache = globalThis[__mfCacheGlobalKey];
var __mfTrackPendingShareLoad = (promise) => {
	const pendingShareLoads = __mfModuleCache.pendingShareLoads ||= [];
	pendingShareLoads.push(promise);
	const cleanup = () => {
		const index = pendingShareLoads.indexOf(promise);
		if (index !== -1) pendingShareLoads.splice(index, 1);
	};
	promise.then(cleanup, cleanup);
	return promise;
};
for (const __mfShareKey of Object.keys(__mfModuleCache.share)) if (__mfShareKey.startsWith("default:")) {
	const __mfLegacyShareKey = __mfShareKey.slice(8);
	if (__mfModuleCache.share[__mfLegacyShareKey] === void 0) __mfModuleCache.share[__mfLegacyShareKey] = __mfModuleCache.share[__mfShareKey];
} else if (!__mfShareKey.includes(":")) {
	const __mfDefaultShareKey = "default:" + __mfShareKey;
	if (__mfModuleCache.share[__mfDefaultShareKey] === void 0) __mfModuleCache.share[__mfDefaultShareKey] = __mfModuleCache.share[__mfShareKey];
}
var __mfReadSharedCache = (cache, descriptor) => {
	const value = cache[descriptor.canonical];
	if (value !== void 0) return value;
	const aliases = descriptor.aliases || [];
	for (const alias of aliases) {
		if (!Object.prototype.hasOwnProperty.call(cache, alias)) continue;
		const aliasValue = cache[alias];
		if (aliasValue !== void 0) {
			cache[descriptor.canonical] = aliasValue;
			return aliasValue;
		}
	}
};
var __mf_0;
var __mf_1;
var __mfApplyHostProvidedExports = (exportModule) => {
	__mf_0 = exportModule["jsx"];
	__mf_1 = exportModule["jsxs"];
	exportModule.default;
};
var exportModule = __mfReadSharedCache(__mfModuleCache.share, {
	"canonical": "default:react/jsx-runtime",
	"aliases": ["react/jsx-runtime"]
});
if (exportModule === void 0) __mfTrackPendingShareLoad(initPromise.then(() => {
	exportModule = __mfReadSharedCache(__mfModuleCache.share, {
		"canonical": "default:react/jsx-runtime",
		"aliases": ["react/jsx-runtime"]
	});
	if (exportModule === void 0 && typeof __mfPromiseState.loadLazyShares === "function") return __mfPromiseState.loadLazyShares(["react/jsx-runtime"]).then(() => {
		exportModule = __mfReadSharedCache(__mfModuleCache.share, {
			"canonical": "default:react/jsx-runtime",
			"aliases": ["react/jsx-runtime"]
		});
	});
}).then(() => {
	if (exportModule === void 0) throw new Error("[Module Federation] Shared module react/jsx-runtime was imported before federation bootstrap finished.");
	__mfApplyHostProvidedExports(exportModule);
}));
else __mfApplyHostProvidedExports(exportModule);
//#endregion
//#region src/platform/plugins/fixture/src/Hello.js
function Hello({ name = "plugin" }) {
	const [n, setN] = __mf_0$1(0);
	return __mf_1("button", {
		type: "button",
		"data-testid": "fixture-hello",
		onClick: () => setN(n + 1),
		children: [__mf_0("span", { children: `Hello, ${name}` }), ` · clicked ${n}`]
	});
}
//#endregion
export { Hello as default };
