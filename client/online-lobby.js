import { setTeamPerspective } from "./allegiance.js";
import { RoomDirectory } from "./lobby.js";
import { lobbySelection } from "./lobby-selection.js";
import { loadCatalog } from "./catalog.js";
import { filterClientCatalog, modeAdapter } from "./content-capabilities.js";
import { roundRules } from "./round-hud.js";
import { MapPicker } from "./maps/map-picker.js";
import {
  STANDARD_LEGEND, actionButton, el, fieldRow, navButton, pageShell,
  sectionHeader, selectControl, splitLayout,
} from "./ui/primitives.js";

const rosterTip = "人机自动就绪 · 真人加入替换人机 · 断线由人机代打";

export const difficultyLabel = (value) => ({ recruit: "新兵", regular: "普通", normal: "普通", hardened: "强化", veteran: "老兵" }[value] || "普通");

function text(node, value) {
  const next = String(value);
  if (node.textContent !== next) node.textContent = next;
}

// A refreshed roster usually has the same seats. Keep their DOM and only
// replace a team's rows when its size changes (e.g. the cooperative squad).
function createTeamColumn(team) {
  const title = el("b"), score = el("em");
  const header = el("div", { className: "th" }, title, score);
  const section = el("section", { className: "t" + team });
  let seats = [];
  function update({ name: teamName, capacity }, room, self, playing, coop) {
    const players = room.players.filter(p => p.team === team);
    text(title, teamName);
    text(score, playing ? room.scores[team] : `${players.length} / ${capacity}`);
    if (seats.length !== players.length || !section.firstElementChild) {
      seats = players.map((_, i) => {
        if (seats[i]) return seats[i];
        const name = el("b"), role = el("small"), state = el("span");
        const row = el("div", null, el("span", { text: String(i + 1).padStart(2, "0") }),
          el("span", null, name, role), state);
        return { row, name, role, state };
      });
      section.replaceChildren(header, ...seats.map(seat => seat.row));
    }
    players.forEach((p, i) => {
      const { row, name, role, state } = seats[i];
      const me = p.id === self, host = p.id === room.host;
      const classes = "rw online-member" + (me ? " me" : "") + (host ? " room-host" : "");
      if (row.className !== classes) row.className = classes;
      const displayName = p.name + (me ? "（你）" : "");
      if (name.textContent !== displayName) name.title = name.textContent = displayName;
      text(role, host ? "房主" : p.bot ? "自动补位" : "真人干员");
      text(state, playing ? `${p.kills} / ${p.deaths}` : p.bot ? "人机 · 就绪" :
        p.connected ? "在线" : coop ? "已断线" : "人机代打");
    });
  }
  return { section, team, update };
}

