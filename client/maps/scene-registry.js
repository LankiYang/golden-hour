import { hotelScene } from "./hotel-scene.js";

// The startup bundle and the lobby must agree on the native gameplay adapter.
const ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const mapScenes = new Map();

export function registerMapScene(id, adapter) {
  if (typeof id !== "string" || !ID.test(id) || !adapter || typeof adapter.prepare !== "function")
    throw Error("无效的客户端地图适配器。");
  if (mapScenes.has(id)) throw Error("重复的地图适配器 " + id);
  mapScenes.set(id, adapter);
}

export function mapSceneAdapter(id) { return mapScenes.get(id) || null; }

export const nativeScene = hotelScene;
registerMapScene(nativeScene.trainingMap.clientScene, nativeScene);
