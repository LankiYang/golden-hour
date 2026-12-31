// One set of gameplay elements for the original lobby and the standalone
// development page. No menu markup, account data or runtime globals here.
export function mountTrainingOverlay(root, classic = false) {
  const template = (root.ownerDocument || root).createElement('template');
  template.innerHTML = `<div id="hud" hidden>
    <div id="m200-scope" aria-hidden="true" hidden></div>
    <div id="wound"></div>
    <div id="incoming" aria-hidden="true">
      <svg viewBox="0 0 200 200" hidden><path id="damage-arc" d="M46 21 Q100 -14 154 21 Q100 6 46 21 M95 16 H105 L100 22 Z"/></svg>
      <svg viewBox="0 0 200 200" hidden><use href="#damage-arc"/></svg>
      <svg viewBox="0 0 200 200" hidden><use href="#damage-arc"/></svg>
    </div>
    <canvas id="radar" aria-label="小地图" width="320" height="320"></canvas>
    <div class="score"><button id="score-toggle" aria-label="查看战绩" aria-controls="standings" aria-expanded="false" type="button"></button><b id="our">0</b><div><time id="time">08:00</time><small id="goal"></small></div><b id="their">0</b></div>
    <div id="feed"></div>
    <div id="reticle"><i></i><i></i><i></i><i></i></div>
    <div id="hit" aria-hidden="true"></div>
    <div id="notice" role="status" hidden>
      <strong>+100</strong><b id="elimination"></b><span id="target-name"></span><b id="chain" hidden></b>
    </div>
    <div id="respawn" hidden><span id="deploy-label">等待重新部署</span><b id="deploy-count"></b></div>
    <div class="health"><small>生命值</small><strong id="health">100</strong><div><i></i></div></div>
    <div class="ammo"><div><span id="weapon"></span><small><kbd>G</kbd> 手雷 <b id="frags">2</b></small></div>
      <strong id="ammo"></strong><span id="reserve"></span>
    </div>
    <div id="reload" hidden><span id="reload-label">更换弹匣</span><div><i></i></div></div>
    <div id="tip" hidden>按住左键射击 · 右键拖动瞄准</div>
    <button id="pause" type="button" aria-label="暂停"><svg viewBox="0 0 16 16" fill="currentColor"><path d="M3 2h3v12H3zM10 2h3v12h-3z"/></svg></button>
    <div id="touch" hidden>
      ${classic ? '<button data-key="k9" type="button">军犬</button><button data-key="dive" type="button">飞扑</button>' : ''}
      <button data-key="sprint" type="button" aria-pressed="false">冲刺</button>
      <button data-key="melee" aria-label="近战">近战</button>
      <div id="move"><i></i></div>
      <button data-key="fire">开火</button><button data-key="ads">瞄准</button><button data-key="reload">换弹</button>
      <button data-key="swap">切枪</button><button data-key="jump">跳</button><button data-key="grenade">雷</button><button data-key="crouch">蹲</button>
    </div>
  </div>
  <aside id="standings" aria-label="本局战绩" hidden>
    <div class="standings-heading"><strong></strong><span></span></div>
    <div class="standings-teams"></div>
  </aside>`;
  root.append(template.content);
}
