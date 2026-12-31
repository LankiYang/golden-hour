import { startupPolicy } from "./performance-policy.js";
import { clearInputState } from "./desktop-input.js";
import { GamepadControls, navigateGamepadMenu } from "./gamepad-controls.js";
import { KeyBindings } from "./key-bindings.js";
import { aimPreferences, installAimInput } from "./aim-input.js";

export const INPUT_SETTINGS_KEY = "gh-input-devices-v1";
export const INPUT_MODES = ["auto", "keyboard", "touch", "gamepad"];
export function inputPreferences(value = {}) {
  const number = (key, fallback, min, max) => Number.isFinite(value[key]) ? Math.max(min, Math.min(max, value[key])) : fallback;
  return { mode: INPUT_MODES.includes(value.mode) ? value.mode : "auto",
    sensitivity: number("sensitivity", 1, .25, 3), deadzone: number("deadzone", .18, .08, .35),
    invertY: value.invertY === true, aim: aimPreferences(value.aim) };
}

export class InputDevices extends EventTarget {
  constructor({ storage, handheld = false, win, doc, getPads } = {}) {
    super();
    this.storage = storage;
    this.keyBindings = new KeyBindings({ storage });
    this.win = win;
    this.doc = doc;
    this.handheld = handheld;
    this.getPads = getPads;
    let saved;
    try { saved = JSON.parse(storage?.getItem(INPUT_SETTINGS_KEY) || "{}"); } catch {}
    this.preferences = inputPreferences(saved || {});
    this.automatic = handheld ? "touch" : "keyboard";
    this.effective = this.preferences.mode === "auto" ? this.automatic : this.preferences.mode;
    this.padStatus = "尚未检测到手柄，连接后按任意按键。";
    this.events = new AbortController();
    const options = { capture: true, signal: this.events.signal };
    win?.addEventListener("pointerdown", event => {
      this.choose(event.pointerType === "touch" || event.pointerType === "pen" ? "touch" : "keyboard");
    }, options);
    win?.addEventListener("keydown", event => {
      if (!event.metaKey && !event.ctrlKey && !event.altKey) this.choose("keyboard");
    }, options);
    this.paint();
  }
  paint() {
    const body = this.doc?.body;
    if (body) {
      body.dataset.inputMode = this.effective;
      for (const mode of INPUT_MODES.slice(1)) body.classList.toggle("input-" + mode, mode === this.effective);
    }
  }
  save(value) {
    const previous = this.effective;
    const previousAim = this.preferences.aim[previous];
    this.preferences = inputPreferences({ ...this.preferences, ...value });
    this.effective = this.preferences.mode === "auto" ? this.automatic : this.preferences.mode;
    let saved = true;
    try { if (!this.storage) throw Error(); this.storage.setItem(INPUT_SETTINGS_KEY, JSON.stringify(this.preferences)); } catch { saved = false; }
    if (previous !== this.effective) this.changed();
    else {
      const aim = this.preferences.aim[this.effective];
      if (aim.mode !== previousAim.mode || aim.auto !== previousAim.auto) this.runtime?.input.aim?.reset();
      this.dispatchEvent(new Event("change"));
    }
    return saved;
  }
  choose(mode) {
    if (this.preferences.mode !== "auto" || this.effective === mode) return;
    this.automatic = mode;
    this.effective = mode;
    this.changed();
  }
  changed() {
    this.pause();
    this.gamepad?.reset();
    const touch = this.runtime?.touch ?? this.win?.GHTouch;
    touch?.deactivate();
    if (this.runtime) clearInputState(this.runtime.input);
    this.paint();
    touch?.setDevice();
    this.dispatchEvent(new Event("change"));
  }
  pause() {
    if (!this.runtime) return;
    if (this.suspend) this.suspend();
    else {
      const { input, game, ctx } = this.runtime;
      clearInputState(input);
      if (game.state === "playing") {
        input.onLockChange?.(false);
        if (game.state === "playing") { game.state = "paused"; ctx.hud.show("pause"); }
      }
    }
  }
  bind(runtime, suspend, { menuOnly = false } = {}) {
    if (this.runtime) return;
    this.runtime = runtime;
    this.suspend = suspend;
    if (!menuOnly) {
      const input = runtime.input, manager = this, lock = input.lock;
      installAimInput(runtime, this);
      input.lock = function (...args) {
        if (manager.effective === "gamepad") return manager.activate();
        return lock.apply(this, args);
      };
    }
    this.gamepad = new GamepadControls({ manager: this, runtime, getPads: this.getPads, menuOnly,
      menu: action => navigateGamepadMenu(runtime, action, this.doc), doc: this.doc });
    const loop = time => {
      this.gamepad.poll(time);
      if (!this.events.signal.aborted) this.frame = this.win.requestAnimationFrame(loop);
    };
    this.frame = this.win?.requestAnimationFrame(loop);
    for (const type of ["blur", "pagehide"]) this.win?.addEventListener(type, () => this.gamepad.suspend(), { signal: this.events.signal });
    this.doc?.addEventListener("visibilitychange", () => { if (this.doc.hidden) this.gamepad.suspend(); }, { signal: this.events.signal });
  }
  activate() {
    if (this.effective !== "gamepad" || !this.runtime || this.doc?.hidden) return false;
    if (!this.gamepad?.connected) { this.pause(); return false; }
    this.gamepad.reset();
    const input = this.runtime.input;
    input.touchActive = true;
    input.enabled = true;
    input.allowLock = false;
    input.onLockChange?.(true);
    return true;
  }
  status(value) {
    if (value === this.padStatus) return;
    this.padStatus = value;
    this.dispatchEvent(new Event("change"));
  }
  dispose() {
    this.events.abort();
    if (this.frame !== undefined) this.win?.cancelAnimationFrame(this.frame);
    this.gamepad?.reset();
  }
}

export function createInputDevices(doc = document) {
  const win = doc.defaultView, nav = win.navigator;
  let storage;
  try { storage = win.localStorage; } catch {}
  const handheld = startupPolicy({ coarse: win.matchMedia?.("(pointer: coarse)").matches,
    mobile: nav.userAgentData?.mobile, userAgent: nav.userAgent,
    platform: nav.platform, maxTouchPoints: nav.maxTouchPoints }).mobile;
  return new InputDevices({ storage, handheld, win, doc, getPads: () => nav.getGamepads?.() });
}
