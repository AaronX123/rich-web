// 大富翁·局域网 —— 游戏静态数据配置
// 修改本文件即可调整地图、地产、命运卡、事件卡与道具。

// ---------- 全局平衡参数 ----------
const START_MONEY = 20000;   // 初始资金
const START_TICKETS = 30;    // 初始点券
const START_SALARY = 3000;   // 经过起点工资
const MAX_TURNS = 200;       // 回合上限（到达后按总资产决胜）
const MAX_HOUSE = 5;         // 地产最高等级
const HOUSE_COST_RATE = 0.5; // 每级建造费用 = 地价 * 该系数
const MIN_WIN_MONEY = 30000; // 自定义资金胜利目标的下限（需高于最高初始资金 28000）
const MAX_WIN_MONEY = 999999999;
const DICE_OPTIONS = [1, 2, 3]; // 大厅可选的每回合骰子数量
const DEFAULT_DICE = 2;         // 默认 2 颗骰子

// 大厅可选的胜利条件（amount = 0 表示标准模式：淘汰对手或回合上限结算）
const WIN_CONDITIONS = [
  { amount: 0,       label: '标准模式', desc: `淘汰对手，或 ${MAX_TURNS} 回合后按总资产结算` },
  { amount: 50000,   label: '¥50,000',  desc: '率先达到 5 万资金即获胜' },
  { amount: 100000,  label: '¥100,000', desc: '率先达到 10 万资金即获胜' },
  { amount: 300000,  label: '¥300,000', desc: '率先达到 30 万资金即获胜' },
  { amount: 500000,  label: '¥500,000', desc: '率先达到 50 万资金即获胜' },
  { amount: 1000000, label: '¥1,000,000', desc: '率先达到 100 万资金即获胜' },
];
// 各级租金倍率：空地 / 1~5 级建筑
const RENT_RATES = [0.1, 0.5, 1.0, 1.5, 2.0, 3.0];

// ---------- 角色 ----------
// 大富翁4全部12名角色，按原版角色号顺序排列（0~11）。
// avatar 为从大富翁4素材 0002-SMP 抽取的头像，emoji 作为加载失败时的降级显示。
const CHARACTERS = [
  { id: 'john',     name: '约翰乔',   emoji: '🤠', color: '#946126', desc: '建造房屋费用 8 折',        skill: 'buildDiscount',  avatar: '/assets/chars/john.png' },
  { id: 'salan',    name: '沙隆巴斯', emoji: '🧔', color: '#2e86c1', desc: '收取租金提升 30%',          skill: 'rentBoost',      avatar: '/assets/chars/salan.png' },
  { id: 'ninja',    name: '忍太郎',   emoji: '🥷', color: '#566573', desc: '攻击类道具伤害翻倍',        skill: 'itemBoost',      avatar: '/assets/chars/ninja.png' },
  { id: 'money',    name: '钱夫人',   emoji: '💃', color: '#a569bd', desc: '初始资金额外多 ¥8000',      skill: 'richStart',      avatar: '/assets/chars/money.png' },
  { id: 'atu',      name: '阿土伯',   emoji: '🧑‍🌾', color: '#b5651d', desc: '经过起点额外获得 ¥1500',    skill: 'startBonus',     avatar: '/assets/chars/atu.png' },
  { id: 'sarah',    name: '莎拉公主', emoji: '👸', color: '#d97a8c', desc: '停在税金格免缴税金',        skill: 'taxFree',        avatar: '/assets/chars/sarah.png' },
  { id: 'miyamoto', name: '宫本宝藏', emoji: '🥋', color: '#1faa4b', desc: '抽奖格奖励翻倍',            skill: 'lotteryBoost',   avatar: '/assets/chars/miyamoto.png' },
  { id: 'tangtang', name: '糖糖',     emoji: '🍬', color: '#d4a017', desc: '商店购买道具 8 折',         skill: 'itemDiscount',   avatar: '/assets/chars/tangtang.png' },
  { id: 'umi',      name: '乌咪',     emoji: '🌀', color: '#e77c08', desc: '路障赔付金额 +50%',         skill: 'blockadeBoost',  avatar: '/assets/chars/umi.png' },
  { id: 'mei',      name: '孙小美',   emoji: '🎀', color: '#e8436b', desc: '购买土地享受 8 折',         skill: 'landDiscount',   avatar: '/assets/chars/mei.png' },
  { id: 'danny',    name: '小丹尼',   emoji: '🧢', color: '#2f4bd8', desc: '每次掷骰额外前进 1 格',     skill: 'sprint',         avatar: '/assets/chars/danny.png' },
  { id: 'beibei',   name: '金贝贝',   emoji: '👶', color: '#e5982c', desc: '入狱/住院回合数减少 1',     skill: 'shortJail',      avatar: '/assets/chars/beibei.png' },
];

