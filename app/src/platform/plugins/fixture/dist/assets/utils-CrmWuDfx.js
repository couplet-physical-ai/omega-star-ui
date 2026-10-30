//#region \0virtual:mf-external-runtime-core
function __mfGetExternalRuntimeCore() {
	const mod = globalThis._FEDERATION_RUNTIME_CORE;
	if (!mod) throw new Error("[Module Federation] experiments.externalRuntime is enabled, but globalThis._FEDERATION_RUNTIME_CORE is missing. Enable experiments.provideExternalRuntime on the host consumer.");
	return mod;
}
function __mfCreateLazyRuntimeCoreFunction(exportName) {
	const target = function(...args) {
		return Reflect.apply(__mfGetExternalRuntimeCore()[exportName], this, args);
	};
	return new Proxy(target, {
		get(_target, prop) {
			if (prop === "__mf_is_external_runtime_core_export") return true;
			if (prop === "then") return void 0;
			const value = __mfGetExternalRuntimeCore()[exportName];
			if (prop === "prototype") return value?.prototype;
			if (prop === Symbol.hasInstance) return (instance) => instance instanceof value;
			if (value == null) return value;
			const inner = Reflect.get(value, prop, value);
			return typeof inner === "function" ? inner.bind(value) : inner;
		},
		set(_target, prop, nextValue) {
			__mfGetExternalRuntimeCore()[exportName][prop] = nextValue;
			return true;
		},
		has(_target, prop) {
			if (prop === "then" || prop === "__mf_is_external_runtime_core_export") return prop === "__mf_is_external_runtime_core_export";
			const mod = globalThis._FEDERATION_RUNTIME_CORE;
			if (!mod) return false;
			return prop in Object(mod[exportName]);
		},
		ownKeys() {
			const mod = globalThis._FEDERATION_RUNTIME_CORE;
			if (!mod) return [];
			return Reflect.ownKeys(Object(mod[exportName]));
		},
		getOwnPropertyDescriptor(_target, prop) {
			if (prop === "then") return void 0;
			const mod = globalThis._FEDERATION_RUNTIME_CORE;
			if (!mod) return void 0;
			return Object.getOwnPropertyDescriptor(Object(mod[exportName]), prop);
		},
		apply(_target, thisArg, args) {
			return Reflect.apply(__mfGetExternalRuntimeCore()[exportName], thisArg, args);
		},
		construct(_target, args) {
			const Ctor = __mfGetExternalRuntimeCore()[exportName];
			return new Ctor(...args);
		}
	});
}
function __mfCreateLazyRuntimeCoreObject(exportName) {
	return new Proxy(Object.create(null), {
		get(_target, prop) {
			if (prop === "__mf_is_external_runtime_core_export") return true;
			if (prop === "then") return void 0;
			const value = __mfGetExternalRuntimeCore()[exportName];
			const inner = Reflect.get(value, prop, value);
			return typeof inner === "function" ? inner.bind(value) : inner;
		},
		set(_target, prop, nextValue) {
			__mfGetExternalRuntimeCore()[exportName][prop] = nextValue;
			return true;
		},
		has(_target, prop) {
			if (prop === "then" || prop === "__mf_is_external_runtime_core_export") return prop === "__mf_is_external_runtime_core_export";
			const mod = globalThis._FEDERATION_RUNTIME_CORE;
			return !!mod && prop in Object(mod[exportName]);
		},
		ownKeys() {
			const mod = globalThis._FEDERATION_RUNTIME_CORE;
			return mod ? Reflect.ownKeys(Object(mod[exportName])) : [];
		},
		getOwnPropertyDescriptor(_target, prop) {
			if (prop === "then") return void 0;
			const mod = globalThis._FEDERATION_RUNTIME_CORE;
			if (!mod) return void 0;
			const descriptor = Object.getOwnPropertyDescriptor(Object(mod[exportName]), prop);
			return descriptor && {
				...descriptor,
				configurable: true
			};
		}
	});
}
var CurrentGlobal = /*#__PURE__*/ __mfCreateLazyRuntimeCoreObject("CurrentGlobal");
var ModuleFederation = /*#__PURE__*/ __mfCreateLazyRuntimeCoreFunction("ModuleFederation");
var getGlobalFederationConstructor = /*#__PURE__*/ __mfCreateLazyRuntimeCoreFunction("getGlobalFederationConstructor");
var helpers = /*#__PURE__*/ __mfCreateLazyRuntimeCoreObject("helpers");
var setGlobalFederationConstructor = /*#__PURE__*/ __mfCreateLazyRuntimeCoreFunction("setGlobalFederationConstructor");
var setGlobalFederationInstance = /*#__PURE__*/ __mfCreateLazyRuntimeCoreFunction("setGlobalFederationInstance");
//#endregion
//#region node_modules/@module-federation/runtime/dist/utils.js
function getBuilderId() {
	return typeof FEDERATION_BUILD_IDENTIFIER !== "undefined" ? FEDERATION_BUILD_IDENTIFIER : "";
}
function getGlobalFederationInstance(name, version) {
	const buildId = getBuilderId();
	return CurrentGlobal.__FEDERATION__.__INSTANCES__.find((GMInstance) => {
		if (buildId && GMInstance.options.id === buildId) return true;
		if (GMInstance.options.name === name && !GMInstance.options.version && !version) return true;
		if (GMInstance.options.name === name && version && GMInstance.options.version === version) return true;
		return false;
	});
}
//#endregion
export { setGlobalFederationConstructor as a, helpers as i, ModuleFederation as n, setGlobalFederationInstance as o, getGlobalFederationConstructor as r, getGlobalFederationInstance as t };
