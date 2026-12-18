// 大富翁·局域网 —— 服务端权威游戏引擎
// 所有状态与判定都在服务端完成，客户端只负责展示与发出操作指令。

const crypto = require('crypto');
const {
  START_MONEY, START_TICKETS, START_SALARY, MAX_TURNS, MAX_HOUSE, HOUSE_COST_RATE, RENT_RATES,
  MIN_WIN_MONEY, MAX_WIN_MONEY, WIN_CONDITIONS, DICE_OPTIONS, DEFAULT_DICE,
  MIN_START_MONEY, MAX_START_MONEY, MIN_START_SALARY, MAX_START_SALARY,
  RICH_START_BONUS, START_SALARY_BONUS,
  CHARACTERS, TILES, GROUP_TILES, FATE_CARDS, NEWS_CARDS, ITEMS, CLIENT_CONFIG,
  MAPS, MAP_LIST, DEFAULT_MAP, getMap,
} = require('./config');

const clone = (obj) => JSON.parse(JSON.stringify(obj));
const randInt = (n) => Math.floor(Math.random() * n);
const pick = (arr) => arr[randInt(arr.length)];
const fmt = (n) => Number(n).toLocaleString('zh-CN');
// 每格动态状态：地主、建筑等级、路障、地雷、定时炸弹、当前地价（新闻事件会改变地价）
const makeTileStates = (tiles) => tiles.map((t) => ({
  ownerId: null, level: 0, blockade: null, mine: null, timebomb: null, price: t.price || 0,
}));
const ROBOT_STEPS = 9;           // 机器娃娃前进格数（原版 05 §3.1）
const BOMB_STEPS = 38;           // 定时炸弹倒计时步数（原版 0x26）
const MINE_HOSPITAL_DAYS = 3;    // 地雷爆炸住院天数（原版 05 §3.3）
const BOMB_HOSPITAL_DAYS = 5;    // 定时炸弹爆炸住院天数（原版 05 §3.4）
// 断线后保留角色的时长：默认 5 分钟内重进可继续扮演（可用环境变量 RECONNECT_GRACE_MS 覆盖，便于测试）
const RECONNECT_GRACE_MS = Number(process.env.RECONNECT_GRACE_MS) > 0
  ? Number(process.env.RECONNECT_GRACE_MS)
  : 5 * 60 * 1000;

class Game {
  constructor(io) {
    this.io = io;
    this.hostId = null;
    // 玩家身份：socket ↔ 稳定玩家 ID ↔ 重连凭证（刷新/短时断线后按凭证恢复原角色）
    this.socketToPlayer = new Map();
    this.tokenToPlayer = new Map();
    this.playerToToken = new Map();
    this.disconnectTimers = new Map();
    this.nextPlayerNum = 1;
    this.reconnectGraceMs = RECONNECT_GRACE_MS;
    this.state = this.freshState();
  }

  freshState() {
    return {
      phase: 'lobby',            // lobby | roll | decision | end | over
      mapId: DEFAULT_MAP,        // 当前地图（大厅内房主可切换）
      winMoney: 0,               // 胜利条件：资金率先达到该数值即获胜；0 = 标准模式（大厅内房主可设置）
      diceCount: DEFAULT_DICE,   // 每回合骰子数量 1~3（大厅内房主可设置）
      startMoney: START_MONEY,   // 初始资金（大厅内房主可设置）
      startSalary: START_SALARY, // 经过起点工资（大厅内房主可设置）
      players: [],
      tileState: makeTileStates(getMap(DEFAULT_MAP).tiles),
      currentIndex: 0,
      turn: 0,
      pending: null,
      lastEvent: null,
      events: [],
      eventSeq: 0,
      log: [],
      winner: null,
    };
  }

  // ---------- 基础工具 ----------
  tiles() { return getMap(this.state.mapId).tiles; }
  groupTiles() { return getMap(this.state.mapId).groupTiles; }
  n() { return this.tiles().length; }
  // 按类型查找当前地图上的特殊格（监狱 / 医院等），不同地图位置可以不同
  specialTileIndex(type) {
    const idx = this.tiles().findIndex((t) => t.type === type);
    return idx >= 0 ? idx : 0;
  }

  serialize() {
    return {
      ...clone(this.state),
      hostId: this.hostId,
      tiles: this.tiles().map((t, i) => (t.price
        ? { ...t, price: this.state.tileState[i].price || t.price }
        : t)),
      map: { id: this.state.mapId, name: getMap(this.state.mapId).name },
      config: CLIENT_CONFIG,
    };
  }

  broadcast() {
    this.io.emit('state', this.serialize());
  }

  log(text, type = 'system') {
    const entry = { text, type, at: Date.now() };
    this.state.log.unshift(entry);
    if (this.state.log.length > 80) this.state.log.length = 80;
  }

  emitEvent(type, data = {}) {
    this.state.eventSeq += 1;
    const event = { type, ...data, seq: this.state.eventSeq };
    this.state.lastEvent = event;
    this.state.events.push(event);
    if (this.state.events.length > 40) this.state.events.shift();
  }

  getPlayer(id) {
    return this.state.players.find((p) => p.id === id);
  }

  getCurrent() {
    return this.state.players[this.state.currentIndex];
  }

  activePlayers() {
    return this.state.players.filter((p) => !p.bankrupt);
  }

  assertTurn(playerId, phases) {
    const p = this.getPlayer(playerId);
    if (!p || p.bankrupt) return null;
    if (this.getCurrent() !== p) return null;
    if (phases && !phases.includes(this.state.phase)) return null;
    return p;
  }

  salaryFor(player) {
    const base = Number.isFinite(Number(this.state.startSalary)) ? Number(this.state.startSalary) : START_SALARY;
    return base + (player.skill === 'startBonus' ? START_SALARY_BONUS : 0);
  }

  // 玩家初始资金（含钱夫人技能加成）
  initialMoneyFor(skill) {
    const base = Number.isFinite(Number(this.state.startMoney)) ? Number(this.state.startMoney) : START_MONEY;
    return base + (skill === 'richStart' ? RICH_START_BONUS : 0);
  }

  transfer(from, to, amount) {
    from.money -= amount;
    if (to) to.money += amount;
  }

  // ---------- 房间管理 ----------
  // 大厅内由房主切换地图；切换后重置棋盘归属
  setMap(mapId, hostId) {
    if (this.state.phase !== 'lobby') return { ok: false, msg: '游戏开始后不能更换地图' };
    if (hostId !== this.hostId) return { ok: false, msg: '只有房主可以更换地图' };
    if (!MAPS[mapId]) return { ok: false, msg: '地图不存在' };
    if (this.state.mapId === mapId) return { ok: true };

    this.state.mapId = mapId;
    this.state.tileState = makeTileStates(this.tiles());
    this.log(`房主将地图切换为「${getMap(mapId).name}」`, 'system');
    this.emitEvent('mapChange', { mapId });
    this.broadcast();
    return { ok: true };
  }

  // 大厅内由房主设置胜利条件：0 = 标准模式；或资金率先达到指定金额即获胜
  setWinMoney(amount, hostId) {
    if (this.state.phase !== 'lobby') return { ok: false, msg: '游戏开始后不能修改胜利条件' };
    if (hostId !== this.hostId) return { ok: false, msg: '只有房主可以设置胜利条件' };
    const raw = amount === null || amount === undefined || amount === '' ? 0 : Number(amount);
    const value = Math.floor(raw);
    if (!Number.isFinite(raw) || raw !== value) return { ok: false, msg: '金额格式不正确' };
    if (value !== 0 && (value < MIN_WIN_MONEY || value > MAX_WIN_MONEY)) {
      return { ok: false, msg: `目标资金需在 ¥${fmt(MIN_WIN_MONEY)} ~ ¥${fmt(MAX_WIN_MONEY)} 之间` };
    }
    const maxStart = this.initialMoneyFor('richStart');
    if (value > 0 && value <= maxStart) {
      return { ok: false, msg: `目标资金需高于最高初始资金 ¥${fmt(maxStart)}（含钱夫人加成）` };
    }
    if (this.state.winMoney === value) return { ok: true };

    this.state.winMoney = value;
    this.log(
      value > 0
        ? `房主设置胜利条件：资金率先达到 ¥${fmt(value)} 即获胜`
        : '房主设置胜利条件：标准模式（淘汰对手或回合上限结算）',
      'system',
    );
    this.emitEvent('winRule', { winMoney: value });
    this.broadcast();
    return { ok: true };
  }

  // 大厅内由房主设置每回合骰子数量（1 / 2 / 3 颗）
  setDiceCount(count, hostId) {
    if (this.state.phase !== 'lobby') return { ok: false, msg: '游戏开始后不能修改骰子数量' };
    if (hostId !== this.hostId) return { ok: false, msg: '只有房主可以设置骰子数量' };
    const raw = Number(count);
    if (!DICE_OPTIONS.includes(raw)) return { ok: false, msg: '骰子数量只能设置为 1、2 或 3 颗' };
    if (this.state.diceCount === raw) return { ok: true };

    this.state.diceCount = raw;
    this.log(`房主设置骰子数量：每回合掷 ${raw} 颗骰子`, 'system');
    this.emitEvent('diceRule', { diceCount: raw });
    this.broadcast();
    return { ok: true };
  }

