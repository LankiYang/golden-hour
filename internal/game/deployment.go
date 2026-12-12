package game

import "math"

// The spawn snapshot is needed to build the first-person scene. Keep the
// countdown at three until the initial clients have presented that scene.
type deployment struct {
	started, deadline float64
	waiting           map[uint32]bool
}

func (h *Hub) beginDeployment(r *Room) {
	r.deploy = nil
	var waiting map[uint32]bool
	for id, p := range r.Players {
		if p.Bot || p.Peer == nil || !p.sceneSync {
			continue
		}
		if waiting == nil {
			waiting = make(map[uint32]bool)
		}
		waiting[id] = true
	}
	if len(waiting) > 0 {
		r.deploy = &deployment{started: h.Now, deadline: h.Now + 45, waiting: waiting}
	}
}

func (h *Hub) sceneReady(r *Room, p *Player, round uint64) {
	d := r.deploy
	if d == nil || r.Phase != "countdown" || round != r.Round || !d.waiting[p.ID] {
		return
	}
	delete(d.waiting, p.ID)
	// A stalled/hidden tab cannot hold ready teammates indefinitely.
	d.deadline = math.Min(d.deadline, h.Now+12)
}

func (h *Hub) updateDeployment(r *Room) {
	d := r.deploy
	if d == nil {
		return
	}
	if r.Phase != "countdown" {
		r.deploy = nil
		return
	}
	r.EndAt = h.Now + 3
	for id := range d.waiting {
		if p := r.Players[id]; p == nil || p.Peer == nil {
			delete(d.waiting, id)
		}
	}
	if len(d.waiting) > 0 && h.Now < d.deadline {
		return
	}
	r.deploy = nil
	// Mode timers were initialized alongside the spawn snapshot. Exclude the
	// loading interval, including from the first hill and co-op setup stage.
	elapsed := h.Now - d.started
	switch mode := r.Mode.(type) {
	case *hardpoint:
		mode.hillEndsAt += elapsed
	case *zombieCoop:
		mode.deadline += elapsed
		mode.started += elapsed
		mode.missionStart += elapsed
		mode.notBefore += elapsed
	}
	h.broadcastRoom(r)
}
