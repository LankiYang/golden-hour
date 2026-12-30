package game

// The visibility sample and the point the bot turns towards must agree. A
// waist-high barricade can leave just the upper part of the hit sphere exposed.
func botAimPoint(q *Player, high bool) Vec {
	height := botHeight(q)
	y := 1.28
	if high {
		y = height - .12
	} else if height <= 1.3 {
		y = height * .62
	}
	return q.Motion.Pos.Add(Vec{Y: y})
}

func (w *World) botSight(eye Vec, q *Player) (high, visible bool) {
	if w.visible(eye, botAimPoint(q, false)) {
		return false, true
	}
	return true, w.visible(eye, botAimPoint(q, true))
}

func (a *BotState) loseTarget(now float64) {
	a.Target, a.AimHigh, a.Seen, a.Settle = 0, false, 0, 0
	a.Mode, a.Goal, a.HuntUntil, a.RouteAt = "hunt", a.LastSeen, now+4+a.random()*3, 0
}
