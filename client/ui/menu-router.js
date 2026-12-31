// The shell owns its refresh from construction. Both hosts run the same
// observers in order, including the operator preview and the account card.
export function createMainRefresh(render) {
  const observers = new Set();
  function observe(observer) {
    observers.add(observer);
    return () => observers.delete(observer);
  }
  function refresh(...args) {
    for (const hook of observers) hook.before?.();
    const result = render.apply(this, args);
    for (const hook of observers) hook.after?.();
    return result;
  }
  return { observe, refresh };
}

// The legacy renderer has no subscription API. Bind its refresh once.
const legacyRefreshes = new WeakMap();
export function observeMainRefresh(menus, observer) {
  if (menus.onMainRefresh) return menus.onMainRefresh(observer);
  let binding = legacyRefreshes.get(menus);
  if (!binding) {
    if (typeof menus._refreshMain !== "function") return () => {};
    binding = createMainRefresh(menus._refreshMain);
    legacyRefreshes.set(menus, binding);
    menus._refreshMain = binding.refresh;
  }
  return binding.observe(observer);
}

// The page registry, actions and return stack work with the existing menu DOM.
// The controller can supply presentation and handle unclaimed actions or keys.
export function createMenuNavigation(menus, host = {}) {
  const pages = new Map();
  const clickTargets = new WeakSet();
  const horizontal = new Map();
  const actions = new Map();
  const prefixes = [];
  const returnTargets = new Map();
  const visibilityListeners = new Set();

  const notifyVisibility = () => {
    for (const listener of visibilityListeners) listener();
  };

  const router = {
    menus,
    registerPage(id, config = {}) {
      const prev = pages.get(id) ?? {};
      const next = { ...prev, ...config };
      pages.set(id, next);
      const element = next.element ?? menus.pages?.[id];
      if (element?.addEventListener && !clickTargets.has(element)) {
        clickTargets.add(element);
        element.addEventListener("click", event => {
          const button = event.target?.closest?.("button[data-act]");
          if (button && !button.disabled && !button.hidden) router.act(button.dataset.act);
        });
      }
      return next;
    },

    // Main has its own click handlers. Adding keyboard navigation must never
    // install a second click delegate on an existing page.
    registerHorizontal(pageId, move, { letters = false } = {}) {
      horizontal.set(pageId, { move, letters });
      return router;
    },

    key(event) {
      const entry = horizontal.get(menus.page);
      if (entry && !event.altKey && !event.metaKey && !event.ctrlKey) {
        const left = event.code === "ArrowLeft" || (entry.letters && event.code === "KeyA");
        const right = event.code === "ArrowRight" || (entry.letters && event.code === "KeyD");
        const doc = menus.pages?.[menus.page]?.ownerDocument ?? menus.root?.ownerDocument ?? globalThis.document;
        if ((left || right) && entry.move(doc?.activeElement, left ? -1 : 1)) {
          menus.cb?.sound?.("hover");
          event.preventDefault?.();
          return;
        }
      }
      return host.key?.(event);
    },

    registerAction(name, handler, { sound = null } = {}) {
      if (typeof handler === "function") actions.set(name, { handler, sound });
      else if (handler && typeof handler.run === "function") actions.set(name, { handler: handler.run, sound: handler.sound ?? sound });
      return router;
    },

    registerActions(map, options = {}) {
      for (const [name, handler] of Object.entries(map ?? {})) {
        router.registerAction(name, handler, options);
      }
      return router;
    },

    registerPrefix(prefix, handler, { sound = null } = {}) {
      prefixes.push({ prefix, handler, sound });
      return router;
    },

    go(pageId, { returnTo, onReturn, force } = {}) {
      const entry = pages.get(pageId);
      if (entry?.allowOpen && !entry.allowOpen()) return;
      if (returnTo !== undefined) {
        if (returnTo === null) returnTargets.delete(pageId);
        else returnTargets.set(pageId, { target: returnTo, onReturn });
      }
      const previous = menus.page;
      if (previous && previous !== pageId) {
        pages.get(previous)?.onLeave?.(pageId);
        // Rapid page switches can leave opposing fades on more than one page.
        for (const page of Object.values(menus.pages ?? {})) {
          for (const animation of page?.getAnimations?.() ?? []) animation.cancel();
        }
      }
      let result;
      if (host.present) result = host.present(pageId, force);
      else {
        menus.root?.classList.remove("hidden");
        menus.pages[previous]?.classList.remove("on");
        menus.pages[pageId].classList.add("on");
        menus.page = pageId;
      }
      if (previous !== pageId) {
        // The host's outgoing fade temporarily forces visibility on hidden
        // pages. Don't paint a closed room or match over the home screen.
        if (pageId === "main" && previous) {
          for (const animation of menus.pages?.[previous]?.getAnimations?.() ?? []) animation.cancel();
        }
        menus.pages?.[pageId]?.scrollTo?.(0, 0);
      }
      entry?.onEnter?.(previous);
      notifyVisibility();
      return result;
    },

    setReturn(pageId, target, onReturn) {
      if (!target) returnTargets.delete(pageId);
      else returnTargets.set(pageId, { target, onReturn });
      return router;
    },

    clearReturn(pageId) {
      if (pageId) returnTargets.delete(pageId);
      else returnTargets.clear();
      return router;
    },

    onVisibilityChange(listener) {
      if (typeof listener === "function") visibilityListeners.add(listener);
      return () => visibilityListeners.delete(listener);
    },

    hide(...args) {
      const result = host.hide ? host.hide(...args) : menus.root?.classList.add("hidden");
      notifyVisibility();
      return result;
    },

    back() {
      const current = menus.page;
      if (host.back && host.inSubpage?.(current)) return host.back();
      const entry = pages.get(current);
      if (entry?.onBack) {
        const handled = entry.onBack({ menus, router });
        if (handled !== false) return handled;
      }
      const ret = returnTargets.get(current);
      if (!ret?.target) return host.back?.();
      returnTargets.delete(current);
      router.go(ret.target);
      ret.onReturn?.(ret.target);
      entry?.onReturn?.(ret.target);
    },

    act(action, direction) {
      const exact = actions.get(action);
      if (exact) {
        if (exact.sound) menus.cb?.sound?.(exact.sound);
        return exact.handler(direction, { menus, router, action });
      }
      if (typeof action === "string") {
        for (const item of prefixes) {
          if (!action.startsWith(item.prefix)) continue;
          const payload = action.slice(item.prefix.length);
          const handled = item.handler(payload, direction, { menus, router, action });
          if (handled !== false) {
            if (item.sound) menus.cb?.sound?.(item.sound);
            return handled;
          }
        }
      }
      return host.act?.(action, direction);
    },
  };
  return router;
}

// Bind the original controller once. Keyboard events and the gamepad's
// synthetic arrows both enter through _key, with a single native fallback.
export function createMenuRouter(menus) {
  if (!menus) throw Error("createMenuRouter requires a menu controller.");
  if (menus._router) return menus._router;
  const router = createMenuNavigation(menus, {
    present: menus.go?.bind(menus),
    hide: menus._hide?.bind(menus),
    act: menus._act?.bind(menus),
    key: menus._key?.bind(menus),
    back: menus.back?.bind(menus),
    // Exit camo before consuming the return target for the whole gunsmith.
    inSubpage: page => page === "gunsmith" && menus.gs?.mode === "camo",
  });
  menus.go = (pageId, force) => router.go(pageId, { force });
  menus.back = router.back;
  menus._hide = router.hide;
  menus._act = router.act;
  menus._key = router.key;
  menus._router = router;
  return router;
}