// ---------- 棋盘 ----------
// 11x11 网格外圈共 40 格，从左上角 (0,0) 开始顺时针排列。
function perimeterPositions() {
  const p = [];
  for (let x = 0; x <= 10; x++) p.push({ x, y: 0 });   // 上边 11
  for (let y = 1; y <= 10; y++) p.push({ x: 10, y });  // 右边 10
  for (let x = 9; x >= 0; x--) p.push({ x, y: 10 });   // 下边 10
  for (let y = 9; y >= 1; y--) p.push({ x: 0, y });    // 左边 9
  return p;
}

const GROUP_COLORS = {
  red:    '#e74c3c',
  orange: '#e67e22',
  yellow: '#d4ac0d',
  green:  '#27ae60',
  blue:   '#2980b9',
  purple: '#8e44ad',
};

const GROUP_NAMES = {
  red: '红色区', orange: '橙色区', yellow: '黄色区',
  green: '绿色区', blue: '蓝色区', purple: '紫色区',
};

// 每一格的定义，顺序即行走顺序。
const WORLD_TILE_SPECS = [
  { type: 'start',    name: '起点' },                                             // 0
  { type: 'property', name: '台北',   group: 'red',    price: 2000 },             // 1
  { type: 'property', name: '香港',   group: 'red',    price: 2200 },             // 2
  { type: 'fate',     name: '命运' },                                             // 3
  { type: 'property', name: '上海',   group: 'red',    price: 2400 },             // 4
  { type: 'news',     name: '事件' },                                             // 5
  { type: 'property', name: '东京',   group: 'orange', price: 2600 },             // 6
  { type: 'shop',     name: '商店' },                                             // 7
  { type: 'property', name: '首尔',   group: 'orange', price: 2800 },             // 8
  { type: 'property', name: '新加坡', group: 'orange', price: 3000 },             // 9
  { type: 'fate',     name: '命运' },                                             // 10
  { type: 'property', name: '曼谷',   group: 'yellow', price: 3200 },             // 11
  { type: 'news',     name: '事件' },                                             // 12
  { type: 'property', name: '马尼拉', group: 'yellow', price: 3400 },             // 13
  { type: 'jail',     name: '监狱' },                                             // 14
  { type: 'property', name: '吉隆坡', group: 'yellow', price: 3600 },             // 15
  { type: 'property', name: '悉尼',   group: 'green',  price: 3800 },             // 16
  { type: 'fate',     name: '命运' },                                             // 17
  { type: 'property', name: '奥克兰', group: 'green',  price: 4000 },             // 18
  { type: 'property', name: '洛杉矶', group: 'green',  price: 4200 },             // 19
  { type: 'tax',      name: '税金',   amount: 1500 },                             // 20
  { type: 'property', name: '纽约',   group: 'blue',   price: 4400 },             // 21
  { type: 'shop',     name: '商店' },                                             // 22
  { type: 'property', name: '伦敦',   group: 'blue',   price: 4600 },             // 23
  { type: 'fate',     name: '命运' },                                             // 24
  { type: 'property', name: '巴黎',   group: 'blue',   price: 4800 },             // 25
  { type: 'news',     name: '事件' },                                             // 26
  { type: 'property', name: '北京',   group: 'purple', price: 5000 },             // 27
  { type: 'hospital', name: '医院' },                                             // 28
  { type: 'property', name: '深圳',   group: 'purple', price: 5200 },             // 29
  { type: 'fate',     name: '命运' },                                             // 30
  { type: 'property', name: '上海滩', group: 'purple', price: 5600 },             // 31
  { type: 'news',     name: '事件' },                                             // 32
  { type: 'fate',     name: '命运' },                                             // 33
  { type: 'shop',     name: '商店' },                                             // 34
  { type: 'tax',      name: '税金',   amount: 2000 },                             // 35
  { type: 'lottery',  name: '抽奖' },                                             // 36
  { type: 'fate',     name: '命运' },                                             // 37
  { type: 'free',     name: '休息' },                                             // 38
  { type: 'fate',     name: '命运' },                                             // 39
];

