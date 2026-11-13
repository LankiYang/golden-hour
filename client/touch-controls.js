import { TouchInput, stickVector } from "./touch-input.js";

const heldActions = {
  fire: "Mouse0",
  jump: "Space",
  reload: "KeyR",
  grenade: "KeyG",
  melee: "KeyV",
  upgrade: "KeyB",
  dive: "KeyX",
  inspect: "KeyT",
};
const toggleActions = { aim: "Mouse1", sprint: "ShiftLeft", score: "Tab" };
const actions = [
  ["fire", "开火"], ["aim", "瞄准"], ["jump", "跳跃"],
  ["crouch", "蹲下"], ["reload", "换弹"], ["swap", "切枪"],
  ["sprint", "冲刺"], ["grenade", "手雷", true],
  ["melee", "近战", true], ["upgrade", "军犬", true],
  ["dive", "飞扑", true],
];

class TouchControls {
  constructor() {
    this.coarse = matchMedia("(pointer: coarse)");
    this.enabled = this.coarse.matches;
    this.usedTouch = false;
    this.pointers = new Map();
    this.owners = new Map();
    this.vector = {};
    this.buttons = new Map();
    this.root = document.createElement("div");
    this.root.id = "touch-controls";
    this.root.hidden = true;
    this.root.setAttribute("aria-label", "触屏战斗操作");
    this.look = document.createElement("div");
    this.look.id = "touch-look";
    this.look.setAttribute("aria-label", "拖动调整视角");
    this.stick = document.createElement("div");
    this.stick.id = "touch-stick";
    this.stick.setAttribute("aria-label", "移动摇杆");
    this.stick.innerHTML = '<span class="touch-stick-knob"></span>';
    const group = document.createElement("div");
    group.className = "touch-actions";
    for (const [action, label, offline] of actions) {
      const button = this.button(action, label);
      if (offline) button.dataset.offline = "";
      group.append(button);
    }
    this.root.append(this.look, this.stick, group);
    this.utility = document.createElement("div");
    this.utility.className = "touch-utility";
    for (const [action, label] of [["score", "战绩"], ["pause", "暂停"], ["inspect", "检视"], ["fullscreen", "全屏"]])
      this.utility.append(this.button(action, label));
    this.rotate = document.createElement("div");
    this.rotate.id = "touch-rotate";
    this.rotate.hidden = true;
    this.rotate.setAttribute("role", "status");
    this.rotate.innerHTML = '<div class="touch-rotate-icon" aria-hidden="true">↻</div><div class="touch-rotate-title">请横屏游玩</div><div class="touch-rotate-note">旋转手机或平板，使用左侧摇杆移动、右侧拖动瞄准。若无法旋转，请关闭设备的方向锁定。</div>';
    document.body.append(this.root, this.utility, this.rotate);
    this.buttons.get("fullscreen").hidden = !(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
    this.root.addEventListener("pointerdown", (event) => this.pointerDown(event));
    this.utility.addEventListener("pointerdown", (event) => this.pointerDown(event));
    addEventListener("pointermove", (event) => this.pointerMove(event), { passive: false });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
      addEventListener(type, (event) => this.pointerEnd(event));
    addEventListener("pointerdown", (event) => {
      if (!this.usedTouch && (event.pointerType === "touch" || event.pointerType === "pen")) {
        this.usedTouch = true;
        this.setDevice();
      }
    }, { capture: true });
    for (const element of [this.root, this.utility]) {
      element.addEventListener("contextmenu", (event) => event.preventDefault());
      element.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-action]");
        if (event.detail === 0 && button && !button.disabled) {
          event.preventDefault();
          this.tap(button.dataset.action);
        }
      });
    }
    this.coarse.addEventListener("change", () => this.setDevice());
    addEventListener("resize", () => this.resize());
    globalThis.visualViewport?.addEventListener("resize", () => this.resize());
    addEventListener("orientationchange", () => this.resize());
    addEventListener("blur", () => this.suspend());
    addEventListener("pagehide", () => this.suspend());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.suspend();
    });
    this.setDevice();
  }
  button(action, label) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "touch-button";
    button.dataset.action = action;
    button.textContent = label;
    button.setAttribute("aria-label", label);
    if (toggleActions[action] || action === "crouch" || action === "fire")
      button.setAttribute("aria-pressed", "false");
    this.buttons.set(action, button);
    return button;
  }
  setDevice() {
    const enabled = this.coarse.matches || this.usedTouch;
    if (!enabled && this.enabled) this.deactivate();
    this.enabled = enabled;
    document.body.classList.toggle("touch-device", enabled);
    this.resize();
  }
  resize() {
    const portrait = this.enabled && innerHeight > innerWidth;
    if (portrait && !this.portrait) this.suspend();
    else if (this.pointers.size) this.reset();
    this.portrait = portrait;
    this.rotate.hidden = !portrait;
    document.body.classList.toggle("touch-portrait", portrait);
    this.update();
  }
  bind() {
    const gh = globalThis.GH;
    if (!gh?.ready) return false;
    if (!this.state) {
      this.gh = gh;
      this.state = new TouchInput(gh.debug.input);
    }
    return true;
  }
  activate() {
    if (!this.enabled || this.portrait || document.hidden || !this.bind()) return false;
    this.reset();
    this.state.input.touchActive = true;
    this.state.input.onLockChange?.(true);
    this.update();
    this.gh.debug.ctx.hud.hint("左侧摇杆移动 · 右侧拖动瞄准 · 按住开火可同时调整视角", 5);
    return true;
  }
  deactivate() {
    this.reset();
    if (this.state) this.state.input.touchActive = false;
  }
  suspend() {
    if (!this.enabled) return;
    this.deactivate();
    if (this.bind() && this.gh.G.state === "playing") this.state.input.onLockChange?.(false);
    this.update();
  }
  reset() {
    this.state?.reset();
    const pointers = [...this.pointers.values()];
    this.pointers.clear();
    this.owners.clear();
    for (const pointer of pointers)
      if (pointer.element.hasPointerCapture(pointer.id)) pointer.element.releasePointerCapture(pointer.id);
    this.stick.style.setProperty("--stick-x", "0px");
    this.stick.style.setProperty("--stick-y", "0px");
    for (const button of this.buttons.values())
      if (button.hasAttribute("aria-pressed")) button.setAttribute("aria-pressed", "false");
  }
  update() {
    if (!this.bind()) {
      this.utility.hidden = !this.enabled;
      for (const action of ["score", "pause", "inspect"]) this.buttons.get(action).hidden = true;
      return;
    }
    const { G, debug } = this.gh;
    const playing = G.state === "playing";
    const paused = G.state === "paused";
    const alive = debug.player.alive;
    const online = document.body.classList.contains("online-session");
    const interactive = this.enabled && !this.portrait && !document.hidden && playing && alive && debug.ctx.match.state !== "countdown" && debug.ctx.match.state !== "over";
    if ((!interactive && this.interactive) || (this.online !== undefined && this.online !== online)) this.reset();
    this.interactive = interactive;
    this.online = online;
    this.state.input.touchActive = this.enabled && !this.portrait && !document.hidden && playing;
    const board = this.state.input.keys.has("Tab") || this.state.input.touchKeys.has("Tab");
    const view = this.view;
    if (view && view.state === G.state && view.phase === debug.ctx.match.state &&
        view.alive === alive && view.online === online && view.board === board &&
        view.portrait === this.portrait && view.enabled === this.enabled &&
        view.hidden === document.hidden && view.revision === this.state.revision &&
        view.stance === debug.player.stance && view.mode === debug.player.mode) return;
    this.view = {
      state: G.state, phase: debug.ctx.match.state, alive, online, board,
      portrait: this.portrait, enabled: this.enabled, hidden: document.hidden,
      revision: this.state.revision, stance: debug.player.stance, mode: debug.player.mode,
    };
    this.root.hidden = !this.enabled || this.portrait || !playing || board;
    this.utility.hidden = !this.enabled || this.portrait;
    this.buttons.get("score").hidden = !playing;
    this.buttons.get("pause").hidden = !playing && !paused;
    this.buttons.get("inspect").hidden = !interactive;
    const pauseLabel = paused ? "继续" : "暂停";
    if (this.buttons.get("pause").textContent !== pauseLabel) {
      this.buttons.get("pause").textContent = pauseLabel;
      this.buttons.get("pause").setAttribute("aria-label", pauseLabel);
    }
    document.body.classList.toggle("touch-playing", this.enabled && playing);
    document.body.classList.toggle("touch-dead", this.enabled && playing && !alive);
    for (const [action, button] of this.buttons) {
      if (action in heldActions || action === "crouch" || action === "swap" || action === "aim" || action === "sprint")
        button.disabled = !interactive;
      if (button.hasAttribute("data-offline")) button.hidden = online;
      if (button.hasAttribute("aria-pressed")) {
        const code = heldActions[action] || toggleActions[action];
        const pressed = action === "crouch"
          ? (online ? this.state.input.touchKeys.has("KeyC") : debug.player.stance === "crouch" || debug.player.mode === "slide")
          : this.state.input.touchKeys.has(code);
        const value = String(pressed);
        if (button.getAttribute("aria-pressed") !== value) button.setAttribute("aria-pressed", value);
      }
    }
  }
  pointerDown(event) {
    if (!this.enabled || this.portrait || (event.pointerType === "mouse" && event.button !== 0)) return;
    const button = event.target.closest("button[data-action]");
    if (button?.disabled) return;
    event.preventDefault();
    const action = button?.dataset.action;
    if (action && !(action in heldActions)) {
      this.tap(action);
      return;
    }
    if (!this.interactive || this.owners.has(button || event.target)) return;
    let kind, element, code;
    if (event.target === this.stick || this.stick.contains(event.target)) {
      kind = "stick";
      element = this.stick;
    } else if (event.target === this.look || action === "fire") {
      kind = "look";
      element = button || this.look;
      code = heldActions[action];
    } else if (action in heldActions) {
      kind = "button";
      element = button;
      code = heldActions[action];
    } else return;
    if (element.hasAttribute("data-offline") && this.online) return;
    const pointer = { id: event.pointerId, element, kind, code, x: event.clientX, y: event.clientY };
    if (kind === "stick") pointer.rect = element.getBoundingClientRect();
    this.pointers.set(event.pointerId, pointer);
    this.owners.set(element, event.pointerId);
    element.setPointerCapture(event.pointerId);
    if (code) this.state.press(code);
    if (kind === "stick") this.moveStick(pointer, event);
    this.update();
  }
  pointerMove(event) {
    const pointer = this.pointers.get(event.pointerId);
    if (!pointer) return;
    event.preventDefault();
    if (pointer.kind === "stick") this.moveStick(pointer, event);
    if (pointer.kind === "look") {
      this.state.look((event.clientX - pointer.x) * 2, (event.clientY - pointer.y) * 2);
      pointer.x = event.clientX;
      pointer.y = event.clientY;
    }
  }
  moveStick(pointer, event) {
    const rect = pointer.rect;
    const radius = Math.max(0, Math.min(rect.width, rect.height) / 2 - 22);
    const v = stickVector(event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2, radius, this.vector);
    this.state.move(v.forward, v.right);
    this.stick.style.setProperty("--stick-x", `${v.x}px`);
    this.stick.style.setProperty("--stick-y", `${v.y}px`);
  }
  pointerEnd(event) {
    const pointer = this.pointers.get(event.pointerId);
    if (!pointer) return;
    this.pointers.delete(event.pointerId);
    this.owners.delete(pointer.element);
    if (pointer.code) this.state.release(pointer.code);
    if (pointer.kind === "stick") {
      this.state.move(0, 0);
      this.stick.style.setProperty("--stick-x", "0px");
      this.stick.style.setProperty("--stick-y", "0px");
    }
    if (pointer.element.hasPointerCapture(pointer.id)) pointer.element.releasePointerCapture(pointer.id);
    this.update();
  }
  tap(action) {
    if (action === "fullscreen") return this.fullscreen();
    if (!this.bind()) return;
    if (action === "pause") {
      if (this.gh.G.state === "paused") this.gh.debug.ctx.hud.menus.cb.onResume();
      else this.suspend();
      return;
    }
    if (action === "score") {
      if (this.gh.G.state !== "playing") return;
      // Stop captured movement/fire before opening the scrollable scoreboard.
      const opening = !this.state.input.touchKeys.has("Tab");
      this.reset();
      if (opening) this.state.press("Tab");
    } else if (this.interactive) {
      if (toggleActions[action]) this.state.toggle(toggleActions[action]);
      else if (action === "crouch") {
        if (this.online) this.state.toggle("KeyC");
        else {
          const crouched = this.gh.debug.player.stance === "crouch" || this.gh.debug.player.mode === "slide";
          if (crouched) this.state.release("KeyC");
          else this.state.press("KeyC");
          this.state.pulse("KeyC");
        }
      } else if (action === "swap") this.state.pulse(this.gh.debug.ctx.arsenal.cur === 0 ? "Digit2" : "Digit1");
      else if (heldActions[action]) this.state.pulse(heldActions[action]);
    }
    this.update();
  }
  async fullscreen() {
    try {
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        await exit.call(document);
      } else {
        const enter = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
        if (enter) await enter.call(document.documentElement);
      }
    } catch {
      if (this.bind()) this.gh.debug.ctx.hud.hint("浏览器未允许全屏，请通过浏览器菜单收起工具栏。", 4);
    }
  }
}

globalThis.GHTouch = new TouchControls();
