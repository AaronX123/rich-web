// 大富翁·局域网 —— 游戏静态数据配置
// 修改本文件即可调整地图、地产、命运卡、事件卡与道具。

// ---------- 全局平衡参数 ----------
const START_MONEY = 20000;   // 初始资金
const START_TICKETS = 30;    // 初始点券
const START_SALARY = 3000;   // 经过起点工资
const MAX_TURNS = 200;       // 回合上限（到达后按总资产决胜）
const MAX_HOUSE = 5;         // 地产最高等级
const HOUSE_COST_RATE = 0.5; // 每级建造费用 = 地价 * 该系数
// 各级租金倍率：空地 / 1~5 级建筑
const RENT_RATES = [0.1, 0.5, 1.0, 1.5, 2.0, 3.0];

// ---------- 角色 ----------
const CHARACTERS = [
  { id: 'atu',    name: '阿土伯',   emoji: '🧑‍🌾', color: '#b5651d', desc: '每次经过起点额外获得 ¥1500',       skill: 'startBonus' },
  { id: 'mei',    name: '孙小美',   emoji: '🥋',   color: '#e8436b', desc: '购买土地享受 8 折',               skill: 'landDiscount' },
  { id: 'money',  name: '钱夫人',   emoji: '💃',   color: '#a569bd', desc: '初始资金额外多 ¥8000',           skill: 'richStart' },
  { id: 'salan',  name: '沙隆巴斯', emoji: '🧔',   color: '#2e86c1', desc: '收取租金提升 30%',               skill: 'rentBoost' },
  { id: 'beibei', name: '金贝贝',   emoji: '👶',   color: '#e5982c', desc: '入狱/住院回合数减少 1',           skill: 'shortJail' },
  { id: 'ninja',  name: '忍太郎',   emoji: '🥷',   color: '#566573', desc: '攻击类道具伤害翻倍',             skill: 'itemBoost' },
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
const TILE_SPECS = [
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

const TILE_ICONS = {
  start: '🏁', property: '🏠', fate: '🍀', news: '📰', shop: '🛒',
  jail: '🚔', hospital: '🏥', tax: '💸', lottery: '🎁', free: '☕',
};

const positions = perimeterPositions();
const TILES = TILE_SPECS.map((spec, i) => ({
  index: i,
  ...spec,
  x: positions[i].x,
  y: positions[i].y,
  icon: spec.icon || TILE_ICONS[spec.type],
  color: spec.group ? GROUP_COLORS[spec.group] : null,
  groupName: spec.group ? GROUP_NAMES[spec.group] : null,
}));

// 每个色区包含的地块索引
const GROUP_TILES = {};
TILES.forEach((t, i) => {
  if (t.type === 'property') {
    if (!GROUP_TILES[t.group]) GROUP_TILES[t.group] = [];
    GROUP_TILES[t.group].push(i);
  }
});

// ---------- 命运卡 ----------
const FATE_CARDS = [
  { id: 'f01', icon: '🎰', title: '彩票中奖', text: '你中了头彩，获得 ¥5000！',            effect: { type: 'money', value: 5000 } },
  { id: 'f02', icon: '🧧', title: '新年红包', text: '收到亲友红包，获得 ¥1200。',          effect: { type: 'money', value: 1200 } },
  { id: 'f03', icon: '🏦', title: '银行分红', text: '银行分红到账，获得 ¥2500。',          effect: { type: 'money', value: 2500 } },
  { id: 'f04', icon: '🧾', title: '税务稽查', text: '需要补缴税款 ¥1500。',               effect: { type: 'money', value: -1500 } },
  { id: 'f05', icon: '🚗', title: '汽车抛锚', text: '修车花掉 ¥800。',                    effect: { type: 'money', value: -800 } },
  { id: 'f06', icon: '🛍️', title: '疯狂购物', text: '刷卡购物，花费 ¥1800。',             effect: { type: 'money', value: -1800 } },
  { id: 'f07', icon: '🎫', title: '点券奖励', text: '获得 25 点券，快去商店逛逛！',       effect: { type: 'tickets', value: 25 } },
  { id: 'f08', icon: '🎯', title: '搭个顺风车', text: '向前移动 5 格。',                   effect: { type: 'move', steps: 5 } },
  { id: 'f09', icon: '↩️', title: '走错路了', text: '向后退 3 格。',                       effect: { type: 'move', steps: -3 } },
  { id: 'f10', icon: '🚔', title: '违章停车', text: '被警察拘留 2 回合。',                 effect: { type: 'jail', turns: 2 } },
  { id: 'f11', icon: '🏥', title: '突发疾病', text: '紧急住院 2 回合。',                   effect: { type: 'hospital', turns: 2 } },
  { id: 'f12', icon: '🤝', title: '人情红包', text: '其他玩家每人给你 ¥400。',            effect: { type: 'getFromAll', value: 400 } },
  { id: 'f13', icon: '🍽️', title: '请客吃饭', text: '你请其他玩家吃饭，每人 ¥300。',      effect: { type: 'payAll', value: 300 } },
  { id: 'f14', icon: '🏁', title: '免费旅行', text: '直接前往起点并领取工资！',           effect: { type: 'goto', index: 0, salary: true } },
];

// ---------- 新闻事件卡（影响全体） ----------
const NEWS_CARDS = [
  { id: 'n01', icon: '📈', title: '股市大涨', text: '所有玩家获得 ¥1500！',                effect: { type: 'allMoney', value: 1500 } },
  { id: 'n02', icon: '📉', title: '股市崩盘', text: '所有玩家损失 ¥1200。',                effect: { type: 'allMoney', value: -1200 } },
  { id: 'n03', icon: '🎁', title: '节日福利', text: '所有玩家获得 ¥800 与 10 点券。',      effect: { type: 'allMoneyAndTickets', money: 800, tickets: 10 } },
  { id: 'n04', icon: '🎫', title: '点券派送', text: '所有玩家获得 15 点券。',              effect: { type: 'allTickets', value: 15 } },
  { id: 'n05', icon: '🏆', title: '世界杯竞猜', text: '每人下注 ¥500，幸运儿独得 ¥4000！', effect: { type: 'jackpot', pay: 500, prize: 4000 } },
  { id: 'n06', icon: '⛽', title: '油价飙升', text: '所有玩家损失 ¥700。',                effect: { type: 'allMoney', value: -700 } },
  { id: 'n07', icon: '🩺', title: '健康补贴', text: '所有玩家获得 ¥600 医疗补贴。',        effect: { type: 'allMoney', value: 600 } },
  { id: 'n08', icon: '🧧', title: '政府分红', text: '所有玩家获得 ¥2000！',               effect: { type: 'allMoney', value: 2000 } },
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
  characters: CHARACTERS.map(({ id, name, emoji, color, desc }) => ({ id, name, emoji, color, desc })),
  items: ITEMS.map(({ id, name, icon, cost, target, desc }) => ({ id, name, icon, cost, target, desc })),
};

module.exports = {
  START_MONEY, START_TICKETS, START_SALARY, MAX_TURNS, MAX_HOUSE, HOUSE_COST_RATE, RENT_RATES,
  CHARACTERS, TILES, GROUP_TILES, FATE_CARDS, NEWS_CARDS, ITEMS, CLIENT_CONFIG,
};