// 中国之旅地图：24 块可购买城市地块（6 个色区各 4 座城市）+ 16 个特殊格，无休息格。
// 地价不再按顺时针递增，而是按城市经济排名定价（一线城市最高，旅游/三线城市较低），
// 过路费 = 地价 × 租金倍率，因此自动随城市排名变化。
const CHINA_TILE_SPECS = [
  { type: 'start',    name: '北京·起点', icon: '🏁' },                             // 0  左上角
  { type: 'property', name: '北京',   group: 'red',    price: 6000, icon: '🏯' }, // 1  华北
  { type: 'property', name: '天津',   group: 'red',    price: 4200, icon: '🎡' }, // 2
  { type: 'fate',     name: '命运',   icon: '🍀' },                                 // 3
  { type: 'property', name: '石家庄', group: 'red',    price: 2600, icon: '🏭' }, // 4
  { type: 'property', name: '承德',   group: 'red',    price: 2000, icon: '🏛️' }, // 5
  { type: 'property', name: '沈阳',   group: 'orange', price: 3400, icon: '🏭' }, // 6  东北
  { type: 'news',     name: '事件',   icon: '📰' },                                 // 7
  { type: 'property', name: '大连',   group: 'orange', price: 3600, icon: '⚓' }, // 8
  { type: 'property', name: '长春',   group: 'orange', price: 2800, icon: '🚗' }, // 9
  { type: 'jail',     name: '监狱',   icon: '🚔' },                                 // 10 右上角
  { type: 'property', name: '哈尔滨', group: 'orange', price: 3000, icon: '❄️' }, // 11
  { type: 'shop',     name: '商店',   icon: '🛒' },                                 // 12
  { type: 'property', name: '上海',   group: 'yellow', price: 6200, icon: '🏙️' }, // 13 华东
  { type: 'tax',      name: '税金',   amount: 1500, icon: '💸' },                   // 14
  { type: 'property', name: '南京',   group: 'yellow', price: 4600, icon: '🏯' }, // 15
  { type: 'property', name: '苏州',   group: 'yellow', price: 4600, icon: '🌸' }, // 16
  { type: 'fate',     name: '命运',   icon: '🍀' },                                 // 17
  { type: 'property', name: '杭州',   group: 'yellow', price: 5000, icon: '🌿' }, // 18
  { type: 'shop',     name: '商店',   icon: '🛒' },                                 // 19
  { type: 'hospital', name: '医院',   icon: '🏥' },                                 // 20 右下角
  { type: 'property', name: '武汉',   group: 'green',  price: 4400, icon: '🌉' }, // 21 华中
  { type: 'property', name: '长沙',   group: 'green',  price: 3800, icon: '🏞️' }, // 22
  { type: 'news',     name: '事件',   icon: '📰' },                                 // 23
  { type: 'property', name: '郑州',   group: 'green',  price: 3800, icon: '🚄' }, // 24
  { type: 'property', name: '合肥',   group: 'green',  price: 3600, icon: '🏙️' }, // 25
  { type: 'property', name: '广州',   group: 'blue',   price: 5600, icon: '🌴' }, // 26 华南
  { type: 'fate',     name: '命运',   icon: '🍀' },                                 // 27
  { type: 'property', name: '深圳',   group: 'blue',   price: 5800, icon: '🏢' }, // 28
  { type: 'property', name: '厦门',   group: 'blue',   price: 3600, icon: '🏝️' }, // 29
  { type: 'lottery',  name: '抽奖',   icon: '🎁' },                                 // 30 左下角
  { type: 'property', name: '福州',   group: 'blue',   price: 3200, icon: '🌊' }, // 31
  { type: 'property', name: '成都',   group: 'purple', price: 4800, icon: '🐼' }, // 32 西部
  { type: 'fate',     name: '命运',   icon: '🍀' },                                 // 33
  { type: 'tax',      name: '税金',   amount: 2000, icon: '💸' },                   // 34
  { type: 'property', name: '重庆',   group: 'purple', price: 4400, icon: '🏔️' }, // 35
  { type: 'property', name: '西安',   group: 'purple', price: 4200, icon: '🏯' }, // 36
  { type: 'news',     name: '事件',   icon: '📰' },                                 // 37
  { type: 'property', name: '昆明',   group: 'purple', price: 3200, icon: '🌺' }, // 38
  { type: 'fate',     name: '命运',   icon: '🍀' },                                 // 39
];

const TILE_ICONS = {
  start: '🏁', property: '🏠', fate: '🍀', news: '📰', shop: '🛒',
  jail: '🚔', hospital: '🏥', tax: '💸', lottery: '🎁', free: '☕',
};

// 由格子定义生成带坐标的完整地图数据
function buildTiles(specs) {
  const positions = perimeterPositions();
  return specs.map((spec, i) => ({
    index: i,
    ...spec,
    x: positions[i].x,
    y: positions[i].y,
    icon: spec.icon || TILE_ICONS[spec.type],
    color: spec.group ? GROUP_COLORS[spec.group] : null,
    groupName: spec.group ? GROUP_NAMES[spec.group] : null,
  }));
}

