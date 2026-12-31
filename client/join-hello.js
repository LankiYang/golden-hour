// Room identifiers stay inside the lobby/transport protocol; players select a room.
export function joinHello(mode, name, room, selection = {}, identity = {}) {
  const config = {};
  if (typeof selection.mapId === "string" && selection.mapId) config.mapId = selection.mapId;
  if (typeof selection.modeId === "string" && selection.modeId) config.modeId = selection.modeId;
  if (typeof identity.uid === "string" && identity.uid.trim()) config.uid = identity.uid.trim();
  if (mode === "quick") return { name, quick: true, ...config };
  // Older deployed servers require this constant flag to list a created room.
  if (mode === "create") return { name, create: true, public: true, ...config };
  if (mode !== "listed" || typeof room !== "string" || !room) throw Error("请从大厅选择房间。");
  return { name, room, ...config };
}
