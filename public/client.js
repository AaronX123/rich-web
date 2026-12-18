/* 大富翁·局域网 —— 浏览器客户端（Socket.IO） */
(function () {
  'use strict';

  // 与服务器 game/config.js 的 ASSET_VERSION 保持一致；
  // 若浏览器仍缓存着旧版脚本，收到状态时发现版本不一致会自动刷新页面。
  const CLIENT_VERSION = '20261218b';
  const socket = io();
  const DICE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const money = (n) => '¥' + Number(n || 0).toLocaleString('zh-CN');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // 重进恢复凭证：加入房间时由服务端下发 { token, playerId }，存本地；
  // 刷新页面或短时断线（5 分钟内）后自动恢复原角色，不会掉出对局
  const IDENTITY_KEY = 'richIdentity';
  function loadIdentity() {
    try {
      const raw = JSON.parse(localStorage.getItem(IDENTITY_KEY) || 'null');
      if (raw && typeof raw.token === 'string' && raw.token) {
        return { token: raw.token, playerId: raw.playerId || null };
      }
    } catch (err) { /* 忽略隐私模式等存储错误 */ }
    return null;
  }
  function saveIdentity(identity) {
    try { localStorage.setItem(IDENTITY_KEY, JSON.stringify(identity)); } catch (err) { /* ignore */ }
  }
  function clearIdentity() {
    try { localStorage.removeItem(IDENTITY_KEY); } catch (err) { /* ignore */ }
  }

  let state = null;
  let myId = null;
  const ui = {
    name: localStorage.getItem('richName') || '',
    char: null,
    identity: loadIdentity(),
    resuming: false,
    netInfo: null,
    dice: [1, 1],
    lastSeq: 0,
    eventPrimed: false,
    modal: null,
    modalToken: 0,
    animating: false,
    animQueue: Promise.resolve(),
    animPending: 0,
    deferredModals: [],
    panels: { shop: false, bag: false },
    tileInfo: null,
  };

  // ---------- 通用 ----------
  // 头像：优先真实立绘，加载失败自动降级为 emoji
  // 音效与背景音乐统一交给 audio.js（素材参考大富翁4：音效槽位、8 首背景音乐轮播、界面/商店主题曲）
  function playSound(name) {
    if (window.GameAudio && window.GameAudio.sfx) window.GameAudio.sfx(name);
  }

  // ---------- 角色语音（参考大富翁4，对齐事件 / 命运 / 道具） ----------
  // 号码表在 voices.js（window.GameVoices）：
  //  - 事件（新闻）n → 播报 149+n；命运 t → 播报 185+t，随后角色按效果说反应台词（EVENT_VOICE）
  //  - 道具：每个角色用自己的道具 / 卡片台词（飞弹=道具7、路障=道具2、乌龟=乌龟卡、恶魔=恶魔卡、天使=天使卡）
  function voicesApi() { return window.GameVoices || null; }
  function audioApi() { return window.GameAudio || null; }
  function pickVoice(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function eventVoiceSlots(characterId, slots) {
    const gv = voicesApi();
    if (!gv || !characterId || !slots || !slots.length) return null;
    return gv.eventVoice(characterId, pickVoice(slots));
  }
  // 大富翁4 收钱 / 付钱阈值（11-map-effects §5.3 fcn_0044f354 / fcn_0044f42d）
  function gainVoiceSlots(amount) {
    const a = Math.abs(Number(amount) || 0);
    if (a >= 9000) return [6];
    if (a >= 5000) return [6, 7];
    return a > 0 ? [8] : [];
  }
  function lossVoiceSlots(amount) {
    const a = Math.abs(Number(amount) || 0);
    if (a >= 9000) return [9];
    if (a >= 5000) return [9, 10];
    return a > 0 ? [11] : [];
  }
  // 过路费 / 他人产业收费（11-map-effects §1.1 槽 6-11、15-reactions §3.3 / 重制版 map-fx.ts pay）：
  //   付款人先念 9/10/11（≥9000 付钱 9、≥5000 付钱 9/10、其余 11）；
  //   收款人再念 6/7/8（≥9000 收钱 6、≥5000 收钱 6/7、≥2000 收钱 8，不足 2000 不说）。
  //   原版「仇人且 ≥5000 时 50% 骂人 event[18]」本游戏没有仇人关系，不触发。
  function rentVoiceIds(payer, payee, amount) {
    const gv = voicesApi();
    if (!gv) return [];
    const a = Math.abs(Number(amount) || 0);
    if (!(a > 0)) return [];
    const out = [];
    if (payer && payer.characterId) {
      const v = eventVoiceSlots(payer.characterId, lossVoiceSlots(a));
      if (v != null) out.push(v);
    }
    if (payee && payee.characterId && a >= 2000) {
      const slots = a >= 9000 ? [6] : (a >= 5000 ? [6, 7] : [8]);
      const v = eventVoiceSlots(payee.characterId, slots);
      if (v != null) out.push(v);
    }
    return out;
  }
  // 住院 / 坐牢 / 出国 / 外星人：大富翁4 fcn_0044f2c2 按天数选槽 3 / 4 / 5
  function badDaysVoiceSlots(days) {
    const d = Number(days) || 0;
    if (d > 6) return [3];
    if (d > 3) return [3, 4];
    return [5];
  }
  // 命运卡的角色反应台词（对齐 15-reactions.md §3.4 与重制版 map-fx.ts）
  function fateReactionVoices(card, player) {
    const gv = voicesApi();
    if (!gv || !player || !player.characterId) return [];
    const cid = player.characterId;
    const fx = (card && card.effect) || {};
    const out = [];
    const push = (slots) => {
      const v = eventVoiceSlots(cid, slots);
      if (v != null) out.push(v);
    };
    switch (fx.type) {
      case 'demolishOwn': push([3, 4]); break;
      case 'expropriateOwn': break; // 原版征地没有台词
      case 'birthdayGift': push([0, 1]); break;
      case 'sellAllItems':
        push(fx.to === 'money' ? [5] : [3]); // 变卖股票→event[5]；变卖卡片道具→event[3]
        break;
      case 'loseItem': push((fx.count || 1) >= 2 ? [3] : [3, 4]); break;
      case 'hospital': {
        push(badDaysVoiceSlots(fx.days || 2));
        const v = gv.eventVoice(cid, 20); // 我不要打针！！
        if (v != null) out.push(v);
        break;
      }
      case 'jail': {
        push(badDaysVoiceSlots(fx.days || 2));
        const v = gv.eventVoice(cid, 19); // 放我出去！
        if (v != null) out.push(v);
        break;
      }
      case 'skip': push(badDaysVoiceSlots(fx.turns || 1)); break;
      case 'money': {
        const value = Number(fx.value) || 0;
        if (value > 0) push(gainVoiceSlots(value));
        else if (value < 0) push(lossVoiceSlots(value));
        break;
      }
      case 'moneyPercent': {
        // 客户端收到的是结算后的资金：按比例反推结算前金额，再算本次增减
        const rate = Number(fx.rate) || 0;
        const pre = Math.max(0, Math.round((Number(player.money) || 0) / (1 + rate)));
        const delta = Math.trunc(pre * rate);
        if (delta > 0) push(gainVoiceSlots(delta));
        else if (delta < 0) push(lossVoiceSlots(delta));
        break;
      }
      case 'stealPercent': {
        const rate = Number(fx.rate) || 0;
        let gain = 0;
        (state && state.players ? state.players : []).forEach((p) => {
          if (p.id !== player.id && !p.bankrupt) gain += Math.trunc(Math.max(0, Number(p.money) || 0) * rate);
        });
        push(gainVoiceSlots(gain));
        break;
      }
      default: break;
    }
    return out;
  }
  function cardIndexFromId(id) {
    const n = parseInt(String(id || '').replace(/^[fn]/, ''), 10);
    return isFinite(n) && n >= 0 ? n : -1;
  }
  // 抽到事件 / 命运卡时播放大富翁4语音：事件播报 149+n；命运播报 185+t 后接角色反应
  function playCardVoice(e) {
    const ga = audioApi();
    const gv = voicesApi();
    if (!ga || !gv || !e || !e.card) return;
    const idx = cardIndexFromId(e.card.id);
    if (idx < 0) return;
    if (e.kind === 'news') {
      const v = gv.boardVoice('news', idx);
      if (v != null && ga.voice) ga.voice(v);
    } else if (e.kind === 'fate') {
      const p = state ? state.players.find((x) => x.id === e.playerId) : null;
      const list = [];
      const bv = gv.boardVoice('fate', idx);
      if (bv != null) list.push(bv);
      fateReactionVoices(e.card, p).forEach((v) => list.push(v));
      if (list.length && ga.voiceSeq) ga.voiceSeq(list);
    }
  }
  // 使用道具时播角色台词：使用者说自己角色的道具 / 卡片台词，目标按原版补一句反应
  function playItemVoice(actor, item, target) {
    const ga = audioApi();
    const gv = voicesApi();
    if (!ga || !gv || !actor || !item) return;
    const list = [];
    const uv = gv.itemVoice(actor.characterId, item.id, 'user');
    if (uv != null) list.push(uv);
    if (target && target.characterId) {
      if (item.id === 'turtle') {
        const tv = gv.itemVoice(target.characterId, item.id, 'victim'); // 乌龟卡受害者抱怨
        if (tv != null) list.push(tv);
      } else if (item.id === 'missile') {
        const tv = gv.eventVoice(target.characterId, 20); // 被飞弹炸住院：我不要打针！！
        if (tv != null) list.push(tv);
      }
    }
    if (list.length && ga.voiceSeq) ga.voiceSeq(list);
  }

  // 顶栏「音乐 / 音效」开关按钮状态
  function renderAudioButtons() {
    const ga = window.GameAudio;
    if (!ga) return;
    const mb = $('#musicBtn');
    const sb = $('#sfxBtn');
    const musicOn = ga.isMusicOn();
    const sfxOn = ga.isSfxOn();
    if (mb) {
      mb.textContent = '🎵';
      mb.classList.toggle('off', !musicOn);
      mb.title = musicOn ? '背景音乐：开（点击关闭）' : '背景音乐：关（点击开启）';
      mb.setAttribute('aria-pressed', musicOn ? 'true' : 'false');
    }
    if (sb) {
      sb.textContent = '🔊';
      sb.classList.toggle('off', !sfxOn);
      sb.title = sfxOn ? '音效：开（点击关闭）' : '音效：关（点击开启）';
      sb.setAttribute('aria-pressed', sfxOn ? 'true' : 'false');
    }
  }

  // 按当前阶段/面板驱动音乐：大厅=标题曲 MIDI01，对局=8 首背景轮播（RICH08/RICH16-22），商店/结算=MIDI07
  function syncAudio() {
    const ga = window.GameAudio;
    if (!ga || !ga.setScene) return;
    let scene = 'lobby';
    if (state) {
      if (state.phase === 'lobby') scene = 'lobby';
      else if (state.phase === 'over') scene = 'over';
      else scene = 'game';
    }
    ga.setScene(scene, { shop: !!(ui.panels.shop && canShopNow()) });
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
  function isHostNow() {
    if (!state || !state.players || !state.players.length) return false;
    const host = state.hostId || state.players[0].id;
    return host === myId;
  }
  function currentPlayer() {
    return state && state.phase !== 'lobby' ? state.players[state.currentIndex] : null;
  }
  function tileAt(i) { return state && state.tiles ? state.tiles[i] : null; }

  // 城市地标图标：有地标图片时用图片，否则回退到 emoji
  function tileIconHtml(t) {
    if (!t) return '🏠';
    if (t.image) return `<img class="tile-img" src="${esc(t.image)}" alt="${esc(t.name || '')}" draggable="false">`;
    return esc(t.icon || '🏠');
  }
  // 只有轮到自己且当前停在商店格时才能打开商店并购买道具
  function canShopNow() {
    const me = myPlayer();
    if (!me || !state || !['roll', 'end'].includes(state.phase)) return false;
    const cur = currentPlayer();
    if (!cur || cur.id !== me.id) return false;
    const here = tileAt(me.position);
    return !!here && here.type === 'shop';
  }

  function toast(msg, isError) {
    const box = $('#toastBox');
    const div = document.createElement('div');
    div.className = 'toast' + (isError ? ' err' : '');
    div.textContent = msg;
    box.appendChild(div);
    setTimeout(() => div.remove(), 7000);
  }

  // ---------- 好友加入地址（局域网 IP）与复制 ----------
  function isLoopbackHost() {
    const h = String(location.hostname || '').toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
  }
  // 好友可用的地址列表：当前若是通过局域网地址打开则优先用它，否则用服务端上报的局域网 IP
  function inviteUrls() {
    const port = (ui.netInfo && ui.netInfo.port) || location.port || '3000';
    const urls = [];
    const add = (u) => { if (u && urls.indexOf(u) < 0) urls.push(u); };
    if (!isLoopbackHost() && /^https?:/.test(location.protocol || '')) add(location.origin);
    const addrs = (ui.netInfo && ui.netInfo.addresses) || [];
    addrs.forEach((ip) => add('http://' + ip + ':' + port));
    if (!urls.length) add(location.origin || ('http://127.0.0.1:' + port));
    return urls;
  }
  function inviteCardHtml() {
    const urls = inviteUrls();
    const primary = urls[0];
    const others = urls.slice(1);
    return `<div class="invite-card">
      <div class="invite-card__title">📡 好友加入地址</div>
      <div class="invite-card__row">
        <span class="invite-url" id="inviteUrl" data-action="copyInvite" data-url="${esc(primary)}" title="点击复制">${esc(primary)}</span>
        <button type="button" class="btn btn-sm btn-gold invite-copy" data-action="copyInvite" data-url="${esc(primary)}">复制</button>
      </div>
      ${others.length ? `<div class="invite-card__others">${others.map((u) =>
        `<button type="button" class="invite-alt" data-action="copyInvite" data-url="${esc(u)}" title="点击复制">${esc(u)}</button>`).join('')}</div>` : ''}
      <div class="invite-card__hint">朋友连上同一个 Wi-Fi / 热点后，用浏览器打开上面的地址即可加入</div>
    </div>`;
  }
  function legacyCopy(text) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.left = '0';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (err) {
      return false;
    }
  }
  // 复制文本：安卓壳提供原生剪贴板桥（最稳），否则用 Clipboard API，最后降级 execCommand
  function copyText(text) {
    const value = String(text == null ? '' : text);
    if (window.AndroidHost && typeof window.AndroidHost.copyText === 'function') {
      try { window.AndroidHost.copyText(value); return Promise.resolve(true); } catch (err) { /* 走网页方案 */ }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(value)
        .then(() => true)
        .catch(() => legacyCopy(value));
    }
    return Promise.resolve(legacyCopy(value));
  }

  // 玩家间行为的浮空提示：默认 7 秒后自动消失，也可点 × 提前关闭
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
    node._noticeTimer = setTimeout(() => dismissNotice(node), 7000);

    const active = box.querySelectorAll('.float-notice:not(.leaving)');
    if (active.length > 4) dismissNotice(active[0]);
  }

  function act(event, data, silent) {
    socket.emit(event, data, (result) => {
      if (result && result.ok === false && !silent) toast(result.msg || '操作失败', true);
    });
  }

  // ---------- 地块详情（点击地块，查看进入后的影响） ----------
  const RENT_RATES = [0.1, 0.5, 1.0, 1.5, 2.0, 3.0];
  const DEFAULT_RULES = {
    startSalary: 10000, startMoney: 50000, startTickets: 30, maxTurns: 200,
    maxHouse: 5, houseCostRate: 0.5, rentRates: RENT_RATES,
    minWinMoney: 30000, maxWinMoney: 999999999, defaultDice: 2,
    minStartMoney: 10000, maxStartMoney: 200000,
    startMoneyOptions: [10000, 20000, 30000, 50000, 100000],
    minStartSalary: 0, maxStartSalary: 50000,
    startSalaryOptions: [1000, 2000, 3000, 5000, 10000],
    richStartBonus: 8000, startSalaryBonus: 1500,
  };
  const DEFAULT_DICE_OPTIONS = [1, 2, 3];
  // 服务端未下发时的兜底胜利条件选项
  const DEFAULT_WIN_CONDITIONS = [
    { amount: 0, label: '标准模式', desc: '淘汰对手，或 200 回合后按总资产结算' },
    { amount: 50000, label: '¥50,000', desc: '率先达到 5 万资金即获胜' },
    { amount: 100000, label: '¥100,000', desc: '率先达到 10 万资金即获胜' },
    { amount: 300000, label: '¥300,000', desc: '率先达到 30 万资金即获胜' },
    { amount: 500000, label: '¥500,000', desc: '率先达到 50 万资金即获胜' },
    { amount: 1000000, label: '¥1,000,000', desc: '率先达到 100 万资金即获胜' },
  ];
  function rules() {
    return (state && state.config && state.config.rules) || DEFAULT_RULES;
  }
  // 当前胜利条件文案
  function winRuleText() {
    const target = (state && Number(state.winMoney)) || 0;
    if (target > 0) return `资金率先达到 ${money(target)} 即获胜`;
    return `标准模式（淘汰对手或 ${rules().maxTurns} 回合后按总资产结算）`;
  }
  // 当前骰子数量（1~3，默认 2）
  function diceCountOf() {
    const n = state && Number(state.diceCount);
    return DEFAULT_DICE_OPTIONS.includes(n) ? n : (rules().defaultDice || 2);
  }
  // 玩家实际骰子数：坐骑覆盖房间设置（机车 2 颗 / 汽车 3 颗，与大富翁4 一致）
  function playerDiceCount(p) {
    if (p && p.vehicle === 'car') return 3;
    if (p && p.vehicle === 'bike') return 2;
    return diceCountOf();
  }
  // 当前初始资金（大厅可设置）
  function startMoneyOf() {
    const n = state && Number(state.startMoney);
    return (Number.isFinite(n) && n >= 0) ? n : (rules().startMoney || 50000);
  }
  // 当前经过起点工资（大厅可设置，允许为 0）
  function startSalaryOf() {
    const raw = state ? state.startSalary : undefined;
    const n = Number(raw);
    return (raw !== null && raw !== undefined && raw !== '' && Number.isFinite(n) && n >= 0)
      ? n : (rules().startSalary != null ? rules().startSalary : 10000);
  }
  function ownerOf(idx) {
    const st = state.tileState[idx];
    if (!st || !st.ownerId) return null;
    return state.players.find((p) => p.id === st.ownerId) || null;
  }
  function groupIndexes(tile) {
    return state.tiles.filter((t) => t.type === 'property' && t.group === tile.group).map((t) => t.index);
  }
  function fullGroupOwned(tile, ownerId) {
    if (!ownerId) return false;
    const ids = groupIndexes(tile);
    return ids.length > 0 && ids.every((i) => state.tileState[i] && state.tileState[i].ownerId === ownerId);
  }
  // 与服务端 buildCostFor 保持一致：地价 × 0.5，约翰乔 8 折
  function buildCostAt(tileIndex, player) {
    const t = tileAt(tileIndex);
    if (!t) return 0;
    const st = state.tileState[tileIndex];
    const base = Math.round(((st && st.price > 0) ? st.price : t.price) * (rules().houseCostRate || 0.5));
    const p = player || myPlayer();
    return Math.round(base * (p && p.skill === 'buildDiscount' ? 0.8 : 1));
  }
  // 与服务端 calcRent 保持一致：基础租金 → 同色区齐全 ×2 → 沙隆巴斯技能 ×1.3
  function calcRentAt(tile, level, owner) {
    const rates = rules().rentRates || RENT_RATES;
    let rent = Math.round(tile.price * rates[level]);
    if (owner && fullGroupOwned(tile, owner.id)) rent *= 2;
    if (owner && owner.skill === 'rentBoost') rent = Math.round(rent * 1.3);
    return rent;
  }
  function tileTypeLabel(type) {
    return ({
      start: '起点', fate: '命运', news: '新闻事件', shop: '商店',
      jail: '监狱', hospital: '医院', tax: '税金', lottery: '抽奖', free: '休息',
    })[type] || '特殊地块';
  }
  function specialTileInfo(t) {
    const R = rules();
    const rows = [];
    let desc = '';
    switch (t.type) {
      case 'start':
        desc = '经过或停留在起点时领取工资，补充资金。';
        rows.push(['基础工资', money(startSalaryOf())]);
        rows.push(['阿土伯', `额外 +${money(R.startSalaryBonus != null ? R.startSalaryBonus : 1500)}`]);
        rows.push(['初始资金', money(startMoneyOf())]);
        break;
      case 'fate':
        desc = '抽一张命运卡，效果随机：可能获得奖金、被罚款、被传送、入狱或住院等。';
        break;
      case 'news':
        desc = '触发一条新闻事件，效果可能影响所有玩家（如股市涨跌、节日福利、世界杯竞猜等）。';
        break;
      case 'shop':
        desc = '停在商店格时可用点券购买道具卡：飞弹、乌龟、恶魔、天使、路障等；离开商店格后无法购买。';
        break;
      case 'jail':
        desc = '被关进监狱，暂停若干回合行动。';
        rows.push(['普通角色', '暂停 3 回合']);
        rows.push(['金贝贝', '暂停 2 回合']);
        break;
      case 'hospital':
        desc = '受伤住院，暂停若干回合行动。';
        rows.push(['普通角色', '住院 2 回合']);
        rows.push(['金贝贝', '住院 1 回合']);
        break;
      case 'tax':
        desc = '停留在此格需要向银行缴纳税金。';
        rows.push(['需缴税金', money(t.amount)]);
        break;
      case 'lottery':
        desc = '抽中大奖，直接获得现金与点券。';
        rows.push(['奖金', money(1000)]);
        rows.push(['点券', '+20']);
        break;
      case 'free':
        desc = '稍作休息，没有任何影响。';
        break;
      default:
        desc = '特殊地块。';
    }
    return { desc, rows };
  }
  // 地块上的路面陷阱（地雷 / 定时炸弹 / 旧版路障）说明
  function tileTrapsHtml(st) {
    if (!st) return '';
    const ownerName = (ownerId) => {
      const o = ownerId ? state.players.find((p) => p.id === ownerId) : null;
      return o ? `<b style="color:${o.color}">${esc(o.name)}</b> 的` : '';
    };
    const parts = [];
    if (st.blockade) {
      parts.push(`<div class="tile-info__blockade">🛑 ${ownerName(st.blockade.ownerId)}路障：经过者赔付 <b>${money(st.blockade.amount)}</b>（触发后消失）</div>`);
    }
    if (st.mine) {
      parts.push(`<div class="tile-info__blockade">💣 ${ownerName(st.mine.ownerId)}地雷：停在此格会爆炸，住院 3 回合（乌咪放置时 +1）</div>`);
    }
    if (st.timebomb) {
      parts.push(`<div class="tile-info__blockade">⏱️ ${ownerName(st.timebomb.ownerId)}定时炸弹：踩中者携带并倒计时 38 步，爆炸后住院 5 回合、脚下地块降 1 级（乌咪放置时 +1）</div>`);
    }
    return parts.join('');
  }

  function tileInfoContent(idx) {
    const t = tileAt(idx);
    if (!t) return '';
    const st = state.tileState[idx] || { ownerId: null, level: 0, blockade: null, mine: null, timebomb: null };
    const me = myPlayer();
    const R = rules();
    const isProp = t.type === 'property';
    const head =
      `<button class="tile-info__close" data-action="closeTileInfo" title="关闭" aria-label="关闭">×</button>` +
      `<div class="tile-info__head">` +
        `<div class="tile-info__icon">${tileIconHtml(t)}</div>` +
        `<div class="tile-info__heading">` +
          `<div class="tile-info__title">${esc(t.name)}</div>` +
          `<div class="tile-info__sub">${isProp
            ? `<span class="tile-info__chip" style="background:${t.color || '#999'}">${esc(t.groupName || '地产')}</span>`
            : `<span class="tile-info__chip tile-info__chip--special">${esc(tileTypeLabel(t.type))}</span>`}</div>` +
          (t.landmark ? `<div class="tile-info__landmark">📍 地标 · ${esc(t.landmark)}</div>` : '') +
        `</div>` +
      `</div>`;

    let body = '';
    if (isProp) {
      const owner = ownerOf(idx);
      const level = st.level || 0;
      const full = owner ? fullGroupOwned(t, owner.id) : false;
      const livePrice = (st.price > 0) ? st.price : t.price;
      const buildCost = Math.round(livePrice * R.houseCostRate);
      const baseRates = R.rentRates || RENT_RATES;
      const ownerLine = owner
        ? `<div class="tile-info__owner"><span class="tile-info__dot" style="background:${owner.color}"></span>` +
          `属于 <b style="color:${owner.color}">${esc(owner.name)}</b>${owner.id === myId ? '（你）' : ''} · 等级 <b>${level}</b> / ${R.maxHouse}` +
          `${full ? ' · <span class="tile-info__tag">同色区齐全</span>' : ''}</div>`
        : `<div class="tile-info__owner tile-info__owner--none">目前无主 · 可以购买</div>`;

      let rentHtml = '';
      if (owner) {
        const cur = calcRentAt(t, level, owner);
        const breakdown = [`${level === 0 ? '空地' : level + ' 级'}基础 ${money(Math.round(t.price * baseRates[level]))}`];
        if (full) breakdown.push('同色区齐全 ×2');
        if (owner.skill === 'rentBoost') breakdown.push(`${owner.name}技能 ×1.3`);
        rentHtml =
          `<div class="tile-info__rent">` +
            `<div class="tile-info__rent-top"><span>当前过路费</span><b class="amt">${money(cur)}</b></div>` +
            `<div class="tile-info__breakdown">${esc(breakdown.join(' → '))}</div>` +
            `<div class="tile-info__hint">${owner.id === myId ? '其他玩家进入时支付给你；自己回到此处免付' : '其他玩家进入时需支付给地主'}</div>` +
          `</div>`;
      } else {
        rentHtml =
          `<div class="tile-info__rent tile-info__rent--none">` +
            `<div class="tile-info__rent-top"><span>当前过路费</span><b>暂无</b></div>` +
            `<div class="tile-info__hint">尚未售出；买下后其他玩家进入即需支付过路费</div>` +
          `</div>`;
      }

      const kv = [];
      if (!owner && me && me.skill === 'landDiscount') {
        kv.push(['你的购买价（8 折）', money(Math.round(t.price * 0.8))]);
      }
      kv.push(['地价', money(t.price)]);
      kv.push(['升级费 / 级', money(buildCost)]);
      if (me && me.skill === 'buildDiscount') {
        kv.push(['你的升级费（8 折）', money(Math.round(buildCost * 0.8))]);
      }

      const maxLevel = R.maxHouse;
      const rateCells = [];
      for (let lv = 0; lv <= maxLevel; lv++) {
        const val = calcRentAt(t, lv, owner);
        rateCells.push(
          `<div class="tile-info__rate${owner && lv === level ? ' is-current' : ''}">` +
            `<span>${lv === 0 ? '空地' : lv + '级'}</span><b>${money(val)}</b></div>`
        );
      }

      const blockadeHtml = tileTrapsHtml(st);

      body =
        ownerLine +
        blockadeHtml +
        rentHtml +
        `<div class="tile-info__kv">${kv.map(([k, v]) => `<div><span>${esc(k)}</span><b>${v}</b></div>`).join('')}</div>` +
        `<div class="tile-info__rates-title">过路费一览${owner ? '' : '（购入后、无加成时）'}</div>` +
        `<div class="tile-info__rates">${rateCells.join('')}</div>` +
        `<div class="tile-info__hint">只有停在自己的土地时才会询问是否升级，每次最多升 1 级，最高 ${maxLevel} 级。集齐同色区后租金 ×2。</div>`;
    } else {
      const info = specialTileInfo(t);
      const blockadeHtml = tileTrapsHtml(st);
      body =
        `<p class="tile-info__desc">${esc(info.desc)}</p>` +
        blockadeHtml +
        (info.rows.length
          ? `<div class="tile-info__kv">${info.rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${v}</b></div>`).join('')}</div>`
          : '');
    }
    return head + body;
  }
  function positionTileInfo() {
    const info = ui.tileInfo;
    const card = $('#tileInfoCard');
    if (!info || !card) return;
    if (window.innerWidth <= 640) {
      card.style.left = '';
      card.style.top = '';
      return;
    }
    const tile = document.querySelector(`#board .tile[data-index="${info.index}"]`);
    if (!tile) return;
    const r = tile.getBoundingClientRect();
    const cw = card.offsetWidth || 300;
    const ch = card.offsetHeight || 260;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = r.left + r.width / 2 - cw / 2;
    left = Math.max(8, Math.min(vw - cw - 8, left));
    let top = r.bottom + 10;
    if (top + ch > vh - 8) top = r.top - ch - 10;
    if (top < 8) top = Math.max(8, Math.min(vh - ch - 8, r.top + r.height / 2 - ch / 2));
    card.style.left = left + 'px';
    card.style.top = top + 'px';
  }
  function renderTileInfo() {
    const info = ui.tileInfo;
    const layer = $('#tileInfoLayer');
    if (!layer) return;
    if (!info || !state || !tileAt(info.index)) {
      layer.innerHTML = '';
      return;
    }
    const existing = layer.querySelector('#tileInfoCard');
    if (existing) {
      existing.innerHTML = tileInfoContent(info.index);
    } else {
      layer.innerHTML = `<div class="tile-info" id="tileInfoCard" role="dialog" aria-label="地块详情">${tileInfoContent(info.index)}</div>`;
    }
    positionTileInfo();
  }
  function openTileInfo(index) {
    if (!state) return;
    ui.tileInfo = { index, mapId: state.mapId };
    renderTileInfo();
  }
  function closeTileInfo() {
    if (!ui.tileInfo) return;
    ui.tileInfo = null;
    const layer = $('#tileInfoLayer');
    if (layer) layer.innerHTML = '';
  }
  function refreshTileInfo() {
    if (!ui.tileInfo) return;
    if (!state || state.phase === 'lobby' || ui.tileInfo.mapId !== state.mapId) {
      closeTileInfo();
      return;
    }
    renderTileInfo();
  }

  // ---------- 棋盘 ----------
  function ensureBoard() {
    const board = $('#board');
    const mapId = state.mapId || 'world';
    if (board.dataset.mapId === mapId && board.querySelector('.tile')) return;
    if (board.dataset.mapId && board.dataset.mapId !== mapId) closeTileInfo();
    // 地图切换：清除旧格子后按新地图重建
    board.querySelectorAll('.tile').forEach((el) => el.remove());
    board.dataset.mapId = mapId;
    state.tiles.forEach((t) => {
      const d = document.createElement('div');
      d.className = 'tile tile--' + t.type + (t.type === 'property' ? '' : ' tile--special');
      d.dataset.index = t.index;
      d.dataset.action = 'inspectTile';
      d.title = '点击查看地块详情';
      d.style.gridColumn = String(t.x + 1);
      d.style.gridRow = String(t.y + 1);
      d.innerHTML =
        (t.color ? `<div class="tile__stripe" style="background:${t.color}"></div>` : '') +
        `<div class="tile__icon">${tileIconHtml(t)}</div>` +
        `<div class="tile__name">${esc(t.name)}</div>` +
        (t.price ? `<div class="tile__price">${money(t.price)}</div>` : '') +
        `<div class="tile__trap"></div>` +
        `<div class="tile__level"></div>` +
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
      const lv = Math.max(0, Math.min(Number(st.level) || 0, 5));
      const priceEl = d.querySelector('.tile__price');
      if (priceEl && t.price) priceEl.textContent = money(t.price);
      d.querySelector('.tile__tail').innerHTML = tail;
      // 地皮等级：右上角醒目标记 + 按等级变化的边框/底色
      for (let k = 1; k <= 5; k++) d.classList.remove('lv-' + k);
      d.classList.toggle('has-level', lv > 0);
      if (lv > 0) d.classList.add('lv-' + lv);
      const levelEl = d.querySelector('.tile__level');
      if (levelEl) levelEl.textContent = lv > 0 ? 'Lv.' + lv : '';
      const trapEl = d.querySelector('.tile__trap');
      if (trapEl) {
        trapEl.innerHTML =
          (st.mine ? '<span title="地雷：停在此格爆炸并住院 3 回合">💣</span>' : '') +
          (st.timebomb ? '<span title="定时炸弹：踩中者携带 38 步后爆炸">⏱️</span>' : '');
      }
      d.title = lv > 0 ? `点击查看地块详情（${lv} 级）` : '点击查看地块详情';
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

  async function animateMove(playerId, path, from, teleport) {
    if (!playerId || !path || !path.length) return;
    const player = state.players.find((p) => p.id === playerId);
    if (!player) return;
    ui.movingPlayer = playerId;
    updateBoard();
    playSound('step');

    const board = $('#board');
    const fly = document.createElement('div');
    fly.className = 'fly-piece';
    if (player.avatarUrl) {
      fly.innerHTML = `<img src="${esc(player.avatarUrl)}" alt="">`;
    } else {
      fly.textContent = player.avatar;
    }
    fly.style.background = player.color;

    // 从起点格出发：旧版从 path[0] 起步，会丢掉出发格这一帧，单颗骰子掷出 1 时甚至完全不动
    const hasFrom = typeof from === 'number' && from >= 0;
    const route = [];
    if (hasFrom) route.push(from);
    path.forEach((idx) => { if (route[route.length - 1] !== idx) route.push(idx); });

    const start = tileCenter(route[0]);
    fly.style.transform = `translate(${start.x}px, ${start.y}px)`;
    board.appendChild(fly);
    // 先让浏览器确认初始位置，再开始逐格移动，保证第一段也有过渡动画
    fly.getBoundingClientRect();
    await sleep(45);

    // 传送（入狱、住院、飞弹、免费旅行）直接滑向目标格；普通移动逐个地块前进
    // 短距离（1~2 颗骰子）每格稍慢一点，让移动过程看得更清楚
    const stepMs = teleport ? 420 : (path.length <= 4 ? 230 : path.length <= 8 ? 170 : path.length <= 13 ? 130 : 110);
    for (let i = 1; i < route.length; i++) {
      const c = tileCenter(route[i]);
      fly.style.transform = `translate(${c.x}px, ${c.y}px)`;
      await sleep(stepMs);
    }
    if (route.length === 1) await sleep(teleport ? 420 : 165);
    await sleep(90);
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
      const goal = Number(state.winMoney) > 0 ? ` · 🏆 目标 ${money(state.winMoney)}` : '';
      el.innerHTML = `<span class="turn-chip">🗺️ ${esc(mapName)} · ${state.players.length} 名玩家 · 🎲 ${diceCountOf()} 颗${goal}</span>`;
      return;
    }
    const cur = currentPlayer();
    const labels = { roll: '掷骰阶段', decision: '购买决策', end: '行动阶段', over: '游戏结束' };
    const goalChip = Number(state.winMoney) > 0
      ? `<span class="turn-chip turn-chip--goal">🏆 目标 ${money(state.winMoney)}</span>` : '';
    el.innerHTML =
      `<span class="turn-chip">第 <b>${state.turn}</b> 回合</span>` +
      goalChip +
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
    const onShop = canShopNow();

    if (!state || state.phase === 'lobby') {
      status = '🏠 在大厅等待房主开始游戏…';
    } else if (state.phase === 'over') {
      const winner = state.players.find((p) => p.id === state.winner);
      status = `🏆 ${winner ? esc(winner.name) : '无人'} 获胜！`;
    } else if (!isMine) {
      status = `⏳ 等待 ${cur ? esc(cur.name) : '其他玩家'} 行动…`;
    } else if (state.phase === 'roll') {
      status = onShop ? '🛒 你在商店格，可先购买道具再掷骰子' : '🎯 轮到你了，掷骰子吧！';
      actions = `<button class="btn btn-primary" data-action="roll">🎲 掷骰子</button>`;
    } else if (state.phase === 'decision') {
      const pend = state.pending;
      if (pend && pend.type === 'build') {
        const t = tileAt(pend.tileIndex);
        status = `🏗️ 要在自己的「${t ? esc(t.name) : '土地'}」升级吗？`;
      } else {
        status = '🤔 请决定是否购买这块土地';
      }
      cls = 'warn';
    } else if (state.phase === 'end') {
      status = onShop
        ? '🛒 你在商店格：可购买道具、使用道具，然后结束回合'
        : '✨ 行动阶段：可使用道具，然后结束回合';
      actions = `<button class="btn btn-green" data-action="endTurn">结束回合 ✔</button>`;
    }

    const quick = (isMine && ['roll', 'end'].includes(state.phase)) ? `
      <div class="quick-btns">
        ${onShop ? `<button class="btn ${ui.panels.shop ? 'active' : ''}" data-action="togglePanel" data-panel="shop">🛒 商店</button>` : ''}
        <button class="btn ${ui.panels.bag ? 'active' : ''}" data-action="togglePanel" data-panel="bag">🎒 道具 ${me && me.items.length ? '(' + me.items.length + ')' : ''}</button>
      </div>` : '';

    const mapName = (state.map && state.map.name) || '大富翁';
    const diceCount = playerDiceCount(cur);
    const shownDice = (ui.dice && ui.dice.length)
      ? ui.dice
      : Array.from({ length: diceCount }, () => 1);
    el.innerHTML = `
      <div class="center-title">🎲 ${esc(mapName)}</div>
      <div class="dice-box" id="diceBox">
        ${shownDice.map((v) => `<div class="die">${DICE[v] || DICE[1]}</div>`).join('')}
      </div>
      <div class="status-line ${cls}">${status}</div>
      <div class="main-actions">${actions}</div>
      ${quick}
      <div class="center-sub">初始资金 ${money(startMoneyOf())} · 经过起点工资 ${money(startSalaryOf())} · 每回合掷 ${diceCount} 颗骰子${cur && cur.vehicle ? `（${cur.vehicle === 'car' ? '🚗 汽车' : '🛵 机车'}）` : ''} · ${Number(state.winMoney) > 0
        ? `率先拥有 ${money(state.winMoney)} 资金即获胜`
        : '集齐同色区租金翻倍'}</div>
    `;
  }

  // ---------- 渲染：操作面板 ----------
  function itemCardHtml(item, mode, extra) {
    if (mode === 'shop') {
      const me = myPlayer();
      const cost = Math.round(item.cost * (me && me.skill === 'itemDiscount' ? 0.8 : 1));
      return `<div class="item-card">
        <div class="item-card__icon">${item.icon}</div>
        <div class="item-card__body">
          <div class="item-card__name">${esc(item.name)}</div>
          <div class="item-card__desc">${esc(item.desc)}</div>
          <div class="item-card__cost">${cost} 点券${cost !== item.cost ? ' · 8 折' : ''}</div>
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
    const shopReady = isMine && canShopNow();
    // 离开商店格后自动关闭商店面板，避免在普通地块继续购买
    if (ui.panels.shop && !shopReady) ui.panels.shop = false;
    if (!isMine) { el.innerHTML = ''; syncAudio(); return; }
    const items = (state.config && state.config.items) || [];
    const parts = [];

    if (ui.panels.shop && shopReady) {
      parts.push(`<div class="action-panel"><h4>🛒 道具商店（点券：${me.tickets}）</h4>
        <div class="empty-hint" style="margin-bottom:8px">你正停在商店格，可用点券购买道具；离开商店后无法购买。</div>
        <div class="item-grid">${items.map((it) => itemCardHtml(it, 'shop')).join('')}</div></div>`);
    }
    if (ui.panels.bag) {
      const counts = {};
      me.items.forEach((id) => { counts[id] = (counts[id] || 0) + 1; });
      const cards = Object.keys(counts).map((id) => {
        const item = items.find((i) => i.id === id);
        return item ? itemCardHtml({ ...item, name: item.name + ' ×' + counts[id] }, 'use') : '';
      }).join('');
      const vehicleText = me.vehicle
        ? (me.vehicle === 'car' ? '🚗 汽车' : '🛵 机车')
        : '';
      parts.push(`<div class="action-panel"><h4>🎒 我的道具</h4>
        ${vehicleText ? `<div class="vehicle-line">当前座驾：${vehicleText}（每回合 ${playerDiceCount(me)} 颗骰子）<button class="btn btn-sm btn-ghost" data-action="dismount">下车</button></div>` : ''}
        ${cards ? `<div class="item-grid">${cards}</div>` : '<div class="empty-hint">背包空空，去商店逛逛吧。</div>'}</div>`);
    }
    el.innerHTML = parts.join('');
    syncAudio();
  }

  // ---------- 渲染：侧栏 ----------
  function renderPlayers() {
    const el = $('#players');
    el.innerHTML = state.players.map((p) => {
      const tags = [];
      if (p.jailTurns > 0) tags.push(`<span class="status-tag">${esc(p.statusLabel || '监狱')} ${p.jailTurns}</span>`);
      if (p.skipTurns > 0) tags.push(`<span class="status-tag">🐢 ${p.skipTurns}</span>`);
      if (p.vehicle) tags.push(`<span class="status-tag">${p.vehicle === 'car' ? '🚗 汽车' : '🛵 机车'}</span>`);
      if (p.bomb) tags.push(`<span class="status-tag">⏱️ ${p.bomb.steps}</span>`);
      if (p.blockade) tags.push('<span class="status-tag">🛑 路障</span>');
      if (p.online === false) tags.push('<span class="status-tag offline">离线</span>');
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
      // 重新渲染前记录输入焦点与光标位置，避免其他玩家加入时打断输入
      const prevInput = $('#nameInput');
      const wasFocused = prevInput && document.activeElement === prevInput;
      const caret = wasFocused ? prevInput.selectionStart : null;
      layer.innerHTML = `<div class="lobby">
        <h1>🎲 大富翁</h1>
        <div class="subtitle">输入昵称、选择角色，加入房间</div>
        ${inviteCardHtml()}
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
      </div>`;
      if (wasFocused) {
        const nextInput = $('#nameInput');
        if (nextInput) {
          nextInput.focus();
          if (caret !== null) {
            const pos = Math.min(caret, nextInput.value.length);
            try { nextInput.setSelectionRange(pos, pos); } catch (err) { /* ignore */ }
          }
        }
      }
      return;
    }

    const isHost = isHostNow();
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
    const R = rules();
    const winConditions = (state.config && state.config.winConditions) || DEFAULT_WIN_CONDITIONS;
    const winMoney = Number(state.winMoney) || 0;
    const isPreset = winConditions.some((w) => w.amount === winMoney);
    const customWinCard = (winMoney > 0 && !isPreset)
      ? `<div class="win-card selected readonly">
          <div class="win-card__icon">🏆</div>
          <div class="win-card__body">
            <div class="win-card__name">${money(winMoney)}</div>
            <div class="win-card__desc">自定义目标：资金率先达到 ${money(winMoney)} 即获胜</div>
          </div>
          <div class="win-card__check">✓</div>
        </div>`
      : '';
    const winCards = winConditions.map((w) => `
      <div class="win-card ${winMoney === w.amount ? 'selected' : ''} ${isHost ? '' : 'readonly'}"
           ${isHost ? `data-action="selectWin" data-amount="${w.amount}"` : ''}>
        <div class="win-card__icon">${w.amount === 0 ? '🏁' : '🏆'}</div>
        <div class="win-card__body">
          <div class="win-card__name">${esc(w.label)}</div>
          <div class="win-card__desc">${esc(w.desc)}</div>
        </div>
        ${winMoney === w.amount ? '<div class="win-card__check">✓</div>' : ''}
      </div>`).join('') + customWinCard;
    const diceOptions = (state.config && state.config.diceOptions) || DEFAULT_DICE_OPTIONS;
    const diceCount = diceCountOf();
    const startMoney = startMoneyOf();
    const startSalary = startSalaryOf();
    const startMoneyOptions = R.startMoneyOptions || DEFAULT_RULES.startMoneyOptions;
    const startSalaryOptions = R.startSalaryOptions || DEFAULT_RULES.startSalaryOptions;
    const startMoneyPreset = startMoneyOptions.includes(startMoney);
    const startSalaryPreset = startSalaryOptions.includes(startSalary);
    const richBonus = R.richStartBonus != null ? R.richStartBonus : 8000;
    const salaryBonus = R.startSalaryBonus != null ? R.startSalaryBonus : 1500;
    layer.innerHTML = `<div class="lobby">
      <h1>🏠 游戏大厅</h1>
      <div class="subtitle">等待玩家加入，房主点击开始</div>
      ${inviteCardHtml()}
      <div class="field-label">${isHost ? '选择地图（点击切换）' : '本次地图：' + esc((state.map && state.map.name) || '')}</div>
      <div class="map-grid">${mapCards}</div>
      <div class="field-label" style="margin-top:14px">${isHost ? '胜利条件（点击选择）' : '本局胜利条件：' + esc(winRuleText())}</div>
      <div class="win-grid">${winCards}</div>
      ${isHost ? `<div class="win-custom">
        <input id="winCustomInput" class="win-custom__input" type="number" inputmode="numeric" min="${R.minWinMoney}" step="10000"
               placeholder="自定义目标资金（≥ ${money(R.minWinMoney)}）" value="${winMoney > 0 && !isPreset ? winMoney : ''}">
        <button type="button" class="btn btn-sm btn-gold" data-action="setWinCustom">应用</button>
      </div>` : ''}
      <div class="field-label" style="margin-top:14px">${isHost ? '骰子数量（点击选择）' : `本局骰子：每回合掷 ${diceCount} 颗`}</div>
      <div class="dice-grid">
        ${diceOptions.map((n) => `<div class="dice-option ${diceCount === n ? 'selected' : ''} ${isHost ? '' : 'readonly'}"
             ${isHost ? `data-action="selectDice" data-count="${n}"` : ''}>
          <div class="dice-option__icons">${'🎲'.repeat(n)}</div>
          <div class="dice-option__label">${n} 颗骰子</div>
          <div class="dice-option__desc">${n === 1 ? '每回合前进 1~6 格' : n === 2 ? '每回合前进 2~12 格' : '每回合前进 3~18 格'}</div>
          ${diceCount === n ? '<div class="dice-option__check">✓</div>' : ''}
        </div>`).join('')}
      </div>
      <div class="field-label" style="margin-top:14px">${isHost ? '初始资金（点击选择）' : `本局初始资金：每位玩家 ${money(startMoney)}`}</div>
      ${isHost ? `
      <div class="chip-row">
        ${startMoneyOptions.map((v) => `<button type="button" class="chip ${startMoney === v ? 'selected' : ''}"
             data-action="selectStartMoney" data-amount="${v}">${money(v)}</button>`).join('')}
      </div>
      <div class="win-custom">
        <input id="startMoneyInput" class="win-custom__input" type="number" inputmode="numeric"
               min="${R.minStartMoney}" max="${R.maxStartMoney}" step="1000"
               placeholder="自定义初始资金（${money(R.minStartMoney)} ~ ${money(R.maxStartMoney)}）"
               value="${startMoneyPreset ? '' : startMoney}">
        <button type="button" class="btn btn-sm btn-gold" data-action="setStartMoneyCustom">应用</button>
      </div>
      <div class="room-tip" style="margin-top:6px">钱夫人技能额外 +${money(richBonus)}；初始资金不能高于胜利目标</div>` : ''}
      <div class="field-label" style="margin-top:14px">${isHost ? '经过起点工资（点击选择）' : `本局经过起点工资：${money(startSalary)}`}</div>
      ${isHost ? `
      <div class="chip-row">
        ${startSalaryOptions.map((v) => `<button type="button" class="chip ${startSalary === v ? 'selected' : ''}"
             data-action="selectStartSalary" data-amount="${v}">${money(v)}</button>`).join('')}
      </div>
      <div class="win-custom">
        <input id="startSalaryInput" class="win-custom__input" type="number" inputmode="numeric"
               min="${R.minStartSalary}" max="${R.maxStartSalary}" step="500"
               placeholder="自定义工资（${money(R.minStartSalary)} ~ ${money(R.maxStartSalary)}，0 = 不发工资）"
               value="${startSalaryPreset ? '' : startSalary}">
        <button type="button" class="btn btn-sm btn-gold" data-action="setStartSalaryCustom">应用</button>
      </div>
      <div class="room-tip" style="margin-top:6px">阿土伯技能额外 +${money(salaryBonus)}</div>` : ''}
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
    </div>`;
  }

  // ---------- 渲染：弹窗 ----------
  function estimateRent(tileIndex, levelOverride) {
    const t = tileAt(tileIndex);
    if (!t) return 0;
    const st = state.tileState[tileIndex];
    const owner = state.players.find((p) => p.id === st.ownerId);
    const lv = levelOverride == null ? st.level : levelOverride;
    return calcRentAt(t, lv, owner);
  }

  function renderModal() {
    const layer = $('#modalLayer');
    // 回到大厅时清空所有残留弹窗（如上一局的获胜弹窗）
    if (state && state.phase === 'lobby') {
      ui.modal = null;
      ui.deferredModals = [];
      layer.classList.add('hidden');
      layer.innerHTML = '';
      return;
    }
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

    if (ui.modal && ui.modal.kind === 'dicePick') {
      layer.classList.remove('hidden');
      layer.innerHTML = `<div class="modal">
        <div class="modal__icon">🎲</div>
        <h2>遥控骰子</h2>
        <p>选择本回合要走的点数（1~6 点，单颗骰）</p>
        <div class="modal__actions">
          ${[1, 2, 3, 4, 5, 6].map((n) =>
            `<button class="btn btn-gold" data-action="pickDice" data-step="${n}">${DICE[n]} ${n}</button>`
          ).join('')}
          <button class="btn btn-ghost" data-action="closeModal">取消</button>
        </div>
      </div>`;
      return;
    }

    if (ui.modal && ui.modal.kind === 'win') {
      const winner = state.players.find((p) => p.id === ui.modal.playerId);
      const isHost = isHostNow();
      const reasonText = ui.modal.reason === 'money'
        ? `资金率先达到 ${money(ui.modal.amount || state.winMoney)}，直接获胜！`
        : ui.modal.reason === 'turns'
          ? '回合上限到达，按总资产结算。'
          : '其他玩家全部破产，坚持到最后！';
      layer.classList.remove('hidden');
      layer.innerHTML = `<div class="modal">
        <div class="modal__icon">🏆</div>
        <h2>${winner ? esc(winner.name) + ' 获胜！' : '游戏结束'}</h2>
        <p>${reasonText}<br>恭喜通关 🎉</p>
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
        <div class="modal__icon">${tileIconHtml(t)}</div>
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

    if (pend && pend.type === 'build' && pend.playerId === myId) {
      const t = tileAt(pend.tileIndex);
      const st = state.tileState[pend.tileIndex] || { level: 0 };
      const level = Number(st.level) || 0;
      const nextLevel = Math.min(level + 1, rules().maxHouse || 5);
      const cost = buildCostAt(pend.tileIndex, me);
      const affordable = !!me && me.money >= cost;
      const rentNow = estimateRent(pend.tileIndex, level);
      const rentNext = estimateRent(pend.tileIndex, nextLevel);
      layer.classList.remove('hidden');
      layer.innerHTML = `<div class="modal">
        <div class="modal__icon">${tileIconHtml(t)}</div>
        <div class="modal__tag" style="background:${t.color || '#eee'};color:#fff">${esc(t.groupName || '地产')} · 你的土地</div>
        <h2>要在「${esc(t.name)}」升级地皮吗？</h2>
        <p>当前等级 <b class="lv-badge lv-${Math.max(level, 0)}">${level === 0 ? '空地 Lv.0' : 'Lv.' + level}</b> · 你的资金：${money(me ? me.money : 0)}</p>
        <div class="prop-info prop-info--3">
          <div><b>${money(cost)}</b><span>升级花费</span></div>
          <div><b>Lv.${level} → Lv.${nextLevel}</b><span>本次仅升 1 级</span></div>
          <div><b>${money(rentNow)} → ${money(rentNext)}</b><span>过路费变化</span></div>
        </div>
        ${affordable ? '' : '<p class="modal__warn">资金不足，暂时无法升级</p>'}
        <div class="modal__actions">
          <button class="btn ${affordable ? 'btn-green' : 'btn-ghost'}" data-action="buildOn" ${affordable ? '' : 'disabled'}>🏗️ 升级</button>
          <button class="btn btn-ghost" data-action="skipBuild">暂不升级</button>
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
    const isHost = isHostNow();
    const resetBtn = $('#resetBtn');
    if (resetBtn) resetBtn.classList.toggle('hidden', !isHost);
    updateBoard();
    renderCenter();
    renderPanels();
    renderPlayers();
    renderLog();
    renderLobby();
    renderModal();
    refreshTileInfo();
    renderAudioButtons();
  }

  // ---------- 特效处理 ----------
  function processEvents(next) {
    // 首次收到状态时只记录当前事件序号作为基线，不重放历史事件；
    // 之后即使基线条目为空，也要正常处理第一个新事件（如首个规则变更提示）。
    if (!ui.eventPrimed) {
      ui.eventPrimed = true;
      ui.lastSeq = next.events && next.events.length
        ? Math.max.apply(null, next.events.map((e) => e.seq))
        : 0;
      return;
    }
    if (!next.events || !next.events.length) return;
    const fresh = next.events.filter((e) => e.seq > ui.lastSeq).sort((a, b) => a.seq - b.seq);
    if (!fresh.length) return;
    ui.lastSeq = Math.max.apply(null, fresh.map((e) => e.seq));

    fresh.forEach((e) => {
      switch (e.type) {
        case 'roll':
          ui.dice = e.dice;
          renderCenter();
          shakeDice();
          playSound('dice');
          runAnimation(() => animateMove(e.playerId, e.path, e.from));
          if (e.passed) toast(`经过起点，工资 +${money(e.salary)}！`);
          break;
        case 'move':
          runAnimation(() => animateMove(e.playerId, e.path, e.from, e.teleport));
          break;
        case 'card': {
          showCard(e);
          playSound('card');
          playCardVoice(e);
          const p = state.players.find((x) => x.id === e.playerId);
          const fx = e.card && e.card.effect;
          if (p && fx && fx.type === 'getFromAll') {
            showNotice('🤝', `<b style="color:${p.color}">${esc(p.name)}</b> 的命运：其他玩家每人给他 <b class="amt">${money(fx.value)}</b>`, 'fate');
          } else if (p && fx && fx.type === 'payAll') {
            showNotice('🍽️', `<b style="color:${p.color}">${esc(p.name)}</b> 请客，向其他玩家每人支付 <b class="amt">${money(fx.value)}</b>`, 'fate');
          }
          break;
        }
        case 'taxFree': {
          const p = state.players.find((x) => x.id === e.playerId);
          if (p) showNotice('👸', `<b style="color:${p.color}">${esc(p.name)}</b> 凭公主身份免缴税金 <b class="amt">${money(e.amount)}</b>`, 'gain');
          break;
        }
        case 'pay': {
          playSound('rent');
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
            const gv = voicesApi();
            const ga = audioApi();
            if (gv && ga && from.characterId && ga.voice) {
              const v = gv.toolVoice(from.characterId, 14); // 大富翁4：被路障拦下 tool[14]
              if (v != null) ga.voice(v);
            }
          } else {
            showNotice('💸', `${whoA} 向 ${whoB} 支付「${tile ? esc(tile.name) : ''}」租金 ${amount}`);
            if (e.reason === '租金') {
              const ga = audioApi();
              const list = rentVoiceIds(from, to, e.amount);
              if (ga && ga.voiceSeq && list.length) ga.voiceSeq(list);
            }
          }
          break;
        }
        case 'buyDenied': {
          playSound('error');
          const p = state.players.find((x) => x.id === e.playerId);
          const tile = tileAt(e.tileIndex);
          if (p && tile) {
            showNotice('💸', `<b style="color:${p.color}">${esc(p.name)}</b> 看中「${esc(tile.name)}」（${money(e.price)}），但资金不足，无法购买`, 'bad');
            if (e.playerId === myId) toast(`💸 资金不足，无法购买「${esc(tile.name)}」（需 ${money(e.price)}）`, true);
          }
          break;
        }
        case 'shopVisit': {
          playSound('shop');
          const p = state.players.find((x) => x.id === e.playerId);
          if (e.playerId === myId) {
            toast('🛒 来到商店，可用点券购买道具');
            // 等移动动画结束后自动展开商店面板
            runAnimation(() => {
              if (!state || !['roll', 'end'].includes(state.phase) || !canShopNow()) return;
              ui.panels.shop = true;
              renderCenter();
              renderPanels();
            });
          } else if (p) {
            showNotice('🛒', `<b style="color:${p.color}">${esc(p.name)}</b> 来到商店`, 'item');
          }
          break;
        }
        case 'itemUse': {
          playSound('card');
          const actor = state.players.find((x) => x.id === e.playerId);
          const item = ((state.config && state.config.items) || []).find((i) => i.id === e.itemId);
          if (!actor || !item) break;
          const target = e.targetId ? state.players.find((x) => x.id === e.targetId) : null;
          playItemVoice(actor, item, target);
          if (e.targetId) {
            if (!target) break;
            showNotice(item.icon,
              `<b style="color:${actor.color}">${esc(actor.name)}</b> 对 <b style="color:${target.color}">${esc(target.name)}</b> 使用「${esc(item.name)}」`,
              'item');
          } else {
            const extraText = e.itemId === 'remoteDice' && e.steps ? `（指定 ${e.steps} 点）` : '';
            showNotice(item.icon,
              `<b style="color:${actor.color}">${esc(actor.name)}</b> 使用「${esc(item.name)}」${extraText}`,
              'item');
          }
          break;
        }
        case 'mineHit': {
          const p = state.players.find((x) => x.id === e.playerId);
          const owner = e.ownerId ? state.players.find((x) => x.id === e.ownerId) : null;
          if (p) {
            showNotice('💣', `<b style="color:${p.color}">${esc(p.name)}</b> 踩中${owner ? ` <b style="color:${owner.color}">${esc(owner.name)}</b> 的` : ''}地雷，被炸进医院（${e.days} 回合）`, 'bad');
            const ga = audioApi();
            const gv = voicesApi();
            if (ga && gv && p.characterId && ga.voice) {
              const v = gv.toolVoice(p.characterId, 15); // 原版：踩中地雷的受害人台词
              if (v != null) ga.voice(v);
            }
          }
          break;
        }
        case 'bomb': {
          const p = state.players.find((x) => x.id === e.playerId);
          if (e.action === 'attach') {
            const owner = e.ownerId ? state.players.find((x) => x.id === e.ownerId) : null;
            if (p) {
              showNotice('⏱️', `<b style="color:${p.color}">${esc(p.name)}</b> 捡起${owner ? ` <b style="color:${owner.color}">${esc(owner.name)}</b> 的` : ''}定时炸弹，倒计时 <b class="amt">${e.steps}</b> 步`, 'bad');
              const ga = audioApi();
              const gv = voicesApi();
              if (ga && gv && p.characterId && ga.voice) {
                const v = gv.toolVoice(p.characterId, 16); // 原版：捡到定时炸弹的受害人台词
                if (v != null) ga.voice(v);
              }
            }
          } else if (e.action === 'pass') {
            const from = state.players.find((x) => x.id === e.fromId);
            if (p) {
              showNotice('⏱️', `<b style="color:${from ? from.color : '#333'}">${esc(from ? from.name : '?')}</b> 把定时炸弹传给了 <b style="color:${p.color}">${esc(p.name)}</b>（剩 ${e.steps} 步）`, 'bad');
            }
          } else if (e.action === 'explode') {
            if (p) {
              showNotice('💥', `<b style="color:${p.color}">${esc(p.name)}</b> 身上的定时炸弹爆炸了！`, 'bad');
            }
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
            `<b style="color:${p.color}">${esc(p.name)}</b> ${gain ? '获得' : '损失'} <b class="amt">${money(Math.abs(e.amount))}</b>`,
            gain ? 'gain' : 'bad');
          break;
        }
        case 'status': {
          const jail = e.label === '监狱';
          playSound('special');
          // 大富翁4 §6.1：送到监狱播警车警笛 Effect#94，送到医院播救护车 Effect#92；
          // 已在监狱/医院只是延长天数的不播（extend），避免重复警报。
          // 等棋子行进/传送动画走完再响，避免被掷骰、脚步音盖住。
          if (!e.extend) {
            const siren = jail ? 'police' : 'ambulance';
            if (ui.animPending > 0) runAnimation(() => playSound(siren));
            else playSound(siren);
          }
          const p = state.players.find((x) => x.id === e.playerId);
          if (!p) break;
          showNotice(jail ? '🚔' : '🏥',
            `<b style="color:${p.color}">${esc(p.name)}</b> ${jail ? '被关进监狱' : '住院'}，暂停 <b class="amt">${e.turns}</b> 回合`, 'bad');
          break;
        }
        case 'skip': {
          const p = state.players.find((x) => x.id === e.playerId);
          if (p) showNotice('⏸️', `<b style="color:${p.color}">${esc(p.name)}</b> 暂停 <b class="amt">${e.turns}</b> 回合`, 'bad');
          break;
        }
        case 'skipAll':
          toast(`⏸️ 全体玩家暂停 ${e.turns} 回合`);
          break;
        case 'resume': {
          const p = state.players.find((x) => x.id === e.playerId);
          if (p) showNotice('▶️', `<b style="color:${p.color}">${esc(p.name)}</b> 恢复行动`, 'gain');
          break;
        }
        case 'release': {
          const p = state.players.find((x) => x.id === e.playerId);
          if (p) showNotice('🔓', `<b style="color:${p.color}">${esc(p.name)}</b> ${e.label === '监狱' ? '立即出狱' : '立即出院'}`, 'gain');
          break;
        }
        case 'priceChange': {
          const tile = tileAt(e.tileIndex);
          if (tile) toast(`${e.factor >= 1 ? '📈' : '👻'} 「${tile.name}」地价变为 ${money(e.price)}`);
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
          if (p && tile) showNotice('🏗️', `<b style="color:${p.color}">${esc(p.name)}</b> 将「${esc(tile.name)}」升级到 ${e.level} 级，花费 <b class="amt">${money(e.cost)}</b>`, 'asset');
          playSound('build');
          break;
        }
        case 'cashAll':
          toast(`全服事件：每人 ${e.amount >= 0 ? '+' + money(e.amount) : '-' + money(Math.abs(e.amount))}`);
          break;
        case 'bankrupt': {
          const p = state.players.find((x) => x.id === e.playerId);
          showNotice('💥', `<b style="color:${p ? p.color : '#999'}">${esc(p ? p.name : '玩家')}</b> 资金耗尽，破产出局！`, 'bad');
          playSound('bankrupt');
          break;
        }
        case 'gameStart':
          toast('🎲 游戏开始！');
          break;
        case 'win':
          playSound('win');
          queueModal({ kind: 'win', playerId: e.playerId, reason: e.reason, amount: e.amount });
          break;
        case 'winRule':
          toast(e.winMoney > 0
            ? `🏆 胜利条件：资金率先达到 ${money(e.winMoney)} 即获胜`
            : '🏁 胜利条件：标准模式');
          break;
        case 'diceRule':
          toast(`🎲 每回合掷 ${e.diceCount} 颗骰子`);
          break;
        case 'startMoneyRule':
          toast(`💰 初始资金：每位玩家 ${money(e.startMoney)} 起`);
          break;
        case 'startSalaryRule':
          toast(`🏁 经过起点工资：${money(e.startSalary)}`);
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
        // 保留已输入的昵称，避免重新渲染时被重置
        {
          const input = $('#nameInput');
          if (input) {
            ui.name = input.value;
            try { localStorage.setItem('richName', ui.name); } catch (err) { /* ignore */ }
          }
        }
        ui.char = target.dataset.char;
        renderLobby();
        break;
      case 'copyInvite': {
        const url = target.dataset.url || '';
        if (!url) break;
        copyText(url).then((ok) => {
          if (!ok) { toast('复制失败，请长按地址手动复制', true); return; }
          toast('📋 已复制好友加入地址：' + url);
          const btn = target.classList.contains('invite-copy') ? target : null;
          if (btn) {
            const old = btn.textContent;
            btn.textContent = '已复制 ✓';
            setTimeout(() => { if (btn.isConnected) btn.textContent = old; }, 1800);
          }
        });
        break;
      }
      case 'join': {
        const input = $('#nameInput');
        ui.name = input ? input.value.trim() : ui.name;
        localStorage.setItem('richName', ui.name);
        if (!ui.char) { toast('请先选择一个角色', true); return; }
        socket.emit('join', { name: ui.name, characterId: ui.char }, (result) => {
          if (!result || result.ok === false) { toast((result && result.msg) || '加入失败', true); return; }
          if (result.playerId) myId = result.playerId;
          if (result.token) {
            ui.identity = { token: result.token, playerId: result.playerId || myId };
            saveIdentity(ui.identity);
          }
          render();
        });
        break;
      }
      case 'selectMap':
        act('setMap', target.dataset.map);
        break;
      case 'selectWin':
        act('setWinMoney', Number(target.dataset.amount));
        break;
      case 'selectDice':
        act('setDiceCount', Number(target.dataset.count));
        break;
      case 'selectStartMoney':
        act('setStartMoney', Number(target.dataset.amount));
        break;
      case 'setStartMoneyCustom': {
        const input = $('#startMoneyInput');
        const R = rules();
        const raw = input ? input.value.trim() : '';
        const val = Math.floor(Number(raw));
        if (!raw || !Number.isFinite(val) || raw !== String(val)) {
          toast('请输入整数金额', true);
          return;
        }
        if (val < R.minStartMoney || val > R.maxStartMoney) {
          toast(`初始资金需在 ${money(R.minStartMoney)} ~ ${money(R.maxStartMoney)} 之间`, true);
          return;
        }
        act('setStartMoney', val);
        break;
      }
      case 'selectStartSalary':
        act('setStartSalary', Number(target.dataset.amount));
        break;
      case 'setStartSalaryCustom': {
        const input = $('#startSalaryInput');
        const R = rules();
        const raw = input ? input.value.trim() : '';
        const val = Math.floor(Number(raw));
        if (!raw || !Number.isFinite(val) || raw !== String(val)) {
          toast('请输入整数金额', true);
          return;
        }
        if (val < R.minStartSalary || val > R.maxStartSalary) {
          toast(`经过起点工资需在 ${money(R.minStartSalary)} ~ ${money(R.maxStartSalary)} 之间`, true);
          return;
        }
        act('setStartSalary', val);
        break;
      }
      case 'setWinCustom': {
        const input = $('#winCustomInput');
        const R = rules();
        const raw = input ? input.value.trim() : '';
        const val = Math.floor(Number(raw));
        if (!raw || !Number.isFinite(val) || val < R.minWinMoney) {
          toast(`自定义目标资金不能低于 ${money(R.minWinMoney)}`, true);
          return;
        }
        if (val > R.maxWinMoney) {
          toast(`自定义目标资金不能超过 ${money(R.maxWinMoney)}`, true);
          return;
        }
        act('setWinMoney', val);
        break;
      }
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
      case 'buildOn':
        act('decideBuild', true);
        break;
      case 'skipBuild':
        act('decideBuild', false);
        break;
      case 'closeModal':
        ui.modal = null;
        flushDeferredModals();
        break;
      case 'closeNotice':
        dismissNotice(target.closest('.float-notice'));
        break;
      case 'inspectTile': {
        const idx = Number(target.dataset.index);
        if (ui.tileInfo && ui.tileInfo.index === idx) closeTileInfo();
        else openTileInfo(idx);
        break;
      }
      case 'closeTileInfo':
        closeTileInfo();
        break;
      case 'toggleMusic': {
        const ga = window.GameAudio;
        const on = ga ? ga.toggleMusic() : true;
        renderAudioButtons();
        toast(on ? '🎵 背景音乐已开启' : '🔇 背景音乐已关闭');
        break;
      }
      case 'toggleSfx': {
        const ga = window.GameAudio;
        const on = ga ? ga.toggleSfx() : true;
        renderAudioButtons();
        if (on && ga) ga.sfx('yes');
        toast(on ? '🔊 音效已开启' : '🔇 音效已关闭');
        break;
      }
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
        if (panel === 'shop' && !canShopNow()) {
          toast('🛒 只有停在商店格时才能打开商店', true);
          break;
        }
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
        if (item && item.id === 'remoteDice') {
          if (state.phase !== 'roll') {
            toast('🎲 遥控骰子要在掷骰前使用', true);
            break;
          }
          ui.modal = { kind: 'dicePick', itemId: item.id };
          renderModal();
        } else if (item && item.id === 'robot' && state.phase !== 'roll') {
          toast('🤖 机器娃娃要在掷骰前使用', true);
        } else if (item && item.target) {
          ui.modal = { kind: 'target', itemId: item.id };
          renderModal();
        } else {
          act('useItem', { itemId: target.dataset.item });
        }
        break;
      }
      case 'pickDice':
        ui.modal = null;
        act('useItem', { itemId: 'remoteDice', steps: Number(target.dataset.step) });
        break;
      case 'dismount':
        act('dismount');
        break;
      case 'targetPlayer':
        ui.modal = null;
        act('useItem', { itemId: target.dataset.item, targetId: target.dataset.target });
        break;
      default:
        break;
    }
  });

  // 点击地块详情外部区域或按 Esc 关闭
  document.addEventListener('click', (ev) => {
    if (!ui.tileInfo) return;
    if (ev.target.closest('#tileInfoCard') || ev.target.closest('[data-action="inspectTile"]')) return;
    closeTileInfo();
  });
  // 昵称输入实时同步到 ui.name，避免重新渲染或切换角色时丢失
  document.addEventListener('input', (ev) => {
    if (ev.target && ev.target.id === 'nameInput') {
      ui.name = ev.target.value;
    }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && ui.tileInfo) closeTileInfo();
  });
  window.addEventListener('resize', () => {
    if (ui.tileInfo) positionTileInfo();
  });

  $('#chatForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const input = $('#chatInput');
    if (!input || !input.value.trim()) return;
    socket.emit('chat', input.value.trim());
    input.value = '';
  });

  // 首次进房 / 刷新后：若本地保存了身份凭证，自动向服务端恢复原角色
  function tryResume(done) {
    const identity = ui.identity;
    if (!identity || !identity.token) {
      ui.resuming = false;
      if (done) done();
      return;
    }
    ui.resuming = true;
    socket.emit('resume', { token: identity.token }, (result) => {
      ui.resuming = false;
      if (result && result.ok && result.playerId) {
        myId = result.playerId;
        if (ui.identity) {
          ui.identity.playerId = result.playerId;
          saveIdentity(ui.identity);
        }
        const me = state ? state.players.find((p) => p.id === myId) : null;
        if (me) ui.name = me.name;
      } else {
        myId = null;
        ui.identity = null;
        clearIdentity();
        if (result && result.msg && state && state.phase !== 'lobby') toast(result.msg, true);
      }
      if (done) done();
    });
  }

  if (ui.identity) ui.resuming = true;

  socket.on('connect', () => {
    $('#conn').textContent = '● 已连接';
    $('#conn').classList.remove('off');
    tryResume(render);
  });

  socket.on('disconnect', () => {
    $('#conn').textContent = '● 连接断开';
    $('#conn').classList.add('off');
  });

  socket.on('state', (next) => {
    // 浏览器缓存了旧版客户端时，用资源版本号强制刷新一次拿到新脚本
    const serverVer = next && next.config && next.config.assetVersion;
    if (serverVer && serverVer !== CLIENT_VERSION) {
      try {
        const key = 'richReloadVer';
        if (sessionStorage.getItem(key) !== serverVer) {
          sessionStorage.setItem(key, serverVer);
          location.reload();
          return;
        }
      } catch (err) { /* 忽略隐私模式下的存储错误 */ }
    }
    state = next;
    processEvents(next);
    // 身份恢复中先不渲染，避免已入房的玩家刷新时闪一下「加入房间」表单
    if (!ui.resuming) render();
  });

  socket.on('toast', (msg) => toast(msg, true));

  // 服务器上报的局域网地址：到达后刷新大厅里的「好友加入地址」
  socket.on('netInfo', (info) => {
    if (!info || typeof info !== 'object') return;
    ui.netInfo = {
      port: Number(info.port) || 3000,
      addresses: Array.isArray(info.addresses) ? info.addresses.filter((ip) => typeof ip === 'string' && ip) : [],
    };
    if (state && state.phase === 'lobby') renderLobby();
  });

  renderAudioButtons();
})();
