// SPDX-License-Identifier: Apache-2.0
// Console-style vertically-scrolling space shoot-'em-up Canvas renderer & HUD for Starline Bastion.

(function () {
  "use strict";

  const Sim = window.StarSim;
  const Audio = window.StarAudio;
  const Sprites = window.StarSprites;

  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");

  // HUD elements
  const elWaveVal = document.getElementById("hud-wave-val");
  const elSquadVal = document.getElementById("hud-squad-val");
  const elGoldVal = document.getElementById("hud-gold-val");
  const elHpFill = document.getElementById("hud-hp-fill");
  const elHpVal = document.getElementById("hud-hp-val");
  const elWaveFill = document.getElementById("wave-progress-fill");
  const elWaveBanner = document.getElementById("wave-banner-text");
  const elBossWrap = document.getElementById("boss-bar-wrap");
  const elBossName = document.getElementById("boss-name");
  const elBossHpText = document.getElementById("boss-hp-text");
  const elBossFill = document.getElementById("boss-bar-fill");
  const elWeaponName = document.getElementById("weapon-name");
  const elWeaponDps = document.getElementById("weapon-dps");
  const elBarrageBtn = document.getElementById("btn-barrage");
  const elBarrageCd = document.getElementById("barrage-cd");
  const elTowerBadge = document.getElementById("tower-badge");
  const elTowerDrawer = document.getElementById("tower-drawer");
  const elTowerSlotsList = document.getElementById("tower-slots-list");

  const overlayStart = document.getElementById("overlay-start");
  const overlayUpgrade = document.getElementById("overlay-upgrade");
  const overlayPause = document.getElementById("overlay-pause");
  const overlayEnd = document.getElementById("overlay-end");
  const elUpgradeCards = document.getElementById("upgrade-cards");
  const elUpgradeGoldVal = document.getElementById("upgrade-gold-val");
  const elHighscoreLine = document.getElementById("highscore-line");

  const btnSpeed = document.getElementById("btn-speed");
  const btnPause = document.getElementById("btn-pause");
  const btnMute = document.getElementById("btn-mute");

  const INK = "#0b0f1a";

  let state = Sim.createState({ mode: "campaign" });
  let running = false;
  let paused = false;
  let gameSpeed = 1;
  let selectedSlotId = null;
  let width = 560;
  let height = 900;
  let dpr = 1;
  let lastFrameTs = 0;

  // Parallax stars & drifting cosmic backdrop
  const stars = [];
  for (let i = 0; i < 110; i++) {
    const layer = i < 55 ? 0 : i < 90 ? 1 : 2;
    stars.push({
      x: Math.random(),
      y: Math.random(),
      layer,
      size: layer === 0 ? 1.3 : layer === 1 ? 2.1 : 2.8,
      speed: layer === 0 ? 34 : layer === 1 ? 85 : 175,
      color: layer === 2 ? "#b8f2ff" : layer === 1 ? "#dbeafe" : "#6b7ea8",
    });
  }

  // Visual effects
  const particles = [];
  const floatTexts = [];
  const stasisBeams = [];
  const shockwaves = [];
  let shakeTime = 0;
  let shakeMag = 0;
  let bannerTimer = 0;
  let scrollDist = 0;

  // Input state (full 2D arcade shmup movement!)
  const keys = { left: false, right: false, up: false, down: false };
  let pointerDown = false;

  /**
   * Project normalized sector coordinates (x in [-1, 1], z in [0, 1]) to full-width
   * top-down arcade shmup canvas pixels.
   */
  function project(x, z) {
    const marginX = width * 0.055;
    const playHalfW = width * 0.5 - marginX;
    const topY = height * 0.065;
    const bottomY = height * 0.94;
    const px = width * 0.5 + x * playHalfW;
    const py = topY + (bottomY - topY) * z;
    return { x: px, y: py, scale: width / 520, halfW: playHalfW };
  }

  function screenToSector(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    const p = project(0, Sim.PLAYER_Z);
    const topY = height * 0.065;
    const bottomY = height * 0.94;
    return {
      x: (localX - width * 0.5) / p.halfW,
      z: (localY - topY) / (bottomY - topY),
    };
  }

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    width = Math.max(320, Math.floor(rect.width));
    height = Math.max(540, Math.floor(rect.height));
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function addShake(duration, mag) {
    shakeTime = Math.max(shakeTime, duration);
    shakeMag = Math.max(shakeMag, mag);
  }

  function spawnParticles(x, z, color, count, speed) {
    if (particles.length > 280) {
      return;
    }
    const p = project(x, z);
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.3 + Math.random() * 0.95) * (speed || 135);
      particles.push({
        x: p.x,
        y: p.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: (2.2 + Math.random() * 3.8) * p.scale,
        color,
        life: 0.22 + Math.random() * 0.28,
        maxLife: 0.5,
      });
    }
  }

  function spawnShockwave(x, z, color, maxR) {
    const p = project(x, z);
    shockwaves.push({ x: p.x, y: p.y, r: 6, maxR: (maxR || 55) * p.scale, color, life: 0.28, maxLife: 0.28 });
  }

  function addFloatText(x, z, text, color, big) {
    const p = project(x, z);
    floatTexts.push({
      x: p.x,
      y: p.y - 12 * p.scale,
      text,
      color: color || "#ffffff",
      big: !!big,
      life: big ? 1.15 : 0.75,
      maxLife: big ? 1.15 : 0.75,
    });
  }

  function showBanner(msg) {
    elWaveBanner.textContent = msg;
    elWaveBanner.classList.add("show");
    bannerTimer = 2.4;
  }

  function consumeSimEvents() {
    while (state.events.length > 0) {
      const ev = state.events.shift();
      switch (ev.type) {
        case "shoot":
          Audio.play("shoot");
          break;
        case "hit":
          Audio.play("hit");
          spawnParticles(ev.x, ev.z, "#60d8ff", 3, 95);
          break;
        case "kill":
          Audio.play("kill");
          spawnParticles(ev.x, ev.z, ev.kind === "drone" ? "#7ae582" : "#ff6b35", 6, 130);
          if (ev.kind === "battleship" || ev.kind === "cruiser") {
            spawnShockwave(ev.x, ev.z, "#ff9f1c", ev.kind === "battleship" ? 58 : 34);
            addShake(0.12, 4);
          }
          break;
        case "boss_kill":
          Audio.play("barrier_break");
          addShake(0.45, 11);
          spawnParticles(ev.x, ev.z, "#ffbe0b", 36, 230);
          spawnShockwave(ev.x, ev.z, "#ff595e", 115);
          addFloatText(ev.x, ev.z, `DREADNOUGHT DESTROYED! +${ev.value}🪙`, "#ffd166", true);
          break;
        case "gate":
          Audio.play(ev.positive ? "gate_good" : "gate_bad");
          spawnParticles(ev.x, ev.z, ev.positive ? "#38bdf8" : "#ff4d6d", 10, 120);
          addFloatText(ev.x, ev.z, ev.text, ev.positive ? "#72e6ff" : "#ff6b6b", true);
          break;
        case "gate_charge":
          spawnParticles(ev.x, ev.z, "#72e6ff", 4, 75);
          break;
        case "barrier_break":
          Audio.play("barrier_break");
          addShake(0.3, 8);
          spawnParticles(ev.x, ev.z, "#38bdf8", 24, 180);
          spawnShockwave(ev.x, ev.z, "#38bdf8", 75);
          addFloatText(ev.x, ev.z, ev.text, "#72e6ff", true);
          break;
        case "pod_pop":
          Audio.play("pod_pop");
          addShake(0.14, 4);
          spawnParticles(ev.x, ev.z, "#ffd166", 16, 145);
          addFloatText(ev.x, ev.z, ev.text, "#ffe066", true);
          break;
        case "explosion":
          Audio.play("explosion");
          spawnParticles(ev.x, ev.z, "#ff7b00", 12, 145);
          spawnShockwave(ev.x, ev.z, "#ff9f1c", 42);
          break;
        case "stasis_beam":
          stasisBeams.push({
            x1: ev.x1,
            z1: ev.z1,
            x2: ev.x2,
            z2: ev.z2,
            life: 0.24,
            maxLife: 0.24,
          });
          spawnParticles(ev.x2, ev.z2, "#6ce5ff", 8, 100);
          break;
        case "player_hit":
          Audio.play("player_hit");
          addShake(0.18, 5);
          spawnParticles(ev.x, ev.z, "#38bdf8", 8, 110);
          addFloatText(ev.x, ev.z, ev.text, "#ff6b6b", false);
          break;
        case "hull_hit":
          Audio.play("player_hit");
          addShake(0.22, 6);
          addFloatText(ev.x, ev.z, ev.text, "#ff4d4d", true);
          break;
        case "boss_spawn":
          Audio.play("boss_spawn");
          addShake(0.4, 8);
          showBanner(`⚠ WARNING: ${ev.name}`);
          break;
        case "wave_start":
          Audio.setTrack(ev.wave - 1);
          Audio.setBossMode(false);
          showBanner(`SECTOR ${ev.wave} · ♪ ${Audio.getCurrentTrackName()}`);
          break;
        case "wave_clear":
          Audio.play("wave_clear");
          openUpgradeOverlay();
          break;
        case "tower_build":
          Audio.play("tower_build");
          addFloatText(ev.x, ev.z, ev.text, "#90e0ef", false);
          break;
        case "victory":
          Audio.play("wave_clear");
          Audio.setBossMode(false);
          saveHighScore();
          openEndOverlay(true);
          break;
        case "defeat":
          Audio.play("barrier_break");
          Audio.setBossMode(false);
          saveHighScore();
          openEndOverlay(false);
          break;
        default:
          break;
      }
    }
  }

  function saveHighScore() {
    try {
      const prev = JSON.parse(localStorage.getItem("starline_bastion_best") || "{}");
      const best = {
        wave: Math.max(prev.wave || 0, state.wave),
        kills: Math.max(prev.kills || 0, state.kills),
      };
      localStorage.setItem("starline_bastion_best", JSON.stringify(best));
      renderHighScore();
    } catch (_) {
      // Ignore storage errors.
    }
  }

  function renderHighScore() {
    try {
      const best = JSON.parse(localStorage.getItem("starline_bastion_best") || "{}");
      if (best.wave) {
        elHighscoreLine.textContent = `Best Sortie: Sector ${best.wave} · ${best.kills} Ships Destroyed`;
      }
    } catch (_) {
      elHighscoreLine.textContent = "";
    }
  }

  function renderTowerDrawer() {
    elTowerSlotsList.innerHTML = "";
    for (const slot of state.towers) {
      const card = document.createElement("div");
      card.className = "tower-slot-card" + (selectedSlotId === slot.slotId ? " active-slot" : "");
      const title = document.createElement("div");
      title.className = "slot-title";
      const spec = slot.type ? Sim.TOWER_TYPES[slot.type] : null;
      title.innerHTML = `<span>${slot.label}</span><span>${spec ? `${spec.icon} Mk.${slot.level}` : "Empty"}</span>`;
      card.appendChild(title);

      const actions = document.createElement("div");
      actions.className = "slot-actions";

      if (!slot.type) {
        for (const tKey of ["railgun", "missile", "stasis"]) {
          const tSpec = Sim.TOWER_TYPES[tKey];
          const btn = document.createElement("button");
          btn.className = "mini-build-btn";
          btn.disabled = state.credits < tSpec.baseCost;
          btn.innerHTML = `<span>${tSpec.icon} ${tSpec.name}</span><span class="cost-tag">${tSpec.baseCost}🪙</span>`;
          btn.onclick = () => {
            if (Sim.buildOrUpgradeTower(state, slot.slotId, tKey).ok) {
              consumeSimEvents();
              renderTowerDrawer();
              updateHud();
            }
          };
          actions.appendChild(btn);
        }
      } else if (slot.level < 3) {
        const upCost = spec.upgradeCosts[slot.level - 1];
        const btn = document.createElement("button");
        btn.className = "mini-build-btn";
        btn.disabled = state.credits < upCost;
        btn.innerHTML = `<span>⬆ Upgrade Mk.${slot.level + 1}</span><span class="cost-tag">${upCost}🪙</span>`;
        btn.onclick = () => {
          if (Sim.buildOrUpgradeTower(state, slot.slotId).ok) {
            consumeSimEvents();
            renderTowerDrawer();
            updateHud();
          }
        };
        actions.appendChild(btn);
      } else {
        const maxed = document.createElement("div");
        maxed.className = "sub-stat";
        maxed.textContent = "MAX LEVEL";
        actions.appendChild(maxed);
      }

      card.appendChild(actions);
      elTowerSlotsList.appendChild(card);
    }
  }

  function openUpgradeOverlay() {
    elUpgradeCards.innerHTML = "";
    elUpgradeGoldVal.textContent = String(state.credits);
    for (const perk of state.pendingUpgradeChoices) {
      const btn = document.createElement("button");
      btn.className = "upgrade-card";
      btn.innerHTML = `
        <div class="upgrade-icon">${perk.icon}</div>
        <div class="upgrade-info">
          <h4>${perk.name}</h4>
          <p>${perk.desc}</p>
        </div>
        <span class="upgrade-tag">${perk.tag}</span>
      `;
      btn.onclick = () => {
        elTowerDrawer.classList.add("hidden");
        overlayUpgrade.classList.add("hidden");
        Sim.choosePerk(state, perk.id);
        consumeSimEvents();
        updateHud();
      };
      elUpgradeCards.appendChild(btn);
    }
    overlayUpgrade.classList.remove("hidden");
  }

  function openEndOverlay(victory) {
    document.getElementById("end-badge").textContent = victory ? "SECTOR SECURED" : "FLEET LOST";
    document.getElementById("end-title").textContent = victory
      ? "The Overlord Dreadnought Falls!"
      : "Defense Line Breached";
    document.getElementById("end-desc").textContent = victory
      ? "Your starfighter armada held the starline across all 10 sectors."
      : `Your squadron held out until Sector ${state.wave}.`;

    const statsEl = document.getElementById("end-stats");
    statsEl.innerHTML = `
      <div class="stat-box"><div class="k">Sector</div><div class="v">${state.wave}</div></div>
      <div class="stat-box"><div class="k">Ships Down</div><div class="v">${state.kills}</div></div>
      <div class="stat-box"><div class="k">Weapon Tier</div><div class="v">Mk.${state.weaponTier + 1}</div></div>
      <div class="stat-box"><div class="k">Pods Popped</div><div class="v">${state.podsPopped}</div></div>
    `;
    const btnEndless = document.getElementById("btn-continue-endless");
    btnEndless.classList.toggle("hidden", !victory);
    overlayEnd.classList.remove("hidden");
  }

  function updateHud() {
    elWaveVal.textContent = state.mode === "campaign"
      ? `${state.wave} / ${Sim.CAMPAIGN_WAVES}`
      : `${state.wave} ∞`;
    elSquadVal.textContent = String(state.squadCount);
    elGoldVal.textContent = String(state.credits);
    elUpgradeGoldVal.textContent = String(state.credits);

    const hpPct = Math.max(0, (state.hullHp / state.maxHullHp) * 100);
    elHpFill.style.width = `${hpPct}%`;
    elHpFill.style.background = hpPct > 45
      ? "linear-gradient(90deg, #22d3ee, #38bdf8)"
      : hpPct > 20
        ? "linear-gradient(90deg, #f59e0b, #fbbf24)"
        : "linear-gradient(90deg, #ef4444, #f87171)";
    elHpVal.textContent = String(state.hullHp);

    const totalW = state.waveConfig ? state.waveConfig.duration : 20;
    const progress = Math.min(100, (state.waveTime / totalW) * 100);
    elWaveFill.style.width = `${progress}%`;

    const boss = state.enemies.find((e) => e.kind === "boss");
    Audio.setBossMode(!!boss);
    Audio.setThreatLevel(Sim.getMaxEnemyDepth(state));
    if (boss) {
      elBossWrap.classList.remove("hidden");
      elBossName.textContent = state.waveConfig.bossName;
      elBossHpText.textContent = `${Math.ceil(boss.hp)} / ${Math.ceil(boss.maxHp)}`;
      elBossFill.style.width = `${Math.max(0, (boss.hp / boss.maxHp) * 100)}%`;
    } else {
      elBossWrap.classList.add("hidden");
    }

    const stats = Sim.getSquadStats(state);
    elWeaponName.textContent = stats.weaponName;
    elWeaponDps.textContent = `DPS: ${stats.dps}`;

    const maxCd = state.barrageMaxCd * state.mods.barrageCooldownMul;
    const cdRatio = maxCd > 0 ? Math.min(1, state.barrageCd / maxCd) : 0;
    elBarrageCd.style.transform = `scaleY(${cdRatio})`;
    elBarrageBtn.classList.toggle("on-cooldown", state.barrageCd > 0);

    const canAffordTower = state.towers.some((s) => {
      if (!s.type) {
        return state.credits >= 60;
      }
      if (s.level < 3) {
        return state.credits >= Sim.TOWER_TYPES[s.type].upgradeCosts[s.level - 1];
      }
      return false;
    });
    elTowerBadge.classList.toggle("hidden", !canAffordTower);
  }

  // ==================== CONSOLE-STYLE SPACE SHMUP RENDERING ====================

  function drawSpaceBackdrop(dt) {
    // Deep arcade space gradient
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, "#07091b");
    bg.addColorStop(0.5, "#0d1230");
    bg.addColorStop(1, "#070a1c");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // Slowly drifting console-style nebula clouds
    const nebY1 = ((scrollDist * 0.14) % (height + 360)) - 180;
    const neb1 = ctx.createRadialGradient(width * 0.25, nebY1, 10, width * 0.25, nebY1, 190);
    neb1.addColorStop(0, "rgba(139, 92, 246, 0.22)");
    neb1.addColorStop(0.55, "rgba(56, 189, 248, 0.08)");
    neb1.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = neb1;
    ctx.fillRect(0, 0, width, height);

    const nebY2 = ((scrollDist * 0.10 + height * 0.55) % (height + 400)) - 200;
    const neb2 = ctx.createRadialGradient(width * 0.78, nebY2, 12, width * 0.78, nebY2, 210);
    neb2.addColorStop(0, "rgba(236, 72, 153, 0.16)");
    neb2.addColorStop(0.5, "rgba(99, 102, 241, 0.07)");
    neb2.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = neb2;
    ctx.fillRect(0, 0, width, height);

    // Console-style ringed planet drifting slowly in deep space
    const planetY = ((scrollDist * 0.08 + 160) % (height + 320)) - 160;
    const planetX = width * 0.72;
    ctx.save();
    ctx.fillStyle = "#312e81";
    ctx.strokeStyle = "#4f46e5";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(planetX, planetY, 44, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Planet highlight band
    ctx.fillStyle = "rgba(129, 140, 248, 0.35)";
    ctx.beginPath();
    ctx.arc(planetX - 10, planetY - 8, 32, 0, Math.PI * 2);
    ctx.fill();
    // Planetary ring
    ctx.strokeStyle = "rgba(192, 132, 252, 0.45)";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.ellipse(planetX, planetY, 76, 15, -0.25, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // 3-layer scrolling parallax starfield
    for (const s of stars) {
      if (running && !paused) {
        s.y = (s.y + (s.speed * dt * gameSpeed) / height) % 1;
      }
      const sx = s.x * width;
      const sy = s.y * height;
      ctx.fillStyle = s.color;
      if (s.layer === 2) {
        ctx.fillRect(sx, sy, s.size * 0.7, s.size * 3.4);
      } else {
        ctx.fillRect(sx, sy, s.size, s.size);
      }
    }

    // Subtle tactical sector lane grid scrolling down
    const leftDiv = project(Sim.LANES.LEFT_MAX, 0.5).x;
    const rightDiv = project(Sim.LANES.RIGHT_MIN, 0.5).x;
    const gridOffset = (scrollDist * 1.4) % 48;

    ctx.strokeStyle = "rgba(56, 189, 248, 0.14)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 12]);
    ctx.lineDashOffset = -gridOffset;
    ctx.beginPath();
    ctx.moveTo(leftDiv, 0);
    ctx.lineTo(leftDiv, height);
    ctx.moveTo(rightDiv, 0);
    ctx.lineTo(rightDiv, height);
    ctx.stroke();
    ctx.setLineDash([]);

    // Scrolling metallic orbital station trench rails on left & right edges (16-bit Raiden/R-Type vibe!)
    const railW = Math.max(18, width * 0.048);
    drawStationRail(0, railW);
    drawStationRail(width - railW, railW);

    // Planetary defense shield line at bottom
    const dY = project(0, Sim.DEFENSE_LINE_Z).y;
    ctx.strokeStyle = "rgba(56, 189, 248, 0.65)";
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 8]);
    ctx.beginPath();
    ctx.moveTo(railW, dY);
    ctx.lineTo(width - railW, dY);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function drawStationRail(x, w) {
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(x, 0, w, height);
    ctx.strokeStyle = "#090d16";
    ctx.lineWidth = 2;
    ctx.strokeRect(x, 0, w, height);

    const segH = 56;
    const off = (scrollDist * 1.6) % segH;
    for (let y = -segH + off; y < height + segH; y += segH) {
      // Metallic girder plate
      ctx.fillStyle = "#334155";
      ctx.fillRect(x + 3, y + 4, w - 6, segH - 8);
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 3, y + 4, w - 6, segH - 8);

      // Blinking amber/cyan nav light
      ctx.fillStyle = Math.floor((y + scrollDist) / segH) % 2 === 0 ? "#38bdf8" : "#f59e0b";
      ctx.fillRect(x + w * 0.35, y + segH * 0.45, w * 0.3, 5);
    }
  }

  function drawTowers() {
    for (const slot of state.towers) {
      const p = project(slot.x, slot.z);
      const r = 21 * p.scale;

      // Armored octagonal orbital docking pad
      ctx.fillStyle = selectedSlotId === slot.slotId ? "#1d4ed8" : "#1e293b";
      ctx.strokeStyle = slot.type ? "#38bdf8" : "#facc15";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (!slot.type) {
        ctx.fillStyle = "#facc15";
        ctx.font = `900 ${Math.round(17 * p.scale)}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("+", p.x, p.y);
      } else {
        const kick = (slot.recoil || 0) * 4 * p.scale;
        const cx = p.x - Math.cos(slot.angle) * kick;
        const cy = p.y - Math.sin(slot.angle) * kick;
        const rot = slot.type === "stasis" ? 0 : slot.angle + Math.PI / 2;
        Sprites.drawSprite(ctx, slot.type, cx, cy, 2.7 * p.scale, {
          withShadow: true,
          angle: rot,
        });

        // Level pips
        ctx.fillStyle = "#facc15";
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.5;
        for (let i = 0; i < slot.level; i++) {
          ctx.beginPath();
          ctx.arc(p.x - (slot.level - 1) * 5 + i * 10, p.y + r * 0.72, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }
  }

  function drawGates() {
    for (const g of state.gates) {
      const p = project(g.x, g.z);
      const w = (Sim.LANES.LEFT_MAX - Sim.LANES.LEFT_MIN) * p.halfW * 0.88;
      const h = 28 * p.scale;
      const isPositive = g.op === "mul" || g.value > 0;
      const isFlash = g.hitFlash > 0;

      // Holographic warp barrier
      ctx.fillStyle = isFlash
        ? "rgba(255, 255, 255, 0.92)"
        : isPositive
          ? "rgba(14, 165, 233, 0.78)"
          : "rgba(239, 68, 68, 0.82)";
      ctx.strokeStyle = isPositive ? "#bae6fd" : "#fecaca";
      ctx.lineWidth = 2.4;
      roundRect(ctx, p.x - w / 2, p.y - h / 2, w, h, 6 * p.scale);
      ctx.fill();
      ctx.stroke();

      // Sci-fi pylon emitters on sides
      ctx.fillStyle = "#334155";
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.8;
      ctx.fillRect(p.x - w / 2 - 5, p.y - h / 2 - 2, 7, h + 4);
      ctx.strokeRect(p.x - w / 2 - 5, p.y - h / 2 - 2, 7, h + 4);
      ctx.fillRect(p.x + w / 2 - 2, p.y - h / 2 - 2, 7, h + 4);
      ctx.strokeRect(p.x + w / 2 - 2, p.y - h / 2 - 2, 7, h + 4);

      const label = g.op === "mul"
        ? `×${g.value}`
        : g.value >= 0 ? `+${g.value}` : `${g.value}`;
      ctx.font = `900 ${Math.max(13, Math.round(18 * p.scale))}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.strokeStyle = INK;
      ctx.lineWidth = 4;
      ctx.strokeText(label, p.x, p.y);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(label, p.x, p.y);
    }
  }

  function drawPodsAndBarrier() {
    // Drifting Sci-Fi Orbital Cargo Pods
    for (const pod of state.pods) {
      const p = project(pod.x, pod.z);
      const w = (Sim.LANES.RIGHT_MAX - Sim.LANES.RIGHT_MIN) * p.halfW * 0.78;
      const h = 34 * p.scale;

      // Armored hex-crate body
      const isWeapon = pod.rewardKind === "weapon";
      const isEmp = pod.rewardKind === "emp";
      ctx.fillStyle = pod.hitFlash > 0
        ? "#ffffff"
        : isWeapon
          ? "#d97706"
          : isEmp
            ? "#9333ea"
            : "#0284c7";
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.4;
      roundRect(ctx, p.x - w / 2, p.y - h / 2, w, h, 8 * p.scale);
      ctx.fill();
      ctx.stroke();

      // Metallic hazard trim
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 2;
      ctx.strokeRect(p.x - w * 0.42, p.y - h * 0.36, w * 0.84, h * 0.72);

      ctx.font = `900 ${Math.max(11, Math.round(14 * p.scale))}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.5;
      ctx.strokeText(pod.label, p.x, p.y);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(pod.label, p.x, p.y);
    }

    // Floating dropped Weapon Core & Wingman Crates in center lane
    for (const pk of state.pickups) {
      const p = project(pk.x, pk.z);
      const pulse = 1 + Math.sin(state.time * 12) * 0.1;
      const r = 16 * p.scale * pulse;
      ctx.fillStyle = pk.kind === "weapon" ? "rgba(250, 204, 21, 0.25)" : "rgba(56, 189, 248, 0.25)";
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 1.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = pk.kind === "weapon" ? "#f59e0b" : pk.kind === "fire_rate" ? "#ef4444" : "#0ea5e9";
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      roundRect(ctx, p.x - r * 1.25, p.y - r * 0.72, r * 2.5, r * 1.44, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.font = `900 ${Math.round(11 * p.scale)}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(pk.label, p.x, p.y);
    }

    // Heavy Energy Shield Barrier (e.g. "876" on Sector 5!)
    if (state.barrier) {
      const bc = state.barrier;
      const p = project(bc.x, bc.z);
      const w = (Sim.LANES.RIGHT_MAX - Sim.LANES.RIGHT_MIN) * p.halfW * 0.94;
      const h = 32 * p.scale;

      ctx.fillStyle = bc.hitFlash > 0 ? "#ffffff" : "rgba(56, 189, 248, 0.55)";
      ctx.strokeStyle = "#7dd3fc";
      ctx.lineWidth = 3;
      roundRect(ctx, p.x - w / 2, p.y - h / 2, w, h, 6 * p.scale);
      ctx.fill();
      ctx.stroke();

      // Steel emitter clamps
      ctx.fillStyle = "#334155";
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.fillRect(p.x - w / 2 - 4, p.y - h / 2 - 2, 10, h + 4);
      ctx.strokeRect(p.x - w / 2 - 4, p.y - h / 2 - 2, 10, h + 4);
      ctx.fillRect(p.x + w / 2 - 6, p.y - h / 2 - 2, 10, h + 4);
      ctx.strokeRect(p.x + w / 2 - 6, p.y - h / 2 - 2, 10, h + 4);

      ctx.font = `900 ${Math.round(20 * p.scale)}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.strokeStyle = INK;
      ctx.lineWidth = 4.5;
      const hpText = String(Math.max(1, Math.ceil(bc.hp)));
      ctx.strokeText(hpText, p.x, p.y);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(hpText, p.x, p.y);
    }
  }

  function drawEnemies() {
    const scaleByKind = {
      drone: 2.35,
      fighter: 2.65,
      interceptor: 2.65,
      cruiser: 2.95,
      battleship: 3.35,
      boss: 3.85,
    };

    for (const e of state.enemies) {
      const p = project(e.x, e.z);
      const pixScale = (scaleByKind[e.kind] || 2.6) * p.scale;
      const mode = e.hitFlash > 0 ? "flash" : e.slowTimer > 0 ? "slow" : "normal";
      const spriteName = e.kind === "boss" ? (e.bossType || "boss") : e.kind;

      Sprites.drawSprite(ctx, spriteName, p.x, p.y, pixScale, {
        mode,
        withShadow: true,
      });

      // Armored ship HP bar (shown whenever wounded on any non-drone ship!)
      if (e.hp < e.maxHp && e.kind !== "drone") {
        const r = e.radius * p.halfW * 1.15;
        const bw = Math.max(24, r * 1.9);
        ctx.fillStyle = "rgba(0, 0, 0, 0.82)";
        ctx.fillRect(p.x - bw / 2, p.y - r * 1.25, bw, 5);
        ctx.fillStyle = e.hp / e.maxHp > 0.4 ? "#facc15" : "#ef4444";
        ctx.fillRect(p.x - bw / 2, p.y - r * 1.25, bw * Math.max(0, e.hp / e.maxHp), 5);
      }
    }
  }

  function drawPlayerFleet() {
    const center = project(state.playerX, state.playerZ);
    const visualCount = Math.min(140, Math.max(1, state.squadCount));
    const hasAces = state.squadCount > 140;
    const vxNorm = Math.max(-1, Math.min(1, (state.playerVx || 0) * 0.65));
    const bank = vxNorm * 0.22;
    const rollScaleX = 1 - Math.abs(vxNorm) * 0.16;

    // Tight, dense vintage 16-bit V-wing starfighter armada!
    const cols = Math.min(12, Math.max(2, Math.ceil(Math.sqrt(visualCount * 1.75))));
    const rows = Math.ceil(visualCount / cols);
    const spacingX = Math.max(16, Math.min(28, 265 / cols)) * center.scale;
    const spacingY = Math.max(15, Math.min(23, 150 / Math.max(1, rows))) * center.scale;
    const pixScale = (visualCount > 75 ? 1.85 : 2.35) * center.scale;

    let drawn = 0;
    for (let r = 0; r < rows; r++) {
      const remaining = visualCount - drawn;
      const rowCols = Math.min(cols, remaining);
      for (let c = 0; c < rowCols; c++) {
        const idx = drawn++;
        const relCol = c - (rowCols - 1) * 0.5;
        const x = center.x + relCol * spacingX;
        const sweepY = Math.abs(relCol) * 2.5 * center.scale;
        const y = center.y + (r - (rows - 1) * 0.45) * spacingY + sweepY;
        const isAce = hasAces && r === 0;

        Sprites.drawSprite(ctx, isAce ? "player_ace" : "player", x, y, pixScale, {
          withShadow: true,
          angle: bank,
          scaleX: rollScaleX,
        });
      }
    }

    // Crisp fleet count badge below formation
    const badgeY = center.y + rows * spacingY * 0.55 + 22;
    ctx.fillStyle = "#0c4a6e";
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2.4;
    roundRect(ctx, center.x - 30, badgeY - 12, 60, 24, 11);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 14px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(state.squadCount), center.x, badgeY);
  }

  function drawEnemyProjectiles() {
    const pulse = 1 + Math.sin(state.time * 24) * 0.14;
    for (const ep of state.enemyProjectiles) {
      const p = project(ep.x, ep.z);
      const r = (ep.heavy ? 7.8 : 5.6) * p.scale * pulse;

      // Outer crimson/magenta glow halo
      ctx.fillStyle = ep.heavy ? "rgba(249, 115, 22, 0.36)" : "rgba(244, 63, 94, 0.36)";
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 1.75, 0, Math.PI * 2);
      ctx.fill();

      // Solid energy orb with dark ink outline
      ctx.fillStyle = ep.heavy ? "#fb923c" : "#fb7185";
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Hot white core
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 0.46, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawProjectiles() {
    for (const pr of state.projectiles) {
      const p = project(pr.x, pr.z);
      if (pr.kind === "missile") {
        ctx.fillStyle = "#f97316";
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4.8 * p.scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (pr.kind === "wave" || pr.kind === "omega") {
        ctx.strokeStyle = pr.kind === "omega" ? "#f472b6" : "#38bdf8";
        ctx.lineWidth = 3.5 * p.scale;
        ctx.beginPath();
        ctx.arc(p.x, p.y + 4, 8 * p.scale, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
      } else {
        let color = "#38bdf8";
        let w = 3.0;
        let len = 11;
        if (pr.kind === "plasma") { color = "#a3e635"; w = 3.8; }
        else if (pr.kind === "spread") { color = "#facc15"; w = 3.2; }
        else if (pr.kind === "auto") { color = "#fb923c"; w = 3.4; }
        else if (pr.kind === "ion") { color = "#22d3ee"; w = 3.6; len = 13; }
        else if (pr.kind === "rail" || pr.kind === "railgun") { color = "#c084fc"; w = 4.4; len = 17; }
        else if (pr.kind === "hyper") { color = "#f472b6"; w = 4.6; len = 18; }

        ctx.strokeStyle = color;
        ctx.lineWidth = w * p.scale;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - pr.vx * len * p.scale, p.y - pr.vz * len * p.scale);
        ctx.stroke();

        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.4 * p.scale;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - pr.vx * len * 0.65 * p.scale, p.y - pr.vz * len * 0.65 * p.scale);
        ctx.stroke();
      }
    }
  }

  function drawStasisBeams(dt) {
    for (let i = stasisBeams.length - 1; i >= 0; i--) {
      const b = stasisBeams[i];
      b.life -= dt;
      if (b.life <= 0) {
        stasisBeams.splice(i, 1);
        continue;
      }
      const p1 = project(b.x1, b.z1);
      const p2 = project(b.x2, b.z2);
      const alpha = b.life / b.maxLife;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 6 * alpha;
      drawJaggedLine(p1.x, p1.y, p2.x, p2.y);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2.2 * alpha;
      drawJaggedLine(p1.x, p1.y, p2.x, p2.y);
      ctx.restore();
    }
  }

  function drawJaggedLine(x1, y1, x2, y2) {
    const segs = 5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    for (let i = 1; i < segs; i++) {
      const t = i / segs;
      ctx.lineTo(
        x1 + (x2 - x1) * t + (Math.random() - 0.5) * 14,
        y1 + (y2 - y1) * t + (Math.random() - 0.5) * 14
      );
    }
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  function drawEffects(dt) {
    for (let i = shockwaves.length - 1; i >= 0; i--) {
      const sw = shockwaves[i];
      sw.life -= dt;
      if (sw.life <= 0) {
        shockwaves.splice(i, 1);
        continue;
      }
      const prog = 1 - sw.life / sw.maxLife;
      sw.r = 6 + (sw.maxR - 6) * prog;
      ctx.save();
      ctx.globalAlpha = (1 - prog) * 0.85;
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = 3.5 * (1 - prog);
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x - pt.size * 0.5, pt.y - pt.size * 0.5, pt.size, pt.size);
    }
    ctx.globalAlpha = 1;

    for (let i = floatTexts.length - 1; i >= 0; i--) {
      const ft = floatTexts[i];
      ft.life -= dt;
      if (ft.life <= 0) {
        floatTexts.splice(i, 1);
        continue;
      }
      ft.y -= (ft.big ? 40 : 28) * dt;
      ctx.globalAlpha = Math.min(1, (ft.life / ft.maxLife) * 1.4);
      ctx.font = ft.big ? "900 17px sans-serif" : "800 12px sans-serif";
      ctx.textAlign = "center";
      ctx.strokeStyle = INK;
      ctx.lineWidth = 4;
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
    }
    ctx.globalAlpha = 1;
  }

  function roundRect(c, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + rad, y);
    c.arcTo(x + w, y, x + w, y + h, rad);
    c.arcTo(x + w, y + h, x, y + h, rad);
    c.arcTo(x, y + h, x, y, rad);
    c.arcTo(x, y, x + w, y, rad);
    c.closePath();
  }

  function render(dt) {
    ctx.save();
    if (shakeTime > 0) {
      shakeTime = Math.max(0, shakeTime - dt);
      ctx.translate((Math.random() - 0.5) * shakeMag * 2, (Math.random() - 0.5) * shakeMag * 2);
    }

    drawSpaceBackdrop(dt);
    drawTowers();
    drawGates();
    drawPodsAndBarrier();
    drawEnemies();
    drawPlayerFleet();
    drawProjectiles();
    drawEnemyProjectiles();
    drawStasisBeams(dt);
    drawEffects(dt);
    ctx.restore();
  }

  function loop(ts) {
    const rawDt = lastFrameTs ? Math.min(0.05, (ts - lastFrameTs) / 1000) : 0.016;
    lastFrameTs = ts;

    if (bannerTimer > 0) {
      bannerTimer -= rawDt;
      if (bannerTimer <= 0) {
        elWaveBanner.classList.remove("show");
      }
    }

    if (running && !paused && state.status === "playing") {
      scrollDist += rawDt * 95 * gameSpeed;

      const keySpeedX = 1.65;
      const keySpeedZ = 1.05;
      let nextX = state.targetX;
      let nextZ = state.targetZ;
      if (keys.left) {
        nextX -= keySpeedX * rawDt;
      }
      if (keys.right) {
        nextX += keySpeedX * rawDt;
      }
      if (keys.up) {
        nextZ -= keySpeedZ * rawDt;
      }
      if (keys.down) {
        nextZ += keySpeedZ * rawDt;
      }
      if (nextX !== state.targetX || nextZ !== state.targetZ) {
        Sim.setPlayerTarget(state, nextX, nextZ);
      }

      const simDt = rawDt * gameSpeed;
      if (gameSpeed > 1) {
        Sim.step(state, simDt * 0.5);
        Sim.step(state, simDt * 0.5);
      } else {
        Sim.step(state, simDt);
      }
      consumeSimEvents();
      updateHud();
    } else if (!running) {
      scrollDist += rawDt * 45;
    }

    render(rawDt);
    requestAnimationFrame(loop);
  }

  // ==================== INPUT & UI WIRING ====================

  function startNewRun(mode) {
    Audio.unlock();
    Audio.startMusic();
    Audio.setBossMode(false);
    state = Sim.createState({ mode });
    running = true;
    paused = false;
    selectedSlotId = null;
    particles.length = 0;
    floatTexts.length = 0;
    stasisBeams.length = 0;
    shockwaves.length = 0;
    overlayStart.classList.add("hidden");
    overlayUpgrade.classList.add("hidden");
    overlayPause.classList.add("hidden");
    overlayEnd.classList.add("hidden");
    elTowerDrawer.classList.add("hidden");
    consumeSimEvents();
    updateHud();
  }

  canvas.addEventListener("pointerdown", (e) => {
    Audio.unlock();
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    for (const slot of state.towers) {
      const p = project(slot.x, slot.z);
      if (Math.hypot(mx - p.x, my - p.y) <= 28) {
        selectedSlotId = slot.slotId;
        renderTowerDrawer();
        elTowerDrawer.classList.remove("hidden");
        return;
      }
    }

    pointerDown = true;
    if (running && !paused && state.status === "playing") {
      const pos = screenToSector(e.clientX, e.clientY);
      Sim.setPlayerTarget(state, pos.x, pos.z);
    }
  });

  window.addEventListener("pointermove", (e) => {
    if (!running || paused || state.status !== "playing") {
      return;
    }
    if (pointerDown || e.pointerType === "mouse") {
      const rect = canvas.getBoundingClientRect();
      if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
        const pos = screenToSector(e.clientX, e.clientY);
        Sim.setPlayerTarget(state, pos.x, pos.z);
      }
    }
  });

  window.addEventListener("pointerup", () => {
    pointerDown = false;
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") {
      keys.left = true;
    } else if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") {
      keys.right = true;
    } else if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") {
      keys.up = true;
    } else if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") {
      keys.down = true;
    } else if (e.code === "Space") {
      e.preventDefault();
      if (running && !paused) {
        Sim.triggerBarrage(state);
        consumeSimEvents();
      }
    } else if (e.key === "t" || e.key === "T") {
      if (running) {
        toggleTowerDrawer();
      }
    } else if (e.key === "p" || e.key === "P" || e.key === "Escape") {
      if (running && state.status === "playing") {
        togglePause();
      }
    } else if (e.key === "m" || e.key === "M") {
      toggleMute();
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") {
      keys.left = false;
    } else if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") {
      keys.right = false;
    } else if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") {
      keys.up = false;
    } else if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") {
      keys.down = false;
    }
  });

  function toggleTowerDrawer() {
    const isHidden = elTowerDrawer.classList.contains("hidden");
    if (isHidden) {
      renderTowerDrawer();
      elTowerDrawer.classList.remove("hidden");
    } else {
      elTowerDrawer.classList.add("hidden");
    }
  }

  function togglePause() {
    paused = !paused;
    overlayPause.classList.toggle("hidden", !paused);
    btnPause.textContent = paused ? "▶" : "⏸";
  }

  function toggleMute() {
    const m = Audio.toggleMute();
    btnMute.textContent = m ? "🔇" : "🔊";
  }

  document.getElementById("btn-play-campaign").onclick = () => startNewRun("campaign");
  document.getElementById("btn-play-endless").onclick = () => startNewRun("endless");
  document.getElementById("btn-play-again").onclick = () => startNewRun(state.mode);
  document.getElementById("btn-continue-endless").onclick = () => {
    overlayEnd.classList.add("hidden");
    Sim.continueEndless(state);
    consumeSimEvents();
  };
  document.getElementById("btn-resume").onclick = () => togglePause();
  document.getElementById("btn-restart-pause").onclick = () => startNewRun(state.mode);
  document.getElementById("btn-towers").onclick = () => toggleTowerDrawer();
  document.getElementById("btn-upgrade-towers").onclick = () => toggleTowerDrawer();
  document.getElementById("btn-close-towers").onclick = () => elTowerDrawer.classList.add("hidden");
  elBarrageBtn.onclick = () => {
    Audio.unlock();
    Sim.triggerBarrage(state);
    consumeSimEvents();
  };
  btnSpeed.onclick = () => {
    gameSpeed = gameSpeed === 1 ? 2 : 1;
    btnSpeed.textContent = `${gameSpeed}×`;
  };
  btnPause.onclick = () => {
    if (running && state.status === "playing") {
      togglePause();
    }
  };
  btnMute.onclick = () => toggleMute();

  window.addEventListener("resize", resize);
  resize();
  renderHighScore();
  updateHud();
  requestAnimationFrame(loop);
})();
