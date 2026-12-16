/** Explicit cross-domain API. Keep implementation imports local. */
export { assetBase } from "./appEngine/assetBase";
export { describeWarmState, type CadEngineWarmState } from "./appEngine/cadEngineWarm";
export { registerServiceWorker } from "./appEngine/register";
export { readPreference, storePreference } from "./preferences/viewPreferences";
