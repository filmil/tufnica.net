// SPDX-License-Identifier: Apache-2.0
// Pure financial & real estate market simulation engine for Estate Desk.
// Works in both browser (window.EstateSim) and Node.js (module.exports).

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.EstateSim = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

  const DISTRICTS = [
    {
      id: "old_town",
      name: "Old Town",
      baseCap: 0.072,
      baseVacancy: 0.045,
      appreciationAnnual: 0.036,
      rentGrowthAnnual: 0.032,
      pricePerUnit: 128000,
      capexFactor: 1.25,
      desc: "Historic brick duplexes & 4-plexes with steady yield and older systems.",
    },
    {
      id: "riverfront",
      name: "Riverfront",
      baseCap: 0.068,
      baseVacancy: 0.034,
      appreciationAnnual: 0.048,
      rentGrowthAnnual: 0.040,
      pricePerUnit: 162000,
      capexFactor: 0.92,
      desc: "Waterfront multi-family & mixed-use corridor with strong appreciation.",
    },
    {
      id: "college_quarter",
      name: "College Quarter",
      baseCap: 0.089,
      baseVacancy: 0.062,
      appreciationAnnual: 0.028,
      rentGrowthAnnual: 0.036,
      pricePerUnit: 112000,
      capexFactor: 1.15,
      desc: "High-yield student rentals with elevated seasonal turnover.",
    },
    {
      id: "industrial_fringe",
      name: "Industrial Fringe",
      baseCap: 0.084,
      baseVacancy: 0.058,
      appreciationAnnual: 0.052,
      rentGrowthAnnual: 0.045,
      pricePerUnit: 104000,
      capexFactor: 1.30,
      desc: "Revitalizing warehouse district packed with value-add & BRRRR deals.",
    },
    {
      id: "suburbs",
      name: "Suburbs",
      baseCap: 0.058,
      baseVacancy: 0.024,
      appreciationAnnual: 0.038,
      rentGrowthAnnual: 0.029,
      pricePerUnit: 215000,
      capexFactor: 0.78,
      desc: "Turnkey single-family & townhomes with ultra-low vacancy.",
    },
  ];

  const STREET_NAMES = [
    "Oak St", "Elm St", "River Rd", "College Ave", "Maple Dr", "Pine Ave",
    "Cedar Ln", "Mill St", "Harbor Blvd", "Walnut Way", "Birch Ct", "Market St",
    "Union Ave", "Franklin St", "Summit Rd", "Linden Pl",
  ];

  const PROPERTY_TYPES = [
    { kind: "sfr", label: "Single Family", units: 1, weight: 0.22 },
    { kind: "duplex", label: "Duplex", units: 2, weight: 0.28 },
    { kind: "triplex", label: "Triplex", units: 3, weight: 0.20 },
    { kind: "fourplex", label: "4-Plex", units: 4, weight: 0.18 },
    { kind: "sixplex", label: "6-Plex", units: 6, weight: 0.08 },
    { kind: "eightplex", label: "8-Plex", units: 8, weight: 0.04 },
  ];

  const REHAB_SCOPES = {
    none: { id: "none", label: "None", months: 0, costPerUnit: 0, arvLift: 0, rentLift: 0, conditionTarget: 0 },
    cosmetic: { id: "cosmetic", label: "Cosmetic", months: 2, costPerUnit: 9500, arvLift: 0.13, rentLift: 0.12, conditionTarget: 86 },
    full: { id: "full", label: "Full Gut", months: 4, costPerUnit: 24000, arvLift: 0.30, rentLift: 0.26, conditionTarget: 99 },
  };

  const RENT_STRATEGIES = {
    conservative: { id: "conservative", label: "Below Market (-5%)", rentMul: 0.95, vacancyDelta: -0.022 },
    market: { id: "market", label: "Market Rate", rentMul: 1.0, vacancyDelta: 0 },
    aggressive: { id: "aggressive", label: "Aggressive (+8%)", rentMul: 1.08, vacancyDelta: 0.045 },
  };

  const MILESTONES = [
    { id: "first_deal", label: "First Acquisition", check: (s) => s.portfolio.length >= 1 },
    { id: "ten_doors", label: "10+ Doors Owned", check: (s) => getPortfolioSummary(s).totalDoors >= 10 },
    { id: "millionaire", label: "$1M Net Worth", check: (s) => getPortfolioSummary(s).netWorth >= 1000000 },
    { id: "fi_10k", label: "Financial Independence ($10k/mo)", check: (s) => getPortfolioSummary(s).monthlyCashFlow >= 10000 },
    { id: "tycoon", label: "Portfolio Tycoon ($2.5M Net Worth)", check: (s) => getPortfolioSummary(s).netWorth >= 2500000 },
  ];

  /**
   * Deterministic mulberry32 PRNG step operating on a serializable 32-bit state holder.
   * @param {{ rngState: number }} holder
   * @returns {number}
   */
  function nextRand(holder) {
    let a = (holder.rngState >>> 0) || 1;
    a = (a + 0x6d2b79f5) | 0;
    holder.rngState = a >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function attachRng(state) {
    state.rng = function () {
      return nextRand(state);
    };
    return state;
  }

  /**
   * Standard fixed-rate monthly mortgage payment (P&I).
   * @param {number} principal Loan amount in dollars
   * @param {number} annualRate Annual nominal rate as decimal (e.g. 0.065)
   * @param {number} [years=30] Amortization term in years
   * @returns {number}
   */
  function monthlyMortgagePayment(principal, annualRate, years) {
    if (principal <= 0) {
      return 0;
    }
    const n = (years || 30) * 12;
    const r = annualRate / 12;
    if (r <= 0) {
      return principal / n;
    }
    const factor = Math.pow(1 + r, n);
    return (principal * r * factor) / (factor - 1);
  }

  /**
   * Format month index (0-based from Jan 2026) into "JAN 2026".
   * @param {number} monthIndex
   */
  function formatMonth(monthIndex) {
    const y = 2026 + Math.floor(monthIndex / 12);
    const m = MONTHS[monthIndex % 12];
    return `${m} ${y}`;
  }

  /**
   * Format an elapsed duration in months into a compact label (e.g. "0m", "5m", "1y", "2y 3m").
   * @param {number} months
   * @returns {string}
   */
  function formatDuration(months) {
    const total = Math.max(0, Math.floor(Number(months) || 0));
    const years = Math.floor(total / 12);
    const rem = total % 12;
    if (years === 0) {
      return `${rem}m`;
    }
    if (rem === 0) {
      return `${years}y`;
    }
    return `${years}y ${rem}m`;
  }

  function getDistrict(state, districtId) {
    return state.districts.find((d) => d.id === districtId) || state.districts[0];
  }

  function pickWeightedType(rng) {
    const r = rng();
    let acc = 0;
    for (const t of PROPERTY_TYPES) {
      acc += t.weight;
      if (r <= acc) {
        return t;
      }
    }
    return PROPERTY_TYPES[1];
  }

  function generateListing(state, forcedDistrictId) {
    const rng = state.rng;
    const district = forcedDistrictId
      ? getDistrict(state, forcedDistrictId)
      : state.districts[Math.floor(rng() * state.districts.length)];
    const type = district.id === "suburbs" && rng() < 0.65
      ? PROPERTY_TYPES[0]
      : pickWeightedType(rng);

    const condRoll = rng();
    let conditionTag = "Turnkey";
    let condition = 85 + Math.round(rng() * 13);
    let discountMul = 1.0 + (rng() - 0.5) * 0.06;
    let rentDiscountMul = 1.0;

    if (condRoll < 0.34) {
      conditionTag = "Distressed";
      condition = 42 + Math.round(rng() * 20);
      discountMul = 0.76 + rng() * 0.10;
      rentDiscountMul = 0.80 + rng() * 0.08;
    } else if (condRoll < 0.68) {
      conditionTag = "Value-Add";
      condition = 64 + Math.round(rng() * 16);
      discountMul = 0.88 + rng() * 0.08;
      rentDiscountMul = 0.88 + rng() * 0.06;
    }

    // Slight multi-unit efficiency on price per unit.
    const unitScale = type.units === 1 ? 1.15 : type.units <= 4 ? 1.0 : 0.90;
    const stabilizedValue = Math.round(
      (district.pricePerUnit * type.units * unitScale * district.valueIndex * (0.92 + rng() * 0.16)) / 1000
    ) * 1000;

    const askingPrice = Math.round((stabilizedValue * discountMul) / 1000) * 1000;

    // Derive realistic gross monthly rent from district cap rate & ~38% OpEx ratio.
    const opExRatio = 0.36;
    const targetNoiAnnual = stabilizedValue * district.currentCap;
    const stabilizedMonthlyRent = Math.round((targetNoiAnnual / (1 - opExRatio) / 12) / 25) * 25;
    const currentMonthlyRent = Math.round((stabilizedMonthlyRent * rentDiscountMul) / 25) * 25;

    const num = 100 + Math.floor(rng() * 880);
    const street = STREET_NAMES[Math.floor(rng() * STREET_NAMES.length)];

    return {
      id: state.nextId++,
      address: `${num} ${street}`,
      districtId: district.id,
      districtName: district.name,
      kind: type.kind,
      typeLabel: type.label,
      units: type.units,
      conditionTag,
      condition,
      askingPrice,
      stabilizedValue,
      currentMonthlyRent,
      stabilizedMonthlyRent,
      opExRatio,
      daysOnMarket: 4 + Math.floor(rng() * 48),
      expiresMonth: state.month + 2 + Math.floor(rng() * 2),
      // Pin position inside district SVG region (normalized 0..1)
      pinX: 0.22 + rng() * 0.56,
      pinY: 0.24 + rng() * 0.52,
    };
  }

  const MIN_STARTING_CASH = 10000;
  const MAX_STARTING_CASH = 10000000;

  /**
   * Whether starting cash can still be tuned (only before the first move:
   * month 0 with no deals closed, properties owned, or debt drawn).
   * @param {object} state
   * @returns {boolean}
   */
  function canTuneStartingCash(state) {
    return (
      state.month === 0 &&
      state.portfolio.length === 0 &&
      state.dealsClosed === 0 &&
      state.propertiesSold === 0 &&
      state.creditLineDebt === 0
    );
  }

  /**
   * Adjust starting cash before the first move.
   * Updates cash, startingCash, and the initial month-0 history snapshot.
   * @param {object} state
   * @param {number} amount
   */
  function setStartingCash(state, amount) {
    if (!canTuneStartingCash(state)) {
      return { ok: false, reason: "game_started" };
    }
    const num = Number(amount);
    if (!Number.isFinite(num)) {
      return { ok: false, reason: "invalid_amount" };
    }
    const clamped = Math.max(
      MIN_STARTING_CASH,
      Math.min(MAX_STARTING_CASH, Math.round(num / 1000) * 1000)
    );
    state.startingCash = clamped;
    state.cash = clamped;
    if (state.history.length > 0 && state.history[0].month === 0) {
      state.history[0].cash = clamped;
      state.history[0].netWorth = clamped;
    }
    return { ok: true, startingCash: clamped };
  }

  /**
   * Create a fresh Estate Desk simulation state.
   * @param {{ seed?: number, startingCash?: number }} [options]
   */
  function createState(options) {
    const opts = options || {};
    const seed = opts.seed !== undefined ? opts.seed : Date.now();
    const startingCash = opts.startingCash !== undefined ? opts.startingCash : 120000;

    const state = {
      schemaVersion: 1,
      rngState: (seed >>> 0) || 1,
      rng: null,
      nextId: 1,
      month: 0,
      cash: startingCash,
      startingCash,
      creditLineDebt: 0,
      usePropertyManager: false,
      totalRentCollected: 0,
      totalCapexPaid: 0,
      dealsClosed: 0,
      refisCompleted: 0,
      propertiesSold: 0,
      unlockedMilestones: [],

      macro: {
        mortgageRate: 0.0645,
        prevMortgageRate: 0.0655,
        cyclePhase: "Recovery",
        cycleAngle: 0.4,
        cityVacancy: 0.044,
        priceMomentum: 0.003,
      },

      districts: DISTRICTS.map((d) => ({
        ...d,
        valueIndex: 1.0,
        rentIndex: 1.0,
        currentCap: d.baseCap,
        currentVacancy: d.baseVacancy,
        catalystBonus: 0,
        history: [{ month: 0, label: formatMonth(0), cap: d.baseCap, vacancy: d.baseVacancy, valueIndex: 1.0 }],
      })),

      listings: [],
      portfolio: [],
      history: [],
      news: [],
    };

    attachRng(state);

    // Populate initial listings across all 5 districts (ensure at least 1 affordable starter deal!).
    state.listings.push(generateListing(state, "old_town"));
    state.listings.push(generateListing(state, "college_quarter"));
    state.listings.push(generateListing(state, "industrial_fringe"));
    state.listings.push(generateListing(state, "riverfront"));
    state.listings.push(generateListing(state, "suburbs"));

    // Guarantee one starter duplex/triplex is easily affordable on month 1!
    const starter = state.listings[0];
    if (starter.askingPrice > 320000) {
      starter.units = 2;
      starter.typeLabel = "Duplex";
      starter.kind = "duplex";
      starter.askingPrice = 245000;
      starter.stabilizedValue = 285000;
      starter.currentMonthlyRent = 2450;
      starter.stabilizedMonthlyRent = 2850;
      starter.conditionTag = "Value-Add";
      starter.condition = 70;
    }

    pushNews(state, "Desk online. Review active listings, underwrite a deal, and build passive cash flow.", "info");
    recordHistory(state);
    return state;
  }

  function pushNews(state, text, tone) {
    state.news.unshift({
      id: state.nextId++,
      month: state.month,
      dateLabel: formatMonth(state.month),
      text,
      tone: tone || "info", // "info" | "good" | "warn" | "bad"
    });
    if (state.news.length > 40) {
      state.news.length = 40;
    }
  }

  /**
   * Underwrite a listing given offer price, financing structure, and planned rehab scope.
   * @param {object} state
   * @param {object} listing
   * @param {{ offerPrice?: number, financing?: "fixed30" | "brrrr" | "cash", rehabScope?: "none" | "cosmetic" | "full" }} [opts]
   */
  function underwriteDeal(state, listing, opts) {
    const o = opts || {};
    const offerPrice = Math.max(50000, Math.round((o.offerPrice !== undefined ? o.offerPrice : listing.askingPrice) / 1000) * 1000);
    const financing = o.financing || "fixed30";
    const scope = REHAB_SCOPES[o.rehabScope || "none"] || REHAB_SCOPES.none;
    const district = getDistrict(state, listing.districtId);

    const rehabCost = scope.costPerUnit * listing.units;
    const closingCosts = Math.round(offerPrice * (financing === "cash" ? 0.015 : 0.025));

    let downPayment = 0;
    let loanAmount = 0;
    let loanRate = 0;
    let monthlyDebtService = 0;

    if (financing === "fixed30") {
      downPayment = Math.round(offerPrice * 0.20);
      loanAmount = offerPrice - downPayment;
      loanRate = state.macro.mortgageRate;
      monthlyDebtService = monthlyMortgagePayment(loanAmount, loanRate, 30);
    } else if (financing === "brrrr") {
      // Bridge loan: 15% down on purchase + rehab financed, interest-only at +2.25% spread.
      downPayment = Math.round(offerPrice * 0.15);
      loanAmount = (offerPrice - downPayment) + rehabCost;
      loanRate = state.macro.mortgageRate + 0.0225;
      monthlyDebtService = (loanAmount * loanRate) / 12;
    } else {
      downPayment = offerPrice;
      loanAmount = 0;
      loanRate = 0;
      monthlyDebtService = 0;
    }

    const cashRequired = financing === "brrrr"
      ? downPayment + closingCosts
      : downPayment + closingCosts + rehabCost;

    // Calculate post-rehab ARV & stabilized monthly rent
    const conditionGapBonus = listing.condition < 75 ? (75 - listing.condition) * 0.0025 : 0;
    const postRehabArv = scope.id === "none"
      ? Math.max(offerPrice, Math.round(listing.stabilizedValue * 0.96))
      : Math.round((listing.stabilizedValue * (1 + scope.arvLift * 0.55 + conditionGapBonus)) / 1000) * 1000;

    const projectedMonthlyRent = scope.id === "none"
      ? listing.currentMonthlyRent
      : Math.round((listing.stabilizedMonthlyRent * (1 + scope.rentLift * 0.6)) / 25) * 25;

    const vacancy = district.currentVacancy;
    const effectiveGrossMonthly = projectedMonthlyRent * (1 - vacancy);
    const pmRate = state.usePropertyManager ? 0.08 : 0;
    const projectedOpEx = projectedMonthlyRent * (listing.opExRatio + pmRate);
    const projectedNOI = Math.max(0, effectiveGrossMonthly - projectedOpEx);
    const monthlyCashFlow = projectedNOI - monthlyDebtService;

    const totalCostBasis = offerPrice + rehabCost;
    const capRate = totalCostBasis > 0 ? (projectedNOI * 12) / totalCostBasis : 0;
    const cashOnCash = cashRequired > 0 ? (monthlyCashFlow * 12) / cashRequired : 0;
    const dscr = monthlyDebtService > 0 ? projectedNOI / monthlyDebtService : Infinity;

    // Seller acceptance probability based on offer ratio, market cycle, DOM, and all-cash!
    const offerRatio = offerPrice / listing.askingPrice;
    let baseProb = 0.88;
    if (offerRatio < 1.0) {
      const discount = 1.0 - offerRatio; // e.g. 0.08 for 8% off
      baseProb = 0.90 - discount * 4.2;
    } else {
      baseProb = 0.95 + (offerRatio - 1.0) * 1.5;
    }
    if (financing === "cash") {
      baseProb += 0.16;
    }
    if (listing.conditionTag === "Distressed") {
      baseProb += 0.08;
    }
    if (listing.daysOnMarket > 30) {
      baseProb += 0.07;
    }
    if (state.macro.cyclePhase === "Correction" || state.macro.cyclePhase === "Rate Hike") {
      baseProb += 0.10;
    } else if (state.macro.cyclePhase === "Expansion" || state.macro.cyclePhase === "Overheated") {
      baseProb -= 0.08;
    }
    const acceptanceProb = Math.max(0.05, Math.min(0.99, baseProb));

    return {
      offerPrice,
      financing,
      rehabScope: scope.id,
      rehabMonths: scope.months,
      rehabCost,
      downPayment,
      closingCosts,
      cashRequired,
      loanAmount,
      loanRate,
      monthlyDebtService: Math.round(monthlyDebtService),
      postRehabArv,
      projectedMonthlyRent,
      projectedOpEx: Math.round(projectedOpEx),
      projectedNOI: Math.round(projectedNOI),
      monthlyCashFlow: Math.round(monthlyCashFlow),
      capRate,
      cashOnCash,
      dscr,
      acceptanceProb,
    };
  }

  /**
   * Submit an offer on an active listing.
   * @param {object} state
   * @param {number} listingId
   * @param {{ offerPrice?: number, financing?: "fixed30" | "brrrr" | "cash", rehabScope?: "none" | "cosmetic" | "full" }} [opts]
   */
  function submitOffer(state, listingId, opts) {
    const idx = state.listings.findIndex((l) => l.id === listingId);
    if (idx < 0) {
      return { ok: false, reason: "listing_not_found" };
    }
    const listing = state.listings[idx];
    const uw = underwriteDeal(state, listing, opts);

    if (state.cash < uw.cashRequired) {
      return { ok: false, reason: "insufficient_cash", required: uw.cashRequired };
    }

    // Check seller acceptance!
    const roll = state.rng();
    if (roll > uw.acceptanceProb) {
      // Seller counters/rejects; listing stays so player can bid higher if they want.
      const counter = Math.round(((uw.offerPrice + listing.askingPrice) * 0.5) / 1000) * 1000;
      pushNews(state, `Seller at ${listing.address} rejected $${uw.offerPrice.toLocaleString()} (hint: ~$${counter.toLocaleString()}).`, "warn");
      return { ok: false, reason: "offer_rejected", counterPrice: counter };
    }

    // Close the deal!
    state.cash -= uw.cashRequired;
    state.dealsClosed += 1;
    state.listings.splice(idx, 1);

    const scope = REHAB_SCOPES[uw.rehabScope];
    const prop = {
      id: state.nextId++,
      address: listing.address,
      districtId: listing.districtId,
      districtName: listing.districtName,
      kind: listing.kind,
      typeLabel: listing.typeLabel,
      units: listing.units,
      purchasePrice: uw.offerPrice,
      costBasis: uw.offerPrice + uw.rehabCost,
      value: uw.rehabMonths > 0 ? uw.offerPrice : uw.postRehabArv,
      targetArv: uw.postRehabArv,
      condition: uw.rehabMonths > 0 ? listing.condition : Math.max(listing.condition, scope.conditionTarget),
      targetCondition: scope.conditionTarget || listing.condition,
      loanType: uw.financing, // "fixed30" | "brrrr" | "cash"
      loanBalance: uw.loanAmount,
      loanRate: uw.loanRate,
      monthlyDebtService: uw.monthlyDebtService,
      marketRent: uw.rehabMonths > 0 ? listing.currentMonthlyRent : uw.projectedMonthlyRent,
      targetRent: uw.projectedMonthlyRent,
      opExRatio: listing.opExRatio,
      rentStrategy: "market",
      rehabMonthsLeft: uw.rehabMonths,
      rehabTotalMonths: uw.rehabMonths,
      occupiedUnits: uw.rehabMonths > 0 ? 0 : listing.units,
      lastMonthlyNoi: uw.rehabMonths > 0 ? 0 : uw.projectedNOI,
      lastMonthlyCashFlow: uw.rehabMonths > 0 ? -uw.monthlyDebtService : uw.monthlyCashFlow,
      acquiredMonth: state.month,
      pinX: listing.pinX,
      pinY: listing.pinY,
      history: [],
    };

    recordPropertySnapshot(state, prop);
    state.portfolio.push(prop);
    pushNews(
      state,
      `Closed ${prop.address} (${prop.typeLabel}) for $${uw.offerPrice.toLocaleString()} (${uw.financing.toUpperCase()}).`,
      "good"
    );
    checkMilestones(state);
    return { ok: true, property: prop, underwriting: uw };
  }

  /**
   * Preview a 75% LTV cash-out (or rate/term) refinance on an owned property.
   * @param {object} state
   * @param {object} prop
   */
  function previewRefinance(state, prop) {
    if (prop.rehabMonthsLeft > 0) {
      return { eligible: false, reason: "in_rehab" };
    }
    const newLoan = Math.round((prop.value * 0.75) / 1000) * 1000;
    const refiClosing = Math.round(newLoan * 0.02);
    const cashOut = newLoan - prop.loanBalance - refiClosing;
    const newRate = state.macro.mortgageRate;
    const newDebt = Math.round(monthlyMortgagePayment(newLoan, newRate, 30));
    const newCashFlow = Math.round(prop.lastMonthlyNoi - newDebt);

    const eligible = cashOut >= 5000 || prop.loanType === "brrrr" || (prop.loanRate - newRate >= 0.0075 && cashOut >= -2000);
    return {
      eligible,
      reason: eligible ? "ok" : "low_equity",
      newLoan,
      refiClosing,
      cashOut,
      newRate,
      newDebt,
      newCashFlow,
      newLtv: prop.value > 0 ? newLoan / prop.value : 0,
    };
  }

  /**
   * Execute a refinance on an owned property.
   * @param {object} state
   * @param {number} propId
   */
  function refinanceProperty(state, propId) {
    const prop = state.portfolio.find((p) => p.id === propId);
    if (!prop) {
      return { ok: false, reason: "not_found" };
    }
    const prev = previewRefinance(state, prop);
    if (!prev.eligible) {
      return { ok: false, reason: prev.reason };
    }
    if (state.cash + prev.cashOut < 0) {
      return { ok: false, reason: "insufficient_cash" };
    }

    state.cash += prev.cashOut;
    prop.loanType = "fixed30";
    prop.loanBalance = prev.newLoan;
    prop.loanRate = prev.newRate;
    prop.monthlyDebtService = prev.newDebt;
    prop.lastMonthlyCashFlow = prev.newCashFlow;
    state.refisCompleted += 1;
    recordPropertySnapshot(state, prop);

    const sign = prev.cashOut >= 0 ? `pulled $${prev.cashOut.toLocaleString()} tax-free` : `locked ${(prev.newRate * 100).toFixed(2)}%`;
    pushNews(state, `Refinanced ${prop.address} at ${(prev.newRate * 100).toFixed(2)}% — ${sign}.`, "good");
    checkMilestones(state);
    return { ok: true, cashOut: prev.cashOut, newRate: prev.newRate };
  }

  /**
   * Start a value-add rehab on an already owned property.
   * @param {object} state
   * @param {number} propId
   * @param {"cosmetic" | "full"} scopeId
   */
  function startPropertyRehab(state, propId, scopeId) {
    const prop = state.portfolio.find((p) => p.id === propId);
    if (!prop) {
      return { ok: false, reason: "not_found" };
    }
    if (prop.rehabMonthsLeft > 0) {
      return { ok: false, reason: "already_in_rehab" };
    }
    const scope = REHAB_SCOPES[scopeId];
    if (!scope || scope.months <= 0) {
      return { ok: false, reason: "invalid_scope" };
    }
    if (prop.condition >= scope.conditionTarget) {
      return { ok: false, reason: "already_renovated" };
    }
    const cost = scope.costPerUnit * prop.units;
    if (state.cash < cost) {
      return { ok: false, reason: "insufficient_cash", required: cost };
    }

    state.cash -= cost;
    prop.costBasis += cost;
    prop.rehabMonthsLeft = scope.months;
    prop.rehabTotalMonths = scope.months;
    prop.targetCondition = scope.conditionTarget;
    prop.targetArv = Math.round((prop.value * (1 + scope.arvLift)) / 1000) * 1000;
    prop.targetRent = Math.round((prop.marketRent * (1 + scope.rentLift)) / 25) * 25;
    prop.occupiedUnits = 0;

    pushNews(state, `Started ${scope.label} rehab at ${prop.address} ($${cost.toLocaleString()}, ${scope.months}m).`, "info");
    return { ok: true, cost };
  }

  /**
   * Set rent positioning strategy on an owned property.
   * @param {object} state
   * @param {number} propId
   * @param {"conservative" | "market" | "aggressive"} strategy
   */
  function setRentStrategy(state, propId, strategy) {
    const prop = state.portfolio.find((p) => p.id === propId);
    if (!prop || !RENT_STRATEGIES[strategy]) {
      return false;
    }
    prop.rentStrategy = strategy;
    return true;
  }

  /**
   * Sell an owned property at current market value (minus 6% selling costs).
   * @param {object} state
   * @param {number} propId
   */
  function sellProperty(state, propId) {
    const idx = state.portfolio.findIndex((p) => p.id === propId);
    if (idx < 0) {
      return { ok: false, reason: "not_found" };
    }
    const prop = state.portfolio[idx];
    const sellingCosts = Math.round(prop.value * 0.06);
    const netProceeds = prop.value - prop.loanBalance - sellingCosts;
    state.cash += netProceeds;
    state.portfolio.splice(idx, 1);
    state.propertiesSold += 1;

    pushNews(
      state,
      `Sold ${prop.address} for $${prop.value.toLocaleString()} (net proceeds: $${netProceeds.toLocaleString()}).`,
      netProceeds >= 0 ? "good" : "warn"
    );
    checkMilestones(state);
    return { ok: true, netProceeds };
  }

  /**
   * Toggle global third-party Property Management (8% of rent, cuts vacancy & CapEx drag).
   * @param {object} state
   */
  function togglePropertyManager(state) {
    state.usePropertyManager = !state.usePropertyManager;
    pushNews(
      state,
      state.usePropertyManager
        ? "Hired Property Management firm (8% fee, lower vacancy & CapEx)."
        : "Switched back to self-management (0% PM fee).",
      "info"
    );
    return state.usePropertyManager;
  }

  /**
   * Compute live aggregate KPIs for the top strip and charts.
   * @param {object} state
   */
  function getPortfolioSummary(state) {
    let totalValue = 0;
    let totalDebt = state.creditLineDebt;
    let totalDoors = 0;
    let occupiedDoors = 0;
    let monthlyNoi = 0;
    let monthlyCashFlow = 0;

    for (const p of state.portfolio) {
      totalValue += p.value;
      totalDebt += p.loanBalance;
      totalDoors += p.units;
      occupiedDoors += p.occupiedUnits;
      monthlyNoi += p.lastMonthlyNoi;
      monthlyCashFlow += p.lastMonthlyCashFlow;
    }

    const totalEquity = totalValue - totalDebt;
    const netWorth = Math.round(state.cash + totalEquity);
    const avgLtv = totalValue > 0 ? totalDebt / totalValue : 0;
    const portfolioCap = totalValue > 0 ? (monthlyNoi * 12) / totalValue : 0;
    const occupancy = totalDoors > 0 ? occupiedDoors / totalDoors : 1;

    return {
      cash: Math.round(state.cash),
      totalValue: Math.round(totalValue),
      totalDebt: Math.round(totalDebt),
      totalEquity: Math.round(totalEquity),
      netWorth,
      avgLtv,
      portfolioCap,
      totalDoors,
      occupiedDoors,
      occupancy,
      monthlyNoi: Math.round(monthlyNoi),
      monthlyCashFlow: Math.round(monthlyCashFlow),
      propertyCount: state.portfolio.length,
    };
  }

  function recordPropertySnapshot(state, prop) {
    if (!prop.history) {
      prop.history = [];
    }
    const equity = Math.round(prop.value - prop.loanBalance);
    const ltv = prop.value > 0 ? prop.loanBalance / prop.value : 0;
    const snap = {
      month: state.month,
      label: formatMonth(state.month),
      value: Math.round(prop.value),
      equity,
      ltv,
      cashFlow: Math.round(prop.lastMonthlyCashFlow),
    };
    // Update in place if we already recorded a snapshot for this exact month (e.g., mid-month refi).
    if (prop.history.length > 0 && prop.history[prop.history.length - 1].month === state.month) {
      prop.history[prop.history.length - 1] = snap;
    } else {
      prop.history.push(snap);
      if (prop.history.length > 60) {
        prop.history.shift();
      }
    }
  }

  function recordHistory(state) {
    const sum = getPortfolioSummary(state);
    const equityPct = sum.totalValue > 0 ? Math.max(0, 1 - sum.avgLtv) : 1;
    state.history.push({
      month: state.month,
      label: formatMonth(state.month),
      netWorth: sum.netWorth,
      cashFlow: sum.monthlyCashFlow,
      cash: sum.cash,
      doors: sum.totalDoors,
      portfolioCap: sum.portfolioCap,
      equityPct,
      rate: state.macro.mortgageRate,
      vacancy: state.macro.cityVacancy,
      cyclePhase: state.macro.cyclePhase,
    });
    if (state.history.length > 240) {
      state.history.shift();
    }
  }

  function checkMilestones(state) {
    for (const m of MILESTONES) {
      if (!state.unlockedMilestones.includes(m.id) && m.check(state)) {
        state.unlockedMilestones.push(m.id);
        pushNews(state, `MILESTONE UNLOCKED: ${m.label}!`, "good");
      }
    }
  }

  function updateMacroAndDistricts(state) {
    const rng = state.rng;
    // 84-month realistic macro cycle
    state.macro.cycleAngle = (state.macro.cycleAngle + (Math.PI * 2) / 84) % (Math.PI * 2);
    const wave = Math.sin(state.macro.cycleAngle);
    const cosWave = Math.cos(state.macro.cycleAngle);

    let phase = "Recovery";
    if (wave > 0.55 && cosWave >= 0) {
      phase = "Expansion";
    } else if (wave > 0.55 && cosWave < 0) {
      phase = "Overheated";
    } else if (wave <= 0.55 && wave > -0.35 && cosWave < 0) {
      phase = "Rate Hike";
    } else if (wave <= -0.35) {
      phase = "Correction";
    }
    state.macro.cyclePhase = phase;

    // Drift 30Y mortgage rate gently with cycle + small random shock
    state.macro.prevMortgageRate = state.macro.mortgageRate;
    const targetRate = 0.060 + (phase === "Rate Hike" ? 0.015 : phase === "Overheated" ? 0.008 : phase === "Correction" ? -0.008 : -0.004);
    const rateStep = (targetRate - state.macro.mortgageRate) * 0.10 + (rng() - 0.5) * 0.0018;
    state.macro.mortgageRate = Math.max(0.0425, Math.min(0.085, state.macro.mortgageRate + rateStep));

    // Occasional macro/district catalyst news (~12% chance per month)
    if (rng() < 0.12) {
      const evRoll = rng();
      if (evRoll < 0.35) {
        const d = state.districts[Math.floor(rng() * state.districts.length)];
        d.catalystBonus = Math.min(0.04, d.catalystBonus + 0.012);
        pushNews(state, `Transit & employer expansion announced in ${d.name} — rents & values trending up.`, "good");
      } else if (evRoll < 0.65) {
        const cut = rng() < 0.5;
        state.macro.mortgageRate = Math.max(0.0425, Math.min(0.085, state.macro.mortgageRate + (cut ? -0.0035 : 0.0035)));
        pushNews(state, cut ? "Fed cuts rates — 30Y mortgage rates dip 35 bps." : "Inflation print runs hot — 30Y mortgage rates jump 35 bps.", cut ? "good" : "warn");
      } else {
        pushNews(state, `Local market report: City enters ${phase} phase with ${(state.macro.cityVacancy * 100).toFixed(1)}% vacancy.`, "info");
      }
    }

    // Update each district's value index, rent index, cap rate, and vacancy
    let vacSum = 0;
    const cycleValDrift = phase === "Expansion" ? 0.003 : phase === "Overheated" ? 0.0015 : phase === "Correction" ? -0.004 : phase === "Rate Hike" ? -0.001 : 0.002;
    const cycleVacDelta = phase === "Correction" ? 0.022 : phase === "Rate Hike" ? 0.010 : phase === "Expansion" ? -0.010 : 0;

    for (const d of state.districts) {
      const monthlyApp = (d.appreciationAnnual + d.catalystBonus) / 12 + cycleValDrift + (rng() - 0.5) * 0.0025;
      const monthlyRentGrow = (d.rentGrowthAnnual + d.catalystBonus) / 12 + (rng() - 0.5) * 0.0015;
      d.valueIndex = Math.max(0.75, d.valueIndex * (1 + monthlyApp));
      d.rentIndex = Math.max(0.85, d.rentIndex * (1 + monthlyRentGrow));
      d.currentCap = Math.max(0.042, Math.min(0.115, d.baseCap * (d.rentIndex / d.valueIndex)));
      d.currentVacancy = Math.max(0.015, Math.min(0.14, d.baseVacancy + cycleVacDelta + (rng() - 0.5) * 0.006));
      if (!d.history) {
        d.history = [];
      }
      d.history.push({
        month: state.month,
        label: formatMonth(state.month),
        cap: d.currentCap,
        vacancy: d.currentVacancy,
        valueIndex: d.valueIndex,
      });
      if (d.history.length > 120) {
        d.history.shift();
      }
      vacSum += d.currentVacancy;
    }
    state.macro.cityVacancy = vacSum / state.districts.length;
  }

  /**
   * Advance the simulation by exactly 1 calendar month.
   * Processes rents, vacancy, OpEx, amortization, rehab progress, CapEx events,
   * property appreciation, and refreshes active market listings.
   * @param {object} state
   */
  function advanceMonth(state) {
    state.month += 1;
    updateMacroAndDistricts(state);

    let monthNetCash = 0;
    const pmFeeRate = state.usePropertyManager ? 0.08 : 0;

    for (const prop of state.portfolio) {
      const district = getDistrict(state, prop.districtId);

      // 1. Property appreciation & gentle market rent drift
      const valGrowth = (district.appreciationAnnual + district.catalystBonus) / 12
        + (state.macro.cyclePhase === "Correction" ? -0.0035 : state.macro.cyclePhase === "Expansion" ? 0.0025 : 0.001);
      prop.value = Math.max(40000, Math.round(prop.value * (1 + valGrowth)));
      prop.marketRent = Math.round(prop.marketRent * (1 + (district.rentGrowthAnnual + district.catalystBonus) / 12));

      // 2. Rehab progression vs. operating cash flow
      let noi = 0;
      if (prop.rehabMonthsLeft > 0) {
        prop.rehabMonthsLeft -= 1;
        prop.occupiedUnits = 0;
        // Carrying costs during rehab (tax/ins/utilities ~ half normal OpEx)
        noi = -Math.round(prop.marketRent * prop.opExRatio * 0.5);
        if (prop.rehabMonthsLeft === 0) {
          prop.value = Math.max(prop.value, prop.targetArv);
          prop.marketRent = Math.max(prop.marketRent, prop.targetRent);
          prop.condition = prop.targetCondition;
          prop.occupiedUnits = prop.units;
          pushNews(
            state,
            `Rehab complete at ${prop.address}! New ARV: $${prop.value.toLocaleString()} (Refi Ready).`,
            "good"
          );
        }
      } else {
        const strat = RENT_STRATEGIES[prop.rentStrategy] || RENT_STRATEGIES.market;
        const pmVacBonus = state.usePropertyManager ? -0.012 : 0;
        const effVac = Math.max(0.01, Math.min(0.35, district.currentVacancy + strat.vacancyDelta + pmVacBonus));

        // Simulate unit occupancy cleanly
        let occ = 0;
        for (let u = 0; u < prop.units; u++) {
          if (state.rng() >= effVac) {
            occ += 1;
          }
        }
        prop.occupiedUnits = occ;

        const grossCollected = (prop.marketRent * strat.rentMul) * (occ / prop.units);
        const opEx = prop.marketRent * (prop.opExRatio + pmFeeRate);
        noi = Math.round(grossCollected - opEx);
        state.totalRentCollected += Math.round(grossCollected);

        // Occasional realistic CapEx repair on aging buildings
        const wearChance = (100 - prop.condition) * 0.00055 * district.capexFactor * (state.usePropertyManager ? 0.78 : 1);
        if (state.rng() < wearChance) {
          const capex = Math.round((1200 + state.rng() * 2600) * Math.sqrt(prop.units) / 100) * 100;
          state.cash -= capex;
          state.totalCapexPaid += capex;
          pushNews(state, `CapEx event at ${prop.address}: HVAC / roof repair (-$${capex.toLocaleString()}).`, "warn");
        }
        prop.condition = Math.max(35, prop.condition - 0.15);
      }

      // 3. Mortgage amortization & debt service
      let debtPaid = 0;
      if (prop.loanBalance > 0) {
        const monthlyInterest = prop.loanBalance * (prop.loanRate / 12);
        if (prop.loanType === "brrrr") {
          // Interest-only bridge loan
          debtPaid = Math.round(monthlyInterest);
        } else {
          debtPaid = Math.min(Math.round(prop.loanBalance + monthlyInterest), prop.monthlyDebtService);
          const principalPaid = Math.max(0, debtPaid - monthlyInterest);
          prop.loanBalance = Math.max(0, Math.round(prop.loanBalance - principalPaid));
          if (prop.loanBalance === 0) {
            prop.monthlyDebtService = 0;
            prop.loanType = "cash";
            pushNews(state, `${prop.address} mortgage paid off in full!`, "good");
          }
        }
      }

      const cf = noi - debtPaid;
      prop.lastMonthlyNoi = noi;
      prop.lastMonthlyCashFlow = cf;
      monthNetCash += cf;
      recordPropertySnapshot(state, prop);
    }

    state.cash += monthNetCash;

    // Emergency liquidity line if cash dips negative (prevents instant game-over, charges 12% APR)
    if (state.cash < 0) {
      const deficit = Math.ceil(-state.cash);
      state.creditLineDebt += deficit;
      state.cash = 0;
      pushNews(state, `Liquidity warning: Drew $${deficit.toLocaleString()} on 12% emergency credit line!`, "bad");
    } else if (state.creditLineDebt > 0) {
      const interest = Math.round(state.creditLineDebt * 0.01);
      state.creditLineDebt += interest;
      const repay = Math.min(state.creditLineDebt, Math.floor(state.cash * 0.5));
      if (repay > 0) {
        state.cash -= repay;
        state.creditLineDebt -= repay;
      }
    }

    // Refresh active market listings (expire old ones, generate fresh deals)
    state.listings = state.listings.filter((l) => l.expiresMonth > state.month);
    for (const l of state.listings) {
      l.daysOnMarket += 30;
    }
    while (state.listings.length < 5) {
      state.listings.push(generateListing(state));
    }

    checkMilestones(state);
    recordHistory(state);
  }

  /**
   * Serialize the full simulation state to a JSON string (excluding non-serializable functions).
   * @param {object} state
   * @returns {string}
   */
  function serializeState(state) {
    const copy = { ...state };
    delete copy.rng;
    return JSON.stringify(copy);
  }

  /**
   * Restore a simulation state from a serialized JSON string or plain object.
   * Returns null if invalid or incompatible.
   * @param {string | object} raw
   * @returns {object | null}
   */
  function deserializeState(raw) {
    try {
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (!parsed || typeof parsed !== "object") {
        return null;
      }
      if (typeof parsed.month !== "number" || typeof parsed.cash !== "number" || !Array.isArray(parsed.districts) || !Array.isArray(parsed.portfolio)) {
        return null;
      }
      parsed.schemaVersion = parsed.schemaVersion || 1;
      parsed.rngState = (parsed.rngState >>> 0) || 1;
      attachRng(parsed);
      return parsed;
    } catch (_) {
      return null;
    }
  }

  return {
    DISTRICTS,
    REHAB_SCOPES,
    RENT_STRATEGIES,
    MILESTONES,
    MIN_STARTING_CASH,
    MAX_STARTING_CASH,
    monthlyMortgagePayment,
    formatMonth,
    formatDuration,
    createState,
    canTuneStartingCash,
    setStartingCash,
    serializeState,
    deserializeState,
    underwriteDeal,
    submitOffer,
    previewRefinance,
    refinanceProperty,
    startPropertyRehab,
    setRentStrategy,
    sellProperty,
    togglePropertyManager,
    getPortfolioSummary,
    advanceMonth,
  };
});
