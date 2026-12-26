// SPDX-License-Identifier: Apache-2.0
// Pure simulation engine for Starline Bastion (vertically-scrolling space shoot-'em-up).
// Works in both browser (window.StarSim) and Node.js (module.exports).

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.StarSim = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const LANES = {
    LEFT_MIN: -0.92,
    LEFT_MAX: -0.52,
    LEFT_CENTER: -0.72,
    CENTER_MIN: -0.48,
    CENTER_MAX: 0.48,
    RIGHT_MIN: 0.52,
    RIGHT_MAX: 0.92,
    RIGHT_CENTER: 0.72,
  };

  const PLAYER_Z = 0.84;
  const PLAYER_MIN_Z = 0.24;
  const PLAYER_MAX_Z = 0.90;
  const DEFENSE_LINE_Z = 0.97;
  const BARRIER_Z = 0.44;
  const MAX_SQUAD = 500;
  const CAMPAIGN_WAVES = 10;

  // 10 plentiful, escalating sci-fi weapon tiers with distinct firing behaviors!
  const WEAPON_TIERS = [
    { name: "Pulse Lasers", damage: 7.5, fireRate: 2.9, spread: 0.015, extraSpread: 0, bonusPierce: 0, bonusSplash: 0, style: "pulse" },
    { name: "Twin Plasma", damage: 10, fireRate: 3.3, spread: 0.02, extraSpread: 0, bonusPierce: 0, bonusSplash: 0, style: "plasma" },
    { name: "Spread Blasters", damage: 12.5, fireRate: 3.6, spread: 0.14, extraSpread: 1, bonusPierce: 0, bonusSplash: 0, style: "spread" },
    { name: "Heavy Autocannons", damage: 15.5, fireRate: 4.1, spread: 0.03, extraSpread: 0, bonusPierce: 0, bonusSplash: 0, style: "auto" },
    { name: "Ion Gatling", damage: 19, fireRate: 4.7, spread: 0.04, extraSpread: 0, bonusPierce: 0, bonusSplash: 0, style: "ion" },
    { name: "Twin Railguns", damage: 24, fireRate: 4.4, spread: 0.018, extraSpread: 0, bonusPierce: 1, bonusSplash: 0, style: "rail" },
    { name: "Plasma Wave", damage: 29, fireRate: 4.8, spread: 0.16, extraSpread: 1, bonusPierce: 1, bonusSplash: 0, style: "wave" },
    { name: "Micro-Missile Pods", damage: 34, fireRate: 5.0, spread: 0.08, extraSpread: 0, bonusPierce: 0, bonusSplash: 0.10, style: "missile" },
    { name: "Hyper-Beam Array", damage: 42, fireRate: 5.4, spread: 0.06, extraSpread: 1, bonusPierce: 2, bonusSplash: 0, style: "hyper" },
    { name: "OMEGA NOVA", damage: 54, fireRate: 6.0, spread: 0.18, extraSpread: 2, bonusPierce: 2, bonusSplash: 0.12, style: "omega" },
  ];

  const TOWER_TYPES = {
    railgun: {
      id: "railgun",
      name: "Railgun Pod",
      icon: "⚡",
      desc: "High-velocity piercing rail slugs",
      baseCost: 60,
      upgradeCosts: [85, 130],
      damage: [42, 76, 130],
      fireRate: [1.5, 1.85, 2.25],
      range: 0.84,
      pierce: [2, 3, 5],
    },
    missile: {
      id: "missile",
      name: "Missile Battery",
      icon: "🚀",
      desc: "Explosive AoE warheads for dense swarms",
      baseCost: 85,
      upgradeCosts: [110, 165],
      damage: [36, 66, 112],
      fireRate: [0.78, 0.96, 1.18],
      range: 0.90,
      splash: [0.19, 0.23, 0.28],
    },
    stasis: {
      id: "stasis",
      name: "Stasis Emitter",
      icon: "💠",
      desc: "Arc-lightning stasis beams slow alien fleets",
      baseCost: 70,
      upgradeCosts: [95, 140],
      damage: [20, 35, 58],
      fireRate: [1.35, 1.6, 1.9],
      range: 0.78,
      slow: [0.46, 0.56, 0.66],
      splash: [0.18, 0.22, 0.26],
    },
  };

  const TOWER_SLOTS = [
    { id: 0, label: "Port Fore", x: -0.95, z: 0.68 },
    { id: 1, label: "Starboard Fore", x: 0.95, z: 0.68 },
    { id: 2, label: "Port Mid", x: -0.95, z: 0.36 },
    { id: 3, label: "Starboard Mid", x: 0.95, z: 0.36 },
  ];

  const PERK_POOL = [
    {
      id: "arsenal_up",
      name: "Arsenal Overhaul",
      icon: "🔫",
      tag: "WEAPON",
      desc: "Immediately upgrade Weapon Tier +1 and +12% fire rate.",
      apply: (s) => {
        upgradeWeapon(s);
        s.mods.fireRateMul *= 1.12;
      },
    },
    {
      id: "pierce",
      name: "Hyper-Rail Rounds",
      icon: "⚡",
      tag: "PIERCE",
      desc: "Squadron lasers pierce +1 additional enemy ship.",
      apply: (s) => { s.mods.pierce += 1; },
    },
    {
      id: "fire_rate",
      name: "Overclocked Capacitors",
      icon: "🔋",
      tag: "SPEED",
      desc: "+24% fire rate across all wingmen.",
      apply: (s) => { s.mods.fireRateMul *= 1.24; },
    },
    {
      id: "damage",
      name: "Plasma Overdrive",
      icon: "🔥",
      tag: "POWER",
      desc: "+28% laser damage against armored hulls.",
      apply: (s) => { s.mods.damageMul *= 1.28; },
    },
    {
      id: "shield_breaker",
      name: "Shield Breakers",
      icon: "💥",
      tag: "SIEGE",
      desc: "+70% damage to right-lane shield barriers and cargo pods.",
      apply: (s) => { s.mods.barrierMul *= 1.70; },
    },
    {
      id: "warp_overcharge",
      name: "Warp Overcharge",
      icon: "🔷",
      tag: "GATES",
      desc: "Lasers charge left-lane Warp Gates 2x faster.",
      apply: (s) => { s.mods.gateChargeMul *= 2.0; },
    },
    {
      id: "ricochet",
      name: "Prism Ricochet",
      icon: "✨",
      tag: "BOUNCE",
      desc: "+32% chance for hits to deflect into a nearby ship.",
      apply: (s) => { s.mods.ricochetChance = Math.min(0.92, s.mods.ricochetChance + 0.32); },
    },
    {
      id: "stasis_tips",
      name: "Cryo-Ion Bolts",
      icon: "💠",
      tag: "CONTROL",
      desc: "Squadron lasers slow enemy ships by +18%.",
      apply: (s) => { s.mods.frostSlow = Math.min(0.55, s.mods.frostSlow + 0.18); },
    },
    {
      id: "reinforce",
      name: "Carrier Drop",
      icon: "🚀",
      tag: "FLEET",
      desc: "Deploy +18 Wingmen immediately and restore +30 Hull HP.",
      apply: (s) => {
        addSquad(s, 18);
        s.hullHp = Math.min(s.maxHullHp, s.hullHp + 30);
      },
    },
    {
      id: "barrage_cd",
      name: "Orbital Uplink",
      icon: "☄️",
      tag: "BARRAGE",
      desc: "Orbital Barrage cooldown -28% and +50% damage.",
      apply: (s) => {
        s.mods.barrageCooldownMul *= 0.72;
        s.mods.barrageDamageMul *= 1.50;
      },
    },
    {
      id: "credits_rush",
      name: "Salvage Scanner",
      icon: "🪙",
      tag: "ECONOMY",
      desc: "+35% credits from kills and +60 credits immediately.",
      apply: (s) => {
        s.mods.creditsMul *= 1.35;
        s.credits += 60;
      },
    },
  ];

  /**
   * Deterministic mulberry32 PRNG for reproducible tests and balanced runs.
   * @param {number} seed
   * @returns {function(): number}
   */
  function createRng(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const BOSS_ARCHETYPES = [
    {
      id: "boss_mothership",
      name: "CRIMSON MOTHERSHIP",
      pattern: "fan",
      hpMul: 1.0,
      fireInterval: 1.35,
      strafeSpeed: 0.24,
    },
    {
      id: "boss_carrier",
      name: "IRON STARCRUSHER",
      pattern: "lance",
      hpMul: 1.18,
      fireInterval: 1.15,
      strafeSpeed: 0.20,
    },
    {
      id: "boss_hydra",
      name: "SOLAR ANNIHILATOR",
      pattern: "spiral",
      hpMul: 1.28,
      fireInterval: 0.85,
      strafeSpeed: 0.28,
    },
    {
      id: "boss_overlord",
      name: "OVERLORD DREADNOUGHT",
      pattern: "overlord",
      hpMul: 1.48,
      fireInterval: 1.05,
      strafeSpeed: 0.22,
    },
  ];

  /**
   * Compute wave definition for a given 1-based sector wave.
   * Every sector culminates in a unique Level Boss battle!
   * @param {number} wave
   */
  function getWaveConfig(wave) {
    const isBossWave = true;
    const duration = Math.min(34, 17 + wave * 1.4);

    const droneCount = Math.round(26 + wave * 13 + Math.pow(wave, 1.3) * 3);
    const fighterCount = Math.round(52 + wave * 24 + Math.pow(wave, 1.48) * 5);
    const cruiserCount = Math.round(4 + wave * 3.4);
    const interceptorCount = wave >= 2 ? Math.round(5 + wave * 2.8) : 2;
    const battleshipCount = wave >= 2 ? Math.round(1 + (wave - 1) * 1.3) : 0;

    // Armored HP curve: tough enemies that soak fire and reward weapon upgrades!
    const hpScale = 1.45 + (wave - 1) * 0.45 + Math.pow(Math.max(0, wave - 3), 1.4) * 0.16;

    // Right-lane energy barrier HP; Wave 5 keeps the iconic 876 HP shield barrier!
    const barrierHp = wave === 5
      ? 876
      : Math.round(135 + (wave - 1) * 165 + Math.pow(wave, 1.55) * 28);

    const podSquadBonus = wave === 5 ? 33 : Math.round(12 + wave * 5);

    const bossSpec = wave === 10
      ? BOSS_ARCHETYPES[3]
      : BOSS_ARCHETYPES[(wave - 1) % BOSS_ARCHETYPES.length];

    const bossName = wave > 10
      ? `${bossSpec.name} MK.${Math.floor((wave - 1) / 4) + 1}`
      : bossSpec.name;

    return {
      wave,
      isBossWave,
      bossType: bossSpec.id,
      bossPattern: bossSpec.pattern,
      bossHpMul: bossSpec.hpMul,
      bossFireInterval: bossSpec.fireInterval,
      bossStrafeSpeed: bossSpec.strafeSpeed,
      bossName,
      duration,
      droneCount,
      fighterCount,
      cruiserCount,
      interceptorCount,
      battleshipCount,
      hpScale,
      barrierHp,
      podSquadBonus,
      gateInterval: Math.max(1.25, 2.15 - wave * 0.06),
    };
  }

  /**
   * Create a fresh space shoot-'em-up simulation state.
   * @param {{ mode?: "campaign" | "endless", seed?: number }} [options]
   */
  function createState(options) {
    const opts = options || {};
    const seed = opts.seed !== undefined ? opts.seed : Date.now();
    const state = {
      mode: opts.mode === "endless" ? "endless" : "campaign",
      status: "playing", // "playing" | "upgrade" | "victory" | "defeat"
      rng: createRng(seed),
      nextId: 1,
      time: 0,
      wave: 1,
      waveTime: 0,
      waveConfig: null,
      spawnQueue: [],
      gateTimer: 0.4,
      gateSeq: 0,

      // Player starfighter squadron (full 2D evasion!)
      playerX: 0,
      playerZ: PLAYER_Z,
      targetX: 0,
      targetZ: PLAYER_Z,
      playerVx: 0,
      squadCount: 8,
      weaponTier: 0,
      fireAccum: 0,
      hullHp: 100,
      maxHullHp: 100,
      credits: 50,
      kills: 0,
      barriersBroken: 0,
      podsPopped: 0,
      gatesCollected: 0,
      pickupsCollected: 0,

      mods: {
        pierce: 0,
        fireRateMul: 1,
        damageMul: 1,
        barrierMul: 1,
        gateChargeMul: 1,
        ricochetChance: 0,
        frostSlow: 0,
        barrageCooldownMul: 1,
        barrageDamageMul: 1,
        creditsMul: 1,
      },
      perksTaken: [],
      pendingUpgradeChoices: [],

      // Active Orbital Barrage ability
      barrageCd: 0,
      barrageMaxCd: 15,
      barrageActiveTimer: 0,
      barrageTickAccum: 0,

      // Entities
      enemies: [],
      projectiles: [],
      enemyProjectiles: [],
      gates: [],
      barrier: null,
      pods: [],
      pickups: [], // Floating weapon & squad crates dropped by downed heavy ships!
      towers: TOWER_SLOTS.map((slot) => ({
        slotId: slot.id,
        label: slot.label,
        x: slot.x,
        z: slot.z,
        type: null,
        level: 0,
        cooldown: 0,
        angle: -Math.PI / 2,
        recoil: 0,
      })),

      events: [],
    };

    startWave(state, 1);
    return state;
  }

  function pushEvent(state, evt) {
    state.events.push(evt);
  }

  function addSquad(state, delta) {
    const prev = state.squadCount;
    if (delta > 0) {
      const next = prev + delta;
      if (next > MAX_SQUAD) {
        const overflow = next - MAX_SQUAD;
        state.squadCount = MAX_SQUAD;
        state.credits += overflow * 2;
      } else {
        state.squadCount = next;
      }
    } else {
      state.squadCount = Math.max(0, prev + delta);
    }
    return state.squadCount - prev;
  }

  function upgradeWeapon(state) {
    if (state.weaponTier < WEAPON_TIERS.length - 1) {
      state.weaponTier += 1;
      return WEAPON_TIERS[state.weaponTier].name + "!";
    }
    state.mods.damageMul *= 1.18;
    return "OVERCHARGE +18%!";
  }

  /**
   * Initialize a sector wave.
   * @param {object} state
   * @param {number} waveNum
   */
  function startWave(state, waveNum) {
    const cfg = getWaveConfig(waveNum);
    state.wave = waveNum;
    state.waveTime = 0;
    state.waveConfig = cfg;
    state.status = "playing";
    state.pendingUpgradeChoices = [];
    state.gateTimer = 0.25;
    state.gateSeq = 0;
    state.enemyProjectiles = [];

    const queue = [];
    const totalDuration = cfg.duration;

    // Dense crimson fighter squadrons arriving in tight formations.
    const surgeCount = Math.max(6, Math.floor(cfg.fighterCount / 14));
    for (let i = 0; i < cfg.fighterCount; i++) {
      const surgeIdx = Math.floor((i / cfg.fighterCount) * surgeCount);
      const baseT = (surgeIdx / surgeCount) * (totalDuration * 0.88);
      queue.push({ time: Math.max(0.2, baseT + state.rng() * 0.65), kind: "fighter" });
    }

    // Fast buzzing swarm drones in dense clusters.
    const packCount = Math.max(4, Math.floor(cfg.droneCount / 8));
    for (let i = 0; i < cfg.droneCount; i++) {
      const packIdx = Math.floor((i / cfg.droneCount) * packCount);
      const baseT = 0.45 + (packIdx / packCount) * (totalDuration * 0.86);
      queue.push({ time: baseT + state.rng() * 0.45, kind: "drone" });
    }

    // Armored Aegis Cruisers.
    for (let i = 0; i < cfg.cruiserCount; i++) {
      const t = 1.2 + (i / Math.max(1, cfg.cruiserCount)) * (totalDuration * 0.84);
      queue.push({ time: t, kind: "cruiser" });
    }

    // Fast diving Interceptors.
    for (let i = 0; i < cfg.interceptorCount; i++) {
      const t = 2.2 + (i / Math.max(1, cfg.interceptorCount)) * (totalDuration * 0.85);
      queue.push({ time: t, kind: "interceptor" });
    }

    // Heavy twin-hulled Battleships.
    for (let i = 0; i < cfg.battleshipCount; i++) {
      const t = 3.2 + (i / Math.max(1, cfg.battleshipCount)) * (totalDuration * 0.78);
      queue.push({ time: t, kind: "battleship" });
    }

    if (cfg.isBossWave) {
      // Level Boss arrives as the climax of each sector!
      queue.push({ time: totalDuration * 0.62, kind: "boss" });
    }

    queue.sort((a, b) => a.time - b.time);
    state.spawnQueue = queue;

    spawnRightLaneStage(state, cfg);

    state.gates = [];
    for (let i = 0; i < 4; i++) {
      spawnGate(state, 0.04 + i * 0.11);
    }

    pushEvent(state, {
      type: "wave_start",
      wave: waveNum,
      isBossWave: cfg.isBossWave,
      bossName: cfg.bossName,
    });
  }

  function spawnRightLaneStage(state, cfg) {
    state.barrier = {
      id: state.nextId++,
      x: LANES.RIGHT_CENTER,
      z: BARRIER_Z,
      hp: cfg.barrierHp,
      maxHp: cfg.barrierHp,
      hitFlash: 0,
    };

    // Plentiful weapon upgrades: 2 Weapon Pods + Squad + EMP + Credits behind every barrier!
    const rewards = [
      { kind: "weapon", value: 1, label: "WPN+" },
      { kind: "squad", value: cfg.podSquadBonus, label: `+${cfg.podSquadBonus}` },
      { kind: "weapon", value: 1, label: "WPN+" },
      { kind: "emp", value: Math.round(90 * cfg.hpScale), label: "EMP" },
      { kind: "credits", value: Math.round(50 + cfg.wave * 18), label: `+${Math.round(50 + cfg.wave * 18)}c` },
    ];

    state.pods = rewards.map((r, idx) => ({
      id: state.nextId++,
      x: LANES.RIGHT_CENTER,
      z: BARRIER_Z - 0.085 - idx * 0.095,
      hp: Math.max(18, Math.round(22 * cfg.hpScale * 0.4)),
      maxHp: Math.max(18, Math.round(22 * cfg.hpScale * 0.4)),
      rewardKind: r.kind,
      rewardValue: r.value,
      label: r.label,
      drifting: false,
      hitFlash: 0,
    }));
  }

  function spawnGate(state, startZ) {
    state.gateSeq += 1;
    const w = state.wave;
    const roll = state.rng();

    let op = "add";
    let value = 1;
    if (state.gateSeq % 7 === 0 && roll < 0.6) {
      op = "mul";
      value = 2;
    } else if (roll < 0.32 && w >= 2) {
      op = "add";
      value = -Math.min(6, 2 + Math.floor(w / 2));
    } else if (roll < 0.70) {
      op = "add";
      value = 1 + Math.floor(w / 4);
    } else {
      op = "add";
      value = 2 + Math.floor(w / 3);
    }

    state.gates.push({
      id: state.nextId++,
      x: LANES.LEFT_CENTER,
      z: startZ !== undefined ? startZ : 0.02,
      op,
      value,
      chargeAccum: 0,
      chargeThreshold: op === "mul" ? 9999 : 14 + w * 2,
      hitFlash: 0,
    });
  }

  function spawnEnemy(state, kind) {
    const cfg = state.waveConfig;
    const spreadX = LANES.CENTER_MIN + 0.04 + state.rng() * (LANES.CENTER_MAX - LANES.CENTER_MIN - 0.08);
    // Chunky armored HP & slightly faster pressure so enemies threaten your line!
    let hp = 20 * cfg.hpScale;
    let speed = 0.078 + state.rng() * 0.016;
    let radius = 0.044;
    let credits = 2;
    let hullDmg = 3;
    let squadDmg = 1;
    let fireInterval = 3.2 + state.rng() * 2.2;

    if (kind === "drone") {
      hp = 11 * cfg.hpScale;
      speed = 0.112 + state.rng() * 0.022;
      radius = 0.032;
      credits = 1;
      hullDmg = 2;
      squadDmg = 1;
      fireInterval = 0; // Drones rush rather than shoot
    } else if (kind === "cruiser") {
      hp = 88 * cfg.hpScale;
      speed = 0.052;
      radius = 0.064;
      credits = 7;
      hullDmg = 8;
      squadDmg = 2;
      fireInterval = 2.1 + state.rng() * 1.1;
    } else if (kind === "interceptor") {
      hp = 32 * cfg.hpScale;
      speed = 0.132;
      radius = 0.048;
      credits = 5;
      hullDmg = 5;
      squadDmg = 2;
      fireInterval = 2.4 + state.rng() * 1.0;
    } else if (kind === "battleship") {
      hp = 245 * cfg.hpScale;
      speed = 0.040;
      radius = 0.092;
      credits = 22;
      hullDmg = 18;
      squadDmg = 4;
      fireInterval = 1.75 + state.rng() * 0.7;
    } else if (kind === "boss") {
      hp = Math.round(540 * cfg.hpScale * (cfg.bossHpMul || 1));
      speed = 0.085; // Cruises down to combat altitude z~0.24 then strafes!
      radius = 0.135;
      credits = 110 + state.wave * 28;
      hullDmg = 40;
      squadDmg = 6;
      fireInterval = cfg.bossFireInterval || 1.2;
    }

    const enemy = {
      id: state.nextId++,
      kind,
      bossType: kind === "boss" ? cfg.bossType : null,
      bossPattern: kind === "boss" ? cfg.bossPattern : null,
      strafeDir: 1,
      strafeSpeed: kind === "boss" ? (cfg.bossStrafeSpeed || 0.24) : 0,
      patternPhase: 0,
      x: kind === "boss" ? 0 : spreadX,
      z: 0.01 + state.rng() * 0.025,
      hp,
      maxHp: hp,
      speed,
      radius,
      credits,
      hullDmg,
      squadDmg,
      fireInterval,
      fireCd: fireInterval > 0 ? 0.8 + state.rng() * fireInterval : 0,
      slowTimer: 0,
      slowFactor: 1,
      hitFlash: 0,
      wobble: state.rng() * Math.PI * 2,
    };

    state.enemies.push(enemy);
    if (kind === "boss") {
      pushEvent(state, {
        type: "boss_spawn",
        x: enemy.x,
        z: enemy.z,
        name: cfg.bossName,
      });
    }
  }

  function spawnPickup(state, x, z, kind) {
    state.pickups.push({
      id: state.nextId++,
      x,
      z,
      kind, // "weapon" | "fire_rate" | "squad"
      label: kind === "weapon" ? "⚡WPN+" : kind === "fire_rate" ? "🔥SPD+" : "🚀+5",
    });
  }

  /**
   * Compute squadron DPS, formation width, and laser volume.
   * @param {object} state
   */
  function getSquadStats(state) {
    const tier = WEAPON_TIERS[Math.min(state.weaponTier, WEAPON_TIERS.length - 1)];
    const count = Math.max(1, state.squadCount);
    const effectiveShooters = count <= 40
      ? count
      : 40 + Math.pow(count - 40, 0.82) * 1.35;

    const damage = tier.damage * state.mods.damageMul;
    const fireRate = tier.fireRate * state.mods.fireRateMul;
    const shotsPerSec = Math.min(180, Math.max(3, effectiveShooters * fireRate * 0.58));
    const dmgPerShot = (effectiveShooters * fireRate * damage * 0.72) / shotsPerSec;
    const formationHalfWidth = Math.min(0.30, 0.058 + Math.sqrt(count) * 0.023);

    return {
      weaponName: `${tier.name} Mk.${state.weaponTier + 1}`,
      style: tier.style,
      extraSpread: tier.extraSpread,
      bonusPierce: tier.bonusPierce,
      bonusSplash: tier.bonusSplash,
      shotsPerSec,
      dmgPerShot,
      dps: Math.round(shotsPerSec * dmgPerShot * (1 + tier.extraSpread * 0.35)),
      spread: tier.spread,
      formationHalfWidth,
    };
  }

  /**
   * Set desired horizontal position for the player's squadron.
   * @param {object} state
   * @param {number} x Normalized sector X in [-0.78, 0.78]
   */
  function setPlayerTargetX(state, x) {
    state.targetX = Math.max(-0.78, Math.min(0.78, x));
  }

  /**
   * Set desired 2D position (X and vertical Z) for the player's squadron.
   * @param {object} state
   * @param {number} x Normalized sector X in [-0.78, 0.78]
   * @param {number} z Normalized sector Z in [PLAYER_MIN_Z, PLAYER_MAX_Z]
   */
  function setPlayerTarget(state, x, z) {
    state.targetX = Math.max(-0.78, Math.min(0.78, x));
    if (z !== undefined) {
      state.targetZ = Math.max(PLAYER_MIN_Z, Math.min(PLAYER_MAX_Z, z));
    }
  }

  /**
   * Trigger the active Orbital Barrage ability if off cooldown.
   * @param {object} state
   * @returns {boolean}
   */
  function triggerBarrage(state) {
    if (state.status !== "playing" || state.barrageCd > 0) {
      return false;
    }
    state.barrageCd = state.barrageMaxCd * state.mods.barrageCooldownMul;
    state.barrageActiveTimer = 1.3;
    state.barrageTickAccum = 0;
    pushEvent(state, { type: "barrage", x: 0, z: 0.45 });
    return true;
  }

  /**
   * Build or upgrade an Orbital Defense Platform on slot (0..3).
   * @param {object} state
   * @param {number} slotId
   * @param {"railgun" | "missile" | "stasis"} [towerType]
   * @returns {{ ok: boolean, reason?: string }}
   */
  function buildOrUpgradeTower(state, slotId, towerType) {
    const slot = state.towers[slotId];
    if (!slot) {
      return { ok: false, reason: "invalid_slot" };
    }
    if (!slot.type) {
      const spec = TOWER_TYPES[towerType];
      if (!spec) {
        return { ok: false, reason: "invalid_type" };
      }
      if (state.credits < spec.baseCost) {
        return { ok: false, reason: "insufficient_credits" };
      }
      state.credits -= spec.baseCost;
      slot.type = spec.id;
      slot.level = 1;
      slot.cooldown = 0.2;
      pushEvent(state, { type: "tower_build", x: slot.x, z: slot.z, text: spec.name });
      return { ok: true };
    }
    const spec = TOWER_TYPES[slot.type];
    if (slot.level >= 3) {
      return { ok: false, reason: "max_level" };
    }
    const cost = spec.upgradeCosts[slot.level - 1];
    if (state.credits < cost) {
      return { ok: false, reason: "insufficient_credits" };
    }
    state.credits -= cost;
    slot.level += 1;
    pushEvent(state, { type: "tower_build", x: slot.x, z: slot.z, text: `${spec.name} Mk.${slot.level}` });
    return { ok: true };
  }

  /**
   * Select one of the pending between-wave perk choices and begin the next sector wave.
   * @param {object} state
   * @param {string} perkId
   * @returns {boolean}
   */
  function choosePerk(state, perkId) {
    if (state.status !== "upgrade") {
      return false;
    }
    const perk = state.pendingUpgradeChoices.find((p) => p.id === perkId);
    if (!perk) {
      return false;
    }
    perk.apply(state);
    state.perksTaken.push(perk.id);
    startWave(state, state.wave + 1);
    return true;
  }

  /**
   * Continue a won campaign into Endless Sector mode.
   * @param {object} state
   */
  function continueEndless(state) {
    if (state.status !== "victory") {
      return false;
    }
    state.mode = "endless";
    openUpgradeDraft(state);
    return true;
  }

  function openUpgradeDraft(state) {
    state.status = "upgrade";
    const pool = PERK_POOL.slice();
    const picks = [];
    while (picks.length < 3 && pool.length > 0) {
      const idx = Math.floor(state.rng() * pool.length);
      picks.push(pool.splice(idx, 1)[0]);
    }
    state.pendingUpgradeChoices = picks;
    pushEvent(state, { type: "wave_clear", wave: state.wave });
  }

  function damageEnemy(state, enemy, dmg, opts) {
    const o = opts || {};
    enemy.hp -= dmg;
    enemy.hitFlash = 0.08;
    if (o.slow && o.slow > 0) {
      enemy.slowFactor = Math.min(enemy.slowFactor, 1 - o.slow);
      enemy.slowTimer = Math.max(enemy.slowTimer, o.slowDuration || 2.0);
    }
    if (enemy.hp <= 0 && !enemy.dead) {
      enemy.dead = true;
      state.kills += 1;
      const gain = Math.max(1, Math.round(enemy.credits * state.mods.creditsMul));
      state.credits += gain;

      // Plentiful field drops: Battleships, Bosses, and occasional Cruisers drop Weapon/Squad crates!
      if (enemy.kind === "boss") {
        spawnPickup(state, enemy.x - 0.08, enemy.z, "weapon");
        spawnPickup(state, enemy.x + 0.08, enemy.z, "squad");
      } else if (enemy.kind === "battleship") {
        spawnPickup(state, enemy.x, enemy.z, state.rng() < 0.65 ? "weapon" : "fire_rate");
      } else if (enemy.kind === "cruiser" && state.rng() < 0.28) {
        spawnPickup(state, enemy.x, enemy.z, state.rng() < 0.5 ? "fire_rate" : "squad");
      }

      pushEvent(state, {
        type: enemy.kind === "boss" ? "boss_kill" : "kill",
        x: enemy.x,
        z: enemy.z,
        kind: enemy.kind,
        value: gain,
      });
    }
  }

  function applyGate(state, gate) {
    state.gatesCollected += 1;
    let delta = 0;
    let label = "";
    if (gate.op === "mul") {
      delta = addSquad(state, state.squadCount * (gate.value - 1));
      label = `×${gate.value}!`;
    } else {
      delta = addSquad(state, gate.value);
      label = gate.value >= 0 ? `+${gate.value}` : `${gate.value}`;
    }
    pushEvent(state, {
      type: "gate",
      x: gate.x,
      z: state.playerZ,
      text: label,
      positive: gate.op === "mul" || gate.value >= 0,
      delta,
    });
  }

  function popPod(state, pod) {
    pod.dead = true;
    state.podsPopped += 1;
    let text = pod.label;
    if (pod.rewardKind === "squad") {
      addSquad(state, pod.rewardValue);
      text = `+${pod.rewardValue} SHIPS!`;
    } else if (pod.rewardKind === "weapon") {
      text = upgradeWeapon(state);
    } else if (pod.rewardKind === "credits") {
      state.credits += pod.rewardValue;
      text = `+${pod.rewardValue} CR!`;
    } else if (pod.rewardKind === "emp") {
      text = "EMP NOVA!";
      for (const e of state.enemies) {
        if (!e.dead && Math.abs(e.z - pod.z) < 0.34) {
          damageEnemy(state, e, pod.rewardValue, { slow: 0.45, slowDuration: 2.4 });
        }
      }
      pushEvent(state, { type: "explosion", x: 0.22, z: pod.z, radius: 0.34 });
    }
    pushEvent(state, {
      type: "pod_pop",
      x: pod.x,
      z: pod.z,
      text,
    });
  }

  function collectPickup(state, pk) {
    pk.dead = true;
    state.pickupsCollected += 1;
    let text = pk.label;
    if (pk.kind === "weapon") {
      text = upgradeWeapon(state);
    } else if (pk.kind === "fire_rate") {
      state.mods.fireRateMul *= 1.12;
      text = "FIRE RATE +12%!";
    } else if (pk.kind === "squad") {
      addSquad(state, 5);
      text = "+5 WINGMEN!";
    }
    pushEvent(state, {
      type: "pod_pop",
      x: pk.x,
      z: state.playerZ,
      text,
    });
  }

  /**
   * Advance the simulation by dt seconds.
   * @param {object} state
   * @param {number} dt Delta time in seconds (clamped internally to <= 0.05s)
   */
  function step(state, dt) {
    if (state.status !== "playing") {
      return;
    }
    const clampedDt = Math.min(0.05, Math.max(0, dt));
    if (clampedDt === 0) {
      return;
    }

    state.time += clampedDt;
    state.waveTime += clampedDt;

    // 1. Smoothly move & bank starfighter squadron in full 2D (X and Z).
    const prevX = state.playerX;
    const dx = state.targetX - state.playerX;
    const dz = state.targetZ - state.playerZ;
    state.playerX += dx * Math.min(1, clampedDt * 18);
    state.playerZ += dz * Math.min(1, clampedDt * 18);
    state.playerVx = (state.playerX - prevX) / clampedDt;

    // 2. Spawn queued alien ships.
    while (state.spawnQueue.length > 0 && state.spawnQueue[0].time <= state.waveTime) {
      const item = state.spawnQueue.shift();
      spawnEnemy(state, item.kind);
    }

    // 3. Spawn left-lane Warp Gates.
    state.gateTimer -= clampedDt;
    if (state.gateTimer <= 0 && state.spawnQueue.length > 0) {
      state.gateTimer = state.waveConfig.gateInterval;
      spawnGate(state, 0.02);
    }

    // 4. Squadron auto-fire (scales visibly with fleet size + weapon tier!).
    const stats = getSquadStats(state);
    state.fireAccum += clampedDt * stats.shotsPerSec;
    let shotsFired = 0;
    const maxShotsThisTick = 12;
    while (state.fireAccum >= 1 && shotsFired < maxShotsThisTick) {
      state.fireAccum -= 1;
      shotsFired += 1;
      const spreadOffset = (state.rng() - 0.5) * stats.formationHalfWidth * 1.9;
      const rowOffset = (state.rng() - 0.5) * 0.05;
      const baseX = Math.max(-0.92, Math.min(0.92, state.playerX + spreadOffset));
      const baseZ = state.playerZ - 0.03 + rowOffset;

      const emitShot = (vxExtra) => {
        state.projectiles.push({
          id: state.nextId++,
          from: "squad",
          kind: stats.style,
          x: baseX,
          z: baseZ,
          vx: (state.rng() - 0.5) * stats.spread + vxExtra,
          vz: -1.58,
          dmg: stats.dmgPerShot,
          pierceLeft: state.mods.pierce + stats.bonusPierce,
          hitIds: new Set(),
          slow: state.mods.frostSlow,
          splash: stats.bonusSplash,
        });
      };

      emitShot(0);
      if (stats.extraSpread > 0 && shotsFired % 3 === 0) {
        emitShot(-0.22);
        emitShot(0.22);
      }
    }
    if (shotsFired > 0) {
      pushEvent(state, { type: "shoot", x: state.playerX, z: state.playerZ });
    }

    // 5. Active Orbital Barrage ticking.
    if (state.barrageCd > 0) {
      state.barrageCd = Math.max(0, state.barrageCd - clampedDt);
    }
    if (state.barrageActiveTimer > 0) {
      state.barrageActiveTimer = Math.max(0, state.barrageActiveTimer - clampedDt);
      state.barrageTickAccum += clampedDt * 28;
      while (state.barrageTickAccum >= 1) {
        state.barrageTickAccum -= 1;
        const bx = -0.45 + state.rng() * 1.25;
        const bz = 0.14 + state.rng() * 0.62;
        const dmg = (36 + state.wave * 14) * state.mods.barrageDamageMul;
        for (const e of state.enemies) {
          if (!e.dead && Math.hypot(e.x - bx, e.z - bz) < 0.16) {
            damageEnemy(state, e, dmg);
          }
        }
        if (state.barrier && Math.hypot(state.barrier.x - bx, state.barrier.z - bz) < 0.16) {
          state.barrier.hp -= dmg * 0.65 * state.mods.barrierMul;
          state.barrier.hitFlash = 0.1;
        }
        pushEvent(state, { type: "explosion", x: bx, z: bz, radius: 0.09 });
      }
    }

    // 6. Orbital Defense Platforms targeting & firing.
    for (const tower of state.towers) {
      tower.recoil = Math.max(0, tower.recoil - clampedDt * 5);
      if (!tower.type) {
        continue;
      }
      const spec = TOWER_TYPES[tower.type];
      const lvlIdx = tower.level - 1;
      tower.cooldown -= clampedDt;
      if (tower.cooldown > 0) {
        continue;
      }

      let target = null;
      let bestScore = -Infinity;
      for (const e of state.enemies) {
        if (e.dead) {
          continue;
        }
        const dist = Math.hypot(e.x - tower.x, e.z - tower.z);
        if (dist > spec.range + 0.65) {
          continue;
        }
        const score = tower.type === "railgun"
          ? e.z * 2 + (e.kind === "boss" ? 3.5 : 0) + (e.kind === "battleship" ? 2 : 0) + (e.kind === "cruiser" ? 1 : 0)
          : e.z * 2 - (tower.type === "stasis" && e.slowTimer > 0.6 ? 1.2 : 0);
        if (score > bestScore) {
          bestScore = score;
          target = e;
        }
      }

      if (target) {
        tower.cooldown = 1 / spec.fireRate[lvlIdx];
        tower.recoil = 1;
        const dxT = target.x - tower.x;
        const dzT = target.z - tower.z;
        const len = Math.hypot(dxT, dzT) || 1;
        tower.angle = Math.atan2(dzT, dxT);

        if (tower.type === "stasis") {
          const splashR = spec.splash[lvlIdx];
          for (const other of state.enemies) {
            if (!other.dead && Math.hypot(other.x - target.x, other.z - target.z) <= splashR) {
              damageEnemy(state, other, spec.damage[lvlIdx], {
                slow: spec.slow[lvlIdx],
                slowDuration: 2.6,
              });
            }
          }
          pushEvent(state, {
            type: "stasis_beam",
            x1: tower.x,
            z1: tower.z,
            x2: target.x,
            z2: target.z,
          });
        } else {
          const speed = tower.type === "missile" ? 1.05 : 1.78;
          state.projectiles.push({
            id: state.nextId++,
            from: "tower",
            kind: tower.type,
            x: tower.x,
            z: tower.z,
            vx: (dxT / len) * speed,
            vz: (dzT / len) * speed,
            dmg: spec.damage[lvlIdx],
            pierceLeft: spec.pierce ? spec.pierce[lvlIdx] : 0,
            hitIds: new Set(),
            slow: 0,
            splash: spec.splash ? spec.splash[lvlIdx] : 0,
          });
        }
      }
    }

    // 7. Update projectiles & collisions.
    for (const p of state.projectiles) {
      p.x += p.vx * clampedDt;
      p.z += p.vz * clampedDt;
      if (p.z < -0.05 || p.z > 1.05 || p.x < -1.15 || p.x > 1.15) {
        p.dead = true;
        continue;
      }

      // 7a. Left-lane Warp Gate charging.
      if (p.from === "squad" && p.x >= LANES.LEFT_MIN && p.x <= LANES.LEFT_MAX) {
        for (const g of state.gates) {
          if (g.dead) {
            continue;
          }
          if (Math.abs(p.z - g.z) < 0.038 && Math.abs(p.x - g.x) < 0.17) {
            g.hitFlash = 0.08;
            if (g.op === "add") {
              g.chargeAccum += p.dmg * state.mods.gateChargeMul;
              if (g.chargeAccum >= g.chargeThreshold) {
                g.chargeAccum -= g.chargeThreshold;
                g.value += 1;
                pushEvent(state, { type: "gate_charge", x: g.x, z: g.z, value: g.value });
              }
            }
            p.dead = true;
            break;
          }
        }
        if (p.dead) {
          continue;
        }
      }

      // 7b. Right-lane Shield Barrier & Cargo Pods.
      if (p.x >= LANES.RIGHT_MIN - 0.04 && p.x <= LANES.RIGHT_MAX + 0.04) {
        if (state.barrier && Math.abs(p.z - state.barrier.z) < 0.048) {
          state.barrier.hp -= p.dmg * state.mods.barrierMul;
          state.barrier.hitFlash = 0.08;
          p.dead = true;
          pushEvent(state, { type: "hit", x: p.x, z: state.barrier.z });
          continue;
        }
        if (!state.barrier) {
          for (const pod of state.pods) {
            if (pod.dead) {
              continue;
            }
            if (Math.abs(p.z - pod.z) < 0.05 && Math.abs(p.x - pod.x) < 0.16) {
              pod.hp -= p.dmg * state.mods.barrierMul;
              pod.hitFlash = 0.08;
              p.dead = true;
              if (pod.hp <= 0) {
                popPod(state, pod);
              }
              break;
            }
          }
          if (p.dead) {
            continue;
          }
        }
      }

      // 7c. Center-lane alien ships.
      for (const e of state.enemies) {
        if (e.dead || p.hitIds.has(e.id)) {
          continue;
        }
        const hitDist = e.radius + 0.028;
        if (Math.hypot(p.x - e.x, p.z - e.z) <= hitDist) {
          p.hitIds.add(e.id);
          if (p.splash > 0) {
            for (const other of state.enemies) {
              if (!other.dead && Math.hypot(other.x - e.x, other.z - e.z) <= p.splash) {
                damageEnemy(state, other, p.dmg, { slow: p.slow, slowDuration: 2.4 });
              }
            }
            pushEvent(state, {
              type: "explosion",
              x: e.x,
              z: e.z,
              radius: p.splash,
            });
            p.dead = true;
            break;
          } else {
            damageEnemy(state, e, p.dmg, { slow: p.slow });
            if (p.from === "squad" && state.mods.ricochetChance > 0 && state.rng() < state.mods.ricochetChance) {
              let nearest = null;
              let bestD = 0.24;
              for (const other of state.enemies) {
                if (!other.dead && other.id !== e.id) {
                  const d = Math.hypot(other.x - e.x, other.z - e.z);
                  if (d < bestD) {
                    bestD = d;
                    nearest = other;
                  }
                }
              }
              if (nearest) {
                damageEnemy(state, nearest, p.dmg * 0.7, { slow: p.slow });
              }
            }
            if (p.pierceLeft > 0) {
              p.pierceLeft -= 1;
            } else {
              p.dead = true;
              break;
            }
          }
        }
      }
    }

    // 8. Check right-lane Shield Barrier destruction -> release drifting cargo pods!
    if (state.barrier) {
      state.barrier.hitFlash = Math.max(0, state.barrier.hitFlash - clampedDt);
      if (state.barrier.hp <= 0) {
        state.barriersBroken += 1;
        state.credits += 30 + state.wave * 6;
        pushEvent(state, {
          type: "barrier_break",
          x: state.barrier.x,
          z: state.barrier.z,
          text: "SHIELD SHATTERED!",
        });
        state.barrier = null;
        for (const pod of state.pods) {
          pod.drifting = true;
        }
      }
    }

    // 9. Update Cargo Pods & Floating Pickups.
    for (const pod of state.pods) {
      pod.hitFlash = Math.max(0, pod.hitFlash - clampedDt);
      if (pod.drifting && !pod.dead) {
        pod.z += 0.13 * clampedDt;
        if (Math.abs(pod.z - state.playerZ) < 0.065 && Math.abs(state.playerX - pod.x) < 0.25) {
          popPod(state, pod);
        } else if (pod.z > 0.98) {
          pod.dead = true;
        }
      }
    }

    for (const pk of state.pickups) {
      if (pk.dead) {
        continue;
      }
      pk.z += 0.12 * clampedDt;
      if (Math.abs(pk.z - state.playerZ) < 0.068 && Math.abs(state.playerX - pk.x) < stats.formationHalfWidth + 0.09) {
        collectPickup(state, pk);
      } else if (pk.z > 0.98) {
        pk.dead = true;
      }
    }

    // 10. Update left-lane Warp Gates.
    for (const g of state.gates) {
      g.hitFlash = Math.max(0, g.hitFlash - clampedDt);
      g.z += 0.095 * clampedDt;
      if (!g.dead && Math.abs(g.z - state.playerZ) < 0.055) {
        if (Math.abs(state.playerX - g.x) < 0.26) {
          g.dead = true;
          applyGate(state, g);
        }
      }
      if (g.z > 0.98) {
        g.dead = true;
      }
    }

    // 11. Update enemy ships.
    for (const e of state.enemies) {
      if (e.dead) {
        continue;
      }
      e.hitFlash = Math.max(0, e.hitFlash - clampedDt);
      if (e.slowTimer > 0) {
        e.slowTimer -= clampedDt;
        if (e.slowTimer <= 0) {
          e.slowFactor = 1;
        }
      }

      if (e.kind === "boss") {
        // Boss cruises to combat altitude z~0.24, then strafes horizontally while slowly pressing down!
        if (e.z < 0.24) {
          e.z += e.speed * e.slowFactor * clampedDt;
        } else {
          e.z += 0.008 * e.slowFactor * clampedDt;
          e.x += e.strafeDir * e.strafeSpeed * e.slowFactor * clampedDt;
          if (e.x > 0.34) {
            e.x = 0.34;
            e.strafeDir = -1;
          } else if (e.x < -0.34) {
            e.x = -0.34;
            e.strafeDir = 1;
          }
        }
      } else {
        e.z += e.speed * e.slowFactor * clampedDt;
        if (e.kind === "fighter" || e.kind === "drone") {
          e.x += Math.sin(state.time * 4.0 + e.wobble) * 0.032 * clampedDt;
          e.x = Math.max(LANES.CENTER_MIN + 0.03, Math.min(LANES.CENTER_MAX - 0.03, e.x));
        }
      }

      // Enemy return fire! (Capped total active enemy shots so patterns stay dodgeable)
      if (e.fireInterval > 0 && e.z > 0.06 && e.z < state.playerZ - 0.10) {
        e.fireCd -= clampedDt * e.slowFactor;
        if (e.fireCd <= 0 && state.enemyProjectiles.length < 56) {
          e.fireCd = e.fireInterval;
          if (e.kind === "boss") {
            e.patternPhase = (e.patternPhase || 0) + 1;
            const pat = e.bossPattern || "fan";
            if (pat === "lance") {
              // Iron Starcrusher: rapid aimed twin plasma lances + heavy center orb
              const dxP = state.playerX - e.x;
              const dzP = Math.max(0.2, state.playerZ - e.z);
              const aimVx = Math.max(-0.26, Math.min(0.26, (dxP / dzP) * 0.34));
              for (const off of [-0.07, 0.07]) {
                state.enemyProjectiles.push({
                  id: state.nextId++,
                  x: e.x + off,
                  z: e.z + e.radius * 0.65,
                  vx: aimVx,
                  vz: 0.44,
                  dmg: 2,
                  hullDmg: 3,
                  radius: 0.022,
                  heavy: true,
                });
              }
              if (e.patternPhase % 2 === 0) {
                for (let k = -1; k <= 1; k++) {
                  state.enemyProjectiles.push({
                    id: state.nextId++,
                    x: e.x,
                    z: e.z + e.radius * 0.65,
                    vx: k * 0.16,
                    vz: 0.33,
                    dmg: 2,
                    hullDmg: 3,
                    radius: 0.022,
                    heavy: false,
                  });
                }
              }
            } else if (pat === "spiral") {
              // Solar Annihilator: rotating spiral plasma stream!
              const baseAng = Math.PI * 0.5 + Math.sin(e.patternPhase * 0.75) * 0.65;
              for (const spread of [-0.32, 0, 0.32]) {
                const ang = baseAng + spread;
                state.enemyProjectiles.push({
                  id: state.nextId++,
                  x: e.x,
                  z: e.z + e.radius * 0.55,
                  vx: Math.cos(ang) * 0.36,
                  vz: Math.max(0.18, Math.sin(ang) * 0.38),
                  dmg: 2,
                  hullDmg: 3,
                  radius: 0.021,
                  heavy: spread === 0,
                });
              }
            } else if (pat === "overlord") {
              // Overlord Dreadnought: alternates 7-way fan sweep and aimed heavy lances!
              if (e.patternPhase % 2 === 1) {
                for (let k = -3; k <= 3; k++) {
                  state.enemyProjectiles.push({
                    id: state.nextId++,
                    x: e.x + k * 0.024,
                    z: e.z + e.radius * 0.6,
                    vx: k * 0.11,
                    vz: 0.35,
                    dmg: 2,
                    hullDmg: 4,
                    radius: 0.023,
                    heavy: Math.abs(k) <= 1,
                  });
                }
              } else {
                const dxP = state.playerX - e.x;
                const dzP = Math.max(0.2, state.playerZ - e.z);
                const aimVx = Math.max(-0.28, Math.min(0.28, (dxP / dzP) * 0.36));
                for (const off of [-0.09, 0, 0.09]) {
                  state.enemyProjectiles.push({
                    id: state.nextId++,
                    x: e.x + off,
                    z: e.z + e.radius * 0.65,
                    vx: aimVx,
                    vz: 0.46,
                    dmg: 2,
                    hullDmg: 4,
                    radius: 0.024,
                    heavy: true,
                  });
                }
              }
            } else {
              // Crimson Mothership: 5-way fan salvo
              for (let k = -2; k <= 2; k++) {
                state.enemyProjectiles.push({
                  id: state.nextId++,
                  x: e.x + k * 0.03,
                  z: e.z + e.radius * 0.6,
                  vx: k * 0.14,
                  vz: 0.34,
                  dmg: 2,
                  hullDmg: 4,
                  radius: 0.023,
                  heavy: true,
                });
              }
            }
          } else if (e.kind === "battleship") {
            // 3-way orange heavy plasma spread
            for (let k = -1; k <= 1; k++) {
              state.enemyProjectiles.push({
                id: state.nextId++,
                x: e.x + k * 0.025,
                z: e.z + e.radius * 0.55,
                vx: k * 0.12,
                vz: 0.36,
                dmg: 2,
                hullDmg: 3,
                radius: 0.021,
                heavy: true,
              });
            }
          } else if (e.kind === "cruiser") {
            // Twin plasma bolts
            for (const off of [-0.03, 0.03]) {
              state.enemyProjectiles.push({
                id: state.nextId++,
                x: e.x + off,
                z: e.z + e.radius * 0.5,
                vx: 0,
                vz: 0.38,
                dmg: 1,
                hullDmg: 2,
                radius: 0.018,
                heavy: false,
              });
            }
          } else {
            // Aimed/angled single crimson bolt from fighter or interceptor
            const dxP = state.playerX - e.x;
            const dzP = Math.max(0.2, state.playerZ - e.z);
            const aimVx = Math.max(-0.18, Math.min(0.18, (dxP / dzP) * 0.22));
            state.enemyProjectiles.push({
              id: state.nextId++,
              x: e.x,
              z: e.z + e.radius * 0.5,
              vx: aimVx,
              vz: 0.42,
              dmg: 1,
              hullDmg: 2,
              radius: 0.016,
              heavy: false,
            });
          }
        }
      }

      const squadHalfWidth = stats.formationHalfWidth;
      if (Math.abs(e.z - state.playerZ) < e.radius + 0.04 && Math.abs(e.x - state.playerX) < squadHalfWidth + e.radius) {
        addSquad(state, -e.squadDmg);
        pushEvent(state, {
          type: "player_hit",
          x: state.playerX,
          z: state.playerZ,
          text: `-${e.squadDmg}`,
        });
        if (e.kind === "boss" || e.kind === "battleship") {
          e.z -= 0.075;
        } else {
          e.dead = true;
        }
        continue;
      }

      if (e.z >= DEFENSE_LINE_Z) {
        state.hullHp = Math.max(0, state.hullHp - e.hullDmg);
        e.dead = true;
        pushEvent(state, {
          type: "hull_hit",
          x: e.x,
          z: DEFENSE_LINE_Z,
          text: `-${e.hullDmg} HULL`,
        });
      }
    }

    // 11b. Update enemy projectiles & check hits against player fleet and defense line.
    const fleetHalfW = stats.formationHalfWidth;
    for (const ep of state.enemyProjectiles) {
      ep.x += ep.vx * clampedDt;
      ep.z += ep.vz * clampedDt;
      if (ep.z > 1.02 || ep.x < -1.05 || ep.x > 1.05) {
        ep.dead = true;
        continue;
      }

      // Hit against player starfighter formation!
      if (Math.abs(ep.z - state.playerZ) < 0.045 + ep.radius && Math.abs(ep.x - state.playerX) < fleetHalfW * 0.92 + ep.radius) {
        ep.dead = true;
        addSquad(state, -ep.dmg);
        state.hullHp = Math.max(0, state.hullHp - ep.hullDmg);
        pushEvent(state, {
          type: "player_hit",
          x: ep.x,
          z: state.playerZ,
          text: `-${ep.dmg}`,
        });
        continue;
      }
    }

    // 12. Prune dead entities.
    state.enemies = state.enemies.filter((e) => !e.dead);
    state.projectiles = state.projectiles.filter((p) => !p.dead);
    state.enemyProjectiles = state.enemyProjectiles.filter((ep) => !ep.dead);
    state.gates = state.gates.filter((g) => !g.dead);
    state.pods = state.pods.filter((pod) => !pod.dead);
    state.pickups = state.pickups.filter((pk) => !pk.dead);

    // 13. Check defeat conditions.
    if (state.hullHp <= 0 || state.squadCount <= 0) {
      state.status = "defeat";
      pushEvent(state, { type: "defeat" });
      return;
    }

    // 14. Check wave clear!
    if (state.spawnQueue.length === 0 && state.enemies.length === 0) {
      state.credits += 40 + state.wave * 10;
      if (state.mode === "campaign" && state.wave >= CAMPAIGN_WAVES) {
        state.status = "victory";
        pushEvent(state, { type: "victory" });
      } else {
        openUpgradeDraft(state);
      }
    }
  }

  /**
   * Return the deepest enemy penetration depth in [0, 1] (0 = none/top, 1 = defense line).
   * Used to dynamically accelerate the hard rock soundtrack tempo as enemies close in!
   * @param {object} state
   * @returns {number}
   */
  function getMaxEnemyDepth(state) {
    let maxZ = 0;
    for (const e of state.enemies) {
      if (!e.dead && e.z > maxZ) {
        maxZ = e.z;
      }
    }
    return Math.max(0, Math.min(1, maxZ / DEFENSE_LINE_Z));
  }

  return {
    LANES,
    PLAYER_Z,
    PLAYER_MIN_Z,
    PLAYER_MAX_Z,
    DEFENSE_LINE_Z,
    BARRIER_Z,
    MAX_SQUAD,
    CAMPAIGN_WAVES,
    BOSS_ARCHETYPES,
    TOWER_TYPES,
    TOWER_SLOTS,
    PERK_POOL,
    WEAPON_TIERS,
    createState,
    getWaveConfig,
    getSquadStats,
    getMaxEnemyDepth,
    setPlayerTargetX,
    setPlayerTarget,
    triggerBarrage,
    buildOrUpgradeTower,
    choosePerk,
    continueEndless,
    startWave,
    step,
  };
});
