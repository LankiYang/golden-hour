import { createTrainingFeedback } from './training-feedback.js';
import { m200ScopeState, scopeProfiles } from './m200-profile.js';
import { isKnownWeapon, WEAPON_BY_ID } from './weapon-catalog.js';
import { camoName } from './camo-catalog.js';

export function clock(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

export function createTrainingHud(root = document) {
  const hud = root.querySelector('#hud');
  const doc = hud.ownerDocument ?? root;
  const el = Object.fromEntries(Array.from(hud.querySelectorAll('[id]'), e => [e.id, e]));
  const grenade = hud.querySelector('[data-key="grenade"]');
  const scope = el['m200-scope'];
  const reload = el.reload.querySelector('i'), life = hud.querySelector('.health i');
  const roster = new Map();
  const seenUnlocks = new Set();
  const fx = createTrainingFeedback(), arcs = Array.from(el.incoming.children);
  let spread = 0;
  // Snapshots can mutate in place. Compare individual display values so
  // feedback still advances on every rendered frame.
  const shown = new Map();
  function changed(key, value) {
    if (shown.get(key) === value) return false;
    shown.set(key, value);
    return true;
  }
  function hidden(node, value) {
    if (node.hidden !== value) node.hidden = value;
  }
  function text(key, value, prefix = '') {
    if (!changed(key, value)) return;
    const node = el[key], str = prefix + value;
    if (node.textContent !== str) node.textContent = str;
  }
  // Keep only four attached rows. Compact layouts have room for one
  // guaranteed reward above the kill feed. Age it only while visible.
  const feed = [], waiting = [];
  let covered = false, compact = false;
  function showLine(row) {
    const at = compact && feed[0]?.reward ? 1 : 0;
    el.feed.insertBefore(row.line, feed[at]?.line ?? null);
    feed.splice(at, 0, row);
    if (feed.length > 4) feed.pop().line.remove();
  }
  function pushFeed(line) {
    const row = { line, reward: !!line.dataset.unlock, remaining: 4 };
    if (row.reward && (covered || waiting.length || (compact && feed[0]?.reward))) waiting.push(row);
    else showLine(row);
  }
  function takeRewards() {
    for (let i = 0; i < feed.length;) {
      if (!feed[i].reward) { i++; continue; }
      const [row] = feed.splice(i, 1);
      row.line.remove();
      waiting.unshift(row);
    }
  }
  function updateFeed(dt, board, small) {
    // Move existing rewards out of the way before new kills can evict
    // them. Preserve their remaining time through a resize or scoreboard.
    if ((board && !covered) || (small && !compact)) takeRewards();
    covered = board;
    compact = small;
    for (let i = feed.length - 1; i >= 0; i--) {
      if ((feed[i].remaining -= dt) > 0) continue;
      feed[i].line.remove();
      feed.splice(i, 1);
    }
    // When the window grows, never flush more deferred rewards than fit.
    while (!covered && waiting.length && !feed[compact ? 0 : 3]?.reward) showLine(waiting.shift());
  }
  // Only progression can confirm an unlock. Duplicate deliveries, including
  // after a line expires, must not repeat a reward during the same round.
  function unlock(item) {
    if (!isKnownWeapon(item?.w)) return;
    const { w, camo, attachment } = item, weapon = WEAPON_BY_ID[w];
    let key, label, detail;
    if (item.weaponUnlock === true) {
      // Other conditions can still restrict equipping a weapon.
      key = w;
      label = '武器成长达标';
      detail = weapon.label;
    } else if (camo?.id) {
      const name = camoName(camo.id);
      if (!name) return;
      key = w + ':camo:' + camo.id;
      label = '迷彩已解锁';
      detail = weapon.short + ' · ' + name;
    } else if (attachment?.id && attachment.name) {
      key = w + ':attachment:' + attachment.id;
      label = '配件已解锁';
      detail = weapon.short + ' · ' + attachment.name;
    } else return;
    if (seenUnlocks.has(key)) return;
    seenUnlocks.add(key);
    const line = doc.createElement('div'), title = doc.createElement('small'), name = doc.createElement('span');
    line.dataset.unlock = key;
    title.className = 'self';
    title.textContent = label;
    name.textContent = detail;
    line.append(title, name);
    pushFeed(line);
  }
  function clearUnlocks() {
    seenUnlocks.clear();
    takeRewards();
    waiting.length = 0;
  }
  function event(e, me, state) {
    if (e.type === 'room') {
      for (const player of e.players || []) roster.set(player.id, player);
    }
    if (!me) return;
    if (e.type === 'shot' && e.local) spread = Math.min(10, spread + 4);
    if (e.type !== 'damage' && e.type !== 'kill' && e.type !== 'zombie-hit' && e.type !== 'k9') return;
    fx.event(e, me, state);
    if (e.type === 'zombie-hit' && e.attacker === me.id && e.kill) {
      // Co-op score depends on the zone, chain and wave. Never advertise a
      // fixed XP award or create a PvP kill event for the HUD.
      el.notice.firstElementChild.hidden = true;
      el.chain.hidden = true;
      text('elimination', e.head ? '爆头消灭' : '消灭');
      text('target-name', '感染者');
    }
    if (e.type !== 'kill') return;
    const who = id => id === me.id ? '你' : roster.get(id)?.name || ('干员 ' + id);
    if (e.killer === me.id && e.victim !== me.id) {
      el.notice.firstElementChild.hidden = false;
      text('elimination', e.weapon === 'k9' ? 'K9 击倒' : e.head ? '爆头击杀' : e.dive ? '扑杀' : '击杀');
      text('target-name', who(e.victim));
      el.chain.hidden = fx.chain < 2;
      if (fx.chain > 1) text('chain', fx.chain + ' 连杀');
    }
    const line = doc.createElement('div');
    function actor(id) {
      const node = doc.createElement('span');
      node.textContent = who(id);
      if (id === me.id) node.className = 'self';
      else if (roster.has(id)) node.className = roster.get(id).team === me.team ? 'friend' : 'enemy';
      return node;
    }
    const weapon = doc.createElement('small');
    if (e.killer && e.killer !== e.victim) {
      const label = WEAPON_BY_ID[e.weapon]?.short || (e.weapon === 'melee' ? '近战' : e.weapon === 'k9' ? 'K9' : '手雷');
      weapon.textContent = label + (e.head ? ' · 爆头' : '');
      if (e.head) weapon.className = 'headshot';
      line.append(actor(e.killer), weapon, actor(e.victim));
    } else {
      weapon.textContent = e.weapon === 'fell' ? '坠落' : '手雷自伤';
      line.append(actor(e.victim), weapon);
    }
    pushFeed(line);
  }
  function feedback(dt, me, health) {
    fx.update(dt, me);
    // Flash immediately, then fade back to the low-health vignette.
    const wound = Math.max(health < .3 ? .46 : 0, Math.min(1, fx.wound * 2.5));
    if (changed('woundOpacity', wound)) el.wound.style.opacity = wound.toFixed(2);
    const count = Math.min(arcs.length, fx.incoming.length);
    if (changed('arcCount', count)) {
      for (let i = 0; i < arcs.length; ++i) arcs[i].toggleAttribute('hidden', i >= count);
    }
    for (let i = 0; i < count; ++i) {
      const arc = fx.incoming[i], node = arcs[i];
      node.style.transform = 'rotate(' + (arc.angle + me.yaw).toFixed(4) + 'rad)';
      node.style.opacity = Math.min(1, arc.remaining * 2.2).toFixed(2);
    }
    hidden(el.hit, !fx.hit);
    if (fx.hit) {
      if (el.hit.dataset.marker !== fx.marker) el.hit.dataset.marker = fx.marker;
      el.hit.classList.toggle('headshot', fx.head);
      const hit = Math.min(1, fx.hit * 10);
      if (changed('hitOpacity', hit)) el.hit.style.opacity = hit.toFixed(2);
    }
    hidden(el.notice, !fx.notice);
    if (fx.notice) {
      const notice = Math.min(1, fx.notice * 4);
      if (changed('noticeOpacity', notice)) el.notice.style.opacity = notice.toFixed(2);
    }
  }
  function update(dt, state, aim, speed, optic, reticle, board = false, small = false) {
    const { me, scores, timeLeft, scoreLimit, phase } = state;
    updateFeed(dt, board, small);
    spread = Math.max(0, spread - dt * 32);
    text('our', scores[me.team]);
    text('their', scores[1 - me.team]);
    if (changed('seconds', Math.ceil(timeLeft))) text('time', clock(timeLeft));
    text('goal', scoreLimit, '目标 ');
    text('health', Math.max(0, me.hp));
    text('ammo', me.ammo);
    text('reserve', me.reserve, '/ ');
    text('weapon', WEAPON_BY_ID[me.weapon]?.short || me.weapon);
    // Empty inventory after a throw is distinct from a mode with no grant.
    const hideFrags = me.grenadeLimit === 0;
    if (el.frags.parentElement.hidden !== hideFrags) {
      el.frags.parentElement.hidden = hideFrags;
      grenade.hidden = hideFrags;
    }
    if (!hideFrags) text('frags', me.grenades);
    const health = Math.max(0, Math.min(1, me.hp / 100));
    if (changed('healthBar', health)) life.style.transform = 'scaleX(' + health + ')';
    const lowHealth = health <= .3;
    if (changed('lowHealth', lowHealth)) life.style.backgroundColor = lowHealth ? 'var(--red)' : 'var(--cyan)';
    feedback(dt, me, health);
    const scoped = Object.hasOwn(scopeProfiles, optic);
    const lowAmmo = me.ammo <= (scoped || me.individualReload ? 1 : 5);
    if (changed('lowAmmo', lowAmmo)) el.ammo.style.color = lowAmmo ? 'var(--red)' : '';
    const aimed = aim > .985;
    // Lower the reticle with the optic. Hiding it on the reload request
    // itself briefly leaves a magnified view with neither reticle nor rifle.
    const overlay = scoped && me.alive && aim > .68;
    if (overlay) {
      if (scope.dataset.optic !== optic) scope.dataset.optic = optic;
      if (changed('scopeAim', aim)) {
        const { scopeBlend, scopeScale } = m200ScopeState(aim);
        scope.style.opacity = scopeBlend.toFixed(3);
        scope.style.setProperty('--scope-scale', scopeScale.toFixed(4));
      }
    }
    hidden(scope, !overlay);
    hidden(el.reticle, !me.alive || me.reloading || (scoped && aim > .45) || (aimed && optic === 'irons'));
    const optical = !scoped && reticle && aim > .87;
    if (optical && el.reticle.dataset.kind !== reticle) el.reticle.dataset.kind = reticle;
    if (!optical && el.reticle.dataset.kind) delete el.reticle.dataset.kind;
    const opacity = optical ? Math.min(1, (aim - .87) / .1) : null;
    if (changed('reticleOpacity', opacity)) el.reticle.style.opacity = optical ? opacity.toFixed(2) : '';
    el.reticle.classList.toggle('ads', aimed || !!optical);
    const gap = Math.round(11 + spread + speed * 5);
    if (changed('gap', gap)) el.reticle.style.setProperty('--gap', gap + 'px');
    hidden(el.reload, !me.alive || !me.reloading);
    if (!el.reload.hidden) {
      text('reload-label', me.individualReload ? '逐发装填' : '更换弹匣');
      if (changed('reloadProgress', me.reloadProgress)) reload.style.transform = 'scaleX(' + me.reloadProgress + ')';
    }
    const opening = phase === 'countdown';
    hidden(el.respawn, !opening && (me.alive || phase !== 'live'));
    if (!el.respawn.hidden) {
      text('deploy-label', opening ? '准备部署' : '重新部署');
      text('deploy-count', Math.max(1, Math.ceil(opening ? timeLeft : me.respawn / 1000)));
    }
  }
  function reset() {
    shown.clear();
    seenUnlocks.clear();
    feed.length = waiting.length = 0;
    covered = false;
    scope.hidden = true;
    el.feed.replaceChildren();
    el.hit.hidden = el.notice.hidden = el.respawn.hidden = true;
    el.wound.style.opacity = '0';
    for (const arc of arcs) arc.toggleAttribute('hidden', true);
    fx.reset();
    spread = 0;
    roster.clear();
  }
  return { update, event, reset, unlock, clearUnlocks };
}
