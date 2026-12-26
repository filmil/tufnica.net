// SPDX-License-Identifier: Apache-2.0
// Vintage 16-bit console pixel-art sprite sheet baker for Starline Bastion.
// Public interface: window.StarSprites.{getSprite, drawSprite}.

(function (root) {
  "use strict";

  // Classic 16-bit SNES/Genesis arcade palette (4-tone ramps + glowing cores)
  const PALETTE = {
    ".": null,
    "k": "#0a0e1a", // dark ink outline
    // Steel / silver hull ramp
    "s": "#334155",
    "m": "#64748b",
    "l": "#cbd5e1",
    "w": "#f8fafc",
    // Blue player starfighter ramp
    "B": "#1d4ed8",
    "b": "#38bdf8",
    "c": "#bae6fd",
    // Gold / ace / trim ramp
    "G": "#b45309",
    "g": "#f59e0b",
    "y": "#fef08a",
    // Crimson / enemy warship ramp
    "R": "#7f1d1d",
    "r": "#dc2626",
    "p": "#f87171",
    // Emerald / alien drone ramp
    "E": "#14532d",
    "e": "#22c55e",
    "a": "#86efac",
    // Orange / flame / thruster ramp
    "O": "#c2410c",
    "o": "#fb923c",
    // Cyan / plasma / shield core
    "C": "#0891b2",
    "q": "#67e8f9",
  };

  // ==================== 16-BIT PIXEL ART MATRICES ====================

  // Player Starfighter (15x15) — classic Raiden / Thunder Force delta jet!
  const PLAYER_SHIP = [
    ".......k.......",
    "......kck......",
    "......kck......",
    ".....kcbck.....",
    ".....kbwbk.....",
    "....kbbwbbk....",
    "...kBbbwbbBk...",
    "..kBBblllbBBk..",
    ".kBBlbBBBbllBk.",
    "kBBbBBmwmBBbBBk",
    "kBbbkBmmmBkbbBk",
    "kBbk.ksssk.kbBk",
    ".kk..koook..kk.",
    ".....koyok.....",
    "......kyk......",
  ];

  // Player Gold Ace Starfighter (15x15)
  const PLAYER_ACE = PLAYER_SHIP.map((row) =>
    row.replace(/B/g, "G").replace(/b/g, "g").replace(/c/g, "y")
  );

  // Alien Swarm Drone (11x11) — emerald insectoid bug-fighter
  const ENEMY_DRONE = [
    "...k...k...",
    "..kek.kek..",
    ".kEek.keEk.",
    "kEEaekeaaEk",
    "kEeaeeeaeEk",
    ".kEekykeeK.".replace("K", "k"),
    "..kEeyeeEk.",
    "...kEeeEk..",
    "....kEek...",
    "....kekk...",
    ".....k.....",
  ];

  // Crimson Fighter (15x15) — chunky forward-swept arcade jet pointing down
  const ENEMY_FIGHTER = [
    ".....koyok.....",
    "....kkoookk....",
    "...kRRsssRRk...",
    "..kRRrlllrRRk..",
    ".kRRrrsssrrRRk.",
    "kRRprrRRrrrpRRk",
    "kRpr.kRyrk.rpRk",
    "kRr..kRyrk..rRk",
    "kpk..kRyrk..kpk",
    ".k...kRrrk...k.",
    ".....kRprk.....",
    "......krk......",
    "......kpk......",
    ".......k.......",
    "...............",
  ];

  // Diving Interceptor (13x15) — sleek orange-red needle striker
  const ENEMY_INTERCEPTOR = [
    ".....kyk.....",
    "....koyok....",
    "...kOOsOOk...",
    "..kOoolooOk..",
    ".kOoorrrooOk.",
    "kOoorRyrrooOk",
    "kOor.kRyk.roK".replace("K", "k"),
    ".kOk.kRrk.kOk",
    "..k..kork..k.",
    ".....kork....",
    ".....koyk....",
    "......kyk....",
    "......kpk....",
    ".......k.....",
    ".............",
  ];

  // Armored Aegis Cruiser (19x17) — heavy gunship with metallic deck & glowing cyan shield
  const ENEMY_CRUISER = [
    ".....koyokoyok.....",
    "....kRsssssssRk....",
    "..kkRRmmmmmmmRRkk..",
    ".kRRrrlllllllrrRRk.",
    "kRRrrmmsssssmmrrRRk",
    "kRrrrmmllwwwllmmrrk",
    "kRrrrmmlwqqqwlmmrrk",
    "kRrrrmmllqqqllmmrrk",
    "kRRrrmmmsssssmmmRRk",
    ".kRRrrrgggggggrrRRk",
    "..kRRrrrrrrrrrrrRRk",
    "...kkRRRrrrrrRRRkk.",
    ".....kkkRRRRRkkk...",
    "...qqq..kkkkk..qqq.",
    ".qqqqqqqqqqqqqqqqq.",
    "...qqqqqqqqqqqqq...",
    "...................",
  ];

  // Heavy Twin-Hulled Battleship (23x21) — massive 16-bit armored cruiser!
  const ENEMY_BATTLESHIP = [
    "...koyok.......koyok...",
    "..kRsssRk.....kRsssRk..",
    ".kRRmmmRRk...kRRmmmRRk.",
    "kRRrlllrRRkkkRRrlllrRRk",
    "kRrrlmlrrRsssRrrlmlrrRk",
    "kRrrlmlrrRmmmRrrlmlrrRk",
    "kRrrlmlrRmlllmRrlmlrrRk",
    "kRRrlllrRmlwlmRrlllrRRk",
    "kRRrlllrRmgwgmRrlllrRRk",
    "kRRrlllrRmyyymRrlllrRRk",
    "kRRrlllrRmgwgmRrlllrRRk",
    "kRRrlllrRmlllmRrlllrRRk",
    "kRrrlllrRRmmmRRrlllrRRk",
    "kRrrggrrRRsssRRrrggrrRk",
    "kRRrgggrRkkkkkRrgggrRRk",
    "kRRrgggrRk...kRrgggrRRk",
    ".kRRrrrRRk...kRRrrrRRk.",
    "..kRRrRRk.....kRRrRRk..",
    "...kRpRk.......kRpRk...",
    "....kkk.........kkk....",
    ".......................",
  ];

  // Dreadnought Mothership Boss (31x25) — iconic 16-bit arcade final boss!
  const ENEMY_BOSS = [
    "........koyok.....koyok........",
    ".......kRsssRk...kRsssRk.......",
    "......kRRmmmRRkkkRRmmmRRk......",
    "....kkRRrrlllRRmRRlllrrRRkk....",
    "..kkRRRrrrmmmRRmRRmmmrrrRRRkk..",
    ".kRRRrrrgggggRRmRRgggggrrrRRRk.",
    "kRRrrmmmglllgRRmRRglllgmmmrrRRk",
    "kRrrrmmmglwlgRRmRRglwlgmmmrrrRk",
    "kRrrrmmmgggggRlllRgggggmmmrrrRk",
    "kRrrrRRRmmmmRllwllRmmmmRRRrrrRk",
    "kRrrrRRRmmmRlwyyywlrMMMrrrRRRrk".replace("lrMMMrrrRRRrk", "lRmmmRRRrrrRk"),
    "kRRrrRRRmmmRlywwwylRmmmRRRrrRRk",
    "kRRrrRRRmmmRlwyyywlrMMMrrrRRrrk".replace("lrMMMrrrRRrrk", "lRmmmRRRrrRRk"),
    ".kRRrRRRmmmmRllwllRmmmmRRRrRRk.",
    ".kRRrRRRgggggRlllRgggggRRRrRRk.",
    "..kRRrRRglllgRRmRRglllgRRrRRk..",
    "..kRRrRRgggggRRmRRgggggRRrRRk..",
    "...kRRrRRrrrRRRmRRRrrrRRrRRk...",
    "...kRprRRrrrRRRmRRRrrrRRrpRk...",
    "....kk.kRRrrrRRmRRrrrRRk.kk....",
    "........kRRrrRRmRRrrRRk........",
    ".........kRRrrRmRrrRRk.........",
    "..........kRRrrprrRRk..........",
    "...........kkRRpRRkk...........",
    ".............kkkkk.............",
  ];

  // Orbital Gun Pods (13x13)
  const POD_RAILGUN = [
    "....kk.kk....",
    "....kq.qk....",
    "....kq.qk....",
    "....kq.qk....",
    "...kll.llk...",
    "..ksmm.mmsk..",
    "..ksmmwmmsk..",
    "..ksmmmmmsk..",
    "..kssmmmssk..",
    "...ksssssk...",
    "....kkkkk....",
    ".............",
    ".............",
  ];

  const POD_MISSILE = [
    "...kk...kk...",
    "..krok.kork..",
    "..krrk.krrk..",
    ".ksmmkkkmmsk.",
    ".ksmmlllmmsk.",
    ".ksmmlwlmmsk.",
    ".ksmmlllmmsk.",
    ".kssmmmmmssk.",
    "..ksssssssk..",
    "...kkkkkkk...",
    ".............",
    ".............",
    ".............",
  ];

  const POD_STASIS = [
    "......k......",
    ".....kqk.....",
    "....kqCqk....",
    "...kqCwCqk...",
    "..kqCwwwCqk..",
    ".kqCwwwwwCqk.",
    "..kqCwwwCqk..",
    "...kqCwCqk...",
    "....kqCqk....",
    ".....kqk.....",
    "......k......",
    ".............",
    ".............",
  ];

  // Distinct 16-bit palette & armor variants for the 4 unique Level Boss archetypes!
  const BOSS_CARRIER = ENEMY_BOSS.map((row) =>
    row.replace(/R/g, "s").replace(/r/g, "m").replace(/g/g, "b").replace(/y/g, "q")
  );
  const BOSS_HYDRA = ENEMY_BOSS.map((row) =>
    row.replace(/R/g, "G").replace(/r/g, "g").replace(/m/g, "O").replace(/l/g, "y")
  );
  const BOSS_OVERLORD = ENEMY_BOSS.map((row) =>
    row.replace(/g/g, "q").replace(/m/g, "B").replace(/l/g, "c")
  );

  const SPRITE_DEFS = {
    player: PLAYER_SHIP,
    player_ace: PLAYER_ACE,
    drone: ENEMY_DRONE,
    fighter: ENEMY_FIGHTER,
    interceptor: ENEMY_INTERCEPTOR,
    cruiser: ENEMY_CRUISER,
    battleship: ENEMY_BATTLESHIP,
    boss: ENEMY_BOSS,
    boss_mothership: ENEMY_BOSS,
    boss_carrier: BOSS_CARRIER,
    boss_hydra: BOSS_HYDRA,
    boss_overlord: BOSS_OVERLORD,
    railgun: POD_RAILGUN,
    missile: POD_MISSILE,
    stasis: POD_STASIS,
  };

  const cache = new Map();

  function bakeMatrix(rows, mode) {
    const h = rows.length;
    const w = rows[0].length;
    const off = document.createElement("canvas");
    off.width = w;
    off.height = h;
    const octx = off.getContext("2d");

    for (let y = 0; y < h; y++) {
      const row = rows[y];
      for (let x = 0; x < w; x++) {
        const ch = row[x];
        if (!ch || ch === ".") {
          continue;
        }
        let color = PALETTE[ch];
        if (!color) {
          continue;
        }
        if (mode === "flash") {
          color = ch === "k" ? "#cbd5e1" : "#ffffff";
        } else if (mode === "slow") {
          color = ch === "k" ? "#083344" : (ch === "w" || ch === "y" ? "#e0f2fe" : "#38bdf8");
        } else if (mode === "shadow") {
          color = "rgba(3, 6, 16, 0.50)";
        }
        octx.fillStyle = color;
        octx.fillRect(x, y, 1, 1);
      }
    }
    return off;
  }

  /**
   * Retrieve (and lazily bake) an offscreen pixel-art sprite canvas.
   * @param {string} name
   * @param {"normal" | "flash" | "slow" | "shadow"} [mode]
   */
  function getSprite(name, mode) {
    const m = mode || "normal";
    const key = `${name}:${m}`;
    if (!cache.has(key)) {
      const def = SPRITE_DEFS[name];
      if (!def) {
        return null;
      }
      cache.set(key, bakeMatrix(def, m));
    }
    return cache.get(key);
  }

  /**
   * Draw a crisp nearest-neighbor 16-bit pixel sprite centered at (x, y).
   * @param {CanvasRenderingContext2D} ctx
   * @param {string} name
   * @param {number} x
   * @param {number} y
   * @param {number} pixelScale Integer/float pixel multiplier
   * @param {{ mode?: string, withShadow?: boolean, angle?: number, scaleX?: number }} [opts]
   */
  function drawSprite(ctx, name, x, y, pixelScale, opts) {
    const o = opts || {};
    const img = getSprite(name, o.mode || "normal");
    if (!img) {
      return;
    }
    const dw = Math.round(img.width * pixelScale * (o.scaleX || 1));
    const dh = Math.round(img.height * pixelScale);

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(Math.round(x), Math.round(y));
    if (o.angle) {
      ctx.rotate(o.angle);
    }

    if (o.withShadow) {
      const sh = getSprite(name, "shadow");
      if (sh) {
        ctx.drawImage(sh, Math.round(-dw / 2 + 5), Math.round(-dh / 2 + 9), dw, dh);
      }
    }

    ctx.drawImage(img, Math.round(-dw / 2), Math.round(-dh / 2), dw, dh);
    ctx.restore();
  }

  root.StarSprites = {
    getSprite,
    drawSprite,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
