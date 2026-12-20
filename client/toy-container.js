import { inToy as defaultInToy, loadSDK as defaultLoadSDK } from "./toy-account.js";

const DEVICE_TYPES = new Set(["phone", "tablet", "desktop", "unknown"]);
const ORIENTATIONS = new Set(["portrait", "landscape"]);
const CONTAINER_FIELDS = new Set(["deviceType", "viewport", "orientation", "immersive", "safeArea"]);

function safePx(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

export function normalizeSafeArea(safeArea) {
  const input = safeArea && typeof safeArea === "object" ? safeArea : {};
  return {
    top: safePx(input.top),
    right: safePx(input.right),
    bottom: safePx(input.bottom),
    left: safePx(input.left),
  };
}

export function normalizeContainerState(state) {
  const input = state && typeof state === "object" ? state : {};
  const viewport = input.viewport && typeof input.viewport === "object" ? input.viewport : {};
  const changedFields = [];
  if (Array.isArray(input.changedFields)) {
    const seen = new Set();
    for (const field of input.changedFields) {
      if (typeof field === "string" && CONTAINER_FIELDS.has(field) && !seen.has(field)) {
        seen.add(field);
        changedFields.push(field);
      }
    }
  }
  return {
    deviceType: typeof input.deviceType === "string" && DEVICE_TYPES.has(input.deviceType) ? input.deviceType : "unknown",
    viewport: { width: safePx(viewport.width), height: safePx(viewport.height) },
    orientation: typeof input.orientation === "string" && ORIENTATIONS.has(input.orientation) ? input.orientation : "portrait",
    immersive: input.immersive === true,
    safeArea: normalizeSafeArea(input.safeArea),
    changedFields,
  };
}

export function applyContainerState(state, { doc = globalThis.document, win = globalThis.window } = {}) {
  const normalized = normalizeContainerState(state);
  const root = doc?.documentElement;
  if (root?.style?.setProperty) {
    root.style.setProperty("--toy-safe-top", `${normalized.safeArea.top}px`);
    root.style.setProperty("--toy-safe-right", `${normalized.safeArea.right}px`);
    root.style.setProperty("--toy-safe-bottom", `${normalized.safeArea.bottom}px`);
    root.style.setProperty("--toy-safe-left", `${normalized.safeArea.left}px`);
  }
  if (root?.dataset) {
    root.dataset.toyContainer = "1";
    root.dataset.toyDevice = normalized.deviceType;
    root.dataset.toyOrientation = normalized.orientation;
    root.dataset.toyImmersive = normalized.immersive ? "1" : "0";
  }
  if (typeof win?.dispatchEvent === "function") {
    win.dispatchEvent(new Event("gh-container-change"));
  }
  return normalized;
}

export function installToyContainer({
  sdk = null,
  loadSDK = defaultLoadSDK,
  inToy = defaultInToy,
  win = globalThis.window,
  doc = globalThis.document,
} = {}) {
  if (!sdk && !win?.toy && !inToy(win, doc)) {
    return {
      ready: Promise.resolve(null),
      get state() { return null; },
      get canSetMode() { return false; },
      setMode: async () => false,
      stop() {},
    };
  }

  let activeSdk = sdk ?? win?.toy ?? null;
  let state = null;
  let canSetMode = false;
  let stopped = false;
  let unsub = null;
  let pushCount = 0;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (typeof unsub === "function") {
      try { unsub(); } catch {}
      unsub = null;
    }
    if (typeof win?.removeEventListener === "function") {
      win.removeEventListener("pagehide", stop);
    }
  };

  if (typeof win?.addEventListener === "function") {
    win.addEventListener("pagehide", stop, { once: true });
  }

  const ready = (async () => {
    try {
      activeSdk ??= await loadSDK(win, doc);
      if (stopped || !activeSdk) return state;

      const supportCheck = async name => {
        if (typeof activeSdk.isSupport !== "function") return false;
        return (await activeSdk.isSupport(name)) === true;
      };
      const [onChangeRes, getStateRes, setModeRes] = await Promise.allSettled([
        supportCheck("onContainerChange"),
        supportCheck("getContainerState"),
        supportCheck("setContainerMode"),
      ]);
      if (stopped) return state;

      const supportOnChange = onChangeRes.status === "fulfilled" && onChangeRes.value === true;
      const supportGetState = getStateRes.status === "fulfilled" && getStateRes.value === true;
      canSetMode = setModeRes.status === "fulfilled" && setModeRes.value === true;

      if (supportOnChange && typeof activeSdk.onContainerChange === "function") {
        try {
          const cancel = activeSdk.onContainerChange(next => {
            if (stopped || !next) return;
            pushCount += 1;
            state = applyContainerState(next, { doc, win });
          });
          if (typeof cancel === "function") unsub = cancel;
        } catch {}
      }

      if (supportGetState && typeof activeSdk.getContainerState === "function" && pushCount === 0) {
        try {
          const initial = await activeSdk.getContainerState();
          if (!stopped && pushCount === 0 && initial) {
            state = applyContainerState(initial, { doc, win });
          }
        } catch {}
      }
      return state;
    } catch {
      return state;
    }
  })();

  async function setMode(req) {
    if (!canSetMode || !activeSdk || typeof activeSdk.setContainerMode !== "function") return false;
    try {
      await activeSdk.setContainerMode(req);
      return true;
    } catch {
      return false;
    }
  }

  return {
    ready,
    get state() { return state; },
    get canSetMode() { return canSetMode; },
    setMode,
    stop,
  };
}
