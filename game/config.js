// 大富翁·局域网 —— 游戏静态数据配置
// 修改本文件即可调整地图、地产、命运卡、事件卡与道具。

// ---------- 全局平衡参数 ----------
const START_MONEY = 50000;   // 初始资金（默认 5 万）
const START_TICKETS = 30;    // 初始点券
const START_SALARY = 10000;  // 经过起点工资（默认 1 万）
const MAX_TURNS = 200;       // 回合上限（到达后按总资产决胜）
const MAX_HOUSE = 5;         // 地产最高等级
const HOUSE_COST_RATE = 0.5; // 每级建造费用 = 地价 * 该系数
const MIN_WIN_MONEY = 30000; // 自定义资金胜利目标的下限（需高于初始资金含角色加成）
const MAX_WIN_MONEY = 999999999;
const DICE_OPTIONS = [1, 2, 3]; // 大厅可选的每回合骰子数量
const DEFAULT_DICE = 2;         // 默认 2 颗骰子

// 大厅可设置的初始资金与经过起点工资
const MIN_START_MONEY = 10000;     // 初始资金下限
const MAX_START_MONEY = 200000;    // 初始资金上限
const START_MONEY_OPTIONS = [10000, 20000, 30000, 50000, 100000];
const MIN_START_SALARY = 0;        // 经过起点工资下限（0 = 无工资）
const MAX_START_SALARY = 50000;    // 经过起点工资上限
const START_SALARY_OPTIONS = [1000, 2000, 3000, 5000, 10000];
const RICH_START_BONUS = 8000;     // 钱夫人技能：初始资金额外加成
const START_SALARY_BONUS = 1500;   // 阿土伯技能：经过起点额外工资
// 资源版本号：客户端脚本/样式引用与服务器状态不一致时，浏览器会自动刷新拿新版本
const ASSET_VERSION = '20261217g';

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
  { id: 'umi',      name: '乌咪',     emoji: '🌀', color: '#e77c08', desc: '放置的地雷/定时炸弹让对手多住院 1 回合', skill: 'trapBoost', avatar: '/assets/chars/umi.png' },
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

// 中国之旅地图：26 块可购买城市地块（6 个色区：华东、西部各 5 座，华北、东北、华中、华南各 4 座）+ 14 个特殊格，无休息格、无税金格。
// 地价不再按顺时针递增，而是按城市经济排名定价（一线城市最高，旅游/三线城市较低），
// 过路费 = 地价 × 租金倍率，因此自动随城市排名变化。
// 中国之旅城市地标图标：由 landmarks SVG 提供（public/assets/cities/*.svg）
const cityImage = (slug) => `/assets/cities/${slug}.svg`;

