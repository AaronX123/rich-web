/* 大富翁·局域网 —— 浏览器客户端（Socket.IO） */
(function () {
  'use strict';

  const socket = io();
  const DICE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const money = (n) => '¥' + Number(n || 0).toLocaleString('zh-CN');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let state = null;
  let myId = null;
  const ui = {
    name: localStorage.getItem('richName') || '',
    char: null,
    dice: [1, 1],
    lastSeq: 0,
    modal: null,
    modalToken: 0,
    animating: false,
    animQueue: Promise.resolve(),
    animPending: 0,
    deferredModals: [],
    panels: { shop: false, bag: false, build: false },
  };

  // ---------- 通用 ----------
  // 头像：优先真实立绘，加载失败自动降级为 emoji
  // 音效（浏览器需用户交互后才能播放，失败时静默忽略）
  const sounds = {};
  let soundEnabled = true;
  function playSound(name) {
    if (!soundEnabled) return;
    try {
      if (!sounds[name]) sounds[name] = new Audio('/assets/audio/' + name + '.m4a');
      const a = sounds[name];
      a.currentTime = 0;
      const p = a.play();
      if (p && p.catch) p.catch(() => {});
    } catch (e) { /* 忽略音频错误 */ }
  }

  function avatarHtml(obj, cssClass) {
    const url = obj && (obj.avatarUrl || obj.avatar);
    const emoji = obj && (obj.emoji || obj.avatar) || '🙂';
    const cls = cssClass || '';
    if (url && /\.(png|jpe?g|webp)/i.test(url)) {
      return `<img class="${cls}" src="${esc(url)}" alt="" onerror="this.outerHTML='<span class=\\'${cls}\\'>${emoji}</span>'">`;
    }
    return `<span class="${cls}">${emoji}</span>`;
  }

  function myPlayer() { return state ? state.players.find((p) => p.id === myId) : null; }
  function currentPlayer() {
    return state && state.phase !== 'lobby' ? state.players[state.currentIndex] : null;
  }
  function tileAt(i) { return state && state.tiles ? state.tiles[i] : null; }

  function toast(msg, isError) {
    const box = $('#toastBox');
    const div = document.createElement('div');
    div.className = 'toast' + (isError ? ' err' : '');
    div.textContent = msg;
    box.appendChild(div);
    setTimeout(() => div.remove(), 3200);
  }

  // 玩家间行为的浮空提示：默认 5 秒后自动消失，也可点 × 提前关闭
  function dismissNotice(node) {
    if (!node || !node.parentNode || node.classList.contains('leaving')) return;
    clearTimeout(node._noticeTimer);
    node.classList.add('leaving');
    setTimeout(() => node.remove(), 200);
  }

  function showNotice(icon, html, kind) {
    const box = $('#floatNotices');
    if (!box) return;
    const node = document.createElement('div');
    node.className = 'float-notice ' + (kind || '');
    node.innerHTML =
      `<div class="float-notice__icon">${icon}</div>` +
      `<div class="float-notice__text">${html}</div>` +
      `<button class="float-notice__close" data-action="closeNotice" title="关闭">×</button>` +
      `<div class="float-notice__bar"></div>`;
    box.appendChild(node);
    node._noticeTimer = setTimeout(() => dismissNotice(node), 5000);

    const active = box.querySelectorAll('.float-notice:not(.leaving)');
    if (active.length > 4) dismissNotice(active[0]);
  }

  function act(event, data, silent) {
    socket.emit(event, data, (result) => {
      if (result && result.ok === false && !silent) toast(result.msg || '操作失败', true);
    });
  }

  // ---------- 棋盘 ----------
  function ensureBoard() {
    const board = $('#board');
    const mapId = state.mapId || 'world';
    if (board.dataset.mapId === mapId && board.querySelector('.tile')) return;
    // 地图切换：清除旧格子后按新地图重建
    board.querySelectorAll('.tile').forEach((el) => el.remove());
    board.dataset.mapId = mapId;
    state.tiles.forEach((t) => {
      const d = document.createElement('div');
      d.className = 'tile tile--' + t.type + (t.type === 'property' ? '' : ' tile--special');
      d.dataset.index = t.index;
      d.style.gridColumn = String(t.x + 1);
      d.style.gridRow = String(t.y + 1);
      d.innerHTML =
        (t.color ? `<div class="tile__stripe" style="background:${t.color}"></div>` : '') +
        `<div class="tile__icon">${t.icon}</div>` +
        `<div class="tile__name">${esc(t.name)}</div>` +
        (t.price ? `<div class="tile__price">${money(t.price)}</div>` : '') +
        `<div class="tile__tail"></div><div class="tile__pieces"></div>`;
      board.appendChild(d);
    });
  }

  function updateBoard() {
    ensureBoard();
    const board = $('#board');
    const cur = currentPlayer();
    state.tiles.forEach((t, i) => {
      const d = board.querySelector(`.tile[data-index="${i}"]`);
      if (!d) return;
      const st = state.tileState[i];
      let tail = '';
      if (st.ownerId) {
        const owner = state.players.find((p) => p.id === st.ownerId);
        if (owner) tail += `<span class="tile__owner-dot" style="background:${owner.color}" title="${esc(owner.name)}"></span>`;
      }
      if (st.level > 0) tail += `<span class="tile__houses">${'🏠'.repeat(Math.min(st.level, 5))}</span>`;
      d.querySelector('.tile__tail').innerHTML = tail;
      d.classList.toggle('blockaded', !!st.blockade);
      d.classList.toggle('blockade-mine', !!st.blockade && st.blockade.ownerId === myId);
      d.classList.toggle('highlight', !!cur && !cur.bankrupt && cur.position === i && state.phase !== 'lobby' && state.phase !== 'over');

      const pieces = state.players.filter((p) => !p.bankrupt && p.position === i);
      d.querySelector('.tile__pieces').innerHTML = pieces.map((p) =>
        `<div class="piece${ui.movingPlayer === p.id ? ' hidden' : ''}" data-pid="${p.id}" style="background:${p.color}" title="${esc(p.name)}">${avatarHtml(p)}</div>`
      ).join('');
    });
  }

  function tileCenter(index) {
    const board = $('#board');
    const b = board.getBoundingClientRect();
    const d = board.querySelector(`.tile[data-index="${index}"]`);
    if (!d) return { x: 0, y: 0 };
    const r = d.getBoundingClientRect();
    return { x: r.left - b.left + r.width / 2, y: r.top - b.top + r.height / 2 };
  }

  async function animateMove(playerId, path) {
    if (!playerId || !path || !path.length) return;
    const player = state.players.find((p) => p.id === playerId);
    if (!player) return;
    ui.movingPlayer = playerId;
    updateBoard();
    playSound('move');

    const board = $('#board');
    const fly = document.createElement('div');
    fly.className = 'fly-piece';
    if (player.avatarUrl) {
      fly.innerHTML = `<img src="${esc(player.avatarUrl)}" alt="">`;
    } else {
      fly.textContent = player.avatar;
    }
    fly.style.background = player.color;
    const start = tileCenter(path[0]);
    fly.style.transform = `translate(${start.x}px, ${start.y}px)`;
    board.appendChild(fly);

    for (const idx of path) {
      const c = tileCenter(idx);
      fly.style.transform = `translate(${c.x}px, ${c.y}px)`;
      await sleep(115);
    }
    await sleep(100);
    fly.remove();
    ui.movingPlayer = null;
    updateBoard();
  }

  function shakeDice() {
    const box = $('#diceBox');
    if (!box) return;
    box.classList.add('rolling');
    setTimeout(() => box.classList.remove('rolling'), 550);
  }

  // 移动动画串行播放；所有动画结束后才放行操作弹窗，避免弹窗遮挡棋子移动
  function runAnimation(fn) {
    ui.animating = true;
    ui.animPending += 1;
    const done = () => {
      ui.animPending -= 1;
      if (ui.animPending === 0) {
        ui.animating = false;
        flushDeferredModals();
      }
    };
    ui.animQueue = ui.animQueue.then(fn).then(done, done);
    return ui.animQueue;
  }

  function scheduleCardAutoClose(modal) {
    ui.modalToken += 1;
    const token = ui.modalToken;
    setTimeout(() => {
      if (ui.modal === modal && ui.modalToken === token) {
        ui.modal = null;
        flushDeferredModals();
      }
    }, 3600);
  }

  function queueModal(modal) {
    if (ui.animating) {
      ui.deferredModals.push(modal);
      return;
    }
    ui.modal = modal;
    if (modal.kind === 'card') scheduleCardAutoClose(modal);
    renderModal();
  }

  function flushDeferredModals() {
    if (!ui.modal && ui.deferredModals.length) {
      ui.modal = ui.deferredModals.shift();
      if (ui.modal.kind === 'card') scheduleCardAutoClose(ui.modal);
    }
    renderModal();
  }

  function showCard(event) {
    queueModal({ kind: 'card', card: event.card, cardKind: event.kind, playerId: event.playerId });
  }

  // ---------- 渲染：顶栏 / 中央 ----------
  function renderTurnbar() {
    const el = $('#turnbar');
    if (!state) { el.innerHTML = ''; return; }
    if (state.phase === 'lobby') {
      const mapName = (state.map && state.map.name) || '';
      el.innerHTML = `<span class="turn-chip">🗺️ ${esc(mapName)} · ${state.players.length} 名玩家</span>`;
      return;
    }
    const cur = currentPlayer();
    const labels = { roll: '掷骰阶段', decision: '购买决策', end: '行动阶段', over: '游戏结束' };
    el.innerHTML =
      `<span class="turn-chip">第 <b>${state.turn}</b> 回合</span>` +
      (cur ? `<span class="turn-chip">${avatarHtml(cur, 'avatar')}${esc(cur.name)}</span>` : '') +
      `<span class="turn-badge ${state.phase === 'over' ? '' : 'live'}">${labels[state.phase] || ''}</span>`;
  }

  function renderCenter() {
    const el = $('#centerPanel');
    const me = myPlayer();
    const cur = currentPlayer();
    const isMine = !!me && !!cur && me.id === cur.id && !me.bankrupt;
    let status = '';
    let actions = '';
    let cls = '';

    if (!state || state.phase === 'lobby') {
      status = '🏠 在大厅等待房主开始游戏…';
    } else if (state.phase === 'over') {
      const winner = state.players.find((p) => p.id === state.winner);
      status = `🏆 ${winner ? esc(winner.name) : '无人'} 获胜！`;
    } else if (!isMine) {
      status = `⏳ 等待 ${cur ? esc(cur.name) : '其他玩家'} 行动…`;
    } else if (state.phase === 'roll') {
      status = '🎯 轮到你了，掷骰子吧！';
      actions = `<button class="btn btn-primary" data-action="roll">🎲 掷骰子</button>`;
    } else if (state.phase === 'decision') {
      status = '🤔 请决定是否购买这块土地';
      cls = 'warn';
    } else if (state.phase === 'end') {
      status = '✨ 行动阶段：可建造 / 用道具，然后结束回合';
      actions = `<button class="btn btn-green" data-action="endTurn">结束回合 ✔</button>`;
    }

    const quick = (isMine && ['roll', 'end'].includes(state.phase)) ? `
      <div class="quick-btns">
        <button class="btn ${ui.panels.shop ? 'active' : ''}" data-action="togglePanel" data-panel="shop">🛒 商店</button>
        <button class="btn ${ui.panels.bag ? 'active' : ''}" data-action="togglePanel" data-panel="bag">🎒 道具 ${me && me.items.length ? '(' + me.items.length + ')' : ''}</button>
        <button class="btn ${ui.panels.build ? 'active' : ''}" data-action="togglePanel" data-panel="build">🏗️ 建造</button>
      </div>` : '';

    const mapName = (state.map && state.map.name) || '大富翁';
    el.innerHTML = `
      <div class="center-title">🎲 ${esc(mapName)}</div>
      <div class="dice-box" id="diceBox">
        <div class="die">${DICE[ui.dice[0]]}</div>
        <div class="die">${DICE[ui.dice[1]]}</div>
      </div>
      <div class="status-line ${cls}">${status}</div>
      <div class="main-actions">${actions}</div>
      ${quick}
      <div class="center-sub">经过起点领取工资 · 集齐同色区租金翻倍</div>
    `;
  }

  // ---------- 渲染：操作面板 ----------
  function itemCardHtml(item, mode, extra) {
    if (mode === 'shop') {
      return `<div class="item-card">
        <div class="item-card__icon">${item.icon}</div>
        <div class="item-card__body">
          <div class="item-card__name">${esc(item.name)}</div>
          <div class="item-card__desc">${esc(item.desc)}</div>
          <div class="item-card__cost">${item.cost} 点券</div>
        </div>
        <button class="btn btn-sm btn-gold" data-action="buyItem" data-item="${item.id}">购买</button>
      </div>`;
    }
    return `<div class="item-card">
      <div class="item-card__icon">${item.icon}</div>
      <div class="item-card__body">
        <div class="item-card__name">${esc(item.name)}</div>
        <div class="item-card__desc">${esc(item.desc)}</div>
      </div>
      <button class="btn btn-sm btn-blue" data-action="useItem" data-item="${item.id}">使用</button>
    </div>`;
  }

  function renderPanels() {
    const el = $('#actionPanels');
    const me = myPlayer();
    const isMine = !!me && state && currentPlayer() && me.id === currentPlayer().id && ['roll', 'end'].includes(state.phase);
    if (!isMine) { el.innerHTML = ''; return; }
    const items = (state.config && state.config.items) || [];
    const parts = [];

    if (ui.panels.shop) {
      parts.push(`<div class="action-panel"><h4>🛒 道具商店（点券：${me.tickets}）</h4>
        <div class="item-grid">${items.map((it) => itemCardHtml(it, 'shop')).join('')}</div></div>`);
    }
    if (ui.panels.bag) {
      const counts = {};
      me.items.forEach((id) => { counts[id] = (counts[id] || 0) + 1; });
      const cards = Object.keys(counts).map((id) => {
        const item = items.find((i) => i.id === id);
        return item ? itemCardHtml({ ...item, name: item.name + ' ×' + counts[id] }, 'use') : '';
      }).join('');
      parts.push(`<div class="action-panel"><h4>🎒 我的道具</h4>
        ${cards ? `<div class="item-grid">${cards}</div>` : '<div class="empty-hint">背包空空，去商店逛逛吧。</div>'}</div>`);
    }
    if (ui.panels.build) {
      const mine = state.tiles.filter((t, i) => t.type === 'property' && state.tileState[i].ownerId === me.id);
      const rows = mine.map((t) => {
        const st = state.tileState[t.index];
        const cost = Math.round(t.price * 0.5);
        const canBuild = state.phase === 'end' && st.level < 5;
        return `<div class="item-card">
          <div class="item-card__body">
            <div class="item-card__name">${esc(t.name)} · ${st.level} 级 ${st.color ? `<span style="color:${t.color}">●</span>` : ''}</div>
            <div class="item-card__desc">${esc(t.groupName)} · 升级花费 ${money(cost)}</div>
          </div>
          <button class="btn btn-sm ${canBuild ? 'btn-green' : ''}" data-action="build" data-index="${t.index}" ${canBuild ? '' : 'disabled'}>建造</button>
        </div>`;
      }).join('');
      parts.push(`<div class="action-panel"><h4>🏗️ 我的地产（需集齐同色区才能建造）</h4>
        ${rows ? `<div class="item-grid">${rows}</div>` : '<div class="empty-hint">你还没有土地，落地时记得买下来。</div>'}</div>`);
    }
    el.innerHTML = parts.join('');
  }

  // ---------- 渲染：侧栏 ----------
  function renderPlayers() {
    const el = $('#players');
    el.innerHTML = state.players.map((p) => {
      const tags = [];
      if (p.jailTurns > 0) tags.push(`<span class="status-tag">${esc(p.statusLabel || '监狱')} ${p.jailTurns}</span>`);
      if (p.skipTurns > 0) tags.push(`<span class="status-tag">🐢 ${p.skipTurns}</span>`);
      if (p.blockade) tags.push('<span class="status-tag">🛑 路障</span>');
      const pos = tileAt(p.position);
      return `<div class="player-card ${currentPlayer() && currentPlayer().id === p.id ? 'current' : ''} ${p.bankrupt ? 'bankrupt' : ''}">
        <div class="player-card__avatar" style="background:${p.color}">${avatarHtml(p)}</div>
        <div>
          <div class="player-card__name">${esc(p.name)}${p.id === myId ? '<span class="me-tag">你</span>' : ''}</div>
          <div class="player-card__meta">${p.bankrupt ? '已出局' : esc(pos ? pos.name : '')} · ${p.items.length} 道具</div>
          ${tags.length ? `<div class="status-tags">${tags.join('')}</div>` : ''}
        </div>
        <div>
          <div class="player-card__money">${money(p.money)}</div>
          <div class="player-card__tickets">🎫 ${p.tickets}</div>
        </div>
      </div>`;
    }).join('');
  }

  function renderLog() {
    $('#log').innerHTML = state.log.slice(0, 60).map((e) =>
      `<div class="log-item ${esc(e.type)}">${esc(e.text)}</div>`
    ).join('');
    const chats = state.log.filter((e) => e.type === 'chat').slice(0, 30).reverse();
    $('#chatLog').innerHTML = chats.map((e) => `<div class="log-item chat">${esc(e.text)}</div>`).join('');
  }

  // ---------- 渲染：大厅 ----------
  function renderLobby() {
    const layer = $('#lobbyLayer');
    if (!state || state.phase !== 'lobby') { layer.classList.add('hidden'); return; }
    layer.classList.remove('hidden');
    const me = myPlayer();
    const chars = (state.config && state.config.characters) || [];
    const used = state.players.map((p) => p.characterId);

    if (!me) {
      layer.innerHTML = `<div class="lobby">
        <h1>🎲 大富翁</h1>
        <div class="subtitle">输入昵称、选择角色，加入房间</div>
        <div class="field-label">你的昵称</div>
        <input id="nameInput" class="name-input" maxlength="12" placeholder="例如：阿土伯" value="${esc(ui.name)}">
        <div class="field-label">选择角色（每人技能不同）</div>
        <div class="char-grid">
          ${chars.map((c) => `<div class="char-card ${ui.char === c.id ? 'selected' : ''} ${used.includes(c.id) ? 'disabled' : ''}"
            data-action="selectChar" data-char="${c.id}">
            <div class="char-card__avatar">${avatarHtml(c)}</div>
            <div class="char-card__name" style="color:${c.color}">${esc(c.name)}</div>
            <div class="char-card__desc">${esc(c.desc)}</div>
          </div>`).join('')}
        </div>
        <button class="btn btn-primary lobby-btn" data-action="join">加入房间 →</button>
        <div class="room-tip" style="margin-top:12px">房主在安卓手机上启动服务器后，其他玩家连接同一热点，用浏览器打开 <b>http://房主IP:3000</b></div>
      </div>`;
      return;
    }

    const isHost = state.players.length > 0 && state.players[0].id === myId;
    const maps = (state.config && state.config.maps) || [];
    const mapCards = maps.map((m) => `
      <div class="map-card ${state.mapId === m.id ? 'selected' : ''} ${isHost ? '' : 'readonly'}"
           ${isHost ? `data-action="selectMap" data-map="${m.id}"` : ''}>
        <div class="map-card__icon">${m.id === 'china' ? '🐉' : '🌍'}</div>
        <div class="map-card__body">
          <div class="map-card__name">${esc(m.name)}</div>
          <div class="map-card__desc">${esc(m.desc)}</div>
          <div class="map-card__meta">${m.propertyCount} 块土地 · 6 个色区</div>
        </div>
        ${state.mapId === m.id ? '<div class="map-card__check">✓</div>' : ''}
      </div>`).join('');
    layer.innerHTML = `<div class="lobby">
      <h1>🏠 游戏大厅</h1>
      <div class="subtitle">等待玩家加入，房主点击开始</div>
      <div class="field-label">${isHost ? '选择地图（点击切换）' : '本次地图：' + esc((state.map && state.map.name) || '')}</div>
      <div class="map-grid">${mapCards}</div>
      <div class="field-label" style="margin-top:14px">房间玩家</div>
      <div class="room-players">
        ${state.players.map((p, i) => `<div class="room-player">
          ${avatarHtml(p, 'avatar')}
          <span class="who">${esc(p.name)} ${p.id === myId ? '（你）' : ''}</span>
          ${i === 0 ? '<span class="host-tag">房主</span>' : ''}
        </div>`).join('')}
      </div>
      ${isHost
        ? `<button class="btn btn-primary lobby-btn" data-action="start" ${state.players.length < 2 ? 'disabled' : ''}>开始游戏（${state.players.length} 人）</button>`
        : `<div class="room-tip">等待房主开始游戏…</div>`}
      <div class="room-tip" style="margin-top:14px">
        把本页地址 <b>${esc(location.host)}</b> 发给同一局域网的朋友，他们打开即可加入。
      </div>
    </div>`;
  }

  // ---------- 渲染：弹窗 ----------
  function estimateRent(tileIndex) {
    const t = tileAt(tileIndex);
    if (!t) return 0;
    const st = state.tileState[tileIndex];
    const owner = state.players.find((p) => p.id === st.ownerId);
    let rent = Math.round(t.price * [0.1, 0.5, 1, 1.5, 2, 3][st.level]);
    if (owner) {
      const tiles = state.tiles.filter((x) => x.group === t.group);
      if (tiles.length && tiles.every((x) => state.tileState[x.index].ownerId === owner.id)) rent *= 2;
      if (owner.skill === 'rentBoost') rent = Math.round(rent * 1.3);
    }
    return rent;
  }

  function renderModal() {
    const layer = $('#modalLayer');
    const pend = state && state.pending;
    const me = myPlayer();

    if (!ui.modal && !ui.animating && ui.deferredModals.length) {
      ui.modal = ui.deferredModals.shift();
      if (ui.modal.kind === 'card') scheduleCardAutoClose(ui.modal);
    }

    if (ui.modal && ui.modal.kind === 'card') {
      const c = ui.modal.card;
      layer.classList.remove('hidden');
      const cardArt = c.image
        ? `<div class="modal__art"><img src="${esc(c.image)}" alt="" onerror="this.parentNode.style.display='none'"></div>`
        : `<div class="modal__icon">${c.icon}</div>`;
      layer.innerHTML = `<div class="modal modal--card">
        ${cardArt}
        <div class="modal__tag ${ui.modal.cardKind === 'news' ? 'news' : ''}">${ui.modal.cardKind === 'news' ? '📰 新闻事件' : '🍀 命运卡牌'}</div>
        <h2>${esc(c.title)}</h2>
        <p>${esc(c.text)}</p>
        <div class="modal__actions"><button class="btn btn-primary" data-action="closeModal">知道了</button></div>
      </div>`;
      return;
    }

    if (ui.modal && ui.modal.kind === 'target') {
      const item = (state.config.items || []).find((i) => i.id === ui.modal.itemId);
      layer.classList.remove('hidden');
      layer.innerHTML = `<div class="modal">
        <div class="modal__icon">${item ? item.icon : '🎯'}</div>
        <h2>选择使用目标</h2>
        <p>「${esc(item ? item.name : '')}」将对以下玩家生效</p>
        <div class="modal__actions">
          ${state.players.filter((p) => p.id !== myId && !p.bankrupt).map((p) =>
            `<button class="btn btn-ghost" data-action="targetPlayer" data-item="${item.id}" data-target="${p.id}">${avatarHtml(p)} ${esc(p.name)}</button>`
          ).join('')}
          <button class="btn btn-ghost" data-action="closeModal">取消</button>
        </div>
      </div>`;
      return;
    }

    if (ui.modal && ui.modal.kind === 'win') {
      const winner = state.players.find((p) => p.id === ui.modal.playerId);
      const isHost = state.players.length && state.players[0].id === myId;
      layer.classList.remove('hidden');
      layer.innerHTML = `<div class="modal">
        <div class="modal__icon">🏆</div>
        <h2>${winner ? esc(winner.name) + ' 获胜！' : '游戏结束'}</h2>
        <p>${ui.modal.reason === 'turns' ? '回合上限到达，按总资产结算。' : '其他玩家全部破产，坚持到最后！'}<br>恭喜通关 🎉</p>
        <div class="modal__actions">
          ${isHost ? '<button class="btn btn-gold" data-action="askReset">再来一局</button>' : ''}
          <button class="btn btn-ghost" data-action="closeModal">查看棋盘</button>
        </div>
      </div>`;
      return;
    }

    if (ui.modal && ui.modal.kind === 'confirmReset') {
      layer.classList.remove('hidden');
      layer.innerHTML = `<div class="modal">
        <div class="modal__icon">🔄</div>
        <h2>重新开始游戏？</h2>
        <p>将清空当前进度，<b>所有玩家回到大厅</b>，需要重新加入并开始。<br>此操作不可撤销。</p>
        <div class="modal__actions">
          <button class="btn btn-gold" data-action="reset">确认重新开始</button>
          <button class="btn btn-ghost" data-action="closeModal">取消</button>
        </div>
      </div>`;
      return;
    }

    // 移动动画尚未结束时，不弹出购买决策等需要用户操作的窗口
    if (ui.animating) {
      layer.classList.add('hidden');
      layer.innerHTML = '';
      return;
    }

    if (pend && pend.type === 'buy' && pend.playerId === myId) {
      const t = tileAt(pend.tileIndex);
      layer.classList.remove('hidden');
      layer.innerHTML = `<div class="modal">
        <div class="modal__icon">${t.icon}</div>
        <div class="modal__tag" style="background:${t.color || '#eee'};color:#fff">${esc(t.groupName || '地产')}</div>
        <h2>要买下「${esc(t.name)}」吗？</h2>
        <p>你的资金：${money(me ? me.money : 0)}</p>
        <div class="prop-info">
          <div><b>${money(pend.price)}</b><span>购买价格</span></div>
          <div><b>${money(estimateRent(pend.tileIndex))}</b><span>空地租金</span></div>
        </div>
        <div class="modal__actions">
          <button class="btn ${me && me.money >= pend.price ? 'btn-primary' : 'btn-ghost'}" data-action="buy">💰 购买</button>
          <button class="btn btn-ghost" data-action="pass">放弃</button>
        </div>
      </div>`;
      return;
    }

    layer.classList.add('hidden');
    layer.innerHTML = '';
  }

  function render() {
    if (!state) return;
    renderTurnbar();
    // 「重新开始」按钮仅房主可见，任何阶段都可重置整局
    const isHost = state.players.length > 0 && state.players[0].id === myId;
    const resetBtn = $('#resetBtn');
    if (resetBtn) resetBtn.classList.toggle('hidden', !isHost);
    updateBoard();
    renderCenter();
    renderPanels();
    renderPlayers();
    renderLog();
    renderLobby();
    renderModal();
  }

  // ---------- 特效处理 ----------
  function processEvents(next) {
    if (!next.events || !next.events.length) return;
    if (ui.lastSeq === 0) {
      ui.lastSeq = Math.max.apply(null, next.events.map((e) => e.seq));
      return;
    }
    const fresh = next.events.filter((e) => e.seq > ui.lastSeq).sort((a, b) => a.seq - b.seq);
    if (!fresh.length) return;
    ui.lastSeq = Math.max.apply(null, fresh.map((e) => e.seq));

    fresh.forEach((e) => {
      switch (e.type) {
        case 'roll':
          ui.dice = e.dice;
          renderCenter();
          shakeDice();
          playSound('roll');
          runAnimation(() => animateMove(e.playerId, e.path));
          if (e.passed) toast(`经过起点，工资 +${money(e.salary)}！`);
          break;
        case 'move':
          runAnimation(() => animateMove(e.playerId, e.path));
          break;
        case 'card': {
          showCard(e);
          playSound('event');
          const p = state.players.find((x) => x.id === e.playerId);
          const fx = e.card && e.card.effect;
          if (p && fx && fx.type === 'getFromAll') {
            showNotice('🤝', `<b style="color:${p.color}">${esc(p.name)}</b> 的命运：其他玩家每人给他 <b class="amt">${money(fx.value)}</b>`, 'fate');
          } else if (p && fx && fx.type === 'payAll') {
            showNotice('🍽️', `<b style="color:${p.color}">${esc(p.name)}</b> 请客，向其他玩家每人支付 <b class="amt">${money(fx.value)}</b>`, 'fate');
          }
          break;
        }
        case 'pay': {
          const from = state.players.find((x) => x.id === e.fromId);
          if (!e.toId) {
            if (from && e.reason === '税金') {
              showNotice('🧾', `<b style="color:${from.color}">${esc(from.name)}</b> 缴纳税金 <b class="amt">${money(e.amount)}</b>`, 'bad');
            }
            break;
          }
          const to = state.players.find((x) => x.id === e.toId);
          if (!from || !to) break;
          const tile = tileAt(e.tileIndex);
          const whoA = `<b style="color:${from.color}">${esc(from.name)}</b>`;
          const whoB = `<b style="color:${to.color}">${esc(to.name)}</b>`;
          const amount = `<b class="amt">${money(e.amount)}</b>`;
          if (e.reason === '路障') {
            showNotice('🛑', `${whoA} 触发 ${whoB} 的路障，赔付 ${amount}`);
          } else {
            showNotice('💸', `${whoA} 向 ${whoB} 支付「${tile ? esc(tile.name) : ''}」租金 ${amount}`);
          }
          break;
        }
        case 'itemUse': {
          const actor = state.players.find((x) => x.id === e.playerId);
          const item = ((state.config && state.config.items) || []).find((i) => i.id === e.itemId);
          if (!actor || !item) break;
          if (e.targetId) {
            const target = state.players.find((x) => x.id === e.targetId);
            if (!target) break;
            showNotice(item.icon,
              `<b style="color:${actor.color}">${esc(actor.name)}</b> 对 <b style="color:${target.color}">${esc(target.name)}</b> 使用「${esc(item.name)}」`,
              'item');
          } else {
            showNotice(item.icon,
              `<b style="color:${actor.color}">${esc(actor.name)}</b> 使用「${esc(item.name)}」`,
              'item');
          }
          break;
        }
        case 'prize': {
          const p = state.players.find((x) => x.id === e.playerId);
          if (p) showNotice('🎁', `<b style="color:${p.color}">${esc(p.name)}</b> 抽中大奖：<b class="amt">${money(e.money)}</b> 与 ${e.tickets} 点券`, 'gain');
          playSound('prize');
          break;
        }
        case 'cash': {
          const p = state.players.find((x) => x.id === e.playerId);
          if (!p || !e.amount) break;
          const gain = e.amount > 0;
          showNotice(gain ? '💰' : '💸',
            `<b style="color:${p.color}">${esc(p.name)}</b> ${gain ? '获得奖金' : '损失'} <b class="amt">${money(Math.abs(e.amount))}</b>`,
            gain ? 'gain' : 'bad');
          break;
        }
        case 'status': {
          const p = state.players.find((x) => x.id === e.playerId);
          if (!p) break;
          const jail = e.label === '监狱';
          showNotice(jail ? '🚔' : '🏥',
            `<b style="color:${p.color}">${esc(p.name)}</b> ${jail ? '被关进监狱' : '住院'}，暂停 <b class="amt">${e.turns}</b> 回合`, 'bad');
          break;
        }
        case 'buy': {
          const p = state.players.find((x) => x.id === e.playerId);
          const tile = tileAt(e.tileIndex);
          if (p && tile) showNotice(tile.icon || '🏠', `<b style="color:${p.color}">${esc(p.name)}</b> 以 <b class="amt">${money(e.price)}</b> 买下「${esc(tile.name)}」`, 'asset');
          playSound('buy');
          break;
        }
        case 'build': {
          const p = state.players.find((x) => x.id === e.playerId);
          const tile = tileAt(e.tileIndex);
          if (p && tile) showNotice('🏗️', `<b style="color:${p.color}">${esc(p.name)}</b> 在「${esc(tile.name)}」建造至 ${e.level} 级，花费 <b class="amt">${money(e.cost)}</b>`, 'asset');
          break;
        }
        case 'cashAll':
          toast(`全服事件：每人 ${e.amount >= 0 ? '+' : ''}${money(e.amount)}`);
          break;
        case 'bankrupt': {
          const p = state.players.find((x) => x.id === e.playerId);
          showNotice('💥', `<b style="color:${p ? p.color : '#999'}">${esc(p ? p.name : '玩家')}</b> 资金耗尽，破产出局！`, 'bad');
          break;
        }
        case 'gameStart':
          toast('🎲 游戏开始！');
          break;
        case 'win':
          queueModal({ kind: 'win', playerId: e.playerId, reason: e.reason });
          break;
        default:
          break;
      }
    });
  }

  // ---------- 事件绑定 ----------
  document.addEventListener('click', (ev) => {
    const target = ev.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;

    switch (action) {
      case 'selectChar':
        ui.char = target.dataset.char;
        renderLobby();
        break;
      case 'join': {
        const input = $('#nameInput');
        ui.name = input ? input.value.trim() : ui.name;
        localStorage.setItem('richName', ui.name);
        if (!ui.char) { toast('请先选择一个角色', true); return; }
        act('join', { name: ui.name, characterId: ui.char });
        break;
      }
      case 'selectMap':
        act('setMap', target.dataset.map);
        break;
      case 'start':
        act('startGame');
        break;
      case 'roll':
        act('rollDice');
        break;
      case 'endTurn':
        act('endTurn');
        break;
      case 'buy':
        ui.modal = null;
        act('decideBuy', true);
        break;
      case 'pass':
        ui.modal = null;
        act('decideBuy', false);
        break;
      case 'closeModal':
        ui.modal = null;
        flushDeferredModals();
        break;
      case 'closeNotice':
        dismissNotice(target.closest('.float-notice'));
        break;
      case 'toggleSound':
        soundEnabled = !soundEnabled;
        target.textContent = soundEnabled ? '🔊' : '🔇';
        break;
      case 'askReset':
        ui.modal = { kind: 'confirmReset' };
        renderModal();
        break;
      case 'reset':
        ui.modal = null;
        act('resetGame');
        break;
      case 'togglePanel': {
        const panel = target.dataset.panel;
        ui.panels[panel] = !ui.panels[panel];
        renderCenter();
        renderPanels();
        break;
      }
      case 'buyItem':
        act('buyItem', target.dataset.item);
        break;
      case 'useItem': {
        const item = (state.config.items || []).find((i) => i.id === target.dataset.item);
        if (item && item.target) {
          ui.modal = { kind: 'target', itemId: item.id };
          renderModal();
        } else {
          act('useItem', { itemId: target.dataset.item });
        }
        break;
      }
      case 'targetPlayer':
        ui.modal = null;
        act('useItem', { itemId: target.dataset.item, targetId: target.dataset.target });
        break;
      case 'build':
        act('buildHouse', Number(target.dataset.index));
        break;
      default:
        break;
    }
  });

  $('#chatForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const input = $('#chatInput');
    if (!input || !input.value.trim()) return;
    socket.emit('chat', input.value.trim());
    input.value = '';
  });

  socket.on('connect', () => {
    myId = socket.id;
    $('#conn').textContent = '● 已连接';
    $('#conn').classList.remove('off');
    render();
  });

  socket.on('disconnect', () => {
    $('#conn').textContent = '● 连接断开';
    $('#conn').classList.add('off');
  });

  socket.on('state', (next) => {
    state = next;
    if (!myId) myId = socket.id;
    processEvents(next);
    render();
  });

  socket.on('toast', (msg) => toast(msg, true));
})();