export function createOnlineLobby({ menus, router, ctx, net, multiplayerEnabled, session, authorizing }) {
  let clientCatalog = null;
  const $ = (id) => document.getElementById(id);
  const visible = (id, value) => {
    $(id).hidden = !value;
  };
  const label = (id, value) => text($(id), value);
  const page = pageShell({
    menus,
    id: "online",
    title: "联机作战",
    meta: "暮色酒店 · 团队死斗 · 先到 40 分",
    metaClass: "online-mode",
    backAct: "online-back",
    legend: STANDARD_LEGEND,
    body: splitLayout({
      className: "online-layout",
      leftClass: "online-commands",
      rightClass: "online-squad",
      leftTag: "div",
      rightTag: "div",
      header: el("div", { className: "map-briefing", id: "online-maps" },
        el("h3", { className: "sech", id: "online-map-heading", text: "选择地图" }),
        el("div", { id: "online-map", className: "map-grid", role: "radiogroup", "aria-labelledby": "online-map-heading" }),
        el("p", { className: "map-notice", id: "online-map-status", role: "status", text: "正在读取可用地图…" }),
      ),
      left: [
        sectionHeader({ title: "公共房间大厅", titleId: "online-section", meta: "房间规则", metaId: "online-members" }),
        el("div", { id: "online-connect" },
          fieldRow({
            label: "干员呼号",
            control: el("strong", { id: "online-name", dataset: { toyName: "" }, text: "匿名干员" }),
          }),
          el("div", { className: "mw-seg-field" },
            el("span", { className: "mw-seg-label", text: "作战模式" }),
            el("div", { id: "online-mode-tabs", className: "mw-seg-group", role: "radiogroup", "aria-label": "选择模式" }),
            selectControl({
              id: "online-mode-select",
              ariaLabel: "选择模式",
              options: [],
            }),
          ),
          el("div", { id: "online-coop-difficulty", className: "mw-seg-field", hidden: true },
            el("span", { className: "mw-seg-label", text: "尸潮难度" }),
            el("div", { id: "online-coop-tabs", className: "mw-seg-group", role: "radiogroup", "aria-label": "僵尸难度" }),
            selectControl({
              id: "online-coop-select",
              ariaLabel: "僵尸难度",
              value: "normal",
              options: [
                { value: "recruit", label: "新兵" },
                { value: "normal", label: "普通", selected: true },
                { value: "veteran", label: "老兵" },
              ],
            }),
          ),
          navButton({ id: "online-quick", act: "online-quick", label: "快速加入", hint: "自动匹配 · 空位补齐人机 ▸", primary: true }),
          navButton({ id: "online-create", act: "online-create", label: "创建房间", hint: "自建编队 · 房主开战 ›" }),
          el("p", { className: "online-connect-hint", text: "优先加入所选地图的公开对局，没空位时自动建房开战。" }),
        ),
        el("div", { id: "online-room", hidden: true },
          navButton({ id: "online-next", act: "online-next", label: "再来一局", hint: "当前房间立即开战 ›", primary: true, hidden: true }),
          navButton({ id: "online-resume", act: "online-resume", label: "返回战场", hint: "›", hidden: true }),
        ),
        navButton({ act: "online-gunsmith", label: "枪匠", hint: "使用当前装备 ›", hintId: "online-loadout" }),
        navButton({ id: "online-leave", act: "online-leave", label: "退出房间", hint: "返回主菜单", hidden: true }),
        el("p", { id: "online-status", role: "status", text: "快速加入或在大厅选择房间，空位自动补齐人机。" }),
        el("p", { id: "online-error", role: "alert", hidden: true }),
      ],
      right: [
        el("div", { id: "online-hall" },
          el("div", { className: "kicker", text: "PUBLIC ROOMS · 公开战场" }),
          sectionHeader({
            title: "实时房间列表",
            className: "online-hall-heading",
            action: actionButton({ id: "online-refresh", act: "online-refresh", label: "刷新连接" }),
          }),
          el("p", { id: "online-directory-status", role: "status", text: "正在获取公开房间…" }),
          el("div", { id: "online-list", className: "online-room-list", "aria-label": "公开房间" }),
          el("p", { className: "online-fill", text: "真人加入接替人机。快速加入立即作战；自建房间由房主开战。可前往枪匠配置武器。" }),
        ),
        el("div", { id: "online-roster", hidden: true },
          sectionHeader({ title: "编队准备", titleId: "online-phase", meta: "真人优先 · 自动补位" }),
          el("h3", { id: "online-result", hidden: true }),
          el("div", { className: "tbl", id: "online-teams" }),
          el("div", { className: "online-team-actions" },
            actionButton({ id: "online-team-a", act: "online-team-a", label: "加入先锋" }),
            actionButton({ id: "online-team-b", act: "online-team-b", label: "加入余烬" }),
          ),
          el("p", { className: "online-fill", text: rosterTip }),
        ),
      ],
    }),
  });

  const onlinePicker = new MapPicker($('online-map'), 'online-map');
  let directorySnapshot;
  const directory = new RoomDirectory({
    origin: document.documentElement.dataset.apiOrigin,
    pageURL: location.href,
    onChange(snapshot) { directorySnapshot = snapshot; renderDirectory(snapshot); },
  });
  let catalogPromise;
  function renderSelectTabs(containerId, selectId) {
    const container = $(containerId);
    const select = $(selectId);
    if (!container || !select) return;
    // Keep menu focus and event handlers while changing map, difficulty or busy state.
    // A catalog refresh can replace the options even when their IDs are unchanged.
    const options = [...select.options];
    if (container.children.length !== options.length ||
        options.some((opt, i) => container.children[i].dataset.value !== opt.value)) {
      container.replaceChildren(...options.map(({ value }) => el('button', {
        type: 'button', className: 'mw-seg-btn', role: 'radio', dataset: { value },
        on: { click() {
          const current = [...select.options].find(option => option.value === value);
          if (select.disabled || !current || current.disabled || select.value === value) return;
          select.value = value;
          menus.cb?.sound?.('click');
          select.dispatchEvent(new Event('change'));
        } },
      })));
    }
    options.forEach((opt, i) => {
      const button = container.children[i];
      const active = opt.value === select.value;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-checked', String(active));
      button.disabled = select.disabled || opt.disabled;
      button.title = opt.disabled ? '当前地图不支持此模式' : '';
      if (button.textContent !== opt.textContent) button.textContent = opt.textContent;
    });
  }

  function lobbyAdapter(id) {
    const mode = clientCatalog?.modes.find(entry => entry.id === id);
    return mode && modeAdapter(mode.clientAdapter);
  }
  const isCoop = id => lobbyAdapter(id)?.cooperative === true;

  function syncModeSelection(selectMode = false) {
    if (!onlinePicker.selected || !clientCatalog) return;
    const select = $('online-mode-select');
    let next = lobbySelection(clientCatalog, onlinePicker.value, select.value, selectMode);
    if (onlinePicker.value !== next.mapId && !onlinePicker.select(next.mapId)) {
      next = lobbySelection(clientCatalog, onlinePicker.value, select.value);
    }
    for (const option of select.options) option.disabled = !next.enabled.has(option.value);
    select.value = next.modeId;
    const adapter = lobbyAdapter(next.modeId);
    const coop = adapter?.cooperative === true;
    visible('online-coop-difficulty', coop);
    $('online-connect').classList.toggle('coop-connect', coop);
    if (!session.room) status(coop ? '选择难度，创建房间或快速开始行动。' : '选择地图与模式，快速加入或在大厅加入公开房。');
    page.querySelector('.online-connect-hint').textContent = adapter?.hint?.(next.modeId)
      || '优先加入所选地图的公开对局，没空位时自动建房开战。';
    $('online-quick').querySelector('em').textContent = coop ? '进入行动 · 最多四人合作 ›' : '自动匹配 · 空位补齐人机 ▸';
    setJoinBusy();
  }
  $('online-mode-select').addEventListener('change', () => syncModeSelection(true));
  $('online-coop-select').addEventListener('change', () => renderSelectTabs('online-coop-tabs', 'online-coop-select'));
  renderSelectTabs('online-mode-tabs', 'online-mode-select');
  renderSelectTabs('online-coop-tabs', 'online-coop-select');

  function ensureCatalog({ force = false } = {}) {
    if (!multiplayerEnabled) return Promise.resolve(null);
    if (force) catalogPromise = null;
    if (!catalogPromise) {
      label('online-map-status', '正在读取可用地图…');
      visible('online-map-status', true);
      const request = catalogPromise = loadCatalog(document.documentElement.dataset.apiOrigin, location.href)
        .catch(error => {
          // A cold graphics startup can block the first response until its timeout.
          if (error?.name !== 'TimeoutError') throw error;
          return loadCatalog(document.documentElement.dataset.apiOrigin, location.href);
        })
        .then(filterClientCatalog)
        .then(catalog => {
          if (request !== catalogPromise) return catalogPromise;
          clientCatalog = catalog;
          const select = $('online-mode-select');
          const previousMode = select.value;
          select.replaceChildren(...catalog.modes.map(mode => new Option(mode.name, mode.id)));
          select.value = catalog.modes.some(mode => mode.id === previousMode) ? previousMode : catalog.defaultMode;
          onlinePicker.setMaps(catalog.maps, catalog.defaultMap);
          syncModeSelection();
          if (directory.active && directorySnapshot) renderDirectory(directorySnapshot);
          visible('online-map-status', false);
          return catalog;
        })
        .catch(failure => {
          if (request !== catalogPromise) return catalogPromise;
          catalogPromise = null;
          label('online-map-status', '地图列表加载失败，可点击「刷新连接」重试。');
          throw failure;
        });
    }
    return catalogPromise;
  }

  function syncDirectory() {
    directory.setActive(multiplayerEnabled && menus.page === "online" && !menus.root.classList.contains("hidden") && !session.room && !session.busy && !document.hidden);
  }
  document.addEventListener("visibilitychange", syncDirectory);
  router.onVisibilityChange(syncDirectory);

  function status(value) {
    const transport = { webrtc: "WebRTC", webtransport: "WebTransport", websocket: "兼容连接" }[net.metrics.transport];
    label("online-status", value + (net.writer && transport ? ` · ${transport}` : ""));
  }
  function error(value) {
    label("online-error", value);
    visible("online-error", true);
  }
  function setJoinBusy() {
    const { busy } = session, identityAuthBusy = authorizing();
    for (const id of ['online-quick', 'online-create'])
      $(id).disabled = busy || identityAuthBusy || !onlinePicker.selected;
    $('online-refresh').disabled = busy;
    $('online-coop-select').disabled = busy;
    $('online-mode-select').disabled = busy || $('online-mode-select').options.length < 2;
    renderSelectTabs('online-mode-tabs', 'online-mode-select');
    renderSelectTabs('online-coop-tabs', 'online-coop-select');
    onlinePicker.setDisabled(busy);
    for (const button of $("online-list").querySelectorAll("button"))
      button.disabled = busy || identityAuthBusy || button.dataset.joinable !== "true";
  }
  function renderDirectory({ state, rooms, message }) {
    const { busy } = session, identityAuthBusy = authorizing();
    label("online-directory-status", state === "loading"
      ? message || "正在获取公开房间…"
      : state === "offline" ? message
        : rooms.length ? `${rooms.length} 个公开房间 · 实时更新` : "暂无公开房间。点击快速加入，自动创建并立即开战。");
    const list = $("online-list");
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.act : null;
    list.replaceChildren();
    const phases = { lobby: "房间准备", countdown: "开战倒计时", live: "对局进行中", over: "等待再战" };
    if (!rooms.length) {
      list.append(el("div", { className: "mw-empty-rooms" },
        el("strong", { text: state === "loading" ? "正在扫描活跃战区…" : state === "offline" ? "服务器连接受限" : "当前暂无公开房间" }),
        el("span", { text: state === "offline" ? "点击右上角「刷新连接」重试，或先进入单人训练。" : "点击左侧「快速加入」即可开启所选模式。" }),
      ));
    }
    for (const summary of rooms) {
      const entry = document.createElement("section");
      entry.className = "online-room-entry";
      const info = document.createElement("div");
      const host = document.createElement("b");
      host.textContent = summary.hostName + " 的房间";
      const details = document.createElement("span");
      const roster = isCoop(summary.modeId) ? difficultyLabel(summary.difficulty) : `${difficultyLabel(summary.difficulty)}人机 · ${summary.humans} 真人 / ${summary.bots} 人机`;
      details.textContent = `${summary.mapName || summary.mapId || "未知地图"} · ${summary.modeName || summary.modeId || "未知模式"} · ${phases[summary.phase]} · ${roster} · ${summary.humans}/${summary.capacity} 席`;
      info.append(host, details);
      const button = actionButton({
        act: "online-room:" + summary.room,
        label: summary.joinable ? "加入战场 ›" : "真人已满",
        disabled: busy || identityAuthBusy || !summary.joinable,
        dataset: { joinable: String(summary.joinable), phase: summary.phase },
      });
      entry.append(info, button);
      list.append(entry);
    }
    if (focused) {
      const next = [...list.querySelectorAll("button")].find((button) => button.dataset.act === focused && !button.disabled);
      (next || $("online-quick")).focus({ preventScroll: true });
    }
  }
  let roster = [];
  function renderRoom() {
    const { room, busy, current: me, inMatch: active } = session;
    setTeamPerspective(page, me?.team);
    const adapter = modeAdapter(room?.modeAdapter) || lobbyAdapter(room?.modeId);
    const coop = adapter?.cooperative === true;
    const difficulty = difficultyLabel(room?.difficulty || ctx.settings.difficulty);
    page.querySelector(".online-mode").textContent = room
      ? `${room.mapName || room.mapId} · ${room.modeName || room.modeId} · ${difficulty}${coop ? "" : "人机"}`
      : "选择地图与模式，创建或快速加入";
    visible("online-connect", !room);
    visible('online-maps', !room);
    setJoinBusy();
    visible("online-hall", !room);
    syncDirectory();
    for (const id of ["online-room", "online-roster", "online-leave"])
      visible(id, !!room);
    if (!room) {
      if (roster.length) {
        $("online-teams").replaceChildren();
        roster = [];
      }
      label("online-section", "公共房间大厅");
      label("online-members", "房间规则");
      status(isCoop($("online-mode-select").value) ? "选择难度，创建房间或快速开始行动。" : "快速加入或在大厅选择房间，空位自动补齐人机。");
      return;
    }
    if (menus.page === "online") menus.root.dataset.bg = "dim";
    const humans = room.players.filter(p => !p.bot);
    const over = room.phase === "over";
    const intermission = over && roundRules(room, adapter).matchFinished?.(room) === false;
    const showScores = active || over;
    label("online-section", active ? "公开战场" : "房间编队");
    label("online-members", coop ? `${humans.length} / ${room.capacity} 干员` : `${humans.length} 真人 / ${room.players.length - humans.length} 人机`);
    text(page.querySelector('#online-roster .sech span:last-child'), showScores ? '击杀 / 死亡' : coop ? '最多四人合作' : '真人优先 · 自动补位');
    text(page.querySelector('#online-roster .online-fill'), coop ? '中途加入将在下一轮整备入场。' : rosterTip);
    label(
      "online-phase",
      active ? "对局进行中" : intermission ? "回合战绩" : over ? "对局战绩" : "编队准备",
    );
    const teams = adapter?.lobby?.(room) ||
      Array.from({ length: room.teamCount }, (_, id) => ({ id, name: `队伍 ${id + 1}`, capacity: room.teamSize }));
    if (roster.length !== teams.length || teams.some(({ id }, i) => roster[i].team !== id)) {
      roster = teams.map(({ id }) => createTeamColumn(id));
      $("online-teams").replaceChildren(...roster.map(column => column.section));
    }
    roster.forEach((column, i) => column.update(teams[i], room, net.id, showScores, coop));
    const isHost = me?.id === room.host;
    const nextLabel = over ? "再来一局" : "开始对局";
    const canArrange = !active && (room.phase === "lobby" || (over && !intermission));
    visible("online-next", canArrange && isHost);
    $("online-next").querySelector("b").textContent = nextLabel;
    $("online-next").querySelector("em").textContent = coop ? "房主开始 · 进入行动 ›" : "房主开战 · 空位人机补齐 ›";
    $("online-next").disabled = !canArrange || !session.canStart;
    visible("online-resume", active);
    $("online-resume").disabled = !session.canResume;
    for (const [index, id] of ["online-team-a", "online-team-b"].entries()) {
      const team = teams[index], button = $(id);
      visible(id, !coop && !!team);
      if (coop || !team) {
        button.disabled = true;
        continue;
      }
      // A disconnected player keeps their seat. Only bots can be replaced.
      const current = me?.team === team.id;
      const full = humans.filter(p => p.team === team.id).length >= team.capacity;
      button.disabled = !canArrange || !me || current || full || busy || session.recovering;
      const mark = current ? "true" : null;
      if (button.ariaCurrent !== mark) button.ariaCurrent = mark;
      text(button, current ? `已在${team.name}` : full ? `${team.name}已满` : `加入${team.name}`);
      button.title = !canArrange ? "对局中不能换队" : current ? "当前队伍" : full ? "该队伍的真人席位已满" : "";
    }
    visible("online-result", over && !intermission);
    if (over && !intermission)
      label(
        "online-result",
        coop ? room.modeState?.result || "行动结束" : room.winner < 0
          ? "平局"
          : room.winner === me?.team
            ? "任务完成 · 胜利"
            : "任务结束 · 再战",
      );
    if (session.recovering) return status("连接中断，正在恢复…");
    if (intermission) return status("本回合结束，等待下一回合自动开始。");
    if (active) return status(coop ? "行动进行中。" : "战场持续运行，空位由人机补齐。");
    const prompt = isHost ? `准备好后，点击「${nextLabel}」` : "等待房主开始对局";
    status(prompt + (coop ? "。" : "，空位由人机补齐。"));
  }

  function selection() {
    const select = $("online-mode-select");
    return {
      mapId: onlinePicker.value, mapName: onlinePicker.selected?.name,
      modeId: select.value, modeName: select.selectedOptions[0]?.textContent,
      difficulty: isCoop(select.value) ? $("online-coop-select").value : ctx.settings.difficulty,
    };
  }
  return {
    page, onlinePicker, syncModeSelection, setJoinBusy, status, error, isCoop, selection,
    catalog: ensureCatalog, render: renderRoom,
    clearError() { visible("online-error", false); },
    busy() { setJoinBusy(); syncDirectory(); visible("online-error", false); },
    refresh() { directory.retry(); void ensureCatalog({ force: true }).catch(() => {}); },
    refreshRoster() {
      if (menus.page === "online") renderRoom();
      else if (menus.page === "pause") {
        if (session.engine.refreshPause) session.engine.refreshPause();
        else menus._refreshPause();
      }
    },
  };
}
