package game

import (
	"runtime"
	"slices"
	"sync"
	"sync/atomic"
	"time"
)

// tickMu serializes clock advances and owns the reusable work list. Membership
// changes need the Hub write lock. Input and gameplay commands take its read
// lock plus only their own room lock. Never acquire Hub from inside a room.
type simulationState struct {
	limit   int
	batch   []*Room
	metrics tickMetrics
}

func (h *Hub) SetRoomWorkers(n int) {
	h.tickMu.Lock()
	defer h.tickMu.Unlock()
	h.simulation.limit = n
}

func (h *Hub) Tick(now time.Time) {
	h.tickMu.Lock()
	defer h.tickMu.Unlock()
	started := time.Now()
	sample := h.prepareTick(now)
	h.RLock()
	defer h.RUnlock()
	rooms := len(h.Rooms)
	workers := h.simulation.limit
	if workers <= 0 {
		workers = 4
	}
	workers = min(workers, runtime.GOMAXPROCS(0), max(1, rooms/2))
	if workers == 1 {
		for _, r := range h.Rooms {
			h.tickRoom(r, now, sample)
		}
	} else {
		h.parallelTick(workers, now, sample)
	}
	h.simulation.metrics.record(time.Since(started), rooms, workers)
}

// Each worker pulls the next room as it finishes. A slow map cannot pin a
// whole partition. No worker outlives this frame or survives server shutdown.
func (h *Hub) parallelTick(workers int, now time.Time, sample bool) {
	batch := h.simulation.batch[:0]
	for _, r := range h.Rooms {
		batch = append(batch, r)
	}
	var next atomic.Uint32
	run := func() {
		for {
			i := int(next.Add(1)) - 1
			if i >= len(batch) {
				return
			}
			h.tickRoom(batch[i], now, sample)
		}
	}
	var wg sync.WaitGroup
	for i := 1; i < workers; i++ {
		wg.Go(run)
	}
	run()
	wg.Wait()
	clear(batch)
	h.simulation.batch = batch[:0]
}

type tickMetrics struct {
	mu             sync.Mutex
	recent         [TickRate * 10]time.Duration
	count, over    uint64
	rooms, workers int
}

func (m *tickMetrics) record(elapsed time.Duration, rooms, workers int) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.recent[m.count%uint64(len(m.recent))] = elapsed
	m.count++
	if elapsed > time.Second/TickRate {
		m.over++
	}
	m.rooms, m.workers = rooms, workers
}

// Sorting and serialization run only on an authenticated metrics request.
func (h *Hub) Performance() Event {
	m := &h.simulation.metrics
	m.mu.Lock()
	count, over, rooms, workers := m.count, m.over, m.rooms, m.workers
	window := m.recent
	m.mu.Unlock()
	values := window[:min(count, uint64(len(window)))]
	slices.Sort(values)
	ms := func(p int) float64 {
		if len(values) == 0 {
			return 0
		}
		return float64(values[(len(values)*p-1)/100]) / float64(time.Millisecond)
	}
	return Event{"ticks": count, "overBudgetTicks": over, "rooms": rooms, "workers": workers, "samples": len(values),
		"budgetMs": 1000.0 / float64(TickRate), "p50Ms": ms(50), "p95Ms": ms(95), "p99Ms": ms(99), "maxMs": ms(100)}
}
