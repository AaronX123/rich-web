/* 大富翁·局域网 —— 音频引擎（参考大富翁4）
 *
 * 大富翁4（docs/rules/12-audio.md）：
 *  - 背景音乐 8 首轮播：RICH08、RICH16–RICH22（0x47e773），播完自动下一首；
 *  - 画面主题曲循环：标题 MIDI01、商店/结局 MIDI07（0x47e793），商店关闭后从原位置续播背景曲；
 *  - 音效按槽位表：界面悬停/点击/确定/取消/错误，掷骰、行进、买地、升级、过路费、特殊格、点券、卡片、破产、结束等。
 *  - 角色语音（Speaking.mkf，号码表见 voices.js）：同一时间只念一句，新的一句先停掉旧的；沿用“音效”开关与音量。
 *
 * 本文件只负责播放与“音乐 / 音效”开关（localStorage 持久化），不依赖其他脚本。
 * 浏览器自动播放策略：首次点击/按键后解锁，之后按对局场景自动切换音乐。
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'richAudioSettings';

  // 原版 0x47e773：八首背景音乐按顺序轮播
  const BGM_TRACKS = ['rich08', 'rich16', 'rich17', 'rich18', 'rich19', 'rich20', 'rich21', 'rich22'];
  // 原版画面主题曲（只取本游戏用到的）：标题 MIDI01、商店/结局 MIDI07
  const THEMES = { lobby: 'midi01', shop: 'midi07', over: 'midi07' };
  const MUSIC_BASE = '/assets/audio/music/';
  const SFX_BASE = '/assets/audio/';

  const MUSIC_VOLUME = 0.38;
  const SFX_VOLUME = 0.6;
  const FADE_MS = 260;

  // ---------- 设置（音乐 / 音效开关，持久化到 localStorage） ----------
  const settings = { music: true, sfx: true };
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      if (typeof raw.music === 'boolean') settings.music = raw.music;
      if (typeof raw.sfx === 'boolean') settings.sfx = raw.sfx;
    }
  } catch (e) { /* 隐私模式等情况使用默认值 */ }

  function saveSettings() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
  }

  // ---------- 音效 ----------
  // 与原版一致：同一个音效重复触发从头开始，不同音效可同时响
  const sfxCache = {};
  function sfx(name) {
    if (!settings.sfx || !name) return;
    try {
      let a = sfxCache[name];
      if (!a) {
        a = new Audio(SFX_BASE + name + '.m4a');
        a.preload = 'auto';
        sfxCache[name] = a;
      }
      a.volume = SFX_VOLUME;
      a.muted = false;
      try { a.currentTime = 0; } catch (e) { /* 未加载完成时忽略 */ }
      const p = a.play();
      if (p && p.catch) p.catch(function () {});
    } catch (e) { /* 忽略音频错误 */ }
  }

  // ---------- 角色语音（大富翁4 Speaking.mkf） ----------
  // 原版规则（docs/rules/12-audio.md §3.1）：同一时间只念一句，新的一句先停掉旧的；语音沿用“音效”开关与音量。
  // 素材：/assets/audio/voice/NNNN.m4a（编号 0000~1373），由 voices.js 给出每个角色 / 事件 / 道具的号码。
  const VOICE_BASE = '/assets/audio/voice/';
  let voiceEl = null;
  let channelToken = 0;   // 语音通道令牌：每次新语音 / 语音序列 / 停止都会让旧的失效
  let voiceDone = null;   // 当前句的收尾函数（播完 / 出错 / 被打断时调用一次）
  let voiceFallbackTimer = null;
  let currentVoiceId = null;
  let lastVoiceId = null;

  function pad4(n) {
    let s = String(n);
    while (s.length < 4) s = '0' + s;
    return s;
  }

  function ensureVoiceEl() {
    if (voiceEl) return voiceEl;
    voiceEl = new Audio();
    voiceEl.preload = 'auto';
    voiceEl.addEventListener('ended', function () {
      if (voiceDone) voiceDone(true);
    });
    voiceEl.addEventListener('error', function () {
      if (voiceDone) voiceDone(false);
    });
    return voiceEl;
  }

  // 停掉正在念的一句（会触发它的结束回调，返回 false）
  function haltVoice() {
    if (voiceFallbackTimer) {
      clearTimeout(voiceFallbackTimer);
      voiceFallbackTimer = null;
    }
    if (voiceEl && !voiceEl.paused) {
      try { voiceEl.pause(); } catch (e) { /* ignore */ }
    }
    const finish = voiceDone;
    voiceDone = null;
    currentVoiceId = null;
    if (finish) finish(false);
  }

  // 内部：立即开始念一句（先停掉上一句）；done(ok) 在本句播完 / 出错 / 被打断时调用一次
  function startVoice(id, done) {
    haltVoice();
    const num = Math.floor(Number(id));
    if (!settings.sfx || !isFinite(num) || num < 0) { done(false); return; }
    let called = false;
    const finish = function (ok) {
      if (called) return;
      called = true;
      if (voiceDone === finish) voiceDone = null;
      if (voiceFallbackTimer) {
        clearTimeout(voiceFallbackTimer);
        voiceFallbackTimer = null;
      }
      currentVoiceId = null;
      done(ok);
    };
    try {
      const el = ensureVoiceEl();
      voiceDone = finish;
      currentVoiceId = num;
      lastVoiceId = num;
      el.src = VOICE_BASE + pad4(num) + '.m4a';
      try { el.volume = SFX_VOLUME; } catch (e) { /* ignore */ }
      try { el.currentTime = 0; } catch (e) { /* ignore */ }
      const p = el.play();
      if (p && p.catch) p.catch(function () { finish(false); });
      // 兜底：个别环境不触发 ended 时按已知时长（未知则 9 秒）收尾，避免后面的台词被卡住
      const dur = Number(el.duration);
      const ms = isFinite(dur) && dur > 0 ? dur * 1000 + 500 : 9000;
      voiceFallbackTimer = setTimeout(function () { finish(true); }, ms);
    } catch (e) {
      finish(false);
    }
  }

  // 念一句语音；返回 Promise（播完 true / 被打断、出错、音效关闭 false）
  function voice(id) {
    const token = ++channelToken;
    return new Promise(function (resolve) {
      startVoice(id, function (ok) {
        resolve(token === channelToken ? ok : false);
      });
    });
  }

  // 顺序念多句（例如：命运播报 → 角色反应）；中途有新的语音 / 停止则立刻放弃后续句子
  function voiceSeq(ids) {
    const token = ++channelToken;
    const list = (Array.isArray(ids) ? ids : [ids]).filter(function (x) {
      return x != null && isFinite(Number(x)) && Number(x) >= 0;
    });
    if (!settings.sfx || !list.length) {
      haltVoice();
      return Promise.resolve(false);
    }
    return new Promise(function (resolve) {
      let i = 0;
      const step = function () {
        if (token !== channelToken) { resolve(false); return; }
        if (i >= list.length) { resolve(true); return; }
        const id = list[i++];
        startVoice(id, function (ok) {
          if (token !== channelToken) { resolve(false); return; }
          if (!ok) { resolve(false); return; }
          step();
        });
      };
      step();
    });
  }

  function stopVoice() {
    channelToken += 1;
    haltVoice();
  }

  // ---------- 音乐 ----------
  let unlocked = false;     // 是否已获得用户手势授权
  let hiddenPause = false;  // 页面切到后台时暂停
  let scene = 'lobby';      // 'lobby'（大厅/登录） | 'game'（对局） | 'over'（结算）
  let shopOpen = false;     // 商店面板打开时改播 MIDI07 主题
  let bgmIndex = 0;         // 当前背景曲下标
  let bgmTime = 0;          // 被商店主题覆盖时记住的背景曲播放位置
  let currentKey = '';      // 已加载的曲目 key（kind:name）
  let musicEl = null;
  let fadeTimer = null;
  let loadSeq = 0;

  function modeNow() {
    if (scene === 'lobby') return { kind: 'theme', name: THEMES.lobby, restore: false };
    if (shopOpen) return { kind: 'theme', name: THEMES.shop, restore: false };
    if (scene === 'over') return { kind: 'theme', name: THEMES.over, restore: false };
    return { kind: 'bgm', name: BGM_TRACKS[bgmIndex], restore: bgmTime > 0 };
  }

  function ensureEl() {
    if (musicEl) return musicEl;
    musicEl = new Audio();
    musicEl.preload = 'auto';
    musicEl.loop = false;
    musicEl.addEventListener('ended', onEnded);
    return musicEl;
  }

  function safePlay(el) {
    try {
      const p = el.play();
      if (p && p.catch) p.catch(function () {});
    } catch (e) { /* ignore */ }
  }

  function fadeTo(el, target, done) {
    if (!el) { if (done) done(); return; }
    clearInterval(fadeTimer);
    const from = Number(el.volume) || 0;
    const steps = Math.max(1, Math.round(FADE_MS / 26));
    let i = 0;
    fadeTimer = setInterval(function () {
      i++;
      const v = from + (target - from) * (i / steps);
      try { el.volume = Math.max(0, Math.min(1, v)); } catch (e) { /* ignore */ }
      if (i >= steps) {
        clearInterval(fadeTimer);
        fadeTimer = null;
        if (done) done();
      }
    }, 26);
  }

  function switchTo(mode, key) {
    const seq = ++loadSeq;
    const swap = function () {
      if (seq !== loadSeq) return;
      if (!unlocked || !settings.music || hiddenPause) return;
      const el = ensureEl();
      currentKey = key;
      el.loop = mode.kind !== 'bgm';
      try { el.src = MUSIC_BASE + mode.name + '.m4a'; } catch (e) { return; }
      try { el.volume = 0; } catch (e) { /* ignore */ }
      const seek = mode.restore && bgmTime > 0 ? bgmTime : 0;
      if (seek > 0) {
        // 商店关闭后从之前的位置续播背景曲
        const onMeta = function () {
          try { el.currentTime = seek; } catch (e) { /* ignore */ }
        };
        if (el.readyState >= 1) {
          onMeta();
        } else {
          el.addEventListener('loadedmetadata', onMeta, { once: true });
        }
      }
      bgmTime = 0;
      safePlay(el);
      fadeTo(el, MUSIC_VOLUME);
    };
    if (musicEl && currentKey && !musicEl.paused) {
      fadeTo(musicEl, 0, function () {
        if (seq !== loadSeq) return;
        try { musicEl.pause(); } catch (e) { /* ignore */ }
        swap();
      });
    } else {
      swap();
    }
  }

  function refresh() {
    if (!unlocked || !settings.music || hiddenPause) {
      clearInterval(fadeTimer);
      fadeTimer = null;
      if (musicEl && !musicEl.paused) {
        try { musicEl.pause(); } catch (e) { /* ignore */ }
      }
      return;
    }
    const mode = modeNow();
    const key = mode.kind + ':' + mode.name;
    if (currentKey === key && musicEl) {
      if (musicEl.paused) {
        try { musicEl.volume = 0; } catch (e) { /* ignore */ }
        safePlay(musicEl);
        fadeTo(musicEl, MUSIC_VOLUME);
      }
      return;
    }
    switchTo(mode, key);
  }

  // 背景音乐播完 → 轮播下一首（原版 fcn_00454d2c）
  function onEnded() {
    if (modeNow().kind !== 'bgm') return;
    bgmIndex = (bgmIndex + 1) % BGM_TRACKS.length;
    bgmTime = 0;
    const mode = modeNow();
    switchTo(mode, 'bgm:' + mode.name);
  }

  // 对局场景切换：大厅（标题 MIDI01）/ 对局（8 首背景轮播）/ 结算（MIDI07），以及商店主题
  function setScene(nextScene, opts) {
    const next = nextScene === 'lobby' ? 'lobby' : (nextScene === 'over' ? 'over' : 'game');
    const nextShop = !!(opts && opts.shop) && next === 'game';

    if (next !== scene) {
      if (scene === 'lobby' || next === 'lobby') {
        // 离开或回到大厅时，背景轮播从头开始
        bgmIndex = 0;
        bgmTime = 0;
      }
      if (next !== 'game') shopOpen = false;
      scene = next;
    }

    if (nextShop !== shopOpen) {
      if (nextShop) {
        // 打开商店前记住背景曲与播放位置，关闭商店后恢复（原版 fcn_00454bcc）
        const cur = modeNow();
        if (cur.kind === 'bgm' && musicEl && currentKey === 'bgm:' + cur.name) {
          bgmTime = Number(musicEl.currentTime) || 0;
        }
        shopOpen = true;
      } else {
        shopOpen = false;
      }
    }
    refresh();
  }

  // ---------- 解锁与页面可见性 ----------
  // 部分移动端浏览器（iOS Safari / 微信内置浏览器）要求音频元素在用户手势内播放过一次，
  // 之后才允许由网络事件（其他玩家掷骰、入狱等）触发播放。首次手势时把常用音效静音预热一次再归位。
  const PRIME_SFX = [
    'special', 'police', 'ambulance', 'dice', 'step', 'card', 'rent',
    'buy', 'build', 'shop', 'prize', 'bankrupt', 'gameover',
  ];
  const primedSfx = {};
  function primeSfx(name) {
    if (primedSfx[name]) return;
    primedSfx[name] = true;
    try {
      let a = sfxCache[name];
      if (!a) {
        a = new Audio(SFX_BASE + name + '.m4a');
        a.preload = 'auto';
        sfxCache[name] = a;
      }
      a.muted = true;
      const finish = function () {
        if (!a.muted) return; // 预热期间已被正式音效接管，不要打断
        try { a.pause(); a.currentTime = 0; } catch (e) { /* ignore */ }
        a.muted = false;
      };
      const p = a.play();
      // 兜底：个别环境 play() 的 Promise 迟迟不结束，超时后也把预热元素归位，避免一直静音挂起
      setTimeout(finish, 600);
      if (p && p.then) {
        p.then(finish, function () { a.muted = false; primedSfx[name] = false; });
      } else {
        finish();
      }
    } catch (e) {
      primedSfx[name] = false;
    }
  }

  function unlock() {
    if (unlocked) return;
    unlocked = true;
    if (settings.sfx) PRIME_SFX.forEach(primeSfx);
    refresh();
  }
  ['pointerdown', 'touchstart', 'keydown', 'click'].forEach(function (ev) {
    try { window.addEventListener(ev, unlock, { capture: true, passive: true }); } catch (e) {
      window.addEventListener(ev, unlock, true);
    }
  });
  try {
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        hiddenPause = true;
        if (musicEl && !musicEl.paused) {
          try { musicEl.pause(); } catch (e) { /* ignore */ }
        }
      } else {
        hiddenPause = false;
        refresh();
      }
    });
  } catch (e) { /* ignore */ }

  // ---------- 界面音效：悬停 / 点击 / 确定 / 取消 / 错误 ----------
  let lastHoverEl = null;
  let lastHoverAt = 0;
  try {
    document.addEventListener('pointerover', function (e) {
      if (!settings.sfx) return;
      const target = e.target;
      const el = target && target.closest ? target.closest('button, [data-action], .tile, .chip') : null;
      if (!el || el === lastHoverEl) return;
      const now = Date.now();
      if (now - lastHoverAt < 70) { lastHoverEl = el; return; }
      lastHoverEl = el;
      lastHoverAt = now;
      sfx('hover');
    }, true);
  } catch (e) { /* ignore */ }
  try {
    document.addEventListener('click', function (e) {
      if (!settings.sfx) return;
      const target = e.target;
      const el = target && target.closest ? target.closest('button, [data-action]') : null;
      if (!el || el.disabled) return;
      const action = (el.dataset && el.dataset.action) || '';
      let name = 'click';
      if (/^(buy|buildOn|start|join|reset|roll)$/.test(action)) name = 'yes';
      else if (/^(pass|skipBuild|closeModal|closeNotice|closeTileInfo)$/.test(action)) name = 'no';
      sfx(name);
    }, true);
  } catch (e) { /* ignore */ }

  // ---------- 对外接口 ----------
  window.GameAudio = {
    sfx: sfx,
    voice: voice,
    voiceSeq: voiceSeq,
    stopVoice: stopVoice,
    setScene: setScene,
    refresh: refresh,
    isMusicOn: function () { return settings.music; },
    isSfxOn: function () { return settings.sfx; },
    toggleMusic: function () {
      settings.music = !settings.music;
      saveSettings();
      refresh();
      return settings.music;
    },
    toggleSfx: function () {
      settings.sfx = !settings.sfx;
      saveSettings();
      if (!settings.sfx) {
        // 关闭音效时顺手停掉正在播放的音效与角色语音
        Object.keys(sfxCache).forEach(function (k) {
          try { sfxCache[k].pause(); } catch (e) { /* ignore */ }
        });
        stopVoice();
      }
      return settings.sfx;
    },
    setMusicEnabled: function (on) {
      settings.music = !!on;
      saveSettings();
      refresh();
      return settings.music;
    },
    setSfxEnabled: function (on) {
      settings.sfx = !!on;
      saveSettings();
      return settings.sfx;
    },
    // 调试/测试用内部状态快照
    _debug: function () {
      return {
        unlocked: unlocked,
        settings: { music: settings.music, sfx: settings.sfx },
        scene: scene,
        shopOpen: shopOpen,
        bgmIndex: bgmIndex,
        bgmTime: bgmTime,
        currentKey: currentKey,
        paused: musicEl ? musicEl.paused : true,
        src: musicEl ? musicEl.src : '',
        time: musicEl ? musicEl.currentTime : 0,
        loop: musicEl ? musicEl.loop : false,
        voiceId: currentVoiceId,
        lastVoiceId: lastVoiceId,
        voiceSrc: voiceEl ? voiceEl.src : '',
        voicePaused: voiceEl ? voiceEl.paused : true,
      };
    },
  };
})();
