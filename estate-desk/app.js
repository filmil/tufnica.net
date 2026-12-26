// SPDX-License-Identifier: Apache-2.0
// Frontend controller, SVG District Heatmap, Dual-Axis Canvas Chart, and Modals for Estate Desk.

(function () {
  "use strict";

  const Sim = window.EstateSim;
  const SAVE_KEY = "estate_desk_save_v1";
  const THEME_KEY = "estate_desk_theme_v1";
  const mediaLight = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;

  function loadThemePref() {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === "light" || saved === "dark" || saved === "system") {
        return saved;
      }
    } catch (_) {
      // Ignore storage errors.
    }
    return "system";
  }

  function resolveTheme(pref) {
    if (pref === "light" || pref === "dark") {
      return pref;
    }
    return mediaLight && mediaLight.matches ? "light" : "dark";
  }

  let themePref = loadThemePref();

  function applyTheme(pref) {
    themePref = pref;
    const effective = resolveTheme(pref);
    document.documentElement.setAttribute("data-theme", effective);
    const sel = document.getElementById("theme-select");
    if (sel) {
      sel.value = pref;
    }
    try {
      localStorage.setItem(THEME_KEY, pref);
    } catch (_) {
      // Ignore storage errors.
    }
  }

  function loadSavedState() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        const restored = Sim.deserializeState(raw);
        if (restored) {
          return restored;
        }
      }
    } catch (_) {
      // Ignore storage access errors.
    }
    return Sim.createState();
  }

  function persistState() {
    try {
      localStorage.setItem(SAVE_KEY, Sim.serializeState(state));
      const pill = document.getElementById("save-status-pill");
      if (pill) {
        pill.textContent = `SAVED · ${Sim.formatMonth(state.month)}`;
      }
    } catch (_) {
      // Ignore quota or privacy-mode storage errors.
    }
  }

  let state = loadSavedState();
  let speed = 0; // 0 = paused, 1 = 1 mo / 2.2s, 2 = 1 mo / 1.1s, 4 = 1 mo / 0.55s
  let tickTimer = null;
  let heatmapMetric = "cap"; // "cap" | "vac" | "growth"
  let selectedDistrict = null;
  let chartRange = 36;
  let listingsSort = "cap";

  // Active modal & dropdown contexts
  let activeListingId = null;
  let uwFinancing = "fixed30";
  let uwRehab = "none";
  let activePropId = null;
  let openDropdown = null; // "mortgage" | "vacancy" | "cycle" | null
  let startCashOpen = false;
  let activeHistorySpec = null; // live descriptor for #modal-history
  let perfHoverIdx = null; // hovered data index on main dual-axis Canvas chart
  let butterFadeTimer = null;
  let butterHideTimer = null;

  function clearButterTimers() {
    if (butterFadeTimer) { clearTimeout(butterFadeTimer); butterFadeTimer = null; }
    if (butterHideTimer) { clearTimeout(butterHideTimer); butterHideTimer = null; }
  }

  function hideButterbar() {
    clearButterTimers();
    const el = document.getElementById("butterbar");
    if (el) {
      el.classList.add("hidden");
      el.classList.remove("entering", "fading");
    }
  }

  function scheduleButterFade() {
    clearButterTimers();
    const el = document.getElementById("butterbar");
    if (!el || el.classList.contains("hidden")) return;
    el.classList.remove("fading");
    butterFadeTimer = setTimeout(() => {
      el.classList.add("fading");
      butterHideTimer = setTimeout(hideButterbar, 2250);
    }, 4500);
  }

  function showButterbar(message, tone) {
    const el = document.getElementById("butterbar");
    const msgEl = document.getElementById("butterbar-msg");
    const iconEl = el ? el.querySelector(".butterbar-icon") : null;
    if (!el || !msgEl) return;
    const t = tone || "good";
    clearButterTimers();
    msgEl.textContent = message;
    if (iconEl) {
      iconEl.textContent = t === "bad" ? "!" : t === "warn" ? "⚠" : t === "info" ? "ℹ" : "✓";
    }
    el.classList.remove("hidden", "fading", "tone-good", "tone-info", "tone-warn", "tone-bad");
    el.classList.add(`tone-${t}`, "entering");
    // Trigger smooth slide/fade in on next frame
    requestAnimationFrame(() => {
      el.classList.remove("entering");
      scheduleButterFade();
    });
  }

  function advanceOneMonthWithAlerts() {
    const prevTopId = state.news.length > 0 ? state.news[0].id : 0;
    Sim.advanceMonth(state);
    persistState();
    renderAll();

    // Surface notable newly generated monthly events (milestones, rehabs, CapEx, rate shifts, liquidity)
    const fresh = state.news.filter((n) => n.id > prevTopId);
    if (fresh.length > 0) {
      const priority = (n) => (
        n.tone === "bad" ? 4
          : n.text.startsWith("MILESTONE") ? 3
            : n.tone === "warn" ? 2
              : n.tone === "good" ? 2
                : 0
      );
      fresh.sort((a, b) => priority(b) - priority(a));
      if (priority(fresh[0]) > 0) {
        showButterbar(fresh[0].text, fresh[0].tone);
      }
    }
  }

  const fmtMoney = (n) => {
    const sign = n < 0 ? "-" : "";
    return `${sign}$${Math.abs(Math.round(n)).toLocaleString()}`;
  };
  const fmtShortCash = (n) => {
    if (n >= 1000000) {
      return `$${Number((n / 1000000).toFixed(2))}M`;
    }
    return `$${Math.round(n / 1000)}k`;
  };
  const fmtSignedMoney = (n) => `${n >= 0 ? "+" : "-"}$${Math.abs(Math.round(n)).toLocaleString()}`;
  const fmtPct = (n) => `${(n * 100).toFixed(1)}%`;

  /**
   * Build a crisp inline SVG sparkline string for KPI cards, portfolio cells, and dropdowns.
   */
  function buildSparklineSvg(values, opts) {
    const o = opts || {};
    const w = o.width || 66;
    const h = o.height || 18;
    const color = o.color || "#38bdf8";
    const pad = 2.5;
    const vals = values && values.length > 0 ? values : [0];
    const pts = vals.length === 1 ? [vals[0], vals[0]] : vals;

    let minV = Math.min(...pts);
    let maxV = Math.max(...pts);
    if (o.zeroLine) {
      minV = Math.min(0, minV);
      maxV = Math.max(0, maxV);
    }
    const span = maxV - minV;
    const xFor = (i) => pad + (i / (pts.length - 1)) * (w - pad * 2);
    const yFor = (v) => {
      if (span < 1e-9) {
        return h * 0.5;
      }
      return pad + (1 - (v - minV) / span) * (h - pad * 2);
    };

    const coords = pts.map((v, i) => `${xFor(i).toFixed(1)},${yFor(v).toFixed(1)}`);
    const lastX = xFor(pts.length - 1).toFixed(1);
    const lastY = yFor(pts[pts.length - 1]).toFixed(1);

    let extra = "";
    if (o.zeroLine && minV < 0 && maxV > 0) {
      const zy = yFor(0).toFixed(1);
      extra += `<line x1="${pad}" y1="${zy}" x2="${w - pad}" y2="${zy}" stroke="rgba(148,163,184,0.35)" stroke-dasharray="2,2" stroke-width="1"/>`;
    }
    if (o.area) {
      const areaPts = `${pad},${(h - pad).toFixed(1)} ${coords.join(" ")} ${lastX},${(h - pad).toFixed(1)}`;
      extra += `<polygon points="${areaPts}" fill="${color}" fill-opacity="0.14" />`;
    }

    return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" class="spark-svg" aria-hidden="true">
      ${extra}
      <polyline points="${coords.join(" ")}" fill="none" stroke="${color}" stroke-width="${o.strokeWidth || 1.7}" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="${lastX}" cy="${lastY}" r="${o.dotRadius || 2.1}" fill="${color}" />
    </svg>`;
  }

  /**
   * Build an interactive SVG line/area chart with Y-axis ticks, X-axis month labels,
   * and pointer-hover crosshair + (x, y) tooltip readout!
   */
  function renderInteractiveChart(container, points, opts) {
    const o = opts || {};
    const w = o.width || 520;
    const h = o.height || 170;
    const color = o.color || "#38bdf8";
    const fmt = o.fmt || ((v) => String(v));
    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    const gridColor = isLight ? "rgba(15, 23, 42, 0.12)" : "rgba(148, 163, 184, 0.14)";
    const axisColor = isLight ? "#475569" : "#94a3b8";

    const padL = o.padL || 52;
    const padR = 12;
    const padT = 16;
    const padB = 22;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const pts = points && points.length > 0 ? points : [{ label: Sim.formatMonth(state.month), v: 0 }];
    const vals = pts.map((p) => p.v);
    let minV = Math.min(...vals);
    let maxV = Math.max(...vals);
    if (o.zeroLine) {
      minV = Math.min(0, minV);
      maxV = Math.max(0, maxV);
    }
    if (Math.abs(maxV - minV) < 1e-9) {
      const bump = Math.abs(minV) * 0.05 || 1;
      minV -= bump;
      maxV += bump;
    }
    const span = maxV - minV;
    const xFor = (i) => pts.length === 1 ? padL + plotW * 0.5 : padL + (i / (pts.length - 1)) * plotW;
    const yFor = (v) => padT + (1 - (v - minV) / span) * plotH;

    // Horizontal grid + Y-axis labels (Max, Mid, Min)
    const yTicks = [maxV, (maxV + minV) / 2, minV];
    let gridSvg = "";
    for (const tv of yTicks) {
      const ty = yFor(tv).toFixed(1);
      gridSvg += `<line x1="${padL}" y1="${ty}" x2="${w - padR}" y2="${ty}" stroke="${gridColor}" stroke-width="1"/>`;
      gridSvg += `<text x="${padL - 6}" y="${(Number(ty) + 3).toFixed(1)}" text-anchor="end" fill="${axisColor}" font-size="9.5" font-weight="600" class="mono">${fmt(tv)}</text>`;
    }

    // X-axis date labels (start, mid, end)
    let xSvg = "";
    const xIdxs = pts.length === 1
      ? [0]
      : pts.length === 2
        ? [0, 1]
        : [0, Math.floor((pts.length - 1) / 2), pts.length - 1];
    for (const idx of xIdxs) {
      const anchor = idx === 0 && pts.length > 1 ? "start" : idx === pts.length - 1 && pts.length > 1 ? "end" : "middle";
      xSvg += `<text x="${xFor(idx).toFixed(1)}" y="${h - 5}" text-anchor="${anchor}" fill="${axisColor}" font-size="9.5" font-weight="600" class="mono">${pts[idx].label}</text>`;
    }

    let zeroSvg = "";
    if (o.zeroLine && minV < 0 && maxV > 0) {
      const zy = yFor(0).toFixed(1);
      zeroSvg = `<line x1="${padL}" y1="${zy}" x2="${w - padR}" y2="${zy}" stroke="rgba(148,163,184,0.45)" stroke-dasharray="3,3" stroke-width="1"/>`;
    }

    const coords = pts.map((p, i) => `${xFor(i).toFixed(1)},${yFor(p.v).toFixed(1)}`);
    const lastIdx = pts.length - 1;
    const areaPts = pts.length > 1
      ? `${xFor(0).toFixed(1)},${(padT + plotH).toFixed(1)} ${coords.join(" ")} ${xFor(lastIdx).toFixed(1)},${(padT + plotH).toFixed(1)}`
      : "";

    // Invisible hover columns for every data point
    const stepW = pts.length > 1 ? plotW / (pts.length - 1) : plotW;
    let hitsSvg = "";
    for (let i = 0; i < pts.length; i++) {
      const cx = xFor(i);
      const rx = Math.max(padL, cx - stepW * 0.5);
      const rw = Math.min(w - padR, cx + stepW * 0.5) - rx;
      hitsSvg += `<rect class="ichart-hit" data-i="${i}" x="${rx.toFixed(1)}" y="${padT}" width="${Math.max(4, rw).toFixed(1)}" height="${plotH}" />`;
    }

    container.innerHTML = `
      <div class="ichart-wrap">
        <div class="ichart-tip mono hidden"></div>
        <svg viewBox="0 0 ${w} ${h}" class="ichart-svg">
          ${gridSvg}
          ${zeroSvg}
          ${xSvg}
          ${areaPts ? `<polygon points="${areaPts}" fill="${color}" fill-opacity="0.14"/>` : ""}
          ${pts.length > 1 ? `<polyline points="${coords.join(" ")}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>` : ""}
          <line class="ichart-vline" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="${color}" stroke-dasharray="3,3" stroke-width="1.2" opacity="0"/>
          <circle class="ichart-dot" cx="${xFor(lastIdx).toFixed(1)}" cy="${yFor(pts[lastIdx].v).toFixed(1)}" r="3.4" fill="${color}" stroke="${isLight ? "#ffffff" : "#080c14"}" stroke-width="1.5"/>
          ${hitsSvg}
        </svg>
      </div>
    `;

    const tip = container.querySelector(".ichart-tip");
    const vline = container.querySelector(".ichart-vline");
    const dot = container.querySelector(".ichart-dot");

    const showIdx = (idx) => {
      const pt = pts[idx];
      if (!pt) return;
      const cx = xFor(idx).toFixed(1);
      const cy = yFor(pt.v).toFixed(1);
      vline.setAttribute("x1", cx);
      vline.setAttribute("x2", cx);
      vline.setAttribute("opacity", "0.75");
      dot.setAttribute("cx", cx);
      dot.setAttribute("cy", cy);
      dot.setAttribute("r", "4.5");
      tip.textContent = `${pt.label} · ${fmt(pt.v)}`;
      tip.classList.remove("hidden");
    };

    const resetHover = () => {
      vline.setAttribute("opacity", "0");
      dot.setAttribute("cx", xFor(lastIdx).toFixed(1));
      dot.setAttribute("cy", yFor(pts[lastIdx].v).toFixed(1));
      dot.setAttribute("r", "3.4");
      tip.classList.add("hidden");
    };

    container.querySelectorAll(".ichart-hit").forEach((el) => {
      el.addEventListener("pointerenter", () => showIdx(Number(el.dataset.i)));
    });
    container.querySelector(".ichart-wrap").addEventListener("pointerleave", resetHover);
  }

  // District bounding centers in SVG (360x320) for placing owned-property pins
  const DIST_BOUNDS = {
    old_town: { x0: 36, y0: 34, w: 110, h: 90 },
    riverfront: { x0: 196, y0: 34, w: 126, h: 92 },
    college_quarter: { x0: 44, y0: 154, w: 112, h: 76 },
    industrial_fringe: { x0: 198, y0: 158, w: 120, h: 76 },
    suburbs: { x0: 80, y0: 256, w: 196, h: 42 },
  };

  function setSpeed(nextSpeed) {
    speed = nextSpeed;
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    document.querySelectorAll(".speed-btn").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.speed) === speed);
    });
    if (speed > 0) {
      const ms = Math.round(2200 / speed);
      tickTimer = setInterval(advanceOneMonthWithAlerts, ms);
    }
  }

  function renderAll() {
    renderTopAndKpis();
    renderMacroDropdown();
    renderHeatmap();
    renderChart();
    renderPortfolio();
    renderListings();
    renderNews();
    if (activeListingId !== null) {
      renderUnderwriteModal();
    }
    if (activePropId !== null) {
      renderManageModal();
    }
    if (activeHistorySpec !== null) {
      renderHistoryModal();
    }
  }

  function renderTopAndKpis() {
    const sum = Sim.getPortfolioSummary(state);

    document.getElementById("macro-date").textContent = Sim.formatMonth(state.month);
    document.getElementById("macro-rate").textContent = `${(state.macro.mortgageRate * 100).toFixed(2)}%`;
    const dirEl = document.getElementById("macro-rate-dir");
    if (state.macro.mortgageRate < state.macro.prevMortgageRate - 0.0001) {
      dirEl.textContent = "▼";
      dirEl.className = "emerald";
    } else if (state.macro.mortgageRate > state.macro.prevMortgageRate + 0.0001) {
      dirEl.textContent = "▲";
      dirEl.className = "red";
    } else {
      dirEl.textContent = "•";
      dirEl.className = "muted";
    }

    document.getElementById("macro-vac").textContent = fmtPct(state.macro.cityVacancy);
    const cycleEl = document.getElementById("macro-cycle");
    cycleEl.textContent = state.macro.cyclePhase;
    cycleEl.className = "cycle-badge " + (
      state.macro.cyclePhase === "Expansion" || state.macro.cyclePhase === "Recovery"
        ? "emerald"
        : state.macro.cyclePhase === "Correction"
          ? "red"
          : "amber"
    );

    const pmBtn = document.getElementById("btn-pm-toggle");
    pmBtn.textContent = state.usePropertyManager ? "PM: On (8%)" : "PM: Off";
    pmBtn.classList.toggle("active", state.usePropertyManager);

    // KPIs
    document.getElementById("kpi-cash").textContent = fmtMoney(sum.cash);
    const creditBadge = document.getElementById("kpi-credit-badge");
    creditBadge.classList.toggle("hidden", state.creditLineDebt <= 0);
    if (state.creditLineDebt > 0) {
      creditBadge.textContent = `LOC: ${fmtMoney(state.creditLineDebt)}`;
    }

    const tunable = Sim.canTuneStartingCash(state);
    if (!tunable && startCashOpen) {
      startCashOpen = false;
    }
    const startCashBtn = document.getElementById("kpi-cash-sub");
    if (startCashBtn) {
      const shortStart = fmtShortCash(state.startingCash);
      startCashBtn.textContent = tunable ? `Start ${shortStart} ✎` : `Start ${shortStart}`;
      startCashBtn.disabled = !tunable;
      startCashBtn.className = `pill start-cash-trigger ${tunable ? "cyan" : "neutral"}${startCashOpen ? " open" : ""}`;
      startCashBtn.setAttribute("aria-expanded", String(startCashOpen));
      startCashBtn.setAttribute(
        "data-tip",
        tunable
          ? "Click to tune starting cash before your first move"
          : "Starting cash is locked after your first move. Click Reset to choose a new amount."
      );
    }
    const startCashPopover = document.getElementById("dd-start-cash");
    if (startCashPopover) {
      startCashPopover.classList.toggle("hidden", !startCashOpen || !tunable);
      if (startCashOpen && tunable) {
        const slider = document.getElementById("start-cash-slider");
        if (slider) {
          slider.value = String(Math.min(Number(slider.max), Math.max(Number(slider.min), state.startingCash)));
        }
        const numInput = document.getElementById("start-cash-input");
        if (numInput && document.activeElement !== numInput) {
          numInput.value = String(state.startingCash);
        }
        document.querySelectorAll("#start-cash-presets .sel-pill").forEach((b) => {
          b.classList.toggle("active", Number(b.dataset.cash) === state.startingCash);
        });
      }
    }

    document.getElementById("kpi-networth").textContent = fmtMoney(sum.netWorth);
    const eqPct = sum.totalValue > 0 ? Math.max(0, 1 - sum.avgLtv) : 1;
    document.getElementById("kpi-equity-pct").textContent = `Total Equity: ${fmtPct(eqPct)}`;
    const nwDelta = (sum.netWorth - state.startingCash) / state.startingCash;
    const nwEl = document.getElementById("kpi-nw-delta");
    nwEl.textContent = `${nwDelta >= 0 ? "+" : ""}${(nwDelta * 100).toFixed(1)}% vs start`;
    nwEl.className = `pill ${nwDelta >= 0 ? "cyan" : "bad"}`;

    const cfEl = document.getElementById("kpi-cashflow");
    cfEl.textContent = `${fmtSignedMoney(sum.monthlyCashFlow)}/mo`;
    cfEl.className = `kpi-value mono ${sum.monthlyCashFlow >= 0 ? "emerald" : "red"}`;
    document.getElementById("kpi-cap-sub").textContent = `Portfolio Cap: ${fmtPct(sum.portfolioCap)}`;
    const fiPct = Math.max(0, Math.min(100, Math.round((sum.monthlyCashFlow / 10000) * 100)));
    const fiEl = document.getElementById("kpi-fi-pct");
    fiEl.textContent = `FI: ${fiPct}%`;
    fiEl.className = `pill ${fiPct >= 100 ? "emerald" : "neutral"}`;

    document.getElementById("kpi-doors").textContent = String(sum.totalDoors);
    document.getElementById("kpi-occ").textContent = sum.totalDoors > 0
      ? `${Math.round(sum.occupancy * 100)}% Occupied (${sum.occupiedDoors}/${sum.totalDoors})`
      : "No units yet";
    document.getElementById("kpi-prop-count").textContent = `${sum.propertyCount} ${sum.propertyCount === 1 ? "Property" : "Properties"}`;

    document.getElementById("milestones-count").textContent = `${state.unlockedMilestones.length} / ${Sim.MILESTONES.length} Milestones`;

    // Render crisp mini sparklines inside all 4 KPI cards & top macro ticker!
    const recent = state.history.slice(-36);
    document.getElementById("spark-macro-rate").innerHTML = buildSparklineSvg(recent.map((h) => h.rate), { width: 34, height: 14, color: "#38bdf8", strokeWidth: 1.5, dotRadius: 1.6 });
    document.getElementById("spark-macro-vac").innerHTML = buildSparklineSvg(recent.map((h) => h.vacancy !== undefined ? h.vacancy : state.macro.cityVacancy), { width: 34, height: 14, color: "#f59e0b", strokeWidth: 1.5, dotRadius: 1.6 });
    document.getElementById("spark-macro-cycle").innerHTML = recent.slice(-12).map((h) => {
      const p = (h.cyclePhase || state.macro.cyclePhase).replace(/\s+/g, "");
      return `<span class="phase-seg phase-${p}"></span>`;
    }).join("");

    document.getElementById("spark-kpi-cash").innerHTML = buildSparklineSvg(recent.map((h) => h.cash), { width: 78, height: 24, color: "#94a3b8", area: true });
    document.getElementById("spark-kpi-nw").innerHTML = buildSparklineSvg(recent.map((h) => h.netWorth), { width: 78, height: 24, color: "#38bdf8", area: true });
    document.getElementById("spark-kpi-cf").innerHTML = buildSparklineSvg(recent.map((h) => h.cashFlow), { width: 78, height: 24, color: sum.monthlyCashFlow >= 0 ? "#10b981" : "#f43f5e", area: true, zeroLine: true });
    document.getElementById("spark-kpi-doors").innerHTML = buildSparklineSvg(recent.map((h) => h.doors || 0), { width: 78, height: 24, color: "#a78bfa", area: true });
  }

  function renderHistoryModal() {
    if (!activeHistorySpec) {
      return;
    }
    const resolved = activeHistorySpec.resolve();
    if (!resolved) {
      activeHistorySpec = null;
      document.getElementById("modal-history").classList.add("hidden");
      return;
    }
    const { title, subtitle, points, color, fmt, zeroLine } = resolved;
    const vals = points.map((pt) => pt.v);
    const curV = vals[vals.length - 1] || 0;
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const avgV = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);

    document.getElementById("hist-title").textContent = title;
    document.getElementById("hist-subtitle").textContent = `${subtitle} · ${points.length} month(s) recorded`;
    renderInteractiveChart(document.getElementById("hist-chart-box"), points, {
      width: 540,
      height: 175,
      color,
      fmt,
      zeroLine: !!zeroLine,
      padL: 62,
    });
    document.getElementById("hist-stats").innerHTML = `
      <div class="dd-stat"><div class="k">Current</div><div class="v mono">${fmt(curV)}</div></div>
      <div class="dd-stat"><div class="k">Min</div><div class="v mono">${fmt(minV)}</div></div>
      <div class="dd-stat"><div class="k">Max</div><div class="v mono">${fmt(maxV)}</div></div>
      <div class="dd-stat"><div class="k">Average</div><div class="v mono">${fmt(avgV)}</div></div>
    `;
    const rows = points.slice(-18).reverse().map((pt, i, arr) => {
      const prev = arr[i + 1];
      const delta = prev ? pt.v - prev.v : 0;
      const cls = delta > 0 ? "emerald" : delta < 0 ? "red" : "muted";
      const dStr = prev ? (delta >= 0 ? `+${fmt(delta)}` : fmt(delta)) : "—";
      return `<tr><td class="mono muted">${pt.label}</td><td class="num mono bold">${fmt(pt.v)}</td><td class="num mono ${cls}">${dStr}</td></tr>`;
    }).join("");
    document.getElementById("hist-tbody").innerHTML = rows;
  }

  function openHistoryModal(resolverFn) {
    activeHistorySpec = { resolve: resolverFn };
    renderHistoryModal();
    document.getElementById("modal-history").classList.remove("hidden");
  }

  function renderMacroDropdown() {
    for (const key of ["mortgage", "vacancy", "cycle"]) {
      const btn = document.getElementById(`btn-dd-${key}`);
      const panel = document.getElementById(`dd-${key}`);
      const isOpen = openDropdown === key;
      btn.classList.toggle("open", isOpen);
      btn.setAttribute("aria-expanded", String(isOpen));
      panel.classList.toggle("hidden", !isOpen);
    }
    if (!openDropdown) {
      return;
    }

    const hist = state.history;
    const recent = hist.slice(-48);

    if (openDropdown === "mortgage") {
      const rates = recent.map((h) => h.rate);
      const minR = Math.min(...rates);
      const maxR = Math.max(...rates);
      const avgR = rates.reduce((a, b) => a + b, 0) / Math.max(1, rates.length);
      const rows = hist.slice(-12).reverse().map((h, i, arr) => {
        const prev = arr[i + 1];
        const bps = prev ? Math.round((h.rate - prev.rate) * 10000) : 0;
        const cls = bps < 0 ? "emerald" : bps > 0 ? "red" : "muted";
        const deltaStr = prev ? `${bps > 0 ? "+" : ""}${bps} bps` : "—";
        return `<tr><td class="mono muted">${h.label}</td><td class="num mono bold">${(h.rate * 100).toFixed(2)}%</td><td class="num mono ${cls}">${deltaStr}</td></tr>`;
      }).join("");

      const ddEl = document.getElementById("dd-mortgage");
      ddEl.innerHTML = `
        <div class="dd-head">
          <span class="dd-title">30-Year Fixed Rate History</span>
          <span class="muted mono">${hist.length}m tracked</span>
        </div>
        <div class="dd-chart" id="dd-chart-mortgage"></div>
        <div class="dd-stats">
          <div class="dd-stat"><div class="k">Now</div><div class="v mono">${(state.macro.mortgageRate * 100).toFixed(2)}%</div></div>
          <div class="dd-stat"><div class="k">Min</div><div class="v mono emerald">${(minR * 100).toFixed(2)}%</div></div>
          <div class="dd-stat"><div class="k">Max</div><div class="v mono red">${(maxR * 100).toFixed(2)}%</div></div>
          <div class="dd-stat"><div class="k">Avg</div><div class="v mono">${(avgR * 100).toFixed(2)}%</div></div>
        </div>
        <div class="dd-table-wrap">
          <table class="dd-table">
            <thead><tr><th>Month</th><th class="num">30Y Rate</th><th class="num">MoM Δ</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
      renderInteractiveChart(
        document.getElementById("dd-chart-mortgage"),
        recent.map((h) => ({ label: h.label, v: h.rate })),
        { width: 280, height: 108, color: "#38bdf8", fmt: (v) => `${(v * 100).toFixed(2)}%`, padL: 44 }
      );
    } else if (openDropdown === "vacancy") {
      const vacs = recent.map((h) => h.vacancy !== undefined ? h.vacancy : state.macro.cityVacancy);
      const minV = Math.min(...vacs);
      const maxV = Math.max(...vacs);
      const avgV = vacs.reduce((a, b) => a + b, 0) / Math.max(1, vacs.length);
      const distBars = state.districts.map((d) => {
        const wPct = Math.min(100, Math.round((d.currentVacancy / 0.12) * 100));
        return `<div class="dd-dist-row"><span style="width:105px">${d.name}</span><div class="dd-dist-bar-wrap"><div class="dd-dist-bar" style="width:${wPct}%"></div></div><span class="mono" style="width:36px;text-align:right">${fmtPct(d.currentVacancy)}</span></div>`;
      }).join("");
      const rows = hist.slice(-10).reverse().map((h) => {
        const v = h.vacancy !== undefined ? h.vacancy : state.macro.cityVacancy;
        return `<tr><td class="mono muted">${h.label}</td><td class="num mono bold">${fmtPct(v)}</td><td class="num muted">${h.cyclePhase || state.macro.cyclePhase}</td></tr>`;
      }).join("");

      const ddEl = document.getElementById("dd-vacancy");
      ddEl.innerHTML = `
        <div class="dd-head">
          <span class="dd-title">Citywide Vacancy History</span>
          <span class="muted mono">${hist.length}m tracked</span>
        </div>
        <div class="dd-chart" id="dd-chart-vacancy"></div>
        <div class="dd-stats">
          <div class="dd-stat"><div class="k">Now</div><div class="v mono">${fmtPct(state.macro.cityVacancy)}</div></div>
          <div class="dd-stat"><div class="k">Min</div><div class="v mono emerald">${fmtPct(minV)}</div></div>
          <div class="dd-stat"><div class="k">Max</div><div class="v mono red">${fmtPct(maxV)}</div></div>
          <div class="dd-stat"><div class="k">Avg</div><div class="v mono">${fmtPct(avgV)}</div></div>
        </div>
        <div class="dd-dist-list">${distBars}</div>
        <div class="dd-table-wrap">
          <table class="dd-table">
            <thead><tr><th>Month</th><th class="num">Vacancy</th><th class="num">Cycle</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
      renderInteractiveChart(
        document.getElementById("dd-chart-vacancy"),
        recent.map((h) => ({ label: h.label, v: h.vacancy !== undefined ? h.vacancy : state.macro.cityVacancy })),
        { width: 280, height: 108, color: "#f59e0b", fmt: fmtPct, padL: 40 }
      );
    } else if (openDropdown === "cycle") {
      const phaseDescriptions = {
        Recovery: "Rents stabilizing, rates easing, solid window to acquire value-add deals.",
        Expansion: "Strong appreciation and low vacancy; sellers hold firm on asking price.",
        Overheated: "High valuations and tighter cap rates; be cautious with high LTV leverage.",
        "Rate Hike": "Rising borrowing costs cool demand; sellers start accepting discounts.",
        Correction: "Higher vacancy and dipping values; cash reserves unlock distressed bargains.",
      };
      const stripHtml = recent.map((h) => {
        const p = h.cyclePhase || state.macro.cyclePhase;
        const cls = `phase-${p.replace(/\s+/g, "")}`;
        return `<div class="phase-seg ${cls}" title="${h.label}: ${p}"></div>`;
      }).join("");

      // Extract phase transition checkpoints (always include start + every transition + latest)
      const transitions = [];
      for (let i = 0; i < hist.length; i++) {
        const cur = hist[i].cyclePhase || state.macro.cyclePhase;
        const prev = i > 0 ? (hist[i - 1].cyclePhase || state.macro.cyclePhase) : null;
        if (i === 0 || cur !== prev || i === hist.length - 1) {
          transitions.push(hist[i]);
        }
      }
      const rows = transitions.slice(-12).reverse().map((h) => {
        const p = h.cyclePhase || state.macro.cyclePhase;
        const tone = p === "Expansion" || p === "Recovery" ? "emerald" : p === "Correction" ? "red" : "amber";
        return `<tr><td class="mono muted">${h.label}</td><td class="bold ${tone}">${p}</td><td class="num mono">${(h.rate * 100).toFixed(2)}%</td><td class="num mono">${fmtPct(h.vacancy !== undefined ? h.vacancy : state.macro.cityVacancy)}</td></tr>`;
      }).join("");

      document.getElementById("dd-cycle").innerHTML = `
        <div class="dd-head">
          <span class="dd-title">Market Cycle Timeline</span>
          <span class="pill cyan">${state.macro.cyclePhase}</span>
        </div>
        <div class="phase-strip">${stripHtml}</div>
        <p class="hint-text">${phaseDescriptions[state.macro.cyclePhase] || ""}</p>
        <div class="dd-table-wrap">
          <table class="dd-table">
            <thead><tr><th>Month</th><th>Phase</th><th class="num">30Y</th><th class="num">Vac</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    }
  }

  function renderHeatmap() {
    for (const d of state.districts) {
      const group = document.getElementById(`dist-${d.id}`);
      const valText = document.getElementById(`map-val-${d.id}`);
      if (!group || !valText) {
        continue;
      }
      group.classList.toggle("selected", selectedDistrict === d.id);

      let t = 0.5;
      if (heatmapMetric === "cap") {
        valText.textContent = fmtPct(d.currentCap);
        t = (d.currentCap - 0.05) / 0.05;
      } else if (heatmapMetric === "vac") {
        valText.textContent = fmtPct(d.currentVacancy);
        t = 1 - (d.currentVacancy - 0.02) / 0.08;
      } else {
        const g = d.appreciationAnnual + d.catalystBonus;
        valText.textContent = `+${fmtPct(g)}/yr`;
        t = (g - 0.025) / 0.04;
      }
      t = Math.max(0, Math.min(1, t));
      const r = Math.round(28 + (16 - 28) * t);
      const g = Math.round(52 + (175 - 52) * t);
      const b = Math.round(88 + (120 - 88) * t);
      group.querySelector("path").setAttribute("fill", `rgba(${r}, ${g}, ${b}, 0.52)`);
    }

    // Draw glowing cyan pins for owned properties on the map
    const pinsEl = document.getElementById("map-pins");
    pinsEl.innerHTML = "";
    for (const p of state.portfolio) {
      const b = DIST_BOUNDS[p.districtId];
      if (!b) {
        continue;
      }
      const cx = Math.round(b.x0 + p.pinX * b.w);
      const cy = Math.round(b.y0 + p.pinY * b.h);
      const ns = "http://www.w3.org/2000/svg";
      const circle = document.createElementNS(ns, "circle");
      circle.setAttribute("cx", String(cx));
      circle.setAttribute("cy", String(cy));
      circle.setAttribute("r", p.rehabMonthsLeft > 0 ? "5" : "4.5");
      circle.setAttribute("fill", p.rehabMonthsLeft > 0 ? "#f59e0b" : "#38bdf8");
      circle.setAttribute("stroke", "#080c14");
      circle.setAttribute("stroke-width", "1.5");
      pinsEl.appendChild(circle);
    }

    const hint = document.getElementById("map-filter-hint");
    if (selectedDistrict) {
      const d = state.districts.find((x) => x.id === selectedDistrict);
      hint.textContent = `Filtered: ${d ? d.name : ""} (click again to clear)`;
    } else {
      hint.textContent = "Click any district to filter listings";
    }
  }

  function renderChart() {
    const canvas = document.getElementById("perf-canvas");
    const rect = canvas.parentElement.getBoundingClientRect();
    const w = Math.max(280, Math.floor(rect.width));
    const h = Math.max(180, Math.floor(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, w, h);

    const data = state.history.slice(-chartRange);
    const padL = 54;
    const padR = 54;
    const padT = 16;
    const padB = 26;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    const cCyan = isLight ? "#0284c7" : "#38bdf8";
    const cEmerald = isLight ? "#059669" : "#10b981";
    const cGrid = isLight ? "rgba(15, 23, 42, 0.12)" : "rgba(148, 163, 184, 0.12)";

    // Horizontal gridlines
    ctx.strokeStyle = cGrid;
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = padT + (plotH * i) / 4;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
    }

    if (data.length < 2) {
      ctx.fillStyle = "#64748b";
      ctx.font = "600 12px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Advance months (1× / +1 Mo) to plot Net Worth & Cash Flow history", w / 2, h / 2);
      return;
    }

    const nwVals = data.map((d) => d.netWorth);
    const cfVals = data.map((d) => d.cashFlow);
    const minNw = Math.min(...nwVals) * 0.92;
    const maxNw = Math.max(...nwVals, minNw + 50000) * 1.06;
    const minCf = Math.min(0, ...cfVals) * 1.1;
    const maxCf = Math.max(1000, ...cfVals) * 1.15;

    const xFor = (i) => padL + (i / (data.length - 1)) * plotW;
    const yNw = (v) => padT + plotH - ((v - minNw) / Math.max(1, maxNw - minNw)) * plotH;
    const yCf = (v) => padT + plotH - ((v - minCf) / Math.max(1, maxCf - minCf)) * plotH;

    // Left axis labels (Net Worth) & Right axis labels (Cash Flow)
    ctx.font = "600 10px sans-serif";
    for (let i = 0; i <= 4; i++) {
      const y = padT + (plotH * i) / 4;
      const nwTick = maxNw - ((maxNw - minNw) * i) / 4;
      const cfTick = maxCf - ((maxCf - minCf) * i) / 4;
      ctx.fillStyle = cCyan;
      ctx.textAlign = "right";
      ctx.fillText(nwTick >= 1000000 ? `$${(nwTick / 1000000).toFixed(2)}M` : `$${Math.round(nwTick / 1000)}k`, padL - 6, y + 3);
      ctx.fillStyle = cEmerald;
      ctx.textAlign = "left";
      ctx.fillText(`${cfTick >= 0 ? "+" : "-"}$${Math.abs(Math.round(cfTick)).toLocaleString()}`, w - padR + 6, y + 3);
    }

    // X-axis date ticks
    ctx.fillStyle = "#64748b";
    ctx.textAlign = "center";
    const tickCount = Math.min(5, data.length);
    for (let t = 0; t < tickCount; t++) {
      const idx = Math.round((t / (tickCount - 1)) * (data.length - 1));
      ctx.fillText(data[idx].label, xFor(idx), h - 8);
    }

    // Draw Emerald Cash Flow area + line
    ctx.beginPath();
    data.forEach((d, i) => {
      const x = xFor(i);
      const y = yCf(d.cashFlow);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = cEmerald;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Draw Cyan Net Worth line
    ctx.beginPath();
    data.forEach((d, i) => {
      const x = xFor(i);
      const y = yNw(d.netWorth);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = cCyan;
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Endpoint dots
    const last = data[data.length - 1];
    ctx.fillStyle = cCyan;
    ctx.beginPath();
    ctx.arc(xFor(data.length - 1), yNw(last.netWorth), 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = cEmerald;
    ctx.beginPath();
    ctx.arc(xFor(data.length - 1), yCf(last.cashFlow), 4, 0, Math.PI * 2);
    ctx.fill();

    // Interactive hover crosshair & (x, y) tooltip box!
    if (perfHoverIdx !== null && perfHoverIdx >= 0 && perfHoverIdx < data.length) {
      const pt = data[perfHoverIdx];
      const hx = xFor(perfHoverIdx);
      const hyNw = yNw(pt.netWorth);
      const hyCf = yCf(pt.cashFlow);

      ctx.save();
      ctx.strokeStyle = isLight ? "rgba(15, 23, 42, 0.35)" : "rgba(226, 232, 240, 0.35)";
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      // Highlighted data point rings
      ctx.fillStyle = cCyan;
      ctx.strokeStyle = isLight ? "#ffffff" : "#080c14";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(hx, hyNw, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = cEmerald;
      ctx.beginPath();
      ctx.arc(hx, hyCf, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Floating tooltip card
      const lines = [
        pt.label,
        `Net Worth: ${fmtMoney(pt.netWorth)}`,
        `Cash Flow: ${fmtSignedMoney(pt.cashFlow)}/mo`,
      ];
      ctx.font = "700 11px sans-serif";
      const boxW = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 20;
      const boxH = 56;
      const bx = hx + 12 + boxW > w - padR ? Math.max(padL + 4, hx - boxW - 12) : hx + 12;
      const by = padT + 6;

      ctx.fillStyle = isLight ? "rgba(15, 23, 42, 0.94)" : "rgba(11, 19, 34, 0.95)";
      ctx.strokeStyle = cCyan;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 7);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = "left";
      ctx.fillStyle = "#94a3b8";
      ctx.fillText(lines[0], bx + 10, by + 16);
      ctx.fillStyle = "#38bdf8";
      ctx.fillText(lines[1], bx + 10, by + 32);
      ctx.fillStyle = "#10b981";
      ctx.fillText(lines[2], bx + 10, by + 48);
      ctx.restore();
    }
  }

  function renderPortfolio() {
    const tbody = document.getElementById("portfolio-tbody");
    tbody.innerHTML = "";
    if (state.portfolio.length === 0) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="7">No properties owned yet. Click <strong>Underwrite →</strong> on an active listing to make your first acquisition.</td></tr>`;
      return;
    }

    for (const p of state.portfolio) {
      const tr = document.createElement("tr");
      const equity = Math.round(p.value - p.loanBalance);
      const ltv = p.value > 0 ? p.loanBalance / p.value : 0;
      const eqPct = p.value > 0 ? equity / p.value : 1;
      const refi = Sim.previewRefinance(state, p);
      const ph = p.history && p.history.length > 0
        ? p.history.slice(-24)
        : [{ value: p.value, equity, ltv, cashFlow: p.lastMonthlyCashFlow }];

      const valSpark = buildSparklineSvg(ph.map((s) => s.value), { width: 66, height: 18, color: "#cbd5e1", area: true });
      const eqSpark = buildSparklineSvg(ph.map((s) => s.equity), { width: 66, height: 18, color: "#38bdf8", area: true });
      const ltvSpark = buildSparklineSvg(ph.map((s) => s.ltv), { width: 66, height: 18, color: "#f59e0b", area: false });
      const cfSpark = buildSparklineSvg(ph.map((s) => s.cashFlow), {
        width: 66,
        height: 18,
        color: p.lastMonthlyCashFlow >= 0 ? "#10b981" : "#f43f5e",
        area: true,
        zeroLine: true,
      });

      let statusHtml = `<span class="pill emerald">Leased</span>`;
      if (p.rehabMonthsLeft > 0) {
        statusHtml = `<span class="pill warn">Rehab ${p.rehabTotalMonths - p.rehabMonthsLeft}/${p.rehabTotalMonths}m</span>`;
      } else if (refi.eligible) {
        statusHtml = `<span class="pill cyan">Refi Ready</span>`;
      } else if (p.occupiedUnits < p.units) {
        statusHtml = `<span class="pill warn">${p.units - p.occupiedUnits} Vacant</span>`;
      }

      const acquiredMonth = typeof p.acquiredMonth === "number" ? p.acquiredMonth : state.month;
      const monthsOwned = Math.max(0, state.month - acquiredMonth);

      tr.innerHTML = `
        <td>
          <div class="bold">${p.address} — ${p.typeLabel}</div>
          <div class="muted">${p.districtName} · Cond ${Math.round(p.condition)}% · <span class="mono" title="Acquired ${Sim.formatMonth(acquiredMonth)}">Owned ${Sim.formatDuration(monthsOwned)}</span></div>
        </td>
        <td class="num mono">${p.units}</td>
        <td class="num">
          <div class="cell-metric">
            <span class="mono bold">${fmtMoney(p.value)}</span>
            <button class="spark-btn cell-spark" data-prop-hist="value" title="Inspect Value History">${valSpark}</button>
          </div>
        </td>
        <td class="num">
          <div class="cell-metric">
            <span class="mono bold cyan">${fmtMoney(equity)} <span class="cell-sub">(${Math.round(eqPct * 100)}%)</span></span>
            <button class="spark-btn cell-spark" data-prop-hist="equity" title="Inspect Equity History">${eqSpark}</button>
          </div>
        </td>
        <td class="num">
          <div class="cell-metric">
            <span class="mono">${Math.round(ltv * 100)}% ${p.loanBalance > 0
              ? `<span class="cell-sub ${p.loanType === "brrrr" ? "amber" : ""}">@ ${(p.loanRate * 100).toFixed(2)}%${p.loanType === "brrrr" ? " IO" : ""}</span>`
              : `<span class="cell-sub emerald">Debt-Free</span>`}</span>
            <button class="spark-btn cell-spark" data-prop-hist="ltv" title="Inspect LTV History">${ltvSpark}</button>
          </div>
        </td>
        <td class="num">
          <div class="cell-metric">
            <span class="mono bold ${p.lastMonthlyCashFlow >= 0 ? "emerald" : "red"}">${fmtSignedMoney(p.lastMonthlyCashFlow)}/mo</span>
            <button class="spark-btn cell-spark" data-prop-hist="cashFlow" title="Inspect Cash Flow History">${cfSpark}</button>
          </div>
        </td>
        <td>${statusHtml}</td>
      `;
      tr.querySelectorAll("[data-prop-hist]").forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const metric = btn.dataset.propHist;
          const propId = p.id;
          openHistoryModal(() => {
            const cur = state.portfolio.find((x) => x.id === propId);
            if (!cur) return null;
            const hist = cur.history || [];
            const cfg = {
              value: { label: "Market Value", color: "#cbd5e1", fmt: fmtMoney, zeroLine: false },
              equity: { label: "Property Equity", color: "#38bdf8", fmt: fmtMoney, zeroLine: false },
              ltv: { label: "Loan-to-Value (LTV)", color: "#f59e0b", fmt: fmtPct, zeroLine: false },
              cashFlow: { label: "Monthly Cash Flow", color: "#10b981", fmt: (v) => `${fmtSignedMoney(v)}/mo`, zeroLine: true },
            }[metric];
            return {
              title: `${cur.address} — ${cfg.label}`,
              subtitle: `${cur.districtName} · ${cur.typeLabel} (${cur.units}u)`,
              points: hist.map((h) => ({ label: h.label, v: h[metric] })),
              color: cfg.color,
              fmt: cfg.fmt,
              zeroLine: cfg.zeroLine,
            };
          });
        };
      });
      tr.onclick = () => {
        activePropId = p.id;
        renderManageModal();
        document.getElementById("modal-manage").classList.remove("hidden");
      };
      tbody.appendChild(tr);
    }
  }

  function renderListings() {
    const listEl = document.getElementById("listings-list");
    const filterLabel = document.getElementById("listings-filter-label");
    let items = state.listings.slice();
    if (selectedDistrict) {
      items = items.filter((l) => l.districtId === selectedDistrict);
      const d = state.districts.find((x) => x.id === selectedDistrict);
      filterLabel.textContent = d ? d.name : "Filtered";
    } else {
      filterLabel.textContent = "All Districts";
    }

    const enriched = items.map((l) => ({
      listing: l,
      uw: Sim.underwriteDeal(state, l, { offerPrice: l.askingPrice, financing: "fixed30", rehabScope: "none" }),
    }));

    enriched.sort((a, b) => {
      if (listingsSort === "price") return a.listing.askingPrice - b.listing.askingPrice;
      if (listingsSort === "cf") return b.uw.monthlyCashFlow - a.uw.monthlyCashFlow;
      return b.uw.capRate - a.uw.capRate;
    });

    listEl.innerHTML = "";
    if (enriched.length === 0) {
      listEl.innerHTML = `<div class="muted" style="padding:18px;text-align:center;">No active listings in this district this month. Advance time or clear the district filter.</div>`;
      return;
    }

    for (const { listing, uw } of enriched) {
      const card = document.createElement("div");
      card.className = "listing-card";
      const tagClass = listing.conditionTag === "Distressed"
        ? "warn"
        : listing.conditionTag === "Value-Add"
          ? "cyan"
          : "emerald";

      card.innerHTML = `
        <div class="listing-top">
          <span class="listing-addr">${listing.address} — ${listing.typeLabel}</span>
          <span class="pill ${tagClass}">${listing.conditionTag}</span>
        </div>
        <div class="listing-top">
          <span class="listing-price mono">${fmtMoney(listing.askingPrice)}</span>
          <span class="listing-cf mono ${uw.monthlyCashFlow >= 0 ? "emerald" : "red"}">${fmtSignedMoney(uw.monthlyCashFlow)}/mo</span>
        </div>
        <div class="listing-meta">
          <span>${listing.districtName} · ${listing.units}u · Cond ${listing.condition}%</span>
          <span class="mono">Est. Cap <strong>${fmtPct(uw.capRate)}</strong></span>
        </div>
        <div class="listing-meta">
          <span class="mono">20% Cash Req: ${fmtMoney(uw.cashRequired)}</span>
          <button class="btn-underwrite">Underwrite →</button>
        </div>
      `;
      card.querySelector(".btn-underwrite").onclick = () => openUnderwriteModal(listing.id);
      listEl.appendChild(card);
    }
  }

  function renderNews() {
    const ul = document.getElementById("news-feed");
    ul.innerHTML = "";
    for (const item of state.news.slice(0, 14)) {
      const li = document.createElement("li");
      li.className = `news-item ${item.tone}`;
      li.innerHTML = `<span class="news-date mono">${item.dateLabel}</span>${item.text}`;
      ul.appendChild(li);
    }
  }

  // ==================== DEAL UNDERWRITING MODAL ====================

  function openUnderwriteModal(listingId) {
    const listing = state.listings.find((l) => l.id === listingId);
    if (!listing) {
      return;
    }
    activeListingId = listingId;
    uwFinancing = "fixed30";
    uwRehab = listing.conditionTag === "Distressed" ? "cosmetic" : "none";

    const slider = document.getElementById("uw-offer-slider");
    slider.value = "96";
    document.getElementById("uw-error").classList.add("hidden");

    renderUnderwriteModal();
    document.getElementById("modal-underwrite").classList.remove("hidden");
  }

  function renderUnderwriteModal() {
    const listing = state.listings.find((l) => l.id === activeListingId);
    if (!listing) {
      closeUnderwriteModal();
      return;
    }
    const sliderPct = Number(document.getElementById("uw-offer-slider").value) / 100;
    const offerPrice = Math.round((listing.askingPrice * sliderPct) / 1000) * 1000;
    const uw = Sim.underwriteDeal(state, listing, {
      offerPrice,
      financing: uwFinancing,
      rehabScope: uwRehab,
    });

    document.getElementById("uw-title").textContent = `${listing.address} — ${listing.typeLabel}`;
    document.getElementById("uw-subtitle").textContent = `${listing.districtName} · ${listing.units} Units · Condition ${listing.condition}% (${listing.conditionTag})`;
    document.getElementById("uw-asking-ref").textContent = `${fmtMoney(listing.askingPrice)} Asking`;
    document.getElementById("uw-offer-val").textContent = fmtMoney(uw.offerPrice);

    const accEl = document.getElementById("uw-accept-prob");
    const accPct = Math.round(uw.acceptanceProb * 100);
    accEl.textContent = `${accPct}% Seller Accept`;
    accEl.className = `pill ${accPct >= 75 ? "emerald" : accPct >= 45 ? "warn" : "bad"}`;

    document.querySelectorAll("#uw-fin-pills .sel-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.fin === uwFinancing);
    });
    document.querySelectorAll("#uw-rehab-pills .sel-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.rehab === uwRehab);
    });

    document.getElementById("uw-rehab-cosmetic").textContent = `Cosmetic (${fmtMoney(Sim.REHAB_SCOPES.cosmetic.costPerUnit * listing.units)})`;
    document.getElementById("uw-rehab-full").textContent = `Full Gut (${fmtMoney(Sim.REHAB_SCOPES.full.costPerUnit * listing.units)})`;

    document.getElementById("uw-fin-hint").textContent = uwFinancing === "fixed30"
      ? `20% down, 30Y fixed at ${(state.macro.mortgageRate * 100).toFixed(2)}%. Standard buy-and-hold.`
      : uwFinancing === "brrrr"
        ? `15% down + rehab rolled into interest-only bridge loan (${((state.macro.mortgageRate + 0.0225) * 100).toFixed(2)}%). Refinance after rehab!`
        : "100% cash purchase: zero debt service and +16% seller acceptance boost.";

    document.getElementById("uw-rehab-hint").textContent = uwRehab === "none"
      ? "Immediate rent collection at current condition."
      : `Takes ${uw.rehabMonths} months offline during renovation, then lifts ARV & rent.`;

    document.getElementById("pf-cash").textContent = fmtMoney(uw.cashRequired);
    document.getElementById("pf-loan").textContent = uw.loanAmount > 0
      ? `${fmtMoney(uw.loanAmount)} @ ${(uw.loanRate * 100).toFixed(2)}%`
      : "None (All Cash)";
    document.getElementById("pf-arv").textContent = fmtMoney(uw.postRehabArv);
    document.getElementById("pf-cap").textContent = fmtPct(uw.capRate);

    const cocEl = document.getElementById("pf-coc");
    cocEl.textContent = fmtPct(uw.cashOnCash);
    cocEl.className = `mono ${uw.cashOnCash >= 0.08 ? "emerald" : uw.cashOnCash >= 0 ? "amber" : "red"}`;

    const dscrEl = document.getElementById("pf-dscr");
    dscrEl.textContent = Number.isFinite(uw.dscr) ? `${uw.dscr.toFixed(2)}x` : "∞ (Debt Free)";
    dscrEl.className = `mono ${uw.dscr >= 1.25 ? "emerald" : uw.dscr >= 1.0 ? "amber" : "red"}`;

    const cfEl = document.getElementById("pf-cf");
    cfEl.textContent = `${fmtSignedMoney(uw.monthlyCashFlow)}/mo`;
    cfEl.className = `pf-cf-val mono ${uw.monthlyCashFlow >= 0 ? "emerald" : "red"}`;

    const submitBtn = document.getElementById("uw-submit");
    const canAfford = state.cash >= uw.cashRequired;
    submitBtn.disabled = !canAfford;
    submitBtn.textContent = canAfford ? "Submit Offer →" : `Need ${fmtMoney(uw.cashRequired - state.cash)} More Cash`;
  }

  function closeUnderwriteModal() {
    activeListingId = null;
    document.getElementById("modal-underwrite").classList.add("hidden");
  }

  // ==================== PROPERTY MANAGEMENT MODAL ====================

  function renderManageModal() {
    const prop = state.portfolio.find((p) => p.id === activePropId);
    if (!prop) {
      closeManageModal();
      return;
    }

    const equity = prop.value - prop.loanBalance;
    const ltv = prop.value > 0 ? prop.loanBalance / prop.value : 0;

    const acquiredMonth = typeof prop.acquiredMonth === "number" ? prop.acquiredMonth : state.month;
    const monthsOwned = Math.max(0, state.month - acquiredMonth);

    document.getElementById("mg-title").textContent = `${prop.address} — ${prop.typeLabel}`;
    document.getElementById("mg-subtitle").textContent = `${prop.districtName} · ${prop.units} Units · Owned ${Sim.formatDuration(monthsOwned)} (since ${Sim.formatMonth(acquiredMonth)}) · Loan: ${prop.loanType.toUpperCase()} (${(prop.loanRate * 100).toFixed(2)}%)`;

    document.getElementById("mg-stats").innerHTML = `
      <div class="mg-stat"><div class="k">Market Value</div><div class="v mono">${fmtMoney(prop.value)}</div></div>
      <div class="mg-stat"><div class="k">Equity</div><div class="v mono cyan">${fmtMoney(equity)}</div></div>
      <div class="mg-stat"><div class="k">Loan / LTV</div><div class="v mono">${fmtMoney(prop.loanBalance)} (${Math.round(ltv * 100)}%)</div></div>
      <div class="mg-stat"><div class="k">Condition</div><div class="v mono">${Math.round(prop.condition)}%</div></div>
    `;

    document.querySelectorAll("#mg-rent-pills .sel-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.rent === prop.rentStrategy);
    });

    const cosCost = Sim.REHAB_SCOPES.cosmetic.costPerUnit * prop.units;
    const fullCost = Sim.REHAB_SCOPES.full.costPerUnit * prop.units;
    const btnCos = document.getElementById("mg-btn-cosmetic");
    const btnFull = document.getElementById("mg-btn-full");
    btnCos.textContent = `Cosmetic (${fmtMoney(cosCost)})`;
    btnFull.textContent = `Full Gut (${fmtMoney(fullCost)})`;

    if (prop.rehabMonthsLeft > 0) {
      document.getElementById("mg-rehab-info").textContent = `Renovation in progress: ${prop.rehabMonthsLeft} month(s) remaining.`;
      btnCos.disabled = true;
      btnFull.disabled = true;
    } else {
      document.getElementById("mg-rehab-info").textContent = "Upgrade units to boost appraised ARV and rent roll.";
      btnCos.disabled = prop.condition >= Sim.REHAB_SCOPES.cosmetic.conditionTarget || state.cash < cosCost;
      btnFull.disabled = prop.condition >= Sim.REHAB_SCOPES.full.conditionTarget || state.cash < fullCost;
    }

    const refi = Sim.previewRefinance(state, prop);
    const btnRefi = document.getElementById("mg-btn-refi");
    if (refi.eligible) {
      document.getElementById("mg-refi-info").textContent = `New 30Y @ ${(refi.newRate * 100).toFixed(2)}% · Cash Out: ${fmtSignedMoney(refi.cashOut)} · New CF: ${fmtSignedMoney(refi.newCashFlow)}/mo`;
      btnRefi.disabled = false;
    } else {
      document.getElementById("mg-refi-info").textContent = prop.rehabMonthsLeft > 0
        ? "Finish active rehab before refinancing."
        : "Build more equity (via appreciation, paydown, or rehab) to unlock 75% LTV cash-out refi.";
      btnRefi.disabled = true;
    }

    const netSell = prop.value - prop.loanBalance - Math.round(prop.value * 0.06);
    document.getElementById("mg-sell-info").textContent = `Est. Net Sale Proceeds (after 6% fee): ${fmtMoney(netSell)}`;
  }

  function closeManageModal() {
    activePropId = null;
    document.getElementById("modal-manage").classList.add("hidden");
  }

  // ==================== EVENT LISTENERS ====================

  function applyStartingCash(amount) {
    const res = Sim.setStartingCash(state, amount);
    if (!res.ok) return;
    persistState();
    renderAll();
  }

  document.getElementById("kpi-cash-sub").onclick = (e) => {
    e.stopPropagation();
    if (!Sim.canTuneStartingCash(state)) return;
    openDropdown = null;
    startCashOpen = !startCashOpen;
    renderTopAndKpis();
    renderMacroDropdown();
  };

  document.querySelectorAll("#start-cash-presets .sel-pill").forEach((btn) => {
    btn.onclick = () => applyStartingCash(Number(btn.dataset.cash));
  });

  document.getElementById("start-cash-slider").oninput = (e) => {
    applyStartingCash(Number(e.target.value));
  };

  const startCashInput = document.getElementById("start-cash-input");
  startCashInput.oninput = () => {
    const val = Number(startCashInput.value);
    if (Number.isFinite(val) && val >= Sim.MIN_STARTING_CASH && val <= Sim.MAX_STARTING_CASH) {
      applyStartingCash(val);
    }
  };
  startCashInput.onchange = () => {
    const val = Number(startCashInput.value);
    if (Number.isFinite(val)) {
      applyStartingCash(val);
    }
    startCashInput.value = String(state.startingCash);
  };
  startCashInput.onkeydown = (e) => {
    if (e.key === "Enter") {
      startCashInput.blur();
      startCashOpen = false;
      renderTopAndKpis();
    }
  };

  document.getElementById("start-cash-done").onclick = () => {
    const val = Number(startCashInput.value);
    if (Number.isFinite(val)) {
      applyStartingCash(val);
    }
    startCashOpen = false;
    renderTopAndKpis();
  };

  document.querySelectorAll(".macro-trigger").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      startCashOpen = false;
      const key = btn.dataset.dd;
      openDropdown = openDropdown === key ? null : key;
      renderTopAndKpis();
      renderMacroDropdown();
    };
  });

  document.addEventListener("click", (e) => {
    if (openDropdown && !e.target.closest(".macro-item")) {
      openDropdown = null;
      renderMacroDropdown();
    }
    if (startCashOpen && !e.target.closest(".kpi-cash-card")) {
      startCashOpen = false;
      renderTopAndKpis();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (openDropdown) {
        openDropdown = null;
        renderMacroDropdown();
      }
      if (startCashOpen) {
        startCashOpen = false;
        renderTopAndKpis();
      }
      activeHistorySpec = null;
      document.getElementById("modal-history").classList.add("hidden");
      document.getElementById("modal-help").classList.add("hidden");
    }
  });

  // Clickable KPI & Cap Rate graphical history widgets
  document.querySelectorAll("[data-kpi-hist]").forEach((btn) => {
    btn.onclick = () => {
      const field = btn.dataset.kpiHist;
      const specs = {
        cash: { title: "Available Cash History", subtitle: "Liquid reserves over time", color: "#94a3b8", fmt: fmtMoney, zeroLine: false },
        netWorth: { title: "Total Net Worth History", subtitle: "Cash + property equity minus debt", color: "#38bdf8", fmt: fmtMoney, zeroLine: false },
        cashFlow: { title: "Net Monthly Cash Flow History", subtitle: "Portfolio monthly passive income", color: "#10b981", fmt: (v) => `${fmtSignedMoney(v)}/mo`, zeroLine: true },
        doors: { title: "Total Doors History", subtitle: "Owned residential units over time", color: "#a78bfa", fmt: (v) => `${Math.round(v)} units`, zeroLine: false },
        portfolioCap: { title: "Portfolio Cap Rate History", subtitle: "Annualized NOI divided by portfolio value", color: "#f59e0b", fmt: fmtPct, zeroLine: false },
      };
      const cfg = specs[field];
      if (!cfg) return;
      openHistoryModal(() => ({
        title: cfg.title,
        subtitle: cfg.subtitle,
        points: state.history.map((h) => ({ label: h.label, v: h[field] || 0 })),
        color: cfg.color,
        fmt: cfg.fmt,
        zeroLine: cfg.zeroLine,
      }));
    };
  });

  document.getElementById("btn-district-hist").onclick = () => {
    const distId = selectedDistrict || state.districts[0].id;
    openHistoryModal(() => {
      const d = state.districts.find((x) => x.id === distId) || state.districts[0];
      const field = heatmapMetric === "vac" ? "vacancy" : heatmapMetric === "growth" ? "valueIndex" : "cap";
      const label = heatmapMetric === "vac" ? "Vacancy Rate" : heatmapMetric === "growth" ? "Property Value Index" : "Market Cap Rate";
      const fmt = heatmapMetric === "growth" ? (v) => `${(v * 100).toFixed(1)} idx` : fmtPct;
      return {
        title: `${d.name} — ${label}`,
        subtitle: d.desc,
        points: (d.history || []).map((h) => ({ label: h.label, v: h[field] })),
        color: heatmapMetric === "vac" ? "#f59e0b" : "#10b981",
        fmt,
        zeroLine: false,
      };
    });
  };

  document.getElementById("hist-close").onclick = () => {
    activeHistorySpec = null;
    document.getElementById("modal-history").classList.add("hidden");
  };
  document.getElementById("modal-history").onclick = (e) => {
    if (e.target.id === "modal-history") {
      activeHistorySpec = null;
      document.getElementById("modal-history").classList.add("hidden");
    }
  };

  document.getElementById("btn-help").onclick = () => {
    document.getElementById("modal-help").classList.remove("hidden");
  };
  document.getElementById("help-close").onclick = () => {
    document.getElementById("modal-help").classList.add("hidden");
  };
  document.getElementById("modal-help").onclick = (e) => {
    if (e.target.id === "modal-help") {
      document.getElementById("modal-help").classList.add("hidden");
    }
  };

  document.querySelectorAll(".speed-btn").forEach((btn) => {
    btn.onclick = () => setSpeed(Number(btn.dataset.speed));
  });

  document.getElementById("btn-step-month").onclick = advanceOneMonthWithAlerts;

  document.getElementById("btn-pm-toggle").onclick = () => {
    const on = Sim.togglePropertyManager(state);
    persistState();
    renderAll();
    showButterbar(
      on
        ? "Property Manager enabled (8% fee · -1.2% vacancy, -22% CapEx repairs)"
        : "Switched back to self-management (0% PM fee)",
      "info"
    );
  };

  document.getElementById("btn-reset").onclick = () => {
    if (state.month > 0 || state.portfolio.length > 0) {
      if (!window.confirm("Start a fresh Estate Desk simulation? Your current saved portfolio will be cleared.")) {
        return;
      }
    }
    setSpeed(0);
    startCashOpen = false;
    state = Sim.createState();
    persistState();
    selectedDistrict = null;
    closeUnderwriteModal();
    closeManageModal();
    renderAll();
  };

  document.getElementById("btn-export-save").onclick = () => {
    const blob = new Blob([Sim.serializeState(state)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `estate-desk-${Sim.formatMonth(state.month).replace(/\s+/g, "-").toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  document.getElementById("btn-import-save").onclick = () => {
    document.getElementById("input-import-file").click();
  };

  document.getElementById("input-import-file").onchange = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const restored = Sim.deserializeState(String(reader.result || ""));
      if (restored) {
        setSpeed(0);
        state = restored;
        persistState();
        document.getElementById("modal-help").classList.add("hidden");
        renderAll();
        showButterbar(`Imported saved portfolio (${Sim.formatMonth(state.month)})`, "info");
      } else {
        window.alert("Invalid Estate Desk save file.");
      }
      e.target.value = "";
    };
    reader.readAsText(file);
  };

  document.querySelectorAll("#heatmap-tabs .seg-btn").forEach((btn) => {
    btn.onclick = () => {
      heatmapMetric = btn.dataset.metric;
      document.querySelectorAll("#heatmap-tabs .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderHeatmap();
    };
  });

  document.querySelectorAll(".district-zone").forEach((g) => {
    g.onclick = () => {
      const id = g.dataset.district;
      selectedDistrict = selectedDistrict === id ? null : id;
      renderHeatmap();
      renderListings();
    };
  });

  document.querySelectorAll("#chart-range-tabs .seg-btn").forEach((btn) => {
    btn.onclick = () => {
      chartRange = Number(btn.dataset.range);
      document.querySelectorAll("#chart-range-tabs .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderChart();
    };
  });

  document.getElementById("listings-sort").onchange = (e) => {
    listingsSort = e.target.value;
    renderListings();
  };

  // Underwrite modal events
  document.getElementById("uw-close").onclick = closeUnderwriteModal;
  document.getElementById("uw-offer-slider").oninput = renderUnderwriteModal;
  document.querySelectorAll("#uw-fin-pills .sel-pill").forEach((b) => {
    b.onclick = () => { uwFinancing = b.dataset.fin; renderUnderwriteModal(); };
  });
  document.querySelectorAll("#uw-rehab-pills .sel-pill").forEach((b) => {
    b.onclick = () => { uwRehab = b.dataset.rehab; renderUnderwriteModal(); };
  });
  document.getElementById("uw-submit").onclick = () => {
    const listing = state.listings.find((l) => l.id === activeListingId);
    if (!listing) return;
    const pct = Number(document.getElementById("uw-offer-slider").value) / 100;
    const offerPrice = Math.round((listing.askingPrice * pct) / 1000) * 1000;
    const res = Sim.submitOffer(state, activeListingId, {
      offerPrice,
      financing: uwFinancing,
      rehabScope: uwRehab,
    });
    if (res.ok) {
      persistState();
      closeUnderwriteModal();
      renderAll();
      const prop = res.property;
      const uw = res.underwriting;
      const rehabNote = uw.rehabMonths > 0 ? ` · ${uw.rehabMonths}m rehab started` : ` · Est. ${fmtSignedMoney(uw.monthlyCashFlow)}/mo`;
      showButterbar(`Deal Closed: ${prop.address} (${prop.typeLabel}) purchased for ${fmtMoney(uw.offerPrice)}${rehabNote}`);
    } else {
      persistState();
      const err = document.getElementById("uw-error");
      err.textContent = res.reason === "offer_rejected"
        ? `Offer rejected! Seller hinted at ~${fmtMoney(res.counterPrice)}. Try raising your bid or offering All Cash.`
        : `Cannot close deal (${res.reason}).`;
      err.classList.remove("hidden");
      renderNews();
    }
  };

  // Manage modal events
  document.getElementById("mg-close").onclick = closeManageModal;
  document.querySelectorAll("#mg-rent-pills .sel-pill").forEach((b) => {
    b.onclick = () => {
      Sim.setRentStrategy(state, activePropId, b.dataset.rent);
      persistState();
      renderManageModal();
    };
  });
  document.getElementById("mg-btn-cosmetic").onclick = () => {
    const prop = state.portfolio.find((p) => p.id === activePropId);
    const res = Sim.startPropertyRehab(state, activePropId, "cosmetic");
    if (res.ok && prop) {
      persistState();
      renderAll();
      showButterbar(`Started Cosmetic rehab at ${prop.address} (${fmtMoney(res.cost)} · 2 months)`, "info");
    }
  };
  document.getElementById("mg-btn-full").onclick = () => {
    const prop = state.portfolio.find((p) => p.id === activePropId);
    const res = Sim.startPropertyRehab(state, activePropId, "full");
    if (res.ok && prop) {
      persistState();
      renderAll();
      showButterbar(`Started Full Gut rehab at ${prop.address} (${fmtMoney(res.cost)} · 4 months)`, "info");
    }
  };
  document.getElementById("mg-btn-refi").onclick = () => {
    const prop = state.portfolio.find((p) => p.id === activePropId);
    const res = Sim.refinanceProperty(state, activePropId);
    if (res.ok && prop) {
      persistState();
      renderAll();
      const note = res.cashOut >= 0
        ? `Pulled ${fmtMoney(res.cashOut)} tax-free`
        : `Locked ${(res.newRate * 100).toFixed(2)}% rate`;
      showButterbar(`Refinanced ${prop.address} at ${(res.newRate * 100).toFixed(2)}% · ${note}`, "good");
    }
  };
  document.getElementById("mg-btn-sell").onclick = () => {
    const prop = state.portfolio.find((p) => p.id === activePropId);
    const addr = prop ? prop.address : "Property";
    const val = prop ? prop.value : 0;
    const res = Sim.sellProperty(state, activePropId);
    if (res.ok) {
      persistState();
      closeManageModal();
      renderAll();
      showButterbar(
        `Sold ${addr} for ${fmtMoney(val)} · Net proceeds: ${fmtSignedMoney(res.netProceeds)}`,
        res.netProceeds >= 0 ? "good" : "warn"
      );
    }
  };

  const butterEl = document.getElementById("butterbar");
  document.getElementById("butterbar-close").onclick = hideButterbar;
  butterEl.addEventListener("pointerenter", () => {
    clearButterTimers();
    butterEl.classList.remove("fading");
  });
  butterEl.addEventListener("pointerleave", scheduleButterFade);

  document.getElementById("theme-select").onchange = (e) => {
    applyTheme(e.target.value);
    renderAll();
  };

  if (mediaLight && mediaLight.addEventListener) {
    mediaLight.addEventListener("change", () => {
      if (themePref === "system") {
        applyTheme("system");
        renderAll();
      }
    });
  }

  const perfCanvas = document.getElementById("perf-canvas");
  perfCanvas.addEventListener("pointermove", (e) => {
    const data = state.history.slice(-chartRange);
    if (data.length < 2) {
      perfHoverIdx = null;
      return;
    }
    const rect = perfCanvas.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const padL = 54;
    const padR = 54;
    const plotW = Math.max(1, rect.width - padL - padR);
    const t = Math.max(0, Math.min(1, (localX - padL) / plotW));
    const idx = Math.round(t * (data.length - 1));
    if (idx !== perfHoverIdx) {
      perfHoverIdx = idx;
      renderChart();
    }
  });
  perfCanvas.addEventListener("pointerleave", () => {
    if (perfHoverIdx !== null) {
      perfHoverIdx = null;
      renderChart();
    }
  });

  window.addEventListener("resize", renderChart);
  applyTheme(themePref);
  persistState();
  renderAll();
})();
