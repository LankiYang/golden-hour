// Declarative navigation slot manager for native Main and Pause menus.
// Replaces order-dependent DOM patching (.after/.append/.remove) across modules
// and wraps desktop rails in flex containers to avoid hardcoded top offsets.

import { navButton } from "./primitives.js";

function syncVnav(vnav, specs = [], doc) {
  const handles = {};
  if (!vnav) return handles;
  const nativeByAct = new Map();
  for (const child of [...(vnav.children ?? [])]) {
    const act = child.dataset?.act;
    if (act) nativeByAct.set(act, child);
  }
  const ordered = [];
  for (const spec of specs) {
    const visible = spec.visible !== false;
    if (spec.native) {
      const existing = nativeByAct.get(spec.native);
      nativeByAct.delete(spec.native);
      if (!existing) continue;
      if (!visible) {
        existing.remove?.();
        continue;
      }
      if (spec.act) existing.dataset.act = spec.act;
      if (spec.label !== undefined) {
        const b = existing.querySelector?.("b");
        if (b) b.textContent = spec.label;
      }
      if (spec.hint !== undefined) {
        const em = existing.querySelector?.("em");
        if (em) em.textContent = spec.hint;
      }
      if (spec.primary !== undefined) existing.classList?.toggle?.("primary", Boolean(spec.primary));
      if (spec.hidden !== undefined) existing.hidden = Boolean(spec.hidden);
      ordered.push(existing);
      if (spec.key) handles[spec.key] = existing;
      continue;
    }
    if (!visible) continue;
    const button = navButton({
      doc,
      id: spec.id,
      act: spec.act,
      label: spec.label,
      hint: spec.hint,
      primary: Boolean(spec.primary),
      danger: Boolean(spec.danger),
      hidden: Boolean(spec.hidden),
      disabled: Boolean(spec.disabled),
    });
    ordered.push(button);
    if (spec.key) handles[spec.key] = button;
  }
  // Preserve any unexpected native buttons that were not explicitly listed.
  for (const leftover of nativeByAct.values()) ordered.push(leftover);
  vnav.replaceChildren?.(...ordered);
  return handles;
}

function wrapRail(page, className, selectors, doc) {
  if (!page || page.querySelector?.(`.${className}`)) return null;
  const nodes = selectors.map(sel => page.querySelector?.(sel)).filter(Boolean);
  if (nodes.length < 2) return null;
  const rail = doc.createElement("div");
  rail.className = className;
  page.insertBefore?.(rail, nodes[0]);
  rail.append(...nodes);
  return rail;
}

export function configureMenuSlots(menus, { main = [], pause = [], doc } = {}) {
  const mainPage = menus?.pages?.main;
  const pausePage = menus?.pages?.pause;
  const ownerDoc = doc ?? mainPage?.ownerDocument ?? pausePage?.ownerDocument ?? globalThis.document;

  const mainButtons = syncVnav(mainPage?.querySelector?.(".vnav"), main, ownerDoc);
  const pauseButtons = syncVnav(pausePage?.querySelector?.(".vnav"), pause, ownerDoc);

  // Group left-side brand/nav/loadout stacks into semantic rails on desktop.
  // In compact-menu CSS, both rails use `display: contents` so mobile grids stay untouched.
  wrapRail(mainPage, "main-rail", [".lockup", ".vnav", "#loadcard"], ownerDoc);
  wrapRail(pausePage, "pause-rail", [".lockup", ".vnav"], ownerDoc);

  return { main: mainButtons, pause: pauseButtons };
}
