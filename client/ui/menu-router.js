// Unified menu router for Golden Hour's native Menu controller.
// Replaces scattered monkey-patches on menus._act / menus.back / menus.go / menus._hide
// and deduplicates click delegation + page return-stack management in one place.

export function createMenuRouter(menus) {
  if (!menus) throw Error("createMenuRouter requires a native menus controller.");
  if (menus._router) return menus._router;

  const pages = new Map();
  const actions = new Map();
  const prefixes = [];
  const returnTargets = new Map();
  const visibilityListeners = new Set();

  const baseGo = menus.go.bind(menus);
  const baseBack = menus.back.bind(menus);
  const baseAct = menus._act.bind(menus);
  const baseHide = typeof menus._hide === "function" ? menus._hide.bind(menus) : null;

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
      if (element && !element._ghRouterClickBound && typeof element.addEventListener === "function") {
        element._ghRouterClickBound = true;
        element.addEventListener("click", event => {
          const button = event.target?.closest?.("button[data-act]");
          if (button && !button.disabled) menus._act(button.dataset.act);
        });
      }
      return next;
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
      if (returnTo !== undefined) {
        if (returnTo === null) returnTargets.delete(pageId);
        else returnTargets.set(pageId, { target: returnTo, onReturn });
      }
      return menus.go(pageId, force);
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
  };

  menus.go = function (name, force) {
    const entry = pages.get(name);
    if (entry?.allowOpen && !entry.allowOpen()) return;
    const previous = this.page;
    if (previous && previous !== name) {
      pages.get(previous)?.onLeave?.(name);
      // Cancel stale page transition animations so rapid switches never stack opposing fades.
      for (const pageEl of Object.values(this.pages ?? {})) {
        if (typeof pageEl?.getAnimations === "function") {
          for (const anim of pageEl.getAnimations()) anim.cancel();
        }
      }
    }
    const result = baseGo(name, force);
    if (previous !== name) {
      this.pages?.[name]?.scrollTo?.(0, 0);
    }
    entry?.onEnter?.(previous);
    notifyVisibility();
    return result;
  };

  if (baseHide) {
    menus._hide = function (...args) {
      const result = baseHide(...args);
      notifyVisibility();
      return result;
    };
  }

  menus.back = function () {
    const current = this.page;
    // Preserve native Gunsmith camo -> attachments sub-mode exit before leaving Gunsmith.
    if (current === "gunsmith" && this.gs?.mode === "camo") {
      return baseBack();
    }
    const entry = pages.get(current);
    if (entry?.onBack) {
      const handled = entry.onBack({ menus: this, router });
      if (handled !== false) return handled;
    }
    const ret = returnTargets.get(current);
    if (ret?.target) {
      returnTargets.delete(current);
      this.go(ret.target);
      ret.onReturn?.(ret.target);
      entry?.onReturn?.(ret.target);
      return;
    }
    return baseBack();
  };

  menus._act = function (action, direction) {
    const exact = actions.get(action);
    if (exact) {
      if (exact.sound) this.cb?.sound?.(exact.sound);
      return exact.handler(direction, { menus: this, router, action });
    }
    if (typeof action === "string") {
      for (const item of prefixes) {
        if (!action.startsWith(item.prefix)) continue;
        const payload = action.slice(item.prefix.length);
        const handled = item.handler(payload, direction, { menus: this, router, action });
        if (handled !== false) {
          if (item.sound) this.cb?.sound?.(item.sound);
          return handled;
        }
      }
    }
    return baseAct(action, direction);
  };

  menus._router = router;
  return router;
}
