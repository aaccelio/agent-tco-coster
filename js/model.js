(function (root, factory) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const catalog = isNode ? require('./catalog.js') : root.AgentCostCatalog;
  const fixtures = isNode ? require('./fixtures.js') : root.AgentCostFixtures;
  const api = factory(catalog, fixtures);
  if (isNode) module.exports = api;
  root.AgentCostModel = api;
})(typeof self !== 'undefined' ? self : globalThis, function (CATALOG, FIXTURES) {
  const EPS = 1e-9;

  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const clone = p => Object.assign({}, p);

  function collectDefaults() { return CATALOG.collectDefaults(); }

  function normalizeParams(rawParams) {
    const p = collectDefaults();
    const raw = rawParams || {};
    for (const def of CATALOG.DRIVERS.concat(CATALOG.PRICES)) {
      if (Object.prototype.hasOwnProperty.call(raw, def.id)) p[def.id] = CATALOG.normalizeValue(def, raw[def.id]);
    }
    return p;
  }

  function lineMeta(id) {
    return CATALOG.lineById(id) || { id, label: id, component: '', category: '', behavior: 'variable', formula: '' };
  }

  function rampAt(months, m) {
    return num(months) > 0 ? Math.min(1, m / num(months)) : 1;
  }

  function creditUsage(p, m, statuses) {
    const st = statuses || {};
    const excluded = cid => st[cid] === 'écarté';
    const ramp = rampAt(p.ramp_months, m);
    const volumeRamp = rampAt(p.volume_ramp_months, m);
    const usersM365 = num(p.m365_copilot_users) * ramp;
    const messages = num(p.messages_per_month) * volumeRamp;
    const runs = num(p.runs_per_month) * volumeRamp;
    const aiItems = num(p.ai_builder_items_per_month) * volumeRamp;
    const tokensIn = messages * (num(p.meta_prompt_tokens) + num(p.rag_context_tokens) + num(p.history_tokens) + num(p.user_input_tokens));
    const tokensOut = messages * num(p.output_tokens_per_message);
    const cTokIn = tokensIn / 1000 * num(p.credits_per_1k_input);
    const cTokOut = tokensOut / 1000 * num(p.credits_per_1k_output);
    const cFixed = messages * num(p.fixed_credits_per_message);
    const cTokens = cTokIn + cTokOut + cFixed;
    const cActions = runs * num(p.agent_actions_per_run) * num(p.credits_per_agent_action);
    const cAI = aiItems * num(p.ai_builder_credits_per_item);
    const nonprodFactor = num(p.nonprod_environments) * num(p.nonprod_volume_factor);
    const rawParts = [
      { id: 'credits_tokens', component: 'cs_agent', credits: cTokens, detail: { creditsIn: cTokIn, creditsOut: cTokOut, creditsFixed: cFixed } },
      { id: 'credits_agent_actions', component: 'power_automate', credits: cActions, detail: {} },
      { id: 'credits_ai_builder', component: 'ai_builder', credits: cAI, detail: {} }
    ];
    const parts = [];
    for (const part of rawParts) {
      const active = !excluded(part.component);
      const rawCredits = Math.max(0, num(part.credits));
      parts.push(Object.assign({}, part, {
        credits: active ? rawCredits : 0,
        rawCredits,
        nonprod: false
      }));
      parts.push({
        id: part.id + '_nonprod',
        component: part.component,
        credits: active ? rawCredits * nonprodFactor : 0,
        rawCredits: rawCredits * nonprodFactor,
        nonprod: true,
        detail: {}
      });
    }
    const totalCredits = parts.reduce((sum, part) => sum + part.credits, 0);
    const includedCapacity = Math.max(0, usersM365 * num(p.m365_included_credits_per_user_month));
    const includedCredits = Math.min(totalCredits, includedCapacity);
    const billableCredits = Math.max(0, totalCredits - includedCredits);
    const billableRatio = totalCredits > EPS ? billableCredits / totalCredits : 0;
    for (const part of parts) part.billableCredits = part.credits * billableRatio;
    return {
      parts, messages, runs, aiItems, tokensIn, tokensOut, cTokIn, cTokOut, cFixed,
      cTokens, cActions, cAI, totalCredits, grossCredits: totalCredits,
      includedCredits, billableCredits, usersM365, ramp, volumeRamp, nonprodFactor
    };
  }

  function prepaidPacks(p, m, statuses, billableCredits) {
    const packSize = num(p.prepaid_pack_credits);
    if (billableCredits <= EPS) return 0;
    if (packSize <= EPS) return Number.MAX_SAFE_INTEGER;
    if (p.prepaid_rollover === 'full') {
      let cumulative = 0;
      for (let k = 1; k <= m; k++) cumulative += creditUsage(p, k, statuses).billableCredits;
      return cumulative > EPS ? Math.ceil(cumulative / packSize) : 0;
    }
    return Math.ceil(billableCredits / packSize);
  }

  function computeMonth(rawParams, m, statuses) {
    const p = normalizeParams(rawParams);
    const st = statuses || {};
    const excluded = cid => st[cid] === 'écarté';
    m = Math.max(1, Math.floor(num(m) || 1));
    const usage = creditUsage(p, m, st);
    const fx = num(p.fx_eur_per_usd);
    const inflationFactor = Math.pow(1 + num(p.annual_price_inflation), (m - 1) / 12);
    const eurPrice = v => num(v) * inflationFactor;
    const usd2eur = v => num(v) * fx * inflationFactor;
    const ramp = usage.ramp;
    const usersPA = num(p.pa_premium_users) * ramp;
    const usersPAF = num(p.paf_premium_users) * ramp;
    const usersM365 = num(p.m365_copilot_users) * ramp;
    const usersCS = num(p.cs_maker_users) * ramp;
    const paygEUR = usage.billableCredits * num(p.payg_price_per_credit) * fx * inflationFactor;
    const packs = prepaidPacks(p, m, st, usage.billableCredits);
    const prepaidEUR = packs * num(p.prepaid_pack_price) * fx * inflationFactor;
    const modeEUR = p.billing_mode === 'prepaid' ? prepaidEUR : (p.billing_mode === 'compare' ? Math.min(paygEUR, prepaidEUR) : paygEUR);
    const appliedMode = p.billing_mode === 'compare' ? (paygEUR <= prepaidEUR ? 'payg' : 'prepaid') : p.billing_mode;
    const share = part => usage.billableCredits > EPS ? modeEUR * part.billableCredits / usage.billableCredits : 0;
    const lines = [];
    const addLine = (id, amount, detail) => {
      const meta = lineMeta(id);
      const amt = excluded(meta.component) ? 0 : amount;
      lines.push(Object.assign({
        id, label: meta.label, component: meta.component,
        category: meta.category, behavior: meta.behavior, formula: meta.formula, amount: amt
      }, detail || {}));
    };

    addLine('license_pa_premium', usersPA * eurPrice(p.pa_premium_price), { users: usersPA });
    addLine('license_paf_premium', usersPAF * usd2eur(p.paf_premium_price), { users: usersPAF });
    addLine('license_m365', usersM365 * usd2eur(p.m365_copilot_price), { users: usersM365 });
    addLine('license_cs_maker', usersCS * usd2eur(p.cs_maker_price), { users: usersCS });
    for (const part of usage.parts) {
      addLine(part.id, share(part), Object.assign({ credits: part.credits, billableCredits: part.billableCredits }, part.detail || {}));
    }
    addLine('payg_capacity', num(p.payg_capacity_units) * usd2eur(p.payg_capacity_price));

    const gb = num(p.storage_initial_gb) + num(p.storage_gb_per_month) * m;
    const nonprodGb = gb * usage.nonprodFactor;
    const sharepointGb = num(p.sharepoint_extra_gb);
    const nonprodSharepointGb = sharepointGb * usage.nonprodFactor;
    addLine('storage_dataverse', gb * eurPrice(p.dataverse_price_per_gb_month), { gb });
    addLine('storage_dataverse_nonprod', nonprodGb * eurPrice(p.dataverse_price_per_gb_month), { gb: nonprodGb });
    addLine('storage_sharepoint', usd2eur(sharepointGb * num(p.sharepoint_price_per_gb_month)), { gb: sharepointGb });
    addLine('storage_sharepoint_nonprod', usd2eur(nonprodSharepointGb * num(p.sharepoint_price_per_gb_month)), { gb: nonprodSharepointGb });
    addLine('run_other', eurPrice(p.other_monthly_cost));
    addLine('run_nonprod', num(p.nonprod_environments) * eurPrice(p.nonprod_fixed_monthly_cost));
    addLine('build', m === 1 ? eurPrice(p.build_cost) : 0);

    const fixedTotal = lines.filter(l => l.behavior === 'fixed').reduce((sum, l) => sum + l.amount, 0);
    const variableTotal = lines.filter(l => l.behavior === 'variable').reduce((sum, l) => sum + l.amount, 0);
    const creditsEUR = lines.filter(l => l.category === 'credits').reduce((sum, l) => sum + l.amount, 0);
    const creditConsumptionEUR = lines.filter(l => l.id.indexOf('credits_') === 0).reduce((sum, l) => sum + l.amount, 0);

    return {
      month: m, lines, fixedTotal, variableTotal, creditsEUR, creditConsumptionEUR,
      total: fixedTotal + variableTotal,
      credits: {
        tokensIn: usage.tokensIn, tokensOut: usage.tokensOut,
        cTokIn: usage.cTokIn, cTokOut: usage.cTokOut, cFixed: usage.cFixed,
        cTokens: usage.cTokens, cActions: usage.cActions, cAI: usage.cAI,
        totalCredits: usage.totalCredits, grossCredits: usage.grossCredits,
        includedCredits: usage.includedCredits, billableCredits: usage.billableCredits,
        parts: usage.parts
      },
      messages: usage.messages,
      messagesTotal: usage.messages * (1 + usage.nonprodFactor),
      runs: usage.runs,
      runsTotal: usage.runs * (1 + usage.nonprodFactor),
      gb, nonprodGb, ramp, volumeRamp: usage.volumeRamp,
      nonprodFactor: usage.nonprodFactor, inflationFactor,
      users: usersPA + usersPAF + usersM365 + usersCS,
      billing: { paygEUR, prepaidEUR, packs, mode: p.billing_mode, appliedMode, modeEUR }
    };
  }

  function project(rawParams, statuses) {
    const p = normalizeParams(rawParams);
    const monthsN = Math.max(1, Math.round(num(p.horizon_years))) * 12;
    const discountRate = num(p.discount_rate);
    const months = [];
    for (let m = 1; m <= monthsN; m++) {
      const month = computeMonth(p, m, statuses);
      month.discountFactor = 1 / Math.pow(1 + discountRate, m / 12);
      month.npv = month.total * month.discountFactor;
      months.push(month);
    }
    const years = [];
    for (let y = 0; y < monthsN / 12; y++) {
      const slice = months.slice(y * 12, (y + 1) * 12);
      years.push({
        year: y + 1,
        total: slice.reduce((sum, x) => sum + x.total, 0),
        fixed: slice.reduce((sum, x) => sum + x.fixedTotal, 0),
        variable: slice.reduce((sum, x) => sum + x.variableTotal, 0),
        creditsEUR: slice.reduce((sum, x) => sum + x.creditsEUR, 0),
        credits: slice.reduce((sum, x) => sum + x.credits.totalCredits, 0),
        billableCredits: slice.reduce((sum, x) => sum + x.credits.billableCredits, 0),
        includedCredits: slice.reduce((sum, x) => sum + x.credits.includedCredits, 0),
        npv: slice.reduce((sum, x) => sum + x.npv, 0)
      });
    }
    return {
      months, years, monthsN,
      total: months.reduce((sum, x) => sum + x.total, 0),
      npv: months.reduce((sum, x) => sum + x.npv, 0)
    };
  }

  function annualizedAtMonth(rawParams, m, statuses) {
    return computeMonth(rawParams, m, statuses).total * 12;
  }

  function lineAmount(monthRes, lineId) {
    const line = monthRes.lines.find(x => x.id === lineId);
    return line ? line.amount : 0;
  }

  function summarize(rawParams, statuses) {
    const p = normalizeParams(rawParams);
    const proj = project(p, statuses);
    const last = proj.months[proj.months.length - 1];
    const year1 = proj.years[0];
    const runAnnual = last.total * 12;
    const baseline = num(p.baseline_hours_per_year);
    const gross = baseline * num(p.avoidable_share);
    const netH = gross - num(p.review_hours_per_year);
    const timeBenefit = netH * num(p.loaded_hourly_cost) * num(p.capture_rate);
    const pdeGross = gross * num(p.pde_share);
    const pdeNet = pdeGross - num(p.review_hours_per_year);
    const tsaNet = gross - pdeGross;
    const target = num(p.opex_base) * num(p.savings_target_rate);
    const savBase = target * num(p.attributable_share_base);
    const netBase = timeBenefit + savBase - runAnnual;
    const roiBase = runAnnual > EPS ? netBase / runAnnual : null;
    const breakeven = target > EPS ? Math.max(0, (runAnnual - timeBenefit) / target) : null;
    const savTarget = target * num(p.attributable_share_target);
    const netTarget = timeBenefit + savTarget - runAnnual;
    const roiTarget = runAnnual > EPS ? netTarget / runAnnual : null;
    const perUser = last.users > EPS ? runAnnual / last.users : null;
    const perMessage = last.messagesTotal > EPS ? runAnnual / (last.messagesTotal * 12) : null;
    const perRun = last.runsTotal > EPS ? runAnnual / (last.runsTotal * 12) : null;
    const perTerminal = num(p.terminals) > EPS ? runAnnual / num(p.terminals) : null;
    const storageRunAnnual = (lineAmount(last, 'storage_dataverse') + lineAmount(last, 'storage_dataverse_nonprod')) * 12;
    const licensesPARunAnnual = lineAmount(last, 'license_pa_premium') * 12;
    const creditsEURRunAnnual = last.billing.modeEUR * 12;
    const recommendedMode = last.billing.paygEUR <= last.billing.prepaidEUR ? 'payg' : 'prepaid';
    const optimalMonthly = Math.min(last.billing.paygEUR, last.billing.prepaidEUR);
    const potentialSavingMonthly = Math.max(0, last.billing.modeEUR - optimalMonthly);
    const packSize = num(p.prepaid_pack_credits);
    const packPrice = num(p.prepaid_pack_price);
    const paygPrice = num(p.payg_price_per_credit);
    const breakevenCreditsPerMonth = paygPrice > EPS && packSize > EPS && packPrice < packSize * paygPrice ? packPrice / paygPrice : null;

    return {
      proj, last, year1, runAnnual, tco: proj.total, tcoNpv: proj.npv,
      fixedRunAnnual: last.fixedTotal * 12, variableRunAnnual: last.variableTotal * 12,
      baseline, gross, netH, timeBenefit, pdeGross, pdeNet, tsaNet,
      target, netBase, roiBase, breakeven, netTarget, roiTarget,
      creditsYear: last.credits.totalCredits * 12,
      billableCreditsYear: last.credits.billableCredits * 12,
      includedCreditsYear: last.credits.includedCredits * 12,
      creditsEURRunAnnual, storageRunAnnual, licensesPARunAnnual,
      perUser, perMessage, perRun, perTerminal,
      usersRun: last.users, gbRun: last.gb, nonprodGbRun: last.nonprodGb,
      environmentCount: 1 + num(p.nonprod_environments),
      discountRate: num(p.discount_rate), annualPriceInflation: num(p.annual_price_inflation),
      billingRecommendation: {
        recommendedMode, optimalMonthly, potentialSavingMonthly,
        potentialSavingAnnual: potentialSavingMonthly * 12,
        breakevenCreditsPerMonth
      }
    };
  }

  function applyVolumeFactor(p, factor) {
    const q = clone(p);
    q.messages_per_month = num(q.messages_per_month) * factor;
    q.runs_per_month = num(q.runs_per_month) * factor;
    q.ai_builder_items_per_month = num(q.ai_builder_items_per_month) * factor;
    return q;
  }

  function scenarios(rawParams, statuses) {
    return CATALOG.SCENARIOS.map(sc => {
      const s = summarize(applyVolumeFactor(rawParams || {}, sc.volumeFactor), statuses);
      return {
        id: sc.id, label: sc.label, volumeFactor: sc.volumeFactor,
        runAnnual: s.runAnnual, tco: s.tco, tcoNpv: s.tcoNpv,
        netBase: s.netBase, roiBase: s.roiBase
      };
    });
  }

  function sensitivityValues(rawParams, driverId) {
    const p = normalizeParams(rawParams);
    const def = CATALOG.driverById(driverId) || CATALOG.priceById(driverId);
    if (!def) return [];
    const base = num(p[driverId]);
    const step = num(def.step) || 1;
    const candidates = base > EPS ? [base * 0.5, base, base * 2, base * 5] : [0, step * 10, step * 50, step * 100];
    const values = [];
    for (const candidate of candidates) {
      const value = CATALOG.normalizeValue(def, candidate);
      if (values.indexOf(value) === -1) values.push(value);
    }
    return values;
  }

  function sensitivity(rawParams, driverId, values, statuses) {
    return values.map(value => {
      const q = clone(rawParams || {});
      q[driverId] = value;
      const s = summarize(q, statuses);
      return { value, runAnnual: s.runAnnual, netBase: s.netBase, roiBase: s.roiBase, tcoNpv: s.tcoNpv, res: s };
    });
  }

  function tornado(rawParams, statuses, driverIds) {
    const p = normalizeParams(rawParams);
    const ids = driverIds || [
      'messages_per_month', 'output_tokens_per_message', 'rag_context_tokens',
      'storage_gb_per_month', 'pa_premium_users', 'credits_per_1k_input',
      'credits_per_1k_output', 'm365_copilot_users'
    ];
    const rows = [];
    for (const id of ids) {
      const def = CATALOG.driverById(id) || CATALOG.priceById(id);
      if (!def) continue;
      const values = sensitivityValues(p, id);
      if (values.length < 2) continue;
      const low = values[0];
      const high = values[values.length - 1];
      const lowResult = sensitivity(p, id, [low], statuses)[0];
      const highResult = sensitivity(p, id, [high], statuses)[0];
      rows.push({
        id, label: def.label, low, high,
        lowRunAnnual: lowResult.runAnnual, highRunAnnual: highResult.runAnnual,
        impact: Math.abs(highResult.runAnnual - lowResult.runAnnual)
      });
    }
    return rows.sort((a, b) => b.impact - a.impact);
  }

  function savingsGrid(rawParams, realizations, shares, statuses) {
    const p = normalizeParams(rawParams);
    const target = num(p.opex_base) * num(p.savings_target_rate);
    const s = summarize(p, statuses);
    return shares.map(share => {
      const row = { share };
      for (const realization of realizations) {
        const savings = target * realization * share;
        const net = s.timeBenefit + savings - s.runAnnual;
        row['real_' + realization] = { savings, net, roi: s.runAnnual > EPS ? net / s.runAnnual : null };
      }
      return row;
    });
  }

  const PORTFOLIO_SETTING_KEYS = [
    'horizon_years', 'billing_mode', 'prepaid_rollover', 'payg_price_per_credit',
    'prepaid_pack_credits', 'prepaid_pack_price', 'payg_capacity_units',
    'payg_capacity_price', 'fx_eur_per_usd', 'annual_price_inflation', 'discount_rate'
  ];

  function portfolioSettings(rawSettings) {
    const normalized = normalizeParams(rawSettings);
    const settings = {};
    for (const key of PORTFOLIO_SETTING_KEYS) settings[key] = normalized[key];
    return settings;
  }

  function projectPortfolio(rawProfiles, rawSettings, statuses) {
    const profiles = (rawProfiles || []).map((profile, index) => ({
      name: profile.name || 'Agent ' + (index + 1),
      params: normalizeParams(profile.params || profile)
    }));
    const settings = normalizeParams(rawSettings);
    const common = portfolioSettings(settings);
    const monthsN = Math.max(1, Math.round(num(common.horizon_years))) * 12;
    const st = statuses || {};
    const excluded = cid => st[cid] === 'écarté';
    const months = [];
    let cumulativeBillable = 0;

    for (let m = 1; m <= monthsN; m++) {
      const inflationFactor = Math.pow(1 + num(common.annual_price_inflation), (m - 1) / 12);
      const agentResults = profiles.map((profile, index) => {
        const agentParams = Object.assign({}, profile.params, common, {
          billing_mode: 'payg', payg_price_per_credit: 0, payg_capacity_units: 0
        });
        const month = computeMonth(agentParams, m, st);
        const directLines = month.lines.filter(line => line.id.indexOf('credits_') !== 0 && line.id !== 'payg_capacity');
        return {
          name: profile.name || 'Agent ' + (index + 1),
          month,
          directLines,
          directTotal: directLines.reduce((sum, line) => sum + line.amount, 0),
          grossCredits: month.credits.totalCredits,
          includedCredits: month.credits.includedCredits,
          billableCredits: month.credits.billableCredits
        };
      });
      const totalCredits = agentResults.reduce((sum, agent) => sum + agent.grossCredits, 0);
      const includedCredits = agentResults.reduce((sum, agent) => sum + agent.includedCredits, 0);
      const billableCredits = agentResults.reduce((sum, agent) => sum + agent.billableCredits, 0);
      cumulativeBillable += billableCredits;
      const fx = num(common.fx_eur_per_usd);
      const paygEUR = billableCredits * num(common.payg_price_per_credit) * fx * inflationFactor;
      const packSize = num(common.prepaid_pack_credits);
      let packs = 0;
      if (billableCredits > EPS) {
        if (packSize <= EPS) packs = Number.MAX_SAFE_INTEGER;
        else if (common.prepaid_rollover === 'full') packs = Math.ceil(cumulativeBillable / packSize);
        else packs = Math.ceil(billableCredits / packSize);
      }
      const prepaidEUR = packs * num(common.prepaid_pack_price) * fx * inflationFactor;
      const modeEUR = common.billing_mode === 'prepaid' ? prepaidEUR : (common.billing_mode === 'compare' ? Math.min(paygEUR, prepaidEUR) : paygEUR);
      const appliedMode = common.billing_mode === 'compare' ? (paygEUR <= prepaidEUR ? 'payg' : 'prepaid') : common.billing_mode;
      const capacityEUR = excluded('copilot_credits') ? 0 : num(common.payg_capacity_units) * num(common.payg_capacity_price) * fx * inflationFactor;
      const sharedTotal = modeEUR + capacityEUR;
      const lineMap = new Map(CATALOG.LINES.map(line => [line.id, {
        id: line.id, label: line.label, component: line.component, category: line.category,
        behavior: line.behavior, formula: line.formula, amount: 0
      }]));
      const addAmount = (id, amount, detail) => {
        const line = lineMap.get(id);
        if (!line) return;
        line.amount += excluded(line.component) ? 0 : amount;
        Object.assign(line, detail || {});
      };
      const partMap = new Map();
      for (const agent of agentResults) {
        for (const line of agent.directLines) addAmount(line.id, line.amount);
        for (const part of agent.month.credits.parts) {
          if (!partMap.has(part.id)) partMap.set(part.id, { id: part.id, credits: 0, billableCredits: 0 });
          const aggregate = partMap.get(part.id);
          aggregate.credits += part.credits;
          aggregate.billableCredits += part.billableCredits;
        }
      }
      for (const part of partMap.values()) {
        const amount = billableCredits > EPS ? modeEUR * part.billableCredits / billableCredits : 0;
        addAmount(part.id, amount, { credits: part.credits, billableCredits: part.billableCredits });
      }
      addAmount('payg_capacity', capacityEUR);
      const lines = CATALOG.LINES.map(line => lineMap.get(line.id));
      const agents = agentResults.map((agent, index) => {
        const ratio = billableCredits > EPS ? agent.billableCredits / billableCredits : (profiles.length ? 1 / profiles.length : 0);
        const creditCost = modeEUR * ratio;
        const capacityCost = capacityEUR * ratio;
        return {
          name: agent.name,
          directTotal: agent.directTotal,
          creditCost,
          capacityCost,
          sharedTotal: creditCost + capacityCost,
          total: agent.directTotal + creditCost + capacityCost,
          grossCredits: agent.grossCredits,
          includedCredits: agent.includedCredits,
          billableCredits: agent.billableCredits,
          index
        };
      });
      const fixedTotal = lines.filter(line => line.behavior === 'fixed').reduce((sum, line) => sum + line.amount, 0);
      const variableTotal = lines.filter(line => line.behavior === 'variable').reduce((sum, line) => sum + line.amount, 0);
      const discountFactor = 1 / Math.pow(1 + num(common.discount_rate), m / 12);
      const total = fixedTotal + variableTotal;
      for (const agent of agents) agent.npv = agent.total * discountFactor;
      months.push({
        month: m, lines, agents, fixedTotal, variableTotal, total,
        creditsEUR: lines.filter(line => line.category === 'credits').reduce((sum, line) => sum + line.amount, 0),
        creditConsumptionEUR: lines.filter(line => line.id.indexOf('credits_') === 0).reduce((sum, line) => sum + line.amount, 0),
        credits: { totalCredits, grossCredits: totalCredits, includedCredits, billableCredits },
        billing: { paygEUR, prepaidEUR, packs, mode: common.billing_mode, appliedMode, modeEUR, capacityEUR },
        discountFactor, npv: total * discountFactor,
        messagesTotal: agentResults.reduce((sum, agent) => sum + agent.month.messagesTotal, 0),
        users: agentResults.reduce((sum, agent) => sum + agent.month.users, 0),
        gb: agentResults.reduce((sum, agent) => sum + agent.month.gb + agent.month.nonprodGb, 0)
      });
    }

    const years = [];
    for (let y = 0; y < monthsN / 12; y++) {
      const slice = months.slice(y * 12, (y + 1) * 12);
      years.push({
        year: y + 1,
        total: slice.reduce((sum, month) => sum + month.total, 0),
        fixed: slice.reduce((sum, month) => sum + month.fixedTotal, 0),
        variable: slice.reduce((sum, month) => sum + month.variableTotal, 0),
        creditsEUR: slice.reduce((sum, month) => sum + month.creditsEUR, 0),
        credits: slice.reduce((sum, month) => sum + month.credits.totalCredits, 0),
        billableCredits: slice.reduce((sum, month) => sum + month.credits.billableCredits, 0),
        includedCredits: slice.reduce((sum, month) => sum + month.credits.includedCredits, 0),
        npv: slice.reduce((sum, month) => sum + month.npv, 0)
      });
    }
    const agents = profiles.map((profile, index) => ({
      name: profile.name,
      directTotal: months.reduce((sum, month) => sum + month.agents[index].directTotal, 0),
      sharedTotal: months.reduce((sum, month) => sum + month.agents[index].sharedTotal, 0),
      total: months.reduce((sum, month) => sum + month.agents[index].total, 0),
      npv: months.reduce((sum, month) => sum + month.agents[index].npv, 0)
    }));
    return {
      months, years, monthsN, agents,
      total: months.reduce((sum, month) => sum + month.total, 0),
      npv: months.reduce((sum, month) => sum + month.npv, 0)
    };
  }

  function summarizePortfolio(rawProfiles, rawSettings, statuses) {
    const profiles = rawProfiles || [];
    if (!profiles.length) return null;
    const settings = normalizeParams(rawSettings);
    const common = portfolioSettings(settings);
    const proj = projectPortfolio(profiles, settings, statuses);
    const last = proj.months[proj.months.length - 1];
    const separate = profiles.map(profile => summarize(Object.assign({}, profile.params || profile, common), statuses));
    const separateRunAnnual = separate.reduce((sum, result) => sum + result.runAnnual, 0);
    const separateTco = separate.reduce((sum, result) => sum + result.tco, 0);
    const separateTcoNpv = separate.reduce((sum, result) => sum + result.tcoNpv, 0);
    const runAnnual = last.total * 12;
    const recommendedMode = last.billing.paygEUR <= last.billing.prepaidEUR ? 'payg' : 'prepaid';
    const optimalMonthly = Math.min(last.billing.paygEUR, last.billing.prepaidEUR);
    const potentialSavingMonthly = Math.max(0, last.billing.modeEUR - optimalMonthly);
    return {
      proj, last, runAnnual, tco: proj.total, tcoNpv: proj.npv,
      creditsYear: last.credits.totalCredits * 12,
      billableCreditsYear: last.credits.billableCredits * 12,
      includedCreditsYear: last.credits.includedCredits * 12,
      creditsEURRunAnnual: last.billing.modeEUR * 12,
      perAgent: proj.agents.map((agent, index) => ({
        name: agent.name,
        runAnnual: last.agents[index].total * 12,
        tco: agent.total,
        tcoNpv: agent.npv,
        billableCreditsYear: last.agents[index].billableCredits * 12
      })),
      separateRunAnnual, separateTco, separateTcoNpv,
      mutualizationSavingRunAnnual: separateRunAnnual - runAnnual,
      mutualizationSavingTco: separateTco - proj.total,
      mutualizationSavingTcoNpv: separateTcoNpv - proj.npv,
      billingRecommendation: {
        recommendedMode,
        optimalMonthly,
        potentialSavingMonthly,
        potentialSavingAnnual: potentialSavingMonthly * 12
      }
    };
  }

  function validatePortfolioConsistency(rawProfiles, rawSettings, statuses) {
    const summary = summarizePortfolio(rawProfiles, rawSettings, statuses);
    if (!summary) return { checks: [], ok: true };
    const checks = [];
    const record = (key, ok, actual, expected) => checks.push({ key, ok: !!ok, actual, expected });
    const close = (key, actual, expected) => record(key, Number.isFinite(actual) && Number.isFinite(expected) && Math.abs(actual - expected) <= 1e-8 * Math.max(1, Math.abs(expected)), actual, expected);
    const month = summary.last;
    close('Portefeuille — total = somme des agents', month.agents.reduce((sum, agent) => sum + agent.total, 0), month.total);
    close('Portefeuille — TCO = somme des TCO agents', summary.proj.agents.reduce((sum, agent) => sum + agent.total, 0), summary.tco);
    close('Portefeuille — NPV = somme des NPV agents', summary.proj.agents.reduce((sum, agent) => sum + agent.npv, 0), summary.tcoNpv);
    close('Portefeuille — lignes de crédits = facturation commune', month.creditConsumptionEUR, month.billing.modeEUR);
    close('Portefeuille — crédits bruts = inclus + facturables', month.credits.includedCredits + month.credits.billableCredits, month.credits.totalCredits);
    close('Portefeuille — NPV = somme des mois', summary.proj.months.reduce((sum, item) => sum + item.npv, 0), summary.tcoNpv);
    if (summary.last.billing.mode === 'compare') {
      record('Portefeuille — arbitrage mode commun vs modes individuels', Number.isFinite(summary.tco) && Number.isFinite(summary.separateTco), summary.tco, summary.separateTco);
    } else {
      record('Portefeuille — mutualisation ≤ calculs séparés', summary.tco <= summary.separateTco + EPS, summary.tco, summary.separateTco);
    }
    return { checks, ok: checks.every(check => check.ok) };
  }

  function validateFixture(f) {
    const checks = [];
    const eq = (key, actual, expected, tol) => {
      const t = tol === undefined ? 1e-6 : tol;
      const ok = Number.isFinite(actual) && Math.abs(actual - expected) <= t * Math.max(1, Math.abs(expected));
      checks.push({ key, expected, actual, ok });
    };
    const check = (key, actual, expected, tol) => {
      if (expected !== undefined) eq(key, actual, expected, tol);
    };
    const s = summarize(f.params, f.statuses);
    const e = f.expected;
    check('runAnnual (coût annuel run-rate)', s.runAnnual, e.runAnnual);
    check('Crédits / an', s.creditsYear, e.creditsYear);
    check('Crédits facturables / an', s.billableCreditsYear, e.billableCreditsYear);
    check('Crédits inclus / an', s.includedCreditsYear, e.includedCreditsYear);
    check('Coût crédits € run-rate', s.creditsEURRunAnnual, e.creditsEUR_runAnnual);
    check('Licences PA € run-rate', s.licensesPARunAnnual, e.licensesPA_runAnnual);
    check('Stockage € run-rate (maturité)', s.storageRunAnnual, e.storage_runAnnual);
    if (e.storage_annualizedYear3 !== undefined) {
      check('Stockage annualisé année 3', (lineAmount(computeMonth(f.params, 36, f.statuses), 'storage_dataverse') + lineAmount(computeMonth(f.params, 36, f.statuses), 'storage_dataverse_nonprod')) * 12, e.storage_annualizedYear3);
    }
    check('Bénéfice temps €/an', s.timeBenefit, e.timeBenefit);
    check('Gain net amont (h)', s.pdeNet, e.pdeNet);
    check('Gain net aval (h)', s.tsaNet, e.tsaNet);
    check('Valeur nette base €', s.netBase, e.netBase);
    check('ROI base', s.roiBase, e.roiBase);
    check('Part au point mort', s.breakeven, e.breakevenShare, 1e-4);
    check('Valeur nette scénario cible €', s.netTarget, e.netTarget);
    check('ROI scénario cible', s.roiTarget, e.roiTarget);
    check('TCO nominal', s.tco, e.tco);
    check('TCO actualisé', s.tcoNpv, e.tcoNpv);
    if (e.sens) {
      for (const sens of e.sens) {
        const q = clone(f.params);
        q.messages_per_month = sens.messages_per_month;
        const rs = summarize(q, f.statuses);
        eq('Sensibilité messages=' + Math.round(sens.messages_per_month * 12) + '/an → run-rate €', rs.runAnnual, sens.runAnnual);
      }
    }
    return { fixture: f, checks, ok: checks.every(c => c.ok) };
  }

  function validateAll() {
    return (FIXTURES ? FIXTURES.FIXTURES : []).map(validateFixture);
  }

  function validateConsistency(rawParams, statuses) {
    const p = normalizeParams(rawParams);
    const st = statuses || {};
    const checks = [];
    const record = (key, ok, actual, expected) => checks.push({ key, ok: !!ok, actual, expected });
    const close = (key, actual, expected, tol) => {
      const t = tol === undefined ? 1e-8 : tol;
      record(key, Number.isFinite(actual) && Number.isFinite(expected) && Math.abs(actual - expected) <= t * Math.max(1, Math.abs(expected)), actual, expected);
    };
    const month = computeMonth(p, 1, st);
    const proj = project(p, st);
    const lineTotal = month.lines.reduce((sum, line) => sum + line.amount, 0);
    const monthTotal = proj.months.reduce((sum, item) => sum + item.total, 0);
    const yearTotal = proj.years.reduce((sum, item) => sum + item.total, 0);
    const npvTotal = proj.months.reduce((sum, item) => sum + item.npv, 0);
    close('Total mensuel = fixe + variable', month.fixedTotal + month.variableTotal, month.total);
    close('Total mensuel = somme des lignes', lineTotal, month.total);
    close('TCO = somme des mois', monthTotal, proj.total);
    close('TCO = somme des années', yearTotal, proj.total);
    close('TCO actualisé = somme des NPV mensuelles', npvTotal, proj.npv);
    close('Lignes de crédits = facturation retenue', month.creditConsumptionEUR, month.billing.modeEUR);
    close('Crédits bruts = inclus + facturables', month.credits.includedCredits + month.credits.billableCredits, month.credits.totalCredits);

    const compare = computeMonth(Object.assign({}, p, { billing_mode: 'compare' }), 1, st);
    close('Mode compare = minimum PAYG/prépayé', compare.billing.modeEUR, Math.min(compare.billing.paygEUR, compare.billing.prepaidEUR));

    const included = computeMonth(Object.assign({}, p, {
      m365_copilot_users: Math.max(1, num(p.m365_copilot_users)),
      m365_included_credits_per_user_month: 1000000000000
    }), 1, st);
    close('Capacité incluse plafonnée aux crédits bruts', included.credits.includedCredits, included.credits.totalCredits);
    close('Crédits facturables nuls avec capacité illimitée', included.credits.billableCredits, 0);

    const baseNonprod = computeMonth(Object.assign({}, p, {
      nonprod_environments: 0, nonprod_volume_factor: 0, m365_included_credits_per_user_month: 0
    }), 1, st);
    const scaledNonprod = computeMonth(Object.assign({}, p, {
      nonprod_environments: 2, nonprod_volume_factor: 0.5, m365_included_credits_per_user_month: 0
    }), 1, st);
    close('Facteur multi-environnements sur les crédits', scaledNonprod.credits.totalCredits, baseNonprod.credits.totalCredits * 2);

    const baseVolume = computeMonth(Object.assign({}, p, { volume_ramp_months: 0 }), 1, st);
    const rampedVolume = computeMonth(Object.assign({}, p, { volume_ramp_months: 2 }), 1, st);
    close('Rampe de volumes au mois 1', rampedVolume.messages, baseVolume.messages / 2);

    const discounted = project(Object.assign({}, p, { discount_rate: 0.1, annual_price_inflation: 0 }), st);
    record('NPV inférieure ou égale au TCO nominal', discounted.npv <= discounted.total + EPS, discounted.npv, discounted.total);
    const baseMonth12 = computeMonth(Object.assign({}, p, { annual_price_inflation: 0 }), 12, st);
    const inflatedMonth12 = computeMonth(Object.assign({}, p, { annual_price_inflation: 0.12 }), 12, st);
    record('Inflation positive ne réduit pas le coût', inflatedMonth12.total + EPS >= baseMonth12.total, inflatedMonth12.total, baseMonth12.total);
    return { checks, ok: checks.every(c => c.ok) };
  }

  function sourcesTable(p) {
    return CATALOG.PRICES.map(pr => ({
      id: pr.id, label: pr.label, value: p && p[pr.id] !== undefined ? p[pr.id] : pr.price,
      unit: pr.unit, currency: pr.currency || '', source: pr.source, status: pr.status,
      link: pr.link || '', note: pr.note || ''
    }));
  }

  return {
    computeMonth, project, summarize, annualizedAtMonth, lineAmount,
    scenarios, sensitivity, sensitivityValues, tornado, savingsGrid, applyVolumeFactor,
    projectPortfolio, summarizePortfolio, validatePortfolioConsistency,
    validateFixture, validateAll, validateConsistency, sourcesTable,
    collectDefaults, normalizeParams, clone, num
  };
});
