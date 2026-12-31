package game

import (
	"bytes"
	"encoding/binary"
	"math"
	"sort"
)

const SnapshotHeader = 24
const SnapshotPlayer = 64
const snapshotZombie = 14

// Encode each negotiated representation once per view, even in mixed rooms.
type snapshotBatch struct {
	base, withAcks, compact []byte
}

func (b *snapshotBatch) packet(r *Room, p *Player) []byte {
	packet := b.base
	if p.shotAcks {
		if b.withAcks == nil {
			b.withAcks = snapshotWithShotAcks(r, b.base)
		}
		packet = b.withAcks
		if p.compactSnapshots {
			if b.compact == nil {
				b.compact = compactSnapshot(b.withAcks)
			}
			packet = b.compact
		}
	}
	return snapshotForWeaponProtocol(packet, p.WeaponProtocol)
}

// Waiting seats need heartbeats for the snapshot watchdog. Older clients
// start the outro from either the reliable room message or the phase byte.
// Project the uncompressed frame before adding acks or encoding it.
func waitingSnapshot(base []byte) []byte {
	view := bytes.Clone(base)
	view[12] = 0       // lobby
	clear(view[14:22]) // team scores and remaining time
	view[22] = 0xff    // no winner
	for i := 0; i < int(view[13]); i++ {
		off := SnapshotHeader + i*SnapshotPlayer
		clear(view[off+46 : off+52]) // kills, deaths and score
	}
	return view
}

// Kind 4 appends one shot acknowledgement per player in snapshot order.
// Legacy peers keep receiving the exact original kind 2 bytes.
func snapshotWithShotAcks(r *Room, snapshot []byte) []byte {
	count := int(snapshot[13])
	data := make([]byte, len(snapshot)+4*count)
	copy(data, snapshot)
	data[3] = 4
	for i := 0; i < count; i++ {
		offset := SnapshotHeader + i*SnapshotPlayer
		p := r.Players[binary.LittleEndian.Uint32(snapshot[offset:])]
		ack := p.shotReceived
		if pending := p.pendingShot; pending != nil && pending.command.ShotSeq != 0 {
			ack = pending.command.ShotSeq - 1
		}
		binary.LittleEndian.PutUint32(data[len(snapshot)+4*i:], ack)
	}
	return data
}

func legacyWeaponSnapshot(snapshot []byte) []byte {
	return snapshotForWeaponProtocol(snapshot, 1)
}

func snapshotForWeaponProtocol(snapshot []byte, version int) []byte {
	if version >= len(weaponProtocolLimits) {
		return snapshot
	}
	return legacyWeaponSnapshotLimit(snapshot, weaponProtocolLimits[max(version, 1)-1])
}

func legacyWeaponSnapshotLimit(snapshot []byte, maxWeapons int) []byte {
	count := int(snapshot[13])
	var compatible []byte
	for i := 0; i < count; i++ {
		offset := SnapshotHeader + i*SnapshotPlayer + 58
		if int(snapshot[offset]) >= maxWeapons {
			if compatible == nil {
				compatible = append([]byte(nil), snapshot...)
			}
			compatible[offset] = 0
		}
	}
	if compatible == nil {
		return snapshot
	}
	return compatible
}