// 每个色区包含的地块索引
function buildGroupTiles(tiles) {
  const groups = {};
  tiles.forEach((t, i) => {
    if (t.type === 'property') {
      if (!groups[t.group]) groups[t.group] = [];
      groups[t.group].push(i);
    }
  });
  return groups;
}

// ---------- 地图注册表（新增地图只需在此登记） ----------
const WORLD_TILES = buildTiles(WORLD_TILE_SPECS);
const CHINA_TILES = buildTiles(CHINA_TILE_SPECS);
const MAPS = {
  world: {
    id: 'world', name: '环游世界', desc: '台北 · 香港 · 东京 · 纽约 · 巴黎',
    tiles: WORLD_TILES, groupTiles: buildGroupTiles(WORLD_TILES),
  },
  china: {
    id: 'china', name: '中国之旅',
    desc: '24 座城市按排名定价：北京 · 上海 · 深圳 · 广州 · 成都 · 杭州',
    tiles: CHINA_TILES, groupTiles: buildGroupTiles(CHINA_TILES),
  },
};
const DEFAULT_MAP = 'world';
function getMap(id) { return MAPS[id] || MAPS[DEFAULT_MAP]; }
// 供客户端选择的地图列表
const MAP_LIST = Object.values(MAPS).map((m) => ({
  id: m.id, name: m.name, desc: m.desc,
  propertyCount: m.tiles.filter((t) => t.type === 'property').length,
}));

// 默认地图导出，保持向后兼容
const TILES = MAPS[DEFAULT_MAP].tiles;
const GROUP_TILES = MAPS[DEFAULT_MAP].groupTiles;

// ---------- 命运卡 ----------
const FATE_CARDS = [
  { id: 'f01', icon: '🎰', title: '彩票中奖', text: '你中了头彩，获得 ¥5000！',            effect: { type: 'money', value: 5000 }, image: '/assets/cards/card-0004.jpg' },
  { id: 'f02', icon: '🧧', title: '新年红包', text: '收到亲友红包，获得 ¥1200。',          effect: { type: 'money', value: 1200 }, image: '/assets/cards/card-0010.jpg' },
  { id: 'f03', icon: '🏦', title: '银行分红', text: '银行分红到账，获得 ¥2500。',          effect: { type: 'money', value: 2500 }, image: '/assets/cards/card-0006.jpg' },
  { id: 'f04', icon: '🧾', title: '税务稽查', text: '需要补缴税款 ¥1500。',               effect: { type: 'money', value: -1500 }, image: '/assets/cards/card-0012.jpg' },
  { id: 'f05', icon: '🚗', title: '汽车抛锚', text: '修车花掉 ¥800。',                    effect: { type: 'money', value: -800 }, image: '/assets/cards/card-0007.jpg' },
  { id: 'f06', icon: '🛍️', title: '疯狂购物', text: '刷卡购物，花费 ¥1800。',             effect: { type: 'money', value: -1800 }, image: '/assets/cards/card-0015.jpg' },
  { id: 'f07', icon: '🎫', title: '点券奖励', text: '获得 25 点券，快去商店逛逛！',       effect: { type: 'tickets', value: 25 }, image: '/assets/cards/card-0009.jpg' },
  { id: 'f08', icon: '🎯', title: '搭个顺风车', text: '向前移动 5 格。',                   effect: { type: 'move', steps: 5 }, image: '/assets/cards/card-0011.jpg' },
  { id: 'f09', icon: '↩️', title: '走错路了', text: '向后退 3 格。',                       effect: { type: 'move', steps: -3 }, image: '/assets/cards/card-0005.jpg' },
  { id: 'f10', icon: '🚔', title: '违章停车', text: '被警察拘留 2 回合。',                 effect: { type: 'jail', turns: 2 }, image: '/assets/cards/card-0013.jpg' },
  { id: 'f11', icon: '🏥', title: '突发疾病', text: '紧急住院 2 回合。',                   effect: { type: 'hospital', turns: 2 }, image: '/assets/cards/card-0016.jpg' },
  { id: 'f12', icon: '🤝', title: '人情红包', text: '其他玩家每人给你 ¥400。',            effect: { type: 'getFromAll', value: 400 }, image: '/assets/cards/card-0008.jpg' },
  { id: 'f13', icon: '🍽️', title: '请客吃饭', text: '你请其他玩家吃饭，每人 ¥300。',      effect: { type: 'payAll', value: 300 }, image: '/assets/cards/card-0014.jpg' },
  { id: 'f14', icon: '🏁', title: '免费旅行', text: '直接前往起点并领取工资！',           effect: { type: 'goto', index: 0, salary: true }, image: '/assets/cards/card-0017.jpg' },
];

