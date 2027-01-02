/* ==========================================================================
   TOEFL iBT 2026 · 90+ Master Studio — Full Interactive Application
   100% vanilla JS, zero dependencies, offline-first (file:// & http://)
   ========================================================================== */
(function () {
  "use strict";

  const STORAGE_KEY = "toefl2026_master_studio_v1";
  const OPT_LABELS = ["A", "B", "C", "D"];

  // --------------------------------------------------------------------------
  // State Management
  // --------------------------------------------------------------------------
  function defaultState() {
    return {
      theme: "light",
      routineIdx: 0, // 0: 45m (말해보카 30분 병행)
      sim: { r: 5.0, l: 4.5, w: 4.5, s: 4.0 },
      vocabSrs: {},
      bookmarks: [],
      vocabMistakes: [],
      questionMistakes: {},
      completed: {},
      drafts: {},
      dailyCheck: {},
      mockHistory: [],
      audioRate: 1.0,
      fontScale: "md", // md | lg | xl
      studyDates: [],
      questDay: 1,
      questMode: "45m", // "45m" | "25m"
      questProgress: {}, // { "1": { m1: true, m2: true, m3: true, clearedAt: "YYYY-MM-DD" } }
      soundFx: true,
      xp: 0,
      dailyVocabGoal: 15,
      goalThmDate: "2027-09-01",
      goalTuaDate: "2029-04-01",
      todayStats: {}, // { "YYYY-MM-DD": { vocab: 0, units: 0, xp: 0 } }
      unitAnswers: {}, // { [unitKey]: { ... } } + __mock__
      savedSessions: {}, // { [sessionKey]: { queueIds, idx, ... } }
      resume: {}, // last tab/unit/mode position for seamless continue
      customVocab: [], // user-added words clicked from passages/questions
      updatedAt: 0, // cloud sync timestamp
    };
  }

  const CLOUD_API_BASE = "https://toeflhaevoca-sync.dhtjd3311.workers.dev";
  const AUTH_STORAGE_KEY = "toefl2026_cloud_auth_v1";

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      const merged = Object.assign(defaultState(), parsed);
      merged.todayStats = (parsed && typeof parsed.todayStats === "object" && parsed.todayStats) ? parsed.todayStats : {};
      merged.unitAnswers = (parsed && typeof parsed.unitAnswers === "object" && parsed.unitAnswers) ? parsed.unitAnswers : {};
      merged.savedSessions = (parsed && typeof parsed.savedSessions === "object" && parsed.savedSessions) ? parsed.savedSessions : {};
      merged.resume = (parsed && typeof parsed.resume === "object" && parsed.resume) ? parsed.resume : {};
      merged.customVocab = Array.isArray(parsed && parsed.customVocab) ? parsed.customVocab : [];
      merged.updatedAt = typeof (parsed && parsed.updatedAt) === "number" ? parsed.updatedAt : 0;
      return merged;
    } catch (e) {
      return defaultState();
    }
  }

  let STATE = loadState();
  let _suppressCloudPush = false;
  function saveState() {
    if (!_suppressCloudPush) STATE.updatedAt = Date.now();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(STATE));
    } catch (e) {}
    updateSidebarStats();
    if (!_suppressCloudPush && typeof CloudSync !== "undefined" && CloudSync.isLoggedIn()) {
      CloudSync.schedulePush();
    }
  }

  let DATA = window.TOEFL_DATA || null;
  let currentTab = "dashboard";
  let activeTimerId = null;

  // Sub-view UI state
  const UI = {
    homeMode: "vocab", // vocab | bridge | reading | listening | writing | speaking | mock
    homeShowMap: false,
    homeShowTools: false,
    homeShowQuestMap: false,
    activeQuest: null, // { day, mission: 1|2|3, label, unitId? }
    questAllClearDay: null,
    bridgeSub: "lessons",
    bridgeLessonIdx: 0,
    vocabMode: "malhae", // malhae (DEFAULT!) | speak | dialogue | list | ctw | flashcard | quiz
    vocabDay: 1,
    vocabStage: "all",
    vocabFilter: "day", // day | due | bookmarks | mistakes | search
    vocabSearch: "",
    vocabShowDiagram: false,
    mvIdx: 0,
    mvCtx: "conv", // conv | acad
    mvInput: "",
    mvHintLevel: 0, // 0: none, 1: first letter+len, 2: V-core+syn, 3: half letters, 4: answer revealed
    mvAudioHintUsed: false,
    mvNearMissUsed: false,
    mvStatus: "idle", // idle | correct | wrong | synonym | nearmiss
    mvFeedback: "",
    mvDetailTab: "core", // core | acad | syn | audio
    mvListening: false,
    mvAnimateEnter: false,
    justClearedMission: null,
    wordLookupMode: false,
    wbFilter: "all", // all | custom | bookmark | due
    wbSearch: "",
    _activeRec: null,
    mvSession: null, // MalhaeVoca session queue + auto-retry + stats
    coverEn: false,
    coverKo: false,
    showEx: true,
    fcIndex: 0,
    fcFlipped: false,
    fcContextFront: false,
    speakIdx: 0,
    speakBlankMode: false,
    ctwVocabIdx: 0,
    quizState: null,
    readingSub: "ctw", // strategy | ctw | daily | academic
    readingIdx: { ctw: 0, daily: 0, academic: 0 },
    listeningSub: "cr", // strategy | cr | conv | ann | talk
    listeningIdx: { conv: 0, ann: 0, talk: 0 },
    writingSub: "bs", // strategy | bs | email | disc
    writingIdx: { bsSet: 1, email: 0, disc: 0 },
    speakingSub: "lr", // strategy | lr | ti
    speakingIdx: { lr: 0, ti: 0 },
    mockSec: "overview", // overview | reading | listening | writing | speaking | result
    mockAns: { ctw: {}, mcq: {}, bs: {} },
  };

  // --------------------------------------------------------------------------
  // Utilities
  // --------------------------------------------------------------------------
  function stopVoiceRecognition() {
    const rec = UI._activeRec;
    UI._activeRec = null;
    UI.mvListening = false;
    if (rec) {
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.abort();
      } catch (e) {}
    }
  }

  function resetMvCardState() {
    stopVoiceRecognition();
    UI.mvInput = "";
    UI.mvHintLevel = 0;
    UI.mvAudioHintUsed = false;
    UI.mvNearMissUsed = false;
    UI.mvWrongTries = 0;
    UI.mvStatus = "idle";
    UI.mvFeedback = "";
  }

  function levenshtein(a, b) {
    const s = String(a || "").toLowerCase();
    const t = String(b || "").toLowerCase();
    if (s === t) return 0;
    if (!s.length) return t.length;
    if (!t.length) return s.length;
    const prev = Array.from({ length: t.length + 1 }, (_, j) => j);
    for (let i = 1; i <= s.length; i++) {
      let cur = [i];
      for (let j = 1; j <= t.length; j++) {
        const cost = s[i - 1] === t[j - 1] ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      }
      for (let j = 0; j <= t.length; j++) prev[j] = cur[j];
    }
    return prev[t.length];
  }

  function esc(str) {
    if (str == null) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function toast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove("show"), 2600);
  }

  function clearActiveTimer() {
    if (activeTimerId) {
      clearInterval(activeTimerId);
      activeTimerId = null;
    }
  }

  function startCountdown(displayEl, totalSeconds, onDone) {
    clearActiveTimer();
    let rem = totalSeconds;
    const render = () => {
      const m = String(Math.floor(rem / 60)).padStart(2, "0");
      const s = String(rem % 60).padStart(2, "0");
      displayEl.textContent = `${m}:${s}`;
      displayEl.classList.toggle("urgent", rem <= 15);
    };
    render();
    activeTimerId = setInterval(() => {
      rem--;
      if (rem <= 0) {
        clearActiveTimer();
        rem = 0;
        render();
        if (onDone) onDone();
      } else {
        render();
      }
    }, 1000);
  }

  function copyText(txt, okMsg = "클립보드에 복사되었습니다.") {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(() => toast(okMsg)).catch(() => fallbackCopy(txt, okMsg));
    } else {
      fallbackCopy(txt, okMsg);
    }
  }

  function fallbackCopy(txt, okMsg) {
    const ta = document.createElement("textarea");
    ta.value = txt;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
    toast(okMsg);
  }

  function bandFromAvg(avg) {
    const rounded = Math.round(avg * 2) / 2;
    const map = {
      6.0: "114–120 (C2)",
      5.5: "107–113 (C1)",
      5.0: "95–106 (C1)",
      4.5: "86–94 (B2)",
      4.0: "72–85 (B2)",
      3.5: "58–71 (B1)",
      3.0: "44–57 (B1)",
      2.5: "34–43 (A2)",
      2.0: "24–33 (A2)",
    };
    return { band: rounded.toFixed(1), legacy: map[rounded] || "0–23 (A1)" };
  }

  function bandFromPct(pct) {
    if (pct >= 90) return 6.0;
    if (pct >= 82) return 5.5;
    if (pct >= 74) return 5.0;
    if (pct >= 65) return 4.5;
    if (pct >= 55) return 4.0;
    if (pct >= 45) return 3.5;
    return 3.0;
  }

  function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  // --------------------------------------------------------------------------
  // Audio Engine (3-Layer Native ETS Studio MP3 + Live Neural TTS + Safe Fallback)
  // --------------------------------------------------------------------------
  const AudioEngine = {
    voices: [],
    queueActive: false,
    playToken: 0,
    player: null,
    _ctx: null,
    serverStudioReady: false,
    shownFallbackTip: false,
    _seqTimer: null,
    _BAD_VOICE_RE: /Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Fred|Good News|Grandma|Grandpa|Jester|Junior|Organ|Ralph|Superstar|Trinoids|Whisper|Wobble|Zarvox|Eddy|Flo|Reed|Rocko|Sandy|Shelley/i,

    init() {
      // Persistent HTMLAudioElement so multi-turn sequences keep playing smoothly on iPhone Safari
      try {
        this.player = new Audio();
        this.player.preload = "auto";
      } catch (e) {}

      if ("speechSynthesis" in window) {
        const load = () => {
          this.voices = window.speechSynthesis.getVoices().filter((v) => /^en[-_]/i.test(v.lang));
        };
        load();
        window.speechSynthesis.onvoiceschanged = load;
      }

      // Auto-detect local Native Studio Neural TTS server (only on localhost / LAN)
      if (/^https?:$/i.test(window.location.protocol)) {
        const hn = window.location.hostname || "";
        const isLocal = hn === "localhost" || hn === "127.0.0.1" || hn.endsWith(".local") || /^192\.168\./.test(hn) || /^10\./.test(hn);
        if (isLocal) {
          fetch("/api/health", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((info) => {
              if (info && info.studio_tts) this.serverStudioReady = true;
            })
            .catch(() => {});
        }
      }
    },

    normKey(text) {
      return String(text || "").trim().toLowerCase().replace(/\s+/g, " ");
    },

    lookupManifest(text, opts = {}) {
      const m = window.TOEFL_AUDIO_MANIFEST;
      if (!m) return null;
      if (opts.audioId && m.byId && m.byId[opts.audioId]) {
        return m.byId[opts.audioId];
      }
      const nk = this.normKey(text);
      if (nk && m.byText && m.byText[nk]) {
        return m.byText[nk];
      }
      return null;
    },

    resolveStudioUrl(text, opts = {}) {
      const entry = this.lookupManifest(text, opts);
      if (entry && entry.f) {
        return { url: entry.f, label: entry.l || "원어민 스튜디오", accent: entry.a || "US", source: "manifest" };
      }
      if (this.serverStudioReady && text && text.trim()) {
        const gender = opts.gender || opts.voice || "female";
        const q = new URLSearchParams({ text: text.trim(), gender });
        if (opts.neuralVoice) q.set("voice", opts.neuralVoice);
        return {
          url: `/api/tts?${q.toString()}`,
          label: gender === "male" ? "US 남성 · Neural" : "US 여성 · Neural",
          accent: "US",
          source: "server",
        };
      }
      return null;
    },

    pickVoice(gender = "female") {
      if (!this.voices.length) return null;
      const clean = this.voices.filter((v) => !this._BAD_VOICE_RE.test(v.name));
      const pool0 = clean.length ? clean : this.voices;
      const score = (v) => {
        let s = 0;
        if (/Premium|Enhanced|Neural|Natural|Siri/i.test(v.name)) s += 50;
        if (/Google US English|Samantha|Ava|Zoe|Nicky|Evan|Nathan|Tom|Alex|Allison|Daniel|Karen/i.test(v.name)) s += 20;
        if (/en[-_]US/i.test(v.lang)) s += 15;
        if (gender === "male" && /Evan|Nathan|Tom|Alex|Aaron|Daniel|Arthur|Matthew|David|Male/i.test(v.name)) s += 25;
        if (gender !== "male" && /Ava|Zoe|Samantha|Nicky|Allison|Victoria|Karen|Siri|Female/i.test(v.name)) s += 25;
        return s;
      };
      return [...pool0].sort((a, b) => score(b) - score(a))[0] || pool0[0];
    },

    stop() {
      this.playToken++;
      this.queueActive = false;
      if (this._seqTimer) {
        clearTimeout(this._seqTimer);
        this._seqTimer = null;
      }
      if (this.player) {
        try {
          this.player.onended = null;
          this.player.onerror = null;
          this.player.pause();
          this.player.currentTime = 0;
        } catch (e) {}
      }
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    },

    _playAudioUrl(url, rate, token, onDone, onFail) {
      const p = this.player || new Audio();
      this.player = p;
      p.onended = null;
      p.onerror = null;
      try {
        p.pause();
      } catch (e) {}
      p.src = url;
      const targetRate = rate || STATE.audioRate || 1.0;
      try {
        p.preservesPitch = true;
        p.mozPreservesPitch = true;
        p.webkitPreservesPitch = true;
        p.playbackRate = targetRate;
      } catch (e) {}

      let finished = false;
      const done = () => {
        if (finished || token !== this.playToken) return;
        finished = true;
        if (onDone) onDone();
      };
      const fail = () => {
        if (finished || token !== this.playToken) return;
        finished = true;
        if (onFail) onFail();
      };

      p.onended = done;
      p.onerror = fail;
      const pr = p.play();
      if (pr && typeof pr.then === "function") {
        pr.then(() => {
          try { p.playbackRate = targetRate; } catch (e) {}
        }).catch(fail);
      }
    },

    _speakBrowserFallback(text, opts = {}, token = this.playToken) {
      if (!("speechSynthesis" in window)) {
        toast("이 브라우저는 음성 합성을 지원하지 않습니다.");
        if (opts.onend) opts.onend();
        return;
      }
      if (!this.shownFallbackTip && window.location.protocol === "file:") {
        this.shownFallbackTip = true;
        toast("팁: 모든 단어 예문까지 원어민 스튜디오 음성으로 들으려면 start_iphone_server.command로 실행하세요.");
      }
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "en-US";
      u.rate = opts.rate || STATE.audioRate || 1.0;
      u.pitch = opts.gender === "male" ? 0.94 : 1.02;
      const v = this.pickVoice(opts.gender || "female");
      if (v) u.voice = v;
      u.onend = () => {
        if (token === this.playToken && opts.onend) opts.onend();
      };
      window.speechSynthesis.speak(u);
    },

    speak(text, opts = {}) {
      const clean = String(text || "").trim();
      if (!clean) {
        if (opts.onend) opts.onend();
        return;
      }
      this.stop();
      const token = this.playToken;
      const resolved = this.resolveStudioUrl(clean, opts);
      if (resolved) {
        if (opts.onMeta) opts.onMeta(resolved);
        this._playAudioUrl(
          resolved.url,
          opts.rate || STATE.audioRate || 1.0,
          token,
          () => { if (opts.onend) opts.onend(); },
          () => this._speakBrowserFallback(clean, opts, token)
        );
        return;
      }
      this._speakBrowserFallback(clean, opts, token);
    },

    speakSequence(segments, onStep, onDone) {
      if (!segments || !segments.length) {
        if (onDone) onDone();
        return;
      }
      this.stop();
      this.queueActive = true;
      const token = this.playToken;
      let i = 0;

      const next = () => {
        if (!this.queueActive || token !== this.playToken || i >= segments.length) {
          this.queueActive = false;
          if (onStep) onStep(-1, null);
          if (onDone) onDone();
          return;
        }
        const seg = segments[i];
        const segText = String(seg.text || "").trim();
        if (!segText) {
          i++;
          next();
          return;
        }
        const opts = {
          audioId: seg.audioId,
          gender: seg.voice || "female",
          neuralVoice: seg.neuralVoice,
          rate: seg.rate || STATE.audioRate || 1.0,
        };
        const resolved = this.resolveStudioUrl(segText, opts);
        if (onStep) onStep(i, resolved);

        const advance = () => {
          if (!this.queueActive || token !== this.playToken) return;
          i++;
          // Natural ETS conversational / paragraph breath pause
          this._seqTimer = setTimeout(next, seg.pauseMs || 300);
        };

        if (resolved) {
          this._playAudioUrl(resolved.url, opts.rate, token, advance, () => {
            this._speakBrowserFallback(segText, { ...opts, onend: advance }, token);
          });
        } else {
          this._speakBrowserFallback(segText, { ...opts, onend: advance }, token);
        }
      };
      next();
    },

    _getAudioCtx() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!this._ctx || this._ctx.state === "closed") {
        this._ctx = new AC();
      }
      if (this._ctx.state === "suspended") {
        this._ctx.resume().catch(() => {});
      }
      return this._ctx;
    },

    beep(freq = 880, durMs = 220) {
      try {
        const ctx = this._getAudioCtx();
        if (!ctx) return;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.16, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durMs / 1000);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + durMs / 1000);
      } catch (e) {}
    },
  };

  // --------------------------------------------------------------------------
  // Live Microphone Recorder (Speaking Lab)
  // --------------------------------------------------------------------------
  const MicRecorder = {
    mr: null,
    chunks: [],
    stream: null,
    _timerId: null,
    _clearTimer() {
      if (this._timerId) {
        clearInterval(this._timerId);
        this._timerId = null;
      }
    },
    _releaseStream() {
      if (this.stream) {
        try { this.stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
        this.stream = null;
      }
    },
    isRecording() {
      return !!(this.mr && this.mr.state === "recording");
    },
    pickMimeType() {
      if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
      const candidates = [
        "audio/mp4;codecs=mp4a.40.2",
        "audio/mp4",
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/ogg;codecs=opus",
      ];
      return candidates.find((m) => {
        try { return MediaRecorder.isTypeSupported(m); } catch (e) { return false; }
      }) || "";
    },
    async start(maxSec, onTick, onFinish, onFail) {
      this.stop();
      const fail = (msg) => {
        this._clearTimer();
        this._releaseStream();
        toast(msg);
        if (onFail) onFail(msg);
      };
      if (window.location.protocol === "file:") {
        fail("로컬 파일(file://)에서는 마이크가 제한됩니다. 웹사이트(https) 주소로 열어 주세요.");
        return false;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
        fail("이 브라우저는 마이크 녹음을 지원하지 않습니다. Safari 또는 Chrome 최신 버전을 사용해 주세요.");
        return false;
      }
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        this.chunks = [];
        const mimeType = this.pickMimeType();
        const opts = mimeType ? { mimeType } : undefined;
        const mr = opts ? new MediaRecorder(this.stream, opts) : new MediaRecorder(this.stream);
        this.mr = mr;
        mr.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) this.chunks.push(e.data);
        };
        mr.onerror = () => {
          fail("마이크 녹음 중 오류가 발생했습니다. 다시 시도해 주세요.");
        };
        mr.onstop = () => {
          this._clearTimer();
          const finalType = mr.mimeType || mimeType || "audio/webm";
          const hasData = this.chunks.length > 0;
          const blob = hasData ? new Blob(this.chunks, { type: finalType }) : null;
          this.chunks = [];
          this._releaseStream();
          if (this.mr === mr) this.mr = null;
          if (!blob || blob.size === 0) {
            const msg = "녹음된 소리가 없습니다. 마이크 입력을 확인한 뒤 다시 시도해 주세요.";
            toast(msg);
            if (onFail) onFail(msg);
            return;
          }
          const url = URL.createObjectURL(blob);
          if (onFinish) onFinish(url);
        };
        mr.start();
        let left = maxSec;
        if (onTick) onTick(left);
        this._clearTimer();
        this._timerId = setInterval(() => {
          left--;
          if (left <= 0) {
            this._clearTimer();
            this.stop();
            return;
          }
          if (onTick) onTick(left);
        }, 1000);
        return true;
      } catch (err) {
        const name = (err && err.name) || "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          fail("마이크 권한이 거부되었습니다. 브라우저 주소창 또는 기기 설정에서 마이크를 허용해 주세요.");
        } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          fail("연결된 마이크를 찾을 수 없습니다. 마이크 연결을 확인해 주세요.");
        } else {
          fail("마이크 녹음을 시작할 수 없습니다. 권한과 연결 상태를 확인해 주세요.");
        }
        return false;
      }
    },
    stop() {
      this._clearTimer();
      if (this.mr && this.mr.state !== "inactive") {
        try { this.mr.stop(); } catch (e) { this._releaseStream(); }
      } else {
        this._releaseStream();
      }
    },
  };

  // --------------------------------------------------------------------------
  // Ebbinghaus 7-Level Automatic SRS & Memory Curve Helpers (MalhaeVoca-Style)
  // --------------------------------------------------------------------------
  const SRS_INTERVAL_DAYS = [0, 1, 3, 7, 14, 30, 60, 120];

  function normalizeSrsEntry(raw) {
    if (!raw) return { lv: 0, interval: 0, ease: 2.5, reps: 0, streak: 0, wrongCount: 0, due: 0, lastReviewed: 0, status: "new" };
    let lv = typeof raw.lv === "number" ? raw.lv : 0;
    if (lv === 0 && raw.reps > 0) {
      const iv = raw.interval || 1;
      lv = iv >= 60 ? 6 : iv >= 30 ? 5 : iv >= 14 ? 4 : iv >= 7 ? 3 : iv >= 3 ? 2 : 1;
    }
    return {
      lv: Math.max(0, Math.min(7, lv)),
      interval: raw.interval || SRS_INTERVAL_DAYS[lv] || 0,
      ease: raw.ease || 2.5,
      reps: raw.reps || 0,
      streak: raw.streak || 0,
      wrongCount: raw.wrongCount || 0,
      due: raw.due || 0,
      lastReviewed: raw.lastReviewed || 0,
      status: lv >= 5 ? "mastered" : lv >= 3 ? "review" : lv >= 1 ? "learning" : (raw.status || "new"),
    };
  }

  function getDueVocab() {
    const now = Date.now();
    return DATA.vocab.filter((w) => {
      const s = STATE.vocabSrs[w.id];
      return s && s.due && s.due <= now;
    });
  }

  function nextDueTimestamp(days) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + Math.max(1, days));
    return d.getTime();
  }

  function getMemoryStats() {
    const now = Date.now();
    const DAY = 86400000;
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const base = todayStart.getTime();
    let lvNew = 0, lvShort = 0, lvMid = 0, lvMaster = 0;
    let dueToday = 0, dueTomorrow = 0, due3d = 0, due7d = 0, due30d = 0;
    for (const w of (DATA.vocab || [])) {
      const s = STATE.vocabSrs[w.id];
      if (!s) { lvNew++; continue; }
      const n = normalizeSrsEntry(s);
      if (n.lv === 0) lvNew++;
      else if (n.lv <= 2) lvShort++;
      else if (n.lv <= 4) lvMid++;
      else lvMaster++;
      if (n.due) {
        const diff = n.due - base;
        if (n.due <= now) dueToday++;
        else if (diff <= DAY) dueTomorrow++;
        else if (diff <= 3 * DAY) due3d++;
        else if (diff <= 7 * DAY) due7d++;
        else if (diff <= 30 * DAY) due30d++;
      }
    }
    const total = (DATA.vocab || []).length || 1500;
    return { total, lvNew, lvShort, lvMid, lvMaster, dueToday, dueTomorrow, due3d, due7d, due30d };
  }

  function getUserLevelInfo() {
    const xp = STATE.xp || 0;
    const perLv = 150;
    const level = Math.floor(xp / perLv) + 1;
    const curr = xp % perLv;
    const pct = Math.round((curr / perLv) * 100);
    return { xp, level, curr, perLv, pct };
  }

  function calcDDay(dateStr) {
    if (!dateStr) return null;
    const target = new Date(`${dateStr}T00:00:00`);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.ceil((target - today) / 86400000);
  }

  function addXp(amount) {
    STATE.xp = Math.max(0, (STATE.xp || 0) + amount);
    recordTodayStat("xp", amount);
  }

  function recordTodayStat(field, delta = 1) {
    if (!STATE.todayStats) STATE.todayStats = {};
    const tk = todayKey();
    if (!STATE.todayStats[tk]) STATE.todayStats[tk] = { vocab: 0, units: 0, xp: 0 };
    STATE.todayStats[tk][field] = Math.max(0, (STATE.todayStats[tk][field] || 0) + delta);
  }

  function getTodayVocabCount() {
    const tk = todayKey();
    const recorded = (STATE.todayStats && STATE.todayStats[tk] && STATE.todayStats[tk].vocab) || 0;
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const ts = start.getTime();
    let reviewed = 0;
    for (const entry of Object.values(STATE.vocabSrs || {})) {
      if (entry && entry.lastReviewed && entry.lastReviewed >= ts) reviewed++;
    }
    return Math.max(recorded, reviewed);
  }

  function saveResumeState(extra = {}) {
    if (!STATE.resume) STATE.resume = {};
    if (extra.lastTab === "dashboard") return;
    STATE.resume = Object.assign({}, STATE.resume, {
      vocabDay: UI.vocabDay,
      vocabFilter: UI.vocabFilter,
      vocabMode: UI.vocabMode,
      bridgeSub: UI.bridgeSub,
      bridgeLessonIdx: UI.bridgeLessonIdx,
      readingSub: UI.readingSub,
      readingIdx: Object.assign({}, UI.readingIdx),
      listeningSub: UI.listeningSub,
      listeningIdx: Object.assign({}, UI.listeningIdx),
      writingSub: UI.writingSub,
      writingIdx: Object.assign({}, UI.writingIdx),
      speakingSub: UI.speakingSub,
      speakingIdx: Object.assign({}, UI.speakingIdx),
      mockSec: UI.mockSec,
      activeQuest: UI.activeQuest ? Object.assign({}, UI.activeQuest) : null,
      updatedAt: Date.now(),
    }, extra);
    if (!STATE.resume.lastTab && currentTab !== "dashboard") {
      STATE.resume.lastTab = currentTab;
    }
    saveState();
  }

  function restoreResumeState() {
    const r = STATE.resume || {};
    if (r.vocabDay >= 1 && r.vocabDay <= 50) UI.vocabDay = r.vocabDay;
    if (r.vocabFilter && r.vocabFilter !== "search") UI.vocabFilter = r.vocabFilter;
    if (r.vocabMode) UI.vocabMode = r.vocabMode;
    if (r.bridgeSub) UI.bridgeSub = r.bridgeSub;
    if (typeof r.bridgeLessonIdx === "number") UI.bridgeLessonIdx = r.bridgeLessonIdx;
    if (r.readingSub) UI.readingSub = r.readingSub;
    if (r.readingIdx && typeof r.readingIdx === "object") Object.assign(UI.readingIdx, r.readingIdx);
    if (r.listeningSub) UI.listeningSub = r.listeningSub;
    if (r.listeningIdx && typeof r.listeningIdx === "object") Object.assign(UI.listeningIdx, r.listeningIdx);
    if (r.writingSub) UI.writingSub = r.writingSub;
    if (r.writingIdx && typeof r.writingIdx === "object") Object.assign(UI.writingIdx, r.writingIdx);
    if (r.speakingSub) UI.speakingSub = r.speakingSub;
    if (r.speakingIdx && typeof r.speakingIdx === "object") Object.assign(UI.speakingIdx, r.speakingIdx);
    if (r.mockSec) UI.mockSec = r.mockSec;
    if (r.activeQuest && r.activeQuest.day) UI.activeQuest = Object.assign({}, r.activeQuest);
    if (STATE.unitAnswers && STATE.unitAnswers.__mock__) {
      const m = STATE.unitAnswers.__mock__;
      UI.mockAns = {
        ctw: Object.assign({}, m.ctw || {}),
        mcq: Object.assign({}, m.mcq || {}),
        bs: Object.assign({}, m.bs || {}),
      };
    }
  }

  function getResumeSummary() {
    const r = STATE.resume;
    if (!r || !r.lastTab || r.lastTab === "dashboard") return null;
    const t = r.lastTab;
    let title = r.lastLabel || "";
    let detail = r.lastDetail || "";
    if (t === "vocab") {
      const sKey = `${UI.vocabFilter}:${UI.vocabFilter === "quest15" ? (UI.activeQuest?.day || STATE.questDay) : UI.vocabDay}`;
      const sv = STATE.savedSessions && STATE.savedSessions[sKey];
      if (!title) title = UI.vocabFilter === "quest15" ? `Day ${UI.activeQuest?.day || STATE.questDay} 어휘` : `Day ${String(UI.vocabDay).padStart(2, "0")} 어휘`;
      if (sv && !sv.finished && Array.isArray(sv.queue) && sv.idx < sv.queue.length) {
        detail = `${sv.idx + 1} / ${sv.queue.length}번째 단어부터 이어서`;
      } else if (!detail) {
        detail = "마지막 보던 어휘 화면으로 이동";
      }
    } else if (t === "bridge") {
      const ls = (DATA.foundation.bridge_lessons || [])[UI.bridgeLessonIdx];
      title = ls ? `Bridge ${String(ls.number).padStart(2, "0")}강 · ${ls.title}` : "기초 브릿지 12강";
      if (!detail && ls) {
        const ans = (STATE.unitAnswers[ls.id] && STATE.unitAnswers[ls.id].mcq) || {};
        detail = `확인문제 ${Object.keys(ans).length} / ${(ls.quick_checks || []).length} 완료`;
      }
    } else if (t === "reading") {
      const subLabel = UI.readingSub === "ctw" ? "CTW" : UI.readingSub === "daily" ? "Daily Life" : "Academic";
      title = title || `Reading · ${subLabel}`;
      detail = detail || "마지막 풀던 지문 이어서";
    } else if (t === "listening") {
      const subLabel = UI.listeningSub === "cr" ? "즉각 응답" : UI.listeningSub === "conv" ? "대화" : UI.listeningSub === "ann" ? "공지" : "학술 강의";
      title = title || `Listening · ${subLabel}`;
      detail = detail || "마지막 듣던 세트 이어서";
    } else if (t === "writing") {
      title = title || `Writing · ${UI.writingSub === "bs" ? "문장 배열 Set " + UI.writingIdx.bsSet : UI.writingSub === "email" ? "이메일" : "학술 토론"}`;
      detail = detail || "작성하던 과제 이어서";
    } else if (t === "speaking") {
      title = title || `Speaking · ${UI.speakingSub === "lr" ? "Listen & Repeat Set " + (UI.speakingIdx.lr + 1) : "Interview Set " + (UI.speakingIdx.ti + 1)}`;
      detail = detail || "연습하던 문장 이어서";
    } else if (t === "mock") {
      title = title || "실전 모의고사";
      detail = detail || `섹션: ${UI.mockSec}`;
    } else {
      return null;
    }
    return { tab: t, title, detail };
  }

  function isReducedMotion() {
    try {
      return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (e) {
      return false;
    }
  }

  function playSfx(type = "correct", combo = 0) {
    if (!STATE.soundFx) return;
    try {
      const ctx = AudioEngine._getAudioCtx();
      if (!ctx) return;
      const playTone = (freq, start, dur, vol = 0.09, wave = "sine") => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = wave;
        osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
        gain.gain.setValueAtTime(0.0001, ctx.currentTime + start);
        gain.gain.exponentialRampToValueAtTime(vol, ctx.currentTime + start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + start);
        osc.stop(ctx.currentTime + start + dur + 0.02);
      };
      if (type === "combo") {
        const semitones = Math.min(8, Math.max(0, combo - 1));
        const mult = Math.pow(2, semitones / 12);
        playTone(587.33 * mult, 0, 0.14, 0.09, "triangle");
        playTone(880.0 * mult, 0.065, 0.24, 0.11, "triangle");
      } else if (type === "correct") {
        playTone(587.33, 0, 0.13, 0.085, "sine");
        playTone(880.0, 0.07, 0.22, 0.1, "sine");
      } else if (type === "nearmiss") {
        playTone(440, 0, 0.12, 0.07, "sine");
        playTone(493.88, 0.08, 0.14, 0.06, "sine");
      } else if (type === "wrong") {
        playTone(293.66, 0, 0.14, 0.075, "triangle");
        playTone(220.0, 0.09, 0.2, 0.065, "triangle");
      } else if (type === "mission") {
        playTone(523.25, 0, 0.16, 0.09, "triangle");
        playTone(659.25, 0.08, 0.16, 0.1, "triangle");
        playTone(783.99, 0.16, 0.28, 0.12, "triangle");
      } else if (type === "allclear") {
        playTone(523.25, 0, 0.18, 0.1, "triangle");
        playTone(659.25, 0.08, 0.18, 0.1, "triangle");
        playTone(783.99, 0.16, 0.18, 0.11, "triangle");
        playTone(1046.5, 0.24, 0.34, 0.13, "triangle");
        playTone(1318.5, 0.34, 0.42, 0.1, "sine");
      }
    } catch (e) {}
  }

  function launchConfetti(mode = "mini") {
    if (isReducedMotion()) return;
    try {
      const existing = document.querySelector(".thv-confetti-canvas");
      if (existing) existing.remove();
      const canvas = document.createElement("canvas");
      canvas.className = "thv-confetti-canvas";
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      document.body.appendChild(canvas);

      const colors = ["#2663EB", "#167A55", "#F5C03E", "#E06D3B", "#7C3AED", "#38BDF8"];
      const count = mode === "full" ? 64 : 22;
      const pieces = Array.from({ length: count }, (_, i) => {
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * (mode === "full" ? 1.55 : 1.15);
        const speed = (mode === "full" ? 8.5 : 6.5) + Math.random() * 6.5;
        return {
          x: mode === "full" ? (i % 2 === 0 ? w * 0.28 : w * 0.72) : w * 0.5,
          y: mode === "full" ? h * 0.44 : h * 0.28,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - Math.random() * 2,
          size: 5 + Math.random() * 6,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.28,
          color: colors[i % colors.length],
          shape: i % 3 === 0 ? "circle" : "rect",
          life: 1,
        };
      });

      const start = performance.now();
      const maxDur = mode === "full" ? 2100 : 1200;
      const step = (now) => {
        const elapsed = now - start;
        ctx.clearRect(0, 0, w, h);
        let alive = 0;
        for (const p of pieces) {
          p.vy += 0.28;
          p.vx *= 0.99;
          p.x += p.vx;
          p.y += p.vy;
          p.rot += p.vrot;
          p.life = Math.max(0, 1 - elapsed / maxDur);
          if (p.life <= 0 || p.y > h + 30) continue;
          alive++;
          ctx.save();
          ctx.globalAlpha = p.life;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          if (p.shape === "circle") {
            ctx.beginPath();
            ctx.arc(0, 0, p.size * 0.5, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.fillRect(-p.size * 0.5, -p.size * 0.32, p.size, p.size * 0.64);
          }
          ctx.restore();
        }
        if (alive > 0 && elapsed < maxDur) requestAnimationFrame(step);
        else canvas.remove();
      };
      requestAnimationFrame(step);
    } catch (e) {}
  }

  function popXpFloat(deltaXp, extraText = "", anchorEl = null) {
    if (!deltaXp && !extraText) return;
    try {
      const el = document.createElement("div");
      const isCombo = extraText && extraText.includes("콤보");
      el.className = `thv-xp-float${isCombo ? " is-combo" : ""}`;
      el.textContent = `${deltaXp ? `+${deltaXp} XP` : ""}${deltaXp && extraText ? " · " : ""}${extraText || ""}`;
      if (anchorEl && anchorEl.getBoundingClientRect) {
        const r = anchorEl.getBoundingClientRect();
        el.style.left = `${Math.max(70, Math.min(window.innerWidth - 70, r.left + r.width / 2))}px`;
        el.style.top = `${Math.max(68, Math.min(window.innerHeight - 140, r.top))}px`;
      }
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 1100);
    } catch (e) {}
  }

  let _achieveTimer = null;
  function showAutoCheckBanner(title, subtitle = "", xp = 0) {
    try {
      const prev = document.querySelector(".thv-achieve-banner");
      if (prev) prev.remove();
      if (_achieveTimer) clearTimeout(_achieveTimer);
      const b = document.createElement("div");
      b.className = "thv-achieve-banner";
      b.setAttribute("role", "status");
      b.innerHTML = `
        <span class="thv-ab-ico">${svgIcon("check", 18)}</span>
        <div class="thv-ab-body">
          <strong>${esc(title)}</strong>
          ${subtitle ? `<small>${esc(subtitle)}</small>` : ""}
        </div>
        ${xp > 0 ? `<span class="thv-ab-xp">+${xp} XP</span>` : ""}
      `;
      document.body.appendChild(b);
      _achieveTimer = setTimeout(() => {
        b.remove();
        _achieveTimer = null;
      }, 3450);
    } catch (e) {}
  }

  function saveMvSession(sess) {
    if (!sess || !sess.key) return;
    if (!STATE.savedSessions) STATE.savedSessions = {};
    STATE.savedSessions[sess.key] = {
      key: sess.key,
      queue: (sess.queue || []).map((it) => ({
        id: it.word && it.word.id,
        isRetry: !!it.isRetry,
        retries: it.retries || 0,
      })).filter((x) => x.id),
      idx: sess.idx || 0,
      totalInitial: sess.totalInitial || 0,
      firstTryRight: sess.firstTryRight || 0,
      retriesCleared: sess.retriesCleared || 0,
      retryScheduledCount: sess.retryScheduledCount || 0,
      combo: sess.combo || 0,
      maxCombo: sess.maxCombo || 0,
      xpEarned: sess.xpEarned || 0,
      scheduled: Object.assign({ d1: 0, d3: 0, d7: 0, d14p: 0, master: 0 }, sess.scheduled || {}),
      finished: !!sess.finished,
      updatedAt: Date.now(),
    };
    // Keep latest 12 sessions to stay lightweight in localStorage
    const keys = Object.keys(STATE.savedSessions);
    if (keys.length > 12) {
      keys.sort((a, b) => (STATE.savedSessions[a].updatedAt || 0) - (STATE.savedSessions[b].updatedAt || 0));
      while (keys.length > 12) delete STATE.savedSessions[keys.shift()];
    }
    saveState();
  }

  function clearSavedMvSession(key) {
    if (STATE.savedSessions && key) {
      delete STATE.savedSessions[key];
      saveState();
    }
  }

  function loadOrCreateMvSession(words, key) {
    const saved = STATE.savedSessions && STATE.savedSessions[key];
    if (saved && !saved.finished && Array.isArray(saved.queue) && saved.queue.length > 0 && saved.idx < saved.queue.length) {
      const byId = new Map((DATA.vocab || []).map((w) => [w.id, w]));
      for (const cw of (STATE.customVocab || [])) {
        if (cw && cw.id && !byId.has(cw.id)) byId.set(cw.id, customToQuizWord(cw));
      }
      const restoredQueue = saved.queue
        .map((it) => (byId.has(it.id) ? { word: byId.get(it.id), isRetry: !!it.isRetry, retries: it.retries || 0 } : null))
        .filter(Boolean);
      if (restoredQueue.length > 0 && saved.idx < restoredQueue.length) {
        return {
          key,
          queue: restoredQueue,
          idx: saved.idx,
          totalInitial: saved.totalInitial || restoredQueue.length,
          firstTryRight: saved.firstTryRight || 0,
          retriesCleared: saved.retriesCleared || 0,
          retryScheduledCount: saved.retryScheduledCount || 0,
          combo: saved.combo || 0,
          maxCombo: saved.maxCombo || 0,
          xpEarned: saved.xpEarned || 0,
          scheduled: Object.assign({ d1: 0, d3: 0, d7: 0, d14p: 0, master: 0 }, saved.scheduled || {}),
          lastOutcome: null,
          finished: false,
          resumed: saved.idx > 0,
        };
      }
    }
    const sess = createMvSession(words, key);
    // If no saved session exists, smartly start from first word not yet reviewed today
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const ts = startOfToday.getTime();
    const firstUnseen = words.findIndex((w) => {
      const s = STATE.vocabSrs[w.id];
      return !s || !s.lastReviewed || s.lastReviewed < ts;
    });
    if (firstUnseen > 0) {
      sess.idx = firstUnseen;
      sess.resumed = true;
    }
    return sess;
  }

  function updateQuestBannerInPlace() {
    const existing = document.querySelector(".q-active-banner");
    if (!existing) return;
    const replacement = buildQuestBannerEl();
    if (replacement) existing.replaceWith(replacement);
  }

  function autoCheckQuestMission(opts = {}) {
    const category = opts.category || "";
    const unitId = opts.unitId || "";
    const qDay = UI.activeQuest?.day || STATE.questDay || 1;
    const qPlan = getQuestPlan(qDay);
    const rec = getQuestRecord(qDay);

    let matchedKey = null;
    const vocabReady = category !== "vocab" || !!opts.force || getTodayVocabCount() >= (STATE.dailyVocabGoal || 15);
    if (UI.activeQuest && !rec[`m${UI.activeQuest.mission}`]) {
      const aq = UI.activeQuest;
      if (aq.unitId && unitId && aq.unitId === unitId && vocabReady) matchedKey = `m${aq.mission}`;
      else if (aq.mission === 1 && category === "vocab" && vocabReady) matchedKey = "m1";
      else if (aq.mission === 3 && category === "speaking") matchedKey = "m3";
      else if (aq.mission === 2 && ["bridge", "reading", "listening", "writing", "mock"].includes(category)) matchedKey = "m2";
    }
    if (!matchedKey) {
      if (category === "vocab" && !rec.m1 && vocabReady) {
        matchedKey = "m1";
      } else if (category === "speaking" && !rec.m3) {
        matchedKey = "m3";
      } else {
        const m2 = qPlan.missions[1];
        if (m2 && !rec.m2) {
          if (unitId && m2.unitId === unitId) matchedKey = "m2";
          else if (
            (category === "bridge" && qDay <= 12) ||
            (category === "reading" && ((qDay >= 13 && qDay <= 36) || (qDay >= 81 && qDay <= 96))) ||
            (category === "listening" && qDay >= 37 && qDay <= 58) ||
            (category === "writing" && qDay >= 59 && qDay <= 80) ||
            (category === "mock" && qDay >= 97)
          ) {
            matchedKey = "m2";
          }
        }
      }
    }
    if (matchedKey) {
      markQuestMission(qDay, matchedKey, {
        unitId: unitId || (qPlan.missions.find((m) => m.key === matchedKey) || {}).unitId,
        skipRender: true,
        auto: true,
      });
      updateQuestBannerInPlace();
      return matchedKey;
    }
    return null;
  }

  function autoCompleteUnit(unitId, opts = {}) {
    if (!unitId) return false;
    touchStudyDate();
    const wasDone = !!STATE.completed[unitId];
    if (!wasDone) {
      STATE.completed[unitId] = true;
      recordTodayStat("units", 1);
      const xp = opts.xp != null ? opts.xp : 30;
      if (xp > 0) addXp(xp);
      saveState();
      const missionCleared = autoCheckQuestMission({ category: opts.category, unitId });
      if (!missionCleared) {
        playSfx("mission");
        launchConfetti("mini");
        showAutoCheckBanner("자동 완료 체크됨", opts.label || unitId, xp);
      }
      return true;
    }
    autoCheckQuestMission({ category: opts.category, unitId });
    saveState();
    return false;
  }

  function getMissionLiveProgress(m, qDay) {
    const rec = getQuestRecord(qDay);
    if (rec[m.key]) return { done: true, curr: 1, total: 1, pct: 100, label: "" };
    if (m.key === "m1") {
      const sKey = `quest15:${qDay}`;
      const sv = STATE.savedSessions && STATE.savedSessions[sKey];
      if (sv && !sv.finished && sv.idx > 0 && Array.isArray(sv.queue) && sv.queue.length) {
        return { done: false, curr: sv.idx, total: sv.queue.length, pct: Math.min(99, Math.round((sv.idx / sv.queue.length) * 100)), label: `${sv.idx}/${sv.queue.length}` };
      }
      const tv = getTodayVocabCount();
      const goal = STATE.dailyVocabGoal || 15;
      if (tv > 0) return { done: false, curr: Math.min(tv, goal), total: goal, pct: Math.min(99, Math.round((tv / goal) * 100)), label: `${Math.min(tv, goal)}/${goal}` };
      return null;
    }
    const uid = m.unitId || "";
    const ua = STATE.unitAnswers || {};
    if (uid.startsWith("B") && ua[uid] && ua[uid].mcq) {
      const c = Object.keys(ua[uid].mcq).length;
      if (c > 0) return { done: false, curr: c, total: 3, pct: Math.min(99, Math.round((c / 3) * 100)), label: `${c}/3` };
    }
    if ((uid.startsWith("R-") || uid.startsWith("L-")) && ua[uid] && ua[uid].mcq) {
      const c = Object.keys(ua[uid].mcq).length;
      if (c > 0) return { done: false, curr: c, total: 4, pct: Math.min(95, Math.round((c / 4) * 100)), label: `${c}문항` };
    }
    if (uid.startsWith("S-LR-") && ua[uid] && Array.isArray(ua[uid].practiced) && ua[uid].practiced.length) {
      const c = ua[uid].practiced.length;
      return { done: false, curr: c, total: 3, pct: Math.min(99, Math.round((c / 3) * 100)), label: `${c}/3문장` };
    }
    if (uid.startsWith("S-TI-") && ua[uid] && Array.isArray(ua[uid].practiced) && ua[uid].practiced.length) {
      const c = ua[uid].practiced.length;
      return { done: false, curr: c, total: 4, pct: Math.min(99, Math.round((c / 4) * 100)), label: `${c}/4문항` };
    }
    return null;
  }

  function autoRateVocab(wordId, outcome, comboNow = 0) {
    touchStudyDate();
    const DAY = 86400000;
    const now = Date.now();
    const prev = normalizeSrsEntry(STATE.vocabSrs[wordId]);
    const prevLv = prev.lv;
    let nextLv = prevLv;
    let days = 1;
    let deltaXp = 0;
    let bucket = "d1";
    let msg = "";
    let badgeCls = "ok";

    if (outcome === "skip_master") {
      nextLv = 7;
      days = SRS_INTERVAL_DAYS[7];
      deltaXp = 10;
      bucket = "master";
      msg = `Lv.${prevLv} → Lv.7 · 이미 아는 단어 (120일 뒤 확인)`;
      badgeCls = "master";
      STATE.vocabMistakes = STATE.vocabMistakes.filter((id) => id !== wordId);
    } else if (outcome === "perfect") {
      nextLv = Math.min(7, prevLv + 1);
      days = SRS_INTERVAL_DAYS[nextLv];
      deltaXp = 10 + Math.min(10, Math.max(0, comboNow - 1) * 2);
      bucket = days <= 1 ? "d1" : days <= 3 ? "d3" : days <= 7 ? "d7" : "d14p";
      msg = `Lv.${prevLv} → Lv.${nextLv} · ${days}일 뒤 자동 복습 예약 (+${deltaXp} XP)`;
      badgeCls = "ok";
      STATE.vocabMistakes = STATE.vocabMistakes.filter((id) => id !== wordId);
    } else if (outcome === "hint") {
      nextLv = Math.max(1, prevLv);
      days = 1;
      deltaXp = 5;
      bucket = "d1";
      msg = `Lv.${nextLv} 유지 · 힌트 사용 → 내일 다시 확인 (+${deltaXp} XP)`;
      badgeCls = "hint";
    } else {
      // wrong / revealed
      nextLv = Math.max(1, prevLv - 2);
      days = 1;
      deltaXp = 0;
      bucket = "d1";
      msg = `Lv.${prevLv} → Lv.${nextLv} · 잠시 뒤 재도전 & 내일 자동 복습`;
      badgeCls = "bad";
      if (!STATE.vocabMistakes.includes(wordId)) STATE.vocabMistakes.push(wordId);
    }

    const status = nextLv >= 5 ? "mastered" : nextLv >= 3 ? "review" : "learning";
    STATE.vocabSrs[wordId] = {
      lv: nextLv,
      interval: days,
      ease: prev.ease,
      reps: outcome === "wrong" ? 0 : prev.reps + 1,
      streak: outcome === "wrong" ? 0 : prev.streak + 1,
      wrongCount: outcome === "wrong" ? prev.wrongCount + 1 : prev.wrongCount,
      due: nextDueTimestamp(days),
      lastReviewed: now,
      status,
    };
    if (deltaXp > 0) addXp(deltaXp);
    saveState();
    return { prevLv, nextLv, days, deltaXp, bucket, msg, badgeCls };
  }

  function touchStudyDate() {
    if (!Array.isArray(STATE.studyDates)) STATE.studyDates = [];
    const tk = todayKey();
    if (!STATE.studyDates.includes(tk)) STATE.studyDates.push(tk);
  }

  function calcStreak() {
    const set = new Set(Array.isArray(STATE.studyDates) ? STATE.studyDates : []);
    let streak = 0;
    const d = new Date();
    for (let i = 0; i < 365; i++) {
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      if (set.has(k)) {
        streak++;
        d.setDate(d.getDate() - 1);
      } else if (i === 0) {
        d.setDate(d.getDate() - 1);
      } else {
        break;
      }
    }
    return streak;
  }

  function rateVocab(wordId, quality) {
    // Compatibility wrapper for Flashcard / other tabs — keeps lv schema synced
    if (quality === 0) return autoRateVocab(wordId, "wrong", 0);
    if (quality === 1) return autoRateVocab(wordId, "hint", 0);
    if (quality === 3) return autoRateVocab(wordId, "skip_master", 0);
    return autoRateVocab(wordId, "perfect", 1);
  }

  function toggleBookmark(wordId) {
    if (STATE.bookmarks.includes(wordId)) {
      STATE.bookmarks = STATE.bookmarks.filter((x) => x !== wordId);
    } else {
      STATE.bookmarks.push(wordId);
    }
    saveState();
  }

  function recordQuestionMistake(qid, info) {
    STATE.questionMistakes[qid] = info;
    saveState();
  }

  function clearQuestionMistake(qid) {
    delete STATE.questionMistakes[qid];
    saveState();
  }

  function updateSidebarStats() {
    if (!DATA) return;
    const mastered = Object.values(STATE.vocabSrs).filter((x) => x.status === "mastered").length;
    const due = getDueVocab().length;
    const mistakes = STATE.vocabMistakes.length + Object.keys(STATE.questionMistakes).length;
    const wbCount = getMyWordbookItems().length;

    const pctEl = document.getElementById("sideVocabPct");
    const barEl = document.getElementById("sideVocabBar");
    const dueEl = document.getElementById("duePill");
    const misEl = document.getElementById("mistakePill");
    const wbEl = document.getElementById("wordbookPill");
    if (pctEl) pctEl.textContent = `${mastered} / ${DATA.vocab.length}`;
    if (barEl) barEl.style.width = `${Math.min(100, (mastered / DATA.vocab.length) * 100).toFixed(1)}%`;
    if (dueEl) { dueEl.textContent = due; dueEl.classList.toggle("is-zero", due === 0); }
    if (misEl) { misEl.textContent = mistakes; misEl.classList.toggle("is-zero", mistakes === 0); }
    if (wbEl) { wbEl.textContent = wbCount; wbEl.classList.toggle("is-zero", wbCount === 0); }
  }

  // --------------------------------------------------------------------------
  // Navigation & Theme
  // --------------------------------------------------------------------------
  const LAB_TABS = ["bridge", "reading", "listening", "writing", "speaking", "mock"];
  const PRACTICAL_LAB_TABS = ["reading", "listening", "writing", "speaking", "mock"];

  function setTab(tab) {
    AudioEngine.stop();
    MicRecorder.stop();
    stopVoiceRecognition();
    clearActiveTimer();
    currentTab = tab;
    document.querySelectorAll(".nav-item").forEach((b) => {
      const isPracticalGroup = b.dataset.labGroup === "1" && PRACTICAL_LAB_TABS.includes(tab);
      b.classList.toggle("active", b.dataset.tab === tab || isPracticalGroup);
    });
    document.querySelectorAll(".bnav-item").forEach((b) => {
      const isLabMatch = b.dataset.tab === "reading" && LAB_TABS.includes(tab);
      b.classList.toggle("active", b.dataset.tab === tab || isLabMatch);
    });
    document.getElementById("mobileDrawer").classList.remove("open");
    if (tab !== "dashboard") saveResumeState({ lastTab: tab });
    render();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  // --------------------------------------------------------------------------
  // Bestseller Visual Assets & Diagram Catalog (12 Bespoke SVGs + 7 Artworks)
  // --------------------------------------------------------------------------
  const DIAGRAMS = [
    { id: "overview", tag: "Part 0", src: "assets/svg/diag_2026_overview.svg", title: "도해 0-1. 2026-2027 토플 신형 iBT 90분 4영역·12유형 전체 지형도" },
    { id: "band", tag: "Part 0", src: "assets/svg/diag_band_scale.svg", title: "도해 0-2. ETS 1–6 밴드 ↔ 0–120 환산 스케일과 90+ 합격 구간" },
    { id: "ab", tag: "Bridge 01강", src: "assets/svg/diag_ab_skeleton.svg", title: "도해 B-1. 동사 기점 2단계 뼈대: A형 '가분수 머리' vs B형 조기 동사" },
    { id: "tense", tag: "Bridge 02강", src: "assets/svg/diag_tense_camera.svg", title: "도해 B-2. 원어민의 '시간 카메라' 시제 타임라인" },
    { id: "linear", tag: "Bridge 04강 · Reading", src: "assets/svg/diag_linear_vs_reverse.svg", title: "도해 B-3. 괄호 역독해 금지 vs '근데 그게 뭐냐면' 선형 직진 원리" },
    { id: "participle", tag: "Bridge 05강", src: "assets/svg/diag_participle_3step.svg", title: "도해 B-4. 분사구문 딱 3단계 돌파 공식 ('상황' 필살기)" },
    { id: "toing", tag: "Bridge 07강", src: "assets/svg/diag_to_vs_ing.svg", title: "도해 B-5. 미래 화살표(to) vs 이미 겪은 장면(-ing) 감각 대비" },
    { id: "modals", tag: "Bridge 09강", src: "assets/svg/diag_distance_modals.svg", title: "도해 B-6. 조동사·가정법 '심리적 거리 두기' 원리" },
    { id: "vocab", tag: "Vol. 2 단어장", src: "assets/svg/diag_vocab_core_network.svg", title: "도해 V-1. 인쇄 뜻 1:1 탈출 · 코어 이미지 방사형 확장 네트워크" },
    { id: "listening", tag: "Bridge 12강 · Listening", src: "assets/svg/diag_listening_sound_first.svg", title: "도해 2-1. '소리 먼저, 스크립트 나중' 4단계 청취 루프" },
    { id: "writing", tag: "Part 3 Writing", src: "assets/svg/diag_writing_2stage.svg", title: "도해 3-1. Writing 23분 시간 배분 & 초안–교정 분리 전략" },
    { id: "speaking", tag: "Part 4 Speaking", src: "assets/svg/diag_speaking_45s.svg", title: "도해 4-1. 준비시간 0초 · 45초 즉답 3단 타임라인" },
  ];

  const BRIDGE_DIAGRAM_BY_NUM = {
    1: DIAGRAMS[2],
    2: DIAGRAMS[3],
    4: DIAGRAMS[4],
    5: DIAGRAMS[5],
    7: DIAGRAMS[6],
    9: DIAGRAMS[7],
    12: DIAGRAMS[9],
  };

  function diagramCardHtml(src, title, tag = "") {
    return `
      <div class="diagram-card" data-zoom-src="${esc(src)}" data-zoom-title="${esc(title)}" role="button" tabindex="0" title="클릭하여 크게 보기">
        <div class="diagram-canvas">
          <img src="${esc(src)}" alt="${esc(title)}" loading="lazy" />
        </div>
        <div class="diagram-caption">
          <span>${tag ? `<span class="badge teal" style="margin-right:6px">${esc(tag)}</span>` : ""}${esc(title)}</span>
          <small>${svgIcon("search", 13)} 클릭해 확대</small>
        </div>
      </div>
    `;
  }

  function heroBannerHtml(eyebrow, title, desc, imgSrc, actionsHtml = "") {
    // Domain-coded SVG icon badge (1.75px stroke, WCAG AA contrast)
    const key = String(eyebrow || "").toUpperCase();
    let ico = "cards";
    let dom = "dom-vocab";
    if (key.includes("WORDBOOK")) { ico = "bookmark"; dom = "dom-wordbook"; }
    else if (key.includes("BRIDGE")) { ico = "compass"; dom = "dom-bridge"; }
    else if (key.includes("READING")) { ico = "bookOpen"; dom = "dom-reading"; }
    else if (key.includes("LISTENING")) { ico = "headphones"; dom = "dom-listening"; }
    else if (key.includes("WRITING")) { ico = "penLine"; dom = "dom-writing"; }
    else if (key.includes("SPEAKING")) { ico = "mic"; dom = "dom-speaking"; }
    else if (key.includes("MOCK")) { ico = "award"; dom = "dom-mock"; }
    else if (key.includes("REVIEW") || key.includes("MISTAKE")) { ico = "rotateCcw"; dom = "dom-mistakes"; }
    return `
      <section class="mv-section-header">
        <div class="mv-sec-left">
          <div class="mv-sec-badge ${dom}">${svgIcon(ico, 20)}</div>
          <div>
            <div class="mv-sec-eyebrow">${esc(eyebrow)}</div>
            <h2>${esc(title)}</h2>
            <p>${esc(desc)}</p>
          </div>
        </div>
        ${actionsHtml ? `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${actionsHtml}</div>` : ""}
      </section>
    `;
  }

  function openLightbox(src, title) {
    const lb = document.getElementById("diagramLightbox");
    const img = document.getElementById("lightboxImg");
    const ttl = document.getElementById("lightboxTitle");
    if (!lb || !img) return;
    img.src = src;
    img.style.display = "block";
    if (ttl) ttl.textContent = title || "시각 도해 확대";
    lb.classList.add("open");
    lb.setAttribute("aria-hidden", "false");
  }

  function closeLightbox() {
    const lb = document.getElementById("diagramLightbox");
    const img = document.getElementById("lightboxImg");
    if (!lb) return;
    lb.classList.remove("open");
    lb.setAttribute("aria-hidden", "true");
    if (img) {
      img.style.display = "none";
      img.removeAttribute("src");
    }
  }

  function applyTheme() {
    document.documentElement.setAttribute("data-theme", STATE.theme);
    const tBtn = document.getElementById("themeToggle");
    if (tBtn) {
      const isDark = STATE.theme === "dark";
      const icon = isDark
        ? `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`
        : `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`;
      tBtn.innerHTML = `${icon}<span>${isDark ? "라이트 모드" : "다크 모드"}</span>`;
      tBtn.title = isDark ? "라이트 모드로 전환" : "다크 모드로 전환";
    }
  }

  function applyFontScale() {
    const scale = STATE.fontScale || "md";
    if (scale === "md") document.documentElement.removeAttribute("data-font");
    else document.documentElement.setAttribute("data-font", scale);
    const labelMap = { md: "글자 보통 (가)", lg: "글자 크게 (가+)", xl: "글자 특대 (가++)" };
    const sb = document.getElementById("fontSizeBtn");
    if (sb) sb.textContent = labelMap[scale] || "글자 보통 (가)";
  }

  // Unified 1.75px stroke inline SVG icon helper
  function svgIcon(name, size = 16) {
    const p = {
      flame: `<path d="M12 12c2-2.96 0-7-1-8 0 3.038-1.773 4.741-3 6-1.226 1.26-2 3.24-2 5a6 6 0 1 0 12 0c0-1.532-1.056-3.94-2-5-1.786 3-2.791 3-4 2z"/>`,
      bell: `<path d="M10 5a2 2 0 1 1 4 0 7 7 0 0 1 4 6v3a4 4 0 0 0 2 3H4a4 4 0 0 0 2-3v-3a7 7 0 0 1 4-6"/><path d="M9 17v1a3 3 0 0 0 6 0v-1"/>`,
      bellOff: `<path d="M9.346 5.353c.21-.129.428-.246.654-.353a2 2 0 1 1 4 0 7 7 0 0 1 4 6v3c0 .412.067.807.19 1.174M17 17H4a4 4 0 0 0 2-3v-3a6.992 6.992 0 0 1 1.273-3.707"/><path d="M9 17v1a3 3 0 0 0 6 0v-1"/><path d="M3 3l18 18"/>`,
      chevL: `<path d="M15 6l-6 6 6 6"/>`,
      chevR: `<path d="M9 6l6 6-6 6"/>`,
      arrowLeft: `<path d="M19 12H5M11 6l-6 6 6 6"/>`,
      arrowRight: `<path d="M5 12h14M13 6l6 6-6 6"/>`,
      check: `<path d="M5 12l5 5L20 7"/>`,
      checkCircle: `<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.4 2.4 4.6-4.8"/>`,
      x: `<path d="M18 6L6 18M6 6l12 12"/>`,
      play: `<path d="M7 4v16l13-8z"/>`,
      mic: `<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4M8 21h8"/>`,
      search: `<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/>`,
      star: `<path d="M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1-4.4-4.3 6.1-.9z"/>`,
      map: `<path d="M3 7l6-3 6 3 6-3v13l-6 3-6-3-6 3V7"/><path d="M9 4v13M15 7v13"/>`,
      repeat: `<path d="M4 12v-3a3 3 0 0 1 3-3h13m-3-3 3 3-3 3"/><path d="M20 12v3a3 3 0 0 1-3 3H4m3 3-3-3 3-3"/>`,
      rotateCcw: `<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 8v4l2.5 2"/>`,
      heart: `<path d="M19.5 12.572 12 20l-7.5-7.428A5 5 0 1 1 12 6.006a5 5 0 1 1 7.5 6.572"/>`,
      heartFill: `<path d="M19.5 12.572 12 20l-7.5-7.428A5 5 0 1 1 12 6.006a5 5 0 1 1 7.5 6.572" fill="currentColor"/>`,
      bookmark: `<path d="M6 4h12a1.5 1.5 0 0 1 1.5 1.5V21l-7.5-4.5L4.5 21V5.5A1.5 1.5 0 0 1 6 4Z"/>`,
      bookmarkFill: `<path d="M6 4h12a1.5 1.5 0 0 1 1.5 1.5V21l-7.5-4.5L4.5 21V5.5A1.5 1.5 0 0 1 6 4Z" fill="currentColor"/>`,
      alert: `<path d="M12 9v4M12 17h.01"/><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18"/>`,
      book: `<path d="M3 19a9 9 0 0 1 9 0 9 9 0 0 1 9 0"/><path d="M3 6a9 9 0 0 1 9 0 9 9 0 0 1 9 0"/><path d="M3 6v13M12 6v13M21 6v13"/>`,
      bookOpen: `<path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H12v17H4.5A2.5 2.5 0 0 0 2 22.5V5.5Z"/><path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H12v17h7.5a2.5 2.5 0 0 1 2.5 2.5V5.5Z"/>`,
      cards: `<rect x="3" y="5" width="14" height="14" rx="3"/><path d="M7.5 15 10 8.5l2.5 6.5M8.3 13h3.4"/><path d="M17 8h2a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8"/>`,
      compass: `<circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>`,
      headphones: `<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3Z"/><path d="M3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3Z"/>`,
      penLine: `<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>`,
      award: `<circle cx="12" cy="8.5" r="5.5"/><path d="M8.5 13.5 7 21l5-3 5 3-1.5-7.5"/>`,
      home: `<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6.5h-5V21H4a1 1 0 0 1-1-1v-9.5Z"/>`,
      list: `<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>`,
      layers: `<path d="M12 4l-8 4 8 4 8-4-8-4"/><path d="M4 12l8 4 8-4"/><path d="M4 16l8 4 8-4"/>`,
      chart: `<path d="M3 12h4l3-7 4 14 3-7h4"/>`,
      sound: `<path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>`,
      bulb: `<path d="M9 16a5 5 0 1 1 6 0a3.5 3.5 0 0 0-1 3a2 2 0 0 1-4 0a3.5 3.5 0 0 0-1-3"/><path d="M9.7 17h4.6"/>`,
      eye: `<path d="M10 12a2 2 0 1 0 4 0a2 2 0 0 0-4 0"/><path d="M21 12c-2.4 4-5.4 6-9 6c-3.6 0-6.6-2-9-6c2.4-4 5.4-6 9-6c3.6 0 6.6 2 9 6"/>`,
      spark: `<path d="M12 3l1.9 5.8L20 10.5l-5.3 3.2L16 20l-4-3.7L8 20l1.3-6.3L4 10.5l6.1-1.7z"/>`,
      grid: `<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>`,
    };
    return `<span class="thv-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${p[name] || ""}</svg></span>`;
  }

  // Bespoke Study-Buddy Mascot SVG (echoes brand-mark.svg speech bubble + gold grad cap)
  function mascotSvg(mood = "ready", size = 44) {
    const face = (() => {
      if (mood === "celebrate") {
        return `
          <path d="M18.5 31.5q2.5-3.2 5 0M32.5 31.5q2.5-3.2 5 0" fill="none" stroke="#1E3A8A" stroke-width="2.6" stroke-linecap="round"/>
          <path d="M22.5 36.2q5.5 5.4 11 0" fill="none" stroke="#0F9D68" stroke-width="2.7" stroke-linecap="round"/>
          <circle cx="15.5" cy="35" r="2.3" fill="#FDA4AF" opacity="0.65"/>
          <circle cx="40.5" cy="35" r="2.3" fill="#FDA4AF" opacity="0.65"/>
        `;
      }
      if (mood === "happy") {
        return `
          <path d="M19 31.8q2.2-2.6 4.4 0M32.6 31.8q2.2-2.6 4.4 0" fill="none" stroke="#1E3A8A" stroke-width="2.5" stroke-linecap="round"/>
          <path d="M23.5 36.5q4.5 4.2 9 0" fill="none" stroke="#0F9D68" stroke-width="2.6" stroke-linecap="round"/>
          <circle cx="16" cy="34.8" r="2.1" fill="#FDA4AF" opacity="0.6"/>
          <circle cx="40" cy="34.8" r="2.1" fill="#FDA4AF" opacity="0.6"/>
        `;
      }
      if (mood === "thinking") {
        return `
          <circle cx="21.5" cy="29.8" r="2.2" fill="#1E3A8A"/>
          <circle cx="34.5" cy="29.8" r="2.2" fill="#1E3A8A"/>
          <circle cx="22.1" cy="29.1" r="0.8" fill="#FFFFFF"/>
          <circle cx="35.1" cy="29.1" r="0.8" fill="#FFFFFF"/>
          <circle cx="28" cy="37.2" r="2" fill="none" stroke="#1E3A8A" stroke-width="2"/>
          <circle cx="47.5" cy="18" r="3" fill="#FBBF24"/>
          <circle cx="47.5" cy="18" r="5" fill="#FBBF24" opacity="0.24"/>
        `;
      }
      if (mood === "encourage") {
        return `
          <path d="M18 27.6q3-1.4 5.5-.2M32.5 27.4q2.5-1.2 5.5.2" fill="none" stroke="#92400E" stroke-width="2" stroke-linecap="round"/>
          <circle cx="21.2" cy="31.4" r="2.1" fill="#1E3A8A"/>
          <circle cx="34.8" cy="31.4" r="2.1" fill="#1E3A8A"/>
          <path d="M23.8 36.8q4.2 3.2 8.4 0" fill="none" stroke="#1E3A8A" stroke-width="2.2" stroke-linecap="round"/>
        `;
      }
      return `
        <circle cx="21.2" cy="31" r="2.3" fill="#1E3A8A"/>
        <circle cx="34.8" cy="31" r="2.3" fill="#1E3A8A"/>
        <circle cx="22" cy="30.2" r="0.85" fill="#FFFFFF"/>
        <circle cx="35.6" cy="30.2" r="0.85" fill="#FFFFFF"/>
        <path d="M23.2 36.2q4.8 4.2 9.6 0" fill="none" stroke="#2563EB" stroke-width="2.4" stroke-linecap="round"/>
        <circle cx="15.8" cy="34.8" r="1.9" fill="#93C5FD" opacity="0.55"/>
        <circle cx="40.2" cy="34.8" r="1.9" fill="#93C5FD" opacity="0.55"/>
      `;
    })();
    const sparkles = mood === "celebrate"
      ? `<path d="M8 15l1.1 2.7L11.8 19l-2.7 1.1L8 22.8l-1.1-2.7L4.2 19l2.7-1.3zM49 23l.9 2.2 2.2.9-2.2.9-.9 2.2-.9-2.2-2.2-.9 2.2-.9zM45 7l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z" fill="#F59E0B"/>`
      : "";
    return `<span class="thv-mascot thv-mascot-${mood}" style="width:${size}px;height:${size}px" aria-hidden="true">
      <svg viewBox="0 0 56 56" width="${size}" height="${size}" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="mCap" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#FCD34D"/>
            <stop offset="100%" stop-color="#F59E0B"/>
          </linearGradient>
        </defs>
        ${sparkles}
        <!-- Rounded cobalt rim + white speech-bubble body -->
        <path d="M16 18h24a9 9 0 0 1 9 9v10a9 9 0 0 1-9 9H23l-6.8 5.2q-1.7 1.3-1.7-.9V46h-.5a9 9 0 0 1-9-9V27a9 9 0 0 1 9-9z" fill="#2563EB"/>
        <path d="M16.6 20.6h22.8a6.8 6.8 0 0 1 6.8 6.8v9a6.8 6.8 0 0 1-6.8 6.8H22.2l-5.1 3.8v-3.8h-.5a6.8 6.8 0 0 1-6.8-6.8v-9a6.8 6.8 0 0 1 6.8-6.8z" fill="#FFFFFF"/>
        ${face}
        <!-- Gold graduation cap -->
        <g transform="translate(34 15.5) rotate(10)">
          <path d="M-7 2v5q7 2.8 14 0V2z" fill="#D97706"/>
          <polygon points="0,-6 14,0.8 0,7.2 -14,0.8" fill="url(#mCap)"/>
          <circle cx="0" cy="0.8" r="1.4" fill="#FFFFFF" opacity="0.9"/>
          <path d="M0 0.8Q7 3.2 9.5 6.8v4.2" stroke="#B45309" stroke-width="1.6" stroke-linecap="round" fill="none"/>
          <circle cx="9.5" cy="11.6" r="1.6" fill="#F59E0B"/>
        </g>
      </svg>
    </span>`;
  }

  function openCodeRestoreDialog() {
    const dlg = document.getElementById("thvDialog");
    if (!dlg) return;
    dlg.innerHTML = `
      <div class="thv-dialog-card" role="dialog" aria-modal="true" aria-labelledby="thvDlgTitle">
        <h3 id="thvDlgTitle">진도 코드 복원</h3>
        <p>카톡 등에서 복사한 진도 코드(<code>TQ1:...</code>)를 아래에 붙여넣고 복원을 누르세요.</p>
        <textarea class="thv-dialog-ta" id="thvDlgInput" placeholder="TQ1:eyJ0aGVtZSI6..."></textarea>
        <div class="thv-dialog-btns">
          <button class="btn-secondary" id="thvDlgCancel">취소</button>
          <button class="btn-primary" id="thvDlgConfirm">복원하기</button>
        </div>
      </div>
    `;
    dlg.classList.add("open");
    dlg.setAttribute("aria-hidden", "false");
    const close = () => {
      dlg.classList.remove("open");
      dlg.setAttribute("aria-hidden", "true");
    };
    dlg.querySelector("#thvDlgCancel").onclick = close;
    dlg.onclick = (e) => { if (e.target === dlg) close(); };
    dlg.querySelector("#thvDlgConfirm").onclick = () => {
      const raw = (dlg.querySelector("#thvDlgInput").value || "").trim();
      if (!raw) { toast("진도 코드를 먼저 붙여넣어 주세요."); return; }
      try {
        const cleaned = raw.replace(/^TQ1:/, "");
        const bin = atob(cleaned);
        const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        const json = new TextDecoder().decode(bytes);
        const obj = JSON.parse(json);
        STATE = Object.assign(defaultState(), obj);
        applyTheme();
        applyFontScale();
        saveState();
        close();
        render();
        toast("진도 코드로 학습 기록을 복원했습니다.");
      } catch (e) {
        toast("올바른 진도 코드가 아닙니다. 전체 문자열을 다시 확인해 주세요.");
      }
    };
    setTimeout(() => dlg.querySelector("#thvDlgInput")?.focus(), 40);
  }

  function cycleFontScale() {
    const order = ["md", "lg", "xl"];
    const next = order[(order.indexOf(STATE.fontScale || "md") + 1) % order.length];
    STATE.fontScale = next;
    applyFontScale();
    saveState();
    const msg = { md: "글자 크기: 보통 (기본)", lg: "글자 크기: 크게 (108%)", xl: "글자 크기: 아주 크게 (116%)" };
    toast(msg[next]);
  }

  function toggleTheme() {
    STATE.theme = STATE.theme === "dark" ? "light" : "dark";
    applyTheme();
    saveState();
  }

  function exportProgress() {
    const blob = new Blob([JSON.stringify(STATE, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `toefl90_progress_${todayKey()}.json`;
    a.click();
    toast("학습 진도 백업 파일(.json)이 저장되었습니다.");
  }

  function importProgress(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const obj = JSON.parse(reader.result);
        STATE = Object.assign(defaultState(), obj);
        applyTheme();
        applyFontScale();
        saveState();
        render();
        toast("학습 진도를 복원했습니다.");
      } catch (e) {
        toast("올바른 JSON 백업 파일이 아닙니다.");
      }
    };
    reader.readAsText(file);
  }

  function exportProgressCode() {
    try {
      const json = JSON.stringify(STATE);
      const bytes = new TextEncoder().encode(json);
      let bin = "";
      bytes.forEach((b) => { bin += String.fromCharCode(b); });
      const code = "TQ1:" + btoa(bin);
      copyText(code, "진도 코드가 복사되었습니다. 카톡 나에게 보내기로 옮겨 쓰세요.");
    } catch (e) {
      toast("진도 코드 생성에 실패했습니다.");
    }
  }

  function importProgressCode() {
    openCodeRestoreDialog();
  }

  // --------------------------------------------------------------------------
  // 100-Day 45-Min Daily Quest Engine (MalhaeVoca-Style CLEAR System)
  // --------------------------------------------------------------------------
  const QUEST_TOTAL_DAYS = 100;
  const QUEST_CHAPTERS = [
    { id: "ch1", title: "Ch 1. 기초 문장 뼈대 (Bridge 12강)", start: 1, end: 12 },
    { id: "ch2", title: "Ch 2. Reading · CTW 철자", start: 13, end: 20 },
    { id: "ch3", title: "Ch 3. Reading · Daily Life", start: 21, end: 28 },
    { id: "ch4", title: "Ch 4. Reading · Academic", start: 29, end: 36 },
    { id: "ch5", title: "Ch 5. Listening · 즉각 응답", start: 37, end: 40 },
    { id: "ch6", title: "Ch 6. Listening · 캠퍼스 대화", start: 41, end: 46 },
    { id: "ch7", title: "Ch 7. Listening · 캠퍼스 공지", start: 47, end: 52 },
    { id: "ch8", title: "Ch 8. Listening · 학술 미니 강의", start: 53, end: 58 },
    { id: "ch9", title: "Ch 9. Writing · 문장 배열", start: 59, end: 64 },
    { id: "ch10", title: "Ch 10. Writing · 이메일", start: 65, end: 72 },
    { id: "ch11", title: "Ch 11. Writing · 학술 토론", start: 73, end: 80 },
    { id: "ch12", title: "Ch 12. 2회독 심화 (독해·듣기·CTW)", start: 81, end: 96 },
    { id: "ch13", title: "Ch 13. 실전 모의고사 완주", start: 97, end: 100 },
  ];

  function playClearChime(isAllClear = false) {
    playSfx(isAllClear ? "allclear" : "correct");
  }

  function getQuestVocabSlice(day) {
    const d = Math.max(1, Math.min(QUEST_TOTAL_DAYS, parseInt(day, 10) || 1));
    const start = (d - 1) * 15;
    const base = (DATA.vocab || []).slice(start, start + 15);
    const baseIds = new Set(base.map((w) => w.id));
    // MalhaeVoca-style auto-mixed review: up to 10 due SRS words FIRST, then today's 15 new words
    const dueExtra = getDueVocab().filter((w) => !baseIds.has(w.id)).slice(0, 10);
    return { base, dueExtra, combined: [...dueExtra, ...base] };
  }

  function createMvSession(words, key) {
    return {
      key,
      queue: words.map((w) => ({ word: w, isRetry: false, retries: 0 })),
      idx: 0,
      totalInitial: words.length,
      firstTryRight: 0,
      retriesCleared: 0,
      retryScheduledCount: 0,
      combo: 0,
      maxCombo: 0,
      xpEarned: 0,
      scheduled: { d1: 0, d3: 0, d7: 0, d14p: 0, master: 0 },
      lastOutcome: null,
      finished: false,
    };
  }

  function getQuestPlan(day) {
    const d = Math.max(1, Math.min(QUEST_TOTAL_DAYS, parseInt(day, 10) || 1));
    const ch = QUEST_CHAPTERS.find((c) => d >= c.start && d <= c.end) || QUEST_CHAPTERS[0];
    const startNum = (d - 1) * 15 + 1;
    const endNum = Math.min(d * 15, (DATA.vocab || []).length);
    const vocabDay = Math.ceil(d / 2);

    const m1 = {
      key: "m1",
      num: 1,
      minutes: 15,
      title: `토플 어휘 15단어 (#${startNum}–${endNum})`,
      desc: `오늘 복습 대기(자동 최대 10개) + 신규 15단어`,
      unitId: `Q-V-${d}`,
      launch: () => {
        UI.vocabFilter = "quest15";
        UI.vocabDay = vocabDay;
        UI.vocabMode = "malhae";
        resetMvCardState();
        UI.activeQuest = { day: d, mission: 1, label: m1.title, unitId: m1.unitId, tab: "vocab" };
        UI.mvSession = null; // loadOrCreateMvSession will seamlessly resume from savedSessions
        setTab("vocab");
      },
    };

    let m2;
    if (d <= 12) {
      const idx = d - 1;
      const ls = (DATA.foundation.bridge_lessons || [])[idx];
      m2 = {
        key: "m2", num: 2, minutes: 20,
        title: `Bridge ${String(d).padStart(2, "0")}강 · ${ls ? ls.title : "핵심 구문"}`,
        desc: "선형 직독직해 원리 읽기 + 확인문제 3문항",
        unitId: ls ? ls.id : `B${String(d).padStart(2, "0")}`,
        launch: () => {
          UI.bridgeSub = "lessons";
          UI.bridgeLessonIdx = idx;
          UI.activeQuest = { day: d, mission: 2, label: m2.title, unitId: m2.unitId, tab: "bridge" };
          setTab("bridge");
        },
      };
    } else if (d <= 20) {
      const idx = d - 13;
      const it = (DATA.reading.complete_the_words || [])[idx];
      m2 = {
        key: "m2", num: 2, minutes: 20,
        title: `Reading CTW ${String(idx + 1).padStart(2, "0")} · ${it ? it.title : ""}`,
        desc: "빈칸 철자 완성 1세트 풀이·채점·해설",
        unitId: it ? it.id : `R-CTW-0${idx + 1}`,
        launch: () => {
          UI.readingSub = "ctw";
          UI.readingIdx.ctw = idx;
          UI.activeQuest = { day: d, mission: 2, label: m2.title, unitId: m2.unitId, tab: "reading" };
          setTab("reading");
        },
      };
    } else if (d <= 28) {
      const idx = d - 21;
      const it = (DATA.reading.daily_life || [])[idx];
      m2 = {
        key: "m2", num: 2, minutes: 20,
        title: `Reading Daily ${String(idx + 1).padStart(2, "0")} · ${it ? it.title : ""}`,
        desc: "일상·캠퍼스 실용 독해 1세트 근거 회수",
        unitId: it ? it.id : `R-DL-0${idx + 1}`,
        launch: () => {
          UI.readingSub = "daily";
          UI.readingIdx.daily = idx;
          UI.activeQuest = { day: d, mission: 2, label: m2.title, unitId: m2.unitId, tab: "reading" };
          setTab("reading");
        },
      };
    } else if (d <= 36) {
      const idx = d - 29;
      const it = (DATA.reading.academic_passages || [])[idx];
      m2 = {
        key: "m2", num: 2, minutes: 20,
        title: `Reading Academic ${String(idx + 1).padStart(2, "0")} · ${it ? it.title : ""}`,
        desc: "학술 지문 1세트 정독 + 문항 근거 확인",
        unitId: it ? it.id : `R-AC-0${idx + 1}`,
        launch: () => {
          UI.readingSub = "academic";
          UI.readingIdx.academic = idx;
          UI.activeQuest = { day: d, mission: 2, label: m2.title, unitId: m2.unitId, tab: "reading" };
          setTab("reading");
        },
      };
    } else if (d <= 40) {
      const seg = d - 37;
      const from = seg * 5 + 1;
      const to = from + 4;
      m2 = {
        key: "m2", num: 2, minutes: 20,
        title: `Listening 즉각 응답 #${from}–${to}`,
        desc: "소리 먼저 듣고 자연스러운 응답 고르기 5문항",
        unitId: `L-CR-SET${seg + 1}`,
        launch: () => {
          UI.listeningSub = "cr";
          UI.activeQuest = { day: d, mission: 2, label: m2.title, unitId: m2.unitId, tab: "listening" };
          setTab("listening");
        },
      };
    } else if (d <= 46) {
      const idx = d - 41;
      const it = (DATA.listening.conversations || [])[idx];
      m2 = {
        key: "m2", num: 2, minutes: 20,
        title: `Listening 대화 ${String(idx + 1).padStart(2, "0")} · ${it ? it.title : ""}`,
        desc: "캠퍼스 대화 청취 + 받아쓰기 + 문항 풀이",
        unitId: it ? it.id : `L-CV-0${idx + 1}`,
        launch: () => {
          UI.listeningSub = "conv";
          UI.listeningIdx.conv = idx;
          UI.activeQuest = { day: d, mission: 2, label: m2.title, unitId: m2.unitId, tab: "listening" };
          setTab("listening");
        },
      };
    } else if (d <= 52) {
      const idx = d - 47;
      const it = (DATA.listening.announcements || [])[idx];
      m2 = {
        key: "m2", num: 2, minutes: 20,
        title: `Listening 공지 ${String(idx + 1).padStart(2, "0")} · ${it ? it.title : ""}`,
        desc: "캠퍼스 공지 청취 + 핵심 정보 노트테이킹",
        unitId: it ? it.id : `L-AN-0${idx + 1}`,
        launch: () => {
          UI.listeningSub = "ann";
          UI.listeningIdx.ann = idx;
          UI.activeQuest = { day: d, mission: 2, label: m2.title, unitId: m2.unitId, tab: "listening" };
          setTab("listening");
        },
      };
    } else if (d <= 58) {
      const idx = d - 53;
      const it = (DATA.listening.academic_talks || [])[idx];
      m2 = {
        key: "m2", num: 2, minutes: 20,
        title: `Listening 학술 강의 ${String(idx + 1).padStart(2, "0")} · ${it ? it.title : ""}`,
        desc: "미니 강의 청취 + 스크립트 대조 복습",
        unitId: it ? it.id : `L-AT-0${idx + 1}`,
        launch: () => {
          UI.listeningSub = "talk";
          UI.listeningIdx.talk = idx;
          UI.activeQuest = { day: d, mission: 2, label: m2.title, unitId: m2.unitId, tab: "listening" };
          setTab("listening");
        },
      };
    } else if (d <= 64) {
      const setNum = d - 58;
      m2 = {
        key: "m2", num: 2, minutes: 20,
        title: `Writing 문장 배열 Set ${setNum} (6문항)`,
        desc: "Build a Sentence 어순 조립 6문항 드릴",
        unitId: `W-BS-SET${setNum}`,
        launch: () => {
          UI.writingSub = "bs";
          UI.writingIdx.bsSet = setNum;
          UI.activeQuest = { day: d, mission: 2, label: m2.title, unitId: m2.unitId, tab: "writing" };
          setTab("writing");
        },
      };
    } else if (d <= 72) {
      const idx = d - 65;
      const it = (DATA.writing.write_email || [])[idx];
      m2 = {
        key: "m2", num: 2, minutes: 20,
        title: `Writing 이메일 ${String(idx + 1).padStart(2, "0")} · ${it ? it.title : ""}`,
        desc: "7분 작성 + Band 4.5 vs 5.5 모범답안 비교",
        unitId: it ? it.id : `W-EM-0${idx + 1}`,
        launch: () => {
          UI.writingSub = "email";
          UI.writingIdx.email = idx;
          UI.activeQuest = { day: d, mission: 2, label: m2.title, unitId: m2.unitId, tab: "writing" };
          setTab("writing");
        },
      };
    } else if (d <= 80) {
      const idx = d - 73;
      const it = (DATA.writing.academic_discussion || [])[idx];
      m2 = {
        key: "m2", num: 2, minutes: 20,
        title: `Writing 학술 토론 ${String(idx + 1).padStart(2, "0")} · ${it ? it.title : ""}`,
        desc: "10분 작성 + AI 첨삭 복사 또는 모범답안 비교",
        unitId: it ? it.id : `W-AD-0${idx + 1}`,
        launch: () => {
          UI.writingSub = "disc";
          UI.writingIdx.disc = idx;
          UI.activeQuest = { day: d, mission: 2, label: m2.title, unitId: m2.unitId, tab: "writing" };
          setTab("writing");
        },
      };
    } else if (d <= 88) {
      const idx = d - 81;
      const it = (DATA.reading.academic_passages || [])[idx];
      m2 = {
        key: "m2", num: 2, minutes: 20,
        title: `[2회독] 학술 독해 ${String(idx + 1).padStart(2, "0")} · ${it ? it.title : ""}`,
        desc: "시간 재고 재독해(번역기 없이 선형 직진) + 오답 확인",
        unitId: `R2-AC-${idx + 1}`,
        launch: () => {
          UI.readingSub = "academic";
          UI.readingIdx.academic = idx;
          UI.activeQuest = { day: d, mission: 2, label: m2.title, unitId: m2.unitId, tab: "reading" };
          setTab("reading");
        },
      };
    } else if (d <= 96) {
      const idx = d - 89;
      const it = (DATA.reading.complete_the_words || [])[idx];
      m2 = {
        key: "m2", num: 2, minutes: 20,
        title: `[2회독] CTW ${String(idx + 1).padStart(2, "0")} & 오답 소거`,
        desc: "5분 제한 철자 재도전 + 누적 오답노트 정리",
        unitId: `R2-CTW-${idx + 1}`,
        launch: () => {
          UI.readingSub = "ctw";
          UI.readingIdx.ctw = idx;
          UI.activeQuest = { day: d, mission: 2, label: m2.title, unitId: m2.unitId, tab: "reading" };
          setTab("reading");
        },
      };
    } else {
      const secMap = {
        97: { sec: "reading", title: "실전 모의고사 · Reading (30분)", desc: "모의고사 Reading 전 문항 응시" },
        98: { sec: "listening", title: "실전 모의고사 · Listening (29분)", desc: "모의고사 Listening 전 문항 응시" },
        99: { sec: "writing", title: "실전 모의고사 · Writing/Speaking", desc: "모의고사 쓰기·말하기 응시" },
        100: { sec: "overview", title: "최종 모의고사 결과 & 밴드 진단", desc: "100일 완주 기념 최종 채점 및 다음 101+ 전략 점검" },
      };
      const cfg = secMap[d] || secMap[100];
      m2 = {
        key: "m2", num: 2, minutes: 25,
        title: cfg.title,
        desc: cfg.desc,
        unitId: `MOCK-D${d}`,
        launch: () => {
          UI.mockSec = cfg.sec;
          UI.activeQuest = { day: d, mission: 2, label: m2.title, unitId: m2.unitId, tab: "mock" };
          setTab("mock");
        },
      };
    }

    // Mission 3 (10 min daily Speaking fixed)
    const isOdd = d % 2 === 1;
    const spStep = Math.floor((d - 1) / 2);
    let m3;
    if (isOdd) {
      const lrIdx = spStep % (DATA.speaking.listen_and_repeat || []).length;
      const lrObj = DATA.speaking.listen_and_repeat[lrIdx];
      m3 = {
        key: "m3", num: 3, minutes: 10,
        title: `Listen & Repeat Set ${lrIdx + 1}`,
        desc: `${lrObj ? lrObj.scenario_ko : "따라 말하기"} · 7문장 섀도잉`,
        unitId: lrObj ? lrObj.id : `S-LR-0${lrIdx + 1}`,
        launch: () => {
          UI.speakingSub = "lr";
          UI.speakingIdx.lr = lrIdx;
          UI.activeQuest = { day: d, mission: 3, label: m3.title, unitId: m3.unitId, tab: "speaking" };
          setTab("speaking");
        },
      };
    } else {
      const tiLen = (DATA.speaking.take_interview || []).length;
      const totalQ = tiLen * 4;
      const qGlobal = spStep % totalQ;
      const tiIdx = Math.floor(qGlobal / 4);
      const qNum = (qGlobal % 4) + 1;
      const tiObj = DATA.speaking.take_interview[tiIdx];
      m3 = {
        key: "m3", num: 3, minutes: 10,
        title: `Take an Interview Set ${tiIdx + 1} · Q${qNum}`,
        desc: `${tiObj ? tiObj.theme_ko : "45초 인터뷰"} · 45초 녹음 & 모범답안 대조`,
        unitId: tiObj ? tiObj.id : `S-TI-0${tiIdx + 1}`,
        launch: () => {
          UI.speakingSub = "ti";
          UI.speakingIdx.ti = tiIdx;
          UI.activeQuest = { day: d, mission: 3, label: m3.title, unitId: m3.unitId, tab: "speaking" };
          setTab("speaking");
        },
      };
    }

    return { day: d, chapter: ch, missions: [m1, m2, m3] };
  }

  function getQuestRecord(day) {
    if (!STATE.questProgress) STATE.questProgress = {};
    return STATE.questProgress[String(day)] || {};
  }

  function isQuestDayCleared(day) {
    const rec = getQuestRecord(day);
    if (rec.clearedAt) return true;
    return STATE.questMode === "25m"
      ? !!(rec.m1 && rec.m3)
      : !!(rec.m1 && rec.m2 && rec.m3);
  }

  function countClearedQuestDays() {
    let cnt = 0;
    for (let d = 1; d <= QUEST_TOTAL_DAYS; d++) {
      if (isQuestDayCleared(d)) cnt++;
    }
    return cnt;
  }

  function markQuestMission(day, missionKey, opts = {}) {
    if (!STATE.questProgress) STATE.questProgress = {};
    const dk = String(day);
    const rec = Object.assign({}, STATE.questProgress[dk] || {});
    const wasDone = !!rec[missionKey];
    rec[missionKey] = true;
    if (opts.unitId) STATE.completed[opts.unitId] = true;
    STATE.questProgress[dk] = rec;
    touchStudyDate();

    const nowAllClear = STATE.questMode === "25m"
      ? !!(rec.m1 && rec.m3)
      : !!(rec.m1 && rec.m2 && rec.m3);
    const newlyClearedDay = nowAllClear && !rec.clearedAt;
    if (newlyClearedDay) {
      rec.clearedAt = todayKey();
      STATE.questProgress[dk] = rec;
    }
    saveState();

    if (newlyClearedDay) {
      playSfx("allclear");
      launchConfetti("full");
      UI.questAllClearDay = day;
      UI.justClearedMission = { day, key: missionKey };
      showQuestClearModal(day);
    } else if (!wasDone) {
      const mInfo = getQuestPlan(day).missions.find((m) => m.key === missionKey);
      playSfx("mission");
      launchConfetti("mini");
      UI.justClearedMission = { day, key: missionKey };
      showAutoCheckBanner(
        opts.auto ? `Day ${day} 미션 자동 CLEAR!` : `Day ${day} 미션 CLEAR!`,
        mInfo ? mInfo.title : "자동으로 체크되었습니다",
        opts.auto ? 30 : 0
      );
    } else if (!opts.auto) {
      toast(`Day ${day} 미션이 이미 CLEAR 상태입니다.`);
    }
    if (!opts.skipRender && currentTab !== "dashboard") render();
    else if (!opts.skipRender && currentTab === "dashboard") renderDashboard(document.getElementById("appMain"));
  }

  function showQuestClearModal(day) {
    const modal = document.getElementById("questClearModal");
    if (!modal) return;
    const clearedCnt = countClearedQuestDays();
    const streak = calcStreak();
    const isLast = day >= QUEST_TOTAL_DAYS;
    modal.innerHTML = `
      <div class="q-modal-card">
        <div class="q-modal-stamp">ALL CLEAR!</div>
        <h2>Day ${day} 완료</h2>
        <p>${STATE.questMode === "25m" ? "바쁜 날 25분 라이트 미션(어휘+스피킹)" : "오늘의 45분 표준 3미션(어휘+핵심+스피킹)"}을 모두 마쳤습니다.<br/>말해보카 30분까지 마치면 오늘 학습이 완료됩니다.</p>
        <div class="q-modal-stats">
          <div class="q-modal-stat"><strong>${streak}일</strong><small>연속 학습</small></div>
          <div class="q-modal-stat"><strong>${clearedCnt}/100</strong><small>클리어 일수</small></div>
          <div class="q-modal-stat"><strong>${Math.round((clearedCnt / QUEST_TOTAL_DAYS) * 100)}%</strong><small>전체 완주율</small></div>
        </div>
        <div class="q-modal-btns">
          <button class="q-modal-next" id="qModalAdvance">${isLast ? "100일 완주 · 홈으로 돌아가기" : `Day ${day + 1} 스테이지 열기`}</button>
          <button class="q-modal-stay" id="qModalStay">홈에서 현황 보기</button>
        </div>
      </div>
    `;
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
    modal.querySelector("#qModalAdvance").onclick = () => {
      modal.classList.remove("open");
      modal.setAttribute("aria-hidden", "true");
      if (!isLast) STATE.questDay = day + 1;
      UI.activeQuest = null;
      saveState();
      setTab("dashboard");
    };
    modal.querySelector("#qModalStay").onclick = () => {
      modal.classList.remove("open");
      modal.setAttribute("aria-hidden", "true");
      UI.activeQuest = null;
      setTab("dashboard");
    };
    modal.onclick = (e) => {
      if (e.target === modal) {
        modal.classList.remove("open");
        modal.setAttribute("aria-hidden", "true");
      }
    };
  }

  function buildQuestBannerEl() {
    if (!UI.activeQuest || currentTab === "dashboard") return null;
    const aq = UI.activeQuest;
    // Hide banner when user switched away to a different tab or is inside focus vocab quiz
    if (aq.tab && aq.tab !== currentTab) return null;
    if (currentTab === "vocab" && UI.vocabMode === "malhae") return null;
    const mKey = `m${aq.mission}`;
    const isCleared = !!getQuestRecord(aq.day)[mKey];
    const bar = document.createElement("div");
    bar.className = `q-active-banner ${isCleared ? "cleared" : ""}`;
    bar.innerHTML = `
      <div class="q-active-info">
        <small>Day ${aq.day} · 미션 ${aq.mission} ${isCleared ? "· 완료" : "· 학습 중"}</small>
        <strong>${esc(aq.label)}</strong>
      </div>
      <div class="q-active-btns">
        <button class="q-banner-clear" id="qBannerClearBtn">${isCleared ? `${svgIcon("check", 14)} CLEAR 완료` : `${svgIcon("check", 14)} 이 미션 CLEAR`}</button>
        <button class="q-banner-home" id="qBannerHomeBtn">홈으로</button>
      </div>
    `;
    bar.querySelector("#qBannerClearBtn").onclick = () => {
      markQuestMission(aq.day, mKey, { unitId: aq.unitId });
    };
    bar.querySelector("#qBannerHomeBtn").onclick = () => {
      UI.activeQuest = null;
      setTab("dashboard");
    };
    return bar;
  }

  // --------------------------------------------------------------------------
  // RENDER DISPATCHER
  // --------------------------------------------------------------------------
  function render() {
    const main = document.getElementById("appMain");
    document.body.classList.toggle("in-vocab-quiz", currentTab === "vocab" && UI.vocabMode === "malhae");
    if (!DATA) {
      main.innerHTML = `<div class="card"><h3>데이터를 불러올 수 없습니다</h3><p><code>data/bundle_data.js</code> 파일이 같은 폴더에 있는지 확인해 주세요.</p></div>`;
      return;
    }
    switch (currentTab) {
      case "dashboard": renderDashboard(main); break;
      case "bridge": renderBridge(main); break;
      case "vocab": renderVocab(main); break;
      case "wordbook": renderWordbook(main); break;
      case "reading": renderReading(main); break;
      case "listening": renderListening(main); break;
      case "writing": renderWriting(main); break;
      case "speaking": renderSpeaking(main); break;
      case "mock": renderMock(main); break;
      case "mistakes": renderMistakes(main); break;
    }

    // Unified 5-Lab quick switcher (Desktop + Mobile) with domain SVG icons
    if (PRACTICAL_LAB_TABS.includes(currentTab)) {
      const bar = document.createElement("div");
      bar.className = "lab-switcher-bar";
      bar.setAttribute("role", "tablist");
      bar.setAttribute("aria-label", "실전 4영역 및 모의고사");
      const labels = [
        ["reading", "리딩", "bookOpen", "dom-reading"],
        ["listening", "리스닝", "headphones", "dom-listening"],
        ["writing", "라이팅", "penLine", "dom-writing"],
        ["speaking", "스피킹", "mic", "dom-speaking"],
        ["mock", "모의고사", "award", "dom-mock"],
      ];
      bar.innerHTML = labels.map(([k, lbl, ico, dom]) => `<button type="button" class="lab-sw-pill ${dom} ${currentTab === k ? "active" : ""}" data-mlab="${k}" role="tab" aria-selected="${currentTab === k}">${svgIcon(ico, 15)}<span>${lbl}</span></button>`).join("");
      bar.querySelectorAll("[data-mlab]").forEach((b) => { b.onclick = () => setTab(b.dataset.mlab); });
      main.prepend(bar);
    }

    const qBanner = buildQuestBannerEl();
    if (qBanner) main.prepend(qBanner);
  }

  // ==========================================================================
  // 1. AUTHENTIC MALHAEVOCA-STYLE HOME SCREEN
  // ==========================================================================
  function renderDashboard(el) {
    const mastered = Object.values(STATE.vocabSrs).filter((x) => x.status === "mastered").length;
    const due = getDueVocab().length;
    const mistakesTotal = STATE.vocabMistakes.length + Object.keys(STATE.questionMistakes).length;
    const sim = STATE.sim;
    const avg = (sim.r + sim.l + sim.w + sim.s) / 4;
    const est = bandFromAvg(avg);

    const routines = DATA.foundation.part0_guide.daily_routines;
    const rObj = routines[STATE.routineIdx] || routines[1];
    const tKey = todayKey();
    const checks = STATE.dailyCheck[tKey] || [];

    // Weekly streak bubbles (Mon..Sun of current week)
    const streak = calcStreak();
    const studiedSet = new Set(Array.isArray(STATE.studyDates) ? STATE.studyDates : []);
    const now = new Date();
    const dow = (now.getDay() + 6) % 7; // Mon=0 .. Sun=6
    const dayLabels = ["월", "화", "수", "목", "금", "토", "일"];
    const weekBubbles = dayLabels.map((lbl, idx) => {
      const d = new Date(now);
      d.setDate(now.getDate() - dow + idx);
      const dk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const isDone = studiedSet.has(dk);
      const isToday = idx === dow;
      return `<div class="mv-day-dot ${isDone ? "done" : ""} ${isToday ? "today" : ""}" title="${dk}">${isDone ? svgIcon("check", 13) : lbl}</div>`;
    }).join("");

    // Current Day progress ring
    const curDayWords = DATA.vocab.filter((w) => w.day === UI.vocabDay);
    const curDayDone = curDayWords.filter((w) => STATE.vocabSrs[w.id]?.reps > 0 || STATE.vocabSrs[w.id]?.status === "mastered").length;
    const curDayPct = curDayWords.length ? Math.round((curDayDone / curDayWords.length) * 100) : 0;
    const curDayTheme = curDayWords[0]?.theme || "핵심 학술 어휘";

    const bridgeLessons = DATA.foundation.bridge_lessons || [];
    const bridgeDone = bridgeLessons.filter((x) => STATE.completed[x.id]).length;
    const bridgePct = bridgeLessons.length ? Math.round((bridgeDone / bridgeLessons.length) * 100) : 0;

    // Speaking completion fix (real S-LR / S-TI completion count instead of curDayPct)
    const speakingUnits = [...(DATA.speaking.listen_and_repeat || []), ...(DATA.speaking.take_interview || [])];
    const speakingDone = speakingUnits.filter((x) => STATE.completed[x.id]).length;
    const speakingPct = speakingUnits.length ? Math.round((speakingDone / speakingUnits.length) * 100) : 0;

    // Today's 45-min / 25-min Quest Plan
    const qDay = Math.max(1, Math.min(QUEST_TOTAL_DAYS, parseInt(STATE.questDay, 10) || 1));
    const qPlan = getQuestPlan(qDay);
    const qRec = getQuestRecord(qDay);
    const isLite = STATE.questMode === "25m";
    const reqMissions = isLite ? qPlan.missions.filter((m) => m.key !== "m2") : qPlan.missions;
    const reqDoneCnt = reqMissions.filter((m) => qRec[m.key]).length;
    const dayAllClear = reqDoneCnt === reqMissions.length;
    const nextMission = reqMissions.find((m) => !qRec[m.key]) || reqMissions[0];
    const totalClearedDays = countClearedQuestDays();
    const totalClearedPct = Math.round((totalClearedDays / QUEST_TOTAL_DAYS) * 100);

    // Mode Hero Configs (exact MalhaeVoca color-coded launch cards!)
    const modeConfigs = {
      vocab: {
        cls: "violet",
        eyebrow: `DAY ${String(UI.vocabDay).padStart(2, "0")} · ${curDayTheme}`,
        title: "오늘의 어휘 학습",
        desc: `하루 목표 30단어 · 말해보카 스타일 빈칸 퀴즈 & V-원리 코어 복습${due > 0 ? ` (SRS 복습 대기 ${due}개)` : ""}`,
        cta: "오늘의 어휘 시작하기",
        pct: curDayPct,
        ringSub: `${curDayDone}/30`,
        go: () => { UI.vocabMode = "malhae"; UI.vocabFilter = "day"; setTab("vocab"); },
      },
      bridge: {
        cls: "sky",
        eyebrow: "BRIDGE · 김지영 V-원리 12강",
        title: "기초→토플 핵심 12강",
        desc: "괄호 역독해를 끊어 내고 동사 기점 A/B 뼈대·관계사 직진·시각 도해 12선으로 토플 90+ 문장력을 세웁니다.",
        cta: "기초 12강 이어서 학습",
        pct: bridgePct,
        ringSub: `${bridgeDone}/12강`,
        go: () => { UI.bridgeSub = "lessons"; setTab("bridge"); },
      },
      reading: {
        cls: "blue",
        eyebrow: "PART 1 · READING (30분 50문항)",
        title: "리딩 실전 트레이닝",
        desc: "2026-2027 토플 신형 Complete the Words 8세트 · 일상 실용 독해 8세트 · 학술 지문 8세트 근거 회수 훈련.",
        cta: "리딩 랩 시작하기",
        pct: Math.min(100, Math.round((Object.keys(STATE.completed).filter((k) => /^R|CTW|DL|AC/i.test(k)).length / 24) * 100)),
        ringSub: "24세트",
        go: () => setTab("reading"),
      },
      listening: {
        cls: "coral",
        eyebrow: "PART 2 · LISTENING (29분 47문항)",
        title: "리스닝 '소리 먼저' 훈련",
        desc: "즉각 응답 20문항 · 캠퍼스 대화·공지·학술 미니 강의 18세트 원어민 음성 & 받아쓰기.",
        cta: "리스닝 랩 시작하기",
        pct: Math.min(100, Math.round((Object.keys(STATE.completed).filter((k) => /^L|CR|CV|AN|AT/i.test(k)).length / 18) * 100)),
        ringSub: "38문항+",
        go: () => setTab("listening"),
      },
      writing: {
        cls: "pink",
        eyebrow: "PART 3 · WRITING (23분 12문항)",
        title: "라이팅 Band 5.0+ 완성",
        desc: "Build a Sentence 36문항 · Write an Email 8과제 · 학술 토론 8과제 Band 4.5 vs 5.5 정밀 대조.",
        cta: "라이팅 랩 시작하기",
        pct: Math.min(100, Math.round((Object.keys(STATE.drafts).length / 16) * 100)),
        ringSub: `답안 ${Object.keys(STATE.drafts).length}건`,
        go: () => setTab("writing"),
      },
      speaking: {
        cls: "green",
        eyebrow: "PART 4 · SPEAKING (준비 0초 · 45초)",
        title: "스피킹 즉답 & 따라말하기",
        desc: "Listen & Repeat 42문장 섀도잉 + Take an Interview 24문항 라이브 마이크 녹음·셀프 통역 훈련.",
        cta: "스피킹 랩 시작하기",
        pct: speakingPct,
        ringSub: `${speakingDone}/${speakingUnits.length}세트`,
        go: () => setTab("speaking"),
      },
      mock: {
        cls: "slate",
        eyebrow: "PART 5 · FULL-FORMAT MOCK TEST",
        title: "2026-2027 토플 실전 모의고사",
        desc: "실제 시험과 동일한 90분 · 4영역 12유형 통합 응시 + 자동 채점 & 1–6 밴드 추정.",
        cta: "실전 모의고사 응시",
        pct: STATE.mockHistory.length ? 100 : 0,
        ringSub: `${STATE.mockHistory.length}회 응시`,
        go: () => setTab("mock"),
      },
    };
    const activeHero = modeConfigs[UI.homeMode] || modeConfigs.vocab;
    const ringCirc = 2 * Math.PI * 38;
    const ringDash = ringCirc - (ringCirc * activeHero.pct) / 100;

    // 50-Day Map cells (revealed cleanly on click!)
    const dayCells = [];
    for (let d = 1; d <= 50; d++) {
      const ws = DATA.vocab.filter((w) => w.day === d);
      const m = ws.filter((w) => STATE.vocabSrs[w.id]?.status === "mastered").length;
      const cls = m === ws.length ? "done" : m > 0 ? "partial" : "";
      dayCells.push(`<div class="day-cell ${cls}" data-jump-day="${d}"><strong>D${String(d).padStart(2, "0")}</strong>${m}/30</div>`);
    }

    // 100-Day Quest Map HTML
    const questMapHtml = QUEST_CHAPTERS.map((ch) => {
      let chCleared = 0;
      const tiles = [];
      for (let d = ch.start; d <= ch.end; d++) {
        const rec = getQuestRecord(d);
        const cleared = isQuestDayCleared(d);
        if (cleared) chCleared++;
        const partial = !cleared && (rec.m1 || rec.m2 || rec.m3);
        const cls = cleared ? "cleared" : d === qDay ? "current" : partial ? "partial" : "";
        tiles.push(`<button class="q-day-tile ${cls}" data-qday-jump="${d}"><strong>D${d}</strong><small>${cleared ? "CLEAR" : d === qDay ? "오늘" : partial ? "진행" : "예정"}</small></button>`);
      }
      return `<div class="q-chapter-block">
        <div class="q-chapter-title">${esc(ch.title)} <span>${chCleared}/${ch.end - ch.start + 1} 완료</span></div>
        <div class="q-day-grid">${tiles.join("")}</div>
      </div>`;
    }).join("");

    const mem = getMemoryStats();
    const lvInfo = getUserLevelInfo();
    const dThm = calcDDay(STATE.goalThmDate || "2027-09-01");
    const dTua = calcDDay(STATE.goalTuaDate || "2029-04-01");
    const pNew = (mem.lvNew / mem.total) * 100;
    const pShort = (mem.lvShort / mem.total) * 100;
    const pMid = (mem.lvMid / mem.total) * 100;
    const pMaster = (mem.lvMaster / mem.total) * 100;

    // Minimal weekly dot bubbles (Tabler check SVG)
    const minWeekBubbles = dayLabels.map((lbl, idx) => {
      const d = new Date(now);
      d.setDate(now.getDate() - dow + idx);
      const dk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const isDone = studiedSet.has(dk);
      const isToday = idx === dow;
      return `<div class="thv-dot ${isDone ? "done" : ""} ${isToday ? "today" : ""}" title="${dk}">${isDone ? svgIcon("check", 13) : lbl}</div>`;
    }).join("");

    // SVG circular progress ring for Day missions
    const mCirc = 2 * Math.PI * 24;
    const mPct = reqMissions.length ? reqDoneCnt / reqMissions.length : 0;
    const mOffset = mCirc * (1 - mPct);

    const resumeInfo = getResumeSummary();
    const justDone = UI.justClearedMission;
    if (justDone && justDone.day === qDay) UI.justClearedMission = null;

    // Domain icon mapping for today's mission rows
    const getMissionMeta = (m) => {
      const uid = String(m.unitId || "");
      if (m.key === "m1" || uid.startsWith("Q-V-")) return { dom: "dom-vocab", ico: "cards" };
      if (uid.startsWith("B")) return { dom: "dom-bridge", ico: "compass" };
      if (uid.startsWith("R") || uid.includes("CTW") || uid.includes("DL") || uid.includes("AC")) return { dom: "dom-reading", ico: "bookOpen" };
      if (uid.startsWith("L")) return { dom: "dom-listening", ico: "headphones" };
      if (uid.startsWith("W")) return { dom: "dom-writing", ico: "penLine" };
      if (uid.startsWith("S")) return { dom: "dom-speaking", ico: "mic" };
      if (uid.startsWith("MOCK")) return { dom: "dom-mock", ico: "award" };
      return { dom: "dom-vocab", ico: "cards" };
    };

    const rDoneCnt = Object.keys(STATE.completed).filter((k) => /^R|CTW|DL|AC/i.test(k)).length;
    const lDoneCnt = Object.keys(STATE.completed).filter((k) => /^L|CR|CV|AN|AT/i.test(k)).length;
    const wDraftCnt = Object.keys(STATE.drafts || {}).length;
    const quickLabs = [
      { tab: "bridge", label: "기초 12강", meta: `${bridgeDone}/12강`, ico: "compass", dom: "dom-bridge" },
      { tab: "reading", label: "리딩", meta: `${rDoneCnt}/24세트`, ico: "bookOpen", dom: "dom-reading" },
      { tab: "listening", label: "리스닝", meta: `${lDoneCnt}/18세트`, ico: "headphones", dom: "dom-listening" },
      { tab: "writing", label: "라이팅", meta: `답안 ${wDraftCnt}건`, ico: "penLine", dom: "dom-writing" },
      { tab: "speaking", label: "스피킹", meta: `${speakingDone}/${speakingUnits.length}`, ico: "mic", dom: "dom-speaking" },
      { tab: "mock", label: "모의고사", meta: `${STATE.mockHistory.length}회 응시`, ico: "award", dom: "dom-mock" },
    ];
    const firstOpenKey = (reqMissions.find((m) => !qRec[m.key]) || {}).key || "";

    el.innerHTML = `
      ${resumeInfo ? `
        <div class="thv-resume-bar">
          <div class="thv-resume-info">
            <small>방금 하던 공부 이어서 하기</small>
            <strong>${esc(resumeInfo.title)}${resumeInfo.detail ? ` · ${esc(resumeInfo.detail)}` : ""}</strong>
          </div>
          <button class="thv-resume-btn" id="thvResumeGoBtn">이어서 하기 ${svgIcon("arrowRight", 14)}</button>
        </div>
      ` : ""}

      <!-- 1. Unified Daily Workspace Hero (Deep Oxford Indigo Band + Warm Ivory Missions) -->
      <section class="thv-today thv-hero-unified">
        <div class="thv-hero-band">
          <div class="thv-hero-meta">
            <div class="thv-hero-meta-left">
              <div class="thv-flame-ring ${streak > 0 ? "is-hot" : ""}">${svgIcon("flame", 15)}</div>
              <div class="thv-streak-inline">
                <strong class="thv-streak-num">연속 ${streak}일</strong>
                <span class="thv-lv-text">Lv.${lvInfo.level} · ${lvInfo.xp} XP</span>
                ${dThm !== null ? `<span class="thv-dday-chip">Th.M. D-${Math.max(0, dThm)}</span>` : ""}
              </div>
              <div class="thv-week-dots">${minWeekBubbles}</div>
            </div>
            <div class="thv-controls">
              <div class="thv-seg" role="group" aria-label="일일 학습 분량">
                <button class="thv-seg-btn ${!isLite ? "active" : ""}" data-qmode="45m">45분</button>
                <button class="thv-seg-btn ${isLite ? "active" : ""}" data-qmode="25m">25분</button>
              </div>
              <button class="thv-icon-toggle ${STATE.soundFx ? "" : "muted"}" id="qSfxTog" title="${STATE.soundFx ? "효과음 켜짐" : "효과음 꺼짐"}" aria-label="클리어 효과음 토글">
                ${STATE.soundFx ? svgIcon("bell", 15) : svgIcon("bellOff", 15)}
              </button>
            </div>
          </div>

          <div class="thv-today-head">
            <div class="thv-today-title-wrap">
              <div class="thv-today-chapter">${esc(qPlan.chapter.title)} · 완주 ${totalClearedPct}%</div>
              <h1>Day ${qDay} · 오늘의 학습</h1>
            </div>
            <div class="thv-stepper">
              <button class="thv-step-btn" id="qPrevDay" ${qDay <= 1 ? "disabled" : ""} aria-label="이전 Day">${svgIcon("chevL", 16)}</button>
              <div class="thv-ring" aria-label="오늘 미션 ${reqDoneCnt}/${reqMissions.length}">
                <svg width="48" height="48" viewBox="0 0 58 58">
                  <circle cx="29" cy="29" r="24" fill="none" stroke="var(--ring-track, rgba(27, 29, 33, 0.14))" stroke-width="4.5"/>
                  <circle cx="29" cy="29" r="24" fill="none" stroke="${dayAllClear ? "var(--mv-green)" : "var(--mv-violet)"}" stroke-width="4.5" stroke-linecap="round"
                    stroke-dasharray="${mCirc.toFixed(1)}" stroke-dashoffset="${mOffset.toFixed(1)}"/>
                </svg>
                <div class="thv-ring-txt">${reqDoneCnt}/${reqMissions.length}</div>
              </div>
              <button class="thv-step-btn" id="qNextDay" ${qDay >= QUEST_TOTAL_DAYS ? "disabled" : ""} aria-label="다음 Day">${svgIcon("chevR", 16)}</button>
            </div>
          </div>
        </div>

        <div class="thv-hero-body">
          <div class="thv-mission-rows">
            ${qPlan.missions.map((m) => {
              const done = !!qRec[m.key];
              const optional = isLite && m.key === "m2";
              const lp = !done ? getMissionLiveProgress(m, qDay) : null;
              const isJust = justDone && justDone.day === qDay && justDone.key === m.key;
              const isNext = !done && !optional && m.key === firstOpenKey;
              const mm = getMissionMeta(m);
              return `
                <div class="thv-mrow ${done ? "is-done" : ""} ${optional ? "is-optional" : ""} ${isNext ? "is-next" : ""} ${isJust ? "just-done" : ""}" data-qrow="${m.num}" role="button" tabindex="0" aria-label="미션 ${m.num} ${esc(m.title)} 시작">
                  <div class="thv-mrow-left">
                    <div class="thv-mnode ${done ? "" : mm.dom}">${done ? svgIcon("check", 16) : `<span class="thv-step-num">${m.num}</span>`}</div>
                    <div class="thv-mcopy">
                      <div class="thv-mtag-row">
                        <span class="thv-mtag">${m.minutes}분</span>
                        ${isNext ? `<span class="thv-now-pill">지금 시작</span>` : ""}
                        ${lp ? `<span class="thv-mtag-prog">${esc(lp.label)}</span>` : ""}
                        ${optional ? `<span class="thv-mtag">생략 가능</span>` : ""}
                      </div>
                      <strong>${esc(m.title)}</strong>
                      <small>${esc(m.desc)}</small>
                      ${lp ? `<div class="thv-m-prog-mini" aria-label="진행률 ${lp.pct}%"><i style="width:${lp.pct}%"></i></div>` : ""}
                    </div>
                  </div>
                  <div class="thv-mrow-right">
                    <button type="button" class="thv-m-check-ico ${done ? "is-done" : ""}" data-qmark="${m.key}" title="${done ? "완료됨 (다시 누르면 해제)" : "수동 완료 체크"}" aria-label="${done ? "완료 해제" : "완료 체크"}">${svgIcon("check", 15)}</button>
                    <span class="thv-m-chev" aria-hidden="true">${svgIcon("chevR", 16)}</span>
                  </div>
                </div>
              `;
            }).join("")}
          </div>

          <div class="thv-today-foot">
            <button class="thv-cta-primary ${dayAllClear ? "done" : ""}" id="qMainCta">
              ${dayAllClear ? (qDay < QUEST_TOTAL_DAYS ? `ALL CLEAR · Day ${qDay + 1} 열기 ${svgIcon("chevR", 16)}` : `100일 완주 완료`) : `${svgIcon("play", 14)} ${nextMission.num}단계 시작하기 · ${nextMission.minutes}분`}
            </button>
          </div>
        </div>
      </section>

      <!-- 2. Unified 3-Metric Review Strip (Single Surface · Hairline Dividers) -->
      <section class="thv-quick-stats" aria-label="바로 복습">
        <button type="button" class="thv-qstat-card" id="mvMenuDue">
          <span class="thv-qstat-lbl">오늘 복습</span>
          <strong class="thv-qstat-num ${due > 0 ? "is-accent" : ""}">${due}</strong>
        </button>
        <button type="button" class="thv-qstat-card" id="mvMenuBm">
          <span class="thv-qstat-lbl">내 단어장</span>
          <strong class="thv-qstat-num">${getMyWordbookItems().length}</strong>
        </button>
        <button type="button" class="thv-qstat-card" id="mvMenuMis">
          <span class="thv-qstat-lbl">오답 노트</span>
          <strong class="thv-qstat-num ${mistakesTotal > 0 ? "is-warn" : ""}">${mistakesTotal}</strong>
        </button>
      </section>

      <!-- 3. Unified 6-Lab Panel -->
      <div class="thv-sec-label">영역별 바로가기</div>
      <div class="thv-labs-panel">
        <section class="thv-quick-labs" aria-label="영역별 바로가기">
          ${quickLabs.map((ql) => `
            <button type="button" class="thv-qlab-card" data-qtab="${ql.tab}">
              <span class="thv-qlab-ico ${ql.dom}">${svgIcon(ql.ico, 18)}</span>
              <strong>${ql.label}</strong>
              <small>${ql.meta}</small>
            </button>
          `).join("")}
        </section>
      </div>

      <!-- 5. Memory Curve & Automatic Review Calendar -->
      <section class="card thv-mem-card">
        <div class="thv-mem-head">
          <div>
            <h3 class="card-title" style="margin:0 0 4px">나의 기억력 &amp; 자동 복습 주기</h3>
            <p class="thv-mem-sub">Lv.1(1일) · Lv.2(3일) · Lv.3(7일) · Lv.4(14일) · Lv.5(30일) · Lv.6(60일) · Lv.7(120일)</p>
          </div>
          <button class="btn-secondary btn-sm" id="thvStartDueBtn">${mem.dueToday > 0 ? `오늘 복습 ${mem.dueToday}개 시작` : "단어 퀴즈 시작"}</button>
        </div>
        <div class="thv-mem-bar" aria-label="1,500단어 기억력 분포">
          <div class="seg-master" style="width:${pMaster.toFixed(2)}%"></div>
          <div class="seg-mid" style="width:${pMid.toFixed(2)}%"></div>
          <div class="seg-short" style="width:${pShort.toFixed(2)}%"></div>
          <div class="seg-new" style="width:${pNew.toFixed(2)}%"></div>
        </div>
        <div class="thv-mem-legend">
          <span><i class="dot-master"></i> 장기 마스터 <strong>${mem.lvMaster}</strong></span>
          <span><i class="dot-mid"></i> 중기 기억 <strong>${mem.lvMid}</strong></span>
          <span><i class="dot-short"></i> 단기 기억 <strong>${mem.lvShort}</strong></span>
          <span><i class="dot-new"></i> 미학습 <strong>${mem.lvNew}</strong></span>
        </div>
        <div class="thv-cal-grid">
          <div class="thv-cal-cell ${mem.dueToday > 0 ? "hot" : ""}"><strong>${mem.dueToday}</strong><small>오늘</small></div>
          <div class="thv-cal-cell"><strong>${mem.dueTomorrow}</strong><small>내일</small></div>
          <div class="thv-cal-cell"><strong>${mem.due3d}</strong><small>3일 내</small></div>
          <div class="thv-cal-cell"><strong>${mem.due7d}</strong><small>7일 내</small></div>
          <div class="thv-cal-cell"><strong>${mem.due30d}</strong><small>30일 내</small></div>
        </div>
      </section>

      <!-- 6. Collapsible Tools Accordion (Maps · Diagrams · Band Simulator) -->
      <section class="thv-tools-collapse">
        <button type="button" class="thv-tools-head" id="thvToolsTog" aria-expanded="${UI.homeShowTools ? "true" : "false"}">
          <span class="thv-mi-left">
            <span class="thv-mi-icon">${svgIcon("chart", 16)}</span>
            <strong>학습 지도 · 도해 · 밴드 시뮬레이터</strong>
          </span>
          <span class="thv-mi-right">${UI.homeShowTools ? "접기" : "열기"} ${svgIcon("chevR", 14)}</span>
        </button>
        ${UI.homeShowTools ? `
          <div class="thv-tools-body">
            <div class="thv-lab-chips">
              <button type="button" class="thv-lab-chip ${UI.homeShowQuestMap ? "active" : ""}" id="qMapToggle">${svgIcon("map", 14)} 100일 지도</button>
              <button type="button" class="thv-lab-chip ${UI.homeShowMap ? "active" : ""}" id="mvMenuMapTog">${svgIcon("grid", 14)} 50일 1,500단어 지도</button>
              <button type="button" class="thv-lab-chip" id="mvMenuDiag">${svgIcon("layers", 14)} V-원리 도해 12선</button>
              <button type="button" class="thv-lab-chip" data-qtab="vocab-speak">회화로 단어 외우기</button>
              <button type="button" class="thv-lab-chip" data-qtab="vocab-dialogue">Day 회화 역할극</button>
            </div>
            ${UI.homeShowQuestMap ? `
              <div class="thv-tools-sub">
                <h4>100일 13챕터 스테이지 지도</h4>
                ${questMapHtml}
              </div>
            ` : ""}
            ${UI.homeShowMap ? `
              <div class="thv-tools-sub">
                <h4>50일 1,500단어 지도</h4>
                <div class="day-grid">${dayCells.join("")}</div>
              </div>
            ` : ""}
            <div class="thv-tools-sub">
              <h4>2026-2027 토플 1–6 밴드 시뮬레이터 <span class="badge teal">1차 90+ · TUA 101+</span></h4>
              <div class="sim-grid">
                ${["r:Reading", "l:Listening", "w:Writing", "s:Speaking"].map((pair) => {
                  const [k, label] = pair.split(":");
                  return `<div class="sim-box">
                    <label><span>${label}</span><strong id="simVal_${k}">${sim[k].toFixed(1)}</strong></label>
                    <input type="range" min="2.0" max="6.0" step="0.5" value="${sim[k]}" data-sim="${k}" />
                  </div>`;
                }).join("")}
              </div>
              <div class="sim-result" id="simResultBox">
                <div>
                  <div style="font-size:0.78rem;color:var(--muted)">예상 총점 (4영역 평균 ${avg.toFixed(3)})</div>
                  <div style="font-size:1.25rem;font-weight:700;color:var(--text)">Band ${est.band} <span style="font-size:0.86rem;color:var(--mv-violet)">≈ ${est.legacy}</span></div>
                </div>
                <span class="badge ${parseFloat(est.band) >= 5.0 ? "success" : parseFloat(est.band) >= 4.5 ? "teal" : "amber"}">
                  ${parseFloat(est.band) >= 5.5 ? "TUA 101+ 안정" : parseFloat(est.band) >= 5.0 ? "90+ 안전권" : parseFloat(est.band) >= 4.5 ? "90점선 진입" : "보강 필요"}
                </span>
              </div>
            </div>
          </div>
        ` : ""}
      </section>
    `;

    // Home Interactive Feature Guide Strip handlers
    const hideGuideBtn = el.querySelector("#hideHomeGuideBtn");
    if (hideGuideBtn) {
      hideGuideBtn.onclick = () => {
        STATE.hideHomeGuide = true;
        saveState();
        renderDashboard(el);
      };
    }
    el.querySelectorAll("[data-hguide]").forEach((b) => {
      b.onclick = () => {
        const g = b.dataset.hguide;
        if (g === "dict") openQuickDictionaryModal();
        else if (g === "wordbook") setTab("wordbook");
        else if (g === "speaking") setTab("speaking");
        else if (g === "sync") openCloudAuthModal();
      };
    });

    // Quest Home Handlers
    const resumeGoBtn = el.querySelector("#thvResumeGoBtn");
    if (resumeGoBtn && resumeInfo) {
      resumeGoBtn.onclick = () => {
        if (resumeInfo.tab === "vocab") UI.mvSession = null;
        setTab(resumeInfo.tab);
      };
    }
    el.querySelectorAll("[data-qmode]").forEach((b) => {
      b.onclick = () => { STATE.questMode = b.dataset.qmode; saveState(); renderDashboard(el); };
    });
    el.querySelector("#qSfxTog").onclick = () => {
      STATE.soundFx = !STATE.soundFx;
      saveState();
      if (STATE.soundFx) playClearChime(false);
      renderDashboard(el);
    };
    el.querySelector("#qPrevDay").onclick = () => {
      if (qDay > 1) { STATE.questDay = qDay - 1; saveState(); renderDashboard(el); }
    };
    el.querySelector("#qNextDay").onclick = () => {
      if (qDay < QUEST_TOTAL_DAYS) { STATE.questDay = qDay + 1; saveState(); renderDashboard(el); }
    };
    el.querySelectorAll("[data-qrow]").forEach((row) => {
      const launch = () => {
        const mNum = parseInt(row.dataset.qrow, 10);
        const mObj = qPlan.missions[mNum - 1];
        if (mObj) mObj.launch();
      };
      row.onclick = (e) => {
        if (e.target.closest("button")) return;
        launch();
      };
      row.onkeydown = (e) => {
        if (e.target !== row) return;
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); launch(); }
      };
    });
    el.querySelectorAll("[data-qgo]").forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const mNum = parseInt(b.dataset.qgo, 10);
        const mObj = qPlan.missions[mNum - 1];
        if (mObj) mObj.launch();
      };
    });
    el.querySelectorAll("[data-qmark]").forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const mKey = b.dataset.qmark;
        const mObj = qPlan.missions.find((m) => m.key === mKey);
        markQuestMission(qDay, mKey, { unitId: mObj?.unitId });
      };
    });
    el.querySelector("#qMainCta").onclick = () => {
      if (dayAllClear) {
        if (qDay < QUEST_TOTAL_DAYS) {
          STATE.questDay = qDay + 1;
          saveState();
          renderDashboard(el);
        } else {
          toast("100일 학습을 모두 마쳤습니다.");
        }
      } else {
        nextMission.launch();
      }
    };
    const qMapToggleBtn = el.querySelector("#qMapToggle");
    if (qMapToggleBtn) {
      qMapToggleBtn.onclick = () => {
        UI.homeShowQuestMap = !UI.homeShowQuestMap;
        renderDashboard(el);
      };
    }
    const startDueBtn = el.querySelector("#thvStartDueBtn");
    if (startDueBtn) {
      startDueBtn.onclick = () => {
        UI.mvSession = null;
        UI.mvIdx = 0;
        resetMvCardState();
        if (mem.dueToday > 0) {
          UI.vocabFilter = "due";
          UI.vocabMode = "malhae";
          UI.activeQuest = null;
          setTab("vocab");
        } else {
          qPlan.missions[0].launch();
        }
      };
    }
    el.querySelectorAll("[data-qday-jump]").forEach((tile) => {
      tile.onclick = () => {
        STATE.questDay = parseInt(tile.dataset.qdayJump, 10);
        saveState();
        renderDashboard(el);
      };
    });

    el.querySelectorAll("[data-hmode]").forEach((b) => {
      b.onclick = () => { UI.homeMode = b.dataset.hmode; renderDashboard(el); };
    });
    const mvHeroGoBtn = el.querySelector("#mvHeroGo");
    if (mvHeroGoBtn) mvHeroGoBtn.onclick = () => activeHero.go();
    const thvToolsTog = el.querySelector("#thvToolsTog");
    if (thvToolsTog) thvToolsTog.onclick = () => { UI.homeShowTools = !UI.homeShowTools; renderDashboard(el); };
    el.querySelectorAll("[data-qtab]").forEach((b) => {
      b.onclick = () => {
        const t = b.dataset.qtab;
        if (t === "vocab-speak") { UI.vocabMode = "speak"; UI.vocabFilter = "day"; setTab("vocab"); }
        else if (t === "vocab-dialogue") { UI.vocabMode = "dialogue"; setTab("vocab"); }
        else setTab(t);
      };
    });
    el.querySelector("#mvMenuDue").onclick = () => {
      UI.mvSession = null;
      if (due === 0) { toast("현재 복습 대기 단어가 없습니다. Day 퀴즈를 시작합니다."); UI.vocabFilter = "day"; }
      else UI.vocabFilter = "due";
      UI.vocabMode = "malhae"; UI.mvIdx = 0; setTab("vocab");
    };
    el.querySelector("#mvMenuBm").onclick = () => setTab("wordbook");
    el.querySelector("#mvMenuMis").onclick = () => setTab("mistakes");
    const mvMapBtn = el.querySelector("#mvMenuMapTog");
    if (mvMapBtn) mvMapBtn.onclick = () => { UI.homeShowMap = !UI.homeShowMap; renderDashboard(el); };
    const mvDiagBtn = el.querySelector("#mvMenuDiag");
    if (mvDiagBtn) mvDiagBtn.onclick = () => { UI.bridgeSub = "gallery"; setTab("bridge"); };

    el.querySelectorAll("[data-sim]").forEach((inp) => {
      inp.oninput = () => { STATE.sim[inp.dataset.sim] = parseFloat(inp.value); saveState(); renderDashboard(el); };
    });
    const rSel = el.querySelector("#routineSel");
    if (rSel) rSel.onchange = (e) => {
      STATE.routineIdx = parseInt(e.target.value, 10); saveState(); renderDashboard(el);
    };
    el.querySelectorAll("[data-routine-chk]").forEach((chk) => {
      chk.onchange = () => {
        const idx = parseInt(chk.dataset.routineChk, 10);
        if (!STATE.dailyCheck[tKey]) STATE.dailyCheck[tKey] = [];
        STATE.dailyCheck[tKey][idx] = chk.checked;
        if (chk.checked) touchStudyDate();
        saveState();
        renderDashboard(el);
      };
    });
    el.querySelectorAll("[data-jump-day]").forEach((cell) => {
      cell.onclick = () => {
        UI.vocabDay = parseInt(cell.dataset.jumpDay, 10);
        UI.vocabFilter = "day";
        UI.vocabMode = "malhae";
        UI.mvIdx = 0;
        resetMvCardState();
        setTab("vocab");
      };
    });
  }

  // ==========================================================================
  // 2. BRIDGE & PART 0 STRATEGY
  // ==========================================================================
  function renderBridge(el) {
    const p0 = DATA.foundation.part0_guide;
    const lessons = DATA.foundation.bridge_lessons;

    el.innerHTML = `
      ${heroBannerHtml(
        "BRIDGE · V-PRINCIPLE 12 LESSONS",
        "2026-2027 토플 전략 & 기초→토플 핵심 12강",
        "괄호·화살표 거꾸로 해석을 끊어 내고 원어민의 앞→뒤 선형 원리와 12개 시각 도해로 4영역 뼈대를 세웁니다.",
        "assets/img/part_bridge.jpg"
      )}
      <div class="subtabs">
        <button class="subtab ${UI.bridgeSub === "lessons" ? "active" : ""}" data-bsub="lessons">기초 브릿지 12강</button>
        <button class="subtab ${UI.bridgeSub === "guide" ? "active" : ""}" data-bsub="guide">Part 0 · 신형 해부 & 로드맵</button>
        <button class="subtab ${UI.bridgeSub === "gallery" ? "active" : ""}" data-bsub="gallery">V-원리 시각 도해 12선</button>
      </div>
      <div id="bridgeBody"></div>
    `;

    el.querySelectorAll("[data-bsub]").forEach((b) => {
      b.onclick = () => {
        UI.bridgeSub = b.dataset.bsub;
        renderBridge(el);
      };
    });

    const body = el.querySelector("#bridgeBody");
    if (UI.bridgeSub === "gallery") {
      body.innerHTML = `
        <div class="card">
          <h3 class="card-title">V-원리 & 2026-2027 토플 시각 도해 12선 한눈에 보기 <span class="badge teal">클릭해 전체 화면 확대</span></h3>
          <p style="margin-top:0;color:var(--muted)">교재와 단어장에 수록된 12개 전용 개념 도해를 한곳에 모았습니다. 아이폰이나 맥에서 카드를 탭하면 고화질 벡터로 확대됩니다.</p>
          <div class="diagram-gallery-grid">
            ${DIAGRAMS.map((d) => diagramCardHtml(d.src, d.title, d.tag)).join("")}
          </div>
        </div>
      `;
      return;
    }

    if (UI.bridgeSub === "guide") {
      body.innerHTML = `
        <div class="card">
          <h3 class="card-title">${esc(p0.title)}</h3>
          ${p0.overview_paragraphs.map((p) => `<p>${esc(p)}</p>`).join("")}
          ${diagramCardHtml(DIAGRAMS[0].src, DIAGRAMS[0].title, "Part 0")}
          <div class="table-scroll" style="margin-top:12px">
            <table class="data-table">
              <thead><tr><th>영역</th><th>시간·문항</th><th>방식</th><th>세부 과제</th><th>90+ 전략</th></tr></thead>
              <tbody>
                ${p0.exam_structure.map((r) => {
                  const tasksHtml = Array.isArray(r.tasks)
                    ? r.tasks.map((t) => `<span class="badge">${esc(t)}</span>`).join(" ")
                    : esc(r.tasks || "");
                  return `<tr>
                    <td><strong>${esc(r.section)}</strong></td>
                    <td>${esc(r.time)}<br><small>${esc(r.items)}</small></td>
                    <td>${esc(r.adaptive)}</td>
                    <td>${tasksHtml}</td>
                    <td>${esc(r.strategy_ko)}</td>
                  </tr>`;
                }).join("")}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <h3 class="card-title">${esc(p0.adaptive_strategy.title)}</h3>
          ${p0.adaptive_strategy.points.map((pt) => `<div class="callout teal"><div class="callout-head">${esc(pt.heading)}</div>${esc(pt.detail)}</div>`).join("")}
        </div>

        <div class="card">
          <h3 class="card-title">공식 1–6 밴드 ↔ 0–120 환산표</h3>
          ${diagramCardHtml(DIAGRAMS[1].src, DIAGRAMS[1].title, "Part 0")}
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>밴드</th><th>0–120 환산</th><th>CEFR</th><th>수준 설명</th></tr></thead>
              <tbody>
                ${p0.band_table.map((b) => `<tr><td><strong>${esc(b.band)}</strong></td><td>${esc(b.legacy)}</td><td>${esc(b.cefr)}</td><td>${esc(b.desc)}</td></tr>`).join("")}
              </tbody>
            </table>
          </div>
        </div>

        ${p0.study_roadmaps.map((rm) => `
          <div class="card">
            <h3 class="card-title">${esc(rm.track)}</h3>
            <div class="table-scroll">
              <table class="data-table">
                <thead><tr><th>단계</th><th>기간</th><th>핵심 내용</th><th>통과 증거물</th></tr></thead>
                <tbody>
                  ${rm.phases.map((ph) => `<tr><td><strong>${esc(ph.phase)}</strong></td><td>${esc(ph.weeks)}</td><td>${esc(ph.focus)}</td><td>${esc(ph.milestone)}</td></tr>`).join("")}
                </tbody>
              </table>
            </div>
          </div>
        `).join("")}

        <div class="card">
          <h3 class="card-title">오답 원인 6분류표</h3>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>코드</th><th>원인</th><th>증상</th><th>처방</th></tr></thead>
              <tbody>
                ${p0.error_taxonomy.map((e) => `<tr><td><span class="badge amber">${esc(e.code)}</span></td><td><strong>${esc(e.name)}</strong></td><td>${esc(e.symptom)}</td><td>${esc(e.fix)}</td></tr>`).join("")}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else {
      const ls = lessons[UI.bridgeLessonIdx] || lessons[0];
      const isDone = !!STATE.completed[ls.id];
      body.innerHTML = `
        <div class="toolbar">
          <select id="bridgeSel" style="flex:1;max-width:520px">
            ${lessons.map((x, i) => `<option value="${i}" ${i === UI.bridgeLessonIdx ? "selected" : ""}>${STATE.completed[x.id] ? "[완료] " : ""}${String(x.number).padStart(2, "0")}강. ${esc(x.title)}</option>`).join("")}
          </select>
          <button class="${isDone ? "btn-teal" : "btn-secondary"}" id="bridgeDoneBtn">${isDone ? `${svgIcon("check", 14)} 학습 완료됨` : "이 강의 완료 표시"}</button>
        </div>

        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
            <span class="badge teal">${esc(ls.toefl_link)}</span>
            <span class="badge">Bridge ${String(ls.number).padStart(2, "0")} / 12</span>
          </div>
          <h3 style="margin:0 0 10px;color:var(--navy);font-size:var(--t-title);line-height:1.4">${esc(ls.title)}</h3>
          <p style="margin-top:0">${esc(ls.summary_ko)}</p>
          ${BRIDGE_DIAGRAM_BY_NUM[ls.number] ? diagramCardHtml(BRIDGE_DIAGRAM_BY_NUM[ls.number].src, BRIDGE_DIAGRAM_BY_NUM[ls.number].title, BRIDGE_DIAGRAM_BY_NUM[ls.number].tag) : ""}
          <div class="callout teal"><div class="callout-head">수능 영어 vs 토플 90+ 핵심 차이</div>${esc(ls.csat_vs_toefl)}</div>

          <h4 style="margin:16px 0 8px;color:var(--navy)">핵심 원리</h4>
          ${ls.core_rules.map((r) => `
            <div class="callout">
              <div class="callout-head">${esc(r.rule_title)} <code style="font-family:var(--font-mono);color:var(--amber);font-size:var(--t-caption);margin-left:6px">${esc(r.formula)}</code></div>
              ${esc(r.explanation_ko)}
            </div>
          `).join("")}

          <h4 style="margin:18px 0 8px;color:var(--navy)">직독직해 실전 예문</h4>
          ${ls.worked_examples.map((ex, i) => `
            <div style="padding:12px 14px;border:1px solid var(--border);border-radius:10px;background:var(--surface-alt);margin-bottom:10px">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                <strong style="color:var(--navy)">예문 ${i + 1}. ${esc(ex.en)}</strong>
                <button class="btn-ghost btn-sm" data-speak="${esc(ex.en)}">${svgIcon("sound", 14)} 듣기</button>
              </div>
              <div style="color:var(--teal);font-size:var(--t-label);margin-top:4px;font-weight:600">끊어읽기: ${esc(ex.chunked)}</div>
              <div style="font-size:var(--t-caption);color:var(--muted);margin-top:3px">직역: ${esc(ex.literal_ko)}</div>
              <div style="font-size:var(--t-label);margin-top:2px">의역: ${esc(ex.natural_ko)}</div>
              <div style="font-size:var(--t-caption);color:var(--amber);margin-top:4px">· ${esc(ex.grammar_note)}</div>
            </div>
          `).join("")}

          <div class="callout amber">
            <div class="callout-head">한국인 자주 틀리는 함정</div>
            <div style="color:var(--danger)"><strong>오답:</strong> ${esc(ls.korean_trap.wrong)}</div>
            <div style="color:var(--teal)"><strong>정답:</strong> ${esc(ls.korean_trap.right)}</div>
            <div style="margin-top:4px">${esc(ls.korean_trap.why_ko)}</div>
          </div>

          <h4 style="margin:18px 0 10px;color:var(--navy)">Quick Check (확인 문제)</h4>
          <div id="bridgeChecks"></div>
        </div>
      `;

      body.querySelector("#bridgeSel").onchange = (e) => {
        UI.bridgeLessonIdx = parseInt(e.target.value, 10);
        renderBridge(el);
      };
      body.querySelector("#bridgeDoneBtn").onclick = () => {
        if (STATE.completed[ls.id]) {
          delete STATE.completed[ls.id];
          saveState();
        } else {
          autoCompleteUnit(ls.id, { category: "bridge", label: `Bridge ${String(ls.number).padStart(2, "0")}강 · ${ls.title}` });
        }
        renderBridge(el);
      };
      body.querySelectorAll("[data-speak]").forEach((btn) => {
        btn.onclick = () => AudioEngine.speak(btn.dataset.speak);
      });
      saveResumeState({
        lastTab: "bridge",
        lastLabel: `Bridge ${String(ls.number).padStart(2, "0")}강 · ${ls.title}`,
        lastDetail: `확인문제 ${Object.keys((STATE.unitAnswers[ls.id] && STATE.unitAnswers[ls.id].mcq) || {}).length} / ${(ls.quick_checks || []).length} 완료`,
      });
      renderInteractiveMcqs(body.querySelector("#bridgeChecks"), ls.quick_checks, `Bridge ${ls.number}강`, "question", null, {
        unitKey: ls.id,
        onAllAnswered: () => {
          autoCompleteUnit(ls.id, { category: "bridge", label: `Bridge ${String(ls.number).padStart(2, "0")}강 · ${ls.title}` });
          const btn = body.querySelector("#bridgeDoneBtn");
          if (btn) {
            btn.className = "btn-teal";
            btn.innerHTML = `${svgIcon("check", 14)} 학습 완료됨`;
          }
          const sel = body.querySelector("#bridgeSel");
          if (sel && sel.options[UI.bridgeLessonIdx]) {
            const opt = sel.options[UI.bridgeLessonIdx];
            if (!opt.textContent.startsWith("[완료] ")) opt.textContent = "[완료] " + opt.textContent;
          }
        },
      });
    }
  }

  // Reusable MCQ Renderer (with persistent answer restore + progress bar + SFX/XP + auto-complete!)
  function renderInteractiveMcqs(container, questions, sectionLabel, stemKey = "stem", onHighlight = null, opts = {}) {
    const unitKey = opts.unitKey || "";
    if (unitKey && !STATE.unitAnswers) STATE.unitAnswers = {};
    const savedMap = unitKey && STATE.unitAnswers[unitKey] && STATE.unitAnswers[unitKey].mcq
      ? STATE.unitAnswers[unitKey].mcq
      : {};
    const total = questions.length;
    const countDone = () => questions.reduce((acc, q, idx) => acc + (savedMap[String(idx)] !== undefined ? 1 : 0), 0);
    const doneInit = countDone();

    const progHtml = unitKey ? `
      <div class="mcq-progress-bar ${doneInit >= total && total > 0 ? "all-done" : ""}" id="mcqProg_${esc(unitKey)}">
        <span>풀이 완료 <strong class="mcq-prog-txt">${doneInit} / ${total}</strong></span>
        <div class="mcq-prog-track"><i style="width:${total ? Math.round((doneInit / total) * 100) : 0}%"></i></div>
        ${doneInit > 0 ? `<button type="button" class="mv-restart-mini" data-mcq-reset="${esc(unitKey)}">다시 풀기</button>` : ""}
      </div>
    ` : "";

    container.innerHTML = progHtml + questions.map((q, idx) => {
      const picked = savedMap[String(idx)];
      const hasPicked = picked !== undefined;
      const isRight = hasPicked && picked === q.answer;
      return `
      <div class="mcq-card" data-qidx="${idx}">
        <div class="mcq-stem">
          <span class="badge" style="margin-right:6px">Q${idx + 1}${q.type ? " · " + esc(q.type) : ""}</span>
          ${esc(q[stemKey] || q.stem || q.question)}
        </div>
        ${q.options.map((opt, oi) => {
          let cls = "";
          if (hasPicked) {
            if (oi === q.answer) cls = " correct";
            else if (oi === picked) cls = " wrong";
          }
          return `
          <button class="mcq-opt${cls}" data-q="${idx}" data-o="${oi}">
            <strong>(${OPT_LABELS[oi]})</strong><span>${esc(opt)}</span>
          </button>`;
        }).join("")}
        <div class="mcq-exp" id="exp_${esc(q.id || idx)}" style="display:${hasPicked ? "block" : "none"}">${hasPicked ? `
          <strong style="color:${isRight ? "var(--success)" : "var(--danger)"}">${isRight ? `${svgIcon("check", 14)} 정답입니다` : `${svgIcon("x", 14)} 오답 · 정답은 (${OPT_LABELS[q.answer]})입니다`}</strong>
          ${q.evidence_quote ? `<div style="margin:4px 0;font-size:var(--t-caption);color:var(--navy)">근거 문장: "${esc(q.evidence_quote)}"</div>` : ""}
          <div style="margin-top:4px">${esc(q.explanation_ko)}</div>
        ` : ""}</div>
      </div>`;
    }).join("");

    const rstBtn = container.querySelector("[data-mcq-reset]");
    if (rstBtn && unitKey) {
      rstBtn.onclick = () => {
        if (STATE.unitAnswers[unitKey]) delete STATE.unitAnswers[unitKey].mcq;
        saveState();
        renderInteractiveMcqs(container, questions, sectionLabel, stemKey, onHighlight, opts);
      };
    }

    container.querySelectorAll(".mcq-opt").forEach((btn) => {
      btn.onclick = () => {
        const qi = parseInt(btn.dataset.q, 10);
        const oi = parseInt(btn.dataset.o, 10);
        const q = questions[qi];
        const card = btn.closest(".mcq-card");
        card.querySelectorAll(".mcq-opt").forEach((b, idx) => {
          b.classList.remove("selected", "correct", "wrong");
          if (idx === q.answer) b.classList.add("correct");
          else if (idx === oi) b.classList.add("wrong");
        });
        const expEl = card.querySelector(".mcq-exp");
        const isRight = oi === q.answer;
        expEl.style.display = "block";
        expEl.innerHTML = `
          <strong style="color:${isRight ? "var(--success)" : "var(--danger)"}">${isRight ? `${svgIcon("check", 14)} 정답입니다` : `${svgIcon("x", 14)} 오답 · 정답은 (${OPT_LABELS[q.answer]})입니다`}</strong>
          ${q.evidence_quote ? `<div style="margin:4px 0;font-size:var(--t-caption);color:var(--navy)">근거 문장: "${esc(q.evidence_quote)}"</div>` : ""}
          <div style="margin-top:4px">${esc(q.explanation_ko)}</div>
        `;
        if (onHighlight && q.evidence_quote) onHighlight(q.evidence_quote);
        const qid = q.id || `${sectionLabel}-Q${qi + 1}`;
        if (!isRight) {
          recordQuestionMistake(qid, {
            section: sectionLabel,
            stem: q[stemKey] || q.stem || q.question,
            correctText: `(${OPT_LABELS[q.answer]}) ${q.options[q.answer]}`,
            explanation: q.explanation_ko,
          });
        } else {
          clearQuestionMistake(qid);
        }

        const wasAnswered = savedMap[String(qi)] !== undefined;
        if (!wasAnswered) {
          const xpGain = isRight ? 10 : 5;
          touchStudyDate();
          addXp(xpGain);
          playSfx(isRight ? "correct" : "wrong");
          popXpFloat(xpGain, isRight ? "정답!" : "도전 완료", btn);
        } else {
          playSfx(isRight ? "correct" : "wrong");
        }

        if (unitKey) {
          if (!STATE.unitAnswers[unitKey]) STATE.unitAnswers[unitKey] = {};
          if (!STATE.unitAnswers[unitKey].mcq) STATE.unitAnswers[unitKey].mcq = {};
          STATE.unitAnswers[unitKey].mcq[String(qi)] = oi;
          savedMap[String(qi)] = oi;
          saveState();
          const nowDone = countDone();
          const bar = container.querySelector(".mcq-progress-bar");
          if (bar) {
            const pct = total ? Math.round((nowDone / total) * 100) : 0;
            bar.classList.toggle("all-done", nowDone >= total && total > 0);
            const txt = bar.querySelector(".mcq-prog-txt");
            if (txt) txt.textContent = `${nowDone} / ${total}`;
            const fill = bar.querySelector(".mcq-prog-track > i");
            if (fill) fill.style.width = `${pct}%`;
          }
          if (STATE.resume && STATE.resume.lastTab) {
            STATE.resume.lastDetail = `풀이 ${nowDone} / ${total} 완료`;
            saveState();
          }
          if (nowDone >= total && total > 0 && typeof opts.onAllAnswered === "function" && !wasAnswered) {
            opts.onAllAnswered();
          }
        }
      };
    });
  }

  // ==========================================================================
  // 3. 1,500-WORD MASTER VOCABULARY TRAINER
  // ==========================================================================
  function getFilteredVocab() {
    if (UI.vocabFilter === "quest15") return getQuestVocabSlice(UI.activeQuest?.day || STATE.questDay || 1).combined;
    if (UI.vocabFilter === "due") return getDueVocab();
    if (UI.vocabFilter === "mywordbook") return getMyWordbookItems().map((it) => it.quizWord);
    if (UI.vocabFilter === "bookmarks") return DATA.vocab.filter((w) => STATE.bookmarks.includes(w.id));
    if (UI.vocabFilter === "mistakes") return DATA.vocab.filter((w) => STATE.vocabMistakes.includes(w.id));
    if (UI.vocabFilter === "search" && UI.vocabSearch.trim()) {
      const q = UI.vocabSearch.trim().toLowerCase();
      return DATA.vocab.filter((w) =>
        w.word.toLowerCase().includes(q) ||
        w.meaning_ko.toLowerCase().includes(q) ||
        w.synonyms.some((s) => s.toLowerCase().includes(q))
      );
    }
    return DATA.vocab.filter((w) => w.day === UI.vocabDay);
  }

  function renderVocab(el) {
    const words = getFilteredVocab();
    const dayTheme = DATA.vocab.find((w) => w.day === UI.vocabDay)?.theme || "";
    const isMalhae = UI.vocabMode === "malhae";
    document.body.classList.toggle("in-vocab-quiz", currentTab === "vocab" && isMalhae);

    el.innerHTML = `
      ${!isMalhae ? `
        <div class="subtabs subtabs-icons" style="margin-bottom:14px">
          <button class="subtab ${UI.vocabMode === "malhae" ? "active" : ""}" data-vmode="malhae">${svgIcon("spark", 14)}<span>말해보카 퀴즈</span></button>
          <button class="subtab ${UI.vocabMode === "speak" ? "active" : ""}" data-vmode="speak">${svgIcon("mic", 14)}<span>말하기 훈련</span></button>
          <button class="subtab ${UI.vocabMode === "dialogue" ? "active" : ""}" data-vmode="dialogue">${svgIcon("sound", 14)}<span>Day 회화 역할극</span></button>
          <button class="subtab ${UI.vocabMode === "list" ? "active" : ""}" data-vmode="list">${svgIcon("list", 14)}<span>단어장 목록</span></button>
          <button class="subtab ${UI.vocabMode === "ctw" ? "active" : ""}" data-vmode="ctw">${svgIcon("penLine", 14)}<span>CTW 철자</span></button>
          <button class="subtab ${UI.vocabMode === "flashcard" ? "active" : ""}" data-vmode="flashcard">${svgIcon("cards", 14)}<span>플래시카드</span></button>
          <button class="subtab ${UI.vocabMode === "quiz" ? "active" : ""}" data-vmode="quiz">${svgIcon("checkCircle", 14)}<span>4지선다</span></button>
        </div>
        <div class="toolbar">
          <select id="vFilterSel">
            <option value="day" ${UI.vocabFilter === "day" ? "selected" : ""}>Day별 학습</option>
            <option value="due" ${UI.vocabFilter === "due" ? "selected" : ""}>오늘 SRS 복습 (${getDueVocab().length})</option>
            <option value="mywordbook" ${UI.vocabFilter === "mywordbook" ? "selected" : ""}>내 단어장 (${getMyWordbookItems().length})</option>
            <option value="mistakes" ${UI.vocabFilter === "mistakes" ? "selected" : ""}>틀린 단어 (${STATE.vocabMistakes.length})</option>
            <option value="bookmarks" ${UI.vocabFilter === "bookmarks" ? "selected" : ""}>북마크 단어 (${STATE.bookmarks.length})</option>
          </select>

          ${UI.vocabFilter === "day" || UI.vocabMode === "dialogue" ? `
            <select id="vDaySel">
              ${Array.from({ length: 50 }, (_, i) => i + 1).map((d) => {
                const th = DATA.vocab.find((w) => w.day === d)?.theme || "";
                return `<option value="${d}" ${d === UI.vocabDay ? "selected" : ""}>Day ${String(d).padStart(2, "0")} · ${esc(th)}</option>`;
              }).join("")}
            </select>
          ` : ""}

          <input type="text" id="vSearchInp" placeholder="영어·한글·뉘앙스 검색…" value="${esc(UI.vocabSearch)}" style="min-width:160px;flex:1" />
          <button class="btn-secondary btn-sm" id="vTogDiagBtn">${UI.vocabShowDiagram ? "도해 닫기" : "V-코어 도해"}</button>
        </div>
        ${UI.vocabShowDiagram ? diagramCardHtml(DIAGRAMS[8].src, DIAGRAMS[8].title, "V-VOCAB 원리") : ""}
      ` : ""}

      <div id="vocabStage"></div>
    `;

    const vDiagBtn = el.querySelector("#vTogDiagBtn");
    if (vDiagBtn) {
      vDiagBtn.onclick = () => { UI.vocabShowDiagram = !UI.vocabShowDiagram; renderVocab(el); };
    }

    el.querySelectorAll("[data-vmode]").forEach((b) => {
      b.onclick = () => {
        AudioEngine.stop();
        MicRecorder.stop();
        UI.vocabMode = b.dataset.vmode;
        UI.mvIdx = 0;
        UI.mvSession = null;
        resetMvCardState();
        UI.fcIndex = 0;
        UI.fcFlipped = false;
        UI.speakIdx = 0;
        UI.ctwVocabIdx = 0;
        UI.quizState = null;
        renderVocab(el);
      };
    });
    const fSel = el.querySelector("#vFilterSel");
    if (fSel) {
      fSel.onchange = (e) => {
        UI.vocabFilter = e.target.value;
        UI.mvIdx = 0;
        UI.mvSession = null;
        resetMvCardState();
        UI.fcIndex = 0;
        UI.speakIdx = 0;
        UI.ctwVocabIdx = 0;
        renderVocab(el);
      };
    }
    const dSel = el.querySelector("#vDaySel");
    if (dSel) {
      dSel.onchange = (e) => {
        UI.vocabDay = parseInt(e.target.value, 10);
        UI.mvIdx = 0;
        UI.mvSession = null;
        resetMvCardState();
        UI.fcIndex = 0;
        UI.speakIdx = 0;
        UI.ctwVocabIdx = 0;
        UI.quizState = null;
        renderVocab(el);
      };
    }
    const sInp = el.querySelector("#vSearchInp");
    if (sInp) {
      sInp.oninput = (e) => {
        UI.vocabSearch = e.target.value;
        UI.vocabFilter = UI.vocabSearch.trim() ? "search" : "day";
        renderVocabBody(el.querySelector("#vocabStage"), getFilteredVocab(), dayTheme);
      };
    }

    renderVocabBody(el.querySelector("#vocabStage"), words, dayTheme);
  }

  function highlightWordsInText(text, targetWords) {
    let html = esc(text);
    const list = (targetWords || []).filter(Boolean);
    for (const tw of list) {
      const clean = String(tw).trim();
      if (!clean) continue;
      const safe = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const exactRe = new RegExp(`\\b(${safe})\\b`, "gi");
      if (exactRe.test(html)) {
        html = html.replace(exactRe, `<span class="vocab-hl">$1</span>`);
        continue;
      }
      if (!clean.includes(" ") && !clean.includes("-") && clean.length >= 4) {
        const stem = /[ey]$/i.test(clean) ? clean.slice(0, -1) : clean;
        const safeStem = stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const stemRe = new RegExp(`\\b(${safeStem}[a-zA-Z]*)\\b`, "gi");
        html = html.replace(stemRe, `<span class="vocab-hl">$1</span>`);
      }
    }
    return html;
  }

  function renderVocabBody(container, words, dayTheme) {
    // MODE: DAY MINI-DIALOGUE ROLEPLAY (50 dialogues)
    if (UI.vocabMode === "dialogue") {
      const dlg = (DATA.dialogues || []).find((d) => d.day === UI.vocabDay);
      if (!dlg) {
        container.innerHTML = `<div class="card"><p style="color:var(--muted)">Day ${UI.vocabDay} 회화 다이얼로그 데이터를 찾을 수 없습니다.</p></div>`;
        return;
      }
      const speakers = [...new Set(dlg.turns.map((t) => t.speaker))];
      container.innerHTML = `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;margin-bottom:10px">
            <div>
              <span class="badge teal">Day ${String(dlg.day).padStart(2, "0")} 실전 회화 다이얼로그</span>
              <h3 style="margin:6px 0 2px;color:var(--navy)">${esc(dlg.title)}</h3>
              <div style="font-size:var(--t-caption);color:var(--muted)">${esc(dlg.title_ko)}</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button class="btn-teal btn-sm" id="dlgPlayAll">${svgIcon("play", 13)} 전체 대화 듣기</button>
              <button class="btn-secondary btn-sm" id="dlgStop">■ 정지</button>
              <button class="btn-ghost btn-sm" id="dlgTogKo">한국어 번역 토글</button>
            </div>
          </div>

          <div class="callout amber" style="margin-bottom:12px">
            <div class="callout-head">이 대화에 녹아 있는 오늘의 핵심 단어 (${dlg.target_words.length}개)</div>
            <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:4px">
              ${dlg.target_words.map((tw) => `<span class="badge teal">${esc(tw)}</span>`).join("")}
            </div>
          </div>

          <div class="callout teal" style="margin-bottom:14px">
            <div class="callout-head">역할극 연습 팁</div>
            각 대사 오른쪽의 <strong>듣기</strong> 또는 <strong>따라 말하기</strong>로 입에 익힌 뒤, <strong>${esc(speakers[1] || "두 번째 화자")}</strong> 역할을 맡아 상대방 대사를 듣고 직접 소리 내어 이어 말해 보세요.
          </div>

          <div style="display:flex;flex-direction:column;gap:8px" id="dlgTurns">
            ${dlg.turns.map((t, i) => `
              <div id="dlgTurn_${i}" style="padding:11px 13px;border:1px solid var(--border);border-radius:10px;background:${i % 2 === 0 ? "var(--surface-alt)" : "var(--surface)"}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px">
                  <strong style="color:${i % 2 === 0 ? "var(--navy)" : "var(--teal)"}">${esc(t.speaker)}</strong>
                  <div style="display:flex;gap:5px">
                    <button class="btn-ghost btn-sm" data-dlg-say="${i}" aria-label="문장 듣기">${svgIcon("sound", 15)}</button>
                    <button class="btn-secondary btn-sm" data-dlg-rec="${i}">${svgIcon("mic", 14)} 따라 말하기</button>
                  </div>
                </div>
                <div style="font-size:var(--t-body);line-height:1.6">${highlightWordsInText(t.en, dlg.target_words)}</div>
                <div class="dlg-ko" style="font-size:var(--t-caption);color:var(--muted);margin-top:3px">${esc(t.ko)}</div>
                <div id="dlgRecOut_${i}" style="margin-top:5px"></div>
              </div>
            `).join("")}
          </div>
        </div>

        <div class="card">
          <h3 class="card-title">오늘의 단어 입으로 써 보기 (30초 즉답 훈련)</h3>
          ${dlg.speaking_prompts.map((sp, i) => `
            <div style="padding:12px;border:1px solid var(--border);border-radius:10px;margin-bottom:10px;background:var(--surface-alt)">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <strong style="color:var(--navy)">Q${i + 1}. ${esc(sp.prompt_en)}</strong>
                <div style="display:flex;gap:6px">
                  <button class="btn-primary btn-sm" data-dsp-rec="${i}">${svgIcon("play", 13)} 질문 듣고 30초 즉답 녹음</button>
                  <button class="btn-ghost btn-sm" data-dsp-ans="${i}">모범 답변</button>
                </div>
              </div>
              <div style="font-size:var(--t-caption);color:var(--muted);margin-top:3px">${esc(sp.prompt_ko)}</div>
              <div id="dspRec_${i}" style="margin-top:6px"></div>
              <div id="dspAns_${i}" style="display:none;margin-top:8px" class="callout teal">
                <div><strong>모범 답변:</strong> ${highlightWordsInText(sp.sample_answer, dlg.target_words)} <button class="btn-ghost btn-sm" data-dsp-say="${i}" aria-label="모범 답변 듣기">${svgIcon("sound", 15)}</button></div>
                <div style="font-size:var(--t-caption);color:var(--muted);margin-top:3px">${esc(sp.sample_ko)}</div>
              </div>
            </div>
          `).join("")}
        </div>
      `;

      container.querySelector("#dlgPlayAll").onclick = () => {
        AudioEngine.speakSequence(dlg.turns.map((t) => ({ voice: t.voice || "female", text: t.en })), (step) => {
          dlg.turns.forEach((_, idx) => {
            const elT = container.querySelector(`#dlgTurn_${idx}`);
            if (elT) elT.style.borderColor = idx === step ? "var(--teal)" : "var(--border)";
          });
        });
      };
      container.querySelector("#dlgStop").onclick = () => AudioEngine.stop();
      container.querySelector("#dlgTogKo").onclick = () => {
        container.querySelectorAll(".dlg-ko").forEach((k) => { k.style.display = k.style.display === "none" ? "block" : "none"; });
      };
      container.querySelectorAll("[data-dlg-say]").forEach((b) => {
        b.onclick = () => {
          const t = dlg.turns[+b.dataset.dlgSay];
          AudioEngine.speak(t.en, { gender: t.voice || "female" });
        };
      });
      container.querySelectorAll("[data-dlg-rec]").forEach((b) => {
        b.onclick = () => {
          const i = +b.dataset.dlgRec;
          const t = dlg.turns[i];
          const out = container.querySelector(`#dlgRecOut_${i}`);
          out.innerHTML = `<small style="color:var(--teal)">${svgIcon("sound", 14)} 먼저 원어민 문장을 듣고 비프음 뒤 따라 말하세요…</small>`;
          AudioEngine.speak(t.en, {
            gender: t.voice || "female",
            onend: () => {
              AudioEngine.beep();
              MicRecorder.start(12, (sec) => {
                out.innerHTML = `<span class="rec-dot"></span> <small>녹음 중 (${sec}초)…</small> <button class="btn-danger btn-sm" id="stopDlg_${i}">완료</button>`;
                const sb = container.querySelector(`#stopDlg_${i}`);
                if (sb) sb.onclick = () => MicRecorder.stop();
              }, (url) => {
                out.innerHTML = `<audio controls src="${url}" style="width:100%;height:34px"></audio>`;
              }, (msg) => {
                out.innerHTML = `<small style="color:var(--danger)">${esc(msg)}</small>`;
              });
            },
          });
        };
      });
      container.querySelectorAll("[data-dsp-ans]").forEach((b) => {
        b.onclick = () => {
          const box = container.querySelector(`#dspAns_${b.dataset.dspAns}`);
          box.style.display = box.style.display === "none" ? "block" : "none";
        };
      });
      container.querySelectorAll("[data-dsp-say]").forEach((b) => {
        b.onclick = () => AudioEngine.speak(dlg.speaking_prompts[+b.dataset.dspSay].sample_answer);
      });
      container.querySelectorAll("[data-dsp-rec]").forEach((b) => {
        b.onclick = () => {
          const i = +b.dataset.dspRec;
          const sp = dlg.speaking_prompts[i];
          const out = container.querySelector(`#dspRec_${i}`);
          out.innerHTML = `<small style="color:var(--teal)">${svgIcon("sound", 14)} 질문 재생 중… 끝나면 비프음 후 30초 녹음이 시작됩니다.</small>`;
          AudioEngine.speak(sp.prompt_en, {
            onend: () => {
              AudioEngine.beep();
              MicRecorder.start(30, (sec) => {
                out.innerHTML = `<span class="rec-dot"></span> <small>답변 녹음 중 (${sec}초)…</small> <button class="btn-danger btn-sm" id="stopDsp_${i}">완료</button>`;
                const sb = container.querySelector(`#stopDsp_${i}`);
                if (sb) sb.onclick = () => MicRecorder.stop();
              }, (url) => {
                out.innerHTML = `<audio controls src="${url}" style="width:100%;height:36px"></audio>`;
              }, (msg) => {
                out.innerHTML = `<small style="color:var(--danger)">${esc(msg)}</small>`;
              });
            },
          });
        };
      });
      return;
    }

    if (!words.length) {
      container.innerHTML = `<div class="card"><p style="color:var(--muted)">해당 조건에 맞는 단어가 없습니다. Day별 학습을 선택해 공부를 시작해 보세요.</p></div>`;
      return;
    }

    // =========================================================================
    // DEFAULT MODE: AUTHENTIC MALHAEVOCA SKY-BLUE BLANK QUIZ + AUTO-SRS QUEUE
    // =========================================================================
    if (UI.vocabMode === "malhae") {
      const sessionKey = `${UI.vocabFilter}:${UI.vocabFilter === "quest15" ? (UI.activeQuest?.day || STATE.questDay) : UI.vocabDay}`;
      if (!UI.mvSession || UI.mvSession.key !== sessionKey) {
        UI.mvSession = loadOrCreateMvSession(words, sessionKey);
        UI.mvAnimateEnter = true;
        if (UI.mvSession.resumed && UI.mvSession.idx > 0) {
          toast(`이전에 풀던 ${UI.mvSession.idx + 1}번째 단어부터 이어서 시작합니다.`);
        }
      }
      const sess = UI.mvSession;
      saveResumeState({
        lastTab: "vocab",
        lastLabel: UI.vocabFilter === "quest15" ? `Day ${UI.activeQuest?.day || STATE.questDay} 어휘` : `Day ${String(UI.vocabDay).padStart(2, "0")} 어휘`,
        lastDetail: sess.finished ? "세션 완료" : `${sess.idx + 1} / ${sess.queue.length}번째 단어 진행 중`,
      });

      // Session Finished → Authentic MalhaeVoca Result Report Card!
      if (sess.finished) {
        const acc = sess.totalInitial > 0 ? Math.round((sess.firstTryRight / sess.totalInitial) * 100) : 100;
        const isQuestM1 = UI.vocabFilter === "quest15";
        const qd = UI.activeQuest?.day || STATE.questDay || 1;
        container.innerHTML = `
          <section class="thv-report-card">
            <div class="thv-report-mascot"><img src="assets/img/brand-mark.png?v=20270103-v20" alt="" width="56" height="56" class="thv-report-brand-ico" /></div>
            <div class="thv-report-stamp">${isQuestM1 ? "MISSION 1 CLEAR!" : "SESSION CLEAR!"}</div>
            <h2>${isQuestM1 ? `Day ${qd} 어휘 학습 완료` : "오늘의 단어 학습 완료"}</h2>
            <p>틀린 단어까지 모두 다시 맞혀서 에빙하우스 복습 주기에 자동 등록했습니다.</p>
            <div class="thv-report-grid">
              <div class="thv-rep-stat"><strong>${acc}%</strong><small>첫 시도 정답률 (${sess.firstTryRight}/${sess.totalInitial})</small></div>
              <div class="thv-rep-stat"><strong>${sess.retriesCleared}개</strong><small>재도전 돌파</small></div>
              <div class="thv-rep-stat"><strong>+${sess.xpEarned} XP</strong><small>최대 ${sess.maxCombo}콤보</small></div>
            </div>
            <div class="thv-sched-box">
              <div class="thv-sched-title">자동 예약된 다음 복습 일정</div>
              <div class="thv-sched-chips">
                <span>내일 <strong>${sess.scheduled.d1}</strong></span>
                <span>3일 뒤 <strong>${sess.scheduled.d3}</strong></span>
                <span>7일 뒤 <strong>${sess.scheduled.d7}</strong></span>
                <span>14일+ <strong>${sess.scheduled.d14p}</strong></span>
                <span>마스터 <strong>${sess.scheduled.master}</strong></span>
              </div>
            </div>
            <div class="thv-report-btns">
              <button class="q-modal-next" id="thvRepHome">${isQuestM1 ? "홈으로 돌아가 다음 미션 시작" : "홈에서 기억력 분포 보기"}</button>
              <button class="q-modal-stay" id="thvRepAgain">한 번 더 풀기</button>
            </div>
          </section>
        `;
        container.querySelector("#thvRepHome").onclick = () => {
          clearSavedMvSession(sessionKey);
          UI.mvSession = null;
          UI.activeQuest = null;
          setTab("dashboard");
        };
        container.querySelector("#thvRepAgain").onclick = () => {
          clearSavedMvSession(sessionKey);
          UI.mvSession = createMvSession(words, sessionKey);
          UI.mvIdx = 0;
          resetMvCardState();
          renderVocabBody(container, words, dayTheme);
        };
        return;
      }

      if (sess.idx >= sess.queue.length) sess.idx = 0;
      const entry = sess.queue[sess.idx];
      const w = entry.word;
      UI.mvIdx = sess.idx;
      const isAcad = UI.mvCtx === "acad";
      const enSentence = isAcad ? (w.example_acad || w.example_en) : (w.example_conv || w.example_en);
      const koSentence = isAcad ? (w.example_acad_ko || w.example_ko) : (w.example_conv_ko || w.example_ko);

      // Detect exact inflected target word inside the sentence
      const detectTarget = (sent, wordObj) => {
        const cands = [wordObj.ctw_target, wordObj.word].filter(Boolean);
        for (const c of cands) {
          const safe = c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const m = sent.match(new RegExp(`\\b(${safe})\\b`, "i"));
          if (m) return { match: m[1], index: m.index };
        }
        for (const c of cands) {
          if (!c.includes(" ") && !c.includes("-") && c.length >= 4) {
            const stem = /[ey]$/i.test(c) ? c.slice(0, -1) : c;
            const safe = stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const m = sent.match(new RegExp(`\\b(${safe}[a-zA-Z]*)\\b`, "i"));
            if (m) return { match: m[1], index: m.index };
          }
        }
        return { match: wordObj.word, index: -1 };
      };
      const targetInfo = detectTarget(enSentence, w);
      const exactAnswer = targetInfo.match;
      const isGraded = UI.mvStatus === "correct" || UI.mvStatus === "wrong";
      const isBook = STATE.bookmarks.includes(w.id);
      const srsNorm = normalizeSrsEntry(STATE.vocabSrs[w.id]);
      const srsBadge = srsNorm.lv === 0 ? "새 단어" : `Lv.${srsNorm.lv} · ${srsNorm.interval}일 주기`;

      // Highlight Korean target stem inside Korean sentence in MalhaeVoca green (#19A974)
      const renderKoWithGreen = (koText, meaningKo) => {
        const cleanMeanings = (meaningKo || "").split(/[,;()]/).map((s) => s.trim()).filter((s) => s.length >= 2);
        let out = esc(koText);
        let matched = false;
        for (const m of cleanMeanings) {
          const stem = m.replace(/(하다|되다|적인|스러운|한|적|의|을|를|이|가|다)$/, "").trim();
          if (stem.length >= 2 && out.includes(esc(stem))) {
            out = out.replace(esc(stem), `<span class="mv-ko-target">${esc(stem)}</span>`);
            matched = true;
            break;
          }
        }
        return { html: out, matched };
      };
      const koRendered = renderKoWithGreen(koSentence, w.meaning_ko);

      // Safe half-prefix length helper (avoids awkward substrings like "anal")
      const getHalfHintLen = (s) => {
        let len = Math.min(Math.max(2, Math.ceil(s.length / 2)), Math.max(1, s.length - 1));
        if (s.slice(0, len).toLowerCase() === "anal") len = 3;
        return len;
      };

      // Build MalhaeVoca signature live letter slots inside English sentence
      const buildLetterSlotsHtml = (answer, typedRaw, hintLv, status) => {
        const chars = Array.from(answer || "");
        const typed = String(typedRaw || "");
        const showAll = status === "correct" || status === "wrong" || hintLv >= 3;
        const halfLen = getHalfHintLen(answer || "");
        const isOk = status === "correct";
        const isBad = status === "wrong";
        let letterPos = 0;
        const out = [];
        for (let i = 0; i < chars.length; i++) {
          const ch = chars[i];
          if (ch === " ") {
            out.push(`<span class="mv-slot-gap" aria-hidden="true"></span>`);
            continue;
          }
          if (ch === "-") {
            out.push(`<span class="mv-slot-sep">-</span>`);
            continue;
          }
          const idx = letterPos++;
          if (showAll) {
            out.push(`<span class="mv-slot ${isOk ? "is-ok" : isBad ? "is-bad" : "is-hint"}" style="--si:${idx}">${esc(ch)}</span>`);
          } else if (typed.length > 0) {
            if (idx < typed.length) {
              const isPop = idx === typed.length - 1;
              out.push(`<span class="mv-slot is-typed${isPop ? " is-pop" : ""}" style="--si:${idx}">${esc(typed[idx])}</span>`);
            } else {
              const revealed = (hintLv >= 2 && idx < halfLen) || (hintLv >= 1 && idx === 0);
              const isCursor = idx === typed.length;
              out.push(`<span class="mv-slot ${revealed ? "is-hint" : "is-empty"}${isCursor ? " is-cursor" : ""}" style="--si:${idx}">${revealed ? esc(ch) : "&nbsp;"}</span>`);
            }
          } else {
            const revealed = (hintLv >= 2 && idx < halfLen) || (hintLv >= 1 && idx === 0);
            const isCursor = idx === 0;
            out.push(`<span class="mv-slot ${revealed ? "is-hint" : "is-empty"}${isCursor ? " is-cursor" : ""}" style="--si:${idx}">${revealed ? esc(ch) : "&nbsp;"}</span>`);
          }
        }
        // Append extra typed chars if user types past target length
        if (!showAll && typed.length > letterPos) {
          for (let j = letterPos; j < typed.length; j++) {
            out.push(`<span class="mv-slot is-typed is-extra">${esc(typed[j])}</span>`);
          }
        }
        return out.join("");
      };

      const blankCls = UI.mvStatus === "correct" ? "ok" : UI.mvStatus === "wrong" ? "bad" : UI.mvHintLevel >= 1 ? "hinted" : "";
      let enBlankHtml = "";
      const slotSpan = `<span class="mv-letter-slots ${blankCls}" id="mvLiveBlank" title="${isGraded ? "" : "탭해서 다음 힌트 보기"}" aria-label="${exactAnswer.length}글자 빈칸">${buildLetterSlotsHtml(exactAnswer, UI.mvInput, UI.mvHintLevel, UI.mvStatus)}</span>`;
      if (targetInfo.index >= 0) {
        const before = esc(enSentence.slice(0, targetInfo.index));
        const after = esc(enSentence.slice(targetInfo.index + exactAnswer.length));
        enBlankHtml = `${before}${slotSpan}${after}`;
      } else {
        enBlankHtml = `${esc(enSentence)} ${slotSpan}`;
      }

      const showYellowBanner = UI.mvStatus !== "correct" && (UI.mvHintLevel >= 1 || UI.mvStatus === "retry" || UI.mvStatus === "synonym" || UI.mvStatus === "nearmiss" || UI.mvStatus === "wrong");
      const showCoreDetail = UI.mvHintLevel >= 1 || UI.mvStatus === "wrong";
      const pct = Math.round(((sess.idx + (isGraded ? 1 : 0)) / Math.max(1, sess.queue.length)) * 100);
      const maskTargetForHint = (txt) => {
        let s = String(txt || "");
        if (isGraded || !s) return s;
        [exactAnswer, w.word, w.ctw_target].filter((t) => t && t.length >= 3).forEach((tok) => {
          const re = new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[a-z]*\\b`, "gi");
          s = s.replace(re, "이 단어");
        });
        return s;
      };
      const bannerCoreText = maskTargetForHint(w.core_image_ko || w.nuance_ko || w.meaning_ko);

      // Detail drawer panel content after grading
      let detailPanelHtml = "";
      if (isGraded) {
        if (UI.mvDetailTab === "core") {
          detailPanelHtml = `
            <div><strong >${esc(w.word)}</strong> <span style="font-family:var(--font-mono);font-size:0.82rem;color:var(--muted)">${esc(w.ipa)}</span> · <span class="badge teal">${esc(w.pos)}</span></div>
            <div style="font-weight:700;margin:4px 0 6px">${esc(w.meaning_ko)}</div>
            ${w.core_image_ko ? `<div style="margin-bottom:5px"><strong>V-원리 코어:</strong> ${esc(w.core_image_ko)}</div>` : ""}
            ${w.self_interp_ko ? `<div style="color:var(--mv-violet);font-weight:700">· 말하기: ${esc(w.self_interp_ko)}</div>` : ""}
            ${w.tip_ko ? `<div style="font-size:0.83rem;color:var(--muted);margin-top:5px">출제 포인트 · ${esc(w.tip_ko)}</div>` : ""}
          `;
        } else if (UI.mvDetailTab === "acad") {
          detailPanelHtml = `
            <div style="font-family:var(--font-serif);font-size:0.98rem;margin-bottom:4px">${highlightWordsInText(w.example_acad || w.example_en, [w.ctw_target, w.word])}</div>
            <div style="font-size:0.85rem;color:var(--muted)">${esc(w.example_acad_ko || w.example_ko)}</div>
            <div style="margin-top:8px"><button class="btn-secondary btn-sm" id="mvPlayAcad">${svgIcon("sound", 14)} 토플 예문 듣기</button></div>
          `;
        } else if (UI.mvDetailTab === "syn") {
          detailPanelHtml = `
            <div><strong>기출 동의어:</strong> <span style="color:var(--mv-emerald);font-weight:700">${esc((w.synonyms || []).join(" · ") || "—")}</span></div>
            ${w.family?.length ? `<div style="margin-top:5px"><strong>파생어:</strong> ${esc(w.family.join(" · "))}</div>` : ""}
            ${w.collocations?.length ? `<div style="margin-top:5px"><strong>짝꿍 표현:</strong> ${esc(w.collocations.join(" · "))}</div>` : ""}
          `;
        } else {
          detailPanelHtml = `
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              <button class="btn-primary btn-sm" id="mvPlayConv">${svgIcon("sound", 14)} 문장 다시 듣기</button>
              <button class="btn-teal btn-sm" id="mvRecShadow">${svgIcon("mic", 14)} 따라 말하기 (8초)</button>
            </div>
            <div id="mvRecOut" style="margin-top:8px"></div>
          `;
        }
      }

      const lastOut = sess.lastOutcome;
      const enterCls = UI.mvAnimateEnter ? " is-enter" : "";
      UI.mvAnimateEnter = false;
      const cardStatusCls = UI.mvStatus === "correct"
        ? "is-correct"
        : UI.mvStatus === "wrong"
          ? "is-wrong is-shake"
          : (UI.mvStatus === "retry" || UI.mvStatus === "nearmiss" || UI.mvStatus === "synonym")
            ? "is-nudge"
            : "";
      container.innerHTML = `
        <section class="mv-stage">
          <!-- Stage Top Bar (Back · Day · Mode · Single-Line Progress · Restart) -->
          <div class="mv-stage-top">
            <button type="button" class="mv-back-btn" id="mvBackHome" title="홈으로 (진행 자동 저장)" aria-label="홈으로 돌아가기">${svgIcon("arrowLeft", 17)}</button>
            <select class="mv-stage-select" id="mvQuickDaySel" aria-label="Day 선택">
              ${Array.from({ length: 50 }, (_, i) => i + 1).map((d) => `<option value="${d}" ${d === UI.vocabDay ? "selected" : ""}>D${String(d).padStart(2, "0")}</option>`).join("")}
            </select>
            <select class="mv-mode-select" id="mvModeSel" aria-label="학습 모드">
              <option value="malhae" ${UI.vocabMode === "malhae" ? "selected" : ""}>퀴즈</option>
              <option value="speak" ${UI.vocabMode === "speak" ? "selected" : ""}>말하기</option>
              <option value="dialogue" ${UI.vocabMode === "dialogue" ? "selected" : ""}>회화극</option>
              <option value="list" ${UI.vocabMode === "list" ? "selected" : ""}>단어목록</option>
              <option value="ctw" ${UI.vocabMode === "ctw" ? "selected" : ""}>CTW철자</option>
              <option value="flashcard" ${UI.vocabMode === "flashcard" ? "selected" : ""}>카드</option>
              <option value="quiz" ${UI.vocabMode === "quiz" ? "selected" : ""}>4지선다</option>
            </select>
            <div class="mv-prog-wrap">
              <div class="mv-prog-meta">
                <span class="mv-prog-label">${UI.vocabFilter === "quest15" ? `미션 D${UI.activeQuest?.day || STATE.questDay}` : UI.vocabFilter === "mywordbook" ? "내 단어장" : UI.vocabFilter === "day" ? esc(dayTheme || "핵심 어휘") : UI.vocabFilter === "due" ? "자동 복습" : UI.vocabFilter === "bookmarks" ? "북마크" : "오답 복습"}${sess.combo >= 2 ? ` <b class="thv-combo-pill">${svgIcon("flame", 11)} ${sess.combo}</b>` : ""}</span>
                <span class="mv-prog-count">${sess.idx + 1} / ${sess.queue.length}</span>
              </div>
              <div class="mv-prog-track"><div class="mv-prog-fill" style="width:${pct}%"></div></div>
            </div>
            <button type="button" class="mv-restart-mini" id="mvRestartBtn" title="이 세션 처음부터 다시 풀기" aria-label="처음부터 다시 풀기">${svgIcon("rotateCcw", 15)}<span class="lbl-desk">처음부터</span></button>
          </div>

          <!-- Single Centered MalhaeVoca White Card -->
          <div class="mv-card ${cardStatusCls}${enterCls}">
            ${UI.mvStatus === "correct" ? `<div class="mv-correct-badge-wrap" aria-label="정답"><span class="mv-check-pop">${svgIcon("check", 14)}</span><span class="mv-correct-lbl">정답</span></div>` : ""}

            <!-- Upper Korean Prompt Zone -->
            <div class="mv-card-top">
              <div class="mv-card-meta">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                  <span class="mv-level-pill">${esc(w.pos)}</span>
                  <div class="mv-ctx-seg" role="group" aria-label="문맥 전환">
                    <button type="button" class="mv-ctx-opt ${!isAcad ? "active" : ""}" data-mvctx="conv">일상 회화</button>
                    <button type="button" class="mv-ctx-opt ${isAcad ? "active" : ""}" data-mvctx="acad">토플 학술</button>
                  </div>
                </div>
                <div class="mv-card-right-meta">
                  ${srsNorm.lv > 0 ? `<span class="mv-srs-pill">${srsBadge}</span>` : ""}
                  <button type="button" class="mv-heart-btn ${isBook ? "on" : ""}" id="mvHeartBtn" title="${isBook ? "북마크 해제" : "내 단어장 담기"}" aria-label="북마크">${isBook ? svgIcon("bookmarkFill", 16) : svgIcon("bookmark", 16)}<span class="mv-btn-lbl">${isBook ? "담김" : "담기"}</span></button>
                  <button type="button" class="mv-heart-btn" id="mvCardAudioBtn" title="발음 듣기 (Alt+A)" aria-label="발음 듣기">${svgIcon("sound", 16)}<span class="mv-btn-lbl">발음</span></button>
                </div>
              </div>
              ${entry.isRetry ? `<div class="mv-retry-row"><span class="thv-retry-pill">${svgIcon("repeat", 11)} 아까 틀린 단어 재도전</span></div>` : ""}

              ${!koRendered.matched ? `<div class="mv-ko-sub">목표 뜻: <span class="mv-ko-target" style="font-weight:700">${esc(w.meaning_ko)}</span></div>` : ""}
              <div class="mv-ko-prompt">${koRendered.html}</div>
            </div>

            <!-- Soft Warm-Amber Coaching Banner -->
            ${showYellowBanner ? `
              <div class="mv-nuance-banner ${!showCoreDetail ? "is-retry-only" : ""}">
                <div class="mv-nb-row">
                  <span class="mv-nb-ico" aria-hidden="true">${svgIcon(UI.mvStatus === "wrong" ? "alert" : "bulb", 16)}</span>
                  <div class="mv-nb-copy">
                    ${UI.mvFeedback ? `<div class="thv-hint-fb">${esc(UI.mvFeedback)}</div>` : ""}
                    ${showCoreDetail ? `
                      <div class="mv-nb-core">${svgIcon("bulb", 13)} <span>${esc(bannerCoreText)}</span></div>
                      <small>
                        ${esc(w.pos)} · ${exactAnswer.length}글자${w.synonyms?.length ? ` · 유의어 ${esc(w.synonyms.slice(0, 2).join(", "))}` : ""}
                      </small>
                    ` : ""}
                  </div>
                </div>
              </div>
            ` : ""}

            <!-- Lower English Blank Zone -->
            <div class="mv-card-bottom">
              <div class="mv-en-prompt ${isAcad ? "acad" : ""}">${enBlankHtml}</div>

              ${isGraded ? `
                <div class="mv-answer-reveal">
                  ${lastOut ? `
                    <div class="thv-srs-auto ${lastOut.badgeCls}">
                      <span>${esc(lastOut.msg)}</span>
                      <button class="thv-master-btn" id="mvSkipMasterBtn">이미 아는 단어 (마스터)</button>
                    </div>
                  ` : ""}

                  <div class="mv-detail-tabs">
                    <button class="mv-dtab ${UI.mvDetailTab === "core" ? "active" : ""}" data-mdtab="core">핵심 뜻·코어</button>
                    <button class="mv-dtab ${UI.mvDetailTab === "acad" ? "active" : ""}" data-mdtab="acad">토플 예문</button>
                    <button class="mv-dtab ${UI.mvDetailTab === "syn" ? "active" : ""}" data-mdtab="syn">유의어·파생</button>
                    <button class="mv-dtab ${UI.mvDetailTab === "audio" ? "active" : ""}" data-mdtab="audio">${svgIcon("sound", 14)} 듣기·녹음</button>
                  </div>
                  <div class="mv-detail-panel">${detailPanelHtml}</div>
                </div>
              ` : ""}
            </div>
          </div>

          <!-- Fixed Crisp White MalhaeVoca Bottom Action Dock -->
          <div class="mv-dock">
            <button class="mv-dock-side ${!isGraded && UI.mvHintLevel >= 2 ? "is-reveal" : ""}" id="mvHintBtn">
              <span class="mv-dock-ico">${isGraded ? svgIcon("sound", 17) : UI.mvHintLevel === 0 ? svgIcon("bulb", 17) : UI.mvHintLevel === 1 ? svgIcon("sound", 17) : svgIcon("eye", 17)}</span>
              <span>${isGraded ? "다시 듣기" : UI.mvHintLevel === 0 ? "힌트" : UI.mvHintLevel === 1 ? "글자 더 보기" : "정답 보기"}</span>
            </button>

            ${!isGraded ? `
              <div class="mv-input-pill">
                <input type="text" id="mvAnswerInput" autocomplete="off" autocapitalize="none" spellcheck="false"
                  placeholder="영단어 입력" value="${esc(UI.mvInput)}" />
                <button class="mv-submit-arrow" id="mvSubmitBtn" title="확인">↵</button>
              </div>
            ` : `
              <button class="mv-next-pill" id="mvNextBtn">${sess.idx >= sess.queue.length - 1 ? "결과 리포트 보기 →" : "다음 단어 (Enter) →"}</button>
            `}

            <button class="mv-dock-side ${UI.mvListening ? "listening" : ""}" id="mvVoiceBtn">
              <span class="mv-dock-ico"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4M9 21h6"/></svg></span>
              <span>${UI.mvListening ? "듣는 중…" : "음성 모드"}</span>
            </button>
          </div>
          <div class="mv-kbd-hint" aria-hidden="true">
            <span><kbd>Enter</kbd> 제출 · 다음</span>
            <span><kbd>Alt</kbd>+<kbd>H</kbd> 힌트</span>
            <span><kbd>Alt</kbd>+<kbd>A</kbd> 발음 듣기</span>
          </div>
        </section>
      `;

      const goNextWord = () => {
        sess.lastOutcome = null;
        if (sess.idx >= sess.queue.length - 1) {
          sess.finished = true;
          clearSavedMvSession(sessionKey);
          if (UI.vocabFilter === "quest15") {
            const qd = UI.activeQuest?.day || STATE.questDay || 1;
            markQuestMission(qd, "m1", { unitId: `Q-V-${qd}`, skipRender: true, auto: true });
            updateQuestBannerInPlace();
          } else {
            const cleared = autoCheckQuestMission({ category: "vocab" });
            if (!cleared) {
              playSfx("allclear");
              launchConfetti("full");
              showAutoCheckBanner("어휘 세션 완료!", `${sess.totalInitial}단어 학습 · +${sess.xpEarned} XP`, 0);
            }
          }
          resetMvCardState();
          UI.mvDetailTab = "core";
          renderVocabBody(container, words, dayTheme);
          return;
        }
        sess.idx += 1;
        UI.mvIdx = sess.idx;
        UI.mvAnimateEnter = true;
        saveMvSession(sess);
        resetMvCardState();
        UI.mvDetailTab = "core";
        renderVocabBody(container, words, dayTheme);
      };

      const recordWrongAndRetry = (feedbackMsg) => {
        UI.mvStatus = "wrong";
        UI.mvHintLevel = 4;
        UI.mvFeedback = feedbackMsg;
        sess.combo = 0;
        const res = autoRateVocab(w.id, "wrong", 0);
        sess.scheduled[res.bucket] = (sess.scheduled[res.bucket] || 0) + 1;
        if ((entry.retries || 0) < 2) {
          const insertAt = Math.min(sess.idx + 4, sess.queue.length);
          sess.queue.splice(insertAt, 0, { word: w, isRetry: true, retries: (entry.retries || 0) + 1 });
          sess.retryScheduledCount++;
        }
        sess.lastOutcome = res;
        saveMvSession(sess);
        playSfx("wrong");
        AudioEngine.speak(enSentence);
        renderVocabBody(container, words, dayTheme);
      };

      const checkAnswer = (rawVal) => {
        const val = (rawVal || "").trim().toLowerCase();
        if (!val) return;
        UI.mvInput = val;
        const accepted = new Set([exactAnswer.toLowerCase(), (w.word || "").toLowerCase(), (w.ctw_target || "").toLowerCase()]);
        const synSet = new Set((w.synonyms || []).map((s) => s.trim().toLowerCase()));
        if (accepted.has(val)) {
          UI.mvStatus = "correct";
          UI.mvFeedback = "";
          let outcome = "hint";
          if (entry.isRetry) {
            sess.retriesCleared++;
            sess.combo++;
            outcome = "hint";
          } else if (UI.mvHintLevel === 0 && !UI.mvAudioHintUsed && !(UI.mvWrongTries > 0)) {
            sess.firstTryRight++;
            sess.combo++;
            outcome = "perfect";
          } else {
            sess.combo = 0;
            outcome = "hint";
          }
          if (sess.combo > sess.maxCombo) sess.maxCombo = sess.combo;
          const res = autoRateVocab(w.id, outcome, sess.combo);
          recordTodayStat("vocab", 1);
          sess.xpEarned += res.deltaXp;
          sess.scheduled[res.bucket] = (sess.scheduled[res.bucket] || 0) + 1;
          sess.lastOutcome = res;
          saveMvSession(sess);
          playSfx(sess.combo >= 2 ? "combo" : "correct", sess.combo);
          popXpFloat(res.deltaXp, sess.combo >= 2 ? `${sess.combo}콤보!` : (entry.isRetry ? "재도전 돌파!" : "정답!"));
          autoCheckQuestMission({ category: "vocab" });
          AudioEngine.speak(enSentence);
          renderVocabBody(container, words, dayTheme);
        } else if (synSet.has(val)) {
          UI.mvStatus = "synonym";
          UI.mvWrongTries = (UI.mvWrongTries || 0) + 1;
          UI.mvInput = "";
          UI.mvFeedback = `'${val}'도 비슷한 뜻이에요. 이 문맥의 단어는?`;
          playSfx("nearmiss");
          renderVocabBody(container, words, dayTheme);
        } else if (!UI.mvNearMissUsed && exactAnswer.length >= 5 && levenshtein(val, exactAnswer) <= 2) {
          UI.mvStatus = "nearmiss";
          UI.mvNearMissUsed = true;
          UI.mvWrongTries = (UI.mvWrongTries || 0) + 1;
          UI.mvInput = val;
          UI.mvFeedback = "거의 맞았어요! 철자 1–2글자만 확인해 보세요";
          playSfx("nearmiss");
          renderVocabBody(container, words, dayTheme);
        } else {
          // MalhaeVoca-style: NEVER spoil the answer immediately on wrong try!
          UI.mvStatus = "retry";
          UI.mvWrongTries = (UI.mvWrongTries || 0) + 1;
          UI.mvInput = "";
          UI.mvFeedback = "다시 한 번 생각해 볼까요?";
          playSfx("nearmiss");
          renderVocabBody(container, words, dayTheme);
        }
      };

      container.querySelector("#mvBackHome").onclick = () => {
        saveMvSession(sess);
        setTab("dashboard");
      };
      const restartBtn = container.querySelector("#mvRestartBtn");
      if (restartBtn) {
        restartBtn.onclick = () => {
          clearSavedMvSession(sessionKey);
          UI.mvSession = createMvSession(words, sessionKey);
          UI.mvIdx = 0;
          UI.mvAnimateEnter = true;
          resetMvCardState();
          toast("이 세션을 1번째 단어부터 다시 시작합니다.");
          renderVocabBody(container, words, dayTheme);
        };
      }
      const mvModeSel = container.querySelector("#mvModeSel");
      if (mvModeSel) {
        mvModeSel.onchange = (e) => {
          AudioEngine.stop();
          MicRecorder.stop();
          UI.vocabMode = e.target.value;
          UI.mvIdx = 0;
          UI.mvSession = null;
          resetMvCardState();
          UI.fcIndex = 0;
          UI.fcFlipped = false;
          UI.speakIdx = 0;
          UI.ctwVocabIdx = 0;
          UI.quizState = null;
          renderVocab(document.getElementById("appMain"));
        };
      }
      container.querySelector("#mvQuickDaySel").onchange = (e) => {
        UI.vocabDay = parseInt(e.target.value, 10);
        UI.vocabFilter = "day";
        UI.mvIdx = 0;
        UI.mvSession = null;
        resetMvCardState();
        renderVocab(document.getElementById("appMain"));
      };
      container.querySelectorAll("[data-mvctx]").forEach((cb) => {
        cb.onclick = () => {
          const nextCtx = cb.dataset.mvctx;
          if (UI.mvCtx === nextCtx) return;
          UI.mvCtx = nextCtx;
          resetMvCardState();
          renderVocabBody(container, words, dayTheme);
        };
      });
      container.querySelector("#mvHeartBtn").onclick = () => {
        toggleBookmark(w.id);
        renderVocabBody(container, words, dayTheme);
      };
      const cardAudioBtn = container.querySelector("#mvCardAudioBtn");
      if (cardAudioBtn) {
        cardAudioBtn.onclick = () => {
          if (!isGraded) UI.mvAudioHintUsed = true;
          cardAudioBtn.classList.remove("is-speaking");
          void cardAudioBtn.offsetWidth;
          cardAudioBtn.classList.add("is-speaking");
          setTimeout(() => cardAudioBtn.classList.remove("is-speaking"), 700);
          AudioEngine.speak(isGraded ? enSentence : exactAnswer);
          if (!isGraded) toast("목표 단어 발음을 재생했습니다.");
        };
      }
      const advanceHint = () => {
        if (UI.mvHintLevel === 0) {
          UI.mvHintLevel = 1;
          UI.mvFeedback = "";
          renderVocabBody(container, words, dayTheme);
        } else if (UI.mvHintLevel === 1) {
          UI.mvHintLevel = 2;
          UI.mvAudioHintUsed = true;
          UI.mvFeedback = "";
          AudioEngine.speak(exactAnswer);
          renderVocabBody(container, words, dayTheme);
        } else {
          recordWrongAndRetry(`정답: ${exactAnswer}`);
        }
      };
      container.querySelector("#mvHintBtn").onclick = () => {
        if (isGraded) { AudioEngine.speak(enSentence); return; }
        advanceHint();
      };
      const liveBlankEl = container.querySelector("#mvLiveBlank");
      if (liveBlankEl && !isGraded) {
        liveBlankEl.onclick = () => {
          if (UI.mvHintLevel < 2) advanceHint();
          else container.querySelector("#mvAnswerInput")?.focus({ preventScroll: true });
        };
      }
      const hFirst = container.querySelector("#mvHFirst");
      if (hFirst) hFirst.onclick = () => {
        UI.mvHintLevel = Math.max(UI.mvHintLevel, 1);
        renderVocabBody(container, words, dayTheme);
      };
      const hCore = container.querySelector("#mvHCore");
      if (hCore) hCore.onclick = () => {
        UI.mvHintLevel = Math.max(UI.mvHintLevel, 2);
        renderVocabBody(container, words, dayTheme);
      };
      const hAudio = container.querySelector("#mvHAudio");
      if (hAudio) hAudio.onclick = () => {
        UI.mvAudioHintUsed = true;
        AudioEngine.speak(exactAnswer);
        toast("목표 단어 발음을 재생했습니다. (힌트 사용 기록)");
        renderVocabBody(container, words, dayTheme);
      };
      const hHalf = container.querySelector("#mvHHalf");
      if (hHalf) hHalf.onclick = () => {
        UI.mvHintLevel = Math.max(UI.mvHintLevel, 3);
        renderVocabBody(container, words, dayTheme);
      };

      const skipMasterBtn = container.querySelector("#mvSkipMasterBtn");
      if (skipMasterBtn) {
        skipMasterBtn.onclick = () => {
          const res = autoRateVocab(w.id, "skip_master", sess.combo);
          sess.scheduled.master = (sess.scheduled.master || 0) + 1;
          sess.xpEarned += res.deltaXp;
          toast(`'${w.word}' 장기 마스터(Lv.7 · 120일)로 등록했습니다.`);
          goNextWord();
        };
      }

      const inp = container.querySelector("#mvAnswerInput");
      if (inp) {
        inp.focus({ preventScroll: true });
        inp.setSelectionRange(inp.value.length, inp.value.length);
        inp.oninput = (e) => {
          UI.mvInput = e.target.value;
          const live = container.querySelector("#mvLiveBlank");
          if (live) live.innerHTML = buildLetterSlotsHtml(exactAnswer, UI.mvInput, UI.mvHintLevel, UI.mvStatus);
        };
        inp.onkeydown = (e) => {
          if (e.key === "Enter") { e.preventDefault(); checkAnswer(inp.value); }
          else if (e.altKey && (e.key === "h" || e.key === "H")) {
            e.preventDefault();
            advanceHint();
          } else if (e.altKey && (e.key === "a" || e.key === "A")) {
            e.preventDefault();
            UI.mvAudioHintUsed = true;
            AudioEngine.speak(exactAnswer);
          }
        };
        const subBtn = container.querySelector("#mvSubmitBtn");
        if (subBtn) subBtn.onclick = () => checkAnswer(inp.value);
      }

      const nextBtn = container.querySelector("#mvNextBtn");
      if (nextBtn) {
        nextBtn.onclick = () => goNextWord();
        nextBtn.onkeydown = (e) => {
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goNextWord(); }
        };
        nextBtn.focus({ preventScroll: true });
      }

      // Voice Recognition Mode (with graceful TTS fallback & multi-alternative matching)
      container.querySelector("#mvVoiceBtn").onclick = () => {
        if (isGraded) {
          AudioEngine.speak(enSentence);
          toast("채점 완료된 단어입니다. 원어민 발음을 재생합니다.");
          return;
        }
        if (UI.mvListening) {
          stopVoiceRecognition();
          renderVocabBody(container, words, dayTheme);
          return;
        }
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) {
          AudioEngine.speak(enSentence);
          toast("이 브라우저는 음성 인식을 지원하지 않아 원어민 발음을 재생합니다.");
          return;
        }
        AudioEngine.stop();
        try {
          const rec = new SR();
          rec.lang = "en-US";
          rec.interimResults = false;
          rec.maxAlternatives = 3;
          UI._activeRec = rec;
          UI.mvListening = true;
          renderVocabBody(container, words, dayTheme);
          rec.onresult = (ev) => {
            if (UI._activeRec !== rec) return;
            UI._activeRec = null;
            UI.mvListening = false;
            const resList = ev.results && ev.results[0];
            const alts = [];
            if (resList) {
              for (let ai = 0; ai < resList.length; ai++) {
                const raw = (resList[ai] && resList[ai].transcript) || "";
                const cleaned = raw.trim().toLowerCase().replace(/[^a-z\s-]/g, "").trim();
                if (cleaned) alts.push(cleaned);
              }
            }
            const accepted = new Set([exactAnswer.toLowerCase(), (w.word || "").toLowerCase(), (w.ctw_target || "").toLowerCase()].filter(Boolean));
            const synSet = new Set((w.synonyms || []).map((s) => String(s).trim().toLowerCase()));
            let picked = "";
            for (const alt of alts) {
              const tokens = alt.split(/\s+/);
              const exactHit = accepted.has(alt) ? alt : tokens.find((t) => accepted.has(t));
              if (exactHit) { picked = exactHit; break; }
            }
            if (!picked) {
              for (const alt of alts) {
                const tokens = alt.split(/\s+/);
                const synHit = synSet.has(alt) ? alt : tokens.find((t) => synSet.has(t));
                if (synHit) { picked = synHit; break; }
              }
            }
            if (!picked && exactAnswer.length >= 5) {
              for (const alt of alts) {
                const tokens = alt.split(/\s+/);
                const nearHit = tokens.find((t) => levenshtein(t, exactAnswer) <= 2);
                if (nearHit) { picked = nearHit; break; }
              }
            }
            if (!picked) picked = alts[0] || "";
            if (!picked) {
              toast("음성이 인식되지 않았습니다. 다시 눌러 말해 주세요.");
              renderVocabBody(container, words, dayTheme);
              return;
            }
            toast(`음성 인식: "${picked}"`);
            checkAnswer(picked);
          };
          rec.onerror = (ev) => {
            if (UI._activeRec !== rec) return;
            UI._activeRec = null;
            UI.mvListening = false;
            const code = (ev && ev.error) || "";
            if (code !== "aborted") {
              if (code === "not-allowed" || code === "service-not-allowed") {
                toast("마이크/음성 인식 권한이 필요합니다. 브라우저 설정에서 허용해 주세요.");
              } else if (code === "no-speech") {
                toast("목소리가 들리지 않았습니다. 마이크에 가까이 대고 다시 말해 주세요.");
              } else if (code === "network") {
                toast("음성 인식 서버 연결이 원활하지 않습니다. 네트워크 확인 후 다시 시도해 주세요.");
              } else {
                toast("음성이 인식되지 않았습니다. 다시 눌러 말해 주세요.");
              }
            }
            renderVocabBody(container, words, dayTheme);
          };
          rec.onend = () => {
            if (UI._activeRec === rec) {
              UI._activeRec = null;
              UI.mvListening = false;
              renderVocabBody(container, words, dayTheme);
            }
          };
          rec.start();
        } catch (err) {
          UI._activeRec = null;
          UI.mvListening = false;
          AudioEngine.speak(enSentence);
        }
      };

      // Post-answer detail tabs & SRS buttons
      container.querySelectorAll("[data-mdtab]").forEach((b) => {
        b.onclick = () => { UI.mvDetailTab = b.dataset.mdtab; renderVocabBody(container, words, dayTheme); };
      });
      container.querySelectorAll("[data-mv-srs]").forEach((b) => {
        b.onclick = () => goNextWord(parseInt(b.dataset.mvSrs, 10));
      });
      const pAcad = container.querySelector("#mvPlayAcad");
      if (pAcad) pAcad.onclick = () => AudioEngine.speak(w.example_acad || w.example_en);
      const pConv = container.querySelector("#mvPlayConv");
      if (pConv) pConv.onclick = () => AudioEngine.speak(enSentence);
      const recSh = container.querySelector("#mvRecShadow");
      if (recSh) {
        recSh.onclick = () => {
          const out = container.querySelector("#mvRecOut");
          out.innerHTML = `<small style="color:var(--mv-violet)">${svgIcon("sound", 14)} 듣고 비프음 뒤 따라 말하세요…</small>`;
          AudioEngine.speak(enSentence, {
            onend: () => {
              AudioEngine.beep();
              MicRecorder.start(8, (sec) => {
                out.innerHTML = `<span class="rec-dot"></span> <small>녹음 중 (${sec}초)…</small> <button class="btn-danger btn-sm" id="mvStopRec">완료</button>`;
                const sb = container.querySelector("#mvStopRec");
                if (sb) sb.onclick = () => MicRecorder.stop();
              }, (url) => {
                out.innerHTML = `<audio controls src="${url}" style="width:100%;height:36px"></audio>`;
              }, (msg) => {
                out.innerHTML = `<small style="color:var(--danger)">${esc(msg)}</small>`;
              });
            },
          });
        };
      }
      return;
    }

    // MODE: SPEAK-TO-LEARN (Authentic MalhaeVoca malhaevoca_7.jpg Big Purple Mic Card!)
    if (UI.vocabMode === "speak") {
      if (UI.speakIdx >= words.length) UI.speakIdx = 0;
      const w = words[UI.speakIdx];
      const convText = w.example_conv || w.example_en;
      const maskedConv = UI.speakBlankMode
        ? esc(convText).replace(new RegExp(w.word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\w*", "gi"), `<span class="mv-blank-box">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span>`)
        : highlightWordsInText(convText, [w.word]);

      container.innerHTML = `
        <div class="mv-speak-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:14px">
            <span class="mv-level-pill">Day ${String(w.day).padStart(2, "0")} · ${UI.speakIdx + 1} / ${words.length}</span>
            <div style="display:flex;gap:6px">
              <button class="btn-ghost btn-sm" id="spPrev">← 이전</button>
              <button class="btn-ghost btn-sm" id="spNext">다음 →</button>
            </div>
          </div>

          <!-- Korean Prompt (Top) -->
          <div class="mv-ko-sub">${esc(w.word)} (${esc(w.pos)}) · ${esc(w.meaning_ko)}</div>
          <div class="mv-ko-prompt">${esc(w.example_conv_ko || w.meaning_ko)}</div>

          <!-- Soft Lime-Green Coaching Box (exact malhaevoca_7.jpg!) -->
          <div class="mv-coach-box">
            <div><strong>V-원리 코어:</strong> ${esc(w.core_image_ko || w.nuance_ko || "")}</div>
            ${w.self_interp_ko ? `<div style="margin-top:4px">· 셀프 통역 팁: ${esc(w.self_interp_ko)}</div>` : ""}
          </div>

          <!-- Target English Sentence -->
          <div class="mv-en-prompt">${maskedConv}</div>
          ${!UI.speakBlankMode && w.example_conv_chunks ? `<div style="font-size:0.84rem;color:var(--mv-green);font-family:var(--font-mono);margin-top:6px">리듬 · ${esc(w.example_conv_chunks)}</div>` : ""}

          <div id="spRecStatus" style="font-size:0.85rem;color:var(--mv-violet);font-weight:700;margin-top:12px;text-align:center"></div>
          <div id="spAudioOut" style="margin-top:6px"></div>

          <!-- Iconic MalhaeVoca Big Glowing Purple Mic Dock (malhaevoca_7.jpg!) -->
          <div class="mv-mic-dock">
            <button class="mv-dock-side" id="spBlankTog">
              <span class="mv-dock-ico">?</span>
              <span>${UI.speakBlankMode ? "문장 보기" : "단어 가리기"}</span>
            </button>

            <button class="mv-mic-btn" id="spListenRec" title="원어민 듣고 따라 말하기 (10초 녹음)" aria-label="따라 말하기 녹음">
              <svg viewBox="0 0 24 24" width="30" height="30" fill="none"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M9 21h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
            </button>

            <button class="mv-dock-side" id="spListenOnly">
              <span class="mv-dock-ico">${svgIcon("sound", 16)}</span>
              <span>원어민 듣기</span>
            </button>
          </div>

          <div class="mv-srs-strip" style="margin-top:18px">
            <button class="mv-srs-btn again" data-sp-rate="0">다시 (10분)</button>
            <button class="mv-srs-btn" data-sp-rate="1">어려움 (1일)</button>
            <button class="mv-srs-btn good" data-sp-rate="2">입에 붙음 (3일)</button>
            <button class="mv-srs-btn easy" data-sp-rate="3">완벽 (7일+)</button>
          </div>
        </div>
      `;

      container.querySelector("#spBlankTog").onclick = () => { UI.speakBlankMode = !UI.speakBlankMode; renderVocabBody(container, words, dayTheme); };
      container.querySelector("#spPrev").onclick = () => { UI.speakIdx = (UI.speakIdx - 1 + words.length) % words.length; renderVocabBody(container, words, dayTheme); };
      container.querySelector("#spNext").onclick = () => { UI.speakIdx = (UI.speakIdx + 1) % words.length; renderVocabBody(container, words, dayTheme); };
      container.querySelector("#spListenOnly").onclick = () => AudioEngine.speak(convText);
      container.querySelector("#spListenRec").onclick = () => {
        const st = container.querySelector("#spRecStatus");
        const out = container.querySelector("#spAudioOut");
        const micBtn = container.querySelector("#spListenRec");
        if (MicRecorder.isRecording()) {
          MicRecorder.stop();
          return;
        }
        st.innerHTML = `${svgIcon("sound", 14)} 원어민 발음 재생 중… 비프음 뒤 10초간 따라 말하세요`;
        AudioEngine.speak(convText, {
          onend: () => {
            AudioEngine.beep(880, 200);
            setTimeout(() => {
              if (micBtn) micBtn.classList.add("recording");
              MicRecorder.start(10, (sec) => {
                st.innerHTML = `<span class="rec-dot"></span> 녹음 중 (${sec}초) <button class="btn-danger btn-sm" id="stopSpV" style="margin-left:8px">완료</button>`;
                const sb = container.querySelector("#stopSpV");
                if (sb) sb.onclick = () => MicRecorder.stop();
              }, (url) => {
                if (micBtn) micBtn.classList.remove("recording");
                st.innerHTML = `${svgIcon("check", 14)} 녹음 완료 · 원어민 음성과 비교해 보세요`;
                out.innerHTML = `<audio controls src="${url}" style="width:100%;height:38px"></audio>`;
              }, (msg) => {
                if (micBtn) micBtn.classList.remove("recording");
                st.innerHTML = `<span style="color:var(--danger)">${esc(msg)}</span>`;
              });
            }, 220);
          },
        });
      };
      container.querySelectorAll("[data-sp-rate]").forEach((b) => {
        b.onclick = () => {
          rateVocab(w.id, parseInt(b.dataset.spRate, 10));
          UI.speakIdx = (UI.speakIdx + 1) % words.length;
          renderVocabBody(container, words, dayTheme);
        };
      });
      return;
    }

    // MODE 1: LIST & COVER (v2 Dual-Context!)
    if (UI.vocabMode === "list") {
      container.innerHTML = `
        <div class="card" style="padding:14px 16px">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
            <strong>${UI.vocabFilter === "day" ? `Day ${String(UI.vocabDay).padStart(2, "0")} · ${esc(dayTheme)}` : `선택된 단어 ${words.length}개`}</strong>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button class="btn-sm ${UI.coverEn ? "btn-primary" : "btn-secondary"}" id="togCoverEn">영어 가리기</button>
              <button class="btn-sm ${UI.coverKo ? "btn-primary" : "btn-secondary"}" id="togCoverKo">뜻 가리기</button>
              <button class="btn-sm ${UI.showEx ? "btn-teal" : "btn-secondary"}" id="togEx">2중 예문 보기</button>
              <button class="btn-sm btn-secondary" id="markAllDayBtn">현재 목록 전체 외움</button>
            </div>
          </div>
          <div>
            ${words.map((w, idx) => {
              const isBook = STATE.bookmarks.includes(w.id);
              const isMastered = STATE.vocabSrs[w.id]?.status === "mastered";
              const mask = w.ctw_prefix + "_".repeat(Math.max(1, w.ctw_target.length - w.ctw_prefix.length));
              const convEx = w.example_conv || w.example_en;
              const acadEx = w.example_acad || w.example_en;
              const hlTargets = [w.ctw_target, w.word];
              return `
                <div class="vocab-row">
                  <div class="vocab-left">
                    <div class="${UI.coverEn ? "blurred" : ""}" onclick="this.classList.toggle('revealed')">
                      <div style="font-size:var(--t-micro);color:var(--muted);margin-bottom:2px">
                        <span>${String(idx + 1).padStart(2, "0")}</span>
                        <span style="color:var(--teal);font-weight:700;margin-left:6px">${esc(w.pos)}</span>
                      </div>
                      <div class="vocab-word">${esc(w.word)}</div>
                    </div>
                    <div class="vocab-ipa" style="margin-top:2px">${esc(w.ipa)}</div>
                    <div class="vocab-ctw" style="margin-top:6px"><span style="color:var(--muted);font-weight:500">CTW</span> ${esc(mask)}</div>
                    ${w.collocations?.length ? `<div style="font-size:var(--t-caption);color:var(--muted);margin-top:8px;line-height:1.55"><div style="font-size:var(--t-micro);font-weight:700;margin-bottom:2px">짝꿍 표현</div>${w.collocations.map((c) => `<div>${esc(c)}</div>`).join("")}</div>` : ""}
                  </div>
                  <div class="${UI.coverKo ? "blurred" : ""}" onclick="this.classList.toggle('revealed')">
                    <div style="display:flex;flex-wrap:wrap;align-items:baseline;gap:10px">
                      <span class="vocab-meaning">${esc(w.meaning_ko)}</span>
                      ${w.synonyms?.length ? `<span style="font-size:var(--t-caption);color:var(--teal);font-weight:600;letter-spacing:0">유의어 · ${esc(w.synonyms.join(" · "))}</span>` : ""}
                    </div>
                    ${w.core_image_ko ? `
                      <div class="vocab-core-note">
                        <div><strong style="color:var(--navy);margin-right:6px">코어 이미지</strong>${esc(w.core_image_ko)}</div>
                        ${w.meaning_shift_ko ? `<div style="font-size:var(--t-caption);color:var(--muted);margin-top:3px">↳ ${esc(w.meaning_shift_ko)}</div>` : ""}
                      </div>
                    ` : (w.nuance_ko ? `<div style="font-size:var(--t-label);color:var(--muted);margin:6px 0">· ${esc(w.nuance_ko)}</div>` : "")}
                    ${UI.showEx ? `
                      <div class="vocab-grid-lines">
                        <div class="vocab-lbl teal">회화</div>
                        <div>
                          <div class="vocab-en-conv">${highlightWordsInText(convEx, hlTargets)}</div>
                          <div class="vocab-ex-ko">${esc(w.example_conv_ko || "")}</div>
                          ${w.self_interp_ko ? `<div style="font-size:var(--t-caption);margin-top:4px"><strong style="color:var(--amber);margin-right:5px">셀프 통역</strong>${esc(w.self_interp_ko)}</div>` : ""}
                          ${w.example_conv_chunks ? `<div class="vocab-rhythm">리듬 · ${esc(w.example_conv_chunks)}</div>` : ""}
                        </div>
                        <div class="vocab-lbl navy">토플</div>
                        <div>
                          <div class="vocab-en-acad">${highlightWordsInText(acadEx, hlTargets)}</div>
                          <div class="vocab-ex-ko">${esc(w.example_acad_ko || w.example_ko)}</div>
                        </div>
                        <div class="vocab-lbl muted">참고</div>
                        <div style="font-size:var(--t-caption);color:var(--muted);line-height:1.7">
                          ${w.family?.length ? `<div>파생 · ${esc(w.family.join(" · "))}</div>` : ""}
                          ${w.tip_ko ? `<div style="color:var(--amber)">· ${esc(w.tip_ko)}</div>` : ""}
                        </div>
                      </div>
                    ` : `<div style="font-size:var(--t-caption);color:var(--muted);margin-top:6px">파생 · ${esc(w.family.join(" · "))}</div>`}
                  </div>
                  <div class="vocab-actions">
                    <button class="btn-secondary btn-sm" data-say="${esc(w.word)}" title="단어 발음">발음</button>
                    <button class="btn-teal btn-sm" data-say="${esc(convEx)}" title="회화 예문 듣기">회화</button>
                    <button class="btn-ghost btn-sm" data-say="${esc(acadEx)}" title="토플 예문 듣기">토플</button>
                    <button class="btn-sm ${isBook ? "btn-amber" : "btn-ghost"}" data-bm="${w.id}" title="북마크">${isBook ? `${svgIcon("heartFill", 13)} 저장` : `${svgIcon("heart", 13)} 저장`}</button>
                    <button class="btn-sm ${isMastered ? "btn-primary" : "btn-secondary"}" data-mst="${w.id}">${isMastered ? `${svgIcon("check", 13)} 외움` : "외움"}</button>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        </div>
      `;
      container.querySelector("#togCoverEn").onclick = () => { UI.coverEn = !UI.coverEn; renderVocabBody(container, words, dayTheme); };
      container.querySelector("#togCoverKo").onclick = () => { UI.coverKo = !UI.coverKo; renderVocabBody(container, words, dayTheme); };
      container.querySelector("#togEx").onclick = () => { UI.showEx = !UI.showEx; renderVocabBody(container, words, dayTheme); };
      container.querySelector("#markAllDayBtn").onclick = () => {
        words.forEach((w) => rateVocab(w.id, 2));
        toast(`${words.length}개 단어를 마스터 처리했습니다.`);
        renderVocabBody(container, words, dayTheme);
      };
      container.querySelectorAll("[data-say]").forEach((b) => { b.onclick = () => AudioEngine.speak(b.dataset.say); });
      container.querySelectorAll("[data-bm]").forEach((b) => {
        b.onclick = () => { toggleBookmark(b.dataset.bm); renderVocabBody(container, words, dayTheme); };
      });
      container.querySelectorAll("[data-mst]").forEach((b) => {
        b.onclick = () => { rateVocab(b.dataset.mst, 2); renderVocabBody(container, words, dayTheme); };
      });
      return;
    }

    // MODE 2: SRS FLASHCARD (Word Front OR Conversational Context Front!)
    if (UI.vocabMode === "flashcard") {
      if (UI.fcIndex >= words.length) UI.fcIndex = 0;
      const w = words[UI.fcIndex];
      const convFront = w.example_conv || w.example_en;
      container.innerHTML = `
        <div class="flashcard-wrap">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-size:var(--t-caption);color:var(--muted);flex-wrap:wrap;gap:6px">
            <span>카드 ${UI.fcIndex + 1} / ${words.length} (Day ${w.day})</span>
            <div style="display:flex;gap:6px">
              <button class="btn-sm ${UI.fcContextFront ? "btn-teal" : "btn-secondary"}" id="fcCtxTog">${UI.fcContextFront ? "앞면: 예문 문맥" : "앞면: 표제어"}</button>
              <button class="btn-ghost btn-sm" id="fcSpeakBtn">${svgIcon("sound", 14)} 듣기</button>
            </div>
          </div>
          <div class="flashcard" id="fcCard">
            <span class="badge teal" style="margin-bottom:10px">${esc(w.pos)}</span>
            ${UI.fcContextFront && !UI.fcFlipped ? `
              <div style="font-size:1.25rem;font-weight:700;color:var(--navy);line-height:1.5">${highlightWordsInText(convFront, [w.word])}</div>
              <div style="font-size:var(--t-caption);color:var(--muted);margin-top:8px">이 회화 예문 속에서 강조된 단어의 정확한 뜻과 뉘앙스는?</div>
            ` : `
              <div class="fc-word">${esc(w.word)}</div>
              <div class="fc-ipa">${esc(w.ipa)}</div>
            `}
            ${UI.fcFlipped ? `
              <div class="fc-back">
                <div style="font-size:var(--t-title-sm);font-weight:700;color:var(--navy);margin-bottom:4px">${esc(w.meaning_ko)}</div>
                ${w.core_image_ko ? `<div style="font-size:var(--t-caption);padding:6px 9px;background:var(--surface-alt);border-left:3px solid var(--navy);border-radius:0 6px 6px 0;margin-bottom:6px"><strong>V-원리:</strong> ${esc(w.core_image_ko)}${w.meaning_shift_ko ? `<br><small style="color:var(--muted)">확장: ${esc(w.meaning_shift_ko)}</small>` : ""}</div>` : (w.nuance_ko ? `<div style="font-size:var(--t-caption);color:var(--navy);margin-bottom:6px">· ${esc(w.nuance_ko)}</div>` : "")}
                ${w.self_interp_ko ? `<div style="font-size:var(--t-caption);color:var(--amber);margin-bottom:6px"><strong>셀프 통역:</strong> ${esc(w.self_interp_ko)}</div>` : ""}
                <div style="font-size:var(--t-caption);color:var(--teal);margin-bottom:8px">유의어: ${esc(w.synonyms.join(", "))} | 짝꿍: ${esc((w.collocations || []).join(" / "))}</div>
                <div style="padding:10px 12px;background:var(--teal-soft);border-radius:8px;margin-bottom:10px">
                  <div class="vocab-en-conv">회화: ${highlightWordsInText(convFront, [w.ctw_target, w.word])}</div>
                  <div class="vocab-ex-ko">${esc(w.example_conv_ko || "")}</div>
                </div>
                <div class="vocab-en-acad" style="margin-bottom:3px">학술: ${highlightWordsInText(w.example_acad || w.example_en, [w.ctw_target, w.word])}</div>
                <div class="vocab-ex-ko" style="margin-bottom:8px">${esc(w.example_acad_ko || w.example_ko)}</div>
                <div style="font-size:var(--t-caption);color:var(--amber)">팁: ${esc(w.tip_ko)}</div>
              </div>
            ` : `<p style="color:var(--muted);margin-top:22px;font-size:var(--t-caption)">카드를 탭하면 뉘앙스와 2중 예문이 표시됩니다</p>`}
          </div>
          ${UI.fcFlipped ? `
            <div class="srs-btns">
              <button class="btn-danger" data-rate="0">다시 (10분)</button>
              <button class="btn-amber" data-rate="1">어려움 (1일)</button>
              <button class="btn-teal" data-rate="2">보통 (3일)</button>
              <button class="btn-primary" data-rate="3">쉬움 (7일+)</button>
            </div>
          ` : `
            <div style="margin-top:12px;display:flex;gap:8px;justify-content:center">
              <button class="btn-secondary" id="fcPrev">← 이전</button>
              <button class="btn-primary" id="fcFlip">정답 보기</button>
              <button class="btn-secondary" id="fcNext">다음 →</button>
            </div>
          `}
        </div>
      `;
      container.querySelector("#fcCtxTog").onclick = (e) => { e.stopPropagation(); UI.fcContextFront = !UI.fcContextFront; renderVocabBody(container, words, dayTheme); };
      container.querySelector("#fcSpeakBtn").onclick = (e) => { e.stopPropagation(); AudioEngine.speak(UI.fcContextFront ? convFront : w.word); };
      container.querySelector("#fcCard").onclick = () => {
        UI.fcFlipped = !UI.fcFlipped;
        if (UI.fcFlipped) AudioEngine.speak(convFront);
        renderVocabBody(container, words, dayTheme);
      };
      if (UI.fcFlipped) {
        container.querySelectorAll("[data-rate]").forEach((b) => {
          b.onclick = () => {
            rateVocab(w.id, parseInt(b.dataset.rate, 10));
            UI.fcIndex = (UI.fcIndex + 1) % words.length;
            UI.fcFlipped = false;
            renderVocabBody(container, words, dayTheme);
          };
        });
      } else {
        container.querySelector("#fcPrev").onclick = () => { UI.fcIndex = (UI.fcIndex - 1 + words.length) % words.length; renderVocabBody(container, words, dayTheme); };
        container.querySelector("#fcNext").onclick = () => { UI.fcIndex = (UI.fcIndex + 1) % words.length; renderVocabBody(container, words, dayTheme); };
        container.querySelector("#fcFlip").onclick = () => { UI.fcFlipped = true; AudioEngine.speak(convFront); renderVocabBody(container, words, dayTheme); };
      }
      return;
    }

    // MODE 3: COMPLETE THE WORDS SPELLING DRILL (uses example_acad!)
    if (UI.vocabMode === "ctw") {
      if (UI.ctwVocabIdx >= words.length) UI.ctwVocabIdx = 0;
      const w = words[UI.ctwVocabIdx];
      const exAcad = w.example_acad || w.example_en;
      const exAcadKo = w.example_acad_ko || w.example_ko;
      const missing = w.ctw_target.slice(w.ctw_prefix.length);
      const regex = new RegExp(w.ctw_target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      const slotHtml = `<span class="ctw-slot" id="vCtwSlot"><span class="ctw-prefix">${esc(w.ctw_prefix)}</span><input type="text" class="ctw-input" id="vCtwInp" style="width:${Math.max(4, missing.length + 1)}ch" autocomplete="off" autocapitalize="off" spellcheck="false" /></span>`;
      const sentenceHtml = esc(exAcad).replace(regex, slotHtml);

      container.innerHTML = `
        <div class="card" style="max-width:740px;margin:0 auto">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
            <span class="badge amber">Complete the Words 실전 스펠링 드릴 (${UI.ctwVocabIdx + 1} / ${words.length})</span>
            <button class="btn-ghost btn-sm" id="ctwSayBtn">${svgIcon("sound", 14)} 문장 듣기</button>
          </div>
          <div class="ctw-passage" style="margin:14px 0">${sentenceHtml}</div>
          <div style="font-size:var(--t-label);color:var(--muted);margin-bottom:14px">
            뜻 힌트: <strong>${esc(w.meaning_ko)}</strong> (${esc(w.pos)}) · 남은 글자 수: ${missing.length}자
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn-primary" id="ctwCheckBtn">정답 확인 (Enter)</button>
            <button class="btn-secondary" id="ctwHintBtn">1글자 힌트</button>
            <button class="btn-teal" id="ctwNextBtn">다음 단어 →</button>
          </div>
          <div id="ctwFeedback" style="margin-top:12px"></div>
        </div>
      `;

      const inp = container.querySelector("#vCtwInp");
      const slot = container.querySelector("#vCtwSlot");
      const fb = container.querySelector("#ctwFeedback");
      if (inp) inp.focus();

      const check = () => {
        const val = (inp.value || "").trim().toLowerCase();
        const ok = val === missing.toLowerCase() || val === w.ctw_target.toLowerCase();
        slot.classList.remove("correct", "wrong");
        slot.classList.add(ok ? "correct" : "wrong");
        if (ok) {
          rateVocab(w.id, 2);
          fb.innerHTML = `<div class="callout teal"><strong>${svgIcon("check", 14)} 정확합니다 (${esc(w.ctw_target)})</strong><br>${esc(exAcadKo)}<br><small>회화 예문: ${esc(w.example_conv || "")}</small></div>`;
        } else {
          if (!STATE.vocabMistakes.includes(w.id)) { STATE.vocabMistakes.push(w.id); saveState(); }
          fb.innerHTML = `<div class="callout amber"><strong>${svgIcon("x", 14)} 정답: ${esc(w.ctw_target)}</strong> (입력해야 할 부분: <code>${esc(missing)}</code>)<br>${esc(exAcadKo)}</div>`;
        }
      };

      container.querySelector("#ctwCheckBtn").onclick = check;
      if (inp) inp.onkeydown = (e) => { if (e.key === "Enter") check(); };
      container.querySelector("#ctwHintBtn").onclick = () => {
        const cur = inp.value || "";
        inp.value = missing.slice(0, Math.min(missing.length, cur.length + 1));
        inp.focus();
      };
      container.querySelector("#ctwSayBtn").onclick = () => AudioEngine.speak(exAcad);
      container.querySelector("#ctwNextBtn").onclick = () => {
        UI.ctwVocabIdx = (UI.ctwVocabIdx + 1) % words.length;
        renderVocabBody(container, words, dayTheme);
      };
      return;
    }

    // MODE 4: 4-CHOICE SPEED QUIZ
    if (!UI.quizState) {
      const pool = words.slice().sort(() => Math.random() - 0.5).slice(0, Math.min(15, words.length));
      const allMeanings = DATA.vocab.map((x) => x.meaning_ko);
      UI.quizState = {
        idx: 0,
        score: 0,
        items: pool.map((w) => {
          const distractors = [];
          while (distractors.length < 3) {
            const pick = allMeanings[Math.floor(Math.random() * allMeanings.length)];
            if (pick !== w.meaning_ko && !distractors.includes(pick)) distractors.push(pick);
          }
          const opts = [w.meaning_ko, ...distractors].sort(() => Math.random() - 0.5);
          return { word: w, opts, ans: opts.indexOf(w.meaning_ko) };
        }),
      };
    }

    const qs = UI.quizState;
    if (qs.idx >= qs.items.length) {
      const pct = Math.round((qs.score / qs.items.length) * 100);
      container.innerHTML = `
        <div class="card" style="max-width:560px;margin:0 auto;text-align:center">
          <h3>퀴즈 완료</h3>
          <div style="font-size:2.25rem;font-weight:700;color:var(--teal);margin:10px 0">${qs.score} / ${qs.items.length} (${pct}%)</div>
          <p style="color:var(--muted)">틀린 단어는 자동으로 오답노트에 저장되었습니다.</p>
          <button class="btn-primary" id="quizRetry">새 퀴즈 다시 풀기</button>
        </div>
      `;
      container.querySelector("#quizRetry").onclick = () => { UI.quizState = null; renderVocabBody(container, words, dayTheme); };
      return;
    }

    const cur = qs.items[qs.idx];
    container.innerHTML = `
      <div class="card" style="max-width:620px;margin:0 auto">
        <div style="display:flex;justify-content:space-between;font-size:var(--t-caption);color:var(--muted);margin-bottom:10px">
          <span>문제 ${qs.idx + 1} / ${qs.items.length}</span>
          <span>현재 점수: ${qs.score}</span>
        </div>
        <div style="text-align:center;margin:14px 0 20px">
          <div style="font-size:1.75rem;font-weight:700;color:var(--navy)">${esc(cur.word.word)}</div>
          <div style="font-size:var(--t-label);color:var(--muted)">${esc(cur.word.ipa)} · ${esc(cur.word.pos)}</div>
        </div>
        ${cur.opts.map((o, i) => `<button class="mcq-opt" data-qo="${i}"><strong>(${OPT_LABELS[i]})</strong><span>${esc(o)}</span></button>`).join("")}
      </div>
    `;
    container.querySelectorAll("[data-qo]").forEach((b) => {
      b.onclick = () => {
        const pick = parseInt(b.dataset.qo, 10);
        const ok = pick === cur.ans;
        if (ok) { qs.score++; rateVocab(cur.word.id, 2); }
        else { if (!STATE.vocabMistakes.includes(cur.word.id)) { STATE.vocabMistakes.push(cur.word.id); saveState(); } }
        container.querySelectorAll("[data-qo]").forEach((btn, idx) => {
          btn.disabled = true;
          if (idx === cur.ans) btn.classList.add("correct");
          else if (idx === pick) btn.classList.add("wrong");
        });
        setTimeout(() => { qs.idx++; renderVocabBody(container, words, dayTheme); }, 650);
      };
    });
  }

  // ==========================================================================
  // 4. READING LAB (CTW / Daily Life / Academic Passage)
  // ==========================================================================
  function renderReading(el) {
    const rd = DATA.reading;
    el.innerHTML = `
      ${heroBannerHtml(
        "PART 1 · READING LAB",
        "Reading Lab — 2026-2027 토플 3대 유형 실전 훈련",
        rd.section_intro.time_budget,
        "assets/img/part_reading.jpg"
      )}
      <div class="subtabs lab-subtabs-4">
        <button class="subtab ${UI.readingSub === "ctw" ? "active" : ""}" data-rsub="ctw"><span class="lbl-desk">Complete the Words (${rd.complete_the_words.length}세트)</span><span class="lbl-mob">CTW 빈칸</span></button>
        <button class="subtab ${UI.readingSub === "daily" ? "active" : ""}" data-rsub="daily"><span class="lbl-desk">Read in Daily Life (${rd.daily_life.length}세트)</span><span class="lbl-mob">일상 독해</span></button>
        <button class="subtab ${UI.readingSub === "academic" ? "active" : ""}" data-rsub="academic"><span class="lbl-desk">Academic Passage (${rd.academic_passages.length}세트)</span><span class="lbl-mob">학술 지문</span></button>
        <button class="subtab ${UI.readingSub === "strategy" ? "active" : ""}" data-rsub="strategy"><span class="lbl-desk">공략 전략 · 도해</span><span class="lbl-mob">공략·도해</span></button>
      </div>
      <div id="readingBody"></div>
    `;

    el.querySelectorAll("[data-rsub]").forEach((b) => {
      b.onclick = () => { UI.readingSub = b.dataset.rsub; renderReading(el); };
    });

    const body = el.querySelector("#readingBody");
    if (UI.readingSub === "strategy") {
      const tg = rd.section_intro.task_guides;
      body.innerHTML = `
        ${diagramCardHtml(DIAGRAMS[4].src, DIAGRAMS[4].title, "Part 1 Reading")}
        <div class="card">
          <h3 class="card-title">Reading 핵심 공략 원칙</h3>
          ${rd.section_intro.core_strategies.map((s) => `<div class="callout teal"><div class="callout-head">${esc(s.title)}</div>${esc(s.detail)}</div>`).join("")}
        </div>
        ${["ctw", "daily", "academic"].map((k) => `
          <div class="card">
            <h3 class="card-title">${esc(tg[k].title)}</h3>
            ${tg[k].principles.map((p) => `<div class="callout"><div class="callout-head">${esc(p.name)}</div>${esc(p.detail)}${p.example ? `<div style="margin-top:4px;font-size:var(--t-caption);color:var(--muted)">예: ${esc(p.example)}</div>` : ""}</div>`).join("")}
          </div>
        `).join("")}
      `;
      return;
    }

    if (UI.readingSub === "ctw") {
      const list = rd.complete_the_words;
      const item = list[UI.readingIdx.ctw] || list[0];
      const savedCtw = (STATE.unitAnswers[item.id] && STATE.unitAnswers[item.id].ctw) || {};
      let htmlPassage = esc(item.passage_template);
      item.blanks.forEach((b) => {
        const preVal = esc(savedCtw[String(b.num)] || "");
        const slot = `<span class="ctw-slot" data-bnum="${b.num}"><span class="ctw-prefix">${esc(b.prefix)}</span><input type="text" class="ctw-input" data-binp="${b.num}" value="${preVal}" style="width:${Math.max(3, b.missing.length + 1)}ch" autocomplete="off" autocapitalize="none" spellcheck="false" /></span>`;
        htmlPassage = htmlPassage.replace(`{{${b.num}}}`, slot);
      });
      saveResumeState({ lastTab: "reading", lastLabel: `Reading CTW · ${item.title}`, lastDetail: STATE.completed[item.id] ? "완료됨" : "빈칸 채우기 진행 중" });

      body.innerHTML = `
        <div class="toolbar">
          <select id="rCtwSel" style="flex:1;max-width:460px">
            ${list.map((x, i) => `<option value="${i}" ${i === UI.readingIdx.ctw ? "selected" : ""}>${STATE.completed[x.id] ? "[완료] " : ""}CTW ${String(i + 1).padStart(2, "0")} · ${esc(x.title)} (${esc(x.topic)})</option>`).join("")}
          </select>
          <span class="timer-badge" id="rCtwTimer">05:00</span>
          <button class="btn-secondary btn-sm" id="rCtwTimerBtn">타이머 시작</button>
        </div>
        <div class="card">
          <h3 class="card-title">${esc(item.title)} <span class="badge teal">${esc(item.topic)} · ${esc(item.difficulty)}</span></h3>
          <div class="ctw-passage">${htmlPassage}</div>
          <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">
            <button class="btn-primary" id="rCtwGrade">채점하기</button>
            <button class="btn-secondary" id="rCtwHint">힌트 (1칸)</button>
            <button class="btn-secondary" id="rCtwFill">정답 보기</button>
            <button class="btn-ghost" id="rCtwReset">초기화</button>
          </div>
          <div id="rCtwResult" style="margin-top:14px"></div>
        </div>
      `;

      body.querySelector("#rCtwSel").onchange = (e) => { UI.readingIdx.ctw = parseInt(e.target.value, 10); renderReading(el); };
      body.querySelector("#rCtwTimerBtn").onclick = () => startCountdown(body.querySelector("#rCtwTimer"), 300, () => toast("5분 제한 시간이 종료되었습니다."));
      body.querySelector("#rCtwReset").onclick = () => {
        if (STATE.unitAnswers[item.id]) delete STATE.unitAnswers[item.id].ctw;
        saveState();
        renderReading(el);
      };
      const ctwInps = [...body.querySelectorAll("[data-binp]")];
      ctwInps.forEach((inp, idx) => {
        inp.oninput = () => {
          if (!STATE.unitAnswers[item.id]) STATE.unitAnswers[item.id] = {};
          if (!STATE.unitAnswers[item.id].ctw) STATE.unitAnswers[item.id].ctw = {};
          STATE.unitAnswers[item.id].ctw[inp.dataset.binp] = inp.value;
          saveState();
        };
        inp.onkeydown = (ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            if (idx < ctwInps.length - 1) ctwInps[idx + 1].focus();
            else body.querySelector("#rCtwGrade")?.click();
          }
        };
      });
      body.querySelector("#rCtwHint").onclick = () => {
        const target = item.blanks.find((b) => {
          const inp = body.querySelector(`[data-binp="${b.num}"]`);
          const v = (inp?.value || "").trim().toLowerCase();
          return v !== b.missing.toLowerCase() && v !== b.full_word.toLowerCase();
        });
        if (!target) { toast("모든 빈칸이 정답으로 채워져 있습니다."); return; }
        const inp = body.querySelector(`[data-binp="${target.num}"]`);
        const cur = (inp?.value || "").trim();
        let matchLen = 0;
        while (matchLen < cur.length && matchLen < target.missing.length && cur[matchLen].toLowerCase() === target.missing[matchLen].toLowerCase()) {
          matchLen++;
        }
        const revealLen = Math.min(target.missing.length, matchLen + 1);
        inp.value = target.missing.slice(0, revealLen);
        inp.focus();
        const safeClue = String(target.clue_ko || "").replace(new RegExp(target.full_word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "이 단어");
        body.querySelector("#rCtwResult").innerHTML = `
          <div class="callout amber">
            <div class="callout-head">힌트 · (${target.num})번 빈칸 (${esc(target.pos)} · 남은 ${target.missing.length}글자 중 ${revealLen}글자 공개)</div>
            ${esc(safeClue)}
          </div>
        `;
      };
      body.querySelector("#rCtwFill").onclick = () => {
        item.blanks.forEach((b) => {
          const inp = body.querySelector(`[data-binp="${b.num}"]`);
          if (inp) inp.value = b.missing;
        });
      };
      body.querySelector("#rCtwGrade").onclick = () => {
        let right = 0;
        const details = item.blanks.map((b) => {
          const inp = body.querySelector(`[data-binp="${b.num}"]`);
          const slot = body.querySelector(`[data-bnum="${b.num}"]`);
          const val = (inp.value || "").trim().toLowerCase();
          const ok = val === b.missing.toLowerCase() || val === b.full_word.toLowerCase();
          slot.classList.remove("correct", "wrong");
          slot.classList.add(ok ? "correct" : "wrong");
          if (ok) right++;
          return `<div style="padding:4px 0;border-bottom:1px solid var(--border);font-size:var(--t-caption)">
            <strong style="color:${ok ? "var(--success)" : "var(--danger)"}">(${b.num}) ${esc(b.full_word)}</strong>
            <span class="badge">${esc(b.pos)}</span> — ${esc(b.clue_ko)}
          </div>`;
        }).join("");
        const ctwXp = right * 10 + 20;
        autoCompleteUnit(item.id, { category: "reading", label: `Reading CTW · ${item.title} (${right}/${item.blanks.length})`, xp: ctwXp });
        body.querySelector("#rCtwResult").innerHTML = `
          <div class="callout teal"><strong>점수: ${right} / ${item.blanks.length} · +${ctwXp} XP 자동 반영</strong></div>
          <div>${details}</div>
          <div class="callout" style="margin-top:10px"><div class="callout-head">전문 한국어 번역</div>${esc(item.translation_ko)}</div>
        `;
      };
      return;
    }

    if (UI.readingSub === "daily") {
      const list = rd.daily_life;
      const item = list[UI.readingIdx.daily] || list[0];
      const meta = item.metadata || {};
      const isSms = /text|message|chat/i.test(item.format);

      let docHtml = "";
      if (isSms) {
        const lines = item.body.split("\n").filter((x) => x.trim());
        const firstSender = lines[0]?.split(":")[0]?.trim();
        docHtml = `<div class="sms-wrap">${lines.map((ln) => {
          const idx = ln.indexOf(":");
          const sender = idx > 0 ? ln.slice(0, idx).trim() : "";
          const msg = idx > 0 ? ln.slice(idx + 1).trim() : ln;
          const isAlt = sender && sender !== firstSender;
          return `<div class="sms-bubble ${isAlt ? "alt" : ""}">${sender ? `<div class="sms-sender">${esc(sender)}</div>` : ""}${esc(msg)}</div>`;
        }).join("")}</div>`;
      } else {
        docHtml = `<div class="doc-email">
          <div class="doc-email-head">
            ${Object.entries(meta).filter(([, v]) => v).map(([k, v]) => `<div><strong>${esc(k.toUpperCase())}:</strong> ${esc(v)}</div>`).join("")}
          </div>
          <div class="doc-email-body" id="dlBodyText">${esc(item.body)}</div>
        </div>`;
      }

      body.innerHTML = `
        <div class="toolbar">
          <select id="rDlSel" style="flex:1;max-width:460px">
            ${list.map((x, i) => `<option value="${i}" ${i === UI.readingIdx.daily ? "selected" : ""}>${STATE.completed[x.id] ? "[완료] " : ""}Daily Life ${String(i + 1).padStart(2, "0")} · ${esc(x.title)} (${esc(x.format)})</option>`).join("")}
          </select>
          <button class="btn-secondary btn-sm" id="dlTransTog">한국어 번역 보기</button>
        </div>
        <div class="split-pane">
          <div class="card sticky-pane">
            <h3 class="card-title">${esc(item.title)} <span class="badge teal">${esc(item.format)}</span></h3>
            ${docHtml}
            <div class="callout" id="dlTransBox" style="display:none;margin-top:12px"><div class="callout-head">한국어 번역</div>${esc(item.translation_ko)}</div>
          </div>
          <div id="dlQs"></div>
        </div>
      `;

      body.querySelector("#rDlSel").onchange = (e) => { UI.readingIdx.daily = parseInt(e.target.value, 10); renderReading(el); };
      body.querySelector("#dlTransTog").onclick = () => {
        const box = body.querySelector("#dlTransBox");
        box.style.display = box.style.display === "none" ? "block" : "none";
      };
      saveResumeState({ lastTab: "reading", lastLabel: `Daily Life · ${item.title}`, lastDetail: STATE.completed[item.id] ? "완료됨" : "문제 풀이 중" });
      renderInteractiveMcqs(body.querySelector("#dlQs"), item.questions, `Daily Life · ${item.title}`, "stem", (quote) => {
        const target = body.querySelector("#dlBodyText");
        if (target && quote) {
          const safeQ = quote.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          target.innerHTML = esc(item.body).replace(new RegExp(safeQ, "i"), (m) => `<mark class="evidence-hl">${m}</mark>`);
        }
      }, {
        unitKey: item.id,
        onAllAnswered: () => autoCompleteUnit(item.id, { category: "reading", label: `Daily Life · ${item.title}` }),
      });
      return;
    }

    // Academic Passages
    const list = rd.academic_passages;
    const item = list[UI.readingIdx.academic] || list[0];
    body.innerHTML = `
      <div class="toolbar">
        <select id="rAcSel" style="flex:1;max-width:480px">
          ${list.map((x, i) => `<option value="${i}" ${i === UI.readingIdx.academic ? "selected" : ""}>${STATE.completed[x.id] ? "[완료] " : ""}Academic ${String(i + 1).padStart(2, "0")} · ${esc(x.title)} (${esc(x.discipline)})</option>`).join("")}
        </select>
        <span class="timer-badge" id="rAcTimer">07:00</span>
        <button class="btn-secondary btn-sm" id="rAcTimerBtn">7분 타이머</button>
        <button class="btn-secondary btn-sm" id="rAcStudyBtn">번역·구문 분석</button>
      </div>
      <div class="split-pane">
        <div class="card sticky-pane">
          <h3 class="card-title">${esc(item.title)} <span class="badge teal">${esc(item.discipline)} · ${esc(item.difficulty)}</span></h3>
          <div class="passage-text" id="acPassageText">
            ${item.paragraphs.map((p, i) => `<p><span class="badge" style="margin-right:6px">P${i + 1}</span>${esc(p)}</p>`).join("")}
          </div>
          <div id="acStudyDrawer" style="display:none;margin-top:14px;border-top:1px solid var(--border);padding-top:12px">
            <div class="callout teal">
              <div class="callout-head">문단별 구조 요약</div>
              ${item.structure_map.map((s, i) => `<div><strong>P${i + 1}.</strong> ${esc(s)}</div>`).join("")}
            </div>
            <div class="callout">
              <div class="callout-head">전문 한국어 번역</div>
              ${item.translation_ko.map((t, i) => `<p style="margin:4px 0;font-size:var(--t-caption)"><strong>[P${i + 1}]</strong> ${esc(t)}</p>`).join("")}
            </div>
            <div class="callout amber">
              <div class="callout-head">핵심 구문 직독직해</div>
              ${item.key_sentences.map((k) => `<div style="margin-bottom:8px"><strong>${esc(k.chunked)}</strong><br><span style="font-size:var(--t-caption)">${esc(k.ko)}</span><br><small style="color:var(--amber)">${esc(k.syntax_note)}</small></div>`).join("")}
            </div>
          </div>
        </div>
        <div id="acQs"></div>
      </div>
    `;

    body.querySelector("#rAcSel").onchange = (e) => { UI.readingIdx.academic = parseInt(e.target.value, 10); renderReading(el); };
    body.querySelector("#rAcTimerBtn").onclick = () => startCountdown(body.querySelector("#rAcTimer"), 420, () => toast("7분 제한 시간이 종료되었습니다."));
    body.querySelector("#rAcStudyBtn").onclick = () => {
      const dr = body.querySelector("#acStudyDrawer");
      dr.style.display = dr.style.display === "none" ? "block" : "none";
    };
    saveResumeState({ lastTab: "reading", lastLabel: `Academic · ${item.title}`, lastDetail: STATE.completed[item.id] ? "완료됨" : "학술 독해 중" });
    renderInteractiveMcqs(body.querySelector("#acQs"), item.questions, `Academic · ${item.title}`, "stem", (quote) => {
      const pEl = body.querySelector("#acPassageText");
      if (!pEl || !quote) return;
      const safeQ = quote.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      pEl.innerHTML = item.paragraphs.map((p, i) => {
        const hl = esc(p).replace(new RegExp(safeQ, "i"), (m) => `<mark class="evidence-hl">${m}</mark>`);
        return `<p><span class="badge" style="margin-right:6px">P${i + 1}</span>${hl}</p>`;
      }).join("");
    }, {
      unitKey: item.id,
      onAllAnswered: () => autoCompleteUnit(item.id, { category: "reading", label: `Academic · ${item.title}` }),
    });
  }

  // ==========================================================================
  // 5. LISTENING LAB (Audio + Dictation + MCQs)
  // ==========================================================================
  function renderListening(el) {
    const ls = DATA.listening;
    el.innerHTML = `
      ${heroBannerHtml(
        "PART 2 · LISTENING LAB",
        "Listening Lab — 소리 먼저 · 받아쓰기 · 4대 유형",
        ls.section_intro.time_budget,
        "assets/img/part_listening.jpg",
        `<span style="font-size:0.78rem;font-weight:700;color:var(--muted)">재생 속도</span>
         <div class="speed-group" aria-label="재생 속도">
           ${[0.85, 1.0, 1.15].map((spd) => `<button class="speed-chip ${(STATE.audioRate || 1.0) === spd ? "active" : ""}" data-spd="${spd}">${spd === 1.0 ? "1.0x" : spd + "x"}</button>`).join("")}
         </div>`
      )}
      <div class="subtabs">
        <button class="subtab ${UI.listeningSub === "cr" ? "active" : ""}" data-lsub="cr">Choose a Response (${ls.choose_response.length})</button>
        <button class="subtab ${UI.listeningSub === "conv" ? "active" : ""}" data-lsub="conv">Conversation (${ls.conversations.length})</button>
        <button class="subtab ${UI.listeningSub === "ann" ? "active" : ""}" data-lsub="ann">Announcement (${ls.announcements.length})</button>
        <button class="subtab ${UI.listeningSub === "talk" ? "active" : ""}" data-lsub="talk">Academic Talk (${ls.academic_talks.length})</button>
        <button class="subtab ${UI.listeningSub === "strategy" ? "active" : ""}" data-lsub="strategy">노트테이킹 전략 · 도해</button>
      </div>
      <div id="listeningBody"></div>
    `;

    el.querySelectorAll("[data-spd]").forEach((b) => {
      b.onclick = () => {
        STATE.audioRate = parseFloat(b.dataset.spd);
        saveState();
        if (AudioEngine.player && !AudioEngine.player.paused) {
          try { AudioEngine.player.playbackRate = STATE.audioRate; } catch (e) {}
        }
        el.querySelectorAll("[data-spd]").forEach((x) => x.classList.toggle("active", parseFloat(x.dataset.spd) === STATE.audioRate));
        toast(`재생 속도 ${STATE.audioRate}x 적용`);
      };
    });
    el.querySelectorAll("[data-lsub]").forEach((b) => {
      b.onclick = () => { AudioEngine.stop(); UI.listeningSub = b.dataset.lsub; renderListening(el); };
    });

    const body = el.querySelector("#listeningBody");
    if (UI.listeningSub === "strategy") {
      body.innerHTML = `
        ${diagramCardHtml(DIAGRAMS[9].src, DIAGRAMS[9].title, "Part 2 Listening")}
        <div class="card">
          <h3 class="card-title">Listening 핵심 전략</h3>
          ${ls.section_intro.core_strategies.map((s) => `<div class="callout teal"><div class="callout-head">${esc(s.title)}</div>${esc(s.detail)}</div>`).join("")}
          <h4 style="margin-top:16px;color:var(--navy)">실전 노트테이킹 기호표</h4>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>기호</th><th>의미</th><th>강의 필기 예시</th></tr></thead>
              <tbody>${ls.section_intro.notetaking_symbols.map((s) => `<tr><td><strong>${esc(s.symbol)}</strong></td><td>${esc(s.meaning)}</td><td><code>${esc(s.example)}</code></td></tr>`).join("")}</tbody>
            </table>
          </div>
        </div>
      `;
      return;
    }

    if (UI.listeningSub === "cr") {
      const crSaved = (STATE.unitAnswers["L-CR"] && STATE.unitAnswers["L-CR"].mcq) || {};
      const crDoneCnt = Object.keys(crSaved).length;
      saveResumeState({ lastTab: "listening", lastLabel: "Listening · 즉각 응답", lastDetail: `${crDoneCnt} / ${ls.choose_response.length}문항 완료` });
      body.innerHTML = `
        <div class="mcq-progress-bar ${crDoneCnt >= 5 ? "all-done" : ""}" id="lCrProg">
          <span>즉각 응답 <strong class="mcq-prog-txt">${crDoneCnt} / ${ls.choose_response.length}</strong> (5문항 완료 시 자동 CLEAR)</span>
          <div class="mcq-prog-track"><i style="width:${Math.min(100, Math.round((crDoneCnt / Math.max(1, ls.choose_response.length)) * 100))}%"></i></div>
        </div>
      ` + ls.choose_response.map((item, i) => {
        const picked = crSaved[String(i)];
        const hasPicked = picked !== undefined;
        return `
        <div class="mcq-card" data-cr="${i}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
            <span class="badge teal">CR-${String(i + 1).padStart(2, "0")} · ${esc(item.context)}</span>
            <div style="display:flex;gap:6px">
              <button class="btn-teal btn-sm" data-cr-play="${i}">${svgIcon("play", 13)} 질문 듣기</button>
              <button class="btn-ghost btn-sm" data-cr-txt="${i}">대본 보기</button>
            </div>
          </div>
          <div id="crTxt_${i}" style="display:${hasPicked ? "block" : "none"};padding:8px 10px;background:var(--surface-alt);border-radius:6px;margin-bottom:8px;font-size:var(--t-label)">
            <strong>"${esc(item.speaker_prompt)}"</strong><br><small style="color:var(--muted)">${esc(item.prompt_ko)}</small>
          </div>
          ${item.options.map((o, oi) => {
            const cls = hasPicked ? (oi === item.answer ? " correct" : oi === picked ? " wrong" : "") : "";
            return `<button class="mcq-opt${cls}" data-cri="${i}" data-cro="${oi}"><strong>(${OPT_LABELS[oi]})</strong><span>${esc(o)}</span></button>`;
          }).join("")}
          <div class="mcq-exp" id="crExp_${i}" style="display:${hasPicked ? "block" : "none"}">${hasPicked ? `<strong>${picked === item.answer ? `${svgIcon("check", 14)} 정답` : `${svgIcon("x", 14)} 오답 · 정답 (${OPT_LABELS[item.answer]})`}</strong> <span class="badge amber">${esc(item.pragmatic_point)}</span><div style="margin-top:4px">${esc(item.explanation_ko)}</div>` : ""}</div>
        </div>`;
      }).join("");

      body.querySelectorAll("[data-cr-play]").forEach((b) => {
        b.onclick = () => {
          const ci = parseInt(b.dataset.crPlay, 10);
          AudioEngine.speak(ls.choose_response[ci].speaker_prompt, { audioId: `l_cr_${String(ci + 1).padStart(2, "0")}` });
        };
      });
      body.querySelectorAll("[data-cr-txt]").forEach((b) => {
        b.onclick = () => {
          const box = body.querySelector(`#crTxt_${b.dataset.crTxt}`);
          box.style.display = box.style.display === "none" ? "block" : "none";
        };
      });
      body.querySelectorAll("[data-cri]").forEach((b) => {
        b.onclick = () => {
          const i = parseInt(b.dataset.cri, 10);
          const oi = parseInt(b.dataset.cro, 10);
          const item = ls.choose_response[i];
          const card = b.closest(".mcq-card");
          card.querySelectorAll(".mcq-opt").forEach((ob, idx) => {
            ob.classList.remove("correct", "wrong");
            if (idx === item.answer) ob.classList.add("correct");
            else if (idx === oi) ob.classList.add("wrong");
          });
          body.querySelector(`#crTxt_${i}`).style.display = "block";
          const exp = body.querySelector(`#crExp_${i}`);
          exp.style.display = "block";
          exp.innerHTML = `<strong>${oi === item.answer ? `${svgIcon("check", 14)} 정답` : `${svgIcon("x", 14)} 오답 · 정답 (${OPT_LABELS[item.answer]})`}</strong> <span class="badge amber">${esc(item.pragmatic_point)}</span><div style="margin-top:4px">${esc(item.explanation_ko)}</div>`;
          const isRight = oi === item.answer;
          const wasAns = crSaved[String(i)] !== undefined;
          if (!STATE.unitAnswers["L-CR"]) STATE.unitAnswers["L-CR"] = {};
          if (!STATE.unitAnswers["L-CR"].mcq) STATE.unitAnswers["L-CR"].mcq = {};
          STATE.unitAnswers["L-CR"].mcq[String(i)] = oi;
          crSaved[String(i)] = oi;
          const cntNow = Object.keys(crSaved).length;
          if (!wasAns) {
            const xg = isRight ? 10 : 5;
            touchStudyDate();
            addXp(xg);
            playSfx(isRight ? "correct" : "wrong");
            popXpFloat(xg, isRight ? "정답!" : "도전 완료", b);
          } else {
            playSfx(isRight ? "correct" : "wrong");
          }
          const bar = body.querySelector("#lCrProg");
          if (bar) {
            bar.classList.toggle("all-done", cntNow >= 5);
            const t = bar.querySelector(".mcq-prog-txt");
            if (t) t.textContent = `${cntNow} / ${ls.choose_response.length}`;
            const f = bar.querySelector(".mcq-prog-track > i");
            if (f) f.style.width = `${Math.min(100, Math.round((cntNow / Math.max(1, ls.choose_response.length)) * 100))}%`;
          }
          if (cntNow >= 5) {
            const segNum = Math.ceil(cntNow / 5);
            autoCompleteUnit(`L-CR-SET${segNum}`, { category: "listening", label: `Listening 즉각 응답 (${cntNow}문항)` });
          }
          saveState();
        };
      });
      return;
    }

    // Conversation / Announcement / Academic Talk shared audio+dictation+MCQ shell
    const isConv = UI.listeningSub === "conv";
    const isAnn = UI.listeningSub === "ann";
    const list = isConv ? ls.conversations : isAnn ? ls.announcements : ls.academic_talks;
    const idxKey = UI.listeningSub;
    const itemIdx = UI.listeningIdx[idxKey] || 0;
    const item = list[itemIdx] || list[0];
    const numPad = String(itemIdx + 1).padStart(2, "0");

    const segments = isConv
      ? item.turns.map((t, ti) => ({
          audioId: `l_cv_${numPad}_t${String(ti + 1).padStart(2, "0")}`,
          voice: t.voice || "female",
          text: t.text,
          label: t.speaker,
          ko: t.ko,
          pauseMs: 280,
        }))
      : isAnn
        ? [{
            audioId: `l_an_${numPad}`,
            voice: item.speaker_voice || "female",
            text: item.script,
            label: "Announcement",
            ko: item.translation_ko,
            pauseMs: 320,
          }]
        : item.paragraphs.map((p, i) => ({
            audioId: `l_at_${numPad}_p${String(i + 1).padStart(2, "0")}`,
            voice: item.speaker_voice || "male",
            text: typeof p === "string" ? p : p.text_en,
            label: `Part ${i + 1}`,
            ko: item.translation_ko[i] || "",
            pauseMs: 420,
          }));

    const firstMeta = AudioEngine.lookupManifest(segments[0]?.text, { audioId: segments[0]?.audioId });
    const studioBadgeText = firstMeta ? `원어민 스튜디오 · ${firstMeta.l}` : "원어민 스튜디오 음성";

    body.innerHTML = `
      <div class="toolbar">
        <select id="lItemSel" style="flex:1;max-width:480px">
          ${list.map((x, i) => `<option value="${i}" ${i === UI.listeningIdx[idxKey] ? "selected" : ""}>${String(i + 1).padStart(2, "0")} · ${esc(x.title)} (${esc(x.setting || x.discipline || "")})</option>`).join("")}
        </select>
      </div>

      <div class="card">
        <h3 class="card-title">${esc(item.title)} <span class="badge teal">${esc(item.setting || item.discipline || "")}</span></h3>
        <div class="audio-bar">
          <button class="btn-teal" id="lPlayBtn">${svgIcon("play", 13)} 실전 오디오 재생</button>
          <button class="btn-secondary" id="lStopBtn">■ 정지</button>
          <span class="audio-studio-pill" id="lVoiceBadge">${esc(studioBadgeText)}</span>
          <span id="lNowPlaying" style="font-size:var(--t-caption);color:var(--muted)">먼저 스크립트를 보지 않고 들으면서 메모해 보세요.</span>
          <button class="btn-ghost btn-sm" style="margin-left:auto" id="lScriptTog">스크립트 · 번역 보기</button>
        </div>

        <div id="lScriptBox" style="display:none;margin-bottom:14px">
          <div class="callout">
            <div class="callout-head">스크립트 & 한국어 번역</div>
            ${segments.map((s, i) => `<div id="lSeg_${i}" style="padding:5px 6px;border-radius:6px;margin-bottom:4px">
              <strong>[${esc(s.label)}]</strong> ${esc(s.text)}
              <div style="font-size:var(--t-caption);color:var(--muted)">${esc(s.ko)}</div>
            </div>`).join("")}
          </div>
          <div class="callout teal">
            <div class="callout-head">모범 노트테이킹 구조</div>
            ${item.note_outline.map((n) => `<div>• ${esc(n)}</div>`).join("")}
          </div>
        </div>

        ${item.dictation_lines?.length ? `
          <div class="callout amber" style="margin-bottom:16px">
            <div class="callout-head">받아쓰기 훈련 (Dictation) — 빈칸에 들리는 핵심 단어를 적어 보세요</div>
            ${item.dictation_lines.map((dl, di) => `
              <div style="margin:8px 0;padding:8px;background:var(--surface);border-radius:8px;border:1px solid var(--border)">
                <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:5px">
                  <span style="font-size:var(--t-label)">${esc(dl.masked_text)}</span>
                  <button class="btn-ghost btn-sm" data-dict-play="${di}">${svgIcon("sound", 14)} 문장 듣기</button>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
                  ${dl.answers.map((ans, ai) => `<input type="text" data-dict-inp="${di}_${ai}" placeholder="빈칸 ${ai + 1}" style="padding:5px 8px;border:1px solid var(--border);border-radius:6px;width:130px;font-family:var(--font-mono);background:var(--surface-alt);color:var(--text)" />`).join("")}
                  <button class="btn-sm btn-secondary" data-dict-chk="${di}">확인</button>
                  <span id="dictFb_${di}" style="font-size:var(--t-caption)"></span>
                </div>
              </div>
            `).join("")}
          </div>
        ` : ""}

        <h4 style="margin:12px 0 8px;color:var(--navy)">이해도 실전 문제</h4>
        <div id="lQs"></div>
      </div>
    `;

    body.querySelector("#lItemSel").onchange = (e) => {
      AudioEngine.stop();
      UI.listeningIdx[idxKey] = parseInt(e.target.value, 10);
      renderListening(el);
    };
    body.querySelector("#lPlayBtn").onclick = () => {
      AudioEngine.speakSequence(segments, (step, meta) => {
        const status = body.querySelector("#lNowPlaying");
        const badge = body.querySelector("#lVoiceBadge");
        if (meta && badge) badge.textContent = `${meta.label || meta.l || "원어민 스튜디오"}`;
        if (status) status.textContent = step >= 0 ? `재생 중: ${segments[step].label} (${step + 1}/${segments.length})` : "재생 완료";
        segments.forEach((_, idx) => {
          const segEl = body.querySelector(`#lSeg_${idx}`);
          if (segEl) segEl.style.background = idx === step ? "var(--teal-soft)" : "transparent";
        });
      });
    };
    body.querySelectorAll("[data-l-spd]").forEach((b) => {
      b.onclick = () => {
        STATE.audioRate = parseFloat(b.dataset.lSpd);
        saveState();
        if (AudioEngine.player && !AudioEngine.player.paused) {
          try { AudioEngine.player.playbackRate = STATE.audioRate; } catch (e) {}
        }
        body.querySelectorAll("[data-l-spd]").forEach((x) => x.classList.toggle("active", parseFloat(x.dataset.lSpd) === STATE.audioRate));
        toast(`재생 속도 ${STATE.audioRate}x 적용`);
      };
    });
    body.querySelector("#lStopBtn").onclick = () => {
      AudioEngine.stop();
      body.querySelector("#lNowPlaying").textContent = "정지됨";
    };
    body.querySelector("#lScriptTog").onclick = () => {
      const box = body.querySelector("#lScriptBox");
      box.style.display = box.style.display === "none" ? "block" : "none";
    };
    body.querySelectorAll("[data-dict-play]").forEach((b) => {
      b.onclick = () => {
        const di = parseInt(b.dataset.dictPlay, 10);
        const pfx = isConv ? "l_cv" : isAnn ? "l_an" : "l_at";
        AudioEngine.speak(item.dictation_lines[di].full_text, { audioId: `${pfx}_${numPad}_d${String(di + 1).padStart(2, "0")}` });
      };
    });
    body.querySelectorAll("[data-dict-chk]").forEach((b) => {
      b.onclick = () => {
        const di = parseInt(b.dataset.dictChk, 10);
        const dl = item.dictation_lines[di];
        let okCnt = 0;
        dl.answers.forEach((ans, ai) => {
          const inp = body.querySelector(`[data-dict-inp="${di}_${ai}"]`);
          const ok = (inp.value || "").trim().toLowerCase() === ans.toLowerCase();
          inp.style.borderColor = ok ? "var(--success)" : "var(--danger)";
          if (ok) okCnt++;
        });
        const allOk = okCnt === dl.answers.length;
        playSfx(allOk ? "correct" : "nearmiss");
        if (allOk) { touchStudyDate(); addXp(10); popXpFloat(10, "받아쓰기!", b); saveState(); }
        body.querySelector(`#dictFb_${di}`).innerHTML = allOk
          ? `<strong style="color:var(--success)">${svgIcon("check", 14)} 완벽합니다</strong>`
          : `<strong style="color:var(--amber)">정답: ${esc(dl.answers.join(", "))}</strong>`;
      };
    });

    saveResumeState({ lastTab: "listening", lastLabel: `Listening · ${item.title}`, lastDetail: STATE.completed[item.id] ? "완료됨" : "듣기·문제 풀이 중" });
    renderInteractiveMcqs(body.querySelector("#lQs"), item.questions, `Listening · ${item.title}`, "stem", null, {
      unitKey: item.id,
      onAllAnswered: () => autoCompleteUnit(item.id, { category: "listening", label: `Listening · ${item.title}` }),
    });
  }

  // ==========================================================================
  // 6. WRITING LAB (Build a Sentence / Write an Email / Academic Discussion)
  // ==========================================================================
  function renderWriting(el) {
    const wr = DATA.writing;
    el.innerHTML = `
      ${heroBannerHtml(
        "PART 3 · WRITING LAB",
        "Writing Lab — 문장 배열 · 이메일 · 학술 토론",
        wr.section_intro.time_budget,
        "assets/img/part_writing.jpg"
      )}
      <div class="subtabs">
        <button class="subtab ${UI.writingSub === "bs" ? "active" : ""}" data-wsub="bs">Build a Sentence (${wr.build_sentence.length}문항)</button>
        <button class="subtab ${UI.writingSub === "email" ? "active" : ""}" data-wsub="email">Write an Email (${wr.write_email.length}과제)</button>
        <button class="subtab ${UI.writingSub === "disc" ? "active" : ""}" data-wsub="disc">Academic Discussion (${wr.academic_discussion.length}과제)</button>
        <button class="subtab ${UI.writingSub === "strategy" ? "active" : ""}" data-wsub="strategy">채점 기준 · 표현 뱅크 · 도해</button>
      </div>
      <div id="writingBody"></div>
    `;

    el.querySelectorAll("[data-wsub]").forEach((b) => {
      b.onclick = () => { clearActiveTimer(); UI.writingSub = b.dataset.wsub; renderWriting(el); };
    });

    const body = el.querySelector("#writingBody");
    if (UI.writingSub === "strategy") {
      const si = wr.section_intro;
      body.innerHTML = `
        ${diagramCardHtml(DIAGRAMS[10].src, DIAGRAMS[10].title, "Part 3 Writing")}
        <div class="card">
          <h3 class="card-title">한국인 Writing 감점 톱 실수</h3>
          ${si.top_korean_mistakes.map((m) => `
            <div class="callout amber">
              <div class="callout-head">${esc(m.mistake)}</div>
              <div style="color:var(--danger)">${svgIcon("x", 13)} ${esc(m.wrong)}</div>
              <div style="color:var(--teal)">${svgIcon("check", 13)} ${esc(m.right)}</div>
              <div style="font-size:var(--t-caption);margin-top:3px">${esc(m.tip_ko)}</div>
            </div>
          `).join("")}
        </div>
        <div class="card">
          <h3 class="card-title">Build a Sentence 12대 핵심 문형</h3>
          ${si.build_sentence_patterns.map((p) => `<div style="padding:8px 0;border-bottom:1px solid var(--border)"><strong>${p.pattern_no}. ${esc(p.name)}</strong> <code style="color:var(--teal);font-family:var(--font-mono);font-size:var(--t-caption)">${esc(p.formula)}</code><div>${esc(p.example_en)} <small style="color:var(--muted)">(${esc(p.example_ko)})</small></div></div>`).join("")}
        </div>
        <div class="grid-2">
          <div class="card">
            <h3 class="card-title">이메일 표현 뱅크</h3>
            ${si.email_expression_bank.map((c) => `<div class="callout teal"><div class="callout-head">${esc(c.category)}</div>${c.expressions.map((e) => `<div>• <strong>${esc(e.en)}</strong> <small>(${esc(e.ko)})</small></div>`).join("")}</div>`).join("")}
          </div>
          <div class="card">
            <h3 class="card-title">학술 토론 논리 프레임</h3>
            ${si.discussion_frames.map((f) => `<div class="callout"><div class="callout-head">${esc(f.stage)}</div>${f.frames.map((x) => `<div>• <strong>${esc(x.en)}</strong> <small>(${esc(x.ko)})</small></div>`).join("")}</div>`).join("")}
          </div>
        </div>
      `;
      return;
    }

    if (UI.writingSub === "bs") {
      const items = wr.build_sentence.filter((x) => x.set === UI.writingIdx.bsSet);
      body.innerHTML = `
        <div class="toolbar">
          ${[1, 2, 3].map((s) => `<button class="btn-sm ${UI.writingIdx.bsSet === s ? "btn-primary" : "btn-secondary"}" data-bsset="${s}">Set ${s} (12문항)</button>`).join("")}
          <span style="font-size:var(--t-caption);color:var(--muted);margin-left:auto">단어 카드를 순서대로 클릭해 문장을 조립하세요 (권장: 문항당 45초)</span>
        </div>
        <div id="bsList"></div>
      `;
      body.querySelectorAll("[data-bsset]").forEach((b) => {
        b.onclick = () => { UI.writingIdx.bsSet = parseInt(b.dataset.bsset, 10); renderWriting(el); };
      });
      renderBuildSentenceList(body.querySelector("#bsList"), items);
      return;
    }

    if (UI.writingSub === "email") {
      const list = wr.write_email;
      const item = list[UI.writingIdx.email] || list[0];
      const saved = STATE.drafts[item.id] || { subject: "", body: "" };
      const wc = (saved.body.trim() ? saved.body.trim().split(/\s+/).length : 0);

      body.innerHTML = `
        <div class="toolbar">
          <select id="wEmSel" style="flex:1;max-width:460px">
            ${list.map((x, i) => `<option value="${i}" ${i === UI.writingIdx.email ? "selected" : ""}>Email ${String(i + 1).padStart(2, "0")} · ${esc(x.title)} (${esc(x.scenario_type)})</option>`).join("")}
          </select>
          <span class="timer-badge" id="emTimer">07:00</span>
          <button class="btn-teal btn-sm" id="emStartTimer">7분 시작</button>
        </div>
        <div class="split-pane">
          <div class="card">
            <h3 class="card-title">${esc(item.title)} <span class="badge teal">To: ${esc(item.recipient)}</span></h3>
            <div style="white-space:pre-line;font-size:var(--t-body);margin-bottom:10px">${esc(item.prompt_en)}</div>
            <div class="callout"><div class="callout-head">한국어 안내</div>${esc(item.prompt_ko)}</div>
            <div style="margin-top:10px">
              <strong style="font-size:var(--t-caption);color:var(--navy)">필수 체크리스트</strong>
              ${item.checklist.map((c) => `<label style="display:flex;gap:7px;font-size:var(--t-caption);margin-top:4px"><input type="checkbox" style="accent-color:var(--teal)" /><span>${esc(c)}</span></label>`).join("")}
            </div>
          </div>
          <div class="card">
            <h3 class="card-title">내 이메일 작성 <span class="badge" id="emWc">${wc} words (권장 90–130)</span></h3>
            <input type="text" id="emSubj" placeholder="Subject: 이메일 제목을 입력하세요" value="${esc(saved.subject)}" style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;margin-bottom:10px;background:var(--surface);color:var(--text);font:inherit" />
            <textarea class="editor-area" id="emBody" placeholder="Dear ${esc(item.recipient)},&#10;&#10;...">${esc(saved.body)}</textarea>
            <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
              <button class="btn-primary" id="emCopyAi">AI 첨삭용 복사</button>
              <button class="btn-teal" id="emShowModel">Band 4.5 vs 5.5 모범답안 비교</button>
            </div>
          </div>
        </div>
        <div id="emModelBox" style="display:none">
          <div class="grid-2">
            <div class="card">
              <h3 class="card-title">Band 4.5 기준 답안 <span class="badge">${item.model_band45.word_count}w</span></h3>
              <div><strong>Subject:</strong> ${esc(item.model_band45.subject)}</div>
              <div style="white-space:pre-line;margin:8px 0;font-size:var(--t-body)">${esc(item.model_band45.body)}</div>
              <div style="font-size:var(--t-caption);color:var(--muted)">${esc(item.model_band45.ko)}</div>
            </div>
            <div class="card" style="border-color:var(--teal)">
              <h3 class="card-title">Band 5.5 고득점 답안 <span class="badge teal">${item.model_band55.word_count}w</span></h3>
              <div><strong>Subject:</strong> ${esc(item.model_band55.subject)}</div>
              <div style="white-space:pre-line;margin:8px 0;font-size:var(--t-body)">${esc(item.model_band55.body)}</div>
              <div style="font-size:var(--t-caption);color:var(--muted)">${esc(item.model_band55.ko)}</div>
            </div>
          </div>
          <div class="callout amber">
            <div class="callout-head">Band 4.5 → 5.5 도약 포인트</div>
            ${item.upgrade_analysis_ko.map((u) => `<div>· ${esc(u)}</div>`).join("")}
          </div>
        </div>
      `;

      body.querySelector("#wEmSel").onchange = (e) => { UI.writingIdx.email = parseInt(e.target.value, 10); renderWriting(el); };
      body.querySelector("#emStartTimer").onclick = () => startCountdown(body.querySelector("#emTimer"), item.time_limit_min * 60, () => toast("7분 이메일 작성 시간이 종료되었습니다."));
      const saveDraft = () => {
        const s = body.querySelector("#emSubj").value;
        const b = body.querySelector("#emBody").value;
        STATE.drafts[item.id] = { subject: s, body: b, updatedAt: new Date().toISOString() };
        const cnt = b.trim() ? b.trim().split(/\s+/).length : 0;
        body.querySelector("#emWc").textContent = `${cnt} words (권장 90–130)`;
        saveState();
      };
      body.querySelector("#emSubj").oninput = saveDraft;
      body.querySelector("#emBody").oninput = () => {
        saveDraft();
        const cnt = (body.querySelector("#emBody").value.trim() ? body.querySelector("#emBody").value.trim().split(/\s+/).length : 0);
        if (cnt >= 80 && !STATE.completed[item.id]) {
          autoCompleteUnit(item.id, { category: "writing", label: `Writing 이메일 · ${item.title}` });
        }
      };
      body.querySelector("#emShowModel").onclick = () => {
        const bx = body.querySelector("#emModelBox");
        bx.style.display = bx.style.display === "none" ? "block" : "none";
        const cnt = (body.querySelector("#emBody").value.trim() ? body.querySelector("#emBody").value.trim().split(/\s+/).length : 0);
        if (cnt >= 40) autoCompleteUnit(item.id, { category: "writing", label: `Writing 이메일 · ${item.title}` });
      };
      body.querySelector("#emCopyAi").onclick = () => {
        const d = STATE.drafts[item.id] || { subject: "", body: "" };
        const cnt = (d.body || "").trim() ? d.body.trim().split(/\s+/).length : 0;
        if (cnt >= 40) autoCompleteUnit(item.id, { category: "writing", label: `Writing 이메일 · ${item.title}` });
        copyText(`[TOEFL 2026 Write an Email 첨삭 요청]\n과제: ${item.title}\nPrompt: ${item.prompt_en}\n\n[내 답안]\nSubject: ${d.subject}\n${d.body}\n\n2026 신형 1-6 밴드 기준으로 점수 판정 + 문법/톤/구성 교정 + Band 5.5 수정본을 알려주세요.`, "AI 첨삭용 프롬프트가 복사되었습니다. 채팅창에 바로 붙여넣으세요.");
      };
      saveResumeState({ lastTab: "writing", lastLabel: `Writing 이메일 · ${item.title}`, lastDetail: `${wc} words 작성 중` });
      return;
    }

    // Academic Discussion
    const list = wr.academic_discussion;
    const item = list[UI.writingIdx.disc] || list[0];
    const saved = STATE.drafts[item.id] || { body: "" };
    const wc = saved.body.trim() ? saved.body.trim().split(/\s+/).length : 0;

    body.innerHTML = `
      <div class="toolbar">
        <select id="wAdSel" style="flex:1;max-width:480px">
          ${list.map((x, i) => `<option value="${i}" ${i === UI.writingIdx.disc ? "selected" : ""}>Discussion ${String(i + 1).padStart(2, "0")} · ${esc(x.title)} (${esc(x.topic_area)})</option>`).join("")}
        </select>
        <span class="timer-badge" id="adTimer">10:00</span>
        <button class="btn-teal btn-sm" id="adStartTimer">10분 시작</button>
      </div>
      <div class="split-pane">
        <div class="card">
          <h3 class="card-title">${esc(item.title)} <span class="badge teal">${esc(item.topic_area)}</span></h3>
          <div class="callout"><div class="callout-head">교수 · ${esc(item.professor.name)}</div>${esc(item.professor.prompt)}</div>
          <div class="callout teal"><div class="callout-head">학생 A · ${esc(item.student_a.name)}</div>${esc(item.student_a.post)}</div>
          <div class="callout amber"><div class="callout-head">학생 B · ${esc(item.student_b.name)}</div>${esc(item.student_b.post)}</div>
          <div style="font-size:var(--t-caption);color:var(--muted);margin-top:8px">${esc(item.prompt_ko)}</div>
        </div>
        <div class="card">
          <h3 class="card-title">내 토론 게시글 작성 <span class="badge" id="adWc">${wc} words (권장 105–150)</span></h3>
          <textarea class="editor-area" id="adBody" placeholder="In my view, ... While ${esc(item.student_a.name)} raises a valid point about ..., I firmly believe that ...">${esc(saved.body)}</textarea>
          <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
            <button class="btn-primary" id="adCopyAi">AI 첨삭용 복사</button>
            <button class="btn-teal" id="adShowModel">Band 4.5 vs 5.5 모범답안 비교</button>
          </div>
        </div>
      </div>
      <div id="adModelBox" style="display:none">
        <div class="grid-2">
          <div class="card">
            <h3 class="card-title">Band 4.5 기준 답안 <span class="badge">${item.model_band45.word_count}w</span></h3>
            <p style="font-size:var(--t-body)">${esc(item.model_band45.body)}</p>
            <p style="font-size:var(--t-caption);color:var(--muted)">${esc(item.model_band45.ko)}</p>
          </div>
          <div class="card" style="border-color:var(--teal)">
            <h3 class="card-title">Band 5.5 고득점 답안 <span class="badge teal">${item.model_band55.word_count}w</span></h3>
            <p style="font-size:var(--t-body)">${esc(item.model_band55.body)}</p>
            <p style="font-size:var(--t-caption);color:var(--muted)">${esc(item.model_band55.ko)}</p>
          </div>
        </div>
        <div class="callout amber">
          <div class="callout-head">Band 4.5 → 5.5 업그레이드 분석</div>
          ${item.upgrade_analysis_ko.map((u) => `<div>· ${esc(u)}</div>`).join("")}
        </div>
      </div>
    `;

    body.querySelector("#wAdSel").onchange = (e) => { UI.writingIdx.disc = parseInt(e.target.value, 10); renderWriting(el); };
    body.querySelector("#adStartTimer").onclick = () => startCountdown(body.querySelector("#adTimer"), item.time_limit_min * 60, () => toast("10분 토론 작성 시간이 종료되었습니다."));
    body.querySelector("#adBody").oninput = () => {
      const b = body.querySelector("#adBody").value;
      STATE.drafts[item.id] = { body: b, updatedAt: new Date().toISOString() };
      const cnt = b.trim() ? b.trim().split(/\s+/).length : 0;
      body.querySelector("#adWc").textContent = `${cnt} words (권장 105–150)`;
      if (cnt >= 80 && !STATE.completed[item.id]) {
        autoCompleteUnit(item.id, { category: "writing", label: `Writing 학술 토론 · ${item.title}` });
      }
      saveState();
    };
    body.querySelector("#adShowModel").onclick = () => {
      const bx = body.querySelector("#adModelBox");
      bx.style.display = bx.style.display === "none" ? "block" : "none";
      const cnt = (body.querySelector("#adBody").value.trim() ? body.querySelector("#adBody").value.trim().split(/\s+/).length : 0);
      if (cnt >= 40) autoCompleteUnit(item.id, { category: "writing", label: `Writing 학술 토론 · ${item.title}` });
    };
    body.querySelector("#adCopyAi").onclick = () => {
      const d = STATE.drafts[item.id] || { body: "" };
      const cnt = (d.body || "").trim() ? d.body.trim().split(/\s+/).length : 0;
      if (cnt >= 40) autoCompleteUnit(item.id, { category: "writing", label: `Writing 학술 토론 · ${item.title}` });
      copyText(`[TOEFL 2026 Academic Discussion 첨삭 요청]\n주제: ${item.title}\nProfessor: ${item.professor.prompt}\n\n[내 답안]\n${d.body}\n\n2026 신형 1-6 밴드 기준으로 채점 + 논리/어휘/문법 교정 + Band 5.5 수정본을 알려주세요.`, "AI 첨삭용 프롬프트가 복사되었습니다.");
    };
    saveResumeState({ lastTab: "writing", lastLabel: `Writing 학술 토론 · ${item.title}`, lastDetail: `${wc} words 작성 중` });
  }

  function renderBuildSentenceList(container, items) {
    const bsDoneCnt = items.filter((x) => STATE.completed[x.id]).length;
    saveResumeState({ lastTab: "writing", lastLabel: `Writing · 문장 배열 Set ${UI.writingIdx.bsSet}`, lastDetail: `${bsDoneCnt} / ${items.length}문항 완료` });
    container.innerHTML = `
      <div class="mcq-progress-bar ${bsDoneCnt >= 6 ? "all-done" : ""}" id="bsProgBar">
        <span>문장 배열 Set ${UI.writingIdx.bsSet} <strong class="mcq-prog-txt">${bsDoneCnt} / ${items.length}</strong> (6문항 완료 시 자동 CLEAR)</span>
        <div class="mcq-prog-track"><i style="width:${items.length ? Math.round((bsDoneCnt / items.length) * 100) : 0}%"></i></div>
      </div>
    ` + items.map((bs, idx) => {
      const isDone = !!STATE.completed[bs.id];
      return `
      <div class="card${isDone ? " sp-card-done" : ""}" data-bs-card="${idx}" style="padding:16px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
          <span class="badge ${isDone ? "success" : "teal"}">${isDone ? `${svgIcon("check", 12)} 완료 · ` : ""}${esc(bs.id)} · ${esc(bs.pattern)}</span>
          <span style="font-size:var(--t-caption);color:var(--muted)">${esc(bs.context_prompt)}</span>
        </div>
        <div style="font-weight:700;color:var(--navy);margin-bottom:4px">${esc(bs.lead_in)} … ${esc(bs.ending_punct || ".")}</div>
        <div class="chip-zone" id="bsZone_${idx}"><span style="font-size:var(--t-caption);color:var(--muted)">아래 단어 카드를 클릭해 순서대로 채우세요</span></div>
        <div class="chip-pool" id="bsPool_${idx}">
          ${bs.chunks.map((c, ci) => `<button class="word-chip" data-bs="${idx}" data-ci="${ci}">${esc(c)}</button>`).join("")}
        </div>
        <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
          <button class="btn-primary btn-sm" data-bs-chk="${idx}">정답 확인</button>
          <button class="btn-secondary btn-sm" data-bs-hint="${idx}">다음 조각 힌트</button>
          <button class="btn-ghost btn-sm" data-bs-rst="${idx}">다시 배열</button>
        </div>
        <div id="bsFb_${idx}" style="margin-top:8px"></div>
      </div>
    `;
    }).join("");

    const placed = items.map(() => []);
    const redraw = (idx) => {
      const bs = items[idx];
      const zone = container.querySelector(`#bsZone_${idx}`);
      const pool = container.querySelector(`#bsPool_${idx}`);
      if (!placed[idx].length) {
        zone.innerHTML = `<span style="font-size:var(--t-caption);color:var(--muted)">아래 단어 카드를 클릭해 순서대로 채우세요</span>`;
      } else {
        zone.innerHTML = placed[idx].map((ci, pos) => `<button class="word-chip placed" data-rem="${idx}_${pos}">${esc(bs.chunks[ci])}</button>`).join("");
        zone.querySelectorAll("[data-rem]").forEach((b) => {
          b.onclick = () => {
            const [, pos] = b.dataset.rem.split("_").map(Number);
            placed[idx].splice(pos, 1);
            redraw(idx);
          };
        });
      }
      pool.querySelectorAll(".word-chip").forEach((b) => {
        const ci = parseInt(b.dataset.ci, 10);
        b.classList.toggle("used", placed[idx].includes(ci));
      });
    };

    container.querySelectorAll(".chip-pool .word-chip").forEach((b) => {
      b.onclick = () => {
        const idx = parseInt(b.dataset.bs, 10);
        const ci = parseInt(b.dataset.ci, 10);
        if (!placed[idx].includes(ci)) {
          placed[idx].push(ci);
          redraw(idx);
        }
      };
    });
    container.querySelectorAll("[data-bs-rst]").forEach((b) => {
      b.onclick = () => {
        const idx = parseInt(b.dataset.bsRst, 10);
        placed[idx] = [];
        container.querySelector(`#bsFb_${idx}`).innerHTML = "";
        redraw(idx);
      };
    });
    container.querySelectorAll("[data-bs-hint]").forEach((b) => {
      b.onclick = () => {
        const idx = parseInt(b.dataset.bsHint, 10);
        const bs = items[idx];
        // Keep correct prefix, then place the next right chunk
        let keep = 0;
        while (keep < placed[idx].length && keep < bs.correct_order.length && bs.chunks[placed[idx][keep]].toLowerCase() === bs.correct_order[keep].toLowerCase()) {
          keep++;
        }
        if (keep >= bs.correct_order.length) { toast("이미 모든 조각이 올바른 순서입니다. 정답 확인을 눌러 보세요."); return; }
        const kept = placed[idx].slice(0, keep);
        const targetText = bs.correct_order[keep].toLowerCase();
        const nextCi = bs.chunks.findIndex((c, ci) => !kept.includes(ci) && c.toLowerCase() === targetText);
        if (nextCi >= 0) {
          placed[idx] = [...kept, nextCi];
          redraw(idx);
          toast(`힌트: ${keep + 1}번째 조각 "${bs.chunks[nextCi]}"을(를) 배치했습니다.`);
        }
      };
    });
    container.querySelectorAll("[data-bs-chk]").forEach((b) => {
      b.onclick = () => {
        const idx = parseInt(b.dataset.bsChk, 10);
        const bs = items[idx];
        const userOrder = placed[idx].map((ci) => bs.chunks[ci]);
        const ok = userOrder.join(" ").trim().toLowerCase() === bs.correct_order.join(" ").trim().toLowerCase();
        const fb = container.querySelector(`#bsFb_${idx}`);
        fb.innerHTML = `<div class="callout ${ok ? "teal" : "amber"}">
          <strong>${ok ? `${svgIcon("check", 14)} 완벽합니다` : `${svgIcon("x", 14)} 순서가 다릅니다`}</strong><br>
          정답: <strong>${esc(bs.full_sentence)}</strong><br>
          <span style="font-size:var(--t-caption)">${esc(bs.translation_ko)} — ${esc(bs.explanation_ko)}</span>
        </div>`;
        if (ok) {
          const wasDone = !!STATE.completed[bs.id];
          STATE.completed[bs.id] = true;
          clearQuestionMistake(bs.id);
          touchStudyDate();
          if (!wasDone) {
            addXp(10);
            playSfx("correct");
            popXpFloat(10, "문장 조립!", b);
          } else {
            playSfx("correct");
          }
          const cardEl = container.querySelector(`[data-bs-card="${idx}"]`);
          if (cardEl) cardEl.classList.add("sp-card-done");
          const nowDone = items.filter((x) => STATE.completed[x.id]).length;
          const bar = container.querySelector("#bsProgBar");
          if (bar) {
            bar.classList.toggle("all-done", nowDone >= 6);
            const t = bar.querySelector(".mcq-prog-txt");
            if (t) t.textContent = `${nowDone} / ${items.length}`;
            const f = bar.querySelector(".mcq-prog-track > i");
            if (f) f.style.width = `${items.length ? Math.round((nowDone / items.length) * 100) : 0}%`;
          }
          if (nowDone >= 6) {
            autoCompleteUnit(`W-BS-SET${UI.writingIdx.bsSet}`, { category: "writing", label: `Writing 문장 배열 Set ${UI.writingIdx.bsSet} (${nowDone}문항)` });
          }
          saveState();
        } else {
          playSfx("wrong");
          recordQuestionMistake(bs.id, { section: "Writing · Build a Sentence", stem: `${bs.lead_in} ___`, correctText: bs.full_sentence, explanation: bs.explanation_ko });
        }
      };
    });
  }

  // ==========================================================================
  // 7. SPEAKING LAB (Listen & Repeat + Take an Interview w/ Live Mic Recorder)
  // ==========================================================================
  function renderSpeaking(el) {
    const sp = DATA.speaking;
    el.innerHTML = `
      ${heroBannerHtml(
        "PART 4 · SPEAKING LAB",
        "Speaking Lab — 따라 말하기 · 0초 즉답 인터뷰",
        sp.section_intro.time_budget + " · 원어민 음성 → 비프음 → 마이크 실시간 녹음 & 되듣기",
        "assets/img/part_speaking.jpg"
      )}
      <div class="subtabs">
        <button class="subtab ${UI.speakingSub === "lr" ? "active" : ""}" data-ssub="lr">Listen & Repeat (${sp.listen_and_repeat.length}세트 · 42문장)</button>
        <button class="subtab ${UI.speakingSub === "ti" ? "active" : ""}" data-ssub="ti">Take an Interview (${sp.take_interview.length}세트 · 24문항)</button>
        <button class="subtab ${UI.speakingSub === "strategy" ? "active" : ""}" data-ssub="strategy">0초 즉답 공식 · 필러 · 도해</button>
      </div>
      <div id="speakingBody"></div>
    `;

    el.querySelectorAll("[data-ssub]").forEach((b) => {
      b.onclick = () => { AudioEngine.stop(); MicRecorder.stop(); UI.speakingSub = b.dataset.ssub; renderSpeaking(el); };
    });

    const body = el.querySelector("#speakingBody");
    if (UI.speakingSub === "strategy") {
      const si = sp.section_intro;
      body.innerHTML = `
        ${diagramCardHtml(DIAGRAMS[11].src, DIAGRAMS[11].title, "Part 4 Speaking")}
        <div class="card">
          <h3 class="card-title">${esc(si.interview_formula.title)}</h3>
          ${si.interview_formula.steps.map((st) => `<div class="callout teal"><div class="callout-head">${esc(st.step)}</div><div><strong>템플릿:</strong> ${esc(st.template)}</div><div style="font-size:var(--t-caption);color:var(--muted);margin-top:3px">예: ${esc(st.example)}</div></div>`).join("")}
        </div>
        <div class="card">
          <h3 class="card-title">Listen & Repeat 핵심 전략</h3>
          ${si.repeat_strategy.map((r) => `<div class="callout"><div class="callout-head">${esc(r.title)}</div>${esc(r.detail)}</div>`).join("")}
        </div>
        <div class="card">
          <h3 class="card-title">자연스러운 시간 벌기 · 전환 표현</h3>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>기능</th><th>실전 표현</th><th>뉘앙스</th></tr></thead>
              <tbody>${si.filler_phrases.map((f) => `<tr><td><strong>${esc(f.function)}</strong></td><td>${esc(f.en)}</td><td>${esc(f.ko)}</td></tr>`).join("")}</tbody>
            </table>
          </div>
        </div>
      `;
      return;
    }

    if (UI.speakingSub === "lr") {
      const list = sp.listen_and_repeat;
      const setObj = list[UI.speakingIdx.lr] || list[0];
      const lrPracticed = (STATE.unitAnswers[setObj.id] && Array.isArray(STATE.unitAnswers[setObj.id].practiced))
        ? STATE.unitAnswers[setObj.id].practiced
        : [];
      const markLrPracticed = (i, btnEl) => {
        if (!STATE.unitAnswers[setObj.id]) STATE.unitAnswers[setObj.id] = {};
        if (!Array.isArray(STATE.unitAnswers[setObj.id].practiced)) STATE.unitAnswers[setObj.id].practiced = [];
        const arr = STATE.unitAnswers[setObj.id].practiced;
        const isNew = !arr.includes(i);
        if (isNew) {
          arr.push(i);
          touchStudyDate();
          addXp(10);
          playSfx("correct");
          popXpFloat(10, "연습 완료!", btnEl);
          const cardEl = body.querySelector(`[data-lr-card="${i}"]`);
          if (cardEl) {
            cardEl.classList.add("sp-card-done");
            const bdg = cardEl.querySelector(".lr-done-badge");
            if (bdg) bdg.style.display = "inline-flex";
          }
          const bar = body.querySelector("#sLrProg");
          if (bar) {
            bar.classList.toggle("all-done", arr.length >= 3);
            const t = bar.querySelector(".mcq-prog-txt");
            if (t) t.textContent = `${arr.length} / ${setObj.sentences.length}`;
            const f = bar.querySelector(".mcq-prog-track > i");
            if (f) f.style.width = `${Math.round((arr.length / Math.max(1, setObj.sentences.length)) * 100)}%`;
          }
          saveResumeState({ lastTab: "speaking", lastLabel: `Speaking L&R Set ${UI.speakingIdx.lr + 1}`, lastDetail: `${arr.length} / ${setObj.sentences.length}문장 연습` });
          if (arr.length >= 3) {
            autoCompleteUnit(setObj.id, { category: "speaking", label: `Listen & Repeat Set ${UI.speakingIdx.lr + 1} (${arr.length}문장)` });
          }
          saveState();
        }
      };
      saveResumeState({ lastTab: "speaking", lastLabel: `Speaking L&R Set ${UI.speakingIdx.lr + 1}`, lastDetail: `${lrPracticed.length} / ${setObj.sentences.length}문장 연습` });
      body.innerHTML = `
        <div class="toolbar">
          <select id="sLrSel" style="flex:1;max-width:460px">
            ${list.map((x, i) => `<option value="${i}" ${i === UI.speakingIdx.lr ? "selected" : ""}>${STATE.completed[x.id] ? "[완료] " : ""}Set ${String(i + 1).padStart(2, "0")} · ${esc(x.scenario)} (${esc(x.scenario_ko)})</option>`).join("")}
          </select>
        </div>
        <div class="mcq-progress-bar ${lrPracticed.length >= 3 ? "all-done" : ""}" id="sLrProg">
          <span>연습 완료 <strong class="mcq-prog-txt">${lrPracticed.length} / ${setObj.sentences.length}</strong> (3문장 연습 시 자동 CLEAR)</span>
          <div class="mcq-prog-track"><i style="width:${Math.round((lrPracticed.length / Math.max(1, setObj.sentences.length)) * 100)}%"></i></div>
        </div>
        ${setObj.sentences.map((s, i) => {
          const isP = lrPracticed.includes(i);
          return `
          <div class="card${isP ? " sp-card-done" : ""}" data-lr-card="${i}" style="padding:15px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><span class="badge teal">#${s.num} · ${esc(s.level)}</span> <span class="badge">${s.word_count} words</span> <span class="badge success lr-done-badge" style="display:${isP ? "inline-flex" : "none"}">${svgIcon("check", 12)} 연습 완료</span></div>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button class="btn-teal btn-sm" data-lr-sim="${i}">${svgIcon("play", 13)} 듣고 바로 녹음(10초)</button>
                <button class="btn-secondary btn-sm" data-lr-play="${i}">${svgIcon("sound", 14)} 듣기만</button>
                <button class="btn-ghost btn-sm" data-lr-tog="${i}">문장·청크 보기</button>
              </div>
            </div>
            <div id="lrRecStatus_${i}" style="font-size:var(--t-caption);color:var(--muted);margin-bottom:6px"></div>
            <div id="lrAudioWrap_${i}"></div>
            <div id="lrText_${i}" style="display:none;margin-top:8px;padding:10px 12px;background:var(--surface-alt);border-radius:8px">
              <div style="font-size:var(--t-body-lg);font-weight:700;color:var(--navy)">${esc(s.text)}</div>
              <div style="font-size:var(--t-caption);color:var(--teal);margin-top:4px">청크: ${esc(s.chunks)}</div>
              <div style="font-size:var(--t-caption);color:var(--amber);margin-top:2px">강세: ${esc(s.stress_guide)} | 연음: ${esc(s.linking_tip)}</div>
              <div style="font-size:var(--t-caption);color:var(--muted);margin-top:2px">${esc(s.ko)}</div>
            </div>
          </div>`;
        }).join("")}
      `;
      const lrSetPad = String((UI.speakingIdx.lr || 0) + 1).padStart(2, "0");
      body.querySelector("#sLrSel").onchange = (e) => { UI.speakingIdx.lr = parseInt(e.target.value, 10); renderSpeaking(el); };
      body.querySelectorAll("[data-lr-play]").forEach((b) => {
        b.onclick = () => {
          const i = parseInt(b.dataset.lrPlay, 10);
          AudioEngine.speak(setObj.sentences[i].text, { audioId: `s_lr_${lrSetPad}_${String(i + 1).padStart(2, "0")}` });
          markLrPracticed(i, b);
        };
      });
      body.querySelectorAll("[data-lr-tog]").forEach((b) => {
        b.onclick = () => {
          const t = body.querySelector(`#lrText_${b.dataset.lrTog}`);
          t.style.display = t.style.display === "none" ? "block" : "none";
        };
      });
      body.querySelectorAll("[data-lr-sim]").forEach((b) => {
        b.onclick = () => {
          const i = parseInt(b.dataset.lrSim, 10);
          const s = setObj.sentences[i];
          const st = body.querySelector(`#lrRecStatus_${i}`);
          const wrap = body.querySelector(`#lrAudioWrap_${i}`);
          st.innerHTML = `${svgIcon("sound", 14)} 원어민 문장 재생 중… 끝나면 비프음 후 자동 녹음됩니다`;
          AudioEngine.speak(s.text, {
            audioId: `s_lr_${lrSetPad}_${String(i + 1).padStart(2, "0")}`,
            onend: () => {
              AudioEngine.beep(880, 200);
              setTimeout(() => {
                MicRecorder.start(10, (sec) => {
                  st.innerHTML = `<span class="rec-dot"></span> <strong>녹음 중… 남은 시간 ${sec}초</strong> <button class="btn-danger btn-sm" id="stopLr_${i}" style="margin-left:8px">녹음 끝내기</button>`;
                  const sb = body.querySelector(`#stopLr_${i}`);
                  if (sb) sb.onclick = () => MicRecorder.stop();
                }, (url) => {
                  st.innerHTML = `${svgIcon("check", 14)} 녹음 완료 · 원문과 내 녹음을 비교해 보세요`;
                  wrap.innerHTML = `<audio controls src="${url}" style="width:100%;height:38px;margin-top:4px"></audio>`;
                  body.querySelector(`#lrText_${i}`).style.display = "block";
                  markLrPracticed(i, b);
                }, (msg) => {
                  st.innerHTML = `<span style="color:var(--danger)">${esc(msg)}</span>`;
                });
              }, 260);
            },
          });
        };
      });
      return;
    }

    // Take an Interview
    const list = sp.take_interview;
    const setObj = list[UI.speakingIdx.ti] || list[0];
    const tiPracticed = (STATE.unitAnswers[setObj.id] && Array.isArray(STATE.unitAnswers[setObj.id].practiced))
      ? STATE.unitAnswers[setObj.id].practiced
      : [];
    const markTiPracticed = (i, btnEl) => {
      if (!STATE.unitAnswers[setObj.id]) STATE.unitAnswers[setObj.id] = {};
      if (!Array.isArray(STATE.unitAnswers[setObj.id].practiced)) STATE.unitAnswers[setObj.id].practiced = [];
      const arr = STATE.unitAnswers[setObj.id].practiced;
      if (!arr.includes(i)) {
        arr.push(i);
        touchStudyDate();
        addXp(25);
        playSfx("correct");
        popXpFloat(25, "인터뷰 완료!", btnEl);
      }
      autoCompleteUnit(setObj.id, { category: "speaking", label: `Interview Set ${UI.speakingIdx.ti + 1} · Q${i + 1}` });
      saveState();
    };
    saveResumeState({ lastTab: "speaking", lastLabel: `Interview Set ${UI.speakingIdx.ti + 1}`, lastDetail: `${tiPracticed.length} / ${setObj.questions.length}문항 연습` });
    body.innerHTML = `
      <div class="toolbar">
        <select id="sTiSel" style="flex:1;max-width:460px">
          ${list.map((x, i) => `<option value="${i}" ${i === UI.speakingIdx.ti ? "selected" : ""}>${STATE.completed[x.id] ? "[완료] " : ""}Interview ${String(i + 1).padStart(2, "0")} · ${esc(x.theme)} (${esc(x.theme_ko)})</option>`).join("")}
        </select>
        <button class="btn-secondary btn-sm" id="tiIntroPlay">${svgIcon("sound", 14)} 인터뷰 도입 듣기</button>
      </div>
      <div class="callout teal"><div class="callout-head">Interviewer Intro</div>${esc(setObj.researcher_intro)}</div>
      ${setObj.questions.map((q, i) => `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
            <span class="badge teal">Q${q.num} · ${esc(q.difficulty)}</span>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button class="btn-primary btn-sm" data-ti-sim="${i}">${svgIcon("play", 13)} 질문 듣고 0초 즉답 녹음 (45초)</button>
              <button class="btn-secondary btn-sm" data-ti-model="${i}">모범 스크립트 보기</button>
            </div>
          </div>
          <div style="font-size:var(--t-body-lg);font-weight:700;color:var(--navy)">${esc(q.prompt)}</div>
          <div style="font-size:var(--t-caption);color:var(--muted);margin-top:3px">${esc(q.prompt_ko)}</div>
          <div style="font-size:var(--t-caption);color:var(--amber);margin-top:5px">아이디어 출발점: ${esc(q.idea_starters.join("  /  "))}</div>
          <div id="tiRecStatus_${i}" style="margin-top:10px;font-size:var(--t-caption)"></div>
          <div id="tiAudioWrap_${i}"></div>
          <div id="tiModel_${i}" style="display:none;margin-top:12px">
            <div class="grid-2">
              <div class="callout">
                <div class="callout-head">Band 4.5 모범 스크립트 (${q.model_band45.word_count}w) <button class="btn-ghost btn-sm" data-say-ti="${esc(q.model_band45.script)}" aria-label="음성 듣기">${svgIcon("sound", 15)}</button></div>
                <div>${esc(q.model_band45.script)}</div>
                <div style="font-size:var(--t-caption);color:var(--muted);margin-top:5px">${esc(q.model_band45.ko)}</div>
              </div>
              <div class="callout teal">
                <div class="callout-head">Band 5.5 고득점 스크립트 (${q.model_band55.word_count}w) <button class="btn-ghost btn-sm" data-say-ti="${esc(q.model_band55.script)}" aria-label="음성 듣기">${svgIcon("sound", 15)}</button></div>
                <div>${esc(q.model_band55.script)}</div>
                <div style="font-size:var(--t-caption);color:var(--muted);margin-top:5px">${esc(q.model_band55.ko)}</div>
              </div>
            </div>
            <div style="font-size:var(--t-caption);color:var(--amber)">핵심 구어 표현: ${q.key_expressions.map((e) => `<strong>${esc(e.en)}</strong> (${esc(e.ko)})`).join("  |  ")}</div>
          </div>
        </div>
      `).join("")}
    `;

    const tiSetPad = String((UI.speakingIdx.ti || 0) + 1).padStart(2, "0");
    body.querySelector("#sTiSel").onchange = (e) => { UI.speakingIdx.ti = parseInt(e.target.value, 10); renderSpeaking(el); };
    body.querySelector("#tiIntroPlay").onclick = () => AudioEngine.speak(setObj.researcher_intro, { audioId: `s_ti_${tiSetPad}_intro` });
    body.querySelectorAll("[data-ti-model]").forEach((b) => {
      b.onclick = () => {
        const idx = parseInt(b.dataset.tiModel, 10);
        const bx = body.querySelector(`#tiModel_${idx}`);
        bx.style.display = bx.style.display === "none" ? "block" : "none";
        if (bx.style.display === "block") markTiPracticed(idx, b);
      };
    });
    body.querySelectorAll("[data-say-ti]").forEach((b) => {
      b.onclick = () => AudioEngine.speak(b.dataset.sayTi);
    });
    body.querySelectorAll("[data-ti-sim]").forEach((b) => {
      b.onclick = () => {
        const i = parseInt(b.dataset.tiSim, 10);
        const q = setObj.questions[i];
        const st = body.querySelector(`#tiRecStatus_${i}`);
        const wrap = body.querySelector(`#tiAudioWrap_${i}`);
        st.innerHTML = `${svgIcon("sound", 14)} 인터뷰어 질문 재생 중… 준비시간 0초, 끝나자마자 비프음 후 45초 녹음이 시작됩니다`;
        AudioEngine.speak(q.prompt, {
          audioId: `s_ti_${tiSetPad}_q${String(i + 1).padStart(2, "0")}`,
          onend: () => {
            AudioEngine.beep(880, 220);
            setTimeout(() => {
              MicRecorder.start(45, (sec) => {
                st.innerHTML = `<span class="rec-dot"></span> <strong>답변 녹음 중… 남은 시간 ${sec}초</strong> <button class="btn-danger btn-sm" id="stopTi_${i}" style="margin-left:8px">답변 종료</button>`;
                const sb = body.querySelector(`#stopTi_${i}`);
                if (sb) sb.onclick = () => MicRecorder.stop();
              }, (url) => {
                st.innerHTML = `${svgIcon("check", 14)} 45초 녹음 완료 · 내 녹음을 들으며 ① 결론이 첫 문장에 나왔는지 ② 구체 사례가 있었는지 ③ 3초 이상 멈추지 않았는지 점검하세요.`;
                wrap.innerHTML = `<audio controls src="${url}" style="width:100%;height:38px;margin-top:6px"></audio>`;
                markTiPracticed(i, b);
              }, (msg) => {
                st.innerHTML = `<span style="color:var(--danger)">${esc(msg)}</span>`;
              });
            }, 260);
          },
        });
      };
    });
  }

  // ==========================================================================
  // 8. FULL 2026 TIMED MOCK TEST
  // ==========================================================================
  function renderMock(el) {
    const mk = DATA.mock;
    el.innerHTML = `
      ${heroBannerHtml(
        "PART 5 · FULL MOCK TEST",
        mk.meta.title,
        mk.meta.subtitle,
        ""
      )}
      <div class="subtabs">
        <button class="subtab ${UI.mockSec === "overview" ? "active" : ""}" data-msec="overview">응시 안내·기록</button>
        <button class="subtab ${UI.mockSec === "reading" ? "active" : ""}" data-msec="reading">1. Reading (30분)</button>
        <button class="subtab ${UI.mockSec === "listening" ? "active" : ""}" data-msec="listening">2. Listening (29분)</button>
        <button class="subtab ${UI.mockSec === "writing" ? "active" : ""}" data-msec="writing">3. Writing (23분)</button>
        <button class="subtab ${UI.mockSec === "speaking" ? "active" : ""}" data-msec="speaking">4. Speaking (8분)</button>
        <button class="subtab ${UI.mockSec === "result" ? "active" : ""}" data-msec="result">성적 산출표</button>
      </div>
      <div id="mockBody"></div>
    `;

    el.querySelectorAll("[data-msec]").forEach((b) => {
      b.onclick = () => { AudioEngine.stop(); MicRecorder.stop(); clearActiveTimer(); UI.mockSec = b.dataset.msec; renderMock(el); };
    });

    const body = el.querySelector("#mockBody");
    if (UI.mockSec === "overview") {
      body.innerHTML = `
        <div class="card">
          <h3 class="card-title">2026-2027 토플 실전 모의고사 진행 방식 <span class="badge teal">총 90분 · 1–6 밴드 자동 환산</span></h3>
          <p style="margin-top:0">실제 시험과 동일하게 <strong>Reading(30분) → Listening(29분) → Writing(23분) → Speaking(8분)</strong> 순서로 진행하거나, 아래 카드에서 원하는 영역만 바로 선택해 응시할 수 있습니다. 리스닝·스피킹은 모두 <strong>원어민 스튜디오 음성(US·UK)</strong>으로 재생됩니다.</p>
          <div class="grid-2" style="margin:16px 0">
            <button class="mv-quick-tile" data-mjump="reading">
              <span class="mv-tile-dot dom-reading">${svgIcon("bookOpen", 18)}</span>
              <strong>Section 1 · Reading (30분)</strong>
              <span>CTW 2세트 · 일상 2세트 · 학술 2세트</span>
            </button>
            <button class="mv-quick-tile" data-mjump="listening">
              <span class="mv-tile-dot dom-listening">${svgIcon("headphones", 18)}</span>
              <strong>Section 2 · Listening (29분)</strong>
              <span>응답 8 · 대화 2 · 공지 2 · 학술강의 2 (원어민 음성)</span>
            </button>
            <button class="mv-quick-tile" data-mjump="writing">
              <span class="mv-tile-dot dom-writing">${svgIcon("penLine", 18)}</span>
              <strong>Section 3 · Writing (23분)</strong>
              <span>문장배열 10문항 · 이메일 1 · 학술토론 1</span>
            </button>
            <button class="mv-quick-tile" data-mjump="speaking">
              <span class="mv-tile-dot dom-speaking">${svgIcon("mic", 18)}</span>
              <strong>Section 4 · Speaking (8분)</strong>
              <span>따라 말하기 7문항 · 0초 즉답 인터뷰 4문항</span>
            </button>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button class="btn-primary" id="startMockR">Section 1 Reading부터 시작 →</button>
            <button class="btn-teal" id="goMockResult">현재 답안으로 채점·밴드 계산</button>
          </div>
        </div>
        ${STATE.mockHistory.length ? `
          <div class="card">
            <h3 class="card-title">누적 모의고사 성적 기록</h3>
            <div class="table-scroll">
              <table class="data-table">
                <thead><tr><th>응시일</th><th>Reading</th><th>Listening</th><th>Writing(BS)</th><th>추정 총점 밴드</th></tr></thead>
                <tbody>${STATE.mockHistory.map((h) => `<tr><td>${esc(h.date)}</td><td>${h.rPct}% (Band ${h.rBand})</td><td>${h.lPct}% (Band ${h.lBand})</td><td>${h.wPct}%</td><td><strong>Band ${h.estBand}</strong> (${esc(h.estLegacy)})</td></tr>`).join("")}</tbody>
              </table>
            </div>
          </div>
        ` : ""}
      `;
      body.querySelectorAll("[data-mjump]").forEach((b) => {
        b.onclick = () => { UI.mockSec = b.dataset.mjump; renderMock(el); };
      });
      body.querySelector("#startMockR").onclick = () => { UI.mockSec = "reading"; renderMock(el); };
      body.querySelector("#goMockResult").onclick = () => { UI.mockSec = "result"; renderMock(el); };
      return;
    }

    if (UI.mockSec === "reading") {
      const mr = mk.reading;
      body.innerHTML = `
        <div class="toolbar">
          <span class="timer-badge" id="mRTimer">30:00</span>
          <button class="btn-teal btn-sm" id="mRTimerBtn">30분 타이머 시작</button>
          <button class="btn-primary btn-sm" style="margin-left:auto" id="mRNext">Listening으로 이동 →</button>
        </div>
        ${mr.complete_the_words.map((item, idx) => {
          let htmlP = esc(item.passage_template);
          item.blanks.forEach((b) => {
            const key = `${item.id}_${b.num}`;
            const cur = UI.mockAns.ctw[key] || "";
            const slot = `<span class="ctw-slot"><span class="ctw-prefix">${esc(b.prefix)}</span><input type="text" class="ctw-input" data-mctw="${key}" value="${esc(cur)}" style="width:${Math.max(3, b.missing.length + 1)}ch" autocomplete="off" /></span>`;
            htmlP = htmlP.replace(`{{${b.num}}}`, slot);
          });
          return `<div class="card"><h3 class="card-title">CTW ${idx + 1} · ${esc(item.title)}</h3><div class="ctw-passage">${htmlP}</div></div>`;
        }).join("")}
        ${mr.daily_life.map((item, idx) => `
          <div class="card">
            <h3 class="card-title">Daily Life ${idx + 1} · ${esc(item.title)} <span class="badge teal">${esc(item.format)}</span></h3>
            <div class="doc-email-body" style="background:var(--surface-alt);border-radius:8px;margin-bottom:12px">${esc(item.body)}</div>
            ${renderMockMcqsHtml(item.questions)}
          </div>
        `).join("")}
        ${mr.academic_passages.map((item, idx) => `
          <div class="card">
            <h3 class="card-title">Academic Passage ${idx + 1} · ${esc(item.title)} <span class="badge teal">${esc(item.discipline)}</span></h3>
            <div class="passage-text">${item.paragraphs.map((p, i) => `<p><span class="badge" style="margin-right:6px">P${i + 1}</span>${esc(p)}</p>`).join("")}</div>
            ${renderMockMcqsHtml(item.questions)}
          </div>
        `).join("")}
      `;
      body.querySelector("#mRTimerBtn").onclick = () => startCountdown(body.querySelector("#mRTimer"), 1800, () => toast("Reading 30분 종료."));
      body.querySelector("#mRNext").onclick = () => { UI.mockSec = "listening"; renderMock(el); };
      body.querySelectorAll("[data-mctw]").forEach((inp) => {
        inp.oninput = () => { UI.mockAns.ctw[inp.dataset.mctw] = inp.value; };
      });
      bindMockMcqClicks(body);
      return;
    }

    if (UI.mockSec === "listening") {
      const ml = mk.listening;
      body.innerHTML = `
        <div class="toolbar">
          <span class="timer-badge" id="mLTimer">29:00</span>
          <button class="btn-teal btn-sm" id="mLTimerBtn">29분 타이머 시작</button>
          <button class="btn-primary btn-sm" style="margin-left:auto" id="mLNext">Writing으로 이동 →</button>
        </div>
        <div class="card">
          <h3 class="card-title">Listen and Choose a Response (${ml.choose_response.length}문항)</h3>
          ${ml.choose_response.map((it, i) => `
            <div class="mcq-card">
              <div style="display:flex;justify-content:space-between;margin-bottom:8px">
                <strong>Q${i + 1}. (${esc(it.context)})</strong>
                <button class="btn-teal btn-sm" data-ml-cr="${i}">${svgIcon("play", 13)} 질문 듣기</button>
              </div>
              ${it.options.map((o, oi) => `<button class="mcq-opt ${UI.mockAns.mcq[it.id] === oi ? "selected" : ""}" data-mmcq="${esc(it.id)}" data-mo="${oi}"><strong>(${OPT_LABELS[oi]})</strong><span>${esc(o)}</span></button>`).join("")}
            </div>
          `).join("")}
        </div>
        ${ml.conversations.map((cv, i) => `
          <div class="card">
            <h3 class="card-title">Conversation ${i + 1} · ${esc(cv.title)} <button class="btn-teal btn-sm" data-ml-cv="${i}">${svgIcon("play", 13)} 대화 재생</button></h3>
            ${renderMockMcqsHtml(cv.questions)}
          </div>
        `).join("")}
        ${ml.announcements.map((an, i) => `
          <div class="card">
            <h3 class="card-title">Announcement ${i + 1} · ${esc(an.title)} <button class="btn-teal btn-sm" data-ml-an="${i}">${svgIcon("play", 13)} 공지 재생</button></h3>
            ${renderMockMcqsHtml(an.questions)}
          </div>
        `).join("")}
        ${ml.academic_talks.map((at, i) => `
          <div class="card">
            <h3 class="card-title">Academic Talk ${i + 1} · ${esc(at.title)} <button class="btn-teal btn-sm" data-ml-at="${i}">${svgIcon("play", 13)} 강의 재생</button></h3>
            ${renderMockMcqsHtml(at.questions)}
          </div>
        `).join("")}
      `;
      body.querySelector("#mLTimerBtn").onclick = () => startCountdown(body.querySelector("#mLTimer"), 1740, () => toast("Listening 29분 종료."));
      body.querySelector("#mLNext").onclick = () => { UI.mockSec = "writing"; renderMock(el); };
      body.querySelectorAll("[data-ml-cr]").forEach((b) => {
        b.onclick = () => {
          const ci = +b.dataset.mlCr;
          AudioEngine.speak(ml.choose_response[ci].speaker_prompt, { audioId: `mk_cr_${String(ci + 1).padStart(2, "0")}` });
        };
      });
      body.querySelectorAll("[data-ml-cv]").forEach((b) => {
        b.onclick = () => {
          const ci = +b.dataset.mlCv;
          const pad = String(ci + 1).padStart(2, "0");
          AudioEngine.speakSequence(ml.conversations[ci].turns.map((t, ti) => ({
            audioId: `mk_cv_${pad}_t${String(ti + 1).padStart(2, "0")}`,
            voice: t.voice || (t.speaker === "Professor" ? "male" : "female"),
            text: t.text || t.text_en || "",
            pauseMs: 280,
          })));
        };
      });
      body.querySelectorAll("[data-ml-an]").forEach((b) => {
        b.onclick = () => {
          const ai = +b.dataset.mlAn;
          AudioEngine.speak(ml.announcements[ai].script, { audioId: `mk_an_${String(ai + 1).padStart(2, "0")}` });
        };
      });
      body.querySelectorAll("[data-ml-at]").forEach((b) => {
        b.onclick = () => {
          const ti = +b.dataset.mlAt;
          const pad = String(ti + 1).padStart(2, "0");
          AudioEngine.speakSequence(ml.academic_talks[ti].paragraphs.map((p, pi) => ({
            audioId: `mk_at_${pad}_p${String(pi + 1).padStart(2, "0")}`,
            voice: ti === 1 ? "female" : "male",
            text: typeof p === "string" ? p : (p.text_en || ""),
            pauseMs: 420,
          })));
        };
      });
      bindMockMcqClicks(body);
      return;
    }

    if (UI.mockSec === "writing") {
      const mw = mk.writing;
      body.innerHTML = `
        <div class="toolbar">
          <span class="timer-badge" id="mWTimer">23:00</span>
          <button class="btn-teal btn-sm" id="mWTimerBtn">23분 타이머 시작</button>
          <button class="btn-primary btn-sm" style="margin-left:auto" id="mWNext">Speaking으로 이동 →</button>
        </div>
        <div class="card"><h3 class="card-title">Build a Sentence (${mw.build_sentence.length}문항)</h3><div id="mBsList"></div></div>
        ${mw.write_email.map((em) => `
          <div class="card">
            <h3 class="card-title">Write an Email (7분) · ${esc(em.title)}</h3>
            <p style="white-space:pre-line">${esc(em.prompt_en)}</p>
            <textarea class="editor-area" id="mockEmBody" placeholder="이메일 답안을 작성하세요...">${esc(STATE.drafts[em.id]?.body || "")}</textarea>
          </div>
        `).join("")}
        ${mw.academic_discussion.map((ad) => `
          <div class="card">
            <h3 class="card-title">Academic Discussion (10분) · ${esc(ad.title)}</h3>
            <div class="callout"><strong>${esc(ad.professor.name)}:</strong> ${esc(ad.professor.prompt)}</div>
            <div class="callout teal"><strong>${esc(ad.student_a.name)}:</strong> ${esc(ad.student_a.post)}</div>
            <div class="callout amber"><strong>${esc(ad.student_b.name)}:</strong> ${esc(ad.student_b.post)}</div>
            <textarea class="editor-area" id="mockAdBody" placeholder="토론 게시글을 작성하세요...">${esc(STATE.drafts[ad.id]?.body || "")}</textarea>
          </div>
        `).join("")}
      `;
      body.querySelector("#mWTimerBtn").onclick = () => startCountdown(body.querySelector("#mWTimer"), 1380, () => toast("Writing 23분 종료."));
      body.querySelector("#mWNext").onclick = () => { UI.mockSec = "speaking"; renderMock(el); };
      renderBuildSentenceList(body.querySelector("#mBsList"), mw.build_sentence);
      const emTa = body.querySelector("#mockEmBody");
      if (emTa && mw.write_email[0]) emTa.oninput = () => { STATE.drafts[mw.write_email[0].id] = { body: emTa.value }; saveState(); };
      const adTa = body.querySelector("#mockAdBody");
      if (adTa && mw.academic_discussion[0]) adTa.oninput = () => { STATE.drafts[mw.academic_discussion[0].id] = { body: adTa.value }; saveState(); };
      return;
    }

    if (UI.mockSec === "speaking") {
      const ms = mk.speaking;
      const lr = ms.listen_and_repeat[0];
      const ti = ms.take_interview[0];
      body.innerHTML = `
        <div class="toolbar">
          <span class="timer-badge" id="mSTimer">08:00</span>
          <button class="btn-teal btn-sm" id="mSTimerBtn">8분 타이머 시작</button>
          <button class="btn-primary btn-sm" style="margin-left:auto" id="mSFinish">채점 및 밴드 성적 보기 →</button>
        </div>
        <div class="card">
          <h3 class="card-title">Listen and Repeat (7문항) · ${esc(lr.scenario)}</h3>
          ${lr.sentences.map((s, i) => `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);gap:8px">
              <span><strong>#${s.num}</strong> (${s.word_count} words)</span>
              <button class="btn-teal btn-sm" data-ms-lr="${i}">${svgIcon("play", 13)} 듣고 녹음(10초)</button>
            </div>
            <div id="msLrOut_${i}"></div>
          `).join("")}
        </div>
        <div class="card">
          <h3 class="card-title">Take an Interview (4문항) · ${esc(ti.theme)}</h3>
          ${ti.questions.map((q, i) => `
            <div style="padding:10px 0;border-bottom:1px solid var(--border)">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <strong>Q${q.num}. ${esc(q.prompt)}</strong>
                <button class="btn-primary btn-sm" data-ms-ti="${i}">${svgIcon("play", 13)} 0초 즉답 녹음(45초)</button>
              </div>
              <div id="msTiOut_${i}" style="margin-top:6px"></div>
            </div>
          `).join("")}
        </div>
      `;
      body.querySelector("#mSTimerBtn").onclick = () => startCountdown(body.querySelector("#mSTimer"), 480, () => toast("Speaking 8분 종료."));
      body.querySelector("#mSFinish").onclick = () => { UI.mockSec = "result"; renderMock(el); };
      body.querySelectorAll("[data-ms-lr]").forEach((b) => {
        b.onclick = () => {
          const i = +b.dataset.msLr;
          const out = body.querySelector(`#msLrOut_${i}`);
          AudioEngine.speak(lr.sentences[i].text, {
            audioId: `mk_lr_${String(i + 1).padStart(2, "0")}`,
            onend: () => {
              AudioEngine.beep();
              MicRecorder.start(10, (sec) => {
                out.innerHTML = `<span class="rec-dot"></span> 녹음 중 (${sec}초)… <button class="btn-danger btn-sm" id="stopMsLr_${i}" style="margin-left:6px">완료</button>`;
                const sb = body.querySelector(`#stopMsLr_${i}`);
                if (sb) sb.onclick = () => MicRecorder.stop();
              }, (url) => {
                out.innerHTML = `<audio controls src="${url}" style="width:100%;height:36px"></audio><div style="font-size:var(--t-caption);color:var(--teal)">원문: ${esc(lr.sentences[i].text)}</div>`;
              }, (msg) => {
                out.innerHTML = `<small style="color:var(--danger)">${esc(msg)}</small>`;
              });
            },
          });
        };
      });
      body.querySelectorAll("[data-ms-ti]").forEach((b) => {
        b.onclick = () => {
          const i = +b.dataset.msTi;
          const out = body.querySelector(`#msTiOut_${i}`);
          AudioEngine.speak(ti.questions[i].prompt, {
            audioId: `mk_ti_q${String(i + 1).padStart(2, "0")}`,
            onend: () => {
              AudioEngine.beep();
              MicRecorder.start(45, (sec) => {
                out.innerHTML = `<span class="rec-dot"></span> 녹음 중 (${sec}초)… <button class="btn-danger btn-sm" id="stopMsTi_${i}" style="margin-left:6px">완료</button>`;
                const sb = body.querySelector(`#stopMsTi_${i}`);
                if (sb) sb.onclick = () => MicRecorder.stop();
              }, (url) => {
                out.innerHTML = `<audio controls src="${url}" style="width:100%;height:36px"></audio>`;
              }, (msg) => {
                out.innerHTML = `<small style="color:var(--danger)">${esc(msg)}</small>`;
              });
            },
          });
        };
      });
      return;
    }

    // Result & Band Estimator
    const mr = mk.reading;
    const ml = mk.listening;
    const mw = mk.writing;
    let rRight = 0, rTotal = 0;
    mr.complete_the_words.forEach((it) => it.blanks.forEach((b) => {
      rTotal++;
      const v = (UI.mockAns.ctw[`${it.id}_${b.num}`] || "").trim().toLowerCase();
      if (v === b.missing.toLowerCase() || v === b.full_word.toLowerCase()) rRight++;
    }));
    [...mr.daily_life, ...mr.academic_passages].forEach((it) => it.questions.forEach((q) => {
      rTotal++;
      if (UI.mockAns.mcq[q.id] === q.answer) rRight++;
    }));

    let lRight = 0, lTotal = 0;
    ml.choose_response.forEach((q) => { lTotal++; if (UI.mockAns.mcq[q.id] === q.answer) lRight++; });
    [...ml.conversations, ...ml.announcements, ...ml.academic_talks].forEach((it) => it.questions.forEach((q) => {
      lTotal++;
      if (UI.mockAns.mcq[q.id] === q.answer) lRight++;
    }));

    let wBsRight = mw.build_sentence.filter((x) => STATE.completed[x.id]).length;
    const rPct = rTotal ? Math.round((rRight / rTotal) * 100) : 0;
    const lPct = lTotal ? Math.round((lRight / lTotal) * 100) : 0;
    const wPct = mw.build_sentence.length ? Math.round((wBsRight / mw.build_sentence.length) * 100) : 0;
    const rBand = bandFromPct(rPct);
    const lBand = bandFromPct(lPct);
    const wBand = bandFromPct(wPct);
    const sBand = STATE.sim.s || 4.0;
    const est = bandFromAvg((rBand + lBand + wBand + sBand) / 4);

    body.innerHTML = `
      <div class="card">
        <h3 class="card-title">실전 모의고사 제1회 자동 채점 결과</h3>
        <div class="grid-4" style="margin-bottom:14px">
          <div class="stat-card"><div class="stat-label">Reading</div><div class="stat-val">${rRight}/${rTotal}</div><div class="stat-sub">${rPct}% · Band ${rBand}</div></div>
          <div class="stat-card"><div class="stat-label">Listening</div><div class="stat-val">${lRight}/${lTotal}</div><div class="stat-sub">${lPct}% · Band ${lBand}</div></div>
          <div class="stat-card"><div class="stat-label">Writing (BS)</div><div class="stat-val">${wBsRight}/${mw.build_sentence.length}</div><div class="stat-sub">${wPct}% · 추정 Band ${wBand}</div></div>
          <div class="stat-card"><div class="stat-label">추정 총점</div><div class="stat-val" style="color:var(--teal)">Band ${est.band}</div><div class="stat-sub">≈ ${esc(est.legacy)}</div></div>
        </div>
        <button class="btn-primary" id="saveMockBtn">이 성적을 누적 기록에 저장</button>
        <p style="font-size:var(--t-caption);color:var(--muted);margin-top:8px">※ Speaking·Writing 서술형은 교재 PDF Part 5 모범답안과 비교하거나 채팅창에 답안을 붙여넣어 정밀 첨삭을 받으세요.</p>
      </div>
    `;
    body.querySelector("#saveMockBtn").onclick = () => {
      STATE.mockHistory.unshift({ date: todayKey(), rPct, rBand, lPct, lBand, wPct, estBand: est.band, estLegacy: est.legacy });
      autoCompleteUnit(`MOCK-D${STATE.questDay || 100}`, { category: "mock", label: `실전 모의고사 (Band ${est.band})`, xp: 50 });
      saveState();
      UI.mockSec = "overview";
      renderMock(el);
    };
  }

  function renderMockMcqsHtml(questions) {
    return questions.map((q, i) => `
      <div class="mcq-card">
        <div class="mcq-stem"><span class="badge" style="margin-right:6px">Q${i + 1}</span>${esc(q.stem)}</div>
        ${q.options.map((o, oi) => `<button class="mcq-opt ${UI.mockAns.mcq[q.id] === oi ? "selected" : ""}" data-mmcq="${esc(q.id)}" data-mo="${oi}"><strong>(${OPT_LABELS[oi]})</strong><span>${esc(o)}</span></button>`).join("")}
      </div>
    `).join("");
  }

  function bindMockMcqClicks(root) {
    root.querySelectorAll("[data-mmcq]").forEach((b) => {
      b.onclick = () => {
        const qid = b.dataset.mmcq;
        const oi = parseInt(b.dataset.mo, 10);
        UI.mockAns.mcq[qid] = oi;
        if (!STATE.unitAnswers.__mock__) STATE.unitAnswers.__mock__ = { ctw: {}, mcq: {}, bs: {} };
        STATE.unitAnswers.__mock__.mcq[qid] = oi;
        saveState();
        b.closest(".mcq-card").querySelectorAll(".mcq-opt").forEach((ob, idx) => ob.classList.toggle("selected", idx === oi));
      };
    });
  }

  // ==========================================================================
  // 9. MISTAKE NOTEBOOK & BOOKMARKS
  // ==========================================================================
  function renderMistakes(el) {
    const misWords = DATA.vocab.filter((w) => STATE.vocabMistakes.includes(w.id));
    const bmWords = DATA.vocab.filter((w) => STATE.bookmarks.includes(w.id));
    const qEntries = Object.entries(STATE.questionMistakes);

    el.innerHTML = `
      ${heroBannerHtml(
        "REVIEW · MISTAKES & BOOKMARKS",
        "오답노트 & 북마크 복습장",
        "틀린 단어와 문제, 하트를 눌러 저장한 핵심 어휘가 자동으로 모여 말해보카 퀴즈로 즉시 복습할 수 있습니다.",
        "",
        `<button class="btn-teal btn-sm" id="drillMisVocab" ${!misWords.length ? "disabled" : ""}>틀린 단어 퀴즈 (${misWords.length})</button>
         <button class="btn-primary btn-sm" id="drillBmVocab" ${!bmWords.length ? "disabled" : ""}>북마크 단어 퀴즈 (${bmWords.length})</button>`
      )}

      <div class="grid-2">
        <div class="card">
          <h3 class="card-title">틀린 단어 <span class="badge danger">${misWords.length}</span></h3>
          ${misWords.length ? misWords.map((w) => `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:9px 0;border-bottom:1px solid var(--border);gap:10px">
              <div><strong >${esc(w.word)}</strong> <span class="badge" style="margin-left:4px">Day ${w.day}</span><div style="font-size:0.86rem;color:var(--muted)">${esc(w.meaning_ko)}</div></div>
              <div style="display:flex;gap:5px">
                <button class="btn-ghost btn-sm" data-mis-say="${esc(w.example_conv || w.word)}" aria-label="음성 듣기">${svgIcon("sound", 15)}</button>
                <button class="btn-secondary btn-sm" data-clr-vw="${w.id}">해결됨</button>
              </div>
            </div>
          `).join("") : `
            <div class="thv-empty-inline">
              <div class="thv-empty-ico dom-mistakes">${svgIcon("rotateCcw", 20)}</div>
              <p>아직 틀린 단어가 없습니다. 말해보카 빈칸 퀴즈에서 틀린 단어는 이곳에 자동 누적됩니다.</p>
              <button class="btn-primary btn-sm" id="goVocabFromMis">말해보카 퀴즈 풀러 가기 →</button>
            </div>
          `}
        </div>

        <div class="card">
          <h3 class="card-title">북마크한 단어 <span class="badge">${bmWords.length}</span></h3>
          ${bmWords.length ? bmWords.map((w) => `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:9px 0;border-bottom:1px solid var(--border);gap:10px">
              <div><strong style="color:var(--mv-violet)">${esc(w.word)}</strong> <span class="badge teal" style="margin-left:4px">Day ${w.day}</span><div style="font-size:0.86rem;color:var(--muted)">${esc(w.meaning_ko)}</div></div>
              <div style="display:flex;gap:5px">
                <button class="btn-ghost btn-sm" data-mis-say="${esc(w.example_conv || w.word)}" aria-label="음성 듣기">${svgIcon("sound", 15)}</button>
                <button class="btn-ghost btn-sm" data-clr-bm="${w.id}">해제</button>
              </div>
            </div>
          `).join("") : `
            <div class="thv-empty-inline">
              <div class="thv-empty-ico dom-wordbook">${svgIcon("bookmark", 20)}</div>
              <p>북마크를 눌러 저장한 핵심 단어가 이곳에 모입니다.</p>
              <button class="btn-secondary btn-sm" id="goListFromBm">단어장 둘러보기 →</button>
            </div>
          `}
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">틀린 독해·듣기·문법 문제 <span class="badge amber">${qEntries.length}</span></h3>
        ${qEntries.length ? qEntries.map(([qid, info]) => `
          <div class="callout amber">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
              <div class="callout-head">[${esc(info.section)}] ${esc(qid)}</div>
              <button class="btn-ghost btn-sm" data-clr-qm="${esc(qid)}">복습 완료</button>
            </div>
            <div style="font-weight:600;margin:4px 0">${esc(info.stem)}</div>
            <div style="color:var(--teal);font-weight:700">정답: ${esc(info.correctText)}</div>
            <div style="font-size:var(--t-caption);margin-top:3px">${esc(info.explanation)}</div>
          </div>
        `).join("") : `
          <div class="thv-empty-inline">
            <div class="thv-empty-ico dom-reading">${svgIcon("bookOpen", 20)}</div>
            <p>누적된 문제 오답이 없습니다. 리딩·리스닝·라이팅 문제를 풀다 틀리면 해설과 함께 자동 저장됩니다.</p>
            <button class="btn-secondary btn-sm" id="goReadFromMis">Reading Lab 시작하기 →</button>
          </div>
        `}
      </div>
    `;

    el.querySelector("#drillMisVocab").onclick = () => { UI.vocabFilter = "mistakes"; UI.vocabMode = "malhae"; UI.mvIdx = 0; UI.mvSession = null; resetMvCardState(); setTab("vocab"); };
    el.querySelector("#drillBmVocab").onclick = () => { UI.vocabFilter = "bookmarks"; UI.vocabMode = "malhae"; UI.mvIdx = 0; UI.mvSession = null; resetMvCardState(); setTab("vocab"); };
    const gv = el.querySelector("#goVocabFromMis");
    if (gv) gv.onclick = () => { UI.vocabFilter = "day"; UI.vocabMode = "malhae"; setTab("vocab"); };
    const gl = el.querySelector("#goListFromBm");
    if (gl) gl.onclick = () => { UI.vocabFilter = "day"; UI.vocabMode = "list"; setTab("vocab"); };
    const gr = el.querySelector("#goReadFromMis");
    if (gr) gr.onclick = () => setTab("reading");
    el.querySelectorAll("[data-mis-say]").forEach((b) => { b.onclick = () => AudioEngine.speak(b.dataset.misSay); });
    el.querySelectorAll("[data-clr-vw]").forEach((b) => {
      b.onclick = () => { STATE.vocabMistakes = STATE.vocabMistakes.filter((id) => id !== b.dataset.clrVw); saveState(); renderMistakes(el); };
    });
    el.querySelectorAll("[data-clr-bm]").forEach((b) => {
      b.onclick = () => { toggleBookmark(b.dataset.clrBm); renderMistakes(el); };
    });
    el.querySelectorAll("[data-clr-qm]").forEach((b) => {
      b.onclick = () => { clearQuestionMistake(b.dataset.clrQm); renderMistakes(el); };
    });
  }

  // ==========================================================================
  // 10. PERSONAL WORDBOOK, WORD-CLICK STUDY SHEET & CLOUD SYNC (D1)
  // ==========================================================================
  function customToQuizWord(c) {
    const word = String(c.word || "").trim();
    const safeEx = c.example_en && c.example_en.toLowerCase().includes(word.toLowerCase())
      ? c.example_en
      : `In this context, "${word}" is an important vocabulary word to remember.`;
    const safeExKo = c.example_ko || (c.meaning_ko ? `이 문맥에서 '${c.meaning_ko}'의 뜻으로 쓰입니다.` : "문맥 속에서 의미를 확인해 보세요.");
    return {
      id: c.id,
      word,
      ipa: c.ipa || "",
      pos: c.pos || "단어",
      meaning_ko: c.meaning_ko || "(뜻 직접 입력)",
      core_image_ko: c.core_image_ko || c.def_en || "",
      example_conv: safeEx,
      example_conv_ko: safeExKo,
      example_acad: safeEx,
      example_acad_ko: safeExKo,
      example_en: safeEx,
      example_ko: safeExKo,
      synonyms: Array.isArray(c.synonyms) ? c.synonyms : [],
      day: 0,
      isCustom: true,
      source: c.source || "지문 추가",
    };
  }

  function getMyWordbookItems() {
    const customItems = (STATE.customVocab || []).map((c) => ({
      kind: "custom",
      id: c.id,
      word: c.word,
      ipa: c.ipa || "",
      pos: c.pos || "",
      meaning_ko: c.meaning_ko || "",
      example_en: c.example_en || "",
      example_ko: c.example_ko || "",
      context_en: c.context_en || c.example_en || "",
      dictSenses: Array.isArray(c.dictSenses) ? c.dictSenses : [],
      examples: Array.isArray(c.examples) ? c.examples : [],
      synonyms: Array.isArray(c.synonyms) ? c.synonyms : [],
      antonyms: Array.isArray(c.antonyms) ? c.antonyms : [],
      core_image_ko: c.core_image_ko || "",
      source: c.source || "문제에서 추가",
      addedAt: c.addedAt || 0,
      quizWord: customToQuizWord(c),
    }));
    const bmItems = (DATA ? DATA.vocab : [])
      .filter((w) => (STATE.bookmarks || []).includes(w.id))
      .map((w) => ({
        kind: "bookmark",
        id: w.id,
        word: w.word,
        ipa: w.ipa || "",
        pos: w.pos || "",
        meaning_ko: w.meaning_ko || "",
        example_en: w.example_conv || w.example_en || "",
        example_ko: w.example_conv_ko || w.example_ko || "",
        source: `토플 1,500 · Day ${w.day}`,
        addedAt: 0,
        quizWord: w,
      }));
    return [...customItems.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)), ...bmItems];
  }

  const hasHangul = (s) => /[가-힣]/.test(String(s || ""));
  const DICT_POS_KO = {
    noun: "명사",
    verb: "동사",
    adjective: "형용사",
    adverb: "부사",
    preposition: "전치사",
    conjunction: "접속사",
    pronoun: "대명사",
    interjection: "감탄사",
    determiner: "한정사",
    exclamation: "감탄사",
  };
  const DICT_POS_EN_FROM_KO = {
    "명사": "noun",
    "동사": "verb",
    "형용사": "adjective",
    "부사": "adverb",
    "전치사": "preposition",
    "접속사": "conjunction",
    "대명사": "pronoun",
    "감탄사": "interjection",
    "한정사": "determiner",
  };
  const DICT_IRREGULAR_MAP = {
    children: "child", went: "go", gone: "go", rebuilt: "rebuild", built: "build",
    better: "good", best: "good", worse: "bad", worst: "bad", held: "hold",
    kept: "keep", led: "lead", found: "find", taken: "take", took: "take",
    given: "give", gave: "give", grown: "grow", grew: "grow", known: "know",
    knew: "know", shown: "show", showed: "show", written: "write", wrote: "write",
    spoken: "speak", spoke: "speak", broken: "break", broke: "break", chosen: "choose",
    chose: "choose", fallen: "fall", fell: "fall", seen: "see", saw: "see",
    made: "make", said: "say", told: "tell", thought: "think", brought: "bring",
    bought: "buy", caught: "catch", taught: "teach", sought: "seek", fought: "fight",
    lost: "lose", paid: "pay", met: "meet", slept: "sleep", dealt: "deal",
    people: "person", men: "man", women: "woman", teeth: "tooth", feet: "foot",
    mice: "mouse", fungi: "fungus", bacteria: "bacterium", phenomena: "phenomenon",
    criteria: "criterion", analyses: "analysis", hypotheses: "hypothesis", crises: "crisis",
    panicking: "panic", panicked: "panic", mimicking: "mimic", mimicked: "mimic",
  };

  function getDictLemmaCandidates(raw) {
    const clean = String(raw || "").trim().toLowerCase().replace(/^[^a-z]+|[^a-z]+$/gi, "");
    if (!clean) return [];
    const cands = [clean];
    const push = (w) => { if (w && w.length >= 2 && !cands.includes(w)) cands.push(w); };
    if (DICT_IRREGULAR_MAP[clean]) push(DICT_IRREGULAR_MAP[clean]);
    if (clean.includes("-")) push(clean.replace(/-/g, " "));
    if (clean.endsWith("ies") && clean.length > 4) push(clean.slice(0, -3) + "y");
    if (clean.endsWith("ied") && clean.length > 4) push(clean.slice(0, -3) + "y");
    if (clean.endsWith("ves") && clean.length > 4) {
      push(clean.slice(0, -3) + "f");
      push(clean.slice(0, -3) + "fe");
    }
    if (clean.endsWith("es") && clean.length > 3) push(clean.slice(0, -2));
    if (clean.endsWith("s") && !clean.endsWith("ss") && clean.length > 3) push(clean.slice(0, -1));
    if (clean.endsWith("ed") && clean.length > 4) {
      push(clean.slice(0, -2));
      push(clean.slice(0, -1));
      if (clean.length > 5 && clean[clean.length - 3] === clean[clean.length - 4]) push(clean.slice(0, -3));
      if (clean.endsWith("cked") && clean.length > 5) push(clean.slice(0, -3));
    }
    if (clean.endsWith("ing") && clean.length > 5) {
      push(clean.slice(0, -3));
      push(clean.slice(0, -3) + "e");
      if (clean.length > 6 && clean[clean.length - 4] === clean[clean.length - 5]) push(clean.slice(0, -4));
      if (clean.endsWith("cking") && clean.length > 6) push(clean.slice(0, -4));
    }
    if (clean.endsWith("ier") && clean.length > 4) push(clean.slice(0, -3) + "y");
    if (clean.endsWith("iest") && clean.length > 5) push(clean.slice(0, -4) + "y");
    if (clean.endsWith("er") && clean.length > 4) {
      push(clean.slice(0, -2));
      push(clean.slice(0, -1));
      if (clean.length > 5 && clean[clean.length - 3] === clean[clean.length - 4]) push(clean.slice(0, -3));
    }
    if (clean.endsWith("est") && clean.length > 5) {
      push(clean.slice(0, -3));
      push(clean.slice(0, -2));
      if (clean.length > 6 && clean[clean.length - 4] === clean[clean.length - 5]) push(clean.slice(0, -4));
    }
    if (clean.endsWith("ly") && clean.length > 4) push(clean.slice(0, -2));
    if (clean.endsWith("ily") && clean.length > 5) push(clean.slice(0, -3) + "y");
    return cands.slice(0, 8);
  }

  function findInMasterVocab(raw) {
    if (!DATA || !Array.isArray(DATA.vocab)) return null;
    const clean = String(raw || "").trim().toLowerCase().replace(/^[^a-z]+|[^a-z]+$/gi, "");
    if (clean.length < 2) return null;
    const cands = getDictLemmaCandidates(clean);
    for (const c of cands) {
      const hit = DATA.vocab.find((w) => w.word && w.word.toLowerCase() === c);
      if (hit) return hit;
    }
    return null;
  }

  function findInCustomVocab(raw) {
    const clean = String(raw || "").trim().toLowerCase();
    return (STATE.customVocab || []).find((c) => c.word && c.word.toLowerCase() === clean) || null;
  }

  function renderDictSensesHtml(senses, synonyms, antonyms) {
    const groups = Array.isArray(senses) ? senses : [];
    const synHtml = (Array.isArray(synonyms) && synonyms.length)
      ? `<div style="font-size:0.8rem;color:var(--mv-emerald);margin-top:8px;font-weight:600">유의어: ${esc(synonyms.join(" · "))}</div>`
      : "";
    const antHtml = (Array.isArray(antonyms) && antonyms.length)
      ? `<div style="font-size:0.8rem;color:var(--danger);margin-top:4px;font-weight:600">반의어: ${esc(antonyms.join(" · "))}</div>`
      : "";
    if (!groups.length) return synHtml + antHtml;
    const html = groups.map((g) => {
      const posLabel = g.pos_ko || g.pos || "뜻";
      const terms = Array.isArray(g.ko_terms) && g.ko_terms.length ? g.ko_terms.join(", ") : "";
      const defs = Array.isArray(g.defs) ? g.defs : [];
      return `
        <div class="ws-sense-group">
          <div class="ws-sense-head">
            <span class="badge teal">${esc(posLabel)}</span>
            ${terms ? `<span class="ws-sense-terms">${esc(terms)}</span>` : ""}
          </div>
          ${defs.length ? `
            <ol class="ws-def-list">
              ${defs.map((d) => `
                <li class="ws-def-item">
                  ${d.ko ? `<div class="ws-def-ko">${esc(d.ko)}</div>` : ""}
                  ${d.en ? `<div class="ws-def-en">${esc(d.en)}</div>` : ""}
                  ${d.example ? `<div class="ws-def-ex">예: ${esc(d.example)}</div>` : ""}
                </li>
              `).join("")}
            </ol>
          ` : ""}
        </div>
      `;
    }).join("");
    return html + synHtml + antHtml;
  }

  async function dictFetchJson(url, ms = 4000) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
    try {
      const r = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
      if (!r.ok) return null;
      return await r.json().catch(() => null);
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function dictSensesHaveHangul(senses) {
    return Array.isArray(senses) && senses.some((g) =>
      (Array.isArray(g.ko_terms) && g.ko_terms.some(hasHangul)) ||
      (Array.isArray(g.defs) && g.defs.some((d) => hasHangul(d && d.ko)))
    );
  }

  function cleanDictKoText(raw) {
    return String(raw || "")
      .replace(/\(\s*(?:→|↔|=|약어)[^)]*\)/g, "")
      .replace(/\(\s*\)/g, "")
      .replace(/\s*,\s*$/g, "")
      .replace(/\.+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  async function lookupWordExternal(word) {
    const clean = String(word || "").trim().toLowerCase().replace(/^[^a-z]+|[^a-z]+$/gi, "");
    if (!clean) {
      return { baseWord: "", ipa: "", pos: "", def_en: "", example_en: "", examples: [], synonyms: [], antonyms: [], meaning_ko: "", dictSenses: [] };
    }
    if (!UI.dictMemCache) UI.dictMemCache = {};
    const cached = UI.dictMemCache[clean];
    if (cached && hasHangul(cached.meaning_ko)) {
      return JSON.parse(JSON.stringify(cached));
    }

    const out = {
      baseWord: clean,
      ipa: "",
      pos: "",
      def_en: "",
      example_en: "",
      examples: [],
      synonyms: [],
      antonyms: [],
      meaning_ko: "",
      dictSenses: [],
    };
    const safe = encodeURIComponent(clean);
    const lemmaCands = getDictLemmaCandidates(clean);

    // 1st priority: Cloudflare Worker rich dictionary endpoint (/api/dict)
    const j = await dictFetchJson(`${CLOUD_API_BASE}/api/dict?word=${safe}`, 3500);
    if (j && j.ok) {
      out.baseWord = j.baseWord || out.baseWord;
      out.ipa = j.ipa || "";
      out.pos = j.pos || "";
      if (hasHangul(j.meaning_ko)) out.meaning_ko = cleanDictKoText(j.meaning_ko);
      out.dictSenses = Array.isArray(j.dictSenses) ? j.dictSenses : [];
      out.synonyms = Array.isArray(j.synonyms) ? j.synonyms : [];
      out.antonyms = Array.isArray(j.antonyms) ? j.antonyms : [];
      out.examples = Array.isArray(j.examples) ? j.examples : [];
      const d0 = out.dictSenses[0] && out.dictSenses[0].defs && out.dictSenses[0].defs[0];
      if (d0) {
        out.def_en = d0.en || "";
        out.example_en = d0.example || out.examples[0] || "";
      } else if (out.examples[0]) {
        out.example_en = out.examples[0];
      }
      // ONLY early-return when Worker returned a real Hangul Korean meaning AND senses
      if (hasHangul(out.meaning_ko) && out.dictSenses.length > 0) {
        out.pos = DICT_POS_KO[String(out.pos || "").toLowerCase()] || out.pos;
        UI.dictMemCache[clean] = JSON.parse(JSON.stringify(out));
        return out;
      }
    }

    // 2nd priority (Browser CORS fallback chain): Google Translate GTX + DictionaryAPI.dev in parallel
    const fetchGtxDict = async (q) => {
      const trData = await dictFetchJson(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ko&dt=t&dt=bd&q=${encodeURIComponent(q)}`, 4500);
      let primaryKo = "";
      const koByPos = {};
      const extraSyns = [];
      if (Array.isArray(trData)) {
        if (Array.isArray(trData[0])) {
          const joined = trData[0].map((seg) => (seg && seg[0]) || "").join("").trim();
          if (hasHangul(joined)) primaryKo = cleanDictKoText(joined);
        }
        if (Array.isArray(trData[1])) {
          for (const group of trData[1]) {
            const rawPos = String(group[0] || "").trim().toLowerCase();
            const pos = DICT_POS_EN_FROM_KO[rawPos] || rawPos;
            const terms = Array.isArray(group[1])
              ? group[1].map((t) => cleanDictKoText(t)).filter(hasHangul).slice(0, 6)
              : [];
            if (pos && terms.length) koByPos[pos] = terms;
            if (Array.isArray(group[2])) {
              for (const row of group[2].slice(0, 4)) {
                if (Array.isArray(row[1])) {
                  for (const s of row[1].slice(0, 4)) {
                    const sv = String(s).trim().toLowerCase();
                    if (sv && sv !== clean && sv !== out.baseWord && !extraSyns.includes(sv)) extraSyns.push(sv);
                  }
                }
              }
            }
          }
        }
      }
      return { primaryKo, koByPos, extraSyns };
    };

    const fetchDictApiClient = async (cands) => {
      for (const cand of cands) {
        const arr = await dictFetchJson(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cand)}`, 3500);
        if (Array.isArray(arr) && arr[0]) return { cand, entry: arr[0] };
      }
      return null;
    };

    const fetchKoWiktionaryClient = async (cands) => {
      for (const wc of cands.slice(0, 4)) {
        const wk = await dictFetchJson(`https://ko.wiktionary.org/w/api.php?action=query&titles=${encodeURIComponent(wc)}&prop=extracts&explaintext=1&format=json&origin=*`, 4000);
        const pages = Object.values((wk && wk.query && wk.query.pages) || {});
        const extract = String((pages[0] && pages[0].extract) || "");
        if (!extract) continue;
        const enMatch = extract.match(/==\s*영어\s*==([\s\S]*?)(?:\n==[^=]|$)/);
        if (!enMatch) continue;
        const section = enMatch[1];
        const ipaMatch = section.match(/IPA\s*\[([^\]]+)\]/);
        const ipa = ipaMatch ? `/${ipaMatch[1].trim()}/` : "";
        const groups = [];
        const subRe = /===\s*([^=\n]+?)\s*===([\s\S]*?)(?=\n===[^=]|$)/g;
        let sm;
        while ((sm = subRe.exec(section)) !== null) {
          const mPos = sm[1].trim().match(/(명사|동사|형용사|부사|전치사|접속사|대명사|감탄사|한정사)/);
          if (!mPos) continue;
          const posKo = mPos[1];
          const lines = sm[2]
            .split("\n")
            .map((l) => l.replace(/^\s*(?:\d+[.)]|[*#•\-:])\s*/, "").trim())
            .filter((l) => {
              if (!l || !hasHangul(l) || l.length > 90) return false;
              if (/^(어원|발음|유의어|반의어|파생어|번역|참고|활용|참조)/.test(l)) return false;
              if (/참조\s*:/.test(l)) return false;
              // Skip bilingual example sentences like "A beaver is a rodent. - 비버는 설치류이다."
              if (/^[A-Z][A-Za-z\s',."\-()?!]{10,}(?:[.\-]\s*|\s+)[가-힣]/.test(l)) return false;
              if (/^[A-Za-z'’\-]+\s*의\s*(?:복수|과거|과거분사|현재분사|비교급|최상급|3인칭|단수)/.test(l)) return false;
              return true;
            })
            .slice(0, 3)
            .map((l) => cleanDictKoText(l))
            .filter((l) => l && hasHangul(l));
          if (lines.length) {
            groups.push({
              pos: DICT_POS_EN_FROM_KO[posKo] || posKo,
              pos_ko: posKo,
              ko_terms: lines,
              defs: lines.map((ko) => ({ en: "", ko, example: "" })),
            });
          }
        }
        if (groups.length) return { cand: wc, ipa, groups };
      }
      return null;
    };

    const needDictApi = !out.dictSenses.length || !out.ipa;
    const [gtxRes, dictRes] = await Promise.all([
      hasHangul(out.meaning_ko) && dictSensesHaveHangul(out.dictSenses)
        ? Promise.resolve({ primaryKo: "", koByPos: {}, extraSyns: [] })
        : fetchGtxDict(clean),
      needDictApi ? fetchDictApiClient(lemmaCands) : Promise.resolve(null),
    ]);

    if (dictRes && dictRes.entry) {
      const entry = dictRes.entry;
      out.baseWord = dictRes.cand || out.baseWord;
      if (!out.ipa) out.ipa = entry.phonetic || (entry.phonetics || []).find((p) => p && p.text)?.text || "";
      if (!out.dictSenses.length) {
        const senses = [];
        const syns = [...out.synonyms];
        const ants = [...out.antonyms];
        const exs = [...out.examples];
        for (const m of (entry.meanings || []).slice(0, 4)) {
          const pos = String(m.partOfSpeech || "").toLowerCase();
          const defs = [];
          for (const d of (m.definitions || []).slice(0, 3)) {
            if (d.definition) defs.push({ en: d.definition, ko: "", example: d.example || "" });
            if (d.example && !exs.includes(d.example)) exs.push(d.example);
            for (const s of (d.synonyms || [])) if (s && !syns.includes(s)) syns.push(s);
            for (const a of (d.antonyms || [])) if (a && !ants.includes(a)) ants.push(a);
          }
          for (const s of (m.synonyms || [])) if (s && !syns.includes(s)) syns.push(s);
          for (const a of (m.antonyms || [])) if (a && !ants.includes(a)) ants.push(a);
          if (defs.length) senses.push({ pos, pos_ko: DICT_POS_KO[pos] || pos, ko_terms: [], defs });
        }
        out.dictSenses = senses;
        out.examples = exs.slice(0, 5);
        out.synonyms = syns.slice(0, 8);
        out.antonyms = ants.slice(0, 6);
      }
    }

    // Merge GTX POS Korean terms into dictSenses
    const koByPos = (gtxRes && gtxRes.koByPos) || {};
    for (const grp of out.dictSenses) {
      const posKey = String(grp.pos || "").toLowerCase();
      grp.pos_ko = DICT_POS_KO[posKey] || grp.pos_ko || posKey || "뜻";
      if ((!Array.isArray(grp.ko_terms) || !grp.ko_terms.some(hasHangul)) && koByPos[posKey]) {
        grp.ko_terms = koByPos[posKey];
      }
    }
    for (const [pos, terms] of Object.entries(koByPos)) {
      if (!out.dictSenses.some((s) => String(s.pos || "").toLowerCase() === pos)) {
        out.dictSenses.push({ pos, pos_ko: DICT_POS_KO[pos] || pos, ko_terms: terms, defs: [] });
      }
    }
    if (gtxRes && gtxRes.extraSyns && gtxRes.extraSyns.length) {
      out.synonyms = Array.from(new Set([...out.synonyms, ...gtxRes.extraSyns])).slice(0, 8);
    }

    // Build concise Hangul meaning_ko if still missing
    if (!hasHangul(out.meaning_ko)) {
      const picked = [];
      const addKo = (v) => {
        const c = cleanDictKoText(v);
        if (!c || !hasHangul(c) || picked.includes(c)) return;
        picked.push(c);
      };
      if (gtxRes && gtxRes.primaryKo) addKo(gtxRes.primaryKo);
      for (const grp of out.dictSenses) {
        if (Array.isArray(grp.ko_terms)) {
          for (const t of grp.ko_terms) {
            addKo(t);
            if (picked.length >= 3) break;
          }
        }
        if (picked.length >= 3) break;
      }
      if (picked.length) out.meaning_ko = picked.slice(0, 3).join(", ");
    }

    // 3rd priority: Korean Wiktionary CORS fallback
    if (!hasHangul(out.meaning_ko) || !out.dictSenses.length) {
      const wkRes = await fetchKoWiktionaryClient(lemmaCands);
      if (wkRes && wkRes.groups.length) {
        if (!out.ipa && wkRes.ipa) out.ipa = wkRes.ipa;
        if (!out.dictSenses.length) {
          out.dictSenses = wkRes.groups;
        } else {
          for (const wg of wkRes.groups) {
            const match = out.dictSenses.find((s) => String(s.pos || "").toLowerCase() === wg.pos);
            if (match) {
              if (!Array.isArray(match.ko_terms) || !match.ko_terms.some(hasHangul)) match.ko_terms = wg.ko_terms;
              if (Array.isArray(match.defs)) {
                wg.defs.forEach((wd, i) => {
                  if (match.defs[i] && !hasHangul(match.defs[i].ko)) match.defs[i].ko = wd.ko;
                });
              }
            } else {
              out.dictSenses.push(wg);
            }
          }
        }
        if (!hasHangul(out.meaning_ko)) {
          out.meaning_ko = wkRes.groups[0].ko_terms.slice(0, 2).join(", ");
        }
      }
    }

    // 4th priority: MyMemory CORS fallback
    if (!hasHangul(out.meaning_ko)) {
      const mj = await dictFetchJson(`https://api.mymemory.translated.net/get?q=${safe}&langpair=en|ko`, 3500);
      const txt = mj && mj.responseData && mj.responseData.translatedText;
      if (txt && !/MYMEMORY WARNING/i.test(txt) && hasHangul(txt)) {
        out.meaning_ko = cleanDictKoText(txt);
      }
    }

    // Batch-translate up to 6 English-only definitions inside dictSenses via GTX
    const defsToTr = [];
    for (const grp of out.dictSenses) {
      for (const d of (grp.defs || [])) {
        if (d && d.en && !hasHangul(d.ko) && defsToTr.length < 6) defsToTr.push(d);
      }
    }
    if (defsToTr.length) {
      const joined = defsToTr.map((d) => String(d.en).replace(/\n+/g, " ")).join("\n");
      const bj = await dictFetchJson(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ko&dt=t&q=${encodeURIComponent(joined)}`, 4500);
      if (Array.isArray(bj) && Array.isArray(bj[0])) {
        const fullKo = bj[0].map((seg) => (seg && seg[0]) || "").join("");
        const lines = fullKo.split("\n");
        defsToTr.forEach((d, idx) => {
          const line = (lines[idx] || "").trim();
          if (hasHangul(line)) d.ko = line;
        });
      }
    }

    const firstPos = out.dictSenses[0] ? String(out.dictSenses[0].pos || "").toLowerCase() : String(out.pos || "").toLowerCase();
    out.pos = DICT_POS_KO[firstPos] || (out.dictSenses[0] && out.dictSenses[0].pos_ko) || out.pos || "";
    const d0 = out.dictSenses[0] && out.dictSenses[0].defs && out.dictSenses[0].defs[0];
    if (d0) {
      if (!out.def_en) out.def_en = d0.en || "";
      if (!out.example_en) out.example_en = d0.example || out.examples[0] || "";
    } else if (!out.example_en && out.examples[0]) {
      out.example_en = out.examples[0];
    }

    if (hasHangul(out.meaning_ko)) {
      UI.dictMemCache[clean] = JSON.parse(JSON.stringify(out));
    }
    return out;
  }

  function extractWordAndSentenceAtPoint(e) {
    let node = null;
    let offset = 0;
    if (document.caretRangeFromPoint) {
      const range = document.caretRangeFromPoint(e.clientX, e.clientY);
      if (range) { node = range.startContainer; offset = range.startOffset; }
    } else if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(e.clientX, e.clientY);
      if (pos) { node = pos.offsetNode; offset = pos.offset; }
    }
    if (!node || node.nodeType !== Node.TEXT_NODE) return null;
    const text = node.textContent || "";
    if (!text.trim()) return null;
    let start = offset;
    let end = offset;
    const isWordCh = (ch) => /[A-Za-z'-]/.test(ch);
    if (offset > 0 && !isWordCh(text[offset]) && isWordCh(text[offset - 1])) start = end = offset - 1;
    if (!isWordCh(text[start] || "")) return null;
    while (start > 0 && isWordCh(text[start - 1])) start--;
    while (end < text.length && isWordCh(text[end])) end++;
    const word = text.slice(start, end).replace(/^['-]+|['-]+$/g, "");
    if (!/^[A-Za-z][A-Za-z'-]{1,28}$/.test(word)) return null;

    // Extract surrounding sentence for context
    const blockEl = node.parentElement && node.parentElement.closest("p, div, li, span.passage-text, button.mcq-opt");
    const full = (blockEl && blockEl.textContent) || text;
    const idx = full.indexOf(word);
    let sentence = "";
    if (idx >= 0) {
      const before = full.slice(0, idx);
      const after = full.slice(idx);
      const sStart = Math.max(before.lastIndexOf(".") + 1, before.lastIndexOf("!") + 1, before.lastIndexOf("?") + 1, 0);
      const endHits = [after.indexOf("."), after.indexOf("!"), after.indexOf("?")].filter((n) => n >= 0);
      const sEnd = endHits.length ? idx + Math.min(...endHits) + 1 : Math.min(full.length, idx + 140);
      sentence = full.slice(sStart, sEnd).replace(/^P\d+\s*/, "").replace(/\s+/g, " ").trim().slice(0, 220);
    }
    return { word, sentence };
  }

  function getCurrentSourceLabel() {
    const map = {
      bridge: `기초 ${UI.bridgeLessonIdx + 1}강`,
      vocab: `어휘 Day ${UI.vocabDay}`,
      reading: `Reading ${UI.readingSub.toUpperCase()}`,
      listening: `Listening ${UI.listeningSub.toUpperCase()}`,
      writing: `Writing ${UI.writingSub.toUpperCase()}`,
      speaking: `Speaking ${UI.speakingSub.toUpperCase()}`,
      mock: `모의고사 ${UI.mockSec}`,
      mistakes: "오답노트",
    };
    return map[currentTab] || "학습 중";
  }

  function toggleWordLookupMode(forceVal) {
    UI.wordLookupMode = typeof forceVal === "boolean" ? forceVal : !UI.wordLookupMode;
    document.body.classList.toggle("word-lookup-mode", UI.wordLookupMode);
    const btn = document.getElementById("wordLookupModeBtn");
    if (btn) {
      btn.classList.toggle("active", UI.wordLookupMode);
      btn.setAttribute("aria-pressed", String(UI.wordLookupMode));
    }
    const bar = document.getElementById("lookupActiveBar");
    if (bar) bar.hidden = !UI.wordLookupMode;
    toast(UI.wordLookupMode
      ? "사전 모드 ON: 선택지 안 영단어도 클릭하면 바로 단어 학습 창이 열립니다."
      : "사전 모드 OFF: 지문·해설·예문 영단어 클릭 시에만 단어 창이 열립니다.");
  }

  function bindWordTapDelegation() {
    const main = document.getElementById("appMain");
    if (!main || main.dataset.wordTapBound) return;
    main.dataset.wordTapBound = "1";
    main.addEventListener("click", (e) => {
      if (e.target.closest("#wordStudyModal, input, textarea, select")) return;
      const sel = window.getSelection && String(window.getSelection()).trim();
      if (sel && sel.includes(" ")) return; // ignore dragging multi-word selection

      const inInteractive = e.target.closest("button, a, [role='button'], label");
      const isOptionBtn = e.target.closest(".mcq-opt");
      const forceLookup = UI.wordLookupMode || e.altKey;

      if (inInteractive) {
        if (!(forceLookup && (isOptionBtn || inInteractive))) return;
        // Never hijack top tabs / drawer / control buttons unless inside MCQ option or explicit Alt
        if (!isOptionBtn && !e.altKey) return;
      }

      // Allow clicking ANY English word in daily-life/academic sentences (even in MalhaeVoca quiz!)
      // Only skip the ungraded blank box itself so its tap-for-hint behavior stays intact.
      if (e.target.closest(".mv-blank-box") && !e.target.closest(".mv-card.is-correct, .mv-card.is-wrong")) return;

      const hit = extractWordAndSentenceAtPoint(e);
      if (!hit) return;
      if (inInteractive && forceLookup) {
        e.preventDefault();
        e.stopPropagation();
      }
      openWordStudySheet(hit.word, hit.sentence, getCurrentSourceLabel());
    }, true);
  }

  function openQuickDictionaryModal() {
    const modal = document.getElementById("wordStudyModal");
    if (!modal) return;
    const close = () => {
      modal.dataset.wsReqId = "";
      modal.classList.remove("open");
      modal.setAttribute("aria-hidden", "true");
    };

    const findMatches = (q) => {
      const term = String(q || "").trim().toLowerCase();
      if (!term) return [];
      const out = [];
      const seen = new Set();
      const push = (item) => {
        const key = String(item.word || "").toLowerCase();
        if (!key || seen.has(key)) return;
        seen.add(key);
        out.push(item);
      };
      for (const c of (STATE.customVocab || [])) {
        if ((c.word || "").toLowerCase().includes(term) || (c.meaning_ko || "").toLowerCase().includes(term)) {
          push({ word: c.word, meaning_ko: c.meaning_ko || "(뜻 입력 필요)", tag: "내 단어장", example_en: c.example_en || "" });
          if (out.length >= 6) return out;
        }
      }
      for (const w of (DATA?.vocab || [])) {
        if ((w.word || "").toLowerCase().includes(term) || (w.meaning_ko || "").toLowerCase().includes(term)) {
          push({ word: w.word, meaning_ko: w.meaning_ko, tag: `Day ${w.day}`, example_en: w.example_conv || w.example_en || "" });
          if (out.length >= 6) return out;
        }
      }
      return out;
    };

    const renderResults = (query) => {
      const box = modal.querySelector("#qdResults");
      if (!box) return;
      const trimmed = String(query || "").trim();
      if (!trimmed) {
        box.innerHTML = `<div class="qd-empty">궁금한 영어 단어나 한글 뜻을 입력하고 <strong>검색</strong>을 누르세요.</div>`;
        return;
      }
      const hits = findMatches(trimmed);
      const exactHit = hits.some((h) => h.word.toLowerCase() === trimmed.toLowerCase());
      const rowsHtml = hits.map((h) => `
        <div class="qd-result-item" data-qd-word="${esc(h.word)}" data-qd-ex="${esc(h.example_en)}" role="button" tabindex="0">
          <div class="qd-res-left">
            <strong>${esc(h.word)}</strong>
            <small>${esc(h.meaning_ko)}</small>
          </div>
          <div class="qd-res-right">
            <span class="qd-tag">${esc(h.tag)}</span>
            <button type="button" class="qd-say-btn" data-qd-say="${esc(h.word)}" aria-label="발음 듣기">${svgIcon("sound", 15)}</button>
          </div>
        </div>
      `).join("");
      const extRow = (!exactHit && /^[a-zA-Z][a-zA-Z\s'-]*$/.test(trimmed)) ? `
        <button type="button" class="qd-ext-btn" id="qdExtLookupBtn">
          ${svgIcon("search", 16)} <span><strong>‘${esc(trimmed)}’</strong> 외부 영한 사전에서 찾기 →</span>
        </button>
      ` : "";
      box.innerHTML = (rowsHtml || "") + (extRow || (!hits.length ? `<div class="qd-empty">일치하는 단어가 없습니다. 영단어를 입력하면 외부 사전에서 찾아볼 수 있어요.</div>` : ""));

      box.querySelectorAll("[data-qd-say]").forEach((sb) => {
        sb.onclick = (ev) => {
          ev.stopPropagation();
          AudioEngine.speak(sb.dataset.qdSay);
        };
      });
      box.querySelectorAll("[data-qd-word]").forEach((row) => {
        const go = () => openWordStudySheet(row.dataset.qdWord, row.dataset.qdEx || "", "사전 검색");
        row.onclick = (ev) => { if (!ev.target.closest("button")) go(); };
        row.onkeydown = (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); go(); } };
      });
      const extBtn = box.querySelector("#qdExtLookupBtn");
      if (extBtn) extBtn.onclick = () => openWordStudySheet(trimmed, "", "사전 검색");
    };

    const doSubmit = () => {
      const val = (modal.querySelector("#qdSearchInp")?.value || "").trim();
      if (!val) { modal.querySelector("#qdSearchInp")?.focus(); return; }
      const hits = findMatches(val);
      if (hits.length === 1 && hits[0].word.toLowerCase() === val.toLowerCase()) {
        openWordStudySheet(hits[0].word, hits[0].example_en || "", "사전 검색");
        return;
      }
      if (/^[a-zA-Z][a-zA-Z\s'-]*$/.test(val)) {
        openWordStudySheet(val, "", "사전 검색");
      } else if (hits.length) {
        openWordStudySheet(hits[0].word, hits[0].example_en || "", "사전 검색");
      } else {
        renderResults(val);
      }
    };

    modal.innerHTML = `
      <div class="ws-card qd-card" role="dialog" aria-modal="true" aria-label="빠른 영한 사전">
        <div class="ws-head" style="margin-bottom:14px">
          <div>
            <div class="ws-word" style="font-size:1.25rem">빠른 영한 사전</div>
          </div>
          <button type="button" class="btn-icon" id="qdCloseBtn" aria-label="닫기">${svgIcon("x", 18)}</button>
        </div>

        <form class="qd-search-row" id="qdSearchForm">
          <input type="text" id="qdSearchInp" placeholder="영단어 또는 한글 뜻 검색 (예: ubiquitous, 분석)" autocomplete="off" autocapitalize="none" spellcheck="false" />
          <button type="submit" class="btn-primary qd-go-btn">검색</button>
        </form>

        <div class="qd-results" id="qdResults"></div>

        <label class="qd-toggle-row" for="qdLookupSwitch">
          <div class="qd-toggle-copy">
            <strong>지문·선택지 영단어 터치 사전 모드</strong>
            <small>켜면 객관식 보기(A~D) 안 영단어를 눌러도 바로 뜻이 열립니다</small>
          </div>
          <input type="checkbox" class="qd-switch-inp" id="qdLookupSwitch" ${UI.wordLookupMode ? "checked" : ""} />
        </label>
      </div>
    `;

    modal.querySelector("#qdCloseBtn").onclick = close;
    modal.onclick = (e) => { if (e.target === modal) close(); };
    const inp = modal.querySelector("#qdSearchInp");
    const form = modal.querySelector("#qdSearchForm");
    const sw = modal.querySelector("#qdLookupSwitch");
    inp.oninput = () => renderResults(inp.value);
    form.onsubmit = (e) => { e.preventDefault(); doSubmit(); };
    sw.onchange = () => toggleWordLookupMode(sw.checked);

    renderResults("");
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
    setTimeout(() => inp.focus(), 40);
  }

  function openWordStudySheet(rawWord, contextSentence = "", sourceLabel = "") {
    const modal = document.getElementById("wordStudyModal");
    if (!modal) return;
    const cleanWord = String(rawWord || "").trim().replace(/^['"-]+|['"-]+$/g, "");
    if (!cleanWord) return;

    const master = findInMasterVocab(cleanWord);
    const custom = !master ? findInCustomVocab(cleanWord) : null;
    let isSaved = master ? STATE.bookmarks.includes(master.id) : !!custom;
    let activeTab = "core"; // "core" | "dict" | "quiz"
    let meta = {
      word: master ? master.word : (custom ? custom.word : cleanWord),
      ipa: master ? master.ipa : (custom ? custom.ipa : ""),
      pos: master ? master.pos : (custom ? custom.pos : ""),
      meaning_ko: master ? master.meaning_ko : (custom ? custom.meaning_ko : ""),
      core: master ? (master.core_image_ko || master.nuance_ko || "") : (custom ? (custom.core_image_ko || "") : ""),
      example_en: contextSentence || (master ? (master.example_conv || master.example_en) : (custom ? custom.example_en : "")),
      example_ko: master ? (master.example_conv_ko || master.example_ko) : (custom ? custom.example_ko : ""),
      context_en: contextSentence || (custom ? (custom.context_en || "") : ""),
      dictSenses: custom && Array.isArray(custom.dictSenses) ? custom.dictSenses : [],
      examples: custom && Array.isArray(custom.examples) ? custom.examples : [],
      synonyms: master ? (master.synonyms || []) : (custom ? (custom.synonyms || []) : []),
      antonyms: custom && Array.isArray(custom.antonyms) ? custom.antonyms : [],
    };
    let masterDictLoaded = false;
    const reqId = String((UI._wsReqId = (UI._wsReqId || 0) + 1));
    modal.dataset.wsReqId = reqId;
    const isStale = () => !modal.classList.contains("open") || modal.dataset.wsReqId !== reqId;

    const close = () => {
      modal.dataset.wsReqId = "";
      modal.classList.remove("open");
      modal.setAttribute("aria-hidden", "true");
    };

    const loadExternalDict = () => {
      if (masterDictLoaded) return;
      masterDictLoaded = true;
      renderSheet(true);
      lookupWordExternal(meta.word).then((ext) => {
        if (isStale()) return;
        if (!meta.ipa && ext.ipa) meta.ipa = ext.ipa;
        if (!meta.pos && ext.pos) meta.pos = ext.pos;
        if (!meta.core && ext.def_en) meta.core = ext.def_en;
        if (!meta.example_en && ext.example_en) meta.example_en = ext.example_en;
        if (ext.dictSenses && ext.dictSenses.length) meta.dictSenses = ext.dictSenses;
        if (ext.antonyms && ext.antonyms.length) meta.antonyms = ext.antonyms;
        if (ext.synonyms && ext.synonyms.length) meta.synonyms = Array.from(new Set([...(meta.synonyms || []), ...ext.synonyms])).slice(0, 10);
        if (ext.examples && ext.examples.length) meta.examples = ext.examples;
        if ((!hasHangul(meta.meaning_ko) || meta.meaning_ko === "(뜻 입력 필요)") && hasHangul(ext.meaning_ko)) meta.meaning_ko = ext.meaning_ko;
        if (custom) {
          if (ext.ipa && !custom.ipa) custom.ipa = ext.ipa;
          if (ext.pos && (!custom.pos || !hasHangul(custom.pos))) custom.pos = ext.pos;
          if (ext.dictSenses && ext.dictSenses.length && (dictSensesHaveHangul(ext.dictSenses) || !Array.isArray(custom.dictSenses) || !custom.dictSenses.length)) custom.dictSenses = ext.dictSenses;
          if (ext.examples && ext.examples.length) custom.examples = ext.examples;
          if (ext.synonyms && ext.synonyms.length) custom.synonyms = meta.synonyms;
          if (ext.antonyms && ext.antonyms.length) custom.antonyms = ext.antonyms;
          if ((!hasHangul(custom.meaning_ko) || custom.meaning_ko === "(뜻 입력 필요)") && hasHangul(ext.meaning_ko)) custom.meaning_ko = ext.meaning_ko;
          saveState();
        }
        renderSheet(false);
      });
    };

    const renderSheet = (loadingExt = false) => {
      const srsNorm = master ? normalizeSrsEntry(STATE.vocabSrs[master.id]) : (custom ? normalizeSrsEntry(STATE.vocabSrs[custom.id]) : null);

      let tabBodyHtml = "";
      if (activeTab === "core") {
        tabBodyHtml = `
          <div class="ws-tab-panel">
            ${meta.core ? `<div class="ws-core-text">${esc(meta.core)}</div>` : ""}
            ${master && master.self_interp_ko ? `<div class="ws-note-line"><strong>말하기 감각</strong> ${esc(master.self_interp_ko)}</div>` : ""}
            ${meta.example_en ? `
              <div class="ws-example-box">
                <div class="ws-ex-head">
                  <span>${meta.context_en ? "방금 본 문맥" : "예문"}</span>
                  <button type="button" class="ws-mini-audio" id="wsSpeakExBtn">${svgIcon("sound", 14)} 듣기</button>
                </div>
                <div class="ws-ex-en">${highlightWordsInText(meta.example_en, [meta.word, cleanWord])}</div>
                ${meta.example_ko ? `<div class="ws-ex-ko">${esc(meta.example_ko)}</div>` : ""}
              </div>
            ` : `<div class="qd-empty">이 단어의 예문은 ‘사전 뜻 전체’ 탭에서 확인할 수 있습니다.</div>`}
            ${meta.synonyms && meta.synonyms.length ? `<div class="ws-note-line"><strong>동의어</strong> ${esc(meta.synonyms.join(" · "))}</div>` : ""}
            ${master && master.collocations && master.collocations.length ? `<div class="ws-note-line"><strong>짝꿍</strong> ${esc(master.collocations.join(" · "))}</div>` : ""}
            ${master && master.family && master.family.length ? `<div class="ws-note-line"><strong>파생어</strong> ${esc(master.family.join(" · "))}</div>` : ""}
          </div>
        `;
      } else if (activeTab === "dict") {
        if (loadingExt) {
          tabBodyHtml = `<div class="ws-tab-panel"><div class="qd-empty">사전 전체 의미를 불러오는 중입니다…</div></div>`;
        } else if (meta.dictSenses && meta.dictSenses.length) {
          tabBodyHtml = `<div class="ws-tab-panel">${renderDictSensesHtml(meta.dictSenses, meta.synonyms, meta.antonyms)}</div>`;
        } else {
          tabBodyHtml = `<div class="ws-tab-panel"><div class="qd-empty">추가 품사별 사전 풀이를 찾지 못했습니다.</div></div>`;
        }
      } else {
        tabBodyHtml = `
          <div class="ws-tab-panel">
            <div class="ws-quiz-hint">첫 글자를 보고 철자를 직접 입력해 보세요. 맞히면 <strong>+5 XP</strong>!</div>
            <div class="ws-mini-quiz">
              <input type="text" id="wsQuizInp" placeholder="${esc(meta.word[0] + "·".repeat(Math.max(1, meta.word.length - 1)))}" autocomplete="off" autocapitalize="none" spellcheck="false" />
              <button type="button" class="btn-secondary" id="wsQuizBtn">확인</button>
            </div>
            <div id="wsQuizFb" style="font-size:var(--t-caption);margin-top:8px"></div>
          </div>
        `;
      }

      modal.innerHTML = `
        <div class="ws-card" role="dialog" aria-modal="true" aria-label="단어 학습">
          <!-- 1. Hero Word + Pronunciation (Zero Box Clutter) -->
          <div class="ws-head">
            <div class="ws-hero-left">
              <div class="ws-hero-word-row">
                <div class="ws-word">${esc(meta.word)}</div>
                <button type="button" class="ws-audio-circle" id="wsSpeakBtn" aria-label="발음 듣기">${svgIcon("sound", 18)}</button>
              </div>
              <div class="ws-meta">
                ${meta.ipa ? `<span class="ws-ipa">${esc(meta.ipa)}</span>` : ""}
                ${meta.pos ? `<span class="badge teal">${esc(meta.pos)}</span>` : ""}
                ${master ? `<span class="badge">Day ${master.day}</span>` : `<span class="ws-source-tag">${esc(sourceLabel || "외부 단어")}</span>`}
                ${srsNorm && srsNorm.lv > 0 ? `<span class="badge amber">Lv.${srsNorm.lv}</span>` : ""}
              </div>
            </div>
            <button type="button" class="btn-icon" id="wsCloseBtn" aria-label="닫기">${svgIcon("x", 18)}</button>
          </div>

          <div class="ws-hero-meaning">
            ${master
              ? `<div class="ws-meaning-big">${esc(meta.meaning_ko)}</div>`
              : `<input type="text" class="ws-meaning-inp" id="wsMeaningInp" placeholder="${loadingExt ? "한글 뜻을 불러오는 중…" : "한글 뜻을 입력하거나 수정하세요"}" value="${esc(meta.meaning_ko)}" />`}
          </div>

          <!-- 2. Single Dominant Primary CTA -->
          <div class="ws-primary-cta-wrap">
            <button type="button" class="ws-save-cta ${isSaved ? "btn-teal" : "btn-primary"}" id="wsSaveBtn">${isSaved ? `${svgIcon("check", 16)} 내 단어장에 저장됨` : "+ 내 단어장에 담기"}</button>
            <button type="button" class="ws-link-btn" id="wsGoWbBtn">내 단어장 열기 →</button>
          </div>

          <!-- 3. Clean 3-Tab Detail Area -->
          <div class="ws-tabs" role="tablist">
            <button type="button" class="ws-tab ${activeTab === "core" ? "active" : ""}" data-wstab="core" role="tab">예문 · 핵심</button>
            <button type="button" class="ws-tab ${activeTab === "dict" ? "active" : ""}" data-wstab="dict" role="tab">사전 뜻 전체</button>
            <button type="button" class="ws-tab ${activeTab === "quiz" ? "active" : ""}" data-wstab="quiz" role="tab">따라쓰기</button>
          </div>
          ${tabBodyHtml}
        </div>
      `;

      modal.querySelector("#wsCloseBtn").onclick = close;
      modal.querySelector("#wsSpeakBtn").onclick = () => AudioEngine.speak(meta.word);
      const exBtn = modal.querySelector("#wsSpeakExBtn");
      if (exBtn) exBtn.onclick = () => AudioEngine.speak(meta.example_en);

      modal.querySelectorAll("[data-wstab]").forEach((tb) => {
        tb.onclick = () => {
          activeTab = tb.dataset.wstab;
          if (activeTab === "dict" && (!meta.dictSenses || !meta.dictSenses.length)) {
            loadExternalDict();
            return;
          }
          renderSheet(false);
          if (activeTab === "quiz") setTimeout(() => modal.querySelector("#wsQuizInp")?.focus(), 40);
        };
      });

      const mInp = modal.querySelector("#wsMeaningInp");
      if (mInp) {
        mInp.oninput = () => {
          meta.meaning_ko = mInp.value;
          if (custom) {
            custom.meaning_ko = mInp.value;
            saveState();
          }
        };
      }

      const qInp = modal.querySelector("#wsQuizInp");
      const qFb = modal.querySelector("#wsQuizFb");
      const qBtn = modal.querySelector("#wsQuizBtn");
      if (qInp && qBtn && qFb) {
        const checkMini = () => {
          const val = (qInp.value || "").trim().toLowerCase();
          if (!val) return;
          if (val === meta.word.toLowerCase() || val === cleanWord.toLowerCase()) {
            touchStudyDate();
            addXp(5);
            playSfx("correct");
            popXpFloat(5, "단어 익히기!", qInp);
            saveState();
            qFb.innerHTML = `<strong style="color:var(--mv-emerald)">${svgIcon("check", 14)} 완벽해요! 직접 써서 기억이 선명해졌습니다.</strong>`;
          } else {
            playSfx("nearmiss");
            qFb.innerHTML = `<span style="color:var(--amber)">다시 한 번: <strong>${esc(meta.word)}</strong></span>`;
          }
        };
        qBtn.onclick = checkMini;
        qInp.onkeydown = (ev) => { if (ev.key === "Enter") { ev.preventDefault(); checkMini(); } };
      }

      modal.querySelector("#wsSaveBtn").onclick = () => {
        if (master) {
          if (!STATE.bookmarks.includes(master.id)) {
            STATE.bookmarks.push(master.id);
            isSaved = true;
            touchStudyDate();
            addXp(5);
            playSfx("correct");
            popXpFloat(5, "단어장 저장!");
            toast(`'${master.word}'를 내 단어장에 담았습니다.`);
          } else {
            STATE.bookmarks = STATE.bookmarks.filter((id) => id !== master.id);
            isSaved = false;
            toast(`'${master.word}'를 내 단어장에서 뺐습니다.`);
          }
          saveState();
        } else {
          const ex = findInCustomVocab(meta.word);
          if (!ex) {
            const newId = `CV_${meta.word.toLowerCase().replace(/[^a-z0-9]/g, "_")}_${Date.now().toString(36)}`;
            if (!STATE.customVocab) STATE.customVocab = [];
            STATE.customVocab.unshift({
              id: newId,
              word: meta.word,
              ipa: meta.ipa,
              pos: meta.pos,
              meaning_ko: (meta.meaning_ko || "").trim() || "(뜻 입력 필요)",
              core_image_ko: meta.core,
              example_en: meta.example_en,
              example_ko: meta.example_ko,
              context_en: meta.context_en,
              dictSenses: meta.dictSenses || [],
              examples: meta.examples || [],
              synonyms: meta.synonyms || [],
              antonyms: meta.antonyms || [],
              source: sourceLabel || "문제에서 추가",
              addedAt: Date.now(),
            });
            isSaved = true;
            touchStudyDate();
            addXp(5);
            playSfx("correct");
            popXpFloat(5, "단어장 저장!");
            toast(`'${meta.word}'를 내 단어장에 추가했습니다.`);
          } else {
            STATE.customVocab = STATE.customVocab.filter((c) => c.id !== ex.id);
            isSaved = false;
            toast(`'${meta.word}'를 내 단어장에서 제거했습니다.`);
          }
          saveState();
        }
        renderSheet(false);
      };

      modal.querySelector("#wsGoWbBtn").onclick = () => {
        close();
        setTab("wordbook");
      };
    };

    modal.onclick = (e) => { if (e.target === modal) close(); };
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");

    const customNeedsHeal = custom && (
      !hasHangul(custom.meaning_ko) ||
      custom.meaning_ko === "(뜻 입력 필요)" ||
      !Array.isArray(custom.dictSenses) ||
      !custom.dictSenses.length ||
      !dictSensesHaveHangul(custom.dictSenses)
    );
    const needsExtLoad = !master && (!custom || customNeedsHeal);
    if (needsExtLoad) {
      renderSheet(true);
      lookupWordExternal(cleanWord).then((ext) => {
        if (isStale()) return;
        if (!meta.ipa && ext.ipa) meta.ipa = ext.ipa;
        if ((!meta.pos || !hasHangul(meta.pos)) && ext.pos) meta.pos = ext.pos;
        if (!meta.core && ext.def_en) meta.core = ext.def_en;
        if (!meta.example_en && ext.example_en) meta.example_en = ext.example_en;
        if (ext.examples && ext.examples.length) meta.examples = ext.examples;
        if (ext.dictSenses && ext.dictSenses.length) meta.dictSenses = ext.dictSenses;
        if (ext.synonyms && ext.synonyms.length) meta.synonyms = Array.from(new Set([...(meta.synonyms || []), ...ext.synonyms])).slice(0, 8);
        if (ext.antonyms && ext.antonyms.length) meta.antonyms = ext.antonyms;
        if ((!hasHangul(meta.meaning_ko) || meta.meaning_ko === "(뜻 입력 필요)") && hasHangul(ext.meaning_ko)) meta.meaning_ko = ext.meaning_ko;
        if (custom) {
          if (ext.ipa && !custom.ipa) custom.ipa = ext.ipa;
          if (ext.pos && (!custom.pos || !hasHangul(custom.pos))) custom.pos = ext.pos;
          if (ext.dictSenses && ext.dictSenses.length && (dictSensesHaveHangul(ext.dictSenses) || !Array.isArray(custom.dictSenses) || !custom.dictSenses.length)) custom.dictSenses = ext.dictSenses;
          if (ext.examples && ext.examples.length) custom.examples = ext.examples;
          if (ext.synonyms && ext.synonyms.length) custom.synonyms = meta.synonyms;
          if (ext.antonyms && ext.antonyms.length) custom.antonyms = ext.antonyms;
          if ((!hasHangul(custom.meaning_ko) || custom.meaning_ko === "(뜻 입력 필요)") && hasHangul(ext.meaning_ko)) custom.meaning_ko = ext.meaning_ko;
          saveState();
        }
        renderSheet(false);
      });
    } else {
      renderSheet(false);
    }
  }

  function renderWordbook(el) {
    const allItems = getMyWordbookItems();
    const customCnt = allItems.filter((i) => i.kind === "custom").length;
    const bmCnt = allItems.filter((i) => i.kind === "bookmark").length;
    const dueIds = new Set(getDueVocab().map((w) => w.id));
    const now = Date.now();
    const dueCustomCnt = (STATE.customVocab || []).filter((c) => {
      const s = STATE.vocabSrs[c.id];
      return !s || !s.due || s.due <= now;
    }).length;
    const dueTotal = allItems.filter((i) => {
      if (i.kind === "bookmark") return dueIds.has(i.id);
      const s = STATE.vocabSrs[i.id];
      return !s || !s.due || s.due <= now;
    }).length;

    const q = (UI.wbSearch || "").trim().toLowerCase();
    const filtered = allItems.filter((it) => {
      if (UI.wbFilter === "custom" && it.kind !== "custom") return false;
      if (UI.wbFilter === "bookmark" && it.kind !== "bookmark") return false;
      if (UI.wbFilter === "due") {
        const s = STATE.vocabSrs[it.id];
        if (s && s.due && s.due > now) return false;
      }
      if (q) {
        return it.word.toLowerCase().includes(q) || (it.meaning_ko || "").toLowerCase().includes(q) || (it.source || "").toLowerCase().includes(q);
      }
      return true;
    });

    saveResumeState({ lastTab: "wordbook", lastLabel: "내 단어장", lastDetail: `저장 단어 ${allItems.length}개` });

    el.innerHTML = `
      ${heroBannerHtml(
        "MY WORDBOOK · PERSONAL COLLECTION",
        "내 단어장",
        "문제·지문 속 영어 단어를 클릭해 담은 단어와 북마크한 1,500단어가 모두 여기에 모입니다.",
        "",
        `<button class="btn-primary btn-sm" id="wbStartQuizBtn" ${!allItems.length ? "disabled" : ""}>내 단어장 퀴즈 풀기 (${allItems.length})</button>`
      )}

      <div class="card" style="margin-bottom:16px">
        <h3 class="card-title">단어 직접 추가</h3>
        <div class="wb-add-bar">
          <input type="text" id="wbNewWord" placeholder="영어 단어 (예: ubiquitous)" autocomplete="off" autocapitalize="none" />
          <input type="text" id="wbNewMeaning" placeholder="한글 뜻 (비워두면 자동 검색)" />
          <button type="button" class="btn-secondary btn-sm" id="wbAutoLookupBtn">자동 검색</button>
          <button type="button" class="btn-primary btn-sm" id="wbAddBtn">+ 추가</button>
        </div>
        <p style="margin:0;font-size:0.8rem;color:var(--muted)">팁: 리딩·리스닝·기초 12강·라이팅·스피킹의 <strong>지문 속 영어 단어를 클릭</strong>하면 바로 뜻 확인·따라쓰기·내 단어장 추가가 됩니다. 상단 <strong>「사전」</strong> 버튼을 켜면 선택지 안 영단어도 클릭됩니다.</p>
      </div>

      <div class="toolbar">
        <button class="subtab ${UI.wbFilter === "all" ? "active" : ""}" data-wbf="all">전체 (${allItems.length})</button>
        <button class="subtab ${UI.wbFilter === "custom" ? "active" : ""}" data-wbf="custom">문제에서 추가 (${customCnt})</button>
        <button class="subtab ${UI.wbFilter === "bookmark" ? "active" : ""}" data-wbf="bookmark">북마크 (${bmCnt})</button>
        <button class="subtab ${UI.wbFilter === "due" ? "active" : ""}" data-wbf="due">복습 필요 (${dueTotal})</button>
        <input type="text" id="wbSearchInp" placeholder="단어·뜻·출처 검색…" value="${esc(UI.wbSearch)}" style="flex:1;min-width:150px" />
      </div>

      ${filtered.length ? `
        <div class="wb-list">
          ${filtered.map((it) => {
            const srs = normalizeSrsEntry(STATE.vocabSrs[it.id]);
            const posSummary = Array.isArray(it.dictSenses) && it.dictSenses.length
              ? it.dictSenses.slice(0, 3).map((g) => `<strong>[${esc(g.pos_ko || g.pos)}]</strong> ${esc((g.ko_terms || []).slice(0, 4).join(", ") || (g.defs && g.defs[0] && (g.defs[0].ko || g.defs[0].en)) || "")}`).join(" · ")
              : "";
            return `
              <div class="wb-item" data-wb-card="${esc(it.id)}">
                <div class="wb-item-left">
                  <div class="wb-item-top">
                    <strong>${esc(it.word)}</strong>
                    ${it.ipa ? `<span class="ws-ipa" style="font-size:0.78rem;color:var(--muted)">${esc(it.ipa)}</span>` : ""}
                    ${it.pos ? `<span class="badge teal">${esc(it.pos)}</span>` : ""}
                    <span class="ws-source-tag">${esc(it.source)}</span>
                    ${srs.lv > 0 ? `<span class="badge amber">Lv.${srs.lv}</span>` : ""}
                  </div>
                  <div class="wb-item-meaning">${esc(it.meaning_ko || "(뜻 입력 필요)")}</div>
                  ${posSummary ? `<div class="wb-summary-pos">${posSummary}</div>` : ""}
                  ${it.example_en ? `<div class="wb-item-ex">${esc(it.example_en)}</div>` : ""}
                </div>
                <div class="wb-item-actions">
                  <button type="button" class="btn-ghost btn-sm" data-wb-say="${esc(it.word)}" aria-label="발음 듣기">${svgIcon("sound", 15)}</button>
                  <button type="button" class="btn-secondary btn-sm" data-wb-detail="${esc(it.id)}" data-wb-kind="${it.kind}" data-wb-word="${esc(it.word)}">사전 상세</button>
                  <button type="button" class="btn-ghost btn-sm" data-wb-study="${esc(it.word)}" data-wb-src="${esc(it.source)}">학습</button>
                  <button type="button" class="btn-ghost btn-sm" data-wb-del="${esc(it.id)}" data-wb-kind="${it.kind}">삭제</button>
                </div>
                <div class="wb-detail-box" id="wbDetail_${esc(it.id)}" style="display:none"></div>
              </div>
            `;
          }).join("")}
        </div>
      ` : `
        <div class="card thv-empty-card">
          <div class="thv-empty-ico dom-wordbook">${svgIcon("bookmark", 22)}</div>
          ${allItems.length
            ? `<p>검색·필터 조건에 맞는 단어가 없습니다.</p>`
            : `<p><strong>이렇게 단어를 모아 보세요</strong></p>
               <div class="wb-how-steps">
                 <div><span>1</span>지문·예문 영단어 클릭</div>
                 <div><span>2</span>상단 ‘영한 사전’에서 검색</div>
                 <div><span>3</span>모은 단어로 빈칸 퀴즈</div>
               </div>
               <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:4px">
                 <button type="button" class="btn-primary btn-sm" id="wbOpenDictBtn">사전에서 단어 찾아 담기</button>
                 <button type="button" class="btn-secondary btn-sm" id="wbGoReadingBtn">리딩 지문 보러 가기 →</button>
               </div>`}
        </div>
      `}
    `;

    el.querySelector("#wbStartQuizBtn").onclick = () => {
      UI.vocabFilter = "mywordbook";
      UI.vocabMode = "malhae";
      UI.mvSession = null;
      UI.mvIdx = 0;
      resetMvCardState();
      setTab("vocab");
    };
    const goR = el.querySelector("#wbGoReadingBtn");
    if (goR) goR.onclick = () => { UI.readingSub = "academic"; setTab("reading"); };
    const openDBtn = el.querySelector("#wbOpenDictBtn");
    if (openDBtn) openDBtn.onclick = () => openQuickDictionaryModal();

    el.querySelector("#wbAutoLookupBtn").onclick = async () => {
      const w = (el.querySelector("#wbNewWord").value || "").trim();
      if (!w) { toast("먼저 영어 단어를 입력해 주세요."); return; }
      const master = findInMasterVocab(w);
      if (master) {
        el.querySelector("#wbNewMeaning").value = master.meaning_ko;
        toast("토플 1,500단어장에서 뜻을 찾았습니다.");
        return;
      }
      toast("사전에서 뜻을 검색 중입니다…");
      const ext = await lookupWordExternal(w);
      if (ext.meaning_ko) el.querySelector("#wbNewMeaning").value = ext.meaning_ko;
      else if (ext.def_en) el.querySelector("#wbNewMeaning").value = ext.def_en;
      else toast("뜻을 찾지 못했습니다. 직접 입력해 주세요.");
    };

    el.querySelector("#wbAddBtn").onclick = async () => {
      const w = (el.querySelector("#wbNewWord").value || "").trim();
      let m = (el.querySelector("#wbNewMeaning").value || "").trim();
      if (!w) { toast("영어 단어를 입력해 주세요."); return; }
      const master = findInMasterVocab(w);
      if (master) {
        if (!STATE.bookmarks.includes(master.id)) {
          STATE.bookmarks.push(master.id);
          touchStudyDate();
          addXp(5);
          playSfx("correct");
        }
        saveState();
        toast(`'${master.word}'를 내 단어장에 담았습니다.`);
        renderWordbook(el);
        return;
      }
      let ext = { ipa: "", pos: "", def_en: "", example_en: "", synonyms: [], meaning_ko: "" };
      if (!m) {
        ext = await lookupWordExternal(w);
        m = ext.meaning_ko || ext.def_en || "(뜻 입력 필요)";
      }
      if (!findInCustomVocab(w)) {
        if (!STATE.customVocab) STATE.customVocab = [];
        STATE.customVocab.unshift({
          id: `CV_${w.toLowerCase().replace(/[^a-z0-9]/g, "_")}_${Date.now().toString(36)}`,
          word: w,
          ipa: ext.ipa,
          pos: ext.pos,
          meaning_ko: m,
          core_image_ko: ext.def_en,
          example_en: ext.example_en,
          example_ko: "",
          dictSenses: ext.dictSenses || [],
          examples: ext.examples || [],
          synonyms: ext.synonyms || [],
          antonyms: ext.antonyms || [],
          source: "직접 추가",
          addedAt: Date.now(),
        });
        touchStudyDate();
        addXp(5);
        playSfx("correct");
        saveState();
      }
      toast(`'${w}'를 내 단어장에 추가했습니다.`);
      renderWordbook(el);
    };

    el.querySelectorAll("[data-wbf]").forEach((b) => {
      b.onclick = () => { UI.wbFilter = b.dataset.wbf; renderWordbook(el); };
    });
    el.querySelector("#wbSearchInp").oninput = (e) => {
      UI.wbSearch = e.target.value;
      renderWordbook(el);
    };
    el.querySelectorAll("[data-wb-say]").forEach((b) => {
      b.onclick = () => AudioEngine.speak(b.dataset.wbSay);
    });
    el.querySelectorAll("[data-wb-study]").forEach((b) => {
      b.onclick = () => openWordStudySheet(b.dataset.wbStudy, "", b.dataset.wbSrc);
    });
    el.querySelectorAll("[data-wb-detail]").forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.wbDetail;
        const kind = b.dataset.wbKind;
        const word = b.dataset.wbWord;
        const box = el.querySelector(`#wbDetail_${id}`);
        if (!box) return;
        if (box.style.display === "block") {
          box.style.display = "none";
          b.textContent = "사전 상세";
          return;
        }
        box.style.display = "block";
        b.textContent = "접기";
        if (kind === "bookmark") {
          const wObj = DATA.vocab.find((x) => x.id === id);
          if (!wObj) return;
          box.innerHTML = `
            ${wObj.core_image_ko ? `<div><strong>V-원리 코어:</strong> ${esc(wObj.core_image_ko)}</div>` : ""}
            ${wObj.nuance_ko ? `<div style="margin-top:4px"><strong>뉘앙스:</strong> ${esc(wObj.nuance_ko)}</div>` : ""}
            ${wObj.example_conv ? `<div style="margin-top:6px"><strong>일상 예문:</strong> ${esc(wObj.example_conv)}<div style="color:var(--muted);font-size:0.8rem">${esc(wObj.example_conv_ko || "")}</div></div>` : ""}
            ${wObj.example_acad ? `<div style="margin-top:6px"><strong>학술 예문:</strong> ${esc(wObj.example_acad)}<div style="color:var(--muted);font-size:0.8rem">${esc(wObj.example_acad_ko || "")}</div></div>` : ""}
            ${wObj.synonyms?.length ? `<div style="margin-top:6px;color:var(--mv-emerald);font-weight:600">유의어: ${esc(wObj.synonyms.join(" · "))}</div>` : ""}
            ${wObj.family?.length ? `<div style="margin-top:4px"><strong>파생어:</strong> ${esc(wObj.family.join(" · "))}</div>` : ""}
            ${wObj.collocations?.length ? `<div style="margin-top:4px"><strong>짝꿍 표현:</strong> ${esc(wObj.collocations.join(" · "))}</div>` : ""}
            <div style="margin-top:8px" id="wbBMExt_${esc(id)}"><button type="button" class="btn-ghost btn-sm" data-load-bmdict="${esc(word)}">사전 전체 뜻·예문 더 불러오기 ▾</button></div>
          `;
          const lb = box.querySelector("[data-load-bmdict]");
          if (lb) {
            lb.onclick = async () => {
              const target = box.querySelector(`#wbBMExt_${id}`);
              target.innerHTML = `<small style="color:var(--muted)">사전 전체 뜻을 불러오는 중…</small>`;
              const ext = await lookupWordExternal(word);
              target.innerHTML = renderDictSensesHtml(ext.dictSenses, ext.synonyms, ext.antonyms) || `<small style="color:var(--muted)">추가 사전 정보를 찾지 못했습니다.</small>`;
            };
          }
          return;
        }
        // Custom word from passages/daily sentences
        const cObj = (STATE.customVocab || []).find((x) => x.id === id);
        if (!cObj) return;
        const drawCustom = () => {
          const ctxHtml = cObj.context_en ? `<div class="ws-sense-group"><div class="ws-section-label">원문 문맥 예문</div><div style="font-family:var(--font-serif)">${esc(cObj.context_en)}</div></div>` : "";
          box.innerHTML = (renderDictSensesHtml(cObj.dictSenses, cObj.synonyms, cObj.antonyms) || `<div style="color:var(--muted)">저장된 상세 뜻이 없습니다.</div>`) + ctxHtml;
        };
        if (Array.isArray(cObj.dictSenses) && cObj.dictSenses.length) {
          drawCustom();
        } else {
          box.innerHTML = `<small style="color:var(--muted)">사전 전체 뜻을 불러오는 중…</small>`;
          const ext = await lookupWordExternal(cObj.word);
          if (ext.ipa && !cObj.ipa) cObj.ipa = ext.ipa;
          if (ext.pos && !cObj.pos) cObj.pos = ext.pos;
          if (ext.dictSenses && ext.dictSenses.length) cObj.dictSenses = ext.dictSenses;
          if (ext.examples && ext.examples.length) cObj.examples = ext.examples;
          if (ext.synonyms && ext.synonyms.length) cObj.synonyms = Array.from(new Set([...(cObj.synonyms || []), ...ext.synonyms])).slice(0, 8);
          if (ext.antonyms && ext.antonyms.length) cObj.antonyms = ext.antonyms;
          if ((!cObj.meaning_ko || cObj.meaning_ko === "(뜻 입력 필요)") && ext.meaning_ko) cObj.meaning_ko = ext.meaning_ko;
          saveState();
          drawCustom();
        }
      };
    });
    el.querySelectorAll("[data-wb-del]").forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.wbDel;
        const kind = b.dataset.wbKind;
        if (kind === "bookmark") STATE.bookmarks = STATE.bookmarks.filter((x) => x !== id);
        else STATE.customVocab = (STATE.customVocab || []).filter((c) => c.id !== id);
        saveState();
        toast("내 단어장에서 삭제했습니다.");
        renderWordbook(el);
      };
    });
  }

  // --------------------------------------------------------------------------
  // Cloudflare Worker + D1 Cross-Device Auth & Smart Merge Sync
  // --------------------------------------------------------------------------
  function mergeStates(local, remote) {
    if (!remote || typeof remote !== "object") return Object.assign({}, local);
    const out = Object.assign(defaultState(), local);

    // Numeric high-water marks
    out.xp = Math.max(local.xp || 0, remote.xp || 0);
    out.questDay = Math.max(local.questDay || 1, remote.questDay || 1);
    out.dailyVocabGoal = Math.max(local.dailyVocabGoal || 15, remote.dailyVocabGoal || 15);
    out.updatedAt = Math.max(local.updatedAt || 0, remote.updatedAt || 0);

    // Sets / unions
    out.bookmarks = Array.from(new Set([...(local.bookmarks || []), ...(remote.bookmarks || [])]));
    out.vocabMistakes = Array.from(new Set([...(local.vocabMistakes || []), ...(remote.vocabMistakes || [])]));
    out.studyDates = Array.from(new Set([...(local.studyDates || []), ...(remote.studyDates || [])])).sort();

    // completed
    out.completed = Object.assign({}, remote.completed || {}, local.completed || {});

    // questProgress union per day
    const qp = {};
    const qDays = new Set([...Object.keys(remote.questProgress || {}), ...Object.keys(local.questProgress || {})]);
    qDays.forEach((d) => {
      const a = (local.questProgress && local.questProgress[d]) || {};
      const b = (remote.questProgress && remote.questProgress[d]) || {};
      qp[d] = {
        m1: !!(a.m1 || b.m1),
        m2: !!(a.m2 || b.m2),
        m3: !!(a.m3 || b.m3),
        clearedAt: a.clearedAt || b.clearedAt || undefined,
      };
      if (!qp[d].clearedAt) delete qp[d].clearedAt;
    });
    out.questProgress = qp;

    // vocabSrs: prefer latest lastReviewed or higher level
    const srs = {};
    const sIds = new Set([...Object.keys(remote.vocabSrs || {}), ...Object.keys(local.vocabSrs || {})]);
    sIds.forEach((id) => {
      const a = local.vocabSrs && local.vocabSrs[id];
      const b = remote.vocabSrs && remote.vocabSrs[id];
      if (a && !b) srs[id] = a;
      else if (b && !a) srs[id] = b;
      else if ((b.lastReviewed || 0) > (a.lastReviewed || 0)) srs[id] = b;
      else if ((a.lastReviewed || 0) > (b.lastReviewed || 0)) srs[id] = a;
      else srs[id] = (b.lv || 0) > (a.lv || 0) ? b : a;
    });
    out.vocabSrs = srs;

    // customVocab: dedupe by lowercase word, keep newest addedAt
    const cvMap = new Map();
    for (const item of [...(remote.customVocab || []), ...(local.customVocab || [])]) {
      if (!item || !item.word) continue;
      const k = item.word.toLowerCase();
      const prev = cvMap.get(k);
      if (!prev || (item.addedAt || 0) >= (prev.addedAt || 0)) cvMap.set(k, item);
    }
    out.customVocab = Array.from(cvMap.values()).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));

    // unitAnswers & drafts
    const ua = {};
    const uaKeys = new Set([...Object.keys(remote.unitAnswers || {}), ...Object.keys(local.unitAnswers || {})]);
    uaKeys.forEach((k) => {
      const a = (local.unitAnswers && local.unitAnswers[k]) || {};
      const b = (remote.unitAnswers && remote.unitAnswers[k]) || {};
      ua[k] = {
        mcq: Object.assign({}, b.mcq || {}, a.mcq || {}),
        ctw: Object.assign({}, b.ctw || {}, a.ctw || {}),
        bs: Object.assign({}, b.bs || {}, a.bs || {}),
        practiced: Array.from(new Set([...(b.practiced || []), ...(a.practiced || [])])),
      };
    });
    out.unitAnswers = ua;

    out.drafts = Object.assign({}, remote.drafts || {}, local.drafts || {});
    out.questionMistakes = Object.assign({}, remote.questionMistakes || {}, local.questionMistakes || {});

    // savedSessions: per key keep latest updatedAt
    const ss = {};
    const ssKeys = new Set([...Object.keys(remote.savedSessions || {}), ...Object.keys(local.savedSessions || {})]);
    ssKeys.forEach((k) => {
      const a = local.savedSessions && local.savedSessions[k];
      const b = remote.savedSessions && remote.savedSessions[k];
      if (a && !b) ss[k] = a;
      else if (b && !a) ss[k] = b;
      else ss[k] = (b.updatedAt || 0) > (a.updatedAt || 0) ? b : a;
    });
    out.savedSessions = ss;

    // resume: keep latest updatedAt
    const lr = (local.resume && local.resume.updatedAt) || 0;
    const rr = (remote.resume && remote.resume.updatedAt) || 0;
    out.resume = rr > lr ? remote.resume : (local.resume || remote.resume || {});

    // todayStats: take max per day/field
    const ts = {};
    const tKeys = new Set([...Object.keys(remote.todayStats || {}), ...Object.keys(local.todayStats || {})]);
    tKeys.forEach((d) => {
      const a = (local.todayStats && local.todayStats[d]) || {};
      const b = (remote.todayStats && remote.todayStats[d]) || {};
      ts[d] = {
        vocab: Math.max(a.vocab || 0, b.vocab || 0),
        units: Math.max(a.units || 0, b.units || 0),
        xp: Math.max(a.xp || 0, b.xp || 0),
      };
    });
    out.todayStats = ts;

    // mockHistory dedupe by date+rPct+lPct
    const mhMap = new Map();
    for (const h of [...(local.mockHistory || []), ...(remote.mockHistory || [])]) {
      if (!h) continue;
      mhMap.set(`${h.date}_${h.rPct}_${h.lPct}_${h.estBand}`, h);
    }
    out.mockHistory = Array.from(mhMap.values()).sort((a, b) => String(b.date).localeCompare(String(a.date)));

    // Keep user preference theme/fontScale from local if set
    out.theme = local.theme || remote.theme || "light";
    out.fontScale = local.fontScale || remote.fontScale || "md";
    out.soundFx = local.soundFx !== undefined ? local.soundFx : (remote.soundFx !== undefined ? remote.soundFx : true);
    return out;
  }

  const CloudSync = {
    _pushTimer: null,
    _status: "idle", // idle | syncing | synced | offline
    getAuth() {
      try {
        const raw = localStorage.getItem(AUTH_STORAGE_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    },
    setAuth(auth) {
      try {
        if (auth) localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
        else localStorage.removeItem(AUTH_STORAGE_KEY);
      } catch {}
      this.updateBadge();
    },
    isLoggedIn() {
      const a = this.getAuth();
      return !!(a && a.token && a.username);
    },
    setStatus(st) {
      this._status = st;
      this.updateBadge();
    },
    updateBadge() {
      const btn = document.getElementById("cloudAuthBtn");
      const lbl = document.getElementById("cloudAuthLabel");
      if (!btn || !lbl) return;
      const auth = this.getAuth();
      btn.classList.remove("synced", "syncing", "offline");
      if (!auth || !auth.token) {
        lbl.textContent = "로그인";
        return;
      }
      if (this._status === "syncing") {
        btn.classList.add("syncing");
        lbl.textContent = "동기화…";
      } else if (this._status === "offline") {
        btn.classList.add("offline");
        lbl.textContent = auth.username;
      } else {
        btn.classList.add("synced");
        lbl.textContent = auth.username;
      }
    },
    schedulePush() {
      if (!this.isLoggedIn()) return;
      clearTimeout(this._pushTimer);
      this._pushTimer = setTimeout(() => this.pushNow({ quiet: true }), 1200);
    },
    async pushNow(opts = {}) {
      const auth = this.getAuth();
      if (!auth || !auth.token) return false;
      this.setStatus("syncing");
      try {
        const res = await fetch(`${CLOUD_API_BASE}/api/state`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${auth.token}`,
          },
          body: JSON.stringify({ state: STATE, updatedAt: STATE.updatedAt || Date.now() }),
        });
        if (res.status === 401) {
          this.setAuth(null);
          if (!opts.quiet) toast("로그인 세션이 만료되었습니다. 다시 로그인해 주세요.");
          return false;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        auth.lastSyncAt = Date.now();
        this.setAuth(auth);
        this.setStatus("synced");
        if (!opts.quiet) toast("클라우드 동기화가 완료되었습니다.");
        return !!data.ok;
      } catch {
        this.setStatus("offline");
        if (!opts.quiet) toast("네트워크 연결을 확인해 주세요. 로컬에는 안전하게 저장되어 있습니다.");
        return false;
      }
    },
    async pullAndMerge(opts = {}) {
      const auth = this.getAuth();
      if (!auth || !auth.token) return false;
      this.setStatus("syncing");
      try {
        const res = await fetch(`${CLOUD_API_BASE}/api/state`, {
          headers: { "Authorization": `Bearer ${auth.token}` },
        });
        if (res.status === 401) {
          this.setAuth(null);
          if (!opts.quiet) toast("로그인 세션이 만료되었습니다. 다시 로그인해 주세요.");
          return false;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (data.state && typeof data.state === "object") {
          const prevStr = JSON.stringify(STATE);
          const merged = mergeStates(STATE, data.state);
          _suppressCloudPush = true;
          STATE = merged;
          saveState();
          _suppressCloudPush = false;
          restoreResumeState();
          updateSidebarStats();
          if (JSON.stringify(STATE) !== prevStr) {
            render();
            if (!opts.quiet) toast("다른 기기의 학습 기록을 병합했습니다.");
          }
          // If local had newer/extra changes than remote, push merged back
          if ((STATE.updatedAt || 0) >= (data.updatedAt || 0) && JSON.stringify(STATE) !== JSON.stringify(data.state)) {
            await this.pushNow({ quiet: true });
          } else {
            auth.lastSyncAt = Date.now();
            this.setAuth(auth);
            this.setStatus("synced");
          }
        } else {
          // Remote is empty — upload current local state
          await this.pushNow({ quiet: true });
        }
        return true;
      } catch {
        this.setStatus("offline");
        return false;
      }
    },
    async authenticate(mode, username, password) {
      const ep = mode === "register" ? "/api/auth/register" : "/api/auth/login";
      const res = await fetch(`${CLOUD_API_BASE}${ep}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json().catch(() => ({ ok: false, error: "응답 오류" }));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "인증에 실패했습니다.");
      }
      this.setAuth({ token: data.token, username: data.username, lastSyncAt: Date.now() });
      if (data.state && typeof data.state === "object") {
        _suppressCloudPush = true;
        STATE = mergeStates(STATE, data.state);
        saveState();
        _suppressCloudPush = false;
        restoreResumeState();
        updateSidebarStats();
      }
      await this.pushNow({ quiet: true });
      render();
      return data;
    },
    logout() {
      clearTimeout(this._pushTimer);
      this.setAuth(null);
      this.setStatus("idle");
      toast("로그아웃되었습니다. 이 기기의 로컬 기록은 그대로 유지됩니다.");
    },
  };

  function handleCloudAuthHashCallback() {
    const hash = window.location.hash || "";
    if (hash.startsWith("#thv_auth=")) {
      const encoded = decodeURIComponent(hash.slice("#thv_auth=".length));
      try {
        history.replaceState(null, "", window.location.pathname + window.location.search);
      } catch {}
      try {
        const pad = encoded.length % 4 ? "=".repeat(4 - (encoded.length % 4)) : "";
        const bin = atob(encoded.replace(/-/g, "+").replace(/_/g, "/") + pad);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const payload = JSON.parse(new TextDecoder().decode(bytes));
        if (payload && payload.token && payload.username) {
          CloudSync.setAuth({
            token: payload.token,
            username: payload.username,
            name: payload.name || "",
            provider: payload.provider || "google",
            lastSyncAt: Date.now(),
          });
          toast(`Google 계정(${payload.username})으로 로그인되었습니다. 학습 기록을 동기화합니다.`);
          setTimeout(() => CloudSync.pullAndMerge({ quiet: false }), 100);
        }
      } catch {
        toast("Google 로그인 응답을 처리하지 못했습니다. 다시 시도해 주세요.");
      }
      return true;
    }
    if (hash.startsWith("#thv_auth_err=")) {
      const err = decodeURIComponent(hash.slice("#thv_auth_err=".length));
      try {
        history.replaceState(null, "", window.location.pathname + window.location.search);
      } catch {}
      const msgMap = {
        not_configured: "Google OAuth 클라이언트 설정(Client ID / Secret)이 아직 연결되지 않았습니다.",
        unauthorized_email: "허용된 Google 계정이 아닙니다.",
        email_unverified: "이메일 인증이 완료된 Google 계정으로 다시 시도해 주세요.",
        invalid_state: "로그인 요청이 만료되었습니다. 다시 'Google로 계속하기'를 눌러 주세요.",
        access_denied: "Google 로그인이 취소되었습니다.",
      };
      toast(msgMap[err] || `Google 로그인 실패 (${err}). 다시 시도해 주세요.`);
      return true;
    }
    return false;
  }

  function openCloudAuthModal() {
    const modal = document.getElementById("thvDialog");
    if (!modal) return;
    const close = () => { modal.classList.remove("open"); modal.setAttribute("aria-hidden", "true"); };

    const auth = CloudSync.getAuth();
    if (auth && auth.token) {
      const lastStr = auth.lastSyncAt ? new Date(auth.lastSyncAt).toLocaleString("ko-KR") : "방금";
      const providerBadge = auth.provider === "google" ? `<span class="badge teal">Google 연동</span>` : `<span class="badge">아이디 계정</span>`;
      modal.innerHTML = `
        <div class="ws-card" role="dialog" aria-label="클라우드 동기화 계정">
          <div class="ws-head">
            <div>
              <div class="ws-word" style="font-size:1.25rem">클라우드 동기화</div>
              <div class="ws-meta"><span class="badge success">${esc(auth.username)}</span> ${providerBadge} <span>Cloudflare D1</span></div>
            </div>
            <button type="button" class="btn-icon" id="caClose" aria-label="닫기">${svgIcon("x", 16)}</button>
          </div>
          <div class="ws-section">
            <div class="ws-section-label">동기화 상태</div>
            <div style="font-size:0.88rem">마지막 동기화: <strong>${esc(lastStr)}</strong></div>
            <div style="font-size:0.82rem;color:var(--muted);margin-top:6px">저장 항목: 어휘 진도(${Object.keys(STATE.vocabSrs || {}).length}개) · 내 단어장(${getMyWordbookItems().length}개) · XP(${STATE.xp || 0}) · 이어하기 위치</div>
          </div>
          <div class="ws-actions">
            <button type="button" class="btn-primary" id="caSyncNow">지금 동기화</button>
            <button type="button" class="btn-secondary" id="caLogout">로그아웃</button>
          </div>
        </div>
      `;
      modal.querySelector("#caClose").onclick = close;
      modal.querySelector("#caSyncNow").onclick = async () => {
        await CloudSync.pullAndMerge({ quiet: false });
        close();
      };
      modal.querySelector("#caLogout").onclick = () => {
        CloudSync.logout();
        close();
      };
      modal.onclick = (e) => { if (e.target === modal) close(); };
      modal.classList.add("open");
      modal.setAttribute("aria-hidden", "false");
      return;
    }

    let mode = "login";
    const draw = () => {
      modal.innerHTML = `
        <div class="ws-card" role="dialog" aria-label="로그인 및 기기 동기화">
          <div class="ws-head">
            <div>
              <div class="ws-word" style="font-size:1.25rem">${mode === "login" ? "로그인 · 자동 동기화" : "새 계정 만들기"}</div>
              <div class="ws-meta"><span>맥·아이폰·아이패드 어디서나 같은 진도와 내 단어장</span></div>
            </div>
            <button type="button" class="btn-icon" id="caClose" aria-label="닫기">${svgIcon("x", 16)}</button>
          </div>
          <button type="button" class="thv-google-btn" id="caGoogleBtn">
            <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
              <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/>
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/>
              <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"/>
              <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/>
            </svg>
            <span>Google로 계속하기</span>
          </button>
          <div class="thv-auth-divider"><span>또는 아이디로 로그인</span></div>
          <div class="subtabs" style="margin-bottom:12px">
            <button type="button" class="subtab ${mode === "login" ? "active" : ""}" id="caTabLogin">로그인</button>
            <button type="button" class="subtab ${mode === "register" ? "active" : ""}" id="caTabReg">계정 만들기</button>
          </div>
          <div style="display:grid;gap:10px">
            <input type="text" class="ws-meaning-inp" id="caUser" placeholder="아이디 (예: oskwon)" autocomplete="username" autocapitalize="none" />
            <input type="password" class="ws-meaning-inp" id="caPass" placeholder="비밀번호 (4자 이상)" autocomplete="${mode === "login" ? "current-password" : "new-password"}" />
            <div id="caErr" style="font-size:0.82rem;color:var(--danger);min-height:18px"></div>
            <button type="button" class="btn-primary" id="caSubmit">${mode === "login" ? "로그인하고 동기화" : "계정 만들고 지금 기록 올리기"}</button>
          </div>
          <p style="font-size:0.76rem;color:var(--muted);margin:12px 0 0;line-height:1.5">개인 Cloudflare D1 무료 DB에 암호화 저장됩니다. 로그인하면 이 기기의 기존 학습 기록은 사라지지 않고 서버 기록과 자동으로 병합됩니다.</p>
        </div>
      `;
      modal.querySelector("#caClose").onclick = close;
      const gBtn = modal.querySelector("#caGoogleBtn");
      if (gBtn) {
        gBtn.onclick = () => {
          const ret = window.location.origin + window.location.pathname;
          window.location.href = `${CLOUD_API_BASE}/api/auth/google/start?redirect=${encodeURIComponent(ret)}`;
        };
      }
      modal.querySelector("#caTabLogin").onclick = () => { mode = "login"; draw(); };
      modal.querySelector("#caTabReg").onclick = () => { mode = "register"; draw(); };
      const submit = async () => {
        const u = modal.querySelector("#caUser").value.trim();
        const p = modal.querySelector("#caPass").value;
        const errEl = modal.querySelector("#caErr");
        const btn = modal.querySelector("#caSubmit");
        errEl.textContent = "";
        btn.disabled = true;
        btn.textContent = "처리 중…";
        try {
          await CloudSync.authenticate(mode, u, p);
          toast(mode === "register" ? "계정이 생성되고 현재 학습 기록이 동기화되었습니다." : "로그인 및 기기 동기화가 완료되었습니다.");
          close();
        } catch (err) {
          errEl.textContent = err.message || "연결에 실패했습니다.";
          btn.disabled = false;
          btn.textContent = mode === "login" ? "로그인하고 동기화" : "계정 만들고 지금 기록 올리기";
        }
      };
      modal.querySelector("#caSubmit").onclick = submit;
      modal.querySelector("#caPass").onkeydown = (e) => { if (e.key === "Enter") submit(); };
    };
    draw();
    modal.onclick = (e) => { if (e.target === modal) close(); };
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
  }

  // --------------------------------------------------------------------------
  // Bootstrap
  // --------------------------------------------------------------------------
  function init() {
    restoreResumeState();
    applyTheme();
    applyFontScale();
    AudioEngine.init();
    updateSidebarStats();

    document.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.onclick = () => setTab(btn.dataset.tab);
    });

    const fsBtn = document.getElementById("fontSizeBtn");
    const mFsBtn = document.getElementById("mobileFontBtn");
    if (fsBtn) fsBtn.onclick = cycleFontScale;
    if (mFsBtn) mFsBtn.onclick = cycleFontScale;

    const tTogBtn = document.getElementById("themeToggle");
    const mTBtn = document.getElementById("mobileThemeBtn");
    if (tTogBtn) tTogBtn.onclick = toggleTheme;
    if (mTBtn) mTBtn.onclick = toggleTheme;
    document.getElementById("exportBtn").onclick = exportProgress;
    document.getElementById("mobileExportBtn").onclick = exportProgress;
    const ccBtn = document.getElementById("copyCodeBtn");
    const pcBtn = document.getElementById("pasteCodeBtn");
    if (ccBtn) ccBtn.onclick = exportProgressCode;
    if (pcBtn) pcBtn.onclick = importProgressCode;

    // Delegated click-to-zoom for all 12 bespoke SVG diagrams
    document.addEventListener("click", (e) => {
      const card = e.target.closest && e.target.closest("[data-zoom-src]");
      if (card) {
        openLightbox(card.dataset.zoomSrc, card.dataset.zoomTitle);
      }
    });
    const lb = document.getElementById("diagramLightbox");
    const lbClose = document.getElementById("lightboxClose");
    if (lbClose) lbClose.onclick = closeLightbox;
    if (lb) lb.onclick = (e) => { if (e.target === lb) closeLightbox(); };
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeLightbox(); });

    const impFile = document.getElementById("importFile");
    document.getElementById("importBtn").onclick = () => impFile.click();
    document.getElementById("mobileImportBtn").onclick = () => impFile.click();
    impFile.onchange = (e) => { if (e.target.files[0]) importProgress(e.target.files[0]); e.target.value = ""; };

    const drawer = document.getElementById("mobileDrawer");
    document.getElementById("mobileMoreBtn").onclick = () => drawer.classList.add("open");
    document.getElementById("closeDrawerBtn").onclick = () => drawer.classList.remove("open");
    drawer.onclick = (e) => { if (e.target === drawer) drawer.classList.remove("open"); };

    // Word lookup quick dictionary modal, feature guide & global English word click-to-study
    const openFeatureGuideModal = () => {
      const dlg = document.getElementById("thvDialog");
      if (!dlg) return;
      const close = () => { dlg.classList.remove("open"); dlg.setAttribute("aria-hidden", "true"); };
      dlg.innerHTML = `
        <div class="ws-card fg-card" role="dialog" aria-modal="true" aria-label="토플해보카 기능 안내">
          <div class="ws-head" style="margin-bottom:14px">
            <div>
              <div class="ws-word" style="font-size:1.3rem">토플해보카 바로 쓰기 가이드</div>
              <div class="ws-meta"><span>원하는 기능의 버튼을 눌러 바로 체험해 보세요</span></div>
            </div>
            <button type="button" class="btn-icon" id="fgCloseBtn" aria-label="닫기">${svgIcon("x", 18)}</button>
          </div>
          <div class="fg-grid">
            <div class="fg-item">
              <div class="fg-ico dom-vocab">${svgIcon("cards", 18)}</div>
              <div class="fg-body">
                <strong>매일 45분 자동 코스</strong>
                <small>오늘의 미션 3개를 풀면 자동 완료 체크되며, 중간에 나가도 홈 상단에서 바로 이어할 수 있어요.</small>
                <button type="button" class="btn-secondary btn-sm" id="fgGoVocab">미션 1 바로 시작 →</button>
              </div>
            </div>
            <div class="fg-item">
              <div class="fg-ico dom-bridge">${svgIcon("search", 18)}</div>
              <div class="fg-body">
                <strong>어디서나 영단어 터치 사전</strong>
                <small>지문·예문의 영단어를 누르거나 상단 「영한 사전」으로 검색해 뜻·발음·따라쓰기까지 바로 익혀요.</small>
                <button type="button" class="btn-secondary btn-sm" id="fgGoDict">영한 사전 열기 →</button>
              </div>
            </div>
            <div class="fg-item">
              <div class="fg-ico dom-wordbook">${svgIcon("bookmark", 18)}</div>
              <div class="fg-body">
                <strong>내 단어장 &amp; 자동 복습</strong>
                <small>담은 단어와 틀린 단어가 모여 1·3·7·14·30일 주기로 빈칸 퀴즈에 자동 재출제됩니다.</small>
                <button type="button" class="btn-secondary btn-sm" id="fgGoWb">내 단어장 열기 →</button>
              </div>
            </div>
            <div class="fg-item">
              <div class="fg-ico dom-listening">${svgIcon("repeat", 18)}</div>
              <div class="fg-body">
                <strong>맥 ↔ 아이폰 자동 동기화</strong>
                <small>상단 「로그인」 한 번이면 어느 기기에서나 같은 진도·XP·단어장으로 이어서 공부해요.</small>
                <button type="button" class="btn-secondary btn-sm" id="fgGoSync">로그인 · 동기화 →</button>
              </div>
            </div>
          </div>
        </div>
      `;
      dlg.querySelector("#fgCloseBtn").onclick = close;
      dlg.onclick = (e) => { if (e.target === dlg) close(); };
      dlg.querySelector("#fgGoVocab").onclick = () => {
        close();
        const qp = getQuestPlan(STATE.questDay || 1);
        qp.missions[0].launch();
      };
      dlg.querySelector("#fgGoDict").onclick = () => { close(); openQuickDictionaryModal(); };
      dlg.querySelector("#fgGoWb").onclick = () => { close(); setTab("wordbook"); };
      dlg.querySelector("#fgGoSync").onclick = () => { close(); openCloudAuthModal(); };
      dlg.classList.add("open");
      dlg.setAttribute("aria-hidden", "false");
    };

    const wlBtn = document.getElementById("wordLookupModeBtn");
    if (wlBtn) wlBtn.onclick = () => openQuickDictionaryModal();
    const helpBtn = document.getElementById("helpGuideBtn");
    if (helpBtn) helpBtn.onclick = openFeatureGuideModal;
    const dHelpBtn = document.getElementById("drawerHelpBtn");
    if (dHelpBtn) dHelpBtn.onclick = () => {
      document.getElementById("mobileDrawer")?.classList.remove("open");
      openFeatureGuideModal();
    };
    const wlOffBtn = document.getElementById("lookupActiveOffBtn");
    if (wlOffBtn) wlOffBtn.onclick = () => toggleWordLookupMode(false);
    document.addEventListener("click", (e) => {
      const openDictEl = e.target.closest && e.target.closest("[data-open-dict]");
      if (openDictEl) { e.preventDefault(); openQuickDictionaryModal(); return; }
      const togLookupEl = e.target.closest && e.target.closest("[data-tog-lookup]");
      if (togLookupEl) {
        e.preventDefault();
        toggleWordLookupMode();
        togLookupEl.classList.toggle("active", UI.wordLookupMode);
        togLookupEl.textContent = `보기 단어도 터치 ${UI.wordLookupMode ? "ON" : "OFF"}`;
      }
    });
    bindWordTapDelegation();

    // Cloud Auth & Cross-Device Sync
    const authBtn = document.getElementById("cloudAuthBtn");
    if (authBtn) authBtn.onclick = openCloudAuthModal;
    const handledOAuth = handleCloudAuthHashCallback();
    CloudSync.updateBadge();
    if (!handledOAuth && CloudSync.isLoggedIn()) CloudSync.pullAndMerge({ quiet: true });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && CloudSync.isLoggedIn()) {
        CloudSync.pullAndMerge({ quiet: true });
      }
    });

    render();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
