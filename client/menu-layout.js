import { installReportClock, releaseReportClock } from './report-clock.js';
import { installReportTabs, focusReportPage } from './ui/report-tabs.js';

// Layout is independent of the chosen combat controls and rendering budget.
// A small desktop window needs the same reflow as an embedded mobile viewport.
export function menuLayout({
  width = 1280, height = 720, coarse = false, mobile = false,
  userAgent = "", platform = "", maxTouchPoints = 0,
} = {}) {
  const tablet = /iPad|Tablet|Android(?!.*Mobile)/i.test(userAgent)
    || (platform === "MacIntel" && maxTouchPoints > 1);
  const phone = !tablet && (mobile || /iPhone|iPod|Android.*Mobile/i.test(userAgent));
  const handheld = tablet || phone || coarse;
  const compact = handheld || width < 1100 || height < 700;
  return {
    device: tablet ? "tablet" : phone ? "phone" : handheld ? "touch" : "desktop",
    layout: !compact ? "desktop" : width >= 700 || (width >= 560 && width > height) ? "wide" : "portrait",
    density: height <= 520 ? "short" : height <= 620 ? "tight" : "standard",
    compact,
  };
}

export function installMenuLayout(win = window, doc = document) {
  const pointer = win.matchMedia("(pointer: coarse)");
  const viewport = win.visualViewport;
  let pending = 0;
  const update = () => {
    pending = 0;
    // Browser bars and the Toy iframe change the usable viewport. Pinch zoom
    // must keep its normal behavior rather than trigger a fresh layout.
    if (viewport?.scale > 1.01) return;
    const width = Math.round(Math.min(win.innerWidth, viewport?.width || win.innerWidth));
    const height = Math.round(Math.min(win.innerHeight, viewport?.height || win.innerHeight));
    const safeStyle = win.getComputedStyle?.(doc.documentElement);
    const safe = side => Math.max(
      parseFloat(safeStyle?.getPropertyValue("--menu-safe-" + side)) || 0,
      parseFloat(safeStyle?.getPropertyValue("--toy-safe-" + side)) || 0,
    );
    const result = menuLayout({ width: width - safe("left") - safe("right"), height: height - safe("top") - safe("bottom"), coarse: pointer.matches,
      mobile: win.navigator.userAgentData?.mobile, userAgent: win.navigator.userAgent,
      platform: win.navigator.platform, maxTouchPoints: win.navigator.maxTouchPoints });
    const body = doc.body;
    body.classList.toggle("compact-menu", result.compact);
    body.dataset.menuLayout = result.layout;
    body.dataset.menuDensity = result.density;
    body.dataset.menuDevice = result.device;
    body.style.setProperty("--menu-width", width + "px");
    body.style.setProperty("--menu-height", height + "px");
  };
  const schedule = () => { if (!pending) pending = win.requestAnimationFrame(update); };
  const events = new AbortController();
  for (const type of ["resize", "orientationchange", "pageshow", "gh-container-change"])
    win.addEventListener(type, schedule, { signal: events.signal });
  viewport?.addEventListener("resize", schedule, { signal: events.signal });
  pointer.addEventListener("change", schedule, { signal: events.signal });
  update();
  return () => { events.abort(); if (pending) win.cancelAnimationFrame(pending); };
}

// The native HUD may show its unconfigured menu while the game is still
// mounting. Keep it out of paint, hit testing and keyboard focus until the
// application is ready, regardless of how quickly the renderer finishes.
export async function presentInitialMenu(mount, doc = document) {
  let result;
  try {
    result = await mount();
  } catch (error) {
    doc.getElementById("startup-error").hidden = false;
    throw error;
  }
  const ui = doc.getElementById("ui");
  ui.hidden = false;
  doc.getElementById("startup").hidden = true;
  // Restore the HUD's initial focus only on the active home page. The
  // configured primary action can differ between local and Toy builds.
  if (doc.activeElement === doc.body) {
    ui.querySelector("#pg-main.on .primary[data-nav]:not([hidden]):enabled")?.focus({ preventScroll: true });
  }
  return result;
}

// Keep the native pages, data and actions. Only their presentation changes.
export function installMenuPages(menus, doc = document, trainingMap = () => null, reports) {
  const gunsmith = menus.pages.gunsmith;
  const actions = gunsmith?.querySelector('.gs-actions');
  if (actions) gunsmith.insertBefore(actions, gunsmith.querySelector('.legend'));
  const editor = menus.pages['touch-layout'];
  const editorActions = editor?.querySelector('.touch-layout-actions');
  if (editorActions) editor.append(editorActions);

  // The shell already owns navigation, report rendering and its frame
  // clock. Only the original controller needs the compatibility bridge.
  if (menus.bindReports) return menus.bindReports({ trainingMap, reports });
  installReportClock(menus);
  const buildEnd = menus.buildEnd;
  menus.buildEnd = function(...args) {
    const page = this.pages.end;
    releaseReportClock(page);
    const fallback = values => {
      const result = buildEnd.apply(this, values);
      const name = trainingMap();
      const heading = name && page.querySelector('.e-k');
      if (heading) heading.textContent = '单人训练 · ' + name;
      installReportTabs(page, { cooperative: doc.body.classList.contains('coop-session') });
      return result;
    };
    return reports ? reports.show(this, args, fallback) : fallback(args);
  };
  menus._router?.onVisibilityChange(() => {
    if (menus.page === 'end') focusReportPage(menus.pages.end);
  });
  if (!menus._router) {
    const go = menus.go;
    menus.go = function(name, ...args) {
      const previous = this.page, result = go.call(this, name, ...args);
      if (previous !== name) this.pages[name]?.scrollTo(0, 0);
      return result;
    };
  }
}
