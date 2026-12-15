// 大富翁·局域网 —— 服务端权威游戏引擎
// 所有状态与判定都在服务端完成，客户端只负责展示与发出操作指令。

const {
  START_MONEY, START_TICKETS, START_SALARY, MAX_TURNS, MAX_HOUSE, HOUSE_COST_RATE, RENT_RATES,
  MIN_WIN_MONEY, MAX_WIN_MONEY, WIN_CONDITIONS, DICE_OPTIONS, DEFAULT_DICE,
  CHARACTERS, TILES, GROUP_TILES, FATE_CARDS, NEWS_CARDS, ITEMS, CLIENT_CONFIG,
  MAPS, MAP_LIST, DEFAULT_MAP, getMap,
} = require('./config');

const clone = (obj) => JSON.parse(JSON.stringify(obj));
const randInt = (n) => Math.floor(Math.random() * n);
const pick = (arr) => arr[randInt(arr.length)];
const fmt = (n) => Number(n).toLocaleString('zh-CN');

class Game {
  constructor(io) {
    this.io = io;
    this.hostId = null;
    this.state = this.freshState();
  }

  freshState() {
    return {
      phase: 'lobby',            // lobby | roll | decision | end | over
      mapId: DEFAULT_MAP,        // 当前地图（大厅内房主可切换）
      winMoney: 0,               // 胜利条件：资金率先达到该数值即获胜；0 = 标准模式（大厅内房主可设置）
      diceCount: DEFAULT_DICE,   // 每回合骰子数量 1~3（大厅内房主可设置）
      players: [],
      tileState: getMap(DEFAULT_MAP).tiles.map(() => ({ ownerId: null, level: 0, blockade: null })),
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
      tiles: this.tiles(),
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
    return START_SALARY + (player.skill === 'startBonus' ? 1500 : 0);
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
    this.state.tileState = this.tiles().map(() => ({ ownerId: null, level: 0, blockade: null }));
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

  addPlayer(id, name, characterId) {
    if (this.state.phase !== 'lobby') return { ok: false, msg: '游戏已经开始，无法加入' };
    if (this.state.players.length >= 6) return { ok: false, msg: '房间已满（最多 6 人）' };
    if (this.getPlayer(id)) return { ok: true, msg: '你已在房间中' };

    const used = this.state.players.map((p) => p.characterId);
    let character = CHARACTERS.find((c) => c.id === characterId);
    if (!character || used.includes(character.id)) {
      character = CHARACTERS.find((c) => !used.includes(c.id)) || CHARACTERS[0];
    }

    const cleanName = String(name || '').trim().slice(0, 12) || `玩家${this.state.players.length + 1}`;
    const player = {
      id,
      name: cleanName,
      characterId: character.id,
      avatar: character.emoji,
      avatarUrl: character.avatar || null,
      color: character.color,
      skill: character.skill,
      skillDesc: character.desc,
      money: START_MONEY + (character.skill === 'richStart' ? 8000 : 0),
      tickets: START_TICKETS,
      position: 0,
      items: [],
      jailTurns: 0,
      statusLabel: '',
      skipTurns: 0,
      bankrupt: false,
      online: true,
    };

    this.state.players.push(player);
    if (!this.hostId) this.hostId = id;
    this.log(`${player.name}（${character.name}）加入了房间`, 'join');
    this.broadcast();
    return { ok: true };
  }

  removePlayer(id) {
    const player = this.getPlayer(id);
    if (!player) return;
    player.online = false;

    if (this.state.phase === 'lobby') {
      this.state.players = this.state.players.filter((p) => p.id !== id);
      if (this.hostId === id) this.hostId = this.state.players[0] ? this.state.players[0].id : null;
    } else {
      this.declareBankrupt(player, true);
    }
    this.log(`${player.name} 离开了游戏`, 'leave');
    this.checkWin();
    this.broadcast();
  }

  startGame(hostId) {
    if (this.state.phase !== 'lobby') return { ok: false, msg: '游戏已开始' };
    if (hostId !== this.hostId) return { ok: false, msg: '只有房主可以开始游戏' };
    if (this.state.players.length < 2) return { ok: false, msg: '至少需要 2 名玩家' };

    this.state.players.forEach((p) => { p.position = 0; });
    this.state.phase = 'roll';
    this.state.currentIndex = 0;
    this.state.turn = 1;
    this.state.pending = null;
    this.log('🎲 游戏开始！由房主先掷骰子。', 'system');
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
    // 土地收归银行
    this.state.tileState.forEach((st) => {
      if (st.ownerId === player.id) {
        st.ownerId = null;
        st.level = 0;
        st.blockade = null;
      }
    });
    this.log(`${player.name} 破产出局了！名下土地已收归银行。`, 'danger');
    if (!silent) this.emitEvent('bankrupt', { playerId: player.id });
  }

  checkBankrupt(player) {
    if (player && !player.bankrupt && player.money < 0) this.declareBankrupt(player);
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
      if (st.ownerId === player.id) total += this.tiles()[i].price * (1 + st.level * HOUSE_COST_RATE);
    });
    return total;
  }

