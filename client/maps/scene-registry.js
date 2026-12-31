import { hotelScene } from "./hotel-scene.js";
import { registerMapScene } from "../content-capabilities.js";
export { mapSceneAdapter, registerMapScene } from "../content-capabilities.js";

// The startup bundle and the lobby must agree on the native gameplay adapter.
export const nativeScene = hotelScene;
registerMapScene(nativeScene.trainingMap.clientScene, nativeScene);
