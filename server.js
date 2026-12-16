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

io.on('connection', (socket) => {
  // 新连接先同步一次完整状态
  socket.emit('state', game.serialize());

  const reply = (cb, result) => { if (typeof cb === 'function') cb(result); };

  socket.on('join', (data, cb) => {
    reply(cb, game.addPlayer(socket.id, data && data.name, data && data.characterId));
  });

  socket.on('setMap', (mapId, cb) => {
    reply(cb, game.setMap(mapId, socket.id));
  });

  socket.on('setWinMoney', (amount, cb) => {
    reply(cb, game.setWinMoney(amount, socket.id));
  });

  socket.on('setDiceCount', (count, cb) => {
    reply(cb, game.setDiceCount(count, socket.id));
  });

  socket.on('setStartMoney', (amount, cb) => {
    reply(cb, game.setStartMoney(amount, socket.id));
  });

  socket.on('setStartSalary', (amount, cb) => {
    reply(cb, game.setStartSalary(amount, socket.id));
  });

  socket.on('startGame', (arg, cb) => {
    // 兼容两种调用：startGame(cb) 与 startGame(null, cb)
    const callback = typeof arg === 'function' ? arg : cb;
    reply(callback, game.startGame(socket.id));
  });

  socket.on('rollDice', (arg, cb) => {
    const callback = typeof arg === 'function' ? arg : cb;
    reply(callback, game.rollDice(socket.id));
  });

  socket.on('decideBuy', (yes, cb) => {
    reply(cb, game.decideBuy(socket.id, !!yes));
  });

  socket.on('decideBuild', (yes, cb) => {
    reply(cb, game.decideBuild(socket.id, !!yes));
  });

  socket.on('buildHouse', (tileIndex, cb) => {
    reply(cb, game.buildHouse(socket.id, Number(tileIndex)));
  });

  socket.on('buyItem', (itemId, cb) => {
    reply(cb, game.buyItem(socket.id, itemId));
  });

  socket.on('useItem', (payload, cb) => {
    const itemId = payload && payload.itemId;
    const targetId = payload && payload.targetId;
    reply(cb, game.useItem(socket.id, itemId, targetId));
  });

  socket.on('endTurn', (arg, cb) => {
    const callback = typeof arg === 'function' ? arg : cb;
    reply(callback, game.endTurn(socket.id));
  });

  socket.on('chat', (message) => game.chat(socket.id, message));

  socket.on('resetGame', (arg, cb) => {
    const callback = typeof arg === 'function' ? arg : cb;
    reply(callback, game.resetGame(socket.id));
  });

  socket.on('disconnect', () => game.removePlayer(socket.id));
});

function printAddresses() {
  const nets = os.networkInterfaces();
  const list = [];
  Object.keys(nets).forEach((name) => {
    (nets[name] || []).forEach((net) => {
      if (net.family === 'IPv4' && !net.internal) list.push({ name, address: net.address });
    });
  });
  return list;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('  🎲 大富翁·局域网 服务器已启动');
  console.log(`  ➜ 本机访问:   http://localhost:${PORT}`);
  printAddresses().forEach(({ name, address }) => {
    console.log(`  ➜ 局域网访问: http://${address}:${PORT}   (${name})`);
  });
  console.log('  提示：手机开热点后，其他设备连接该热点，用上面的局域网地址访问即可。');
  console.log('');
});
