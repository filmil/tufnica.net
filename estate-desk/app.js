// SPDX-License-Identifier: Apache-2.0
// Frontend controller, SVG District Heatmap, Dual-Axis Canvas Chart, and Modals for Estate Desk.

(function () {
  "use strict";

  const Sim = window.EstateSim;

  let state = Sim.createState();
  let speed = 0; // 0 = paused, 1 = 1 mo / 2.2s, 2 = 1 mo / 1.1s, 4 = 1 mo / 0.55s
  let tickTimer = null;
  let heatmapMetric = "cap"; // "cap" | "vac" | "growth"
  let selectedDistrict = null;
  let chartRange = 36;
  let listingsSort = "cap";

  // Active modal contexts
  let activeListingId = null;
  let uwFinancing = "fixed30";
  let uwRehab = "none";
  let activePropId = null;

  const fmtMoney = (n) => {
    const sign = n < 0 ? "-" : "";
    return `${sign}$${Math.abs(Math.round(n)).toLocaleString()}`;
  };
  const fmtSignedMoney = (n) => `${n >= 0 ? "+" : "-"}$${Math.abs(Math.round(n)).toLocaleString()}`;
  const fmtPct = (n) => `${(n * 100).toFixed(1)}%`;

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
      tickTimer = setInterval(() => {
        Sim.advanceMonth(state);
        renderAll();
      }, ms);
    }
  }

  function renderAll() {
    renderTopAndKpis();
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

    // Horizontal gridlines
    ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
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
      ctx.fillStyle = "#38bdf8";
      ctx.textAlign = "right";
      ctx.fillText(nwTick >= 1000000 ? `$${(nwTick / 1000000).toFixed(2)}M` : `$${Math.round(nwTick / 1000)}k`, padL - 6, y + 3);
      ctx.fillStyle = "#10b981";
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
    ctx.strokeStyle = "#10b981";
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Draw Cyan Net Worth line
    ctx.beginPath();
    data.forEach((d, i) => {
      const x = xFor(i);
      const y = yNw(d.netWorth);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Endpoint dots
    const last = data[data.length - 1];
    ctx.fillStyle = "#38bdf8";
    ctx.beginPath();
    ctx.arc(xFor(data.length - 1), yNw(last.netWorth), 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#10b981";
    ctx.beginPath();
    ctx.arc(xFor(data.length - 1), yCf(last.cashFlow), 4, 0, Math.PI * 2);
    ctx.fill();
  }

  function renderPortfolio() {
    const tbody = document.getElementById("portfolio-tbody");
    tbody.innerHTML = "";
    if (state.portfolio.length === 0) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="6">No properties owned yet. Click <strong>Underwrite →</strong> on an active listing to make your first acquisition.</td></tr>`;
      return;
    }

    for (const p of state.portfolio) {
      const tr = document.createElement("tr");
      const ltv = p.value > 0 ? p.loanBalance / p.value : 0;
      const refi = Sim.previewRefinance(state, p);

      let statusHtml = `<span class="pill emerald">Leased</span>`;
      if (p.rehabMonthsLeft > 0) {
        statusHtml = `<span class="pill warn">Rehab ${p.rehabTotalMonths - p.rehabMonthsLeft}/${p.rehabTotalMonths}m</span>`;
      } else if (refi.eligible) {
        statusHtml = `<span class="pill cyan">Refi Ready</span>`;
      } else if (p.occupiedUnits < p.units) {
        statusHtml = `<span class="pill warn">${p.units - p.occupiedUnits} Vacant</span>`;
      }

      tr.innerHTML = `
        <td>
          <div class="bold">${p.address} — ${p.typeLabel}</div>
          <div class="muted">${p.districtName} · Cond ${Math.round(p.condition)}%</div>
        </td>
        <td class="num mono">${p.units}</td>
        <td class="num mono bold">${fmtMoney(p.value)}</td>
        <td class="num mono">${Math.round(ltv * 100)}%</td>
        <td class="num mono bold ${p.lastMonthlyCashFlow >= 0 ? "emerald" : "red"}">${fmtSignedMoney(p.lastMonthlyCashFlow)}/mo</td>
        <td>${statusHtml}</td>
      `;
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

    document.getElementById("mg-title").textContent = `${prop.address} — ${prop.typeLabel}`;
    document.getElementById("mg-subtitle").textContent = `${prop.districtName} · ${prop.units} Units · Loan: ${prop.loanType.toUpperCase()} (${(prop.loanRate * 100).toFixed(2)}%)`;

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

  document.querySelectorAll(".speed-btn").forEach((btn) => {
    btn.onclick = () => setSpeed(Number(btn.dataset.speed));
  });

  document.getElementById("btn-step-month").onclick = () => {
    Sim.advanceMonth(state);
    renderAll();
  };

  document.getElementById("btn-pm-toggle").onclick = () => {
    Sim.togglePropertyManager(state);
    renderAll();
  };

  document.getElementById("btn-reset").onclick = () => {
    setSpeed(0);
    state = Sim.createState();
    selectedDistrict = null;
    closeUnderwriteModal();
    closeManageModal();
    renderAll();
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
      closeUnderwriteModal();
      renderAll();
    } else {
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
      renderManageModal();
    };
  });
  document.getElementById("mg-btn-cosmetic").onclick = () => {
    if (Sim.startPropertyRehab(state, activePropId, "cosmetic").ok) {
      renderAll();
    }
  };
  document.getElementById("mg-btn-full").onclick = () => {
    if (Sim.startPropertyRehab(state, activePropId, "full").ok) {
      renderAll();
    }
  };
  document.getElementById("mg-btn-refi").onclick = () => {
    if (Sim.refinanceProperty(state, activePropId).ok) {
      renderAll();
    }
  };
  document.getElementById("mg-btn-sell").onclick = () => {
    if (Sim.sellProperty(state, activePropId).ok) {
      closeManageModal();
      renderAll();
    }
  };

  window.addEventListener("resize", renderChart);
  renderAll();
})();