const CHINA_TILE_SPECS = [
  { type: 'start',    name: '北京·起点', icon: '🏁', image: cityImage('beijing'), landmark: '天安门' },                             // 0  左上角
  { type: 'property', name: '北京',   group: 'red',    price: 6000, icon: '🏯', image: cityImage('beijing'), landmark: '天安门' }, // 1  华北
  { type: 'property', name: '天津',   group: 'red',    price: 4200, icon: '🎡', image: cityImage('tianjin'), landmark: '天津之眼' }, // 2
  { type: 'fate',     name: '命运',   icon: '🍀' },                                 // 3
  { type: 'property', name: '石家庄', group: 'red',    price: 2600, icon: '🏭', image: cityImage('shijiazhuang'), landmark: '赵州桥' }, // 4
  { type: 'property', name: '承德',   group: 'red',    price: 2000, icon: '🏛️', image: cityImage('chengde'), landmark: '避暑山庄' }, // 5
  { type: 'property', name: '沈阳',   group: 'orange', price: 3400, icon: '🏭', image: cityImage('shenyang'), landmark: '沈阳故宫' }, // 6  东北
  { type: 'news',     name: '事件',   icon: '📰' },                                 // 7
  { type: 'property', name: '大连',   group: 'orange', price: 3600, icon: '⚓', image: cityImage('dalian'), landmark: '星海湾大桥' }, // 8
  { type: 'property', name: '长春',   group: 'orange', price: 2800, icon: '🚗', image: cityImage('changchun'), landmark: '电影城' }, // 9
  { type: 'jail',     name: '监狱',   icon: '🚔' },                                 // 10 右上角
  { type: 'property', name: '哈尔滨', group: 'orange', price: 3000, icon: '❄️', image: cityImage('harbin'), landmark: '圣索菲亚教堂' }, // 11
  { type: 'shop',     name: '商店',   icon: '🛒' },                                 // 12
  { type: 'property', name: '上海',   group: 'yellow', price: 6200, icon: '🏙️', image: cityImage('shanghai'), landmark: '东方明珠' }, // 13 华东
  { type: 'property', name: '宁波',   group: 'yellow', price: 4600, icon: '⛵', image: cityImage('ningbo'), landmark: '天一阁' }, // 14
  { type: 'property', name: '南京',   group: 'yellow', price: 4600, icon: '🏯', image: cityImage('nanjing'), landmark: '夫子庙' }, // 15
  { type: 'property', name: '苏州',   group: 'yellow', price: 4600, icon: '🌸', image: cityImage('suzhou'), landmark: '虎丘塔' }, // 16
  { type: 'fate',     name: '命运',   icon: '🍀' },                                 // 17
  { type: 'property', name: '杭州',   group: 'yellow', price: 5000, icon: '🌿', image: cityImage('hangzhou'), landmark: '雷峰塔' }, // 18
  { type: 'shop',     name: '商店',   icon: '🛒' },                                 // 19
  { type: 'hospital', name: '医院',   icon: '🏥' },                                 // 20 右下角
  { type: 'property', name: '武汉',   group: 'green',  price: 4400, icon: '🌉', image: cityImage('wuhan'), landmark: '黄鹤楼' }, // 21 华中
  { type: 'property', name: '长沙',   group: 'green',  price: 3800, icon: '🏞️', image: cityImage('changsha'), landmark: '爱晚亭' }, // 22
  { type: 'news',     name: '事件',   icon: '📰' },                                 // 23
  { type: 'property', name: '郑州',   group: 'green',  price: 3800, icon: '🚄', image: cityImage('zhengzhou'), landmark: '二七纪念塔' }, // 24
  { type: 'property', name: '合肥',   group: 'green',  price: 3600, icon: '🏙️', image: cityImage('hefei'), landmark: '天鹅湖' }, // 25
  { type: 'property', name: '广州',   group: 'blue',   price: 5600, icon: '🌴', image: cityImage('guangzhou'), landmark: '广州塔' }, // 26 华南
  { type: 'fate',     name: '命运',   icon: '🍀' },                                 // 27
  { type: 'property', name: '深圳',   group: 'blue',   price: 5800, icon: '🏢', image: cityImage('shenzhen'), landmark: '平安金融中心' }, // 28
  { type: 'property', name: '厦门',   group: 'blue',   price: 3600, icon: '🏝️', image: cityImage('xiamen'), landmark: '双子塔' }, // 29
  { type: 'lottery',  name: '抽奖',   icon: '🎁' },                                 // 30 左下角
  { type: 'property', name: '福州',   group: 'blue',   price: 3200, icon: '🌊', image: cityImage('fuzhou'), landmark: '三坊七巷' }, // 31
  { type: 'property', name: '成都',   group: 'purple', price: 4800, icon: '🐼', image: cityImage('chengdu'), landmark: '大熊猫' }, // 32 西部
  { type: 'fate',     name: '命运',   icon: '🍀' },                                 // 33
  { type: 'property', name: '拉萨',   group: 'purple', price: 3000, icon: '🛕', image: cityImage('lhasa'), landmark: '布达拉宫' }, // 34
  { type: 'property', name: '重庆',   group: 'purple', price: 4400, icon: '🏔️', image: cityImage('chongqing'), landmark: '洪崖洞' }, // 35
  { type: 'property', name: '西安',   group: 'purple', price: 4200, icon: '🏯', image: cityImage('xian'), landmark: '大雁塔' }, // 36
  { type: 'news',     name: '事件',   icon: '📰' },                                 // 37
  { type: 'property', name: '昆明',   group: 'purple', price: 3200, icon: '🌺', image: cityImage('kunming'), landmark: '石林' }, // 38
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
    desc: '26 座城市按排名定价：北京 · 上海 · 深圳 · 广州 · 成都 · 杭州',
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

// ---------- 命运 / 新闻卡面 ----------
// 卡面取自大富翁4原始素材 Data#441..516（新闻 = 441 + 新闻号；命运 = 0x475fb4 插图表的 Data 资源号，
// 与参考实现 rich4-renew-app/game/src/ui/screens/news.ts 的 FATE_PICS 一致），裁切压缩为 webp。
const FATE_PICS = [
  477, 478, 479, 480, 481, 482, 483, 484, 485, 486, 487, 488, 489, 490, 491, 492, 493,
  494, 495, 496, 497, 497, 497, 498, 498, 499, 500, 501, 501, 501, 502, 503, 504,
  505, 506, 507, 508,
];
const fateCardImage = (t) => `/assets/cards/card-${String(FATE_PICS[t] || 477).padStart(4, '0')}.webp`;
const newsCardImage = (t) => `/assets/cards/card-${String(441 + t).padStart(4, '0')}.webp`;

// ---------- 命运卡（对齐大富翁4 v3.11：37 张循环牌堆，含 4 张坐牢事件） ----------
// 大富翁4 原版没有股票/存款/交通工具/神明等系统的事件，已按本游戏规则做等效映射，
// 文案中会明确写出实际效果；抽牌机制（洗牌一次、循环抽取、不满足条件的牌跳过并消耗）与原版一致。
const FATE_CARDS = [
  { id: 'f00', icon: '🏚️', title: '强制拆除房屋', text: '名下 1 栋有房屋的地产被强制拆除（建筑等级清零），按建筑价值获得补偿。', effect: { type: 'demolishOwn', requires: 'ownBuilt' }, image: fateCardImage(0) },
  { id: 'f01', icon: '📜', title: '强制征收土地', text: '名下 1 处空地（无建筑）被政府强制征收，按当前地价获得补偿。', effect: { type: 'expropriateOwn', requires: 'ownEmpty' }, image: fateCardImage(1) },
  { id: 'f02', icon: '🏦', title: '被冒名贷款', text: '遭人冒名贷款，须偿还 ¥10,000。', effect: { type: 'money', value: -10000 }, image: fateCardImage(2) },
  { id: 'f03', icon: '🧾', title: '支票跳票', text: '支票跳票，被银行拒绝往来，暂停 1 回合。', effect: { type: 'skip', turns: 1 }, image: fateCardImage(3) },
  { id: 'f04', icon: '💻', title: '侵入银行电脑', text: '侵入银行电脑，盗取每位对手 10% 的现金。', effect: { type: 'stealPercent', rate: 0.1 }, image: fateCardImage(4) },
  { id: 'f05', icon: '🎂', title: '生日快乐', text: '每位对手随机送你 1 个道具；没有道具的对手改送 ¥800 红包。', effect: { type: 'birthdayGift', fallbackMoney: 800 }, image: fateCardImage(5) },
  { id: 'f06', icon: '✈️', title: '出国观光', text: '被迫出国观光 3 天，暂停 3 回合。', effect: { type: 'skip', turns: 3 }, image: fateCardImage(6) },
  { id: 'f07', icon: '👽', title: '被外星人绑架', text: '被外星人绑架 3 天，暂停 3 回合。', effect: { type: 'skip', turns: 3 }, image: fateCardImage(7) },
  { id: 'f08', icon: '📉', title: '违约交割', text: '违约交割，损失 10% 现金。', effect: { type: 'moneyPercent', rate: -0.1 }, image: fateCardImage(8) },
  { id: 'f09', icon: '💹', title: '变卖股票求现', text: '变卖所有道具求现：每个道具按原价 ×100 折算为现金。', effect: { type: 'sellAllItems', to: 'money', rate: 100, requires: 'hasItems' }, image: fateCardImage(9) },
  { id: 'f10', icon: '🛵', title: '机车被偷', text: '机车被偷，随机失去 1 个道具。', effect: { type: 'loseItem', count: 1, requires: 'hasItems' }, image: fateCardImage(10) },
  { id: 'f11', icon: '🚗', title: '汽车撞电线杆', text: '汽车撞电线杆全毁，失去 2 个道具（不足则全部失去）。', effect: { type: 'loseItem', count: 2, requires: 'hasItems' }, image: fateCardImage(11) },
  { id: 'f12', icon: '🕳️', title: '掉进水沟', text: '掉进水沟就医，住院 3 天。', effect: { type: 'hospital', days: 3 }, image: fateCardImage(12) },
  { id: 'f13', icon: '🩹', title: '骑机车摔伤', text: '骑机车摔伤，住院 3 天。', effect: { type: 'hospital', days: 3 }, image: fateCardImage(13) },
  { id: 'f14', icon: '🚦', title: '行人闯越马路', text: '行人闯越马路，罚款 ¥3,000。', effect: { type: 'money', value: -3000 }, image: fateCardImage(14) },
  { id: 'f15', icon: '⛑️', title: '骑机车未戴安全帽', text: '骑机车未戴安全帽，罚款 ¥3,000。', effect: { type: 'money', value: -3000 }, image: fateCardImage(15) },
  { id: 'f16', icon: '🏎️', title: '汽车超速', text: '汽车超速，罚款 ¥3,000。', effect: { type: 'money', value: -3000 }, image: fateCardImage(16) },
  { id: 'f17', icon: '🍽️', title: '请所有人吃大餐', text: '请所有人吃大餐，花费 ¥6,000。', effect: { type: 'money', value: -6000 }, image: fateCardImage(17) },
  { id: 'f18', icon: '🗑️', title: '乱丢垃圾', text: '乱丢垃圾，罚款 ¥600。', effect: { type: 'money', value: -600 }, image: fateCardImage(18) },
  { id: 'f19', icon: '🐶', title: '小狗随地便溺', text: '小狗随地便溺，罚款 ¥1,500。', effect: { type: 'money', value: -1500 }, image: fateCardImage(19) },
  { id: 'f20', icon: '💵', title: '路边捡到钱', text: '路边捡到钱，获得 ¥1,000。', effect: { type: 'money', value: 1000 }, image: fateCardImage(20) },
  { id: 'f21', icon: '💵', title: '路边捡到钱', text: '路边捡到钱，获得 ¥2,000。', effect: { type: 'money', value: 2000 }, image: fateCardImage(21) },
  { id: 'f22', icon: '💵', title: '路边捡到钱', text: '路边捡到钱，获得 ¥3,000。', effect: { type: 'money', value: 3000 }, image: fateCardImage(22) },
  { id: 'f23', icon: '👛', title: '遗失钱包', text: '遗失钱包，损失 ¥1,000。', effect: { type: 'money', value: -1000 }, image: fateCardImage(23) },
  { id: 'f24', icon: '👛', title: '遗失钱包', text: '遗失钱包，损失 ¥2,000。', effect: { type: 'money', value: -2000 }, image: fateCardImage(24) },
  { id: 'f25', icon: '🏠', title: '意外获得遗产', text: '意外获得遗产，获得 ¥10,000。', effect: { type: 'money', value: 10000 }, image: fateCardImage(25) },
  { id: 'f26', icon: '💸', title: '被倒会', text: '被倒会，损失 ¥8,000。', effect: { type: 'money', value: -8000 }, image: fateCardImage(26) },
  { id: 'f27', icon: '🧾', title: '发票中奖', text: '发票中奖，获得 ¥4,000。', effect: { type: 'money', value: 4000 }, image: fateCardImage(27) },
  { id: 'f28', icon: '🧾', title: '发票中奖', text: '发票中奖，获得 ¥6,000。', effect: { type: 'money', value: 6000 }, image: fateCardImage(28) },
  { id: 'f29', icon: '🧾', title: '发票中奖', text: '发票中奖，获得 ¥8,000。', effect: { type: 'money', value: 8000 }, image: fateCardImage(29) },
  { id: 'f30', icon: '🛡️', title: '缴交保险金', text: '缴交保险金 ¥5,000。', effect: { type: 'money', value: -5000 }, image: fateCardImage(30) },
  { id: 'f31', icon: '🛡️', title: '领取保险金', text: '领取保险金，获得 ¥5,000。', effect: { type: 'money', value: 5000 }, image: fateCardImage(31) },
  { id: 'f32', icon: '📦', title: '变卖卡片道具', text: '变卖全部道具，按原价全额折算为点券。', effect: { type: 'sellAllItems', to: 'tickets', rate: 1 }, image: fateCardImage(32) },
  { id: 'f33', icon: '🚔', title: '酒醉大闹警局', text: '酒醉大闹警局，坐牢 3 天。', effect: { type: 'jail', days: 3 }, image: fateCardImage(33) },
  { id: 'f34', icon: '🚔', title: '妨碍风化', text: '妨碍风化，坐牢 5 天。', effect: { type: 'jail', days: 5 }, image: fateCardImage(34) },
  { id: 'f35', icon: '🚔', title: '走私毒品', text: '走私毒品，坐牢 7 天。', effect: { type: 'jail', days: 7 }, image: fateCardImage(35) },
  { id: 'f36', icon: '🚔', title: '贩卖大补帖', text: '贩卖大补帖，坐牢 9 天。', effect: { type: 'jail', days: 9 }, image: fateCardImage(36) },
];

// ---------- 新闻事件卡（对齐大富翁4 v3.11：36 张循环牌堆，影响全体/全局） ----------
// 大富翁4 原版中依赖股票、企业、银行存款的事件，已映射为本游戏可实现的等效效果。
const NEWS_CARDS = [
  { id: 'n00', icon: '🔓', title: '囚犯无罪开释', text: '所有在狱玩家立即出狱。', effect: { type: 'releaseStatus', status: 'jail', requires: 'anyJailed' }, image: newsCardImage(0) },
  { id: 'n01', icon: '⛓️', title: '囚犯延长刑期', text: '所有在狱玩家刑期延长 3 天。', effect: { type: 'extendStatus', status: 'jail', days: 3, requires: 'anyJailed' }, image: newsCardImage(1) },
  { id: 'n02', icon: '🏥', title: '病患提前出院', text: '所有住院玩家立即出院。', effect: { type: 'releaseStatus', status: 'hospital', requires: 'anyHospitalized' }, image: newsCardImage(2) },
  { id: 'n03', icon: '🛏️', title: '延长住院', text: '所有住院玩家住院时间延长 3 天。', effect: { type: 'extendStatus', status: 'hospital', days: 3, requires: 'anyHospitalized' }, image: newsCardImage(3) },
  { id: 'n04', icon: '👽', title: '外星人攻打地球', text: '随机一处有建筑的地产被夷为无主空地；该地块附近 2 格内的玩家住院 3 天。', effect: { type: 'alienAttack', radius: 2, days: 3, requires: 'anyBuilt' }, image: newsCardImage(4) },
  { id: 'n05', icon: '👾', title: '外星怪兽摧毁建筑一栋', text: '随机一处有建筑的地产被夷为无主空地（连地主一起清空）。', effect: { type: 'clearRandomBuilt', requires: 'anyBuilt' }, image: newsCardImage(5) },
  { id: 'n06', icon: '📈', title: '地段地价上涨', text: '随机一处地产地价上涨 30%。', effect: { type: 'priceChange', factor: 1.3 }, image: newsCardImage(6) },
  { id: 'n07', icon: '🔨', title: '公开拍卖公有土地', text: '随机一块无主土地公开拍卖，由最富有的玩家按 1.5 倍地价竞得（钱款归银行）。', effect: { type: 'auctionLand', factor: 1.5, requires: 'anyUnowned' }, image: newsCardImage(7) },
  { id: 'n08', icon: '🏆', title: '表扬第一大地主', text: '拥有地产数量最多的玩家获得奖金 ¥10,000。', effect: { type: 'landlordMost', value: 10000, requires: 'anyOwned' }, image: newsCardImage(8) },
  { id: 'n09', icon: '🎁', title: '补助土地最少者', text: '拥有地产数量最少的玩家获得补助 ¥5,000。', effect: { type: 'landlordLeast', value: 5000, requires: 'anyOwned' }, image: newsCardImage(9) },
  { id: 'n10', icon: '💹', title: '表扬股市大户', text: '现金最多的玩家获得奖金 ¥10,000。', effect: { type: 'richestGain', value: 10000 }, image: newsCardImage(10) },
  { id: 'n11', icon: '🏛️', title: '所得税', text: '所有玩家缴纳现金 5% 的所得税。', effect: { type: 'taxCash', rate: 0.05 }, image: newsCardImage(11) },
  { id: 'n12', icon: '🏠', title: '地价税', text: '所有玩家按地产总值（地价 + 建筑价值）缴纳 5% 的税金。', effect: { type: 'taxProperty', rate: 0.05 }, image: newsCardImage(12) },
  { id: 'n13', icon: '📊', title: '证交税', text: '所有玩家缴纳现金 3% 的交易税。', effect: { type: 'taxCash', rate: 0.03 }, image: newsCardImage(13) },
  { id: 'n14', icon: '👻', title: '闹鬼，地价下跌', text: '随机一处地产地价下跌 30%。', effect: { type: 'priceChange', factor: 0.7 }, image: newsCardImage(14) },
  { id: 'n15', icon: '💥', title: '瓦斯爆炸', text: '随机一处有建筑的地产降 1 级。', effect: { type: 'levelDownRandom', requires: 'anyBuilt' }, image: newsCardImage(15) },
  { id: 'n16', icon: '🌧️', title: '豪雨，行人停一回合', text: '所有玩家停留 1 回合。', effect: { type: 'allSkip', turns: 1 }, image: newsCardImage(16) },
  { id: 'n17', icon: '🚗', title: '交通阻塞', text: '所有玩家停留 1 回合。', effect: { type: 'allSkip', turns: 1 }, image: newsCardImage(17) },
  { id: 'n18', icon: '🌋', title: '强烈地震', text: '随机一处有建筑的地产所在街区全部降 1 级。', effect: { type: 'streetLevelDown', requires: 'anyBuilt' }, image: newsCardImage(18) },
  { id: 'n19', icon: '🌊', title: '山洪，土地流失', text: '随机一处有主地产被冲毁，变为无主空地。', effect: { type: 'clearOwned', requires: 'anyOwned' }, image: newsCardImage(19) },
  { id: 'n20', icon: '🌀', title: '超级台风', text: '随机一处有建筑的地产为中心，周围 2 格内的地产各降 1 级。', effect: { type: 'typhoon', radius: 2, requires: 'anyBuilt' }, image: newsCardImage(20) },
  { id: 'n21', icon: '🌪️', title: '龙卷风', text: '随机一处有建筑的地产降 1 级。', effect: { type: 'levelDownRandom', requires: 'anyBuilt' }, image: newsCardImage(21) },
  { id: 'n22', icon: '🏦', title: '银行停止放款', text: '银行银根紧缩，所有玩家暂停 1 回合。', effect: { type: 'allSkip', turns: 1 }, image: newsCardImage(22) },
  { id: 'n23', icon: '💰', title: '储金红利 10%', text: '所有玩家获得现金 10% 的红利。', effect: { type: 'dividend', rate: 0.1 }, image: newsCardImage(23) },
  { id: 'n24', icon: '📉', title: '股市崩盘', text: '所有玩家损失 ¥1,200。', effect: { type: 'allMoney', value: -1200 }, image: newsCardImage(24) },
  { id: 'n25', icon: '📈', title: '股市全面上涨', text: '所有玩家获得 ¥1,500。', effect: { type: 'allMoney', value: 1500 }, image: newsCardImage(25) },
  { id: 'n26', icon: '⏸️', title: '股市暂停交易', text: '所有玩家暂停 1 回合。', effect: { type: 'allSkip', turns: 1 }, image: newsCardImage(26) },
  { id: 'n27', icon: '🔒', title: '个股停牌', text: '随机一名玩家被停牌，暂停 1 回合。', effect: { type: 'singleSkip', turns: 1 }, image: newsCardImage(27) },
  { id: 'n28', icon: '🔓', title: '个股恢复上市', text: '随机一名被停留的玩家恢复行动。', effect: { type: 'singleResume', requires: 'anySkipped' }, image: newsCardImage(28) },
  { id: 'n29', icon: '🚔', title: '企业违法超贷', text: '现金最多的玩家被关进监狱 5 天。', effect: { type: 'richestJail', days: 5 }, image: newsCardImage(29) },
  { id: 'n30', icon: '🏭', title: '工厂排污罚款', text: '现金最多的玩家被罚款 ¥3,000。', effect: { type: 'richestPay', value: 3000 }, image: newsCardImage(30) },
  { id: 'n31', icon: '🌏', title: '海外投资获利', text: '所有玩家获得 ¥2,000 收益。', effect: { type: 'allMoney', value: 2000 }, image: newsCardImage(31) },
  { id: 'n32', icon: '🌏', title: '海外投资亏损', text: '所有玩家损失 ¥2,000。', effect: { type: 'allMoney', value: -2000 }, image: newsCardImage(32) },
  { id: 'n33', icon: '⛰️', title: '违规开发山坡地', text: '随机一处有主地产的业主被罚款 ¥2,000。', effect: { type: 'ownerFine', value: 2000, requires: 'anyOwned' }, image: newsCardImage(33) },
  { id: 'n34', icon: '🔊', title: '制造噪音', text: '所有玩家损失 ¥500。', effect: { type: 'allMoney', value: -500 }, image: newsCardImage(34) },
  { id: 'n35', icon: '🏢', title: '企业获利倍增', text: '现金最多的玩家获得 ¥5,000 红利。', effect: { type: 'richestGain', value: 5000 }, image: newsCardImage(35) },
];

// ---------- 道具卡 ----------
const ITEMS = [
  // 参照《大富翁4》道具商店（05-tools-and-shop.md §1、§8）：
  // 机器娃娃(15)、地雷(25)、定时炸弹(25)、遥控骰子(30)、机车(60)、汽车(100)、飞弹(30)、乌龟(20)
  // 原版的路障、恶魔、天使已下架；价格按本作点券经济做了适配。
  { id: 'robot',      name: '机器娃娃', icon: '🤖', cost: 15,  target: false, desc: '前进 9 格，并清除沿途的路障、地雷与定时炸弹' },
  { id: 'mine',       name: '地雷',     icon: '💣', cost: 25,  target: false, desc: '在当前格放置地雷，停在该格的玩家爆炸并住院 3 回合' },
  { id: 'timebomb',   name: '定时炸弹', icon: '⏱️', cost: 25,  target: false, desc: '在当前格放置定时炸弹：踩中者携带并倒计时 38 步，归零爆炸（住院 5 回合、脚下地块降 1 级），途中遇到其他玩家会转移' },
  { id: 'remoteDice', name: '遥控骰子', icon: '🎲', cost: 30,  target: false, desc: '掷骰前使用：指定 1~6 点，本回合直接按该点数前进（单颗骰）' },
  { id: 'bike',       name: '机车',     icon: '🛵', cost: 60,  target: false, desc: '骑上机车：之后每回合掷 2 颗骰子（入狱、住院或被炸会毁车）' },
  { id: 'car',        name: '汽车',     icon: '🚗', cost: 100, target: false, desc: '开上汽车：之后每回合掷 3 颗骰子（入狱、住院或被炸会毁车）' },
  { id: 'missile',    name: '飞弹',     icon: '🚀', cost: 30,  target: true,  desc: '目标损失 ¥1000 并住院 2 回合' },
  { id: 'turtle',     name: '乌龟',     icon: '🐢', cost: 20,  target: true,  desc: '目标跳过接下来 2 个回合' },
];

// 发送给浏览器的只读配置
const CLIENT_CONFIG = {
  assetVersion: ASSET_VERSION,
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
    minStartMoney: MIN_START_MONEY,
    maxStartMoney: MAX_START_MONEY,
    startMoneyOptions: START_MONEY_OPTIONS,
    minStartSalary: MIN_START_SALARY,
    maxStartSalary: MAX_START_SALARY,
    startSalaryOptions: START_SALARY_OPTIONS,
    richStartBonus: RICH_START_BONUS,
    startSalaryBonus: START_SALARY_BONUS,
  },
};

module.exports = {
  START_MONEY, START_TICKETS, START_SALARY, MAX_TURNS, MAX_HOUSE, HOUSE_COST_RATE, RENT_RATES,
  MIN_WIN_MONEY, MAX_WIN_MONEY, WIN_CONDITIONS, DICE_OPTIONS, DEFAULT_DICE,
  MIN_START_MONEY, MAX_START_MONEY, START_MONEY_OPTIONS,
  MIN_START_SALARY, MAX_START_SALARY, START_SALARY_OPTIONS,
  RICH_START_BONUS, START_SALARY_BONUS, ASSET_VERSION,
  CHARACTERS, TILES, GROUP_TILES, FATE_CARDS, NEWS_CARDS, ITEMS, CLIENT_CONFIG,
  MAPS, MAP_LIST, DEFAULT_MAP, getMap,
};