  // ---------- 地产计算 ----------
  ownsFullGroup(player, group) {
    const tiles = this.groupTiles()[group] || [];
    return tiles.length > 0 && tiles.every((i) => this.state.tileState[i].ownerId === player.id);
  }

  calcRent(tile, st, owner) {
    let rent = Math.round(tile.price * RENT_RATES[st.level]);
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

  rollDice(playerId) {
    const p = this.assertTurn(playerId, ['roll']);
    if (!p) return { ok: false, msg: '现在不是你的掷骰回合' };

    const count = DICE_OPTIONS.includes(this.state.diceCount) ? this.state.diceCount : DEFAULT_DICE;
    const dice = [];
    for (let i = 0; i < count; i++) dice.push(randInt(6) + 1);
    const total = dice.reduce((sum, v) => sum + v, 0);
    const bonus = p.skill === 'sprint' ? 1 : 0; // 小丹尼：每次掷骰额外前进 1 格
    const steps = total + bonus;
    const old = p.position;
    const newPos = (old + steps) % this.n();
    const passed = old + steps >= this.n();
    const path = [];
    for (let i = 1; i <= steps; i++) path.push((old + i) % this.n());

    let salary = 0;
    if (passed) {
      salary = this.salaryFor(p);
      p.money += salary;
      this.log(`${p.name} 经过起点，获得工资 ¥${fmt(salary)}`, 'money');
    }

    p.position = newPos;
    this.emitEvent('roll', { playerId: p.id, dice, path, passed, salary, to: newPos });
    this.log(`${p.name} 掷出 ${dice.join(' + ')}${bonus ? ' + 1（技能）' : ''} = ${steps}，来到「${this.tiles()[newPos].name}」`, 'roll');

    // 先判断工资是否让玩家达标；已分出胜负则不再结算落地格
    this.checkWin();
    if (this.state.phase !== 'over') {
      this.resolveLanding(p, 0);
      if (this.state.phase === 'roll') this.state.phase = 'end';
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

    switch (tile.type) {
      case 'property': {
        if (!st.ownerId) {
          const price = Math.round(tile.price * (player.skill === 'landDiscount' ? 0.8 : 1));
          this.state.pending = { type: 'buy', playerId: player.id, tileIndex: idx, price };
          this.state.phase = 'decision';
          this.emitEvent('promptBuy', { playerId: player.id, tileIndex: idx, price });
          this.log(`${player.name} 看中了「${tile.name}」，售价 ¥${fmt(price)}`, 'system');
        } else if (st.ownerId === player.id) {
          this.log(`${player.name} 回到了自己的「${tile.name}」`, 'system');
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
        break;
      case 'jail': {
        const turns = Math.max(1, 3 - (player.skill === 'shortJail' ? 1 : 0));
        player.jailTurns = turns;
        player.statusLabel = '监狱';
        this.log(`${player.name} 被关进监狱 ${turns} 回合`, 'danger');
        this.emitEvent('status', { playerId: player.id, label: '监狱', turns });
        break;
      }
      case 'hospital': {
        const turns = Math.max(1, 2 - (player.skill === 'shortJail' ? 1 : 0));
        player.jailTurns = turns;
        player.statusLabel = '医院';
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
  drawFate(player, chain) {
    const card = pick(FATE_CARDS);
    this.log(`${player.name} 抽到命运 · ${card.title}：${card.text}`, 'fate');
    this.emitEvent('card', { kind: 'fate', card, playerId: player.id });
    this.applyEffect(card.effect, player, chain);
  }

  drawNews(player, chain) {
    const card = pick(NEWS_CARDS);
    this.log(`${player.name} 触发事件 · ${card.title}：${card.text}`, 'news');
    this.emitEvent('card', { kind: 'news', card, playerId: player.id });
    this.applyEffect(card.effect, player, chain);
  }

  applyEffect(effect, player, chain) {
    if (!effect || player.bankrupt) return;
    const alive = this.activePlayers();

    switch (effect.type) {
      case 'money':
        player.money += effect.value;
        if (effect.value !== 0) this.emitEvent('cash', { playerId: player.id, amount: effect.value });
        this.checkBankrupt(player);
        break;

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
        this.emitEvent('move', { playerId: player.id, path, to: player.position, passed });
        if (chain < 3) this.resolveLanding(player, chain + 1);
        break;
      }

      case 'goto': {
        player.position = effect.index;
        this.emitEvent('move', { playerId: player.id, path: [effect.index], to: effect.index });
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
        const turns = Math.max(1, effect.turns - (player.skill === 'shortJail' ? 1 : 0));
        player.jailTurns = turns;
        player.statusLabel = effect.type === 'jail' ? '监狱' : '医院';
        player.position = this.specialTileIndex(effect.type);
        this.emitEvent('status', { playerId: player.id, label: player.statusLabel, turns });
        this.emitEvent('move', { playerId: player.id, path: [player.position], to: player.position });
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
        alive.forEach((o) => {
          o.money += effect.value;
          this.checkBankrupt(o);
        });
        if (effect.value > 0) this.emitEvent('cashAll', { amount: effect.value });
        break;

      case 'allTickets':
        alive.forEach((o) => { o.tickets += effect.value; });
        break;

      case 'allMoneyAndTickets':
        alive.forEach((o) => {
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

  // ---------- 购买 / 建造 ----------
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

  buildHouse(playerId, tileIndex) {
    const player = this.assertTurn(playerId, ['end']);
    if (!player) return { ok: false, msg: '只能在自己回合的行动阶段建造' };
    const tile = this.tiles()[tileIndex];
    const st = this.state.tileState[tileIndex];
    if (!tile || tile.type !== 'property') return { ok: false, msg: '这不是一块土地' };
    if (st.ownerId !== player.id) return { ok: false, msg: '这不是你的土地' };
    if (st.level >= MAX_HOUSE) return { ok: false, msg: '已达到最高建筑等级' };
    if (!this.ownsFullGroup(player, tile.group)) return { ok: false, msg: '需要先集齐同色区的全部土地' };

    // 约翰乔：建造费用 8 折
    const baseCost = Math.round(tile.price * HOUSE_COST_RATE);
    const cost = Math.round(baseCost * (player.skill === 'buildDiscount' ? 0.8 : 1));
    if (player.money < cost) return { ok: false, msg: '资金不足' };
    player.money -= cost;
    st.level += 1;
    this.log(`${player.name} 在「${tile.name}」建造到 ${st.level} 级，花费 ¥${fmt(cost)}`, 'buy');
    this.emitEvent('build', { playerId: player.id, tileIndex, level: st.level, cost });
    this.broadcast();
    return { ok: true };
  }

  // ---------- 道具 ----------
  buyItem(playerId, itemId) {
    const player = this.getPlayer(playerId);
    if (!player || player.bankrupt) return { ok: false, msg: '你已出局' };
    if (this.getCurrent() !== player || !['roll', 'end'].includes(this.state.phase)) {
      return { ok: false, msg: '只能在自己回合购买道具' };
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

  useItem(playerId, itemId, targetId) {
    const player = this.assertTurn(playerId, ['end']);
    if (!player) return { ok: false, msg: '只能在自己回合的行动阶段使用道具' };
    const item = ITEMS.find((i) => i.id === itemId);
    if (!item) return { ok: false, msg: '道具不存在' };
    const idx = player.items.indexOf(itemId);
    if (idx < 0) return { ok: false, msg: '你没有这个道具' };

    let target = null;
    if (item.target) {
      target = this.getPlayer(targetId);
      if (!target || target.bankrupt || target.id === player.id) {
        return { ok: false, msg: '请选择一名有效的对手' };
      }
    }

    player.items.splice(idx, 1);
    const mult = player.skill === 'itemBoost' ? 2 : 1;

    switch (item.id) {
      case 'missile': {
        const amount = 1000 * mult;
        target.money -= amount;
        const turns = Math.max(1, 2 - (target.skill === 'shortJail' ? 1 : 0));
        target.jailTurns = Math.max(target.jailTurns, turns);
        target.statusLabel = '医院';
        const hospitalIdx = this.specialTileIndex('hospital');
        target.position = hospitalIdx;
        this.log(`${player.name} 向 ${target.name} 发射飞弹，造成 ¥${fmt(amount)} 伤害！`, 'danger');
        this.emitEvent('move', { playerId: target.id, path: [hospitalIdx], to: hospitalIdx });
        this.checkBankrupt(target);
        break;
      }
      case 'turtle': {
        target.skipTurns += 2;
        this.log(`${player.name} 对 ${target.name} 使用乌龟，跳过 2 回合`, 'item');
        break;
      }
      case 'devil': {
        const amount = 800 * mult;
        target.money -= amount;
        this.log(`${player.name} 对 ${target.name} 使用恶魔，损失 ¥${fmt(amount)}`, 'danger');
        this.checkBankrupt(target);
        break;
      }
      case 'angel':
        player.money += 1000;
        player.jailTurns = 0;
        player.skipTurns = 0;
        player.statusLabel = '';
        this.log(`${player.name} 受到天使庇佑，获得 ¥1000 并解除异常状态`, 'money');
        break;
      case 'roadblock': {
        // 乌咪：路障赔付金额 +50%
        const amount = Math.round(600 * (player.skill === 'blockadeBoost' ? 1.5 : 1));
        this.state.tileState[player.position].blockade = { ownerId: player.id, amount };
        this.log(`${player.name} 在「${this.tiles()[player.position].name}」设置了路障（赔付 ¥${fmt(amount)}）`, 'item');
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
    const players = this.state.players.map((p) => ({ id: p.id, name: p.name, characterId: p.characterId }));
    // 保留大厅设置（地图、胜利条件、骰子数量），方便「再来一局」
    const keepMapId = this.state.mapId;
    const keepWinMoney = this.state.winMoney;
    const keepDiceCount = this.state.diceCount;
    this.hostId = null;
    this.state = this.freshState();
    if (MAPS[keepMapId]) {
      this.state.mapId = keepMapId;
      this.state.tileState = this.tiles().map(() => ({ ownerId: null, level: 0, blockade: null }));
    }
    this.state.winMoney = keepWinMoney;
    this.state.diceCount = DICE_OPTIONS.includes(keepDiceCount) ? keepDiceCount : DEFAULT_DICE;
    players.forEach((p) => this.addPlayer(p.id, p.name, p.characterId));
    this.log('房间已重置，可以再次开始游戏。', 'system');
    if (keepWinMoney > 0) {
      this.log(`本局胜利条件：资金率先达到 ¥${fmt(keepWinMoney)} 即获胜`, 'system');
    }
    if (this.state.diceCount !== DEFAULT_DICE) {
      this.log(`本局骰子数量：每回合掷 ${this.state.diceCount} 颗骰子`, 'system');
    }
    this.broadcast();
    return { ok: true };
  }
}

module.exports = { Game };
