// Apply the game's low preset before it creates the WebGL context. Switching
// quality after boot forces a second shader build on software renderers.
export function configureGraphics() {
  const key = 'golden-hour-settings-v1';
  if (!localStorage.getItem(key)) {
    localStorage.setItem(key, JSON.stringify({
      quality: 'low', renderVersion: 4, renderScale: .5, antialias: 'off',
    }));
  }
  // Start before navigation scripts run. Waiting only for GH.ready would miss
  // an exposed native Deploy screen while the menu module is still loading.
  requestAnimationFrame(function firstMenu() {
    const ui = document.getElementById('ui');
    if (!ui || getComputedStyle(ui).display === 'none') return requestAnimationFrame(firstMenu);
    window.firstMenuReady = !!document.getElementById('startup')?.hidden &&
      !!ui.querySelector('#pg-main.mw-lobby [data-act="training"]') &&
      !ui.querySelector('#pg-main [data-act="deploy"]');
  });
}

export function waitForMenu(page, selector = '#online-map', timeout = 90000) {
  return page.waitForFunction(target => {
    if (document.getElementById('startup-error')?.hidden === false) throw Error('Game startup failed');
    if (window.firstMenuReady === false) throw Error('The first menu frame exposed an unfinished lobby');
    return window.firstMenuReady && window.GH?.ready && !!document.querySelector(target);
  }, selector, { timeout });
}

// Only click once the lobby actually offers the start action.
export async function startRoom(page) {
  await page.waitForFunction(() => {
    const start = document.querySelector('#online-next');
    return start && !start.disabled && !start.hidden &&
      !document.querySelector('#online-room').hidden && document.querySelector('#match-loading').hidden;
  }, null, { timeout: 90000 });
  await page.locator('#online-next:not([disabled])').click();
}

// Include the actual player-facing error even when the last event was a pong.
export function readRoomDiagnostics(page) {
  return page.evaluate(() => {
    const debug = globalThis.GH?.debug;
    const events = (window.hitQA ?? window.qa)?.events ?? [];
    return {
      state: globalThis.GH?.G.state,
      page: debug?.ctx.hud.menus.page,
      room: events.findLast(event => event.type === 'room')?.phase,
      online: document.querySelector('#online-error:not([hidden])')?.textContent,
      loading: document.querySelector('#match-loading:not([hidden]) [role="status"]')?.textContent,
      network: debug?.network,
      ammo: debug?.ctx.arsenal.slot?.ammo,
      events: events.slice(-5).map(({ resume, ...event }) => event),
    };
  }).catch(error => ({ error: String(error) }));
}
