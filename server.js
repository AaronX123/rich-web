// 大富翁·局域网 —— HTTP + Socket.IO 服务器
// 监听 0.0.0.0，手机开热点后，同一局域网内的浏览器访问 http://<本机IP>:3000 即可加入。

const http = require('http');
const path = require('path');
const os = require('os');
const express = require('express');
const { Server } = require('socket.io');
const { Game } = require('./game/engine');

const PORT = Number(process.env.PORT) || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server);
const game = new Game(io);

// 局域网游戏频繁更新，禁用静态资源强缓存，避免浏览器继续执行旧版客户端脚本
app.use(express.static(path.join(__dirname, 'public'), {
  etag: true,
  lastModified: true,
  setHeaders(res, filePath) {
    if (/\.(?:html?|js|css)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-store');
    }
  },
}));

app.get('/health', (req, res) => {
  res.json({ ok: true, players: game.state.players.length, phase: game.state.phase });
});

function reply(cb, result) { if (typeof cb === 'function') cb(result); }
const NO_SESSION = { ok: false, msg: '连接已失效，请刷新页面' };

// 列出本机可被局域网内其他设备访问的 IPv4 地址（按可信度排序：无线/有线网卡优先，跳过虚拟网卡与链路本地地址）
function lanAddresses() {
  const nets = os.networkInterfaces();
  const list = [];
  Object.keys(nets).forEach((name) => {
    const lower = String(name || '').toLowerCase();
    if (/^(rmnet|ccmni|dummy|tun|p2p)/.test(lower)) return;
    // 跳过虚拟机 / 容器等虚拟网卡，避免把好友地址指向不可达的 IP
    if (/vmnet|vmware|vbox|virtualbox|docker|virbr|vethernet|hyper-v|utun|wsl|br-/.test(lower)) return;
    (nets[name] || []).forEach((net) => {
      if (net.family !== 'IPv4' || net.internal) return;
      if (String(net.address).indexOf('169.254.') === 0) return;
      let score = 0;
      if (/wlan|swlan|wifi|wi-fi/.test(lower)) score += 4;
      else if (/eth|br|ap/.test(lower)) score += 2;
      if (net.address.indexOf('192.168.') === 0) score += 2;
      else if (net.address.indexOf('172.') === 0) score += 1;
      else if (net.address.indexOf('10.') === 0) score += 1;
      list.push({ name, address: net.address, score });
    });
  });
  list.sort((a, b) => b.score - a.score);
  return list;
}

io.on('connection', (socket) => {
  // 先告诉客户端当前服务器端口与可用的局域网 IP，用于在大厅展示「好友加入地址」
  // （放在 state 之前发：客户端首次渲染大厅时就能拿到正确 IP，避免先闪一下 127.0.0.1）
  const addr = server.address();
  socket.emit('netInfo', {
    port: (addr && addr.port) || PORT,
    addresses: lanAddresses().map((item) => item.address),
  });
  // 新连接同步一次完整状态
  socket.emit('state', game.serialize());

  // socket 与玩家身份分离：事件统一用稳定玩家 ID 操作（刷新/重连后身份不变）
  const withPlayer = (cb, fn) => {
    const playerId = game.playerIdForSocket(socket.id);
    if (!playerId) { reply(cb, NO_SESSION); return; }
    reply(cb, fn(playerId));
  };

  socket.on('join', (data, cb) => {
    reply(cb, game.addPlayer(socket.id, data && data.name, data && data.characterId));
  });

  // 刷新页面 / 短时断线重进：凭本地保存的 token 恢复原角色
  socket.on('resume', (data, cb) => {
    reply(cb, game.resumePlayer(socket.id, data && data.token));
  });

  socket.on('setMap', (mapId, cb) => {
    withPlayer(cb, (pid) => game.setMap(mapId, pid));
  });

  socket.on('setWinMoney', (amount, cb) => {
    withPlayer(cb, (pid) => game.setWinMoney(amount, pid));
  });

  socket.on('setDiceCount', (count, cb) => {
    withPlayer(cb, (pid) => game.setDiceCount(count, pid));
  });

  socket.on('setStartMoney', (amount, cb) => {
    withPlayer(cb, (pid) => game.setStartMoney(amount, pid));
  });

  socket.on('setStartSalary', (amount, cb) => {
    withPlayer(cb, (pid) => game.setStartSalary(amount, pid));
  });

  socket.on('startGame', (arg, cb) => {
    // 兼容两种调用：startGame(cb) 与 startGame(null, cb)
    const callback = typeof arg === 'function' ? arg : cb;
    withPlayer(callback, (pid) => game.startGame(pid));
  });

  socket.on('rollDice', (arg, cb) => {
    const callback = typeof arg === 'function' ? arg : cb;
    withPlayer(callback, (pid) => game.rollDice(pid));
  });

  socket.on('decideBuy', (yes, cb) => {
    withPlayer(cb, (pid) => game.decideBuy(pid, !!yes));
  });

  socket.on('decideBuild', (yes, cb) => {
    withPlayer(cb, (pid) => game.decideBuild(pid, !!yes));
  });

  socket.on('buildHouse', (tileIndex, cb) => {
    withPlayer(cb, (pid) => game.buildHouse(pid, Number(tileIndex)));
  });

  socket.on('buyItem', (itemId, cb) => {
    withPlayer(cb, (pid) => game.buyItem(pid, itemId));
  });

  socket.on('useItem', (payload, cb) => {
    const itemId = payload && payload.itemId;
    const targetId = payload && payload.targetId;
    const extra = payload && payload.steps != null ? { steps: payload.steps } : null;
    withPlayer(cb, (pid) => game.useItem(pid, itemId, targetId, extra));
  });

  socket.on('dismount', (arg, cb) => {
    const callback = typeof arg === 'function' ? arg : cb;
    withPlayer(callback, (pid) => game.dismount(pid));
  });

  socket.on('endTurn', (arg, cb) => {
    const callback = typeof arg === 'function' ? arg : cb;
    withPlayer(callback, (pid) => game.endTurn(pid));
  });

  socket.on('chat', (message) => {
    const playerId = game.playerIdForSocket(socket.id);
    if (playerId) game.chat(playerId, message);
  });

  socket.on('resetGame', (arg, cb) => {
    const callback = typeof arg === 'function' ? arg : cb;
    withPlayer(callback, (pid) => game.resetGame(pid));
  });

  // 断线先保留角色 5 分钟（刷新页面可立即恢复），超时才按离开处理
  socket.on('disconnect', () => game.disconnectPlayer(socket.id));
});

