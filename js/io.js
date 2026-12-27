(function (root, factory) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const catalog = isNode ? require('./catalog.js') : root.AgentCostCatalog;
  const api = factory(catalog);
  if (isNode) module.exports = api;
  root.AgentCostIO = api;
})(typeof self !== 'undefined' ? self : globalThis, function (CATALOG) {
  const VERSION = 2;

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function buildExport(params, statuses, summary, portfolio, portfolioSummary) {
    const result = {
      app: 'agent-tco-coster',
      version: VERSION,
      exportedAt: new Date().toISOString(),
      params: Object.assign({}, params),
      componentStatuses: Object.assign({}, statuses),
      summary: {
        runAnnual: summary.runAnnual,
        tco: summary.tco,
        tcoNpv: summary.tcoNpv,
        year1: summary.year1.total,
        netBase: summary.netBase,
        roiBase: summary.roiBase,
        creditsYear: summary.creditsYear,
        billableCreditsYear: summary.billableCreditsYear,
        includedCreditsYear: summary.includedCreditsYear,
        billing: summary.last.billing,
        billingRecommendation: summary.billingRecommendation
      },
      projection: {
        months: summary.proj.months.map(month => ({
          month: month.month,
          total: month.total,
          fixed: month.fixedTotal,
          variable: month.variableTotal,
          credits: month.credits.totalCredits,
          billableCredits: month.credits.billableCredits,
          includedCredits: month.credits.includedCredits,
          discountFactor: month.discountFactor,
          npv: month.npv
        })),
        years: summary.proj.years.map(year => ({
          year: year.year,
          total: year.total,
          fixed: year.fixed,
          variable: year.variable,
          credits: year.credits,
          billableCredits: year.billableCredits,
          includedCredits: year.includedCredits,
          creditsEUR: year.creditsEUR,
          npv: year.npv
        }))
      },
      runRateLines: summary.last.lines
    };
    if (portfolio) {
      result.portfolio = portfolio.map((profile, index) => ({
        name: profile.name || 'Agent ' + (index + 1),
        params: Object.assign({}, profile.params)
      }));
      if (portfolioSummary) {
        result.portfolioSummary = {
          runAnnual: portfolioSummary.runAnnual,
          tco: portfolioSummary.tco,
          tcoNpv: portfolioSummary.tcoNpv,
          separateTco: portfolioSummary.separateTco,
          mutualizationSavingTco: portfolioSummary.mutualizationSavingTco,
          perAgent: portfolioSummary.perAgent
        };
      }
    }
    return result;
  }

  function validateParams(rawParams, prefix) {
    const errors = [];
    const warnings = [];
    const params = CATALOG.collectDefaults();
    const defs = CATALOG.DRIVERS.concat(CATALOG.PRICES);
    const known = new Set(defs.map(def => def.id));
    const raw = rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams) ? rawParams : {};
    const label = prefix || '';
    if (!rawParams || typeof rawParams !== 'object' || Array.isArray(rawParams)) errors.push(label + 'Propriété params objet requise.');
    for (const key of Object.keys(raw)) {
      if (!known.has(key)) errors.push(label + 'Paramètre inconnu : ' + key);
    }
    for (const def of defs) {
      if (!Object.prototype.hasOwnProperty.call(raw, def.id)) continue;
      const value = raw[def.id];
      if (def.type === 'select') {
        const option = def.options.map(String).find(item => item === String(value));
        if (option === undefined) errors.push(label + 'Valeur invalide pour ' + def.id + ' : ' + value);
        else params[def.id] = option;
        continue;
      }
      const n = Number(value);
      if (value === null || value === '' || !Number.isFinite(n)) {
        errors.push(label + 'Valeur numérique invalide pour ' + def.id + ' : ' + value);
        continue;
      }
      const normalized = CATALOG.normalizeValue(def, n);
      if (normalized !== n) warnings.push(label + def.id + ' ajusté de ' + n + ' à ' + normalized + ' selon ses bornes.');
      params[def.id] = normalized;
    }
    return { params, errors, warnings };
  }

  function validateImport(input) {
    const errors = [];
    const warnings = [];
    let data = input;
    if (typeof input === 'string') {
      try {
        data = JSON.parse(input);
      } catch (error) {
        return { ok: false, errors: ['JSON invalide : ' + error.message], warnings, params: null, statuses: null, portfolio: [] };
      }
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, errors: ['Le fichier doit contenir un objet JSON.'], warnings, params: null, statuses: null, portfolio: [] };
    }
    if (data.app && data.app !== 'agent-tco-coster') errors.push('Application source inconnue : ' + data.app);
    if (data.version && Number(data.version) > VERSION) errors.push('Version du fichier non prise en charge : ' + data.version);
    const paramResult = validateParams(data.params, '');
    const params = paramResult.params;
    errors.push(...paramResult.errors);
    warnings.push(...paramResult.warnings);
    const statuses = Object.fromEntries(CATALOG.COMPONENTS.map(component => [component.id, component.status]));
    const rawStatuses = data.componentStatuses || data.statuses || {};
    if (typeof rawStatuses !== 'object' || Array.isArray(rawStatuses)) {
      errors.push('componentStatuses doit être un objet.');
    } else {
      const componentIds = new Set(CATALOG.COMPONENTS.map(component => component.id));
      for (const key of Object.keys(rawStatuses)) {
        if (!componentIds.has(key)) {
          errors.push('Composant inconnu : ' + key);
          continue;
        }
        if (CATALOG.STATUS_OPTIONS.indexOf(rawStatuses[key]) === -1) {
          errors.push('Statut invalide pour ' + key + ' : ' + rawStatuses[key]);
          continue;
        }
        statuses[key] = rawStatuses[key];
      }
    }
    const portfolio = [];
    if (data.portfolio !== undefined && !Array.isArray(data.portfolio)) {
      errors.push('portfolio doit être un tableau.');
    } else if (Array.isArray(data.portfolio)) {
      data.portfolio.forEach((profile, index) => {
        const prefix = 'portfolio[' + index + '] ';
        if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
          errors.push(prefix + 'profil objet requis.');
          return;
        }
        if (profile.name !== undefined && typeof profile.name !== 'string') errors.push(prefix + 'name doit être une chaîne.');
        if (typeof profile.name === 'string' && profile.name.length > 80) errors.push(prefix + 'name limité à 80 caractères.');
        const result = validateParams(profile.params, prefix);
        errors.push(...result.errors);
        warnings.push(...result.warnings);
        portfolio.push({ name: profile.name || 'Agent ' + (index + 1), params: result.params });
      });
    }
    return { ok: errors.length === 0, errors, warnings, params, statuses, portfolio };
  }

  return { VERSION, escapeHtml, buildExport, validateImport };
});
