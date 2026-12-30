import { WEAPON_BY_ID } from './weapon-catalog.js';

export function clock(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

export function createTrainingHud() {
  const hud = document.querySelector('#hud');
  const el = Object.fromEntries(Array.from(hud.querySelectorAll('[id]'), e => [e.id, e]));
  const reload = el.reload.querySelector('i'), life = hud.querySelector('.health i');
  const roster = new Map();
  let hit = 0, notice = 0, wound = 0, spread = 0, elapsed = 0;
  function text(key, value) {
    const node = el[key], str = String(value);
    if (node.textContent !== str) node.textContent = str;
  }
  function event(e, me) {
    if (e.type === 'room') {
      for (const player of e.players || []) roster.set(player.id, player.name);
    }
    if (!me) return;
    if (e.type === 'shot' && e.local) spread = Math.min(10, spread + 4);
    if (e.type === 'damage') {
      if (e.id === me.id) wound = .55;
      else if (e.attacker === me.id) {
        hit = .2;
        el.hit.style.color = e.head ? 'var(--gold)' : 'white';
      }
    }
    if (e.type !== 'kill') return;
    function who(id) { return id === me.id ? '你' : roster.get(id) || ('干员 ' + id); }
    if (e.killer === me.id && e.victim !== me.id) {
      hit = .32;
      el.hit.style.color = '#ff7450';
      notice = 1.6;
      text('notice', (e.head ? '爆头击杀　' : '击杀　') + who(e.victim));
    }
    const line = document.createElement('div');
    line.className = e.killer === me.id ? 'friend' : e.victim === me.id ? 'enemy' : '';
    const weapon = WEAPON_BY_ID[e.weapon]?.short || (e.weapon === 'melee' ? '近战' : '手雷');
    line.textContent = e.killer ? who(e.killer) + '　· ' + weapon + ' ·　' + who(e.victim) :
      who(e.victim) + (e.weapon === 'fell' ? '　· 坠落' : '　· 手雷自伤');
    line.dataset.expires = elapsed + 4;
    el.feed.prepend(line);
    if (el.feed.childElementCount > 4) el.feed.lastChild.remove();
  }
  function update(dt, state, aim, speed) {
    const { me, scores, timeLeft, scoreLimit, phase } = state;
    elapsed += dt;
    while (el.feed.lastChild && Number(el.feed.lastChild.dataset.expires) < elapsed) el.feed.lastChild.remove();
    hit = Math.max(0, hit - dt);
    notice = Math.max(0, notice - dt);
    spread = Math.max(0, spread - dt * 32);
    wound = Math.max(0, wound - dt);
    text('our', scores[me.team]);
    text('their', scores[1 - me.team]);
    text('time', clock(timeLeft));
    text('goal', '目标 ' + scoreLimit);
    text('health', Math.max(0, me.hp));
    text('ammo', me.ammo);
    text('reserve', '/ ' + me.reserve);
    text('weapon', WEAPON_BY_ID[me.weapon]?.short || me.weapon);
    text('frags', me.grenades);
    const health = Math.max(0, Math.min(1, me.hp / 100));
    life.style.transform = 'scaleX(' + health + ')';
    life.style.backgroundColor = health > .3 ? 'var(--cyan)' : 'var(--red)';
    el.wound.style.opacity = wound > 0 ? '1' : health < .3 ? '.46' : '0';
    el.ammo.style.color = me.ammo > 5 ? '' : 'var(--red)';
    el.reticle.hidden = !me.alive || me.reloading;
    el.reticle.classList.toggle('ads', aim > .985);
    el.reticle.style.setProperty('--gap', Math.round(11 + spread + speed * 5) + 'px');
    el.hit.style.opacity = hit ? '1' : '0';
    el.notice.hidden = notice <= 0;
    el.reload.hidden = !me.alive || !me.reloading;
    if (!el.reload.hidden) reload.style.transform = 'scaleX(' + me.reloadProgress + ')';
    el.respawn.hidden = me.alive && phase === 'live';
    if (!el.respawn.hidden) text('respawn', phase === 'countdown' ? '准备部署' :
      '重新部署　' + Math.max(0, Math.ceil(me.respawn / 1000)));
  }
  function reset() {
    el.feed.replaceChildren();
    hit = notice = wound = spread = elapsed = 0;
    roster.clear();
  }
  return { update, event, reset };
}