function printAddresses() {
  return lanAddresses().map(({ name, address }) => ({ name, address }));
}

// 启动监听：端口被占用时不再直接抛错崩溃
// 1) 若占用者就是本游戏服务器（/health 正常），提示已在运行并友好退出；
// 2) 若是其他程序占用，自动顺延尝试下一个端口。
const MAX_PORT_TRIES = 20;

function probeGameServer(port, done) {
  let finished = false;
  const finish = (value) => { if (!finished) { finished = true; done(value); } };
  const req = http.get({ host: '127.0.0.1', port, path: '/health', timeout: 1200 }, (res) => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => { body += chunk; });
    res.on('end', () => {
      try {
        const info = JSON.parse(body);
        const isOurs = res.statusCode === 200 && info && info.ok === true && typeof info.phase === 'string';
        finish(isOurs ? info : null);
      } catch (e) {
        finish(null);
      }
    });
  });
  req.on('timeout', () => { req.destroy(); finish(null); });
  req.on('error', () => finish(null));
}

function listenOn(port, triesLeft) {
  server.once('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
      probeGameServer(port, (info) => {
        if (info) {
          console.log('');
          console.log(`  ℹ️  检测到本游戏服务器已在端口 ${port} 运行（当前玩家 ${info.players} 人，阶段 ${info.phase}），无需重复启动。`);
          console.log(`  ➜ 直接打开:   http://localhost:${port}`);
          console.log('');
          process.exit(0);
        }
        if (triesLeft <= 0) {
          console.error('');
          console.error(`  ❌ 端口 ${port} 已被其他程序占用且自动顺延失败，请先释放该端口，或手动指定：`);
          console.error(`     PORT=3100 node server.js`);
          console.error('');
          process.exit(1);
        }
        const nextPort = port + 1;
        console.warn(`  ⚠️  端口 ${port} 已被其他程序占用，自动改用端口 ${nextPort} ...`);
        listenOn(nextPort, triesLeft - 1);
      });
      return;
    }
    console.error('');
    console.error('  ❌ 服务器启动失败：', err && err.message ? err.message : err);
    console.error('');
    process.exit(1);
  });

  server.removeAllListeners('listening');
  server.once('listening', () => {
    const actualPort = server.address().port;
    console.log('');
    console.log('  🎲 大富翁·局域网 服务器已启动');
    console.log(`  ➜ 本机访问:   http://localhost:${actualPort}`);
    printAddresses().forEach(({ name, address }) => {
      console.log(`  ➜ 局域网访问: http://${address}:${actualPort}   (${name})`);
    });
    console.log('  提示：手机开热点后，其他设备连接该热点，用上面的局域网地址访问即可。');
    console.log('');
  });
  server.listen(port, '0.0.0.0');
}

listenOn(PORT, MAX_PORT_TRIES);
