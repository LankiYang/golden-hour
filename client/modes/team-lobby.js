export function teamLobby(room) {
  return Array.from({ length: room.teamCount || 2 }, (_, id) => ({
    id, name: id === 0 ? '先锋' : id === 1 ? '余烬' : `队伍 ${id + 1}`,
    capacity: room.teamSize || Math.floor(room.capacity / (room.teamCount || 2)),
  }));
}

export function defusalLobby(room) {
  return ['进攻方', '防守方'].map((name,id) => ({ name, id, capacity: room.teamSize || 5 }));
}
