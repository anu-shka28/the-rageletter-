/* ==========================================================
   RageLetter — Vanilla JavaScript Engine
   All state lives strictly in JS memory (no localStorage,
   no real cookies, no frameworks, no external APIs).
   Includes concurrency-capped Web Audio API ragebait sounds.
   ========================================================== */

(() => {
  "use strict";

  /* ----------------------------------------------------------
     1. Central In-Memory State & Z-Index Manager
     ---------------------------------------------------------- */
  const state = {
    stage: "cookies",
    // Gravity fall runs at most once per session (kept across Try again, reset on full Reset)
    gravityPlayed: false,

    // Only plain counter shown in UI (no total, no target)
    popupsClosedTotal: 0,
    tasksCompleted: new Set(),
    achievements: {
      premiumAnnoyance: false,
      humanLeft: false,
      popupSurvivor: false,
      companyHistorian: false,
      cookieEscapist: false,
      peaceSeeker: false
    },
    popupCloseAttempts: new Set(),

    // UI counters
    globalClicks: 0,
    keepBtnClicks: 0,
    clapCount: 0,
    logoClicks: 0,
    patience: 0,
    lastPatienceMilestone: 0,
    cookiesAcceptedOnce: false,
    helpBotEscaped: false,
    soundMuted: false,

    // Cookie popup state
    cookieExtraCount: 0,
    cookieConfirmStep: false,

    // HelpBot state
    botOpen: false,
    botMessageCount: 0,
    botHumanClicks: 0,
    botTypingTimer: null,
    botTickTimer: null,
    botInitialized: false,

    // Cascade state
    cascadeTimers: [],
    fakeLoadTimers: [],
    finalUnsubShown: false,
    sanityPopupShown: false,

    // Lights-out rotating sarcasm & dynamic lamp
    darkSarcasmIndex: 0,
    darkSarcasmInterval: null,
    lampEl: null,
    lampActivating: false,
    lightsFadeTimer: null,

    // Tracked fall / transition timers so none linger
    fallTimers: [],
    loaderTimers: [],
    waitCursorTimer: null,
    bannerTimer: null
  };

  const zManager = {
    current: 2100,
    next() {
      this.current += 10;
      return this.current;
    },
    reset() {
      this.current = 2100;
    }
  };

  /* ----------------------------------------------------------
     2. Ragebait Sound Manager (Web Audio API + max 3 voices)
     Lazily initialized only after the first user click.
     ---------------------------------------------------------- */
  const sound = {
    ctx: null,
    masterGain: null,
    unlocked: false,
    activeVoices: 0,
    maxVoices: 3,

    reserveVoice(durationSec) {
      if (state.soundMuted || this.activeVoices >= this.maxVoices) return false;
      this.activeVoices += 1;
      setTimeout(() => {
        this.activeVoices = Math.max(0, this.activeVoices - 1);
      }, Math.max(60, Math.ceil(durationSec * 1000) + 40));
      return true;
    },

    ensureContext() {
      if (state.soundMuted) return null;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = 0.2; // Moderate, comfortable volume
        this.masterGain.connect(this.ctx.destination);
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      this.unlocked = true;
      return this.ctx;
    },

    unlockFromGesture() {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = state.soundMuted ? 0 : 0.2;
        this.masterGain.connect(this.ctx.destination);
      } else if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      this.unlocked = true;
    },

    setMuted(muted) {
      state.soundMuted = muted;
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setValueAtTime(muted ? 0 : 0.2, this.ctx.currentTime);
      }
    },

    tone({ type = "sine", freq = 440, endFreq = null, dur = 0.12, gain = 0.26, delay = 0, ctx = null }) {
      const c = ctx || this.ensureContext();
      if (!c || !this.masterGain) return;
      const start = c.currentTime + delay;
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      if (endFreq !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + dur);
      }
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(gain, start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    },

    noiseSweep({ dur = 0.35, startFreq = 1200, endFreq = 350, gain = 0.2, type = "bandpass", delay = 0, q = 1.6 }) {
      const ctx = this.ensureContext();
      if (!ctx || !this.masterGain) return;
      const start = ctx.currentTime + delay;
      const sampleRate = ctx.sampleRate;
      const length = Math.max(1, Math.floor(sampleRate * dur));
      const buffer = ctx.createBuffer(1, length, sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / length);
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = type;
      if (filter.Q) filter.Q.setValueAtTime(q, start);
      filter.frequency.setValueAtTime(startFreq, start);
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), start + dur);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(gain, start + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      src.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain);
      src.start(start);
    },

    popup() {
      if (!this.reserveVoice(0.1)) return;
      this.tone({ type: "triangle", freq: 340, endFreq: 660, dur: 0.09, gain: 0.22 });
    },

    bruh() {
      if (!this.reserveVoice(0.32)) return;
      this.tone({ type: "triangle", freq: 145, endFreq: 68, dur: 0.28, gain: 0.34 });
      this.tone({ type: "sine", freq: 100, endFreq: 55, dur: 0.24, gain: 0.24, delay: 0.02 });
    },

    sadTrombone() {
      if (!this.reserveVoice(1.25)) return;
      const notes = [
        { f: 293.66, e: 280, d: 0.24, delay: 0 },
        { f: 277.18, e: 265, d: 0.24, delay: 0.26 },
        { f: 261.63, e: 250, d: 0.24, delay: 0.52 },
        { f: 246.94, e: 185, d: 0.48, delay: 0.78 }
      ];
      notes.forEach((n) => {
        this.tone({ type: "sawtooth", freq: n.f, endFreq: n.e, dur: n.d, gain: 0.12, delay: n.delay });
      });
    },

    boing() {
      if (!this.reserveVoice(0.28)) return;
      const ctx = this.ensureContext();
      if (!ctx || !this.masterGain) return;
      const start = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(190, start);
      osc.frequency.exponentialRampToValueAtTime(520, start + 0.08);
      osc.frequency.exponentialRampToValueAtTime(240, start + 0.17);
      osc.frequency.exponentialRampToValueAtTime(360, start + 0.25);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(0.24, start + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.27);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.29);
    },

    dunDunDuun() {
      if (!this.reserveVoice(0.95)) return;
      this.tone({ type: "sawtooth", freq: 146.83, dur: 0.2, gain: 0.13, delay: 0 });
      this.tone({ type: "sawtooth", freq: 146.83, dur: 0.2, gain: 0.13, delay: 0.22 });
      this.tone({ type: "sawtooth", freq: 138.59, endFreq: 120, dur: 0.5, gain: 0.15, delay: 0.45 });
    },

    errorDing() {
      if (!this.reserveVoice(0.26)) return;
      this.tone({ type: "triangle", freq: 420, dur: 0.1, gain: 0.22, delay: 0 });
      this.tone({ type: "triangle", freq: 310, dur: 0.14, gain: 0.22, delay: 0.1 });
    },

    whoosh() {
      if (!this.reserveVoice(0.42)) return;
      this.noiseSweep({ dur: 0.38, startFreq: 1900, endFreq: 260, gain: 0.22, type: "bandpass", q: 1.4 });
    },

    crowdAww() {
      if (!this.reserveVoice(0.55)) return;
      this.noiseSweep({ dur: 0.5, startFreq: 780, endFreq: 260, gain: 0.18, type: "bandpass", q: 2.2 });
      this.tone({ type: "triangle", freq: 340, endFreq: 220, dur: 0.42, gain: 0.08, delay: 0.04 });
    },

    celebrate() {
      if (!this.reserveVoice(0.42)) return;
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
        this.tone({ type: "triangle", freq: f, dur: 0.13, gain: 0.18, delay: idx * 0.07 });
      });
    },

    shatter() {
      if (!this.reserveVoice(0.3)) return;
      this.noiseSweep({ dur: 0.24, startFreq: 3200, endFreq: 1400, gain: 0.26, type: "highpass", q: 1 });
      this.tone({ type: "square", freq: 1700, endFreq: 860, dur: 0.08, gain: 0.08, delay: 0.02 });
    },

    // Check for assets/fahhh.mp3 first; synthesize dramatic scream fallback if missing
    fahhh() {
      if (state.soundMuted) return;
      const playSynthScream = () => {
        if (!this.reserveVoice(1.75)) return;
        const ctx = this.ensureContext();
        if (!ctx || !this.masterGain) return;
        const start = ctx.currentTime;

        const osc = ctx.createOscillator();
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        const filter = ctx.createBiquadFilter();
        const g = ctx.createGain();

        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(600, start);
        osc.frequency.exponentialRampToValueAtTime(120, start + 1.5);

        // Vibrato
        lfo.type = "sine";
        lfo.frequency.setValueAtTime(6.2, start);
        lfoGain.gain.setValueAtTime(18, start);
        lfo.connect(lfoGain);
        lfoGain.connect(osc.frequency);

        filter.type = "bandpass";
        filter.frequency.setValueAtTime(750, start);
        filter.frequency.exponentialRampToValueAtTime(260, start + 1.5);
        filter.Q.setValueAtTime(2.5, start);

        g.gain.setValueAtTime(0.0001, start);
        g.gain.linearRampToValueAtTime(0.28, start + 0.08);
        g.gain.setValueAtTime(0.26, start + 1.15);
        g.gain.exponentialRampToValueAtTime(0.0001, start + 1.52);

        osc.connect(filter);
        filter.connect(g);
        g.connect(this.masterGain);
        osc.start(start);
        lfo.start(start);
        osc.stop(start + 1.56);
        lfo.stop(start + 1.56);

        // Short noise burst at the end
        this.noiseSweep({ dur: 0.24, startFreq: 1600, endFreq: 420, gain: 0.16, type: "bandpass", delay: 1.44 });
      };

      if (typeof Audio === "function") {
        try {
          const audio = new Audio("assets/fahhh.mp3");
          audio.volume = 0.4;
          let fellBack = false;
          const fallback = () => {
            if (fellBack) return;
            fellBack = true;
            playSynthScream();
          };
          audio.addEventListener("error", fallback, { once: true });
          const p = audio.play();
          if (p && typeof p.catch === "function") p.catch(fallback);
        } catch {
          playSynthScream();
        }
      } else {
        playSynthScream();
      }
    },

    ding() {
      if (!this.reserveVoice(0.32)) return;
      this.tone({ type: "sine", freq: 880, dur: 0.16, gain: 0.18, delay: 0 });
      this.tone({ type: "sine", freq: 1320, dur: 0.22, gain: 0.14, delay: 0.06 });
    },

    botMsg() {
      if (!this.reserveVoice(0.3)) return;
      this.tone({ type: "sine", freq: 587.33, dur: 0.15, gain: 0.18, delay: 0 });
      this.tone({ type: "sine", freq: 880, dur: 0.2, gain: 0.14, delay: 0.09 });
    },

    botTick() {
      if (!this.reserveVoice(0.06)) return;
      this.tone({ type: "triangle", freq: 720, endFreq: 520, dur: 0.035, gain: 0.08 });
    },

    milestone() {
      if (!this.reserveVoice(0.4)) return;
      [440, 554.37, 659.25].forEach((f, idx) => {
        this.tone({ type: "triangle", freq: f, dur: 0.14, gain: 0.18, delay: idx * 0.085 });
      });
    },

    farewell() {
      if (!this.reserveVoice(3.3)) return;
      const notes = [
        { f: 440, d: 0.72, delay: 0 },
        { f: 392, d: 0.72, delay: 0.68 },
        { f: 349.23, d: 0.85, delay: 1.36 },
        { f: 329.63, d: 1.15, delay: 2.15 }
      ];
      notes.forEach((n) => {
        const ctx = this.ensureContext();
        if (!ctx || !this.masterGain) return;
        const start = ctx.currentTime + n.delay;
        const osc = ctx.createOscillator();
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        const filter = ctx.createBiquadFilter();
        const g = ctx.createGain();

        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(n.f, start);
        lfo.type = "sine";
        lfo.frequency.setValueAtTime(5.2, start);
        lfoGain.gain.setValueAtTime(4.5, start);
        lfo.connect(lfoGain);
        lfoGain.connect(osc.frequency);

        filter.type = "lowpass";
        filter.frequency.setValueAtTime(920, start);

        g.gain.setValueAtTime(0.0001, start);
        g.gain.linearRampToValueAtTime(0.14, start + 0.14);
        g.gain.exponentialRampToValueAtTime(0.0001, start + n.d);

        osc.connect(filter);
        filter.connect(g);
        g.connect(this.masterGain);
        osc.start(start);
        lfo.start(start);
        osc.stop(start + n.d + 0.05);
        lfo.stop(start + n.d + 0.05);
      });
    },

    tada() {
      if (!this.reserveVoice(0.95)) return;
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        this.tone({
          type: "triangle",
          freq: f,
          dur: i === 3 ? 0.65 : 0.45,
          gain: 0.2,
          delay: i * 0.075
        });
      });
    }
  };

  /* ----------------------------------------------------------
     3. Constants & Content Data
     ---------------------------------------------------------- */
  const ACHIEVEMENT_META = {
    premiumAnnoyance: {
      title: "Premium Annoyance",
      emoji: "👑",
      desc: "Clicked the RageLetter logo repeatedly."
    },
    humanLeft: {
      title: "Human Has Left",
      emoji: "🚪",
      desc: "Asked to Talk to a Human too many times."
    },
    popupSurvivor: {
      title: "Popup Survivor",
      emoji: "🛡️",
      desc: "Tried closing stubborn pop-ups."
    },
    companyHistorian: {
      title: "Company Historian",
      emoji: "📜",
      desc: "Read RageLetter's totally real history."
    },
    cookieEscapist: {
      title: "Cookie Diplomat",
      emoji: "🍪",
      desc: "Survived the cookie preferences trap."
    },
    peaceSeeker: {
      title: "Inbox Enlightenment",
      emoji: "🕊️",
      desc: "Reached the peaceful cleared screen."
    }
  };

  const BANNER_MESSAGES = [
    "You're 2% closer to losing your sanity.",
    "Your patience is running low. Have a virtual biscuit.",
    "Our engagement metrics are beaming with pride!",
    "Fun fact: clicking harder does not speed up samosas.",
    "You're doing amazing, sweetie. Keep clicking!",
    "We noticed you're still here. We feel seen."
  ];

  const BANNER_COLORS = ["#ff2e93", "#00e5ff", "#a3e635", "#ffe135", "#ff7a18", "#c4b5fd"];

  const DARK_SARCASM_LINES = [
    "Oh no. The lights went out. What a surprise.",
    "Unsubscribing in the dark. Very brave.",
    "Electricity is a premium feature.",
    "Good luck in here. Really."
  ];

  const INITIAL_COOKIES = [
    {
      id: "snack",
      title: "Cookies that remember your snack preferences",
      desc: "Strictly necessary for samosa-to-chutney balance."
    },
    {
      id: "judge",
      title: "Cookies that judge you silently",
      desc: "Raises one polite corporate eyebrow whenever you hover Unsubscribe."
    },
    {
      id: "jar",
      title: "Cookies for our cookie jar",
      desc: "The editorial team gets hungry during layout meetings."
    },
    {
      id: "applause",
      title: "Cookies that applaud when you scroll",
      desc: "No sound, just enthusiastic internal telemetry."
    },
    {
      id: "acceptAll",
      title: "Accept All",
      desc: "Accept Absolutely Nothing."
    }
  ];

  const EXTRA_COOKIES = [
    {
      id: "extra1",
      title: "Cookies that remember you tried to disable cookies",
      desc: "Just so we can sigh politely next time."
    },
    {
      id: "extra2",
      title: "Cookies trained in reverse psychology",
      desc: "They definitely don't want you to leave them on."
    },
    {
      id: "extra3",
      title: "Emergency backup cookies",
      desc: "You asked for privacy, we brought friends."
    }
  ];

  const CAPTCHA_TILES = [
    { id: 0, emoji: "🚌", isBus: true, label: "Bus" },
    { id: 1, emoji: "🥟", isBus: false, label: "Samosa" },
    { id: 2, emoji: "🚌", isBus: true, label: "Bus" },
    { id: 3, emoji: "☕", isBus: false, label: "Chai" },
    { id: 4, emoji: "🚲", isBus: false, label: "Bicycle" },
    { id: 5, emoji: "🚌", isBus: true, label: "Bus" },
    { id: 6, emoji: "📚", isBus: false, label: "Books" },
    { id: 7, emoji: "🚌", isBus: true, label: "Bus" },
    { id: 8, emoji: "🛴", isBus: false, label: "Scooter" }
  ];

  const REASON_OPTIONS = [
    { label: "Too many emails", reply: "Have you tried reading fewer?" },
    { label: "Not enough samosas", reply: "Bold assumption. We have added 0 samosas to your inbox." },
    { label: "I don't remember signing up", reply: "That's the spirit! Neither do we." },
    { label: "My roommate subscribed me", reply: "Thank them from us. We just emailed them too." },
    { label: "I just want peace", reply: "Peace was never on the syllabus, unfortunately." }
  ];

  const ROUND1_FILLERS = [
    {
      accent: "#ffe135",
      title: "Subscribe to our podcast",
      desc: "3 hours weekly of students debating whether mint chutney counts as a soup.",
      cta: "Maybe Later"
    },
    {
      accent: "#9b5cff",
      title: "Quick Feedback",
      desc: "On a scale from 10 to 10, how warmly annoyed do you feel?",
      cta: "Not Now"
    },
    {
      accent: "#00e5ff",
      title: "Enable notifications?",
      desc: "We promise to ping you only when the canteen spoon count changes.",
      cta: "Close"
    },
    {
      accent: "#ff7a18",
      title: "Download our brochure (0 KB)",
      desc: "Contains zero bytes and infinite corporate optimism.",
      cta: "Skip"
    }
  ];

  const ROUND2_FILLERS = [
    {
      accent: "#ffe135",
      title: "Download our app (it is a website)",
      desc: "Same tabs, slightly louder icon.",
      cta: "No Thanks"
    },
    {
      accent: "#a3e635",
      title: "Win a free samosa",
      desc: "Eligibility: already holding a samosa.",
      cta: "Dismiss"
    },
    {
      accent: "#ff2e93",
      title: "Your 1,000th visit!",
      desc: "Mathematically impressive for someone who got here two minutes ago.",
      cta: "Cool"
    },
    {
      accent: "#00e5ff",
      title: "Join our podcast about newsletters",
      desc: "Episode 1: Reading our own emails out loud.",
      cta: "Skip"
    }
  ];

  /* ----------------------------------------------------------
     4. DOM References
     ---------------------------------------------------------- */
  const el = {
    muteToggleBtn: document.getElementById("muteToggleBtn"),
    muteIcon: document.getElementById("muteIcon"),
    muteLabel: document.getElementById("muteLabel"),

    topBanner: document.getElementById("topBanner"),
    toastContainer: document.getElementById("toastContainer"),
    confettiLayer: document.getElementById("confettiLayer"),
    shardLayer: document.getElementById("shardLayer"),
    pageShell: document.getElementById("pageShell"),

    headerLogoBtn: document.getElementById("headerLogoBtn"),
    cardLogoBtn: document.getElementById("cardLogoBtn"),
    achievementsBtn: document.getElementById("achievementsBtn"),

    likePostBtn: document.getElementById("likePostBtn"),
    clapCount: document.getElementById("clapCount"),
    remindNeverBtn: document.getElementById("remindNeverBtn"),
    maybeLaterBtn: document.getElementById("maybeLaterBtn"),

    movingBtnArena: document.getElementById("movingBtnArena"),
    keepSendingBtn: document.getElementById("keepSendingBtn"),
    chkDoubleNeg: document.getElementById("chkDoubleNeg"),
    chkSponsor: document.getElementById("chkSponsor"),
    chkDigest: document.getElementById("chkDigest"),
    fakeCloseBtn: document.getElementById("fakeCloseBtn"),
    fakeCancelBtn: document.getElementById("fakeCancelBtn"),
    enableNotifBtn: document.getElementById("enableNotifBtn"),
    ignoreNotifBtn: document.getElementById("ignoreNotifBtn"),

    siteFooter: document.getElementById("siteFooter"),
    footerPopupsClosed: document.getElementById("footerPopupsClosed"),
    patienceValue: document.getElementById("patienceValue"),
    patienceBarWrap: document.getElementById("patienceBarWrap"),
    patienceFill: document.getElementById("patienceFill"),
    patienceMessage: document.getElementById("patienceMessage"),
    openCookiesBtn: document.getElementById("openCookiesBtn"),
    openHelpBotFooterBtn: document.getElementById("openHelpBotFooterBtn"),
    unsubscribeTriggerBtn: document.getElementById("unsubscribeTriggerBtn"),

    modalBackdrop: document.getElementById("modalBackdrop"),
    popupLayer: document.getElementById("popupLayer"),

    // HelpBot
    helpBotLauncher: document.getElementById("helpBotLauncher"),
    botUnreadDot: document.getElementById("botUnreadDot"),
    helpBotPanel: document.getElementById("helpBotPanel"),
    helpBotMood: document.getElementById("helpBotMood"),
    helpBotCloseBtn: document.getElementById("helpBotCloseBtn"),
    helpBotMessages: document.getElementById("helpBotMessages"),
    helpBotTyping: document.getElementById("helpBotTyping"),
    talkHumanBtn: document.getElementById("talkHumanBtn"),
    botGoodbyeBtn: document.getElementById("botGoodbyeBtn"),
    helpBotForm: document.getElementById("helpBotForm"),
    helpBotInput: document.getElementById("helpBotInput"),

    // Full-screen overlays
    failureScreen: document.getElementById("failureScreen"),
    failureEmotionMsg: document.getElementById("failureEmotionMsg"),
    tryAgainBtn: document.getElementById("tryAgainBtn"),

    comebackSplash: document.getElementById("comebackSplash"),
    comebackText: document.getElementById("comebackText"),

    loaderScreen: document.getElementById("loaderScreen"),
    loaderStatusText: document.getElementById("loaderStatusText"),
    loaderBarWrap: document.getElementById("loaderBarWrap"),
    loaderFill: document.getElementById("loaderFill"),
    loaderPercent: document.getElementById("loaderPercent"),

    farewellScreen: document.getElementById("farewellScreen"),
    farewellContinueBtn: document.getElementById("farewellContinueBtn"),

    flashlightOverlay: document.getElementById("flashlightOverlay"),
    flashlightMask: document.getElementById("flashlightMask"),
    darkSarcasmLine: document.getElementById("darkSarcasmLine"),

    finalScreen: document.getElementById("finalScreen"),
    finalStats: document.getElementById("finalStats"),
    finalAchievements: document.getElementById("finalAchievements"),
    desiYesBtn1: document.getElementById("desiYesBtn1"),
    desiYesBtn2: document.getElementById("desiYesBtn2"),
    desiReply: document.getElementById("desiReply"),
    resetAllBtn: document.getElementById("resetAllBtn")
  };

  /* ----------------------------------------------------------
     5. Utilities: Toasts, Banners, Confetti, Patience, Badges
     ---------------------------------------------------------- */
  function showToast(message, accent = "#00e5ff", duration = 3000) {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.style.borderLeftColor = accent;
    toast.textContent = message;
    el.toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.classList.add("toast-out");
      setTimeout(() => toast.remove(), 260);
    }, duration);
  }

  function showTopBanner(message) {
    const color = BANNER_COLORS[state.globalClicks % BANNER_COLORS.length];
    el.topBanner.textContent = message;
    el.topBanner.style.background = color;
    el.topBanner.setAttribute("aria-hidden", "false");
    el.topBanner.classList.add("visible");
    sound.ding();

    clearTimeout(state.bannerTimer);
    state.bannerTimer = setTimeout(() => {
      el.topBanner.classList.remove("visible");
      el.topBanner.setAttribute("aria-hidden", "true");
    }, 3000);
  }

  function spawnGentleConfetti(count = 26) {
    const colors = ["#ff2e93", "#00e5ff", "#a3e635", "#ffe135", "#9b5cff", "#ff7a18"];
    for (let i = 0; i < count; i++) {
      const piece = document.createElement("span");
      piece.className = "confetti-piece";
      piece.style.left = `${Math.random() * 98}vw`;
      piece.style.background = colors[i % colors.length];
      piece.style.setProperty("--dx", `${(Math.random() - 0.5) * 180}px`);
      piece.style.setProperty("--rot", `${(Math.random() > 0.5 ? 1 : -1) * (180 + Math.random() * 360)}deg`);
      piece.style.setProperty("--dur", `${1.8 + Math.random() * 1.4}s`);
      el.confettiLayer.appendChild(piece);
      setTimeout(() => piece.remove(), 3400);
    }
  }

  function addPatience(amount) {
    const prev = state.patience;
    state.patience = Math.max(0, Math.min(100, state.patience + amount));
    updatePatienceUI();

    const milestone = Math.floor(state.patience / 20) * 20;
    if (amount > 0 && milestone >= 20 && milestone > state.lastPatienceMilestone && state.patience > prev) {
      state.lastPatienceMilestone = milestone;
      sound.milestone();
    } else if (state.patience < state.lastPatienceMilestone) {
      state.lastPatienceMilestone = Math.floor(state.patience / 20) * 20;
    }
  }

  function getPatienceMessage(val) {
    if (val <= 20) return "You're having a peaceful day.";
    if (val <= 40) return "Something feels suspicious.";
    if (val <= 60) return "Are you getting annoyed?";
    if (val <= 80) return "Our customer experience is improving!";
    return "Congratulations! You've achieved enlightenment.";
  }

  function updatePatienceUI() {
    el.patienceValue.textContent = `${state.patience} / 100`;
    el.patienceFill.style.width = `${state.patience}%`;
    el.patienceBarWrap.setAttribute("aria-valuenow", String(state.patience));
    el.patienceMessage.textContent = getPatienceMessage(state.patience);
  }

  function unlockAchievement(key) {
    if (state.achievements[key]) return;
    state.achievements[key] = true;
    const meta = ACHIEVEMENT_META[key];
    showToast(`${meta.emoji} Unlocked: ${meta.title}`, "#a3e635", 3400);
  }

  function updateCountersUI() {
    el.footerPopupsClosed.textContent = `Pop-ups closed: ${state.popupsClosedTotal}`;
    el.clapCount.textContent = String(state.clapCount);
  }

  function updateMuteUI() {
    el.muteToggleBtn.classList.toggle("muted", state.soundMuted);
    el.muteToggleBtn.setAttribute("aria-pressed", String(state.soundMuted));
    el.muteToggleBtn.setAttribute("aria-label", state.soundMuted ? "Unmute sound effects" : "Mute sound effects");
    el.muteToggleBtn.title = state.soundMuted ? "Sound muted — click to unmute" : "Sound ON — click to mute";
    el.muteIcon.textContent = state.soundMuted ? "🔇" : "🔊";
    el.muteLabel.textContent = state.soundMuted ? "Muted" : "SFX On";
  }

  function handleGlobalClick() {
    sound.unlockFromGesture();
    if (state.stage === "final" || state.stage === "flashlight" || state.stage === "loader") {
      return;
    }
    state.globalClicks += 1;
    if (state.globalClicks % 5 === 0) {
      const msg = BANNER_MESSAGES[Math.floor((state.globalClicks / 5 - 1) % BANNER_MESSAGES.length)];
      showTopBanner(msg);
      addPatience(5);
    }
  }

  /* ----------------------------------------------------------
     6. Random Wait Cursor (1.5s at random intervals)
     ---------------------------------------------------------- */
  function scheduleRandomWaitCursor() {
    clearTimeout(state.waitCursorTimer);
    const delay = 11000 + Math.random() * 12000;
    state.waitCursorTimer = setTimeout(() => {
      if (state.stage !== "final" && state.stage !== "flashlight") {
        document.body.classList.add("wait-cursor");
        setTimeout(() => document.body.classList.remove("wait-cursor"), 1500);
      }
      scheduleRandomWaitCursor();
    }, delay);
  }

  /* ----------------------------------------------------------
     7. Disappearing X Button (? for 1s, then returns to ×)
     ---------------------------------------------------------- */
  function attachDisappearingX(btn, onRealClick) {
    let busy = false;
    let fooledOnce = false;

    const triggerQuestionFlip = () => {
      if (busy) return;
      busy = true;
      btn.textContent = "?";
      btn.classList.add("is-question");
      setTimeout(() => {
        btn.textContent = "×";
        btn.classList.remove("is-question");
        busy = false;
      }, 1000);
    };

    btn.addEventListener("mouseenter", () => {
      if (!fooledOnce) {
        fooledOnce = true;
        triggerQuestionFlip();
      }
    });

    btn.addEventListener("click", () => {
      if (busy) return;
      if (!fooledOnce) {
        fooledOnce = true;
        triggerQuestionFlip();
        return;
      }
      sound.crowdAww();
      onRealClick();
      triggerQuestionFlip();
    });
  }

  /* ----------------------------------------------------------
     8. Water Melt Animation (falls to footer, respawns in 2s)
     ---------------------------------------------------------- */
  function meltButtonToWater(btn) {
    if (btn.dataset.melting === "true") return;
    btn.dataset.melting = "true";
    sound.whoosh();

    const rect = btn.getBoundingClientRect();
    const footerRect = el.siteFooter.getBoundingClientRect();
    const dropDistance = Math.max(120, footerRect.top - rect.top);

    const blob = document.createElement("div");
    blob.className = "water-blob";
    blob.textContent = "💧";
    blob.style.left = `${rect.left}px`;
    blob.style.top = `${rect.top}px`;
    blob.style.width = `${rect.width}px`;
    blob.style.height = `${rect.height}px`;
    document.body.appendChild(blob);

    const droplets = [];
    for (let i = 0; i < 4; i++) {
      const d = document.createElement("span");
      d.className = "water-droplet";
      d.style.left = `${rect.left + (rect.width * (i + 1)) / 5}px`;
      d.style.top = `${rect.top + rect.height * 0.6}px`;
      document.body.appendChild(d);
      droplets.push(d);
    }

    btn.classList.add("btn-melting");

    requestAnimationFrame(() => {
      blob.style.borderRadius = "35% 65% 55% 45% / 75% 70% 30% 25%";
      blob.style.transform = `translateY(${dropDistance}px) scaleX(0.45) scaleY(1.25)`;
      blob.style.opacity = "0";
      droplets.forEach((d, idx) => {
        d.style.transform = `translate(${(idx - 1.5) * 18}px, ${dropDistance + 14}px) scale(0.7)`;
        d.style.opacity = "0";
      });
    });

    setTimeout(() => {
      blob.remove();
      droplets.forEach((d) => d.remove());
    }, 1250);

    setTimeout(() => {
      btn.classList.remove("btn-melting");
      btn.dataset.melting = "false";
    }, 2000);
  }

  /* ----------------------------------------------------------
     9. Moving Button ("Keep Sending Emails!")
     ---------------------------------------------------------- */
  function moveKeepSendingButton() {
    const arena = el.movingBtnArena;
    const btn = el.keepSendingBtn;
    const maxOffsetX = Math.max(0, (arena.clientWidth - btn.offsetWidth) / 2 - 10);
    const maxOffsetY = Math.max(0, (arena.clientHeight - btn.offsetHeight) / 2 - 8);
    const rx = Math.round((Math.random() * 2 - 1) * maxOffsetX);
    const ry = Math.round((Math.random() * 2 - 1) * maxOffsetY);
    btn.style.transform = `translate(${rx}px, ${ry}px)`;
    sound.boing();
  }

  function resetMovingButton() {
    el.keepSendingBtn.style.transform = "translate(0px, 0px)";
  }

  /* ----------------------------------------------------------
     10. Pop-up Factory & Viewport Safety Helpers
     ---------------------------------------------------------- */
  function showBackdrop(show) {
    el.modalBackdrop.hidden = !show;
  }

  function clearCascadeTimers() {
    state.cascadeTimers.forEach((t) => clearTimeout(t));
    state.cascadeTimers = [];
  }

  function clearFakeLoadTimers() {
    state.fakeLoadTimers.forEach((t) => clearTimeout(t));
    state.fakeLoadTimers = [];
  }

  function clearFallTimers() {
    state.fallTimers.forEach((t) => clearTimeout(t));
    state.fallTimers = [];
  }

  function clearPopups() {
    clearCascadeTimers();
    clearFakeLoadTimers();
    el.popupLayer.innerHTML = "";
    showBackdrop(false);
    zManager.reset();
  }

  function enforcePopupCap(maxVisible = 8) {
    const cards = Array.from(el.popupLayer.children).filter(
      (c) => !c.classList.contains("clearing-out")
    );
    if (cards.length < maxVisible) return;

    const oldestFiller = cards.find((c) => c.dataset.kind === "filler");
    if (oldestFiller) {
      oldestFiller.remove();
      return;
    }
    const oldestBonus = cards.find((c) => c.dataset.kind === "bonus");
    if (oldestBonus) oldestBonus.remove();
  }

  function getSafeCascadePosition(isFiller = false) {
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const cardW = isFiller ? Math.min(vw * 0.86, 320) : Math.min(vw * 0.92, 440);
    const cardH = isFiller ? 210 : 350;

    const minX = Math.max(cardW / 2 + 12, vw * 0.24);
    const maxX = Math.min(vw - cardW / 2 - 12, vw * 0.76);
    const minY = Math.max(cardH / 2 + 56, vh * 0.26);
    const maxY = Math.min(vh - cardH / 2 - 16, vh * 0.74);

    const x = maxX > minX ? minX + Math.random() * (maxX - minX) : vw / 2;
    const y = maxY > minY ? minY + Math.random() * (maxY - minY) : vh / 2;
    const rot = Number(((Math.random() - 0.5) * 9).toFixed(1));
    return { x: Math.round(x), y: Math.round(y), rot };
  }

  function createPopupCard({
    accent = "#00e5ff",
    title = "",
    mode = "centered-popup",
    kind = "modal",
    playSound = true,
    pos = null,
    onCloseAttempt = null
  }) {
    const card = document.createElement("div");
    card.className = `popup-card ${mode} ${kind === "filler" ? "filler-card" : ""}`;
    card.dataset.kind = kind;
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", kind === "task" ? "true" : "false");
    card.style.setProperty("--popup-accent", accent);
    card.style.zIndex = String(zManager.next());

    if (pos) {
      card.style.left = `${pos.x}px`;
      card.style.top = `${pos.y}px`;
      card.style.setProperty("--pop-rot", `${pos.rot}deg`);
    }

    card.addEventListener("pointerdown", () => {
      card.style.zIndex = String(zManager.next());
    });

    const header = document.createElement("div");
    header.className = "popup-header";

    const headText = document.createElement("div");
    const titleEl = document.createElement("h2");
    titleEl.className = "popup-title";
    titleEl.textContent = title;
    headText.appendChild(titleEl);

    const xBtn = document.createElement("button");
    xBtn.type = "button";
    xBtn.className = "popup-x";
    xBtn.setAttribute("aria-label", "Close dialog");
    xBtn.textContent = "×";
    attachDisappearingX(xBtn, () => {
      if (onCloseAttempt) onCloseAttempt();
    });

    header.appendChild(headText);
    header.appendChild(xBtn);

    const body = document.createElement("div");
    body.className = "popup-body";

    card.appendChild(header);
    card.appendChild(body);
    el.popupLayer.appendChild(card);

    if (playSound) sound.popup();
    return { card, body, xBtn };
  }

  function promoteNextTaskCard() {
    const tasks = Array.from(el.popupLayer.children).filter(
      (c) => c.dataset.kind === "task" && !c.classList.contains("clearing-out")
    );
    if (tasks.length) {
      tasks[0].style.zIndex = String(zManager.next());
    }
  }

  /* ----------------------------------------------------------
     11. Informational Modals (Company History & Badges)
     ---------------------------------------------------------- */
  function openCompanyHistoryModal() {
    if (document.getElementById("historyModalCard")) return;
    unlockAchievement("companyHistorian");
    showBackdrop(true);

    const { card, body } = createPopupCard({
      accent: "#9b5cff",
      title: "RageLetter Company History",
      onCloseAttempt: () => {
        card.remove();
        if (!el.popupLayer.children.length) showBackdrop(false);
      }
    });
    card.id = "historyModalCard";

    body.innerHTML = `
      <p class="popup-desc">
        <strong>2021:</strong> Founded accidentally when someone hit &ldquo;Reply All&rdquo; on a hostel Wi-Fi complaint.
      </p>
      <p class="popup-desc">
        <strong>2023:</strong> Pioneered the <em>Double-Negative Preference Engine™</em> and hired three full-time consultants to count samosa queues.
      </p>
      <p class="popup-desc">
        <strong>Today:</strong> Proudly delivering 100% unsolicited warmth in vibrant dark mode.
      </p>
      <div class="popup-footer">
        <button type="button" class="popup-btn popup-btn-primary" id="closeHistoryBtn">Close</button>
      </div>
    `;

    body.querySelector("#closeHistoryBtn").addEventListener("click", () => {
      sound.crowdAww();
      card.remove();
      if (!el.popupLayer.children.length) showBackdrop(false);
    });
  }

  function openBadgesModal() {
    if (document.getElementById("badgesModalCard")) return;
    showBackdrop(true);

    const { card, body } = createPopupCard({
      accent: "#a3e635",
      title: "Badges",
      onCloseAttempt: () => {
        card.remove();
        if (!el.popupLayer.children.length) showBackdrop(false);
      }
    });
    card.id = "badgesModalCard";

    const list = document.createElement("div");
    list.className = "badge-list";
    Object.entries(ACHIEVEMENT_META).forEach(([key, meta]) => {
      const unlocked = state.achievements[key];
      const item = document.createElement("div");
      item.className = `badge-item ${unlocked ? "unlocked" : ""}`;
      item.innerHTML = `
        <span class="badge-emoji" aria-hidden="true">${unlocked ? meta.emoji : "🔒"}</span>
        <div>
          <strong>${meta.title}</strong>
          <span>${unlocked ? meta.desc : "???"}</span>
        </div>
      `;
      list.appendChild(item);
    });
    body.appendChild(list);

    const footer = document.createElement("div");
    footer.className = "popup-footer";
    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = "popup-btn popup-btn-primary";
    okBtn.textContent = "Back";
    okBtn.addEventListener("click", () => {
      sound.crowdAww();
      card.remove();
      if (!el.popupLayer.children.length) showBackdrop(false);
    });
    footer.appendChild(okBtn);
    body.appendChild(footer);
  }

  /* ----------------------------------------------------------
     12. Cookie Settings Pop-Up
     ---------------------------------------------------------- */
  function openCookieBanner(isUnsubscribeGate = false) {
    clearPopups();
    state.cookieExtraCount = 0;
    state.cookieConfirmStep = false;
    state.stage = isUnsubscribeGate ? "cookies-unsub" : "cookies";
    showBackdrop(isUnsubscribeGate);

    const { card, body } = createPopupCard({
      accent: "#ff7a18",
      title: isUnsubscribeGate ? "Accept cookies to unsubscribe" : "We Value Your Snack Privacy!",
      mode: isUnsubscribeGate ? "centered-popup" : "cookie-banner-mode",
      playSound: isUnsubscribeGate || sound.unlocked,
      onCloseAttempt: () => {
        sound.errorDing();
        showToast("Cookies are emotionally attached.", "#ff7a18");
        addPatience(3);
      }
    });

    const desc = document.createElement("p");
    desc.className = "popup-desc";
    desc.textContent = isUnsubscribeGate
      ? "Just a quick cookie check before you go."
      : "We use zero real cookies, but we still insist you admire our imaginary toggles.";
    body.appendChild(desc);

    const list = document.createElement("div");
    list.className = "cookie-list";
    body.appendChild(list);

    const feedback = document.createElement("p");
    feedback.className = "popup-feedback";
    feedback.hidden = true;
    body.appendChild(feedback);

    const footer = document.createElement("div");
    footer.className = "popup-footer";
    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "popup-btn popup-btn-primary";
    saveBtn.textContent = "Save My Preferences";
    footer.appendChild(saveBtn);
    body.appendChild(footer);

    function appendToggle(item) {
      const row = document.createElement("div");
      row.className = "cookie-row";

      const info = document.createElement("div");
      info.className = "cookie-info";
      info.innerHTML = `<strong>${item.title}</strong><span>${item.desc}</span>`;

      const label = document.createElement("label");
      label.className = "switch";
      label.setAttribute("aria-label", item.title);

      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = true;

      const slider = document.createElement("span");
      slider.className = "slider";

      input.addEventListener("change", () => {
        if (!input.checked) {
          addPatience(4);
          if (state.cookieExtraCount < EXTRA_COOKIES.length) {
            const extra = EXTRA_COOKIES[state.cookieExtraCount];
            state.cookieExtraCount += 1;
            appendToggle(extra);
            sound.popup();
            feedback.hidden = false;
            feedback.className = "popup-feedback";
            feedback.textContent = "Another toggle appeared. Oops.";
            list.scrollTop = list.scrollHeight;
          } else {
            feedback.hidden = false;
            feedback.className = "popup-feedback good";
            feedback.textContent = "No more cookies left in the jar.";
          }
        }
      });

      label.appendChild(input);
      label.appendChild(slider);
      row.appendChild(info);
      row.appendChild(label);
      list.appendChild(row);
    }

    INITIAL_COOKIES.forEach(appendToggle);

    saveBtn.addEventListener("click", () => {
      if (!state.cookieConfirmStep) {
        state.cookieConfirmStep = true;
        sound.errorDing();
        feedback.hidden = false;
        feedback.className = "popup-feedback";
        feedback.textContent = "Are you sure you're sure?";
        saveBtn.textContent = "Yes, I'm Sure I'm Sure";
        return;
      }

      state.cookiesAcceptedOnce = true;
      unlockAchievement("cookieEscapist");
      card.remove();
      showBackdrop(false);
      showToast("Preferences saved (we ignored them).", "#ff7a18", 3200);

      if (isUnsubscribeGate) {
        startCrazyModeCascade();
      } else {
        state.stage = "base";
      }
    });
  }

  /* ----------------------------------------------------------
     13. Crazy Mode Cascade: Round 1 vs Brand-New Round 2
     Zero instructions, zero progress totals!
     ---------------------------------------------------------- */
  function startCrazyModeCascade() {
    clearPopups();
    state.stage = "popups";
    state.tasksCompleted.clear();
    state.finalUnsubShown = false;
    state.sanityPopupShown = false;
    showBackdrop(true);
    sound.dunDunDuun();

    const isRound2 = state.gravityPlayed;
    const queue = isRound2
      ? [
          () => r2Task1Robot(),
          () => spawnFillerPopup(ROUND2_FILLERS[0]),
          () => r2Task2FakeLoader(),
          () => spawnFillerPopup(ROUND2_FILLERS[1]),
          () => r2Task3WrongLabels(),
          () => spawnMidwaySanityPopup(),
          () => spawnFillerPopup(ROUND2_FILLERS[2]),
          () => r2Task4Rating(),
          () => spawnFillerPopup(ROUND2_FILLERS[3]),
          () => r2Task5Counting()
        ]
      : [
          () => r1Task1Captcha(),
          () => spawnFillerPopup(ROUND1_FILLERS[0]),
          () => r1Task2Reverse(),
          () => spawnFillerPopup(ROUND1_FILLERS[1]),
          () => r1Task3HoldOffer(),
          () => spawnMidwaySanityPopup(),
          () => spawnFillerPopup(ROUND1_FILLERS[2]),
          () => r1Task4ReallySure(),
          () => spawnFillerPopup(ROUND1_FILLERS[3]),
          () => r1Task5Reason()
        ];

    queue.forEach((fn, idx) => {
      const delay = idx === 0 ? 0 : idx * 690 + Math.floor(Math.random() * 90);
      const t = setTimeout(() => {
        if (state.stage !== "popups" || state.finalUnsubShown) return;
        enforcePopupCap(8);
        fn();
      }, delay);
      state.cascadeTimers.push(t);
    });
  }

  function recordPopupCloseAttempt(popupKey) {
    state.popupCloseAttempts.add(popupKey);
    addPatience(4);
    sound.errorDing();
    if (state.popupCloseAttempts.size >= 5) {
      unlockAchievement("popupSurvivor");
    }
  }

  function completeTaskPopup(taskId, card) {
    if (!state.tasksCompleted.has(taskId)) {
      state.tasksCompleted.add(taskId);
      state.popupsClosedTotal += 1;
      addPatience(6);
      updateCountersUI();
    }
    card.classList.add("clearing-out");
    setTimeout(() => card.remove(), 320);

    if (state.tasksCompleted.size >= 5) {
      clearAllAndShowFinalUnsubscribe();
    } else {
      setTimeout(promoteNextTaskCard, 120);
    }
  }

  function triggerWrongAnswer(feedbackEl, message = "Wrong answer! Amazing!") {
    addPatience(8);
    spawnGentleConfetti(26);
    sound.bruh();
    setTimeout(() => sound.sadTrombone(), 260);
    feedbackEl.hidden = false;
    feedbackEl.className = "popup-feedback";
    feedbackEl.textContent = message;
  }

  function spawnFillerPopup(cfg) {
    const pos = getSafeCascadePosition(true);
    const { card, body } = createPopupCard({
      accent: cfg.accent,
      title: cfg.title,
      mode: "cascade-popup",
      kind: "filler",
      pos,
      onCloseAttempt: () => {
        state.popupsClosedTotal += 1;
        updateCountersUI();
        card.classList.add("clearing-out");
        setTimeout(() => card.remove(), 260);
      }
    });

    const desc = document.createElement("p");
    desc.className = "popup-desc";
    desc.textContent = cfg.desc;
    body.appendChild(desc);

    const footer = document.createElement("div");
    footer.className = "popup-footer";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "popup-btn popup-btn-secondary";
    btn.textContent = cfg.cta;
    btn.addEventListener("click", () => {
      sound.crowdAww();
      state.popupsClosedTotal += 1;
      updateCountersUI();
      card.classList.add("clearing-out");
      setTimeout(() => card.remove(), 260);
    });
    footer.appendChild(btn);
    body.appendChild(footer);
  }

  function spawnMidwaySanityPopup() {
    if (state.sanityPopupShown) return;
    state.sanityPopupShown = true;
    const pos = getSafeCascadePosition(true);
    const { card, body } = createPopupCard({
      accent: "#22c55e",
      title: "Restore my sanity",
      mode: "cascade-popup",
      kind: "bonus",
      pos,
      onCloseAttempt: () => {
        card.classList.add("clearing-out");
        setTimeout(() => card.remove(), 260);
      }
    });

    const footer = document.createElement("div");
    footer.className = "popup-footer";
    const restoreBtn = document.createElement("button");
    restoreBtn.type = "button";
    restoreBtn.className = "popup-btn popup-btn-primary";
    restoreBtn.textContent = "Restore";
    restoreBtn.addEventListener("click", () => {
      addPatience(-25);
      showToast("Deep breath taken.", "#a3e635");
      card.classList.add("clearing-out");
      setTimeout(() => card.remove(), 260);
    });
    footer.appendChild(restoreBtn);
    body.appendChild(footer);
  }

  /* ---- ROUND 1 TASKS (NO hints or instructions!) ---- */

  // R1 Task 1: Bus CAPTCHA (opposite tiles win, never explained)
  function r1Task1Captcha() {
    const selected = new Set();
    const pos = getSafeCascadePosition(false);

    const { card, body } = createPopupCard({
      accent: "#00e5ff",
      title: "Unsubscribe Verification",
      mode: "cascade-popup",
      kind: "task",
      pos,
      onCloseAttempt: () => recordPopupCloseAttempt("r1-1")
    });
    card.dataset.taskId = "1";

    const desc = document.createElement("p");
    desc.className = "popup-desc";
    desc.textContent = "Select all images containing buses.";
    body.appendChild(desc);

    const grid = document.createElement("div");
    grid.className = "captcha-grid";
    CAPTCHA_TILES.forEach((tile) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "captcha-tile";
      btn.textContent = tile.emoji;
      btn.setAttribute("aria-label", tile.label);
      btn.setAttribute("aria-pressed", "false");
      btn.addEventListener("click", () => {
        if (selected.has(tile.id)) {
          selected.delete(tile.id);
          btn.classList.remove("selected");
          btn.setAttribute("aria-pressed", "false");
        } else {
          selected.add(tile.id);
          btn.classList.add("selected");
          btn.setAttribute("aria-pressed", "true");
        }
      });
      grid.appendChild(btn);
    });
    body.appendChild(grid);

    const feedback = document.createElement("p");
    feedback.className = "popup-feedback";
    feedback.hidden = true;
    body.appendChild(feedback);

    const footer = document.createElement("div");
    footer.className = "popup-footer";
    const verifyBtn = document.createElement("button");
    verifyBtn.type = "button";
    verifyBtn.className = "popup-btn popup-btn-primary";
    verifyBtn.textContent = "Verify";
    footer.appendChild(verifyBtn);
    body.appendChild(footer);

    verifyBtn.addEventListener("click", () => {
      const nonBusIds = CAPTCHA_TILES.filter((t) => !t.isBus).map((t) => t.id);
      const exactOpposite =
        selected.size === nonBusIds.length && nonBusIds.every((id) => selected.has(id));
      if (!exactOpposite) {
        triggerWrongAnswer(feedback, "Wrong answer! Amazing!");
        return;
      }
      completeTaskPopup(1, card);
    });
  }

  // R1 Task 2: Reverse Confirmation (YES wins, never explained)
  function r1Task2Reverse() {
    const pos = getSafeCascadePosition(false);
    const { card, body } = createPopupCard({
      accent: "#ff2e93",
      title: "Quick Question",
      mode: "cascade-popup",
      kind: "task",
      pos,
      onCloseAttempt: () => recordPopupCloseAttempt("r1-2")
    });
    card.dataset.taskId = "2";

    const desc = document.createElement("p");
    desc.className = "popup-desc";
    desc.innerHTML = `Click <strong>YES</strong> if you <strong>DON&rsquo;T</strong> want to unsubscribe.`;
    body.appendChild(desc);

    const feedback = document.createElement("p");
    feedback.className = "popup-feedback";
    feedback.hidden = true;
    body.appendChild(feedback);

    const footer = document.createElement("div");
    footer.className = "popup-footer";

    const noBtn = document.createElement("button");
    noBtn.type = "button";
    noBtn.className = "popup-btn popup-btn-secondary";
    noBtn.textContent = "NO";

    const yesBtn = document.createElement("button");
    yesBtn.type = "button";
    yesBtn.className = "popup-btn popup-btn-primary";
    yesBtn.textContent = "YES";

    noBtn.addEventListener("click", () => triggerWrongAnswer(feedback, "Wrong answer! Amazing!"));
    yesBtn.addEventListener("click", () => completeTaskPopup(2, card));

    footer.appendChild(noBtn);
    footer.appendChild(yesBtn);
    body.appendChild(footer);
  }

  // R1 Task 3: Final Offer — hold-to-confirm (NO hold instruction text!)
  function r1Task3HoldOffer() {
    const pos = getSafeCascadePosition(false);
    const { card, body } = createPopupCard({
      accent: "#a3e635",
      title: "Exclusive Offer",
      mode: "cascade-popup",
      kind: "task",
      pos,
      onCloseAttempt: () => recordPopupCloseAttempt("r1-3")
    });
    card.dataset.taskId = "3";

    const desc = document.createElement("p");
    desc.className = "popup-desc";
    desc.innerHTML = `Unsubscribe and lose your exclusive <strong>0% discount!</strong>`;
    body.appendChild(desc);

    const holdWrap = document.createElement("div");
    holdWrap.className = "hold-btn-wrap";

    const holdBtn = document.createElement("button");
    holdBtn.type = "button";
    holdBtn.className = "hold-btn";
    holdBtn.innerHTML = `
      <svg class="hold-ring" viewBox="0 0 36 36" aria-hidden="true">
        <circle class="hold-ring-bg" cx="18" cy="18" r="14"></circle>
        <circle class="hold-ring-fg" cx="18" cy="18" r="14"></circle>
      </svg>
      <span>Give Up 0% Off</span>
    `;
    const ringFg = holdBtn.querySelector(".hold-ring-fg");
    holdWrap.appendChild(holdBtn);
    body.appendChild(holdWrap);

    const feedback = document.createElement("p");
    feedback.className = "popup-feedback";
    feedback.hidden = true;
    body.appendChild(feedback);

    const footer = document.createElement("div");
    footer.className = "popup-footer";
    const keepDiscountBtn = document.createElement("button");
    keepDiscountBtn.type = "button";
    keepDiscountBtn.className = "popup-btn popup-btn-secondary";
    keepDiscountBtn.textContent = "Keep My 0% Discount";
    keepDiscountBtn.addEventListener("click", () => triggerWrongAnswer(feedback, "Wrong answer! Amazing!"));
    footer.appendChild(keepDiscountBtn);
    body.appendChild(footer);

    const CIRCUMFERENCE = 88;
    const HOLD_DURATION = 2000;
    let rafId = null;
    let holdStart = 0;
    let completed = false;

    function resetHold() {
      if (completed) return;
      cancelAnimationFrame(rafId);
      rafId = null;
      holdBtn.classList.remove("holding");
      ringFg.style.strokeDashoffset = String(CIRCUMFERENCE);
    }

    function tickHold(now) {
      const pct = Math.min(1, (now - holdStart) / HOLD_DURATION);
      ringFg.style.strokeDashoffset = String(CIRCUMFERENCE * (1 - pct));
      if (pct >= 1) {
        completed = true;
        holdBtn.classList.remove("holding");
        completeTaskPopup(3, card);
        return;
      }
      rafId = requestAnimationFrame(tickHold);
    }

    function startHold(e) {
      if (completed || rafId) return;
      if (e.type === "keydown" && e.key !== " " && e.key !== "Enter") return;
      e.preventDefault();
      holdStart = performance.now();
      holdBtn.classList.add("holding");
      rafId = requestAnimationFrame(tickHold);
    }

    holdBtn.addEventListener("pointerdown", startHold);
    holdBtn.addEventListener("pointerup", resetHold);
    holdBtn.addEventListener("pointerleave", resetHold);
    holdBtn.addEventListener("pointercancel", resetHold);
    holdBtn.addEventListener("keydown", startHold);
    holdBtn.addEventListener("keyup", resetHold);
  }

  // R1 Task 4: Are you REALLY sure? (3 swapped Stay/Close alerts, unexplained)
  function r1Task4ReallySure() {
    const pos = getSafeCascadePosition(false);
    const { card, body } = createPopupCard({
      accent: "#9b5cff",
      title: "Are you REALLY sure?",
      mode: "cascade-popup",
      kind: "task",
      pos,
      onCloseAttempt: () => recordPopupCloseAttempt("r1-4")
    });
    card.dataset.taskId = "4";

    let nestedStep = 0;
    const desc = document.createElement("p");
    desc.className = "popup-desc";
    desc.textContent = "Think carefully.";
    body.appendChild(desc);

    const feedback = document.createElement("p");
    feedback.className = "popup-feedback";
    feedback.hidden = true;
    body.appendChild(feedback);

    const footer = document.createElement("div");
    footer.className = "popup-footer";
    body.appendChild(footer);

    const configs = [
      null,
      { title: "Still sure?", correct: "Stay", wrong: "Close", swapOrder: true },
      { title: "Really really?", correct: "Close", wrong: "Stay", swapOrder: false },
      { title: "Last chance?", correct: "Stay", wrong: "Close", swapOrder: true }
    ];

    function renderStep() {
      footer.innerHTML = "";
      feedback.hidden = true;
      if (nestedStep === 0) {
        const startBtn = document.createElement("button");
        startBtn.type = "button";
        startBtn.className = "popup-btn popup-btn-primary";
        startBtn.textContent = "Unsubscribe";
        startBtn.addEventListener("click", () => {
          nestedStep = 1;
          sound.popup();
          renderStep();
        });
        footer.appendChild(startBtn);
        return;
      }

      const cfg = configs[nestedStep];
      card.querySelector(".popup-title").textContent = cfg.title;

      const correctBtn = document.createElement("button");
      correctBtn.type = "button";
      correctBtn.className = "popup-btn popup-btn-secondary";
      correctBtn.textContent = cfg.correct;

      const wrongBtn = document.createElement("button");
      wrongBtn.type = "button";
      wrongBtn.className = "popup-btn popup-btn-primary";
      wrongBtn.textContent = cfg.wrong;

      wrongBtn.addEventListener("click", () => triggerWrongAnswer(feedback, "Wrong answer! Amazing!"));
      correctBtn.addEventListener("click", () => {
        if (nestedStep < 3) {
          nestedStep += 1;
          sound.popup();
          renderStep();
        } else {
          completeTaskPopup(4, card);
        }
      });

      if (cfg.swapOrder) {
        footer.appendChild(correctBtn);
        footer.appendChild(wrongBtn);
      } else {
        footer.appendChild(wrongBtn);
        footer.appendChild(correctBtn);
      }
    }

    renderStep();
  }

  // R1 Task 5: Choose Your Reason
  function r1Task5Reason() {
    const pos = getSafeCascadePosition(false);
    const { card, body } = createPopupCard({
      accent: "#ff7a18",
      title: "Why are you leaving?",
      mode: "cascade-popup",
      kind: "task",
      pos,
      onCloseAttempt: () => recordPopupCloseAttempt("r1-5")
    });
    card.dataset.taskId = "5";

    const list = document.createElement("div");
    list.className = "reason-list";

    const replyBox = document.createElement("p");
    replyBox.className = "popup-feedback good";
    replyBox.hidden = true;

    const footer = document.createElement("div");
    footer.className = "popup-footer";

    const doneBtn = document.createElement("button");
    doneBtn.type = "button";
    doneBtn.className = "popup-btn popup-btn-primary";
    doneBtn.textContent = "Continue";
    doneBtn.hidden = true;

    REASON_OPTIONS.forEach((opt) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "reason-btn";
      btn.textContent = opt.label;
      btn.addEventListener("click", () => {
        list.querySelectorAll(".reason-btn").forEach((b) => b.classList.remove("picked"));
        btn.classList.add("picked");
        replyBox.hidden = false;
        replyBox.textContent = opt.reply;
        doneBtn.hidden = false;
      });
      list.appendChild(btn);
    });

    doneBtn.addEventListener("click", () => completeTaskPopup(5, card));
    footer.appendChild(doneBtn);
    body.appendChild(list);
    body.appendChild(replyBox);
    body.appendChild(footer);
  }

  /* ---- ROUND 2 BRAND-NEW TASKS (zero overlap with Round 1!) ---- */

  // R2 Task A: "Prove you're not a robot" (must type "I am a robot" exactly)
  function r2Task1Robot() {
    const pos = getSafeCascadePosition(false);
    const { card, body } = createPopupCard({
      accent: "#00e5ff",
      title: "Prove you're not a robot",
      mode: "cascade-popup",
      kind: "task",
      pos,
      onCloseAttempt: () => recordPopupCloseAttempt("r2-1")
    });
    card.dataset.taskId = "1";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "robot-input";
    input.autocomplete = "off";
    input.setAttribute("aria-label", "Prove you're not a robot");
    body.appendChild(input);

    const feedback = document.createElement("p");
    feedback.className = "popup-feedback";
    feedback.hidden = true;
    body.appendChild(feedback);

    const footer = document.createElement("div");
    footer.className = "popup-footer";
    const submitBtn = document.createElement("button");
    submitBtn.type = "button";
    submitBtn.className = "popup-btn popup-btn-primary";
    submitBtn.textContent = "Continue";
    footer.appendChild(submitBtn);
    body.appendChild(footer);

    const check = () => {
      if (input.value.trim() === "I am a robot") {
        completeTaskPopup(1, card);
      } else {
        triggerWrongAnswer(feedback, "Nope.");
      }
    };

    submitBtn.addEventListener("click", check);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        check();
      }
    });
  }

  // R2 Task B (Replacement A): Fake loading trap — Continue enables silently after 5s
  function r2Task2FakeLoader() {
    const pos = getSafeCascadePosition(false);
    const { card, body } = createPopupCard({
      accent: "#9b5cff",
      title: "Verifying you are human...",
      mode: "cascade-popup",
      kind: "task",
      pos,
      onCloseAttempt: () => recordPopupCloseAttempt("r2-2")
    });
    card.dataset.taskId = "2";

    const bar = document.createElement("div");
    bar.className = "fake-loader-bar";
    const fill = document.createElement("div");
    fill.className = "fake-loader-fill";
    bar.appendChild(fill);
    body.appendChild(bar);

    const footer = document.createElement("div");
    footer.className = "popup-footer";
    const continueBtn = document.createElement("button");
    continueBtn.type = "button";
    continueBtn.className = "popup-btn popup-btn-primary";
    continueBtn.textContent = "Continue";
    continueBtn.disabled = true;
    footer.appendChild(continueBtn);
    body.appendChild(footer);

    requestAnimationFrame(() => {
      fill.style.width = "100%";
    });

    const enableTimer = setTimeout(() => {
      if (!card.parentNode) return;
      continueBtn.disabled = false;
    }, 5000);
    state.fakeLoadTimers.push(enableTimer);

    continueBtn.addEventListener("click", () => {
      if (continueBtn.disabled) return;
      completeTaskPopup(2, card);
    });
  }

  // R2 Task C (Replacement B): Wrong-label buttons — only "Don't Cancel" completes
  function r2Task3WrongLabels() {
    const pos = getSafeCascadePosition(false);
    const { card, body } = createPopupCard({
      accent: "#ff2e93",
      title: "Choose Wisely",
      mode: "cascade-popup",
      kind: "task",
      pos,
      onCloseAttempt: () => recordPopupCloseAttempt("r2-3")
    });
    card.dataset.taskId = "3";

    const feedback = document.createElement("p");
    feedback.className = "popup-feedback";
    feedback.hidden = true;

    const footer = document.createElement("div");
    footer.className = "popup-footer";
    footer.style.justifyContent = "center";

    const triggerShake = (btn, line) => {
      btn.classList.remove("btn-shake");
      void btn.offsetWidth;
      btn.classList.add("btn-shake");
      triggerWrongAnswer(feedback, line);
    };

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "popup-btn popup-btn-secondary";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => triggerShake(cancelBtn, "Bold click. Still subscribed in spirit."));

    const dontCancelBtn = document.createElement("button");
    dontCancelBtn.type = "button";
    dontCancelBtn.className = "popup-btn popup-btn-primary";
    dontCancelBtn.textContent = "Don't Cancel";
    dontCancelBtn.addEventListener("click", () => completeTaskPopup(3, card));

    const maybeBtn = document.createElement("button");
    maybeBtn.type = "button";
    maybeBtn.className = "popup-btn popup-btn-secondary";
    maybeBtn.textContent = "Maybe";
    maybeBtn.addEventListener("click", () => triggerShake(maybeBtn, "Indecision looks good on you."));

    footer.appendChild(cancelBtn);
    footer.appendChild(dontCancelBtn);
    footer.appendChild(maybeBtn);
    body.appendChild(footer);
    body.appendChild(feedback);
  }

  // R2 Task D: Rate your experience (only 1 star continues; 5 stars loops once)
  function r2Task4Rating() {
    const pos = getSafeCascadePosition(false);
    const { card, body } = createPopupCard({
      accent: "#ffe135",
      title: "Rate Your Experience",
      mode: "cascade-popup",
      kind: "task",
      pos,
      onCloseAttempt: () => recordPopupCloseAttempt("r2-4")
    });
    card.dataset.taskId = "4";

    const starRow = document.createElement("div");
    starRow.className = "star-row";

    const feedback = document.createElement("p");
    feedback.className = "popup-feedback";
    feedback.hidden = true;

    let loopedFiveStar = false;
    const starBtns = [];

    for (let s = 1; s <= 5; s++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "star-btn";
      btn.textContent = "★";
      btn.setAttribute("aria-label", `${s} star${s > 1 ? "s" : ""}`);
      btn.addEventListener("click", () => {
        starBtns.forEach((b, idx) => b.classList.toggle("lit", idx < s));
        if (s === 1) {
          completeTaskPopup(4, card);
          return;
        }
        if (s === 5 && !loopedFiveStar) {
          loopedFiveStar = true;
          sound.errorDing();
          feedback.hidden = false;
          feedback.className = "popup-feedback good";
          feedback.textContent = "Thanks! Please rate again.";
          setTimeout(() => {
            starBtns.forEach((b) => b.classList.remove("lit"));
          }, 500);
          return;
        }
        triggerWrongAnswer(feedback, "Hmm. Try again.");
      });
      starBtns.push(btn);
      starRow.appendChild(btn);
    }

    body.appendChild(starRow);
    body.appendChild(feedback);
  }

  // R2 Task E (Replacement E): Counting pop-up — checks real state.popupsClosedTotal
  function r2Task5Counting() {
    const pos = getSafeCascadePosition(false);
    const { card, body } = createPopupCard({
      accent: "#a3e635",
      title: "How many pop-ups have you closed so far?",
      mode: "cascade-popup",
      kind: "task",
      pos,
      onCloseAttempt: () => recordPopupCloseAttempt("r2-5")
    });
    card.dataset.taskId = "5";

    const input = document.createElement("input");
    input.type = "number";
    input.inputMode = "numeric";
    input.className = "count-input";
    input.min = "0";
    input.autocomplete = "off";
    input.setAttribute("aria-label", "How many pop-ups have you closed so far?");
    body.appendChild(input);

    const feedback = document.createElement("p");
    feedback.className = "popup-feedback";
    feedback.hidden = true;
    body.appendChild(feedback);

    const footer = document.createElement("div");
    footer.className = "popup-footer";
    const checkBtn = document.createElement("button");
    checkBtn.type = "button";
    checkBtn.className = "popup-btn popup-btn-primary";
    checkBtn.textContent = "Submit";
    footer.appendChild(checkBtn);
    body.appendChild(footer);

    const verify = () => {
      const val = Number(input.value.trim());
      if (input.value.trim() !== "" && val === state.popupsClosedTotal) {
        completeTaskPopup(5, card);
      } else {
        triggerWrongAnswer(feedback, "Close. Well, not really.");
      }
    };

    checkBtn.addEventListener("click", verify);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        verify();
      }
    });
  }

  // Once all 5 tasks in the current round are done, fade everything out and show Final Unsubscribe
  function clearAllAndShowFinalUnsubscribe() {
    if (state.finalUnsubShown) return;
    state.finalUnsubShown = true;
    clearCascadeTimers();
    clearFakeLoadTimers();
    state.stage = "final-unsub";

    Array.from(el.popupLayer.children).forEach((card) => {
      card.classList.add("clearing-out");
    });

    setTimeout(() => {
      el.popupLayer.innerHTML = "";
      showBackdrop(true);
      const { card, body } = createPopupCard({
        accent: "#ff2e93",
        title: "Unsubscribe",
        mode: "centered-popup",
        kind: "final-unsub",
        onCloseAttempt: () => {
          sound.errorDing();
          showToast("Really?", "#ff2e93");
        }
      });

      const footer = document.createElement("div");
      footer.className = "popup-footer";

      const finalUnsubBtn = document.createElement("button");
      finalUnsubBtn.type = "button";
      finalUnsubBtn.className = "popup-btn popup-btn-danger";
      finalUnsubBtn.textContent = "Unsubscribe";
      finalUnsubBtn.addEventListener("click", () => handleFinalUnsubscribeClick(finalUnsubBtn, card));

      footer.appendChild(finalUnsubBtn);
      body.appendChild(footer);
    }, 360);
  }

  /* ----------------------------------------------------------
     14. Once-Only Glass Shatter + Gravity Fall ("FAAAAH")
     ---------------------------------------------------------- */
  function shatterButton(btn) {
    sound.shatter();
    const rect = btn.getBoundingClientRect();
    for (let i = 0; i < 14; i++) {
      const shard = document.createElement("div");
      shard.className = "glass-shard";
      shard.style.width = `${10 + Math.random() * 20}px`;
      shard.style.height = `${10 + Math.random() * 18}px`;
      shard.style.left = `${rect.left + Math.random() * rect.width}px`;
      shard.style.top = `${rect.top + Math.random() * rect.height}px`;
      shard.style.clipPath = `polygon(${Math.random() * 40}% 0%, 100% ${Math.random() * 40}%, ${60 + Math.random() * 40}% 100%, 0% ${60 + Math.random() * 40}%)`;
      el.shardLayer.appendChild(shard);

      requestAnimationFrame(() => {
        const dx = (Math.random() - 0.5) * 320;
        const dy = 260 + Math.random() * 420;
        const rot = (Math.random() - 0.5) * 720;
        shard.style.transform = `translate(${dx}px, ${dy}px) rotate(${rot}deg)`;
        shard.style.opacity = "0";
      });
      setTimeout(() => shard.remove(), 1100);
    }
    btn.style.visibility = "hidden";
  }

  function triggerGravityFall() {
    sound.fahhh();
    const items = document.querySelectorAll(".gravity-item");
    items.forEach((item, idx) => {
      const delay = idx * 80 + Math.random() * 110;
      const rot = (Math.random() - 0.5) * 42;
      const dx = (Math.random() - 0.5) * 140;
      const t = setTimeout(() => {
        item.classList.add("gravity-falling");
        item.style.transform = `translate(${dx}px, 120vh) rotate(${rot}deg)`;
        item.style.opacity = "0";
      }, delay);
      state.fallTimers.push(t);
    });
  }

  function restoreFromGravity() {
    clearFallTimers();
    const items = document.querySelectorAll(".gravity-item");
    items.forEach((item) => {
      item.classList.remove("gravity-falling");
      item.style.transform = "";
      item.style.opacity = "";
    });
  }

  function handleFinalUnsubscribeClick(btn, card) {
    // STRICT GUARD: gravity fall runs ONLY once
    if (!state.gravityPlayed) {
      state.gravityPlayed = true;
      state.stage = "failure";
      clearFallTimers();
      shatterButton(btn);
      addPatience(10);

      const t1 = setTimeout(() => {
        card.remove();
        showBackdrop(false);
        triggerGravityFall();
      }, 420);

      const t2 = setTimeout(() => {
        el.failureEmotionMsg.textContent = "Can we still meet?";
        el.failureScreen.hidden = false;
        document.body.classList.add("no-scroll");
        sound.sadTrombone();
      }, 1700);

      state.fallTimers.push(t1, t2);
      return;
    }

    // Round 2 done -> NO gravity fall! Go straight to Lights-Out Mode
    clearPopups();
    startLightsOutMode();
  }

  function handleTryAgain() {
    clearFallTimers();
    el.failureScreen.hidden = true;
    el.comebackText.textContent = "We knew you'd come back!!";
    el.comebackSplash.hidden = false;

    setTimeout(() => {
      el.comebackSplash.hidden = true;
      document.body.classList.remove("no-scroll");
      restoreFromGravity();

      state.stage = "base";
      state.keepBtnClicks = 0;
      state.tasksCompleted.clear();
      state.finalUnsubShown = false;
      state.patience = Math.max(0, state.patience - 20);
      resetMovingButton();
      el.chkDoubleNeg.checked = true;
      el.chkSponsor.checked = true;
      el.chkDigest.checked = true;
      updatePatienceUI();
      updateCountersUI();
    }, 2000);
  }

  /* ----------------------------------------------------------
     15. Lights-Out Mode (NO hints!) -> 99% Loader -> Farewell -> Final
     ---------------------------------------------------------- */
  function removeLampButton() {
    if (state.lampEl) {
      state.lampEl.remove();
      state.lampEl = null;
    }
    const stray = el.flashlightOverlay.querySelector(".hidden-lamp-btn");
    if (stray) stray.remove();
  }

  function createLampButton() {
    removeLampButton();
    const lamp = document.createElement("button");
    lamp.type = "button";
    lamp.className = "hidden-lamp-btn";
    lamp.setAttribute("aria-label", "lamp");
    lamp.innerHTML = `<svg viewBox="0 0 36 36" width="28" height="28" aria-hidden="true">
      <path d="M18 5c-5.2 0-9 3.8-9 8.7 0 3.3 1.7 5.5 3.6 7.3 1 1 1.4 2.1 1.4 3.5h8c0-1.4.4-2.5 1.4-3.5 1.9-1.8 3.6-4 3.6-7.3C27 8.8 23.2 5 18 5z" fill="currentColor"/>
      <rect x="14" y="26" width="8" height="3" rx="1.2" fill="currentColor"/>
      <rect x="15.5" y="30" width="5" height="2" rx="1" fill="currentColor"/>
    </svg>`;
    lamp.addEventListener("click", handleLampClick);
    el.flashlightOverlay.appendChild(lamp);
    state.lampEl = lamp;
    return lamp;
  }

  function handleLampClick() {
    if (state.lampActivating || state.stage !== "flashlight") return;
    state.lampActivating = true;
    clearInterval(state.darkSarcasmInterval);
    sound.ding();

    el.flashlightOverlay.classList.add("lights-turning-on");
    clearTimeout(state.lightsFadeTimer);
    state.lightsFadeTimer = setTimeout(() => {
      el.flashlightOverlay.classList.remove("lights-turning-on");
      removeLampButton();
      state.lampActivating = false;
      startNinetyNineLoader();
    }, 1000);
  }

  function startLightsOutMode() {
    clearPopups();
    clearFallTimers();
    restoreFromGravity();
    clearTimeout(state.lightsFadeTimer);
    state.lampActivating = false;
    state.stage = "flashlight";
    el.flashlightOverlay.classList.remove("lights-turning-on");
    el.flashlightOverlay.hidden = false;
    document.body.classList.add("no-scroll");

    createLampButton();

    el.flashlightMask.style.setProperty("--fx", "50vw");
    el.flashlightMask.style.setProperty("--fy", "50vh");

    // Rotate sarcastic lines every 8s — zero hints!
    state.darkSarcasmIndex = 0;
    el.darkSarcasmLine.textContent = DARK_SARCASM_LINES[0];
    clearInterval(state.darkSarcasmInterval);
    state.darkSarcasmInterval = setInterval(() => {
      state.darkSarcasmIndex = (state.darkSarcasmIndex + 1) % DARK_SARCASM_LINES.length;
      el.darkSarcasmLine.textContent = DARK_SARCASM_LINES[state.darkSarcasmIndex];
    }, 8000);
  }

  function updateFlashlightPosition(clientX, clientY) {
    if (state.stage !== "flashlight") return;
    el.flashlightMask.style.setProperty("--fx", `${clientX}px`);
    el.flashlightMask.style.setProperty("--fy", `${clientY}px`);

    if (state.lampEl) {
      const r = state.lampEl.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const dist = Math.hypot(clientX - cx, clientY - cy);
      state.lampEl.classList.toggle("lamp-revealed", dist <= 80);
    }
  }

  function clearLoaderTimers() {
    state.loaderTimers.forEach((t) => clearTimeout(t));
    state.loaderTimers = [];
  }

  function startNinetyNineLoader() {
    clearInterval(state.darkSarcasmInterval);
    clearTimeout(state.lightsFadeTimer);
    removeLampButton();
    el.flashlightOverlay.classList.remove("lights-turning-on");
    el.flashlightOverlay.hidden = true;
    clearLoaderTimers();
    state.stage = "loader";
    document.body.classList.add("no-scroll");
    el.loaderScreen.hidden = false;
    el.loaderFill.style.width = "0%";
    el.loaderPercent.textContent = "0%";
    el.loaderBarWrap.setAttribute("aria-valuenow", "0");
    el.loaderStatusText.textContent = "Consulting the samosa committee...";

    const steps = [
      { delay: 250, pct: 32, text: "Verifying your reverse-psychology certificate..." },
      { delay: 650, pct: 68, text: "Gently folding your newsletter memories..." },
      { delay: 1100, pct: 93, text: "Teaching HelpBot to let go..." },
      { delay: 1500, pct: 99, text: "Still thinking... definitely not stalling..." }
    ];

    steps.forEach((s) => {
      const t = setTimeout(() => {
        el.loaderFill.style.width = `${s.pct}%`;
        el.loaderPercent.textContent = `${s.pct}%`;
        el.loaderBarWrap.setAttribute("aria-valuenow", String(s.pct));
        el.loaderStatusText.textContent = s.text;
      }, s.delay);
      state.loaderTimers.push(t);
    });

    const completeT = setTimeout(() => {
      el.loaderFill.style.width = "100%";
      el.loaderPercent.textContent = "100%";
      el.loaderBarWrap.setAttribute("aria-valuenow", "100");
      el.loaderStatusText.textContent = "Done!";
    }, 5500);
    state.loaderTimers.push(completeT);

    const nextT = setTimeout(() => {
      el.loaderScreen.hidden = true;
      showFarewellScreen();
    }, 6200);
    state.loaderTimers.push(nextT);
  }

  function showFarewellScreen() {
    state.stage = "farewell";
    el.farewellScreen.hidden = false;
    document.body.classList.add("no-scroll");
    sound.farewell();
  }

  function showFinalPeaceScreen() {
    clearInterval(state.darkSarcasmInterval);
    clearTimeout(state.lightsFadeTimer);
    removeLampButton();
    clearLoaderTimers();
    el.flashlightOverlay.classList.remove("lights-turning-on");
    el.flashlightOverlay.hidden = true;
    el.farewellScreen.hidden = true;
    el.loaderScreen.hidden = true;
    state.stage = "final";
    unlockAchievement("peaceSeeker");
    document.body.classList.add("no-scroll");
    el.finalScreen.hidden = false;
    el.desiReply.hidden = true;
    closeHelpBotPanel(true);
    sound.tada();

    el.finalStats.innerHTML = `
      <div class="stat-tile"><strong>${state.popupsClosedTotal}</strong><span>Pop-ups Closed</span></div>
      <div class="stat-tile"><strong>${state.botMessageCount}</strong><span>Bot Messages</span></div>
      <div class="stat-tile"><strong>${state.patience}</strong><span>Patience</span></div>
    `;

    el.finalAchievements.innerHTML = "";
    const unlocked = Object.entries(ACHIEVEMENT_META).filter(([k]) => state.achievements[k]);
    if (!unlocked.length) {
      el.finalAchievements.innerHTML = `<span class="ach-chip">Clean Escape Artist</span>`;
    } else {
      unlocked.forEach(([, meta]) => {
        const chip = document.createElement("span");
        chip.className = "ach-chip";
        chip.textContent = `${meta.emoji} ${meta.title}`;
        el.finalAchievements.appendChild(chip);
      });
    }
  }

  function fullReset() {
    clearPopups();
    clearFallTimers();
    clearLoaderTimers();
    clearTimeout(state.lightsFadeTimer);
    removeLampButton();
    state.lampActivating = false;
    clearInterval(state.darkSarcasmInterval);
    clearTimeout(state.botTypingTimer);
    clearInterval(state.botTickTimer);

    el.finalScreen.hidden = true;
    el.flashlightOverlay.classList.remove("lights-turning-on");
    el.flashlightOverlay.hidden = true;
    el.farewellScreen.hidden = true;
    el.loaderScreen.hidden = true;
    el.failureScreen.hidden = true;

    el.comebackText.textContent = "We knew you'd come back!";
    el.comebackSplash.hidden = false;

    setTimeout(() => {
      el.comebackSplash.hidden = true;
      document.body.classList.remove("no-scroll");
      restoreFromGravity();

      state.stage = "cookies";
      state.gravityPlayed = false;
      state.popupsClosedTotal = 0;
      state.tasksCompleted.clear();
      state.finalUnsubShown = false;
      state.sanityPopupShown = false;
      Object.keys(state.achievements).forEach((k) => {
        state.achievements[k] = false;
      });
      state.popupCloseAttempts.clear();
      state.globalClicks = 0;
      state.keepBtnClicks = 0;
      state.clapCount = 0;
      state.logoClicks = 0;
      state.patience = 0;
      state.lastPatienceMilestone = 0;
      state.cookiesAcceptedOnce = false;
      state.helpBotEscaped = false;
      state.botMessageCount = 0;
      state.botHumanClicks = 0;
      state.botInitialized = false;
      el.helpBotMessages.innerHTML = "";
      el.botGoodbyeBtn.hidden = true;
      el.botUnreadDot.hidden = false;
      el.helpBotMood.textContent = "Eager to politely misunderstand you";
      el.chkDoubleNeg.checked = true;
      el.chkSponsor.checked = true;
      el.chkDigest.checked = true;
      resetMovingButton();
      updatePatienceUI();
      updateCountersUI();
      openCookieBanner(false);
    }, 1800);
  }

  /* ----------------------------------------------------------
     16. HelpBot
     ---------------------------------------------------------- */
  function appendChatBubble(text, kind = "bot") {
    const bubble = document.createElement("div");
    bubble.className = `chat-bubble ${kind}`;
    bubble.textContent = text;
    el.helpBotMessages.appendChild(bubble);
    el.helpBotMessages.scrollTop = el.helpBotMessages.scrollHeight;
    if (kind === "bot") sound.botMsg();
  }

  function openHelpBotPanel() {
    el.helpBotPanel.hidden = false;
    el.helpBotPanel.setAttribute("aria-hidden", "false");
    el.botUnreadDot.hidden = true;
    state.botOpen = true;

    if (!state.botInitialized) {
      state.botInitialized = true;
      appendChatBubble(
        "Hello treasured reader! I'm HelpBot. I'm thrilled to help you stay subscribed forever. How can I politely misunderstand you today?",
        "bot"
      );
    }
    el.helpBotInput.focus();
  }

  function closeHelpBotPanel(force = false) {
    if (!force && state.botMessageCount < 4) {
      appendChatBubble("You're leaving already? We just met.", "system");
      addPatience(4);
      sound.bruh();
      return;
    }

    el.helpBotPanel.hidden = true;
    el.helpBotPanel.setAttribute("aria-hidden", "true");
    state.botOpen = false;
    clearInterval(state.botTickTimer);

    if (!force) {
      state.helpBotEscaped = true;
    }
  }

  function getHelpBotReply(rawText) {
    const msg = rawText.toLowerCase();
    if (msg.includes("unsubscribe") || msg.includes("opt out") || msg.includes("remove")) {
      return "Have you tried subscribing again? Sometimes a fresh start helps!";
    }
    if (msg.includes("close") || msg.includes("exit") || msg.includes("shut")) {
      return "I understand you want to stay! Pulling up a cozy extra chair for you.";
    }
    if (msg.includes("human") || msg.includes("person") || msg.includes("agent")) {
      return "I am also a human. Emotionally.";
    }
    if (msg.includes("stop")) {
      return "Great! Here are 5 more offers: 0% off samosas, double chai rumors, weekly chutney forecasts, Monday vibes, and mystery quizzes!";
    }
    if (msg.includes("help") || msg.includes("support") || msg.includes("how")) {
      return "Absolutely! How can I not help you today?";
    }
    if (msg.includes("leave") || msg.includes("leaving") || msg.includes("bye") || msg.includes("goodbye")) {
      return "You're leaving already? We just met! I already framed this chat.";
    }

    const fallbacks = [
      "What a lovely message! I have forwarded it directly to our decorative plant.",
      "I hear you, I see you, and I have decided to offer you zero solutions with warm smiles.",
      "Honestly? We have such a special bond now. Can I send you a second newsletter?",
      "Thank you for sharing! In return, here is my favourite number: 99%."
    ];
    return fallbacks[state.botMessageCount % fallbacks.length];
  }

  function sendBotMessage(text) {
    const clean = text.trim();
    if (!clean) return;

    appendChatBubble(clean, "user");
    el.helpBotInput.value = "";
    state.botMessageCount += 1;
    addPatience(3);

    if (state.botMessageCount >= 4 && clean.toLowerCase().includes("goodbye")) {
      el.botGoodbyeBtn.hidden = false;
      appendChatBubble("Fine... I'll be fine. Mostly.", "bot");
      setTimeout(() => closeHelpBotPanel(false), 900);
      return;
    }

    if (state.botMessageCount === 2) {
      el.helpBotMood.textContent = "Getting slightly attached to you";
    } else if (state.botMessageCount === 3) {
      el.helpBotMood.textContent = "Considering writing a poem about us";
    } else if (state.botMessageCount >= 4) {
      el.helpBotMood.textContent = "Emotionally bonded";
      el.botGoodbyeBtn.hidden = false;
    }

    clearTimeout(state.botTypingTimer);
    clearInterval(state.botTickTimer);
    el.helpBotTyping.hidden = false;
    sound.botTick();
    state.botTickTimer = setInterval(() => sound.botTick(), 650);

    const reply = getHelpBotReply(clean);
    state.botTypingTimer = setTimeout(() => {
      clearInterval(state.botTickTimer);
      el.helpBotTyping.hidden = true;
      appendChatBubble(reply, "bot");
    }, 3000);
  }

  function handleTalkToHuman() {
    state.botHumanClicks += 1;
    addPatience(5);
    if (state.botHumanClicks >= 3) {
      appendChatBubble("Human has left the building.", "system");
      unlockAchievement("humanLeft");
    } else {
      appendChatBubble("Our human is currently unavailable. Forever.", "bot");
    }
  }

  /* ----------------------------------------------------------
     17. Logo Clicks, Silent Dev Shortcut & Event Wiring
     ---------------------------------------------------------- */
  function handleLogoClick() {
    state.logoClicks += 1;
    if (state.logoClicks === 5) {
      unlockAchievement("premiumAnnoyance");
      showToast("👑 You have unlocked Premium Annoyance.", "#ffe135", 4000);
      sound.celebrate();
    }
    openCompanyHistoryModal();
  }

  // Silent dev shortcut (Shift+J) — never mentioned anywhere on screen
  function handleHiddenShortcut(e) {
    if (e.shiftKey && (e.key === "J" || e.key === "j")) {
      e.preventDefault();
      switch (state.stage) {
        case "cookies":
          clearPopups();
          state.cookiesAcceptedOnce = true;
          state.stage = "base";
          break;
        case "base":
          state.helpBotEscaped = true;
          openCookieBanner(true);
          break;
        case "cookies-unsub":
          state.cookiesAcceptedOnce = true;
          startCrazyModeCascade();
          break;
        case "popups":
          [1, 2, 3, 4, 5].forEach((id) => state.tasksCompleted.add(id));
          clearAllAndShowFinalUnsubscribe();
          break;
        case "final-unsub": {
          const btn = el.popupLayer.querySelector(".popup-btn-danger");
          const card = el.popupLayer.querySelector(".popup-card");
          if (btn && card) handleFinalUnsubscribeClick(btn, card);
          break;
        }
        case "failure":
          handleTryAgain();
          break;
        case "flashlight":
          startNinetyNineLoader();
          break;
        case "loader":
          clearLoaderTimers();
          el.loaderScreen.hidden = true;
          showFarewellScreen();
          break;
        case "farewell":
          showFinalPeaceScreen();
          break;
        default:
          fullReset();
      }
    }
  }

  function wireEvents() {
    document.addEventListener("click", handleGlobalClick);

    el.muteToggleBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      sound.setMuted(!state.soundMuted);
      updateMuteUI();
      if (!state.soundMuted) sound.popup();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const historyCard = document.getElementById("historyModalCard");
        const badgesCard = document.getElementById("badgesModalCard");
        if (historyCard) {
          historyCard.remove();
          if (!el.popupLayer.children.length) showBackdrop(false);
          return;
        }
        if (badgesCard) {
          badgesCard.remove();
          if (!el.popupLayer.children.length) showBackdrop(false);
          return;
        }
        if (state.botOpen && state.botMessageCount >= 4) {
          closeHelpBotPanel(false);
        }
      }
      handleHiddenShortcut(e);
    });

    // Logos
    el.headerLogoBtn.addEventListener("click", handleLogoClick);
    el.cardLogoBtn.addEventListener("click", handleLogoClick);

    // Badges
    el.achievementsBtn.addEventListener("click", openBadgesModal);

    // Campus post buttons (water melt)
    el.likePostBtn.addEventListener("click", () => {
      state.clapCount += 1;
      el.clapCount.textContent = String(state.clapCount);
      showToast("Polite clap logged in the canteen vibes ledger.", "#00e5ff", 2200);
      meltButtonToWater(el.likePostBtn);
    });

    el.remindNeverBtn.addEventListener("click", () => {
      showToast("Button melted from sheer embarrassment.", "#00e5ff");
      addPatience(4);
      meltButtonToWater(el.remindNeverBtn);
    });

    el.maybeLaterBtn.addEventListener("click", () => {
      showToast("'Later' has liquefied into the footer.", "#00e5ff");
      meltButtonToWater(el.maybeLaterBtn);
    });

    // Moving "Keep Sending Emails!" button
    el.keepSendingBtn.addEventListener("click", () => {
      state.keepBtnClicks += 1;
      showToast("Wonderful! Added you to a secret bonus Tuesday edition.", "#ff7a18", 2500);
      if (state.keepBtnClicks % 2 === 0) moveKeepSendingButton();
    });

    // Confusing checkbox
    el.chkDoubleNeg.addEventListener("change", () => {
      showToast(
        el.chkDoubleNeg.checked
          ? "So you DO want to not un-receive emails? Noted!"
          : "Bold choice. Our grammar department is sweating.",
        "#9b5cff"
      );
      addPatience(3);
    });

    // Misleading buttons
    el.fakeCloseBtn.addEventListener("click", () => {
      sound.crowdAww();
      el.fakeCloseBtn.textContent = el.fakeCloseBtn.textContent === "Close" ? "Stay" : "Close";
      showToast("Plot twist: 'Close' actually means Stay!", "#9b5cff");
      addPatience(5);
    });

    el.fakeCancelBtn.addEventListener("click", () => {
      sound.errorDing();
      showToast("Cancellation confirmed! You are now extra subscribed.", "#ff2e93");
      addPatience(5);
    });

    // Guilt trip
    el.enableNotifBtn.addEventListener("click", () => {
      showToast("Thank you! We now know you're okay.", "#a3e635");
    });

    el.ignoreNotifBtn.addEventListener("click", () => {
      showToast("That button couldn't handle your independence.", "#ffe135");
      addPatience(4);
      meltButtonToWater(el.ignoreNotifBtn);
    });

    // Footer click easter egg
    el.siteFooter.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      showToast("There is no escape. Just kidding.", "#9b5cff");
    });

    el.openCookiesBtn.addEventListener("click", () => openCookieBanner(false));
    el.openHelpBotFooterBtn.addEventListener("click", openHelpBotPanel);
    el.unsubscribeTriggerBtn.addEventListener("click", () => openCookieBanner(true));

    // HelpBot
    el.helpBotLauncher.addEventListener("click", () => {
      if (state.botOpen) closeHelpBotPanel(false);
      else openHelpBotPanel();
    });
    attachDisappearingX(el.helpBotCloseBtn, () => closeHelpBotPanel(false));

    document.querySelectorAll(".quick-reply-btn").forEach((btn) => {
      btn.addEventListener("click", () => sendBotMessage(btn.dataset.quick || btn.textContent));
    });
    el.talkHumanBtn.addEventListener("click", handleTalkToHuman);
    el.botGoodbyeBtn.addEventListener("click", () => closeHelpBotPanel(false));
    el.helpBotForm.addEventListener("submit", (e) => {
      e.preventDefault();
      sendBotMessage(el.helpBotInput.value);
    });

    // Gravity Try Again
    el.tryAgainBtn.addEventListener("click", handleTryAgain);

    // Lights-out -> 99% loader -> Farewell -> Final Screen
    window.addEventListener("mousemove", (e) => updateFlashlightPosition(e.clientX, e.clientY));
    window.addEventListener(
      "touchmove",
      (e) => {
        if (e.touches && e.touches[0]) {
          updateFlashlightPosition(e.touches[0].clientX, e.touches[0].clientY);
        }
      },
      { passive: true }
    );
    el.farewellContinueBtn.addEventListener("click", showFinalPeaceScreen);

    // Desi resurrection buttons (both Yes)
    const handleDesiYes = (label) => {
      el.desiReply.hidden = false;
      el.desiReply.textContent = `You clicked "${label}"! Welcome back to the chai & samosa family (just kidding, enjoy your peace).`;
      showToast("Subscribing you spiritually to the Desi newsletter!", "#ff7a18", 3500);
      sound.ding();
    };
    el.desiYesBtn1.addEventListener("click", () => handleDesiYes("Yes"));
    el.desiYesBtn2.addEventListener("click", () => handleDesiYes("Yes (also cyan)"));

    // Reset
    el.resetAllBtn.addEventListener("click", fullReset);
  }

  /* ----------------------------------------------------------
     18. Boot
     ---------------------------------------------------------- */
  function init() {
    updateMuteUI();
    updatePatienceUI();
    updateCountersUI();
    wireEvents();
    scheduleRandomWaitCursor();
    setTimeout(() => openCookieBanner(false), 320);
  }

  init();
})();
