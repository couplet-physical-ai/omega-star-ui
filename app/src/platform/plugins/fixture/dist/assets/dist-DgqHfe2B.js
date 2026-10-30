import { a as setGlobalFederationConstructor, n as ModuleFederation, o as setGlobalFederationInstance, r as getGlobalFederationConstructor, t as getGlobalFederationInstance } from "./utils-CrmWuDfx.js";
//#region node_modules/@module-federation/runtime/dist/index.js
function createInstance(options) {
	const instance = new ((getGlobalFederationConstructor()) || ModuleFederation)({
		id: `${options.name}@${options.version || Date.now()}`,
		...options
	});
	setGlobalFederationInstance(instance);
	return instance;
}
var FederationInstance = null;
function init(options) {
	const instance = getGlobalFederationInstance(options.name, options.version);
	const normalizedOptions = {
		...options,
		id: options.id || ""
	};
	if (!instance) {
		FederationInstance = createInstance(normalizedOptions);
		return FederationInstance;
	} else {
		instance.initOptions(normalizedOptions);
		if (!FederationInstance) FederationInstance = instance;
		return instance;
	}
}
setGlobalFederationConstructor(ModuleFederation);
//#endregion
export { init as t };