  // 大厅内由房主设置初始资金
  setStartMoney(amount, hostId) {
    if (this.state.phase !== 'lobby') return { ok: false, msg: '游戏开始后不能修改初始资金' };
    if (hostId !== this.hostId) return { ok: false, msg: '只有房主可以设置初始资金' };
    const raw = Number(amount);
    const value = Math.floor(raw);
    if (amount === '' || amount === null || amount === undefined || !Number.isFinite(raw) || raw !== value) {
      return { ok: false, msg: '金额格式不正确' };
    }
    if (value < MIN_START_MONEY || value > MAX_START_MONEY) {
      return { ok: false, msg: `初始资金需在 ¥${fmt(MIN_START_MONEY)} ~ ¥${fmt(MAX_START_MONEY)} 之间` };
    }
    if (this.state.winMoney > 0 && value + RICH_START_BONUS >= this.state.winMoney) {
      return { ok: false, msg: `初始资金（含角色加成最高 ¥${fmt(value + RICH_START_BONUS)}）需低于胜利目标 ¥${fmt(this.state.winMoney)}` };
    }
    if (this.state.startMoney === value) return { ok: true };

    this.state.startMoney = value;
    this.state.players.forEach((p) => { p.money = this.initialMoneyFor(p.skill); });
    this.log(`房主设置初始资金：每位玩家 ¥${fmt(value)}（钱夫人额外 +¥${fmt(RICH_START_BONUS)}）`, 'system');
    this.emitEvent('startMoneyRule', { startMoney: value });
    this.broadcast();
    return { ok: true };
  }

  // 大厅内由房主设置经过起点的工资
  setStartSalary(amount, hostId) {
    if (this.state.phase !== 'lobby') return { ok: false, msg: '游戏开始后不能修改经过起点工资' };
    if (hostId !== this.hostId) return { ok: false, msg: '只有房主可以设置经过起点工资' };
    const raw = Number(amount);
    const value = Math.floor(raw);
    if (amount === '' || amount === null || amount === undefined || !Number.isFinite(raw) || raw !== value) {
      return { ok: false, msg: '金额格式不正确' };
    }
    if (value < MIN_START_SALARY || value > MAX_START_SALARY) {
      return { ok: false, msg: `经过起点工资需在 ¥${fmt(MIN_START_SALARY)} ~ ¥${fmt(MAX_START_SALARY)} 之间` };
    }
    if (this.state.startSalary === value) return { ok: true };

    this.state.startSalary = value;
    this.log(
      value > 0
        ? `房主设置经过起点工资：每次 ¥${fmt(value)}（阿土伯额外 +¥${fmt(START_SALARY_BONUS)}）`
        : '房主设置经过起点工资：¥0（经过起点不再发工资）',
      'system',
    );
    this.emitEvent('startSalaryRule', { startSalary: value });
    this.broadcast();
    return { ok: true };
  }

  newPlayerId() {
    let id;
    do {
      id = 'p' + (this.nextPlayerNum++);
    } while (this.getPlayer(id));
    return id;
  }

  // 按角色/昵称生成玩家记录（不改动状态，调用方负责 push 或保留原 ID 时复用）
  makePlayer(id, rawName, characterId) {
    const used = this.state.players.map((p) => p.characterId);
    let character = CHARACTERS.find((c) => c.id === characterId);
    if (!character || used.includes(character.id)) {
      character = CHARACTERS.find((c) => !used.includes(c.id)) || CHARACTERS[0];
    }
    const cleanName = String(rawName || '').trim().slice(0, 12) || `玩家${this.state.players.length + 1}`;
    return {
      id,
      name: cleanName,
      characterId: character.id,
      avatar: character.emoji,
      avatarUrl: character.avatar || null,
      color: character.color,
      skill: character.skill,
      skillDesc: character.desc,
      money: this.initialMoneyFor(character.skill),
      tickets: START_TICKETS,
      position: 0,
      items: [],
      vehicle: null,       // 乘坐的载具：null | 'bike'（机车，2 颗骰）| 'car'（汽车，3 颗骰）
      bomb: null,          // 身上的定时炸弹：null | { steps, ownerId }
      jailTurns: 0,
      statusLabel: '',
      skipTurns: 0,
      bankrupt: false,
      online: true,
    };
  }

  addPlayer(socketId, name, characterId) {
    if (this.state.phase !== 'lobby') return { ok: false, msg: '游戏已经开始，无法加入' };
    const existingId = this.socketToPlayer.get(socketId);
    if (existingId && this.getPlayer(existingId)) {
      return { ok: true, msg: '你已在房间中', playerId: existingId, token: this.playerToToken.get(existingId) || null };
    }
    if (this.state.players.length >= 6) return { ok: false, msg: '房间已满（最多 6 人）' };

    const id = this.newPlayerId();
    const token = crypto.randomBytes(18).toString('hex');
    const player = this.makePlayer(id, name, characterId);

    this.state.players.push(player);
    this.socketToPlayer.set(socketId, id);
    this.tokenToPlayer.set(token, id);
    this.playerToToken.set(id, token);
    if (!this.hostId) this.hostId = id;
    const character = CHARACTERS.find((c) => c.id === player.characterId);
    this.log(`${player.name}（${character ? character.name : player.characterId}）加入了房间`, 'join');
    this.broadcast();
    return { ok: true, playerId: id, token };
  }

  playerIdForSocket(socketId) {
    const playerId = this.socketToPlayer.get(socketId);
    return playerId && this.getPlayer(playerId) ? playerId : null;
  }

  // 断线：先保留角色 5 分钟（标记离线，不破产/不移除；刷新页面或短时断网后可按凭证恢复）
  disconnectPlayer(socketId) {
    const playerId = this.socketToPlayer.get(socketId);
    if (!playerId) return;
    this.socketToPlayer.delete(socketId);
    const player = this.getPlayer(playerId);
    if (!player) return;

    // 同一玩家还有其它在线连接（多标签页）时不算离线
    let stillConnected = false;
    this.socketToPlayer.forEach((pid) => { if (pid === playerId) stillConnected = true; });
    if (stillConnected) return;

    if (player.online) {
      player.online = false;
      this.broadcast();
    }
    const prev = this.disconnectTimers.get(playerId);
    if (prev) clearTimeout(prev);
    const ms = Math.max(0, Number(this.reconnectGraceMs) || 0);
    const timer = setTimeout(() => this.expirePlayer(playerId), ms);
    if (timer.unref) timer.unref();
    this.disconnectTimers.set(playerId, timer);
  }

  // 宽限期（5 分钟）到：按真正离开处理（大厅移除 / 对局破产出局）
  expirePlayer(playerId) {
    this.disconnectTimers.delete(playerId);
    const player = this.getPlayer(playerId);
    if (!player || player.online) return;
    this.log(`${player.name} 断线超过 ${Math.max(1, Math.round((Number(this.reconnectGraceMs) || 0) / 60000))} 分钟，按离开处理`, 'leave');
    this.removePlayer(playerId);
  }

  // 重进恢复：凭 join 时下发的 token 找回原角色，接管新的 socket 连接
  resumePlayer(socketId, token) {
    const key = String(token || '');
    if (!key) return { ok: false, msg: '缺少身份凭证' };
    const playerId = this.tokenToPlayer.get(key);
    const player = playerId ? this.getPlayer(playerId) : null;
    if (!player) {
      if (playerId) {
        this.tokenToPlayer.delete(key);
        this.playerToToken.delete(playerId);
      }
      return { ok: false, msg: '身份已过期，请重新加入房间' };
    }

    const timer = this.disconnectTimers.get(playerId);
    if (timer) {
      clearTimeout(timer);
      this.disconnectTimers.delete(playerId);
    }
    // 刷新 / 重新打开页面时，旧连接作废，由新连接接管
    this.socketToPlayer.forEach((pid, sid) => {
      if (pid === playerId && sid !== socketId) this.socketToPlayer.delete(sid);
    });
    this.socketToPlayer.set(socketId, playerId);
    if (!player.online) player.online = true;
    this.broadcast();
    return { ok: true, playerId, token: key };
  }

  removePlayer(id) {
    const player = this.getPlayer(id);
    if (!player) return;
    player.online = false;
    // 清理该玩家的身份凭证与离线计时器，之后需重新加入
    const timer = this.disconnectTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      this.disconnectTimers.delete(id);
    }
    const token = this.playerToToken.get(id);
    if (token) {
      this.tokenToPlayer.delete(token);
      this.playerToToken.delete(id);
    }
    this.socketToPlayer.forEach((pid, sid) => {
      if (pid === id) this.socketToPlayer.delete(sid);
    });

    if (this.state.phase === 'lobby') {
      this.state.players = this.state.players.filter((p) => p.id !== id);
      if (this.hostId === id) this.hostId = this.state.players[0] ? this.state.players[0].id : null;
      this.log(`${player.name} 离开了房间`, 'leave');
      this.broadcast();
      return;
    }

    this.declareBankrupt(player, true);
    this.log(`${player.name} 离开了游戏`, 'leave');

    // 所有玩家都断线（例如全员关闭页面超过宽限期）：自动回到大厅并清掉旧玩家，方便重新开始
    const online = this.state.players.filter((p) => p.online);
    if (online.length === 0) {
      this.resetToLobby(false);
      this.log('所有玩家已离开，房间已自动重置为大厅。', 'system');
      this.broadcast();
      return;
    }

