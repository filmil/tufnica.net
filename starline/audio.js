// SPDX-License-Identifier: Apache-2.0
// Procedural Web Audio API synthesizer + multi-track Hard Rock electric guitar & drum soundtrack
// with dynamic penetration-depth tempo scaling for Starline Bastion.
// Public interface: window.StarAudio.{unlock, toggleMute, isMuted, startMusic, stopMusic,
//   setTrack, setBossMode, setThreatLevel, getCurrentTrackName, getCurrentBpm, play}.

(function (root) {
  "use strict";

  let ctx = null;
  let masterGain = null;
  let noiseBuffer = null;
  let distCurve = null;
  let muted = false;
  let lastShootAt = 0;

  // Hard rock music sequencer state
  let musicTimer = null;
  let musicRunning = false;
  let bossMode = false;
  let activeTrackIdx = 0;
  let threatLevel = 0; // Smoothed [0..1] enemy penetration depth -> speeds up BPM!
  let targetThreat = 0;
  let stepIdx = 0;
  let nextStepTime = 0;

  // Guitar root note frequencies (Hz)
  const D2 = 73.42, E2 = 82.41, F2 = 87.31, G2 = 98.00, A2 = 110.00, Bb2 = 116.54, B2 = 123.47;
  const C3 = 130.81, D3 = 146.83, E3 = 164.81, F3 = 174.61;

  // 3 distinct sector hard rock tracks + 1 dedicated Boss Metal track!
  const SECTOR_TRACKS = [
    {
      name: "Starline Overdrive (E Minor)",
      baseBpm: 140,
      kickSteps: [0, 3, 4],
      snareSteps: [2, 6],
      riff: [
        E2, E2,  0, E2, G2,  0, A2,  0,
        E2, E2,  0, D3, C3,  0, B2,  0,
        C3, C3,  0, C3, D3,  0, C3, B2,
        A2,  0, B2,  0, D3, B2, A2, G2,
      ],
      lead: [
        0, 0, 0, 0, 0, 0, 0, 0,
        0, 0, 0, 0, 659.25, 0, 587.33, 493.88,
        523.25, 0, 587.33, 659.25, 783.99, 0, 659.25, 587.33,
        493.88, 587.33, 659.25, 0, 783.99, 880.00, 987.77, 0,
      ],
    },
    {
      name: "Nebula Thrash (D Minor)",
      baseBpm: 148,
      kickSteps: [0, 1, 3, 4, 7],
      snareSteps: [2, 6],
      riff: [
        D2, D2, D2, F2, D2, D2, G2,  0,
        D2, D2, D2, A2, G2, F2, G2,  0,
        Bb2, Bb2, 0, Bb2, C3, C3, 0, C3,
        A2, A2, G2, F2, E2, F2, G2, A2,
      ],
      lead: [
        587.33, 0, 698.46, 0, 783.99, 698.46, 587.33, 0,
        0, 0, 0, 0, 880.00, 783.99, 698.46, 587.33,
        466.16, 0, 523.25, 587.33, 698.46, 0, 783.99, 880.00,
        1046.50, 987.77, 880.00, 783.99, 698.46, 0, 587.33, 0,
      ],
    },
    {
      name: "Iron Asteroid (A Minor)",
      baseBpm: 134,
      kickSteps: [0, 2, 4, 5],
      snareSteps: [2, 6],
      riff: [
        A2,  0, A2, C3, A2,  0, G2,  0,
        A2,  0, C3, D3, E3,  0, D3, C3,
        F2, F2,  0, F2, G2, G2,  0, G2,
        A2,  0, G2,  0, E2, G2, A2, C3,
      ],
      lead: [
        0, 0, 0, 0, 880.00, 0, 783.99, 659.25,
        880.00, 0, 1046.50, 0, 1174.66, 1046.50, 880.00, 0,
        698.46, 0, 783.99, 0, 880.00, 0, 783.99, 659.25,
        523.25, 587.33, 659.25, 783.99, 880.00, 0, 0, 0,
      ],
    },
  ];

  const BOSS_TRACK = {
    name: "BOSS: Dreadnought Metal",
    baseBpm: 154,
    kickSteps: [0, 1, 3, 4, 5, 7],
    snareSteps: [2, 6],
    riff: [
      E2, E2, E2, F2, E2, E2, G2, F2,
      E2, E2, E2, Bb2, A2, G2, F2, E2,
      C3, C3, C3, D3, C3, C3, Bb2, A2,
      F2, F2, G2, G2, Bb2, A2, G2, F2,
    ],
    lead: [
      659.25, 698.46, 659.25, 0, 783.99, 0, 932.33, 880.00,
      659.25, 0, 0, 0, 1046.50, 932.33, 880.00, 783.99,
      659.25, 698.46, 783.99, 880.00, 932.33, 880.00, 783.99, 698.46,
      659.25, 783.99, 932.33, 1046.50, 1174.66, 1318.51, 0, 0,
    ],
  };

  function makeDistortionCurve(amount) {
    const n = 1024;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  }

  function ensureContext() {
    if (!ctx && typeof window !== "undefined") {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        ctx = new AudioCtx();
        masterGain = ctx.createGain();
        masterGain.gain.value = muted ? 0 : 0.82;
        masterGain.connect(ctx.destination);

        const len = Math.floor(ctx.sampleRate * 0.5);
        noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = noiseBuffer.getChannelData(0);
        for (let i = 0; i < len; i++) {
          data[i] = Math.random() * 2 - 1;
        }
        distCurve = makeDistortionCurve(145);
      }
    }
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function getActiveTrack() {
    return bossMode ? BOSS_TRACK : SECTOR_TRACKS[activeTrackIdx % SECTOR_TRACKS.length];
  }

  function getCurrentBpm() {
    const tr = getActiveTrack();
    // Dynamically accelerate beat up to +38% as enemies penetrate deeper toward defense line!
    return Math.round(tr.baseBpm * (1 + threatLevel * 0.38));
  }

  // ==================== HARD ROCK INSTRUMENTS ====================

  function playPowerChord(time, rootHz, dur, palmMute) {
    const c = ctx;
    if (!c || !masterGain) {
      return;
    }
    const osc1 = c.createOscillator();
    const osc2 = c.createOscillator();
    const osc3 = c.createOscillator();
    osc1.type = "sawtooth";
    osc2.type = "sawtooth";
    osc3.type = "square";

    osc1.frequency.setValueAtTime(rootHz, time);
    osc2.frequency.setValueAtTime(rootHz * 1.498, time);
    osc3.frequency.setValueAtTime(rootHz * 2.003, time);

    const shaper = c.createWaveShaper();
    shaper.curve = distCurve;
    shaper.oversample = "2x";

    const cabFilter = c.createBiquadFilter();
    cabFilter.type = "lowpass";
    cabFilter.frequency.setValueAtTime(palmMute ? 1400 : 2900, time);
    cabFilter.Q.value = 1.6;

    const env = c.createGain();
    env.gain.setValueAtTime(0.001, time);
    env.gain.linearRampToValueAtTime(palmMute ? 0.14 : 0.17, time + 0.012);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc1.connect(shaper);
    osc2.connect(shaper);
    osc3.connect(shaper);
    shaper.connect(cabFilter);
    cabFilter.connect(env);
    env.connect(masterGain);

    osc1.start(time);
    osc2.start(time);
    osc3.start(time);
    osc1.stop(time + dur + 0.02);
    osc2.stop(time + dur + 0.02);
    osc3.stop(time + dur + 0.02);
  }

  function playLeadGuitar(time, freqHz, dur) {
    const c = ctx;
    if (!c || !masterGain) {
      return;
    }
    const osc = c.createOscillator();
    const vib = c.createOscillator();
    const vibGain = c.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(freqHz, time);

    vib.frequency.setValueAtTime(6.0, time);
    vibGain.gain.setValueAtTime(freqHz * 0.013, time);
    vib.connect(vibGain);
    vibGain.connect(osc.frequency);

    const shaper = c.createWaveShaper();
    shaper.curve = distCurve;

    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(1700, time);
    bp.Q.value = 0.85;

    const env = c.createGain();
    env.gain.setValueAtTime(0.001, time);
    env.gain.linearRampToValueAtTime(0.11, time + 0.014);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(shaper);
    shaper.connect(bp);
    bp.connect(env);
    env.connect(masterGain);

    osc.start(time);
    vib.start(time);
    osc.stop(time + dur + 0.02);
    vib.stop(time + dur + 0.02);
  }

  function playBass(time, rootHz, dur) {
    const c = ctx;
    if (!c || !masterGain) {
      return;
    }
    const osc = c.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(rootHz * 0.5, time);
    const env = c.createGain();
    env.gain.setValueAtTime(0.22, time);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);
    osc.connect(env);
    env.connect(masterGain);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  function playKick(time) {
    const c = ctx;
    if (!c || !masterGain) {
      return;
    }
    const osc = c.createOscillator();
    const env = c.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(155, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);
    env.gain.setValueAtTime(0.36, time);
    env.gain.exponentialRampToValueAtTime(0.001, time + 0.14);
    osc.connect(env);
    env.connect(masterGain);
    osc.start(time);
    osc.stop(time + 0.15);
  }

  function playSnare(time) {
    const c = ctx;
    if (!c || !masterGain || !noiseBuffer) {
      return;
    }
    const src = c.createBufferSource();
    src.buffer = noiseBuffer;
    const hp = c.createBiquadFilter();
    hp.type = "bandpass";
    hp.frequency.setValueAtTime(1850, time);
    hp.Q.value = 0.7;
    const nEnv = c.createGain();
    nEnv.gain.setValueAtTime(0.22, time);
    nEnv.gain.exponentialRampToValueAtTime(0.001, time + 0.15);
    src.connect(hp);
    hp.connect(nEnv);
    nEnv.connect(masterGain);
    src.start(time);
    src.stop(time + 0.16);

    const body = c.createOscillator();
    const bEnv = c.createGain();
    body.type = "triangle";
    body.frequency.setValueAtTime(205, time);
    body.frequency.exponentialRampToValueAtTime(115, time + 0.08);
    bEnv.gain.setValueAtTime(0.18, time);
    bEnv.gain.exponentialRampToValueAtTime(0.001, time + 0.09);
    body.connect(bEnv);
    bEnv.connect(masterGain);
    body.start(time);
    body.stop(time + 0.1);
  }

  function playHiHat(time, open) {
    const c = ctx;
    if (!c || !masterGain || !noiseBuffer) {
      return;
    }
    const src = c.createBufferSource();
    src.buffer = noiseBuffer;
    const hp = c.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(open ? 5200 : 7600, time);
    const env = c.createGain();
    const dur = open ? 0.22 : 0.045;
    env.gain.setValueAtTime(open ? 0.11 : 0.065, time);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);
    src.connect(hp);
    hp.connect(env);
    env.connect(masterGain);
    src.start(time);
    src.stop(time + dur + 0.01);
  }

  function scheduleMusicStep(idx, time, eighthSec) {
    const tr = getActiveTrack();
    const step = idx % 32;
    const beatInBar = step % 8;

    if (tr.kickSteps.includes(beatInBar)) {
      playKick(time);
    }
    if (tr.snareSteps.includes(beatInBar) || step === 31) {
      playSnare(time);
    }
    playHiHat(time, step === 0 || step === 16);

    const root = tr.riff[step];
    if (root > 0) {
      const palmMute = beatInBar === 1 || beatInBar === 5;
      playPowerChord(time, root, eighthSec * (palmMute ? 0.85 : 1.55), palmMute);
      playBass(time, root, eighthSec * 1.4);
    }

    const lead = tr.lead[step];
    if (lead > 0) {
      playLeadGuitar(time, lead, eighthSec * 1.65);
    }
  }

  function musicSchedulerTick() {
    if (!musicRunning || !ctx) {
      return;
    }
    // Smoothly track enemy penetration depth so tempo ramps organically!
    threatLevel += (targetThreat - threatLevel) * 0.15;
    const bpm = getCurrentBpm();
    const eighthSec = 60 / bpm / 2;

    if (nextStepTime < ctx.currentTime - 0.1) {
      nextStepTime = ctx.currentTime + 0.02;
    }
    while (nextStepTime < ctx.currentTime + 0.14) {
      if (!muted) {
        scheduleMusicStep(stepIdx, nextStepTime, eighthSec);
      }
      nextStepTime += eighthSec;
      stepIdx = (stepIdx + 1) % 32;
    }
  }

  function startMusic() {
    const c = ensureContext();
    if (!c || musicRunning) {
      return;
    }
    musicRunning = true;
    stepIdx = 0;
    nextStepTime = c.currentTime + 0.05;
    musicTimer = setInterval(musicSchedulerTick, 30);
  }

  function stopMusic() {
    musicRunning = false;
    if (musicTimer) {
      clearInterval(musicTimer);
      musicTimer = null;
    }
  }

  // ==================== SFX ====================

  function tone(freqStart, freqEnd, duration, type, gainVal) {
    if (muted) {
      return;
    }
    const c = ensureContext();
    if (!c || !masterGain) {
      return;
    }
    const now = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type || "triangle";
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + duration);
    osc.connect(gain);
    gain.connect(masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  function play(kind) {
    if (muted) {
      return;
    }
    const nowMs = performance.now();
    switch (kind) {
      case "shoot":
        if (nowMs - lastShootAt < 70) {
          return;
        }
        lastShootAt = nowMs;
        tone(780 + Math.random() * 140, 260, 0.045, "square", 0.04);
        break;
      case "hit":
        tone(240, 110, 0.04, "square", 0.03);
        break;
      case "kill":
        tone(310, 95, 0.07, "sawtooth", 0.045);
        break;
      case "gate_good":
        tone(520, 880, 0.13, "sine", 0.10);
        setTimeout(() => tone(740, 1180, 0.15, "triangle", 0.09), 50);
        break;
      case "gate_bad":
        tone(240, 105, 0.18, "sawtooth", 0.10);
        break;
      case "barrier_break":
        tone(180, 45, 0.30, "sawtooth", 0.15);
        setTimeout(() => tone(130, 38, 0.24, "square", 0.12), 60);
        break;
      case "pod_pop":
        tone(420, 840, 0.13, "triangle", 0.12);
        setTimeout(() => tone(660, 1240, 0.15, "sine", 0.10), 55);
        break;
      case "explosion":
        tone(145, 36, 0.25, "sawtooth", 0.13);
        break;
      case "boss_spawn":
        tone(110, 52, 0.55, "sawtooth", 0.15);
        break;
      case "wave_clear":
        tone(440, 440, 0.12, "triangle", 0.10);
        setTimeout(() => tone(554, 554, 0.12, "triangle", 0.10), 110);
        setTimeout(() => tone(659, 880, 0.25, "triangle", 0.12), 220);
        break;
      case "player_hit":
        tone(190, 75, 0.14, "square", 0.10);
        break;
      case "tower_build":
        tone(420, 680, 0.12, "triangle", 0.10);
        break;
      default:
        break;
    }
  }

  root.StarAudio = {
    unlock: ensureContext,
    toggleMute: function () {
      muted = !muted;
      if (masterGain && ctx) {
        masterGain.gain.setValueAtTime(muted ? 0 : 0.82, ctx.currentTime);
      }
      return muted;
    },
    isMuted: function () {
      return muted;
    },
    startMusic,
    stopMusic,
    setTrack: function (idx) {
      activeTrackIdx = Math.abs(idx | 0) % SECTOR_TRACKS.length;
    },
    setBossMode: function (on) {
      bossMode = !!on;
    },
    setThreatLevel: function (depth01) {
      targetThreat = Math.max(0, Math.min(1, depth01 || 0));
    },
    getCurrentTrackName: function () {
      return getActiveTrack().name;
    },
    getCurrentBpm,
    play,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
