/* 大富翁·局域网 —— 音频引擎（参考大富翁4）
 *
 * 大富翁4（docs/rules/12-audio.md）：
 *  - 背景音乐 8 首轮播：RICH08、RICH16–RICH22（0x47e773），播完自动下一首；
 *  - 画面主题曲循环：标题 MIDI01、商店/结局 MIDI07（0x47e793），商店关闭后从原位置续播背景曲；
 *  - 音效按槽位表：界面悬停/点击/确定/取消/错误，掷骰、行进、买地、升级、过路费、特殊格、点券、卡片、破产、结束等。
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
      try { a.currentTime = 0; } catch (e) { /* 未加载完成时忽略 */ }
      const p = a.play();
      if (p && p.catch) p.catch(function () {});
    } catch (e) { /* 忽略音频错误 */ }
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
  function unlock() {
    if (unlocked) return;
    unlocked = true;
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
        // 关闭音效时顺手停掉正在播放的音效
        Object.keys(sfxCache).forEach(function (k) {
          try { sfxCache[k].pause(); } catch (e) { /* ignore */ }
        });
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
      };
    },
  };
})();