    // 离开的玩家如果有待处理的购买/建造决策，清掉，避免卡在该阶段
    if (this.state.pending && this.state.pending.playerId === id) this.state.pending = null;
    // 房主离开时，把房主转给仍在线的玩家
    if (this.hostId === id) this.hostId = online[0].id;
    this.checkWin();
    // 离开的是当前行动玩家且游戏未结束：直接轮到下一位
    const cur = this.getCurrent();
    if (this.state.phase !== 'over' && (!cur || cur.bankrupt)) {
      this.advance();
      return;
    }
    this.broadcast();
  }

  // 重置回大厅：keepPlayers=true 时保留当前玩家（再来一局），false 时清空
  // 保留玩家时沿用原玩家 ID / 重连凭证 / 离线状态与计时器，刷新后仍可继续扮演原角色
  resetToLobby(keepPlayers) {
    const keepMapId = this.state.mapId;
    const keepWinMoney = this.state.winMoney;
    const keepDiceCount = this.state.diceCount;
    const keepStartMoney = this.state.startMoney;
    const keepStartSalary = this.state.startSalary;
    const keepHostId = keepPlayers && this.getPlayer(this.hostId) ? this.hostId : null;
    const preserved = keepPlayers
      ? this.state.players.map((p) => ({ id: p.id, name: p.name, characterId: p.characterId, online: p.online !== false }))
      : [];
    if (!keepPlayers) {
      this.disconnectTimers.forEach((t) => clearTimeout(t));
      this.disconnectTimers.clear();
      this.socketToPlayer.clear();
      this.tokenToPlayer.clear();
      this.playerToToken.clear();
    }
    this.hostId = keepHostId;
    this.state = this.freshState();
    if (MAPS[keepMapId]) {
      this.state.mapId = keepMapId;
      this.state.tileState = makeTileStates(this.tiles());
    }
    this.state.winMoney = keepWinMoney;
    this.state.diceCount = DICE_OPTIONS.includes(keepDiceCount) ? keepDiceCount : DEFAULT_DICE;
    this.state.startMoney = (Number.isFinite(keepStartMoney) && keepStartMoney >= MIN_START_MONEY && keepStartMoney <= MAX_START_MONEY)
      ? keepStartMoney : START_MONEY;
    this.state.startSalary = (Number.isFinite(keepStartSalary) && keepStartSalary >= MIN_START_SALARY && keepStartSalary <= MAX_START_SALARY)
      ? keepStartSalary : START_SALARY;
    if (this.state.winMoney > 0 && this.state.winMoney <= this.initialMoneyFor('richStart')) this.state.winMoney = 0;
    preserved.forEach((item) => {
      const player = this.makePlayer(item.id, item.name, item.characterId);
      player.online = item.online;
      this.state.players.push(player);
    });
    if (keepPlayers && !this.hostId) this.hostId = this.state.players[0] ? this.state.players[0].id : null;
  }

  startGame(hostId) {
    if (this.state.phase !== 'lobby') return { ok: false, msg: '游戏已开始' };
    if (hostId !== this.hostId) return { ok: false, msg: '只有房主可以开始游戏' };
    if (this.state.players.length < 2) return { ok: false, msg: '至少需要 2 名玩家' };

    this.state.players.forEach((p) => {
      p.position = 0;
      p.money = this.initialMoneyFor(p.skill);
      p.tickets = START_TICKETS;
      p.vehicle = null;
      p.bomb = null;
    });
    this.state.phase = 'roll';
    this.state.currentIndex = 0;
    this.state.turn = 1;
    this.state.pending = null;
    this.initDecks();
    this.log('🎲 游戏开始！由房主先掷骰子。', 'system');
    this.log(
      `本局设置：初始资金 ¥${fmt(this.state.startMoney)} · 经过起点工资 ¥${fmt(this.state.startSalary)} · 每回合 ${this.state.diceCount} 颗骰子`
      + (this.state.winMoney > 0 ? ` · 目标 ¥${fmt(this.state.winMoney)}` : ' · 标准模式'),
      'system',
    );
    this.emitEvent('gameStart', {});
    this.broadcast();
    return { ok: true };
  }

  // ---------- 破产 / 胜利 ----------
  declareBankrupt(player, silent = false) {
    if (player.bankrupt) return;
    player.bankrupt = true;
    player.money = 0;
    player.items = [];
    player.vehicle = null;
    player.bomb = null;
    // 土地收归银行，自己布置的地雷 / 定时炸弹一并清除
    this.state.tileState.forEach((st) => {
      if (st.ownerId === player.id) {
        st.ownerId = null;
        st.level = 0;
      }
      if (st.blockade && st.blockade.ownerId === player.id) st.blockade = null;
      if (st.mine && st.mine.ownerId === player.id) st.mine = null;
      if (st.timebomb && st.timebomb.ownerId === player.id) st.timebomb = null;
    });
    this.log(`${player.name} 破产出局了！名下土地已收归银行。`, 'danger');
    if (!silent) this.emitEvent('bankrupt', { playerId: player.id });
  }

  checkBankrupt(player) {
    if (player && !player.bankrupt && player.money < 0) this.declareBankrupt(player);
  }

  // 当前玩家每回合骰子数：载具优先（机车 2 颗 / 汽车 3 颗，原版 05 §3.5），否则用房间设置
  diceCountFor(player) {
    if (player && player.vehicle === 'car') return 3;
    if (player && player.vehicle === 'bike') return 2;
    return DICE_OPTIONS.includes(this.state.diceCount) ? this.state.diceCount : DEFAULT_DICE;
  }

  // 毁车：入狱、住院、被炸时载具直接损毁（不返还背包，原版 05 §3.3~§3.6）
  destroyVehicle(player) {
    if (!player || !player.vehicle) return;
    const name = player.vehicle === 'car' ? '汽车' : '机车';
    player.vehicle = null;
    this.log(`${player.name} 的${name}被毁了！`, 'danger');
  }

  finishWin(winnerId, reason, logText) {
    this.state.phase = 'over';
    this.state.winner = winnerId;
    this.state.pending = null;
    if (logText) this.log(logText, 'win');
    this.emitEvent('win', { playerId: winnerId, reason, amount: this.state.winMoney });
  }

  checkWin() {
    if (this.state.phase === 'over' || this.state.phase === 'lobby') return;
    const alive = this.activePlayers();
    if (!alive.length) return;
    if (alive.length === 1) {
      const last = alive[0];
      this.finishWin(last.id, 'last', `🏆 ${last.name} 成为最终赢家！`);
      return;
    }
    // 资金胜利：任意玩家资金率先达到目标金额即获胜（多人同时达标时取资金最高者）
    const target = this.state.winMoney;
    if (target > 0) {
      const reached = alive.filter((p) => p.money >= target);
      if (reached.length) {
        const winner = reached.sort((a, b) =>
          (b.money - a.money) || (this.netWorth(b) - this.netWorth(a))
        )[0];
        this.finishWin(winner.id, 'money', `🏆 ${winner.name} 资金率先达到 ¥${fmt(target)}，赢得胜利！`);
      }
    }
  }

  endByTurnLimit() {
    const alive = this.activePlayers();
    const ranked = [...alive].sort((a, b) => this.netWorth(b) - this.netWorth(a));
    this.state.phase = 'over';
    this.state.winner = ranked[0] ? ranked[0].id : null;
    this.state.pending = null;
    this.log(`⏰ 回合上限到达，按总资产结算！`, 'win');
    this.emitEvent('win', { playerId: this.state.winner, reason: 'turns' });
  }

  netWorth(player) {
    let total = player.money;
    this.state.tileState.forEach((st, i) => {
      if (st.ownerId === player.id) {
        const price = st.price || this.tiles()[i].price;
        total += price * (1 + st.level * HOUSE_COST_RATE);
      }
    });
    return total;
  }

  // 当前地价（新闻事件会改变地价，未变化时等于初始地价）
  tilePriceAt(idx) {
    const tile = this.tiles()[idx];
    const st = this.state.tileState[idx];
    return (st && st.price > 0) ? st.price : tile.price;
  }

  propertyIndexes(pred) {
    const tiles = this.tiles();
    const out = [];
    for (let i = 0; i < tiles.length; i++) {
      if (tiles[i].type !== 'property') continue;
      if (!pred || pred(this.state.tileState[i], tiles[i])) out.push(i);
    }
    return out;
  }

  richestPlayer(alive) {
    let best = null;
    (alive || this.activePlayers()).forEach((p) => {
      if (!best || p.money > best.money) best = p;
    });
    return best;
  }

  // ---------- 地产计算 ----------
  ownsFullGroup(player, group) {
    const tiles = this.groupTiles()[group] || [];
    return tiles.length > 0 && tiles.every((i) => this.state.tileState[i].ownerId === player.id);
  }

  calcRent(tile, st, owner) {
    const basePrice = (st && st.price > 0) ? st.price : tile.price;
    let rent = Math.round(basePrice * RENT_RATES[st.level]);
    if (this.ownsFullGroup(owner, tile.group)) rent *= 2;
    if (owner.skill === 'rentBoost') rent = Math.round(rent * 1.3);
    return rent;
  }

  // ---------- 回合流程 ----------
  advance() {
    const guardLimit = this.state.players.length * 20 + 20;
    let guard = 0;
    while (guard++ < guardLimit) {
      this.state.currentIndex = (this.state.currentIndex + 1) % this.state.players.length;
      const p = this.getCurrent();
      if (!p || p.bankrupt) continue;

      let skipped = false;
      if (p.skipTurns > 0) {
        p.skipTurns -= 1;
        this.log(`${p.name} 被乌龟困住，跳过本回合`, 'system');
        skipped = true;
      }
      if (p.jailTurns > 0) {
        p.jailTurns -= 1;
        this.log(`${p.name} 仍在${p.statusLabel || '监狱'}，跳过本回合`, 'system');
        if (p.jailTurns === 0) p.statusLabel = '';
        skipped = true;
      }
      if (!skipped) {
        this.state.turn += 1;
        break;
      }
    }

    if (this.state.turn > MAX_TURNS) {
      this.endByTurnLimit();
      return;
    }
    this.state.phase = 'roll';
    this.state.pending = null;
    this.broadcast();
  }

  // 掷骰前进：forcedSteps 用于遥控骰子（单颗骰，指定 1~6 点）
  rollDice(playerId, forcedSteps) {
    const p = this.assertTurn(playerId, ['roll']);
    if (!p) return { ok: false, msg: '现在不是你的掷骰回合' };

    let dice;
    if (forcedSteps != null) {
      const fixed = Math.floor(Number(forcedSteps));
      if (!(fixed >= 1 && fixed <= 6)) return { ok: false, msg: '遥控骰子只能指定 1~6 点' };
      dice = [fixed];
    } else {
      const count = this.diceCountFor(p);
      dice = [];
      for (let i = 0; i < count; i++) dice.push(randInt(6) + 1);
    }
    const total = dice.reduce((sum, v) => sum + v, 0);
    const bonus = p.skill === 'sprint' ? 1 : 0; // 小丹尼：每次掷骰额外前进 1 格
    const steps = total + bonus;
    const old = p.position;

    // 逐格前进：携带定时炸弹时每走 1 步倒计时 -1；归零爆炸，未归零则传递给经过/停留格上的其他玩家
    const path = [];
    let exploded = false;
    let explosionTile = -1;
    for (let i = 1; i <= steps; i++) {
      const idx = (old + i) % this.n();
      path.push(idx);
      if (!p.bomb) continue;
      p.bomb.steps -= 1;
      if (p.bomb.steps <= 0) {
        exploded = true;
        explosionTile = idx;
        break;
      }
      const other = this.activePlayers().find((o) => o.id !== p.id && o.position === idx && !o.bomb);
      if (other) {
        other.bomb = p.bomb;
        p.bomb = null;
        this.log(`${p.name} 经过 ${other.name}，把定时炸弹传了过去（剩 ${other.bomb.steps} 步）`, 'danger');
        this.emitEvent('bomb', { action: 'pass', fromId: p.id, playerId: other.id, steps: other.bomb.steps, tileIndex: idx });
      }
    }

    const stepsMoved = path.length;
    const newPos = exploded ? explosionTile : (old + steps) % this.n();
    const passed = old + stepsMoved >= this.n();

    let salary = 0;
    if (passed) {
      salary = this.salaryFor(p);
      p.money += salary;
      this.log(`${p.name} 经过起点，获得工资 ¥${fmt(salary)}`, 'money');
    }

    p.position = newPos;
    this.emitEvent('roll', { playerId: p.id, dice, path, from: old, passed, salary, to: newPos });
    this.log(`${p.name} 掷出 ${dice.join(' + ')}${bonus ? ' + 1（技能）' : ''} = ${steps}${exploded ? `（第 ${stepsMoved} 步时炸弹爆炸，停在「${this.tiles()[newPos].name}」）` : ''}，来到「${this.tiles()[newPos].name}」`, 'roll');

    // 先判断工资是否让玩家达标；已分出胜负则不再结算落地格
    this.checkWin();
    if (exploded) {
      if (this.state.phase !== 'over') {
        const tile = this.tiles()[explosionTile];
        const st = this.state.tileState[explosionTile];
        const bombOwner = p.bomb && p.bomb.ownerId ? this.getPlayer(p.bomb.ownerId) : null;
        const days = BOMB_HOSPITAL_DAYS + (bombOwner && bombOwner.skill === 'trapBoost' ? 1 : 0);
        p.bomb = null;
        if (tile.type === 'property' && st.level > 0) {
          st.level -= 1;
          this.log(`💥 爆炸炸毁了「${tile.name}」一层建筑（降为 ${st.level} 级）`, 'danger');
        }
        this.log(`💥 ${p.name} 身上的定时炸弹爆炸了！`, 'danger');
        this.emitEvent('bomb', { action: 'explode', playerId: p.id, ownerId: bombOwner ? bombOwner.id : null, tileIndex: explosionTile, level: st.level, days });
        this.setStatus(p, 'hospital', days, false);
        this.checkBankrupt(p);
        if (this.state.phase !== 'over' && p.jailTurns > 0 && (p.statusLabel === '监狱' || p.statusLabel === '医院')) {
          this.log(`${p.name} ${p.statusLabel === '监狱' ? '入狱' : '住院'}，立即结束回合`, 'system');
          this.advance();
        }
      }
    } else if (this.state.phase !== 'over') {
      this.resolveLanding(p, 0);
      if (this.state.phase !== 'over') {
        // 进入监狱或住院：立即结束本回合，直接轮到下一位玩家
        if (p.jailTurns > 0 && (p.statusLabel === '监狱' || p.statusLabel === '医院')) {
          this.log(`${p.name} ${p.statusLabel === '监狱' ? '入狱' : '住院'}，立即结束回合`, 'system');
          this.advance();
        } else if (this.state.phase === 'roll') {
          this.state.phase = 'end';
        }
      }
    }
    this.broadcast();
    return { ok: true };
  }

  resolveLanding(player, chain) {
    if (player.bankrupt) return;
    const idx = player.position;
    const tile = this.tiles()[idx];
    const st = this.state.tileState[idx];

    // 路障先行结算
    if (st.blockade && st.blockade.ownerId !== player.id) {
      const owner = this.getPlayer(st.blockade.ownerId);
      if (owner && !owner.bankrupt) {
        const amount = st.blockade.amount;
        this.transfer(player, owner, amount);
        this.log(`${player.name} 触发${owner.name}的路障，赔付 ¥${fmt(amount)}`, 'danger');
        this.emitEvent('pay', { fromId: player.id, toId: owner.id, amount, reason: '路障', tileIndex: idx });
        this.checkBankrupt(player);
      }
      st.blockade = null;
    }
    if (player.bankrupt) return;

    // 地雷：停在该格时爆炸 → 毁车、住院 3 回合，不结算该格（原版 05 §3.3）
    if (st.mine) {
      const mineOwner = st.mine.ownerId ? this.getPlayer(st.mine.ownerId) : null;
      st.mine = null;
      const days = MINE_HOSPITAL_DAYS + (mineOwner && mineOwner.skill === 'trapBoost' ? 1 : 0);
      this.log(`${player.name} 踩中${mineOwner ? ' ' + mineOwner.name + ' ' : ''}的地雷，被炸进医院！`, 'danger');
      this.emitEvent('mineHit', { playerId: player.id, ownerId: mineOwner ? mineOwner.id : null, tileIndex: idx, days });
      this.setStatus(player, 'hospital', days, false);
      this.checkBankrupt(player);
      this.checkWin();
      return;
    }
    // 定时炸弹：停在该格且身上还没有炸弹时背走（原版 05 §3.4）
    if (st.timebomb && !player.bomb) {
      const bombOwner = st.timebomb.ownerId ? this.getPlayer(st.timebomb.ownerId) : null;
      st.timebomb = null;
      player.bomb = { steps: BOMB_STEPS, ownerId: bombOwner ? bombOwner.id : null };
      this.log(`${player.name} 捡起${bombOwner ? ' ' + bombOwner.name + ' ' : ''}的定时炸弹，${BOMB_STEPS} 步后爆炸！`, 'danger');
      this.emitEvent('bomb', { action: 'attach', playerId: player.id, ownerId: bombOwner ? bombOwner.id : null, steps: BOMB_STEPS, tileIndex: idx });
    }

    switch (tile.type) {
      case 'property': {
        if (!st.ownerId) {
          const price = Math.round(this.tilePriceAt(idx) * (player.skill === 'landDiscount' ? 0.8 : 1));
          if (player.money < price) {
            // 资金不足时不弹购买决策，直接提示无法购买
            this.log(`${player.name} 看中了「${tile.name}」，售价 ¥${fmt(price)}，但资金不足（现有 ¥${fmt(player.money)}），无法购买`, 'system');
            this.emitEvent('buyDenied', { playerId: player.id, tileIndex: idx, price, money: player.money });
          } else {
            this.state.pending = { type: 'buy', playerId: player.id, tileIndex: idx, price };
            this.state.phase = 'decision';
            this.emitEvent('promptBuy', { playerId: player.id, tileIndex: idx, price });
            this.log(`${player.name} 看中了「${tile.name}」，售价 ¥${fmt(price)}`, 'system');
          }
        } else if (st.ownerId === player.id) {
          // 踩到自己的土地：询问是否升级（不再要求集齐同色区，每次落地最多升 1 级）
          if (st.level >= MAX_HOUSE) {
            this.log(`${player.name} 回到了自己的「${tile.name}」（已达最高 ${MAX_HOUSE} 级）`, 'system');
          } else {
            const cost = this.buildCostFor(player, idx);
            this.state.pending = { type: 'build', playerId: player.id, tileIndex: idx, level: st.level, cost };
            this.state.phase = 'decision';
            this.emitEvent('promptBuild', { playerId: player.id, tileIndex: idx, level: st.level, cost });
            if (player.money >= cost) {
              this.log(`${player.name} 回到了自己的「${tile.name}」，可花费 ¥${fmt(cost)} 升级到 ${st.level + 1} 级`, 'system');
            } else {
              this.log(`${player.name} 回到了自己的「${tile.name}」，但资金不足（需 ¥${fmt(cost)}）无法升级`, 'system');
            }
          }
        } else {
          const owner = this.getPlayer(st.ownerId);
          if (owner && !owner.bankrupt) {
            const rent = this.calcRent(tile, st, owner);
            this.transfer(player, owner, rent);
            this.log(`${player.name} 向 ${owner.name} 支付「${tile.name}」租金 ¥${fmt(rent)}`, 'danger');
            this.emitEvent('pay', { fromId: player.id, toId: owner.id, amount: rent, reason: '租金', tileIndex: idx });
            this.checkBankrupt(player);
          }
        }
        break;
      }
      case 'fate':
        this.drawFate(player, chain);
        break;
      case 'news':
        this.drawNews(player, chain);
        break;
      case 'shop':
        this.log(`${player.name} 来到商店，可以购买道具卡`, 'system');
        this.emitEvent('shopVisit', { playerId: player.id, tileIndex: idx });
        break;
      case 'jail': {
        const turns = Math.max(1, 3 - (player.skill === 'shortJail' ? 1 : 0));
        player.jailTurns = turns;
        player.statusLabel = '监狱';
        this.destroyVehicle(player);
        this.log(`${player.name} 被关进监狱 ${turns} 回合`, 'danger');
        this.emitEvent('status', { playerId: player.id, label: '监狱', turns });
        break;
      }
      case 'hospital': {
        const turns = Math.max(1, 2 - (player.skill === 'shortJail' ? 1 : 0));
        player.jailTurns = turns;
        player.statusLabel = '医院';
        this.destroyVehicle(player);
        this.log(`${player.name} 住院 ${turns} 回合`, 'danger');
        this.emitEvent('status', { playerId: player.id, label: '医院', turns });
        break;
      }
      case 'tax': {
        // 莎拉公主：停在税金格免缴税金
        if (player.skill === 'taxFree') {
          this.log(`${player.name} 凭公主身份免缴税金`, 'system');
          this.emitEvent('taxFree', { playerId: player.id, amount: tile.amount });
          break;
        }
        player.money -= tile.amount;
        this.log(`${player.name} 缴纳税金 ¥${fmt(tile.amount)}`, 'danger');
        this.emitEvent('pay', { fromId: player.id, toId: null, amount: tile.amount, reason: '税金', tileIndex: idx });
        this.checkBankrupt(player);
        break;
      }
      case 'lottery': {
        // 宫本宝藏：抽奖奖励翻倍
        const mult = player.skill === 'lotteryBoost' ? 2 : 1;
        const prizeMoney = 1000 * mult;
        const prizeTickets = 20 * mult;
        player.tickets += prizeTickets;
        player.money += prizeMoney;
        this.log(`${player.name} 抽中大奖：¥${fmt(prizeMoney)} 和 ${prizeTickets} 点券！`, 'money');
        this.emitEvent('prize', { playerId: player.id, money: prizeMoney, tickets: prizeTickets });
        break;
      }
      case 'start':
      case 'free':
        this.log(`${player.name} 在「${tile.name}」稍作休息`, 'system');
        break;
      default:
        break;
    }
    // 落地结算后检查胜负：租金/抽奖等收入可能让某位玩家达到资金目标，破产也可能只剩一人
    this.checkWin();
  }

  // ---------- 命运 / 事件 ----------
  // 与大富翁4一致：开局时各洗一次牌堆，之后按固定顺序循环抽取；不满足条件的牌跳过并消耗。
  initDecks() {
    const shuffle = (arr) => {
      const a = [...arr];
      for (let i = a.length - 1; i > 0; i--) {
        const j = randInt(i + 1);
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };
    this.decks = {
      fate: { order: shuffle(FATE_CARDS.map((_, i) => i)), ptr: 0 },
      news: { order: shuffle(NEWS_CARDS.map((_, i) => i)), ptr: 0 },
    };
  }

  isEligible(effect, player) {
    const req = effect && effect.requires;
    if (!req) return true;
    const alive = this.activePlayers();
    switch (req) {
      case 'ownBuilt':
        return this.state.tileState.some((st) => st.ownerId === player.id && st.level > 0);
      case 'ownEmpty':
        return this.state.tileState.some((st) => st.ownerId === player.id && st.level === 0);
      case 'hasItems':
        return player.items.length > 0;
      case 'anyJailed':
        return alive.some((p) => p.jailTurns > 0 && p.statusLabel === '监狱');
      case 'anyHospitalized':
        return alive.some((p) => p.jailTurns > 0 && p.statusLabel === '医院');
      case 'anyBuilt':
        return this.state.tileState.some((st) => st.level > 0);
      case 'anyOwned':
        return this.state.tileState.some((st) => st.ownerId);
      case 'anyUnowned':
        return this.tiles().some((t, i) => t.type === 'property' && !this.state.tileState[i].ownerId);
      case 'anySkipped':
        return alive.some((p) => p.skipTurns > 0);
      default:
        return true;
    }
  }

  drawFromDeck(kind, player) {
    if (!this.decks) this.initDecks();
    const cards = kind === 'fate' ? FATE_CARDS : NEWS_CARDS;
    const deck = this.decks[kind];
    for (let i = 0; i < cards.length; i++) {
      const idx = deck.order[deck.ptr];
      deck.ptr = (deck.ptr + 1) % deck.order.length;
      const card = cards[idx];
      if (this.isEligible(card.effect, player)) return card;
    }
    return null;
  }

  drawFate(player, chain) {
    const card = this.drawFromDeck('fate', player);
    if (!card) return;
    this.log(`${player.name} 抽到命运 · ${card.title}：${card.text}`, 'fate');
    this.emitEvent('card', { kind: 'fate', card, playerId: player.id });
    this.applyEffect(card.effect, player, chain);
  }

  drawNews(player, chain) {
    const card = this.drawFromDeck('news', player);
    if (!card) return;
    this.log(`${player.name} 触发事件 · ${card.title}：${card.text}`, 'news');
    this.emitEvent('card', { kind: 'news', card, playerId: player.id });
    this.applyEffect(card.effect, player, chain);
  }

  // 入狱 / 住院：skip 回合数与状态标签，同时把棋子传送到当前地图的监狱/医院格
  setStatus(player, kind, days, add = false) {
    const label = kind === 'jail' ? '监狱' : '医院';
    const turns = Math.max(1, days - (player.skill === 'shortJail' ? 1 : 0));
    if (add) player.jailTurns = Math.max(0, player.jailTurns) + turns;
    else player.jailTurns = turns;
    player.statusLabel = label;
    if (!add) this.destroyVehicle(player);
    const idx = this.specialTileIndex(kind);
    const prevPos = player.position;
    const moved = prevPos !== idx;
    player.position = idx;
    if (add) {
      this.log(`${player.name} ${label === '监狱' ? '刑期' : '住院时间'}延长 ${turns} 天，共 ${player.jailTurns} 天`, 'danger');
    } else {
      this.log(`${player.name} ${label === '监狱' ? '被关进监狱' : '住院'} ${player.jailTurns} 回合`, 'danger');
    }
    this.emitEvent('status', { playerId: player.id, label, turns: add ? player.jailTurns : turns });
    if (moved) this.emitEvent('move', { playerId: player.id, path: [idx], from: prevPos, to: idx, teleport: true });
  }

  applyEffect(effect, player, chain) {
    if (!effect || player.bankrupt) { this.checkWin(); return; }
    const alive = this.activePlayers();

    switch (effect.type) {
      case 'money': {
        player.money += effect.value;
        if (effect.value !== 0) this.emitEvent('cash', { playerId: player.id, amount: effect.value });
        this.checkBankrupt(player);
        break;
      }

      case 'moneyPercent': {
        const delta = Math.trunc(Math.max(0, player.money) * effect.rate);
        if (delta !== 0) {
          player.money += delta;
          this.log(`${player.name} ${delta > 0 ? '获得' : '损失'} ¥${fmt(Math.abs(delta))}`, delta > 0 ? 'money' : 'danger');
          this.emitEvent('cash', { playerId: player.id, amount: delta });
        }
        this.checkBankrupt(player);
        break;
      }

      case 'tickets':
        player.tickets += effect.value;
        break;

      case 'move': {
        const old = player.position;
        const steps = effect.steps;
        const dir = steps >= 0 ? 1 : -1;
        const count = Math.abs(steps);
        const path = [];
        const nn = this.n();
        for (let i = 1; i <= count; i++) path.push((((old + dir * i) % nn) + nn) % nn);
        const passed = steps > 0 && old + steps >= nn;
        if (passed) {
          const salary = this.salaryFor(player);
          player.money += salary;
          this.log(`${player.name} 经过起点，获得工资 ¥${fmt(salary)}`, 'money');
        }
        player.position = (((old + steps) % nn) + nn) % nn;
        this.emitEvent('move', { playerId: player.id, path, from: old, to: player.position, passed });
        if (chain < 3) this.resolveLanding(player, chain + 1);
        break;
      }

      case 'goto': {
        const prevPos = player.position;
        player.position = effect.index;
        this.emitEvent('move', { playerId: player.id, path: [effect.index], from: prevPos, to: effect.index, teleport: true });
        if (effect.salary) {
          const salary = this.salaryFor(player);
          player.money += salary;
          this.log(`${player.name} 在起点领取工资 ¥${fmt(salary)}`, 'money');
        }
        if (chain < 3 && this.tiles()[effect.index].type !== 'start') this.resolveLanding(player, chain + 1);
        break;
      }

      case 'jail':
      case 'hospital': {
        // 兼容旧版 Node（不使用 ?? 空值合并运算符）：days 优先，其次 turns，默认 2
        const days = effect.days != null ? effect.days : (effect.turns != null ? effect.turns : 2);
        this.setStatus(player, effect.type, days, false);
        break;
      }

      case 'skip':
        player.skipTurns += effect.turns;
        this.log(`${player.name} 暂停 ${effect.turns} 回合`, 'system');
        this.emitEvent('skip', { playerId: player.id, turns: effect.turns });
        break;

      case 'demolishOwn': {
        const candidates = this.propertyIndexes((st) => st.ownerId === player.id && st.level > 0);
        if (candidates.length) {
          const idx = pick(candidates);
          const tile = this.tiles()[idx];
          const st = this.state.tileState[idx];
          const comp = st.level * Math.round(this.tilePriceAt(idx) * HOUSE_COST_RATE);
          st.level = 0;
          player.money += comp;
          this.log(`${player.name} 的「${tile.name}」被强制拆除，获得补偿 ¥${fmt(comp)}`, 'danger');
          if (comp) this.emitEvent('cash', { playerId: player.id, amount: comp });
        }
        break;
      }

      case 'expropriateOwn': {
        const candidates = this.propertyIndexes((st) => st.ownerId === player.id && st.level === 0);
        if (candidates.length) {
          const idx = pick(candidates);
          const tile = this.tiles()[idx];
          const st = this.state.tileState[idx];
          const comp = this.tilePriceAt(idx);
          st.ownerId = null;
          player.money += comp;
          this.log(`${player.name} 的「${tile.name}」被强制征收，获得补偿 ¥${fmt(comp)}`, 'danger');
          this.emitEvent('cash', { playerId: player.id, amount: comp });
        }
        break;
      }

      case 'stealPercent': {
        let total = 0;
        this.activePlayers().forEach((o) => {
          if (o.id === player.id) return;
          const amt = Math.trunc(Math.max(0, o.money) * effect.rate);
          if (amt > 0) { this.transfer(o, player, amt); total += amt; }
        });
        if (total > 0) {
          this.log(`${player.name} 侵入银行电脑，共盗取 ¥${fmt(total)}`, 'danger');
          this.emitEvent('cash', { playerId: player.id, amount: total });
        }
        break;
      }

      case 'birthdayGift': {
        let itemCount = 0;
        let gift = 0;
        this.activePlayers().forEach((o) => {
          if (o.id === player.id) return;
          if (o.items.length) {
            const k = randInt(o.items.length);
            player.items.push(o.items.splice(k, 1)[0]);
            itemCount += 1;
          } else {
            const amt = Math.min(effect.fallbackMoney, Math.max(0, o.money));
            if (amt > 0) { this.transfer(o, player, amt); gift += amt; }
          }
        });
        this.log(`${player.name} 过生日，收到 ${itemCount} 个道具${gift ? ` 与 ¥${fmt(gift)} 红包` : ''}`, 'fate');
        if (gift) this.emitEvent('cash', { playerId: player.id, amount: gift });
        break;
      }

      case 'sellAllItems': {
        if (!player.items.length) break;
        let total = 0;
        player.items.forEach((id) => {
          const item = ITEMS.find((it) => it.id === id);
          total += Math.round((item ? item.cost : 0) * effect.rate);
        });
        player.items = [];
        if (effect.to === 'tickets') {
          player.tickets += total;
          this.log(`${player.name} 变卖全部道具，获得 ${total} 点券`, 'item');
        } else {
          player.money += total;
          this.log(`${player.name} 变卖全部道具，获得 ¥${fmt(total)}`, 'money');
          this.emitEvent('cash', { playerId: player.id, amount: total });
        }
        break;
      }

      case 'loseItem': {
        const n = Math.min(effect.count, player.items.length);
        for (let i = 0; i < n; i++) {
          const k = randInt(player.items.length);
          player.items.splice(k, 1);
        }
        this.log(`${player.name} 失去了 ${n} 个道具`, 'danger');
        break;
      }

      case 'releaseStatus': {
        const label = effect.status === 'jail' ? '监狱' : '医院';
        this.activePlayers().forEach((o) => {
          if (o.jailTurns > 0 && o.statusLabel === label) {
            o.jailTurns = 0;
            o.statusLabel = '';
            this.log(`${o.name} ${label === '监狱' ? '立即出狱' : '立即出院'}`, 'system');
            this.emitEvent('release', { playerId: o.id, label });
          }
        });
        break;
      }

      case 'extendStatus': {
        const label = effect.status === 'jail' ? '监狱' : '医院';
        this.activePlayers().forEach((o) => {
          if (o.jailTurns > 0 && o.statusLabel === label) {
            const add = Math.max(1, effect.days - (o.skill === 'shortJail' ? 1 : 0));
            o.jailTurns += add;
            this.log(`${o.name} 的${label === '监狱' ? '刑期' : '住院时间'}延长 ${add} 天，共 ${o.jailTurns} 天`, 'danger');
            this.emitEvent('status', { playerId: o.id, label, turns: o.jailTurns, extend: true });
          }
        });
        break;
      }

      case 'alienAttack': {
        const built = this.propertyIndexes((st) => st.level > 0);
        if (!built.length) break;
        const idx = pick(built);
        const tile = this.tiles()[idx];
        const st = this.state.tileState[idx];
        const owner = st.ownerId ? this.getPlayer(st.ownerId) : null;
        st.ownerId = null;
        st.level = 0;
        st.blockade = null;
        this.log(`👽 外星人夷平了「${tile.name}」${owner ? `（原业主 ${owner.name}）` : ''}`, 'danger');
        this.activePlayers().forEach((o) => {
          const raw = Math.abs(o.position - idx);
          const dist = Math.min(raw, this.n() - raw);
          if (dist <= effect.radius) this.setStatus(o, 'hospital', effect.days, false);
        });
        break;
      }

      case 'clearRandomBuilt': {
        const built = this.propertyIndexes((st) => st.level > 0);
        if (!built.length) break;
        const idx = pick(built);
        const tile = this.tiles()[idx];
        const st = this.state.tileState[idx];
        const owner = st.ownerId ? this.getPlayer(st.ownerId) : null;
        st.ownerId = null;
        st.level = 0;
        st.blockade = null;
        this.log(`👾 外星怪兽摧毁了「${tile.name}」${owner ? `（连地主 ${owner.name} 一起清空）` : ''}`, 'danger');
        break;
      }

      case 'clearOwned': {
        const owned = this.propertyIndexes((st) => st.ownerId);
        if (!owned.length) break;
        const idx = pick(owned);
        const tile = this.tiles()[idx];
        const st = this.state.tileState[idx];
        const owner = this.getPlayer(st.ownerId);
        st.ownerId = null;
        st.level = 0;
        st.blockade = null;
        this.log(`🌊 山洪冲毁了「${tile.name}」，原业主 ${owner ? owner.name : ''} 失去该地块`, 'danger');
        break;
      }

      case 'levelDownRandom': {
        const built = this.propertyIndexes((st) => st.level > 0);
        if (!built.length) break;
        const idx = pick(built);
        const st = this.state.tileState[idx];
        st.level = Math.max(0, st.level - 1);
        this.log(`「${this.tiles()[idx].name}」建筑降为 ${st.level} 级`, 'danger');
        break;
      }

      case 'streetLevelDown': {
        const built = this.propertyIndexes((st) => st.level > 0);
        if (!built.length) break;
        const idx = pick(built);
        const tile = this.tiles()[idx];
        const group = this.groupTiles()[tile.group] || [];
        group.forEach((i) => {
          const st = this.state.tileState[i];
          if (st.level > 0) st.level -= 1;
        });
        this.log(`🌋 强烈地震：「${tile.name}」所在街区全部建筑降 1 级`, 'danger');
        break;
      }

      case 'typhoon': {
        const built = this.propertyIndexes((st) => st.level > 0);
        if (!built.length) break;
        const center = pick(built);
        const n = this.n();
        const hit = [];
        for (let i = 0; i < n; i++) {
          const t = this.tiles()[i];
          if (t.type !== 'property') continue;
          const st = this.state.tileState[i];
          const raw = Math.abs(i - center);
          const dist = Math.min(raw, n - raw);
          if (dist <= effect.radius && st.level > 0) {
            st.level -= 1;
            hit.push(t.name);
          }
        }
        this.log(`🌀 超级台风以「${this.tiles()[center].name}」为中心，${hit.join('、')} 建筑各降 1 级`, 'danger');
        break;
      }

      case 'priceChange': {
        const props = this.propertyIndexes();
        if (!props.length) break;
        const idx = pick(props);
        const tile = this.tiles()[idx];
        const st = this.state.tileState[idx];
        const oldPrice = this.tilePriceAt(idx);
        const newPrice = Math.max(100, Math.round(oldPrice * effect.factor));
        st.price = newPrice;
        const up = effect.factor >= 1;
        this.log(`${up ? '📈' : '👻'} 「${tile.name}」地价${up ? '上涨' : '下跌'}至 ¥${fmt(newPrice)}（原 ¥${fmt(oldPrice)}）`, up ? 'money' : 'danger');
        this.emitEvent('priceChange', { tileIndex: idx, price: newPrice, oldPrice, factor: effect.factor });
        break;
      }

      case 'auctionLand': {
        const unowned = this.propertyIndexes((st) => !st.ownerId);
        if (!unowned.length) break;
        const idx = pick(unowned);
        const tile = this.tiles()[idx];
        const st = this.state.tileState[idx];
        const buyer = this.richestPlayer(this.activePlayers());
        const price = Math.round(this.tilePriceAt(idx) * effect.factor);
        if (buyer && buyer.money >= price) {
          buyer.money -= price;
          st.ownerId = buyer.id;
          this.log(`🔨 公开拍卖：「${tile.name}」由 ${buyer.name} 以 ¥${fmt(price)} 竞得`, 'buy');
          this.emitEvent('buy', { playerId: buyer.id, tileIndex: idx, price });
        } else {
          this.log(`🔨 公开拍卖：「${tile.name}」无人竞得，流拍`, 'system');
        }
        break;
      }

      case 'landlordMost': {
        let winner = null;
        let best = -1;
        this.activePlayers().forEach((o) => {
          const cnt = this.propertyIndexes((st) => st.ownerId === o.id).length;
          if (cnt > best) { best = cnt; winner = o; }
        });
        if (winner) {
          winner.money += effect.value;
          this.log(`🏆 表扬第一大地主：${winner.name} 拥有 ${best} 处地产，获得 ¥${fmt(effect.value)} 奖金`, 'money');
          this.emitEvent('cash', { playerId: winner.id, amount: effect.value });
        }
        break;
      }

      case 'landlordLeast': {
        let winner = null;
        let least = Infinity;
        this.activePlayers().forEach((o) => {
          const cnt = this.propertyIndexes((st) => st.ownerId === o.id).length;
          if (cnt < least) { least = cnt; winner = o; }
        });
        if (winner) {
          winner.money += effect.value;
          this.log(`🎁 补助土地最少者：${winner.name} 仅有 ${least} 处地产，获得 ¥${fmt(effect.value)} 补助`, 'money');
          this.emitEvent('cash', { playerId: winner.id, amount: effect.value });
        }
        break;
      }

      case 'richestGain': {
        const target = this.richestPlayer(this.activePlayers());
        if (target) {
          target.money += effect.value;
          this.log(`💹 ${target.name} 获得 ¥${fmt(effect.value)} 奖励`, 'money');
          this.emitEvent('cash', { playerId: target.id, amount: effect.value });
        }
        break;
      }

      case 'richestPay': {
        const target = this.richestPlayer(this.activePlayers());
        if (target) {
          const amt = Math.min(effect.value, Math.max(0, target.money));
          target.money -= amt;
          this.log(`🏭 ${target.name} 被罚款 ¥${fmt(amt)}`, 'danger');
          if (amt) this.emitEvent('cash', { playerId: target.id, amount: -amt });
          this.checkBankrupt(target);
        }
        break;
      }

      case 'richestJail': {
        const target = this.richestPlayer(this.activePlayers());
        if (target) {
          this.log(`🚔 企业违法超贷：现金最多的 ${target.name} 被关进监狱`, 'danger');
          this.setStatus(target, 'jail', effect.days, false);
        }
        break;
      }

      case 'ownerFine': {
        const owned = this.propertyIndexes((st) => st.ownerId);
        if (!owned.length) break;
        const idx = pick(owned);
        const tile = this.tiles()[idx];
        const owner = this.getPlayer(this.state.tileState[idx].ownerId);
        if (!owner || owner.bankrupt) break;
        const amt = Math.min(effect.value, Math.max(0, owner.money));
        owner.money -= amt;
        this.log(`⛰️ 违规开发山坡地：${owner.name} 因「${tile.name}」被罚款 ¥${fmt(amt)}`, 'danger');
        if (amt) this.emitEvent('cash', { playerId: owner.id, amount: -amt });
        this.checkBankrupt(owner);
        break;
      }

      case 'taxCash': {
        let total = 0;
        this.activePlayers().forEach((o) => {
          const tax = Math.trunc(Math.max(0, o.money) * effect.rate);
          if (tax > 0) { o.money -= tax; total += tax; }
          this.checkBankrupt(o);
        });
        this.log(`🏛️ 全体玩家缴纳 ${Math.round(effect.rate * 100)}% 税金，合计 ¥${fmt(total)}`, 'danger');
        break;
      }

      case 'taxProperty': {
        let total = 0;
        this.activePlayers().forEach((o) => {
          let value = 0;
          this.state.tileState.forEach((st, i) => {
            if (st.ownerId === o.id) value += this.tilePriceAt(i) * (1 + st.level * HOUSE_COST_RATE);
          });
          const tax = Math.trunc(value * effect.rate);
          if (tax > 0) { o.money -= tax; total += tax; }
          this.checkBankrupt(o);
        });
        this.log(`🏠 全体玩家按地产总值缴纳 ${Math.round(effect.rate * 100)}% 地价税，合计 ¥${fmt(total)}`, 'danger');
        break;
      }

      case 'dividend': {
        let total = 0;
        this.activePlayers().forEach((o) => {
          const bonus = Math.trunc(Math.max(0, o.money) * effect.rate);
          if (bonus > 0) { o.money += bonus; total += bonus; }
        });
        this.log(`💰 储金红利 ${Math.round(effect.rate * 100)}%：全体玩家共获得 ¥${fmt(total)}`, 'money');
        break;
      }

      case 'singleSkip': {
        const candidates = this.activePlayers();
        if (!candidates.length) break;
        const target = pick(candidates);
        target.skipTurns += effect.turns;
        this.log(`${target.name} 被停牌，暂停 ${effect.turns} 回合`, 'system');
        this.emitEvent('skip', { playerId: target.id, turns: effect.turns });
        break;
      }

      case 'singleResume': {
        const candidates = this.activePlayers().filter((o) => o.skipTurns > 0);
        if (!candidates.length) break;
        const target = pick(candidates);
        target.skipTurns = 0;
        this.log(`${target.name} 恢复上市，可以正常行动`, 'system');
        this.emitEvent('resume', { playerId: target.id });
        break;
      }

      case 'allSkip': {
        const list = this.activePlayers();
        list.forEach((o) => { o.skipTurns += effect.turns; });
        this.log(`⏸️ 所有玩家暂停 ${effect.turns} 回合`, 'system');
        this.emitEvent('skipAll', { turns: effect.turns });
        break;
      }

      case 'getFromAll':
        alive.forEach((o) => {
          if (o.id !== player.id) {
            this.transfer(o, player, effect.value);
            this.checkBankrupt(o);
          }
        });
        break;

      case 'payAll':
        alive.forEach((o) => {
          if (o.id !== player.id && !player.bankrupt) this.transfer(player, o, effect.value);
        });
        this.checkBankrupt(player);
        break;

      case 'allMoney':
        this.activePlayers().forEach((o) => {
          o.money += effect.value;
          this.checkBankrupt(o);
        });
        if (effect.value !== 0) this.emitEvent('cashAll', { amount: effect.value });
        break;

      case 'allTickets':
        this.activePlayers().forEach((o) => { o.tickets += effect.value; });
        break;

      case 'allMoneyAndTickets':
        this.activePlayers().forEach((o) => {
          o.money += effect.money;
          o.tickets += effect.tickets;
          this.checkBankrupt(o);
        });
        break;

      case 'jackpot': {
        const candidates = this.activePlayers();
        candidates.forEach((o) => {
          o.money -= effect.pay;
          this.checkBankrupt(o);
        });
        const winners = this.activePlayers();
        if (winners.length) {
          const winner = pick(winners);
          winner.money += effect.prize;
          this.log(`🎉 ${winner.name} 赢得世界杯竞猜 ¥${fmt(effect.prize)}！`, 'money');
          this.emitEvent('prize', { playerId: winner.id, money: effect.prize, tickets: 0 });
        }
        break;
      }

      default:
        break;
    }

    this.checkWin();
  }

  // ---------- 购买 / 升级 ----------
  decideBuy(playerId, yes) {
    const pending = this.state.pending;
    if (!pending || pending.type !== 'buy' || pending.playerId !== playerId) {
      return { ok: false, msg: '当前没有待处理的购买' };
    }
    const player = this.getPlayer(playerId);
    const tile = this.tiles()[pending.tileIndex];
    if (yes) {
      if (player.money < pending.price) return { ok: false, msg: '资金不足，无法购买' };
      player.money -= pending.price;
      this.state.tileState[pending.tileIndex].ownerId = player.id;
      this.log(`${player.name} 以 ¥${fmt(pending.price)} 买下了「${tile.name}」`, 'buy');
      this.emitEvent('buy', { playerId: player.id, tileIndex: pending.tileIndex, price: pending.price });
    } else {
      this.log(`${player.name} 放弃购买「${tile.name}」`, 'system');
    }
    this.state.pending = null;
    this.state.phase = 'end';
    this.broadcast();
    return { ok: true };
  }

  // 升级费用：地价 × 0.5，约翰乔技能 8 折
  buildCostFor(player, tileIndex) {
    const baseCost = Math.round(this.tilePriceAt(tileIndex) * HOUSE_COST_RATE);
    return Math.round(baseCost * (player.skill === 'buildDiscount' ? 0.8 : 1));
  }

  // 踩到自有土地后的升级决策（每次落地最多升 1 级）
  decideBuild(playerId, yes) {
    const pending = this.state.pending;
    if (!pending || pending.type !== 'build' || pending.playerId !== playerId) {
      return { ok: false, msg: '当前没有待处理的升级' };
    }
    const player = this.getPlayer(playerId);
    const tile = this.tiles()[pending.tileIndex];
    const st = this.state.tileState[pending.tileIndex];
    if (player.position !== pending.tileIndex) {
      return { ok: false, msg: '只有停在自己的土地上时才能升级' };
    }
    if (yes) {
      if (st.level >= MAX_HOUSE) return { ok: false, msg: '已达到最高建筑等级' };
      const cost = this.buildCostFor(player, pending.tileIndex);
      if (player.money < cost) return { ok: false, msg: '资金不足，无法升级' };
      player.money -= cost;
      st.level += 1;
      this.log(`${player.name} 将「${tile.name}」升级到 ${st.level} 级，花费 ¥${fmt(cost)}`, 'buy');
      this.emitEvent('build', { playerId: player.id, tileIndex: pending.tileIndex, level: st.level, cost });
    } else {
      this.log(`${player.name} 暂不升级「${tile.name}」`, 'system');
    }
    this.state.pending = null;
    this.state.phase = 'end';
    this.broadcast();
    return { ok: true };
  }

  // 升级只能在踩到自有土地时的询问弹窗（decideBuild）中进行，每次最多升 1 级；
  // 不再提供行动阶段远程升级任意地产的入口
  buildHouse(playerId) {
    const player = this.getPlayer(playerId);
    if (!player || player.bankrupt) return { ok: false, msg: '你已出局' };
    return { ok: false, msg: '升级地皮需要停在自己的土地上，且每次只能升 1 级' };
  }

  // ---------- 道具 ----------
  buyItem(playerId, itemId) {
    const player = this.getPlayer(playerId);
    if (!player || player.bankrupt) return { ok: false, msg: '你已出局' };
    if (this.getCurrent() !== player || !['roll', 'end'].includes(this.state.phase)) {
      return { ok: false, msg: '只能在自己回合购买道具' };
    }
    // 只有当前停在商店格时才能购买道具，不能在任意地块远程购买
    const here = this.tiles()[player.position];
    if (!here || here.type !== 'shop') {
      return { ok: false, msg: '只有停在商店格时才能购买道具' };
    }
    const item = ITEMS.find((i) => i.id === itemId);
    if (!item) return { ok: false, msg: '道具不存在' };
    // 糖糖：商店道具 8 折
    const cost = Math.round(item.cost * (player.skill === 'itemDiscount' ? 0.8 : 1));
    if (player.tickets < cost) return { ok: false, msg: '点券不足' };

    player.tickets -= cost;
    player.items.push(item.id);
    this.log(`${player.name} 花费 ${cost} 点券购买「${item.name}」`, 'item');
    this.emitEvent('itemBuy', { playerId: player.id, itemId });
    this.broadcast();
    return { ok: true };
  }

  // 下车：机车/汽车放回背包，骰子数恢复房间设置
  dismount(playerId) {
    const player = this.assertTurn(playerId, ['roll', 'end']);
    if (!player) return { ok: false, msg: '只能在自己回合下车' };
    if (!player.vehicle) return { ok: false, msg: '你现在没有乘坐载具' };
    const vehicle = player.vehicle;
    player.vehicle = null;
    if (vehicle === 'bike' || vehicle === 'car') player.items.push(vehicle);
    this.log(`${player.name} 从${vehicle === 'car' ? '汽车' : '机车'}上下来，载具放回道具背包`, 'item');
    this.broadcast();
    return { ok: true };
  }

  // 机器娃娃（原版道具 ID1）：从当前位置前进 9 格，清除沿途路障 / 地雷 / 定时炸弹，再结算落点
  useRobot(player) {
    const old = player.position;
    const path = [];
    let cleared = 0;
    for (let i = 1; i <= ROBOT_STEPS; i++) {
      const idx = (old + i) % this.n();
      path.push(idx);
      const st = this.state.tileState[idx];
      if (st.blockade) { st.blockade = null; cleared += 1; }
      if (st.mine) { st.mine = null; cleared += 1; }
      if (st.timebomb) { st.timebomb = null; cleared += 1; }
    }
    const passed = old + ROBOT_STEPS >= this.n();
    if (passed) {
      const salary = this.salaryFor(player);
      player.money += salary;
      this.log(`${player.name} 经过起点，获得工资 ¥${fmt(salary)}`, 'money');
    }
    player.position = (old + ROBOT_STEPS) % this.n();
    this.log(`🤖 ${player.name} 放出机器娃娃前进 ${ROBOT_STEPS} 格${cleared ? `，清除了沿途 ${cleared} 个路面陷阱` : ''}`, 'item');
    this.emitEvent('move', { playerId: player.id, path, from: old, to: player.position, robot: true, cleared });
    this.checkWin();
    if (this.state.phase !== 'over') {
      this.resolveLanding(player, 0);
      if (this.state.phase !== 'over') {
        if (player.jailTurns > 0 && (player.statusLabel === '监狱' || player.statusLabel === '医院')) {
          this.log(`${player.name} ${player.statusLabel === '监狱' ? '入狱' : '住院'}，立即结束回合`, 'system');
          this.advance();
        } else if (this.state.phase === 'roll') {
          this.state.phase = 'end';
        }
      }
    }
    this.broadcast();
  }

  // 各道具可使用的阶段：遥控骰子/机器娃娃限定掷骰前，其余掷骰前或行动阶段均可
  itemPhases(itemId) {
    if (itemId === 'remoteDice' || itemId === 'robot') return ['roll'];
    return ['roll', 'end'];
  }

  useItem(playerId, itemId, targetId, extra) {
    const player = this.getPlayer(playerId);
    if (!player || player.bankrupt) return { ok: false, msg: '你已出局' };
    if (this.getCurrent() !== player) return { ok: false, msg: '只能在自己回合使用道具' };
    const item = ITEMS.find((i) => i.id === itemId);
    if (!item) return { ok: false, msg: '道具不存在' };
    const ownIdx = player.items.indexOf(itemId);
    if (ownIdx < 0) return { ok: false, msg: '你没有这个道具' };

    const phases = this.itemPhases(itemId);
    if (!phases.includes(this.state.phase)) {
      return {
        ok: false,
        msg: itemId === 'remoteDice' ? '遥控骰子要在掷骰前使用'
          : itemId === 'robot' ? '机器娃娃要在掷骰前使用'
            : '现在不能使用道具',
      };
    }

    const hereIdx = player.position;
    const hereState = this.state.tileState[hereIdx];
    if (item.id === 'mine' && hereState.mine) return { ok: false, msg: '这里已经有地雷了' };
    if (item.id === 'timebomb' && hereState.timebomb) return { ok: false, msg: '这里已经有定时炸弹了' };
    if ((item.id === 'bike' || item.id === 'car') && player.vehicle === item.id) {
      return { ok: false, msg: item.id === 'bike' ? '你已经骑着机车了' : '你已经开着汽车了' };
    }

    let stepsExtra = null;
    if (item.id === 'remoteDice') {
      stepsExtra = Math.floor(Number(extra && extra.steps));
      if (!(stepsExtra >= 1 && stepsExtra <= 6)) return { ok: false, msg: '请选择 1~6 的点数' };
    }

    let target = null;
    if (item.target) {
      target = this.getPlayer(targetId);
      if (!target || target.bankrupt || target.id === player.id) {
        return { ok: false, msg: '请选择一名有效的对手' };
      }
    }

    // 遥控骰子：消耗后直接用指定点数掷骰（rollDice 内会按骰子流程结算并广播）
    if (item.id === 'remoteDice') {
      player.items.splice(ownIdx, 1);
      this.emitEvent('itemUse', { playerId: player.id, itemId, targetId: null, steps: stepsExtra });
      return this.rollDice(playerId, stepsExtra);
    }

    // 机器娃娃：消耗后前进 9 格并清扫沿途陷阱（内部 resolveLanding + broadcast）
    if (item.id === 'robot') {
      player.items.splice(ownIdx, 1);
      this.emitEvent('itemUse', { playerId: player.id, itemId, targetId: null });
      this.useRobot(player);
      return { ok: true };
    }

    player.items.splice(ownIdx, 1);
    const mult = player.skill === 'itemBoost' ? 2 : 1;

    switch (item.id) {
      case 'mine': {
        hereState.mine = { ownerId: player.id };
        this.log(`${player.name} 在「${this.tiles()[hereIdx].name}」埋下了地雷`, 'item');
        break;
      }
      case 'timebomb': {
        hereState.timebomb = { ownerId: player.id };
        this.log(`${player.name} 在「${this.tiles()[hereIdx].name}」放置了定时炸弹`, 'item');
        break;
      }
      case 'bike':
      case 'car': {
        const prev = player.vehicle;
        if (prev === 'bike' || prev === 'car') player.items.push(prev); // 换乘：旧载具放回背包
        player.vehicle = item.id;
        this.log(`${player.name} ${item.id === 'bike' ? '骑上了机车（每回合 2 颗骰子）' : '开上了汽车（每回合 3 颗骰子）'}`, 'item');
        break;
      }
      case 'missile': {
        const amount = 1000 * mult;
        target.money -= amount;
        const turns = Math.max(1, 2 - (target.skill === 'shortJail' ? 1 : 0));
        target.jailTurns = Math.max(target.jailTurns, turns);
        target.statusLabel = '医院';
        this.destroyVehicle(target);
        const hospitalIdx = this.specialTileIndex('hospital');
        const targetPrev = target.position;
        target.position = hospitalIdx;
        this.log(`${player.name} 向 ${target.name} 发射飞弹，造成 ¥${fmt(amount)} 伤害！`, 'danger');
        this.emitEvent('move', { playerId: target.id, path: [hospitalIdx], from: targetPrev, to: hospitalIdx, teleport: true });
        // 飞弹送医同样触发住院音效与提示（原版住院流程）
        this.emitEvent('status', { playerId: target.id, label: '医院', turns: target.jailTurns });
        this.checkBankrupt(target);
        break;
      }
      case 'turtle': {
        target.skipTurns += 2;
        this.log(`${player.name} 对 ${target.name} 使用乌龟，跳过 2 回合`, 'item');
        break;
      }
      default:
        break;
    }

    this.emitEvent('itemUse', { playerId: player.id, itemId, targetId: target ? target.id : null });
    this.checkWin();
    this.broadcast();
    return { ok: true };
  }

  endTurn(playerId) {
    const player = this.assertTurn(playerId, ['end']);
    if (!player) return { ok: false, msg: '现在不能结束回合' };
    this.log(`${player.name} 结束了回合`, 'system');
    this.advance();
    return { ok: true };
  }

  chat(playerId, message) {
    const player = this.getPlayer(playerId);
    if (!player) return;
    const text = String(message || '').trim().slice(0, 120);
    if (!text) return;
    this.log(`${player.name}：${text}`, 'chat');
    this.broadcast();
  }

  // 由房主重置回大厅，保留原玩家。任何阶段都可重开（前端有二次确认）
  resetGame(hostId) {
    if (hostId !== this.hostId) return { ok: false, msg: '只有房主可以重开游戏' };
    const keepWinMoney = this.state.winMoney;
    // 保留大厅设置（地图、胜利条件、骰子数量），方便「再来一局」
    this.resetToLobby(true);
    this.log('房间已重置，可以再次开始游戏。', 'system');
    if (keepWinMoney > 0) {
      this.log(`本局胜利条件：资金率先达到 ¥${fmt(keepWinMoney)} 即获胜`, 'system');
    }
    if (this.state.diceCount !== DEFAULT_DICE) {
      this.log(`本局骰子数量：每回合掷 ${this.state.diceCount} 颗骰子`, 'system');
    }
    this.log(`本局初始资金：每位玩家 ¥${fmt(this.state.startMoney)} · 经过起点工资 ¥${fmt(this.state.startSalary)}`, 'system');
    this.broadcast();
    return { ok: true };
  }
}

module.exports = { Game };