// ---------- 新闻事件卡（影响全体） ----------
const NEWS_CARDS = [
  { id: 'n01', icon: '📈', title: '股市大涨', text: '所有玩家获得 ¥1500！',                effect: { type: 'allMoney', value: 1500 }, image: '/assets/cards/card-0018.jpg' },
  { id: 'n02', icon: '📉', title: '股市崩盘', text: '所有玩家损失 ¥1200。',                effect: { type: 'allMoney', value: -1200 }, image: '/assets/cards/card-0019.jpg' },
  { id: 'n03', icon: '🎁', title: '节日福利', text: '所有玩家获得 ¥800 与 10 点券。',      effect: { type: 'allMoneyAndTickets', money: 800, tickets: 10 }, image: '/assets/cards/card-0004.jpg' },
  { id: 'n04', icon: '🎫', title: '点券派送', text: '所有玩家获得 15 点券。',              effect: { type: 'allTickets', value: 15 }, image: '/assets/cards/card-0009.jpg' },
  { id: 'n05', icon: '🏆', title: '世界杯竞猜', text: '每人下注 ¥500，幸运儿独得 ¥4000！', effect: { type: 'jackpot', pay: 500, prize: 4000 }, image: '/assets/cards/card-0006.jpg' },
  { id: 'n06', icon: '⛽', title: '油价飙升', text: '所有玩家损失 ¥700。',                effect: { type: 'allMoney', value: -700 }, image: '/assets/cards/card-0012.jpg' },
  { id: 'n07', icon: '🩺', title: '健康补贴', text: '所有玩家获得 ¥600 医疗补贴。',        effect: { type: 'allMoney', value: 600 }, image: '/assets/cards/card-0010.jpg' },
  { id: 'n08', icon: '🧧', title: '政府分红', text: '所有玩家获得 ¥2000！',               effect: { type: 'allMoney', value: 2000 }, image: '/assets/cards/card-0005.jpg' },
];

// ---------- 道具卡 ----------
const ITEMS = [
  { id: 'missile',   name: '飞弹', icon: '🚀', cost: 30, target: true,  desc: '目标损失 ¥1000 并住院 2 回合' },
  { id: 'turtle',    name: '乌龟', icon: '🐢', cost: 20, target: true,  desc: '目标跳过接下来 2 个回合' },
  { id: 'devil',     name: '恶魔', icon: '😈', cost: 18, target: true,  desc: '目标损失 ¥800' },
  { id: 'angel',     name: '天使', icon: '😇', cost: 25, target: false, desc: '自己获得 ¥1000 并解除异常状态' },
  { id: 'roadblock', name: '路障', icon: '🛑', cost: 20, target: false, desc: '在当前格设卡，后来者赔付 ¥600' },
];

// 发送给浏览器的只读配置
const CLIENT_CONFIG = {
  characters: CHARACTERS.map(({ id, name, emoji, color, desc, avatar }) => ({ id, name, emoji, color, desc, avatar })),
  items: ITEMS.map(({ id, name, icon, cost, target, desc }) => ({ id, name, icon, cost, target, desc })),
  maps: MAP_LIST,
  winConditions: WIN_CONDITIONS,
  diceOptions: DICE_OPTIONS,
  rules: {
    startSalary: START_SALARY,
    startMoney: START_MONEY,
    startTickets: START_TICKETS,
    maxTurns: MAX_TURNS,
    maxHouse: MAX_HOUSE,
    houseCostRate: HOUSE_COST_RATE,
    rentRates: RENT_RATES,
    minWinMoney: MIN_WIN_MONEY,
    maxWinMoney: MAX_WIN_MONEY,
    defaultDice: DEFAULT_DICE,
  },
};

module.exports = {
  START_MONEY, START_TICKETS, START_SALARY, MAX_TURNS, MAX_HOUSE, HOUSE_COST_RATE, RENT_RATES,
  MIN_WIN_MONEY, MAX_WIN_MONEY, WIN_CONDITIONS, DICE_OPTIONS, DEFAULT_DICE,
  CHARACTERS, TILES, GROUP_TILES, FATE_CARDS, NEWS_CARDS, ITEMS, CLIENT_CONFIG,
  MAPS, MAP_LIST, DEFAULT_MAP, getMap,
};