// Both ten-player PvP and four-player co-op frames fit under 1200 bytes.
func (h *Hub) snapshot(r *Room) []byte {
	ids := make([]int, 0, len(r.Players))
	for id := range r.Players {
		ids = append(ids, int(id))
	}
	sort.Ints(ids)
	var zombies []zombieActor
	if mode, ok := r.Mode.(*zombieCoop); ok && r.Phase == "live" {
		zombies = mode.actors
	}
	playerEnd := SnapshotHeader + len(ids)*SnapshotPlayer
	b := make([]byte, playerEnd+len(zombies)*snapshotZombie)
	u16 := func(i int, v int) { binary.LittleEndian.PutUint16(b[i:], uint16(clamp(float64(v), 0, 65535))) }
	u32 := func(i int, v uint32) { binary.LittleEndian.PutUint32(b[i:], v) }
	f32 := func(i int, v float64) { u32(i, math.Float32bits(float32(v))) }
	u16(0, 0x4748)
	b[2] = 1
	b[3] = 2
	u32(4, h.TickID)
	u32(8, uint32(h.Now*1000))
	b[12] = map[string]byte{"lobby": 0, "countdown": 1, "live": 2, "over": 3}[r.Phase]
	b[13] = byte(len(ids))
	u16(14, r.Scores[0])
	u16(16, r.Scores[1])
	u32(18, uint32(math.Max(0, r.EndAt-h.Now)*1000))
	b[22] = byte(int8(r.Winner))
	b[23] = byte(len(zombies))
	for i, id := range ids {
		p := r.Players[uint32(id)]
		off := SnapshotHeader + i*SnapshotPlayer
		u32(off, p.ID)
		u32(off+4, p.Ack)
		for j, v := range []float64{p.Motion.Pos.X, p.Motion.Pos.Y, p.Motion.Pos.Z, p.Motion.Vel.X, p.Motion.Vel.Y, p.Motion.Vel.Z, p.Yaw, p.Pitch} {
			f32(off+8+j*4, v)
		}
		u16(off+40, int(math.Ceil(p.HP)))
		u16(off+42, p.Ammo[p.Weapon])
		u16(off+44, p.Reserve[p.Weapon])
		u16(off+46, p.Kills)
		u16(off+48, p.Deaths)
		u16(off+50, p.Score)
		u16(off+52, int(math.Max(0, p.RespawnAt-h.Now)*1000))
		// Zero means the ammo transfer has committed. Do not round down
		// a still-active timer into a premature fireable snapshot.
		if p.ReloadAt > 0 {
			u16(off+54, max(1, int((p.ReloadAt-h.Now)*1000)))
		}
		b[off+56] = byte(p.Team)
		if p.Alive {
			b[off+57] |= 1
		}
		if p.Motion.Crouch {
			b[off+57] |= 2
		}
		if p.Motion.Ground {
			b[off+57] |= 4
		}
		if p.Peer != nil || p.Bot || !p.Disconnected.IsZero() {
			b[off+57] |= 8
		}
		if h.Now < p.ProtectedUntil {
			b[off+57] |= 16
		}
		if p.Motion.JumpHeld {
			b[off+57] |= 32
		}
		if p.Bot {
			b[off+57] |= 64
		}
		if p.Motion.Sliding {
			b[off+57] |= 128
		}
		b[off+58] = byte(p.Weapon)
		b[off+59] = byte(clamp(p.Motion.SlideCooldown*100, 0, 255))
		u16(off+60, int(math.Max(0, p.FireAt-h.Now)*1000))
		u16(off+62, int(p.Motion.SlideTime*1000))
	}
	signed := func(i int, v float64) {
		binary.LittleEndian.PutUint16(b[i:], uint16(int16(math.Round(clamp(v, -32768, 32767)))))
	}
	for i, a := range zombies {
		off := playerEnd + i*snapshotZombie
		u32(off, a.ID)
		signed(off+4, a.pos.X*100)
		signed(off+6, a.pos.Y*100)
		signed(off+8, a.pos.Z*100)
		signed(off+10, a.yaw*(32767/math.Pi))
		b[off+12] = byte(a.kind)
		if a.moving {
			b[off+13] |= 1
		}
		if h.Now < a.attackEnds {
			b[off+13] |= 2
		}
	}
	return b
}

// Negotiate again on resume. Peers requiring legacy slot remapping
// must receive it on the uncompressed layout.
func (p *Player) setSnapshotOptions(hello Hello) {
	p.shotAcks = hello.ShotAcks
	p.compactSnapshots = hello.CompactSnapshots && hello.ShotAcks && hello.WeaponProtocol >= len(weaponProtocolLimits)
}

// compactSnapshot is called once per room per tick for all eligible peers.
// Group masks are low bit first. Retain the complete kind 4 frame if the
// representation would not be shorter, including for dense co-op scenes.
func compactSnapshot(raw []byte) []byte {
	out := make([]byte, SnapshotHeader, len(raw))
	copy(out, raw[:SnapshotHeader])
	out[3] = 5
	for i := SnapshotHeader; i < len(raw); {
		if len(out)+1 >= len(raw) {
			return raw
		}
		at := len(out)
		out = append(out, 0)
		for bit := byte(1); bit != 0 && i < len(raw); bit <<= 1 {
			if raw[i] != 0 {
				if len(out)+1 >= len(raw) {
					return raw
				}
				out[at] |= bit
				out = append(out, raw[i])
			}
			i++
		}
	}
	return out
}
