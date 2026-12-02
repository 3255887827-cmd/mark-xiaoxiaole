/*
 * mark消消乐 · 界面与交互
 * 原生 JS，无第三方依赖。
 */
(function () {
  'use strict';

  var Engine = window.MarkMatchEngine;
  if (!Engine) {
    document.body.innerHTML = '<p style="color:#fff;font:16px sans-serif;padding:40px">游戏引擎加载失败，请刷新页面。</p>';
    return;
  }

  var ROWS = 9;
  var COLS = 7;
  var ROUND_MS = 60 * 1000;
  var LOW_TIME_MS = 10 * 1000;
  var DEFAULT_STATUS = '三个同款表情连成线即可消除';
  var STORAGE_BEST = 'mark-xiaoxiaole.best.v1';
  var STORAGE_SOUND = 'mark-xiaoxiaole.sound.v1';
  var REDUCED_MOTION = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var IS_WECHAT = /MicroMessenger/i.test(navigator.userAgent);
  var IS_TOUCH = 'ontouchstart' in window || navigator.maxTouchPoints > 0;

  var FACES = [
    { key: 'shock', name: '震惊', file: 'assets/face-shock.jpg', ring: '#FFD84A', deep: '#A87A00' },
    { key: 'rage', name: '暴怒', file: 'assets/face-rage.jpg', ring: '#FF7165', deep: '#A83B33' },
    { key: 'cry', name: '大哭', file: 'assets/face-cry.jpg', ring: '#65CAFF', deep: '#1F7DAD' },
    { key: 'laugh', name: '大笑', file: 'assets/face-laugh.jpg', ring: '#69DFAF', deep: '#208460' },
    { key: 'hush', name: '嘘声', file: 'assets/face-hush.jpg', ring: '#C4A8FF', deep: '#7355AD' },
    { key: 'speechless', name: '无语', file: 'assets/face-speechless.jpg', ring: '#FFB278', deep: '#AD6535' }
  ];

  var FACE_BY_KEY = {};
  FACES.forEach(function (face) {
    FACE_BY_KEY[face.key] = face;
  });

  var RANKS = [
    {
      min: 0,
      face: 'speechless',
      tag: '一脸无语',
      title: '表情还没热身呢',
      sub: '再开一局，把马克的六种心情全都消出来！'
    },
    {
      min: 700,
      face: 'hush',
      tag: '悄悄发力',
      title: '马克悄悄给你点了个赞',
      sub: '手感正在上线，再快一点就能冲上四位数。'
    },
    {
      min: 1500,
      face: 'laugh',
      tag: '笑到飙泪',
      title: '这波连击，笑不活了！',
      sub: '马克已经被你消到掉眼泪，下一局继续？'
    },
    {
      min: 2600,
      face: 'shock',
      tag: '震惊全场',
      title: '马克的眼睛都瞪大了！',
      sub: '这个分数，可以拿去吓朋友一跳。'
    },
    {
      min: 4000,
      face: 'rage',
      tag: '马克暴走',
      title: '表情大师，杀疯了！',
      sub: '朋友圈最高分预定，快喊朋友来挑战。'
    }
  ];

  var COMBO_COPY = {
    2: '连击 ×2，有点停不下来！',
    3: '三连击！马克开始上头了',
    4: '四连击！表情彻底失控',
    5: '五连击！马克已经管不住自己了'
  };

  var BAD_SWAP_COPY = ['咦，这样连不起来～', '换个方向试试？', '这两张脸凑不出三连'];
  var $ = function (id) { return document.getElementById(id); };

  var storage = {
    get: function (key, fallback) {
      try {
        var value = window.localStorage.getItem(key);
        return value === null ? fallback : value;
      } catch (err) {
        return fallback;
      }
    },
    set: function (key, value) {
      try {
        window.localStorage.setItem(key, String(value));
      } catch (err) {
        /* 微信里偶尔会禁用 localStorage，静默失败即可。 */
      }
    }
  };

  var best = parseInt(storage.get(STORAGE_BEST, '0'), 10);
  if (!Number.isFinite(best) || best < 0) best = 0;

  var soundOn = storage.get(STORAGE_SOUND, '1') !== '0';

  var dom = {};

  var state = {
    phase: 'start',
    runId: 0,
    board: [],
    cells: [],
    selected: null,
    drag: null,
    ignoreClickUntil: 0,
    busy: false,
    score: 0,
    maxChain: 0,
    cleared: 0,
    timeRemaining: ROUND_MS,
    timerDeadline: 0,
    timerRaf: 0,
    lastDisplayedSecond: 60,
    lastTickSecond: null,
    lowWarned: false,
    finishScheduled: false,
    finishTimer: 0,
    statusTimer: 0,
    comboHideTimer: 0,
    moodResetTimer: 0,
    resultRank: RANKS[0],
    resultAnimRaf: 0,
    shareOpen: false
  };

  /* =========================================================
     声音：全部用 Web Audio 现场合成
     ========================================================= */

  function GameAudio(enabled) {
    this.enabled = enabled;
    this.ctx = null;
    this.master = null;
  }

  GameAudio.prototype.ensureContext = function () {
    if (!this.enabled) return null;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      if (!this.ctx) {
        this.ctx = new Ctx();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.9;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended' && this.ctx.resume) {
        this.ctx.resume().catch(function () {});
      }
      return this.ctx;
    } catch (err) {
      return null;
    }
  };

  GameAudio.prototype.unlock = function () {
    this.ensureContext();
  };

  GameAudio.prototype.setEnabled = function (enabled) {
    this.enabled = !!enabled;
    if (this.enabled) this.unlock();
  };

  GameAudio.prototype.tone = function (freq, delay, duration, type, volume, endFreq) {
    if (!this.enabled) return;
    var ctx = this.ensureContext();
    if (!ctx) return;
    try {
      var start = ctx.currentTime + (delay || 0);
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, start);
      if (endFreq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), start + duration);
      }
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(volume || 0.035, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(start);
      osc.stop(start + duration + 0.03);
    } catch (err) {
      /* 音频失败不影响游戏 */
    }
  };

  GameAudio.prototype.click = function () {
    this.tone(520, 0, 0.055, 'triangle', 0.026, 650);
  };

  GameAudio.prototype.select = function () {
    this.tone(600, 0, 0.07, 'sine', 0.025, 760);
  };

  GameAudio.prototype.swap = function () {
    this.tone(380, 0, 0.07, 'triangle', 0.032, 500);
    this.tone(520, 0.045, 0.06, 'triangle', 0.02, 470);
  };

  GameAudio.prototype.invalid = function () {
    this.tone(180, 0, 0.13, 'sawtooth', 0.024, 120);
    this.tone(140, 0.07, 0.1, 'triangle', 0.018, 100);
  };

  GameAudio.prototype.match = function (chain, count) {
    var base = 420 + Math.min(chain, 6) * 74;
    var notes = chain >= 3 ? [1, 1.25, 1.5, 2] : chain >= 2 ? [1, 1.25, 1.5] : [1, 1.25];
    var self = this;
    notes.forEach(function (mult, i) {
      self.tone(base * mult, i * (chain >= 3 ? 0.045 : 0.035), 0.12, 'triangle', 0.032);
    });
    if (count >= 4) {
      this.tone(base * 2.1, 0.08, 0.16, 'sine', 0.018);
    }
  };

  GameAudio.prototype.combo = function (chain) {
    var base = 620 + Math.min(chain, 6) * 55;
    this.tone(base, 0, 0.09, 'sine', 0.026, base * 1.3);
    this.tone(base * 1.5, 0.08, 0.14, 'triangle', 0.022, base * 1.9);
  };

  GameAudio.prototype.hint = function () {
    this.tone(760, 0, 0.08, 'sine', 0.024, 900);
    this.tone(980, 0.07, 0.11, 'sine', 0.02, 1120);
  };

  GameAudio.prototype.tick = function () {
    this.tone(860, 0, 0.045, 'square', 0.012, 700);
  };

  GameAudio.prototype.start = function () {
    var self = this;
    [523.25, 659.25, 783.99, 1046.5].forEach(function (freq, i) {
      self.tone(freq, i * 0.055, 0.16, 'triangle', 0.03);
    });
  };

  GameAudio.prototype.timeup = function () {
    var self = this;
    [520, 440, 360, 290].forEach(function (freq, i) {
      self.tone(freq, i * 0.1, 0.2, 'triangle', 0.032);
    });
  };

  GameAudio.prototype.record = function () {
    var self = this;
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach(function (freq, i) {
      self.tone(freq, i * 0.075, 0.22, 'triangle', 0.035);
    });
  };

  GameAudio.prototype.shuffle = function () {
    this.tone(280, 0, 0.1, 'sine', 0.025, 460);
    this.tone(340, 0.08, 0.12, 'sine', 0.023, 520);
  };

  var sound = new GameAudio(soundOn);

  /* =========================================================
     工具函数
     ========================================================= */

  function wait(ms) {
    return new Promise(function (resolve) {
      window.setTimeout(resolve, ms);
    });
  }

  function formatNumber(value) {
    try {
      return Number(value).toLocaleString('zh-CN');
    } catch (err) {
      return String(value);
    }
  }

  function isCurrentRun(run) {
    return run === state.runId;
  }

  function isWechatHideable() {
    return IS_WECHAT;
  }

  function randomItem(list) {
    return list[Math.floor(Math.random() * list.length)];
  }

  function buzz(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (err) {
      /* noop */
    }
  }

  function shuffleFace() {
    return FACES[Math.floor(Math.random() * FACES.length)];
  }

  function getRank(scoreValue) {
    var rank = RANKS[0];
    for (var i = 0; i < RANKS.length; i++) {
      if (scoreValue >= RANKS[i].min) rank = RANKS[i];
    }
    return rank;
  }

  function getShareUrl() {
    try {
      var url = new URL(window.location.href);
      url.hash = '';
      url.search = '';
      return url.href;
    } catch (err) {
      return window.location.href.split('#')[0];
    }
  }

  function shareText() {
    var rank = state.resultRank || RANKS[0];
    return '我在「mark消消乐」60 秒拿了 ' + formatNumber(state.score) +
      ' 分，称号「' + rank.tag + '」！三个表情连成线，你能超过我吗？';
  }

  /* =========================================================
     初始化
     ========================================================= */

  function init() {
    cacheDom();
    buildBoardDom();
    preloadFaces();
    bindEvents();
    refreshBestUI();
    syncSoundUI();
    updateTimerDisplay(ROUND_MS);
    setMood('laugh');
    setStatus(DEFAULT_STATUS);
  }

  function cacheDom() {
    dom.screenStart = $('screen-start');
    dom.screenGame = $('screen-game');
    dom.screenResult = $('screen-result');
    dom.btnStart = $('btn-start');
    dom.btnStartSound = $('btn-start-sound');
    dom.btnGameSound = $('btn-game-sound');
    dom.btnPause = $('btn-pause');
    dom.btnResume = $('btn-resume');
    dom.btnRestartPause = $('btn-restart-pause');
    dom.btnHomePause = $('btn-home-pause');
    dom.btnHint = $('btn-hint');
    dom.btnReplay = $('btn-replay');
    dom.btnShare = $('btn-share');
    dom.btnHome = $('btn-home');
    dom.btnShareClose = $('btn-share-close');
    dom.btnCopyShare = $('btn-copy-share');
    dom.btnNativeShare = $('btn-native-share');
    dom.shareSheet = $('share-sheet');
    dom.sharePreview = $('share-preview');
    dom.shareUrl = $('share-url');
    dom.wechatTip = $('wechat-tip');
    dom.startBest = $('start-best');
    dom.bestGame = $('best-game');
    dom.score = $('score');
    dom.time = $('time');
    dom.timeTrack = $('time-track');
    dom.timeFill = $('time-fill');
    dom.scoreboard = $('scoreboard');
    dom.boardFrame = $('board-frame');
    dom.board = $('board');
    dom.fxLayer = $('fx-layer');
    dom.comboBadge = $('combo-badge');
    dom.comboText = $('combo-text');
    dom.timeBanner = $('time-banner');
    dom.pauseLayer = $('pause-layer');
    dom.statusText = $('status-text');
    dom.moodFace = $('mood-face');
    dom.resultFace = $('result-face');
    dom.resultScore = $('result-score');
    dom.rankTag = $('rank-tag');
    dom.resultTitle = $('result-title');
    dom.resultSub = $('result-sub');
    dom.newRecord = $('new-record');
    dom.statBest = $('stat-best');
    dom.statCombo = $('stat-combo');
    dom.statClear = $('stat-clear');
    dom.confettiLayer = $('confetti-layer');
    dom.toast = $('toast');
  }

  function buildBoardDom() {
    var fragment = document.createDocumentFragment();
    state.cells = [];
    for (var i = 0; i < ROWS * COLS; i++) {
      var cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'cell';
      cell.dataset.index = String(i);
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute('aria-label', '第 ' + (Math.floor(i / COLS) + 1) + ' 行第 ' + (i % COLS + 1) + ' 列');

      var tile = document.createElement('span');
      tile.className = 'tile';
      var img = document.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      tile.appendChild(img);
      cell.appendChild(tile);
      state.cells.push(cell);
      fragment.appendChild(cell);
    }
    dom.board.appendChild(fragment);
  }

  function preloadFaces() {
    FACES.forEach(function (face) {
      var img = new Image();
      img.src = face.file;
    });
  }

  function bindEvents() {
    dom.btnStart.addEventListener('click', function () {
      sound.unlock();
      sound.click();
      startRound();
    });

    dom.btnStartSound.addEventListener('click', toggleSound);
    dom.btnGameSound.addEventListener('click', toggleSound);

    dom.btnPause.addEventListener('click', function () {
      sound.click();
      pauseGame();
    });

    dom.btnResume.addEventListener('click', function () {
      sound.click();
      resumeGame();
    });

    dom.btnRestartPause.addEventListener('click', function () {
      sound.click();
      startRound();
    });

    dom.btnHomePause.addEventListener('click', function () {
      sound.click();
      goHome();
    });

    dom.btnHint.addEventListener('click', function () {
      useHint();
    });

    dom.btnReplay.addEventListener('click', function () {
      sound.click();
      startRound();
    });

    dom.btnShare.addEventListener('click', function () {
      sound.click();
      openShareSheet();
    });

    dom.btnHome.addEventListener('click', function () {
      sound.click();
      goHome();
    });

    dom.btnShareClose.addEventListener('click', closeShareSheet);
    dom.btnCopyShare.addEventListener('click', copyShareText);
    dom.btnNativeShare.addEventListener('click', nativeShare);

    dom.shareSheet.addEventListener('click', function (event) {
      if (event.target === dom.shareSheet) closeShareSheet();
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && state.shareOpen) {
        closeShareSheet();
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden && state.phase === 'playing') {
        pauseGame();
      }
    });

    document.addEventListener('pointerdown', function onceUnlock() {
      sound.unlock();
      document.removeEventListener('pointerdown', onceUnlock, true);
    }, true);

    dom.board.addEventListener('pointerdown', onBoardPointerDown);
    dom.board.addEventListener('pointermove', onBoardPointerMove);
    dom.board.addEventListener('pointerup', onBoardPointerUp);
    dom.board.addEventListener('pointercancel', onBoardPointerCancel);
    dom.board.addEventListener('contextmenu', function (event) {
      event.preventDefault();
    });
    dom.board.addEventListener('click', onBoardClick);
    dom.board.addEventListener('keydown', onBoardKeyDown);
  }

  /* =========================================================
     页面切换 / 状态
     ========================================================= */

  function showScreen(name) {
    var mapping = {
      start: dom.screenStart,
      game: dom.screenGame,
      result: dom.screenResult
    };
    Object.keys(mapping).forEach(function (key) {
      var screen = mapping[key];
      var active = key === name;
      screen.hidden = !active;
      screen.classList.toggle('is-active', active);
      if (active) screen.scrollTop = 0;
    });
  }

  function refreshBestUI() {
    var text = formatNumber(best);
    dom.startBest.textContent = text;
    dom.bestGame.textContent = text;
  }

  function syncSoundUI() {
    [dom.btnStartSound, dom.btnGameSound].forEach(function (button) {
      if (!button) return;
      button.classList.toggle('is-muted', !soundOn);
      button.setAttribute('aria-label', soundOn ? '关闭音效' : '开启音效');
      button.setAttribute('title', soundOn ? '关闭音效' : '开启音效');
    });
  }

  function toggleSound() {
    soundOn = !soundOn;
    sound.setEnabled(soundOn);
    storage.set(STORAGE_SOUND, soundOn ? '1' : '0');
    syncSoundUI();
    if (soundOn) {
      sound.unlock();
      sound.click();
    }
    showToast(soundOn ? '音效已开启' : '音效已关闭', 1200);
  }

  function setMood(faceKey) {
    var face = FACE_BY_KEY[faceKey];
    if (!face) return;
    if (dom.moodFace.dataset.key !== face.key) {
      dom.moodFace.dataset.key = face.key;
      dom.moodFace.src = face.file;
    }
  }

  function setStatus(text, revertMs, hot) {
    window.clearTimeout(state.statusTimer);
    state.statusTimer = 0;
    dom.statusText.textContent = text;
    dom.statusText.classList.toggle('is-hot', !!hot);
    if (revertMs) {
      state.statusTimer = window.setTimeout(function () {
        if (state.phase === 'playing') {
          dom.statusText.textContent = DEFAULT_STATUS;
          dom.statusText.classList.remove('is-hot');
        }
      }, revertMs);
    }
  }

  function updateScoreDisplay(bump) {
    dom.score.textContent = formatNumber(state.score);
    if (bump) {
      dom.score.classList.remove('is-bumping');
      void dom.score.offsetWidth;
      dom.score.classList.add('is-bumping');
      window.setTimeout(function () {
        dom.score.classList.remove('is-bumping');
      }, 260);
    }
  }

  function updateTimerDisplay(remainingMs) {
    var safe = Math.max(0, remainingMs);
    var seconds = Math.ceil(safe / 1000);
    var percentage = Math.max(0, Math.min(100, (safe / ROUND_MS) * 100));

    if (seconds !== state.lastDisplayedSecond) {
      dom.time.textContent = String(seconds);
      state.lastDisplayedSecond = seconds;
    }
    dom.timeFill.style.width = percentage.toFixed(2) + '%';
    dom.timeTrack.setAttribute('aria-valuenow', String(seconds));

    var low = state.phase !== 'start' && safe <= LOW_TIME_MS;
    dom.scoreboard.classList.toggle('is-low', low);

    if (low && !state.lowWarned && state.phase === 'playing') {
      state.lowWarned = true;
      setMood('cry');
      setStatus('最后 10 秒，冲！', 1500, true);
    }

    if (
      state.phase === 'playing' &&
      seconds > 0 &&
      seconds <= 5 &&
      seconds !== state.lastTickSecond
    ) {
      state.lastTickSecond = seconds;
      sound.tick();
    }
  }

  function clearSelection() {
    if (state.selected !== null && state.cells[state.selected]) {
      state.cells[state.selected].classList.remove('is-selected');
    }
    state.selected = null;
  }

  function clearHintHighlight() {
    state.cells.forEach(function (cell) {
      cell.classList.remove('is-hint');
    });
  }

  function hideComboBadge() {
    window.clearTimeout(state.comboHideTimer);
    dom.comboBadge.hidden = true;
  }

  function showComboBadge(chain) {
    if (chain < 2) return;
    var text = chain >= 5
      ? '马克失控 ×' + chain
      : chain >= 4
        ? '表情风暴 ×' + chain
        : chain >= 3
          ? '三重连击 ×' + chain
          : '连击 ×' + chain;
    dom.comboText.textContent = text;
    dom.comboBadge.hidden = false;
    dom.comboBadge.style.animation = 'none';
    void dom.comboBadge.offsetWidth;
    dom.comboBadge.style.animation = '';
    window.clearTimeout(state.comboHideTimer);
    state.comboHideTimer = window.setTimeout(function () {
      dom.comboBadge.hidden = true;
    }, 1050);
  }

  function canInteract() {
    return state.phase === 'playing' && !state.busy && !document.hidden;
  }

  function syncControls() {
    var interactive = state.phase === 'playing' && !state.busy;
    dom.btnHint.disabled = !interactive;
    dom.btnPause.disabled = !interactive;
    dom.board.classList.toggle('is-locked', !interactive);
  }

  function showToast(text, duration) {
    window.clearTimeout(showToast.timer);
    dom.toast.textContent = text;
    dom.toast.hidden = false;
    dom.toast.style.animation = 'none';
    void dom.toast.offsetWidth;
    dom.toast.style.animation = '';
    showToast.timer = window.setTimeout(function () {
      dom.toast.hidden = true;
    }, duration || 1600);
  }

  /* =========================================================
     开局 / 计时 / 结束
     ========================================================= */

  function startRound() {
    state.runId += 1;
    window.clearTimeout(state.finishTimer);
    state.finishTimer = 0;
    state.finishScheduled = false;
    window.clearTimeout(state.statusTimer);
    window.clearTimeout(state.comboHideTimer);
    window.clearTimeout(state.moodResetTimer);
    window.cancelAnimationFrame(state.timerRaf);
    window.cancelAnimationFrame(state.resultAnimRaf);
    state.timerRaf = 0;
    state.resultAnimRaf = 0;

    state.phase = 'playing';
    state.board = Engine.createBoard(ROWS, COLS, FACES.length);
    state.selected = null;
    state.drag = null;
    state.busy = false;
    state.score = 0;
    state.maxChain = 0;
    state.cleared = 0;
    state.timeRemaining = ROUND_MS;
    state.lastDisplayedSecond = -1;
    state.lastTickSecond = null;
    state.lowWarned = false;
    state.resultRank = RANKS[0];

    clearSelection();
    clearHintHighlight();
    hideComboBadge();
    dom.pauseLayer.hidden = true;
    dom.shareSheet.hidden = true;
    state.shareOpen = false;
    dom.timeBanner.hidden = true;
    dom.scoreboard.classList.remove('is-low');
    dom.fxLayer.innerHTML = '';
    dom.newRecord.hidden = true;
    dom.confettiLayer.innerHTML = '';

    state.cells.forEach(function (cell) {
      cell.className = 'cell';
      cell.classList.remove('is-pressed', 'is-selected', 'is-hint', 'is-matched', 'is-invalid');
    });
    renderAllCells();
    updateScoreDisplay(false);
    updateTimerDisplay(ROUND_MS);
    setStatus(DEFAULT_STATUS);
    setMood('laugh');
    refreshBestUI();

    showScreen('game');
    syncControls();
    requestAnimationFrame(function () {
      animateDealIn();
      startTimer();
      sound.start();
    });
  }

  function startTimer() {
    state.timerDeadline = performance.now() + state.timeRemaining;
    window.cancelAnimationFrame(state.timerRaf);
    state.timerRaf = requestAnimationFrame(timerLoop);
  }

  function timerLoop(now) {
    if (state.phase !== 'playing') return;
    var remaining = Math.max(0, state.timerDeadline - now);
    state.timeRemaining = remaining;
    updateTimerDisplay(remaining);
    if (remaining <= 0) {
      timeUp();
      return;
    }
    state.timerRaf = requestAnimationFrame(timerLoop);
  }

  function pauseGame() {
    if (state.phase !== 'playing') return;
    var remaining = Math.max(0, state.timerDeadline - performance.now());
    if (remaining <= 0) {
      timeUp();
      return;
    }
    state.phase = 'paused';
    state.timeRemaining = remaining;
    window.cancelAnimationFrame(state.timerRaf);
    state.timerRaf = 0;
    updateTimerDisplay(remaining);
    clearSelection();
    clearHintHighlight();
    hideComboBadge();
    setMood('hush');
    setStatus(DEFAULT_STATUS);
    dom.pauseLayer.hidden = false;
    dom.btnHint.disabled = true;
    dom.btnPause.disabled = true;
  }

  function resumeGame() {
    if (state.phase !== 'paused') return;
    if (state.timeRemaining <= 0) {
      state.phase = 'playing';
      timeUp();
      return;
    }
    state.phase = 'playing';
    dom.pauseLayer.hidden = true;
    syncControls();
    if (!state.lowWarned) setMood('laugh');
    state.timerDeadline = performance.now() + state.timeRemaining;
    window.cancelAnimationFrame(state.timerRaf);
    state.timerRaf = requestAnimationFrame(timerLoop);
  }

  function timeUp() {
    if (state.phase !== 'playing') return;
    state.phase = 'ending';
    state.timeRemaining = 0;
    window.cancelAnimationFrame(state.timerRaf);
    state.timerRaf = 0;
    updateTimerDisplay(0);
    clearSelection();
    clearHintHighlight();
    dom.btnHint.disabled = true;
    dom.btnPause.disabled = true;
    dom.scoreboard.classList.add('is-low');
    dom.timeBanner.hidden = false;
    setMood('cry');
    setStatus('时间到！', 0, true);
    sound.timeup();
    hideComboBadge();
    if (!state.busy) scheduleFinish(850);
  }

  function scheduleFinish(delay) {
    if (state.finishScheduled) return;
    state.finishScheduled = true;
    window.clearTimeout(state.finishTimer);
    state.finishTimer = window.setTimeout(function () {
      if (state.phase === 'ending') finishGame();
    }, delay);
  }

  function finishIfEnding() {
    if (state.phase === 'ending' && !state.busy) {
      scheduleFinish(520);
    }
  }

  function finishGame() {
    if (state.phase !== 'ending') return;
    state.phase = 'result';
    window.cancelAnimationFrame(state.timerRaf);
    state.timerRaf = 0;
    dom.timeBanner.hidden = true;
    dom.btnHint.disabled = true;
    dom.btnPause.disabled = true;

    var oldBest = best;
    var isRecord = state.score > oldBest;
    if (isRecord) {
      best = state.score;
      storage.set(STORAGE_BEST, best);
    }
    var rank = getRank(state.score);
    var face = FACE_BY_KEY[rank.face];
    state.resultRank = rank;

    dom.resultFace.src = face.file;
    dom.resultFace.alt = rank.face;
    dom.rankTag.textContent = rank.tag;
    dom.resultTitle.textContent = rank.title;
    dom.resultSub.textContent = rank.sub;
    dom.newRecord.hidden = !isRecord;
    dom.statBest.textContent = formatNumber(best);
    dom.statCombo.textContent = formatNumber(state.maxChain);
    dom.statClear.textContent = formatNumber(state.cleared);
    dom.resultScore.textContent = '0';
    refreshBestUI();

    showScreen('result');
    animateResultScore(state.score);
    spawnConfetti(isRecord);
    if (isRecord) {
      sound.record();
    } else {
      sound.timeup();
    }
  }

  function animateResultScore(target) {
    window.cancelAnimationFrame(state.resultAnimRaf);
    if (REDUCED_MOTION || target === 0) {
      dom.resultScore.textContent = formatNumber(target);
      return;
    }
    var started = performance.now();
    var duration = Math.min(900, 280 + target * 0.08);
    function tick(now) {
      var progress = Math.min(1, (now - started) / duration);
      var eased = 1 - Math.pow(1 - progress, 3);
      dom.resultScore.textContent = formatNumber(Math.round(target * eased));
      if (progress < 1) {
        state.resultAnimRaf = requestAnimationFrame(tick);
      }
    }
    state.resultAnimRaf = requestAnimationFrame(tick);
  }

  function goHome() {
    state.runId += 1;
    state.phase = 'start';
    window.cancelAnimationFrame(state.timerRaf);
    window.cancelAnimationFrame(state.resultAnimRaf);
    window.clearTimeout(state.finishTimer);
    window.clearTimeout(state.statusTimer);
    window.clearTimeout(state.comboHideTimer);
    window.clearTimeout(state.moodResetTimer);
    state.timerRaf = 0;
    state.resultAnimRaf = 0;
    state.finishScheduled = false;
    state.busy = false;
    clearSelection();
    clearHintHighlight();
    hideComboBadge();
    dom.pauseLayer.hidden = true;
    dom.timeBanner.hidden = true;
    dom.shareSheet.hidden = true;
    state.shareOpen = false;
    dom.fxLayer.innerHTML = '';
    dom.resultScore.textContent = '0';
    dom.confettiLayer.innerHTML = '';
    refreshBestUI();
    setMood('laugh');
    showScreen('start');
  }

  /* =========================================================
     棋盘与棋子渲染
     ========================================================= */

  function renderCell(index) {
    var type = state.board[index];
    if (typeof type !== 'number' || type < 0) return;
    var face = FACES[type];
    var cell = state.cells[index];
    if (!cell) return;
    cell.dataset.face = String(type);
    cell.setAttribute(
      'aria-label',
      '第 ' + (Engine.rowOf(index, COLS) + 1) + ' 行第 ' +
      (Engine.colOf(index, COLS) + 1) + ' 列，' + face.name
    );
    var img = cell.querySelector('img');
    if (img.getAttribute('data-face') !== String(type)) {
      img.src = face.file;
      img.setAttribute('data-face', String(type));
    }
  }

  function renderAllCells() {
    for (var i = 0; i < state.board.length; i++) {
      renderCell(i);
    }
  }

  function animateDealIn() {
    if (REDUCED_MOTION) return;
    state.cells.forEach(function (cell, index) {
      var tile = cell.querySelector('.tile');
      if (!tile) return;
      tile.animate(
        [
          { transform: 'scale(0.2) rotate(-16deg)', opacity: 0 },
          { transform: 'scale(1.05) rotate(2deg)', opacity: 1, offset: 0.72 },
          { transform: 'scale(1) rotate(0deg)', opacity: 1 }
        ],
        {
          duration: 360,
          delay: index * 4,
          easing: 'cubic-bezier(0.2, 0.9, 0.25, 1)',
          fill: 'none'
        }
      );
    });
  }

  function getBoardStep() {
    var cell = state.cells[0];
    if (!cell) return 40;
    var style = window.getComputedStyle(dom.board);
    var gap = parseFloat(style.columnGap || style.gap || '0') || 0;
    return cell.getBoundingClientRect().width + gap;
  }

  function animateSwapIncoming(index, fromIndex) {
    if (REDUCED_MOTION) return;
    var toRow = Engine.rowOf(index, COLS);
    var toCol = Engine.colOf(index, COLS);
    var fromRow = Engine.rowOf(fromIndex, COLS);
    var fromCol = Engine.colOf(fromIndex, COLS);
    var step = getBoardStep();
    var dx = (fromCol - toCol) * step;
    var dy = (fromRow - toRow) * step;
    var tile = state.cells[index].querySelector('.tile');
    if (!tile) return;
    tile.animate(
      [
        { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(0.82)', opacity: 0.45 },
        { transform: 'translate(0,0) scale(1)', opacity: 1 }
      ],
      {
        duration: 155,
        easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)'
      }
    );
  }

  function animateFalls(falls) {
    if (REDUCED_MOTION || !falls || !falls.length) return;
    var step = getBoardStep();
    falls.forEach(function (fall) {
      var tile = state.cells[fall.index] && state.cells[fall.index].querySelector('.tile');
      if (!tile) return;
      var distance = Math.min(fall.distance, 8) * step;
      tile.animate(
        [
          {
            transform: 'translateY(' + (-distance) + 'px)',
            opacity: fall.isNew ? 0 : 1
          },
          {
            transform: 'translateY(0)',
            opacity: 1
          }
        ],
        {
          duration: 280 + Math.min(fall.distance, 5) * 16,
          easing: 'cubic-bezier(0.22, 0.8, 0.3, 1.04)'
        }
      );
    });
  }

  function shakeBoard(chain) {
    if (REDUCED_MOTION) return;
    var amount = Math.min(6, 1 + chain);
    dom.boardFrame.animate(
      [
        { transform: 'translate(0,0) rotate(0deg)' },
        { transform: 'translate(' + (-amount * 0.7) + 'px,' + (amount * 0.35) + 'px) rotate(-0.35deg)', offset: 0.2 },
        { transform: 'translate(' + (amount * 0.6) + 'px,' + (-amount * 0.25) + 'px) rotate(0.28deg)', offset: 0.45 },
        { transform: 'translate(' + (-amount * 0.3) + 'px,0) rotate(-0.12deg)', offset: 0.7 },
        { transform: 'translate(0,0) rotate(0deg)' }
      ],
      { duration: 240, easing: 'ease-out' }
    );
  }

  /* =========================================================
     消除、连锁与计分
     ========================================================= */

  function playMatchEffects(matches, chain, points) {
    var frameRect = dom.boardFrame.getBoundingClientRect();
    var totalX = 0;
    var totalY = 0;
    var centers = [];
    matches.cells.forEach(function (index) {
      var rect = state.cells[index].getBoundingClientRect();
      var point = {
        x: rect.left + rect.width / 2 - frameRect.left,
        y: rect.top + rect.height / 2 - frameRect.top
      };
      centers.push(point);
      totalX += point.x;
      totalY += point.y;
    });
    if (!centers.length) return;
    var centerX = totalX / centers.length;
    var centerY = totalY / centers.length;
    var pop = document.createElement('div');
    pop.className = 'score-pop' + (chain >= 2 ? ' score-pop--combo' : '');
    pop.textContent = '+' + formatNumber(points) + (chain >= 2 ? ' ×' + chain : '');
    pop.style.left = Math.max(44, Math.min(frameRect.width - 44, centerX)) + 'px';
    pop.style.top = Math.max(32, Math.min(frameRect.height - 26, centerY)) + 'px';
    dom.fxLayer.appendChild(pop);
    window.setTimeout(function () {
      if (pop.parentNode) pop.parentNode.removeChild(pop);
    }, 820);

    var palette = ['#FFD84A', '#FFFDF7', '#FF9A8F', '#7FE3BE', '#8AD5FF'];
    var limit = Math.min(centers.length, 11);
    for (var i = 0; i < limit; i++) {
      var point = centers[i];
      spawnSpark(
        point.x,
        point.y,
        randomItem(palette),
        5 + Math.random() * 5,
        (Math.random() - 0.5) * 54,
        -18 - Math.random() * 42
      );
    }
    if (chain >= 2) {
      for (var j = 0; j < 5; j++) {
        spawnSpark(
          centerX + (Math.random() - 0.5) * 50,
          centerY + (Math.random() - 0.5) * 40,
          randomItem(palette),
          6 + Math.random() * 5,
          (Math.random() - 0.5) * 90,
          -20 - Math.random() * 55
        );
      }
    }
  }

  function spawnSpark(x, y, color, size, dx, dy) {
    var spark = document.createElement('span');
    spark.className = 'spark';
    spark.style.left = x + 'px';
    spark.style.top = y + 'px';
    spark.style.setProperty('--dx', dx.toFixed(1) + 'px');
    spark.style.setProperty('--dy', dy.toFixed(1) + 'px');
    spark.style.setProperty('--size', size.toFixed(1) + 'px');
    spark.style.setProperty('--spark-color', color);
    if (Math.random() > 0.55) spark.style.setProperty('--radius', '2px');
    dom.fxLayer.appendChild(spark);
    window.setTimeout(function () {
      if (spark.parentNode) spark.parentNode.removeChild(spark);
    }, 720);
  }

  function updateComboText(chain) {
    if (chain < 2) return;
    showComboBadge(chain);
    if (chain >= 2) {
      sound.combo(chain);
      buzz(chain >= 3 ? [12, 24, 12] : 12);
    }
    var copy = COMBO_COPY[Math.min(chain, 5)];
    if (copy) {
      setStatus(copy, 1500, true);
      setMood(chain >= 4 ? 'rage' : 'shock');
      window.clearTimeout(state.moodResetTimer);
      state.moodResetTimer = window.setTimeout(function () {
        if (state.phase === 'playing' && state.timeRemaining > LOW_TIME_MS) setMood('laugh');
      }, 1200);
    }
  }

  async function attemptSwap(a, b) {
    if (!canInteract() || !Engine.areAdjacent(a, b, COLS)) return;
    var run = state.runId;
    state.busy = true;
    syncControls();
    clearSelection();
    clearHintHighlight();
    setStatus(DEFAULT_STATUS);
    sound.swap();

    Engine.swapCells(state.board, a, b);
    renderCell(a);
    renderCell(b);
    animateSwapIncoming(a, b);
    animateSwapIncoming(b, a);

    await wait(155);
    if (!isCurrentRun(run)) return;

    var matches = Engine.findMatches(state.board, ROWS, COLS);
    if (matches.cells.length === 0) {
      Engine.swapCells(state.board, a, b);
      renderCell(a);
      renderCell(b);
      animateSwapIncoming(a, b);
      animateSwapIncoming(b, a);
      state.cells[a].classList.add('is-invalid');
      state.cells[b].classList.add('is-invalid');
      sound.invalid();
      buzz(8);
      setStatus(randomItem(BAD_SWAP_COPY), 1200);
      await wait(280);
      if (!isCurrentRun(run)) return;
      state.cells[a].classList.remove('is-invalid');
      state.cells[b].classList.remove('is-invalid');
      state.busy = false;
      syncControls();
      setMood('speechless');
      window.clearTimeout(state.moodResetTimer);
      state.moodResetTimer = window.setTimeout(function () {
        if (state.phase === 'playing' && state.timeRemaining > LOW_TIME_MS) setMood('laugh');
      }, 950);
      finishIfEnding();
      return;
    }

    await resolveCascade(run);
    if (!isCurrentRun(run)) return;
    state.busy = false;
    syncControls();
    finishIfEnding();
  }

  async function resolveCascade(run) {
    var chain = 0;

    while (isCurrentRun(run)) {
      var matches = Engine.findMatches(state.board, ROWS, COLS);
      if (matches.cells.length === 0) break;

      chain += 1;
      state.maxChain = Math.max(state.maxChain, chain);
      state.cleared += matches.cells.length;
      var points = Engine.scoreForMatch(matches.cells.length, matches.runs, chain);
      state.score += points;
      updateScoreDisplay(true);
      updateComboText(chain);
      playMatchEffects(matches, chain, points);
      sound.match(chain, matches.cells.length);
      if (chain >= 3) shakeBoard(chain);

      matches.cells.forEach(function (index) {
        state.cells[index].classList.add('is-matched');
      });

      await wait(chain >= 2 ? 225 : 195);
      if (!isCurrentRun(run)) return;

      matches.cells.forEach(function (index) {
        state.board[index] = -1;
        state.cells[index].classList.remove('is-matched');
      });

      var collapsed = Engine.collapseBoard(state.board, ROWS, COLS, FACES.length);
      state.board = collapsed.board;
      renderAllCells();
      animateFalls(collapsed.falls);

      await wait(chain >= 2 ? 330 : 290);
    }

    if (!isCurrentRun(run)) return;

    if (chain >= 2) {
      window.clearTimeout(state.comboHideTimer);
      state.comboHideTimer = window.setTimeout(function () {
        dom.comboBadge.hidden = true;
      }, 900);
    }

    if (state.phase === 'playing') {
      clearSelection();
      if (!Engine.hasValidMove(state.board, ROWS, COLS)) {
        await autoShuffle(run);
        if (!isCurrentRun(run)) return;
      }
      if (!state.lowWarned) {
        window.clearTimeout(state.moodResetTimer);
        state.moodResetTimer = window.setTimeout(function () {
          if (state.phase === 'playing' && state.timeRemaining > LOW_TIME_MS) setMood('laugh');
        }, 1450);
      }
    }
  }

  async function autoShuffle(run) {
    setStatus('没有能消的表情了，自动重排一下～', 0, true);
    sound.shuffle();
    dom.board.classList.add('is-shuffling');
    await wait(250);
    if (!isCurrentRun(run)) return;
    state.board = Engine.shuffleBoard(ROWS, COLS, FACES.length);
    clearSelection();
    dom.board.classList.remove('is-shuffling');
    renderAllCells();
    animateDealIn();
    await wait(330);
    if (!isCurrentRun(run)) return;
    setStatus('重排完成，继续！', 1500);
  }

  /* =========================================================
     输入：点击、滑动、键盘
     ========================================================= */

  function handleTap(index) {
    if (!canInteract()) return;
    if (state.selected === null) {
      selectCell(index);
      return;
    }
    if (state.selected === index) {
      clearSelection();
      setStatus(DEFAULT_STATUS);
      return;
    }
    if (Engine.areAdjacent(state.selected, index, COLS)) {
      var first = state.selected;
      clearSelection();
      attemptSwap(first, index);
      return;
    }
    clearSelection();
    selectCell(index);
  }

  function selectCell(index) {
    clearSelection();
    state.selected = index;
    state.cells[index].classList.add('is-selected');
    var type = state.board[index];
    var face = FACES[type];
    sound.select();
    setMood(face.key);
    setStatus('选中「' + face.name + '」，再点一个相邻表情', 2200);
    window.clearTimeout(state.moodResetTimer);
    state.moodResetTimer = window.setTimeout(function () {
      if (state.phase === 'playing' && state.timeRemaining > LOW_TIME_MS) setMood('laugh');
    }, 1800);
  }

  function onBoardPointerDown(event) {
    if (!canInteract()) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (state.drag) return;
    var cell = event.target.closest ? event.target.closest('.cell') : null;
    if (!cell || !dom.board.contains(cell)) return;
    var index = Number(cell.dataset.index);
    if (!Number.isInteger(index)) return;
    state.drag = {
      pointerId: event.pointerId,
      startIndex: index,
      startX: event.clientX,
      startY: event.clientY,
      moved: false
    };
    cell.classList.add('is-pressed');
    try {
      dom.board.setPointerCapture(event.pointerId);
    } catch (err) {
      /* noop */
    }
  }

  function onBoardPointerMove(event) {
    if (!state.drag || event.pointerId !== state.drag.pointerId) return;
    var dx = event.clientX - state.drag.startX;
    var dy = event.clientY - state.drag.startY;
    if (dx * dx + dy * dy > 150) state.drag.moved = true;
  }

  function onBoardPointerUp(event) {
    if (!state.drag || event.pointerId !== state.drag.pointerId) return;
    var drag = state.drag;
    state.drag = null;
    var pressed = state.cells[drag.startIndex];
    if (pressed) pressed.classList.remove('is-pressed');
    state.ignoreClickUntil = performance.now() + 450;

    if (!canInteract()) return;
    var dx = event.clientX - drag.startX;
    var dy = event.clientY - drag.startY;
    var distance = Math.sqrt(dx * dx + dy * dy);

    if (distance > 16) {
      var row = Engine.rowOf(drag.startIndex, COLS);
      var col = Engine.colOf(drag.startIndex, COLS);
      var targetRow = row;
      var targetCol = col;
      if (Math.abs(dx) > Math.abs(dy)) {
        targetCol += dx > 0 ? 1 : -1;
      } else {
        targetRow += dy > 0 ? 1 : -1;
      }
      if (targetRow < 0 || targetRow >= ROWS || targetCol < 0 || targetCol >= COLS) return;
      var target = Engine.indexOf(targetRow, targetCol, COLS);
      clearSelection();
      attemptSwap(drag.startIndex, target);
      return;
    }

    handleTap(drag.startIndex);
  }

  function onBoardPointerCancel(event) {
    if (!state.drag || event.pointerId !== state.drag.pointerId) return;
    var cell = state.cells[state.drag.startIndex];
    if (cell) cell.classList.remove('is-pressed');
    state.drag = null;
  }

  function onBoardClick(event) {
    if (performance.now() < state.ignoreClickUntil) return;
    var cell = event.target.closest ? event.target.closest('.cell') : null;
    if (!cell || !dom.board.contains(cell)) return;
    var index = Number(cell.dataset.index);
    if (!Number.isInteger(index)) return;
    handleTap(index);
  }

  function onBoardKeyDown(event) {
    var cell = event.target.closest ? event.target.closest('.cell') : null;
    if (!cell) return;
    var index = Number(cell.dataset.index);
    if (!Number.isInteger(index)) return;
    var row = Engine.rowOf(index, COLS);
    var col = Engine.colOf(index, COLS);

    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      if (event.key === 'ArrowLeft') col = Math.max(0, col - 1);
      if (event.key === 'ArrowRight') col = Math.min(COLS - 1, col + 1);
      if (event.key === 'ArrowUp') row = Math.max(0, row - 1);
      if (event.key === 'ArrowDown') row = Math.min(ROWS - 1, row + 1);
      state.cells[Engine.indexOf(row, col, COLS)].focus();
      return;
    }

    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
      event.preventDefault();
      handleTap(index);
      return;
    }

    if (event.key === 'Escape') {
      clearSelection();
      setStatus(DEFAULT_STATUS);
    }
  }

  /* =========================================================
     提示 / 分享 / 彩纸
     ========================================================= */

  function useHint() {
    if (!canInteract()) return;
    var now = performance.now();
    if (state.hintCooldownUntil && now < state.hintCooldownUntil) return;
    state.hintCooldownUntil = now + 900;
    dom.btnHint.classList.add('is-cooling');
    window.setTimeout(function () {
      dom.btnHint.classList.remove('is-cooling');
    }, 900);

    clearSelection();
    clearHintHighlight();
    var hint = Engine.findHint(state.board, ROWS, COLS);
    if (!hint) {
      setStatus('好像卡住了，马上帮你洗牌～', 0, true);
      return;
    }
    state.cells[hint.a].classList.add('is-hint');
    state.cells[hint.b].classList.add('is-hint');
    sound.hint();
    setMood('speechless');
    setStatus('试试交换这两个表情', 2000);
    window.clearTimeout(useHint.timer);
    useHint.timer = window.setTimeout(function () {
      clearHintHighlight();
    }, 2300);
  }

  function openShareSheet() {
    if (state.phase !== 'result') return;
    dom.sharePreview.textContent = shareText();
    dom.shareUrl.textContent = getShareUrl();
    dom.wechatTip.hidden = !isWechatHideable();
    dom.btnNativeShare.hidden = !(navigator.share && !isWechatHideable());
    dom.btnCopyShare.textContent = '复制链接和文案';
    dom.shareSheet.hidden = false;
    state.shareOpen = true;
    sound.click();
  }

  function closeShareSheet() {
    dom.shareSheet.hidden = true;
    state.shareOpen = false;
  }

  async function copyShareText() {
    var text = shareText() + '\n' + getShareUrl();
    var copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch (err) {
      copied = false;
    }
    if (!copied) {
      try {
        var textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        textarea.style.top = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch (err) {
        copied = false;
      }
    }
    if (copied) {
      dom.btnCopyShare.textContent = '已复制 ✓';
      showToast('复制成功，去粘贴给朋友吧', 1900);
      window.setTimeout(function () {
        if (!dom.shareSheet.hidden) dom.btnCopyShare.textContent = '复制链接和文案';
      }, 1900);
    } else {
      dom.shareUrl.style.userSelect = 'text';
      dom.shareUrl.style.color = 'rgba(23,59,58,.7)';
      showToast('复制失败，长按下方链接手动复制', 2200);
    }
  }

  async function nativeShare() {
    if (!navigator.share) return;
    try {
      await navigator.share({
        title: 'mark消消乐',
        text: shareText(),
        url: getShareUrl()
      });
      closeShareSheet();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      showToast('这台设备暂时不能直接分享，复制链接试试', 1800);
    }
  }

  function spawnConfetti(isRecord) {
    if (REDUCED_MOTION) return;
    dom.confettiLayer.innerHTML = '';
    var colors = ['#FFD84A', '#FF6B5E', '#69DFAF', '#65CAFF', '#C4A8FF', '#FFF4DD'];
    var count = isRecord ? 34 : 20;
    for (var i = 0; i < count; i++) {
      var piece = document.createElement('span');
      piece.className = 'confetti';
      piece.style.left = (Math.random() * 100).toFixed(2) + '%';
      piece.style.setProperty('--w', (4 + Math.random() * 6).toFixed(1) + 'px');
      piece.style.setProperty('--h', (7 + Math.random() * 8).toFixed(1) + 'px');
      piece.style.setProperty('--color', colors[i % colors.length]);
      piece.style.setProperty('--rot', Math.round(Math.random() * 360) + 'deg');
      piece.style.setProperty('--duration', (2.4 + Math.random() * 2.1).toFixed(2) + 's');
      piece.style.setProperty('--delay', (Math.random() * 0.75).toFixed(2) + 's');
      dom.confettiLayer.appendChild(piece);
    }
    window.setTimeout(function () {
      dom.confettiLayer.innerHTML = '';
    }, 5200);
  }

  /* =========================================================
     启动
     ========================================================= */

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // 本地调试入口，正常游玩不会触发。
  if (/[?&]debug(?:[=&]|$)/.test(window.location.search)) {
    window.__MARK_DEBUG__ = {
      state: state,
      startRound: startRound,
      finishGame: finishGame,
      timeUp: timeUp,
      openShareSheet: openShareSheet
    };
  }
})();
