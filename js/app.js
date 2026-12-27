(function () {
  const C = window.AgentCostCatalog;
  const M = window.AgentCostModel;
  const IO = window.AgentCostIO;
  const STORAGE_KEY = 'agent-tco-coster-v2';
  const esc = IO.escapeHtml;

  const defaultStatuses = () => Object.fromEntries(C.COMPONENTS.map(component => [component.id, component.status]));
  const state = {
    params: C.collectDefaults(),
    statuses: defaultStatuses(),
    portfolio: [],
    tab: 'projection',
    sum: null,
    message: null
  };

  const content = document.getElementById('content');
  const messageEl = document.getElementById('app-message');
  const eur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 });
  const fmtEUR = value => value === null || value === undefined || !Number.isFinite(value) ? '—' : eur.format(value);
  const fmtN = (value, digits = 2) => value === null || value === undefined || !Number.isFinite(value) ? '—' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits }).format(value);
  const fmtPct = value => value === null || value === undefined || !Number.isFinite(value) ? '—' : new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 2 }).format(value);
  const fmtROI = value => value === null || value === undefined || !Number.isFinite(value) ? '—' : new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 }).format(value);
  const fmtCheck = value => typeof value === 'number' ? fmtN(value, 6) : (value === null || value === undefined ? '—' : String(value));

  const optionLabel = value => ({
    payg: 'PAYG à la consommation',
    prepaid: 'Prépayé par packs',
    compare: 'Comparer et retenir le moins cher',
    none: 'Réinitialisation mensuelle',
    full: 'Report intégral du cumul — à valider'
  })[value] || value;

  const badge = status => {
    const labels = { provided: 'fourni', hypothesis: 'hypothèse', 'to-verify': 'à vérifier', app: 'app', ok: 'OK', ko: 'ÉCART' };
    const className = ['provided', 'hypothesis', 'to-verify', 'app', 'ok', 'ko'].includes(status) ? status : 'app';
    return `<span class="badge ${className}">${esc(labels[status] || status)}</span>`;
  };

  function setMessage(text, type) {
    state.message = { text, type: type || 'ok' };
    renderMessage();
  }

  function renderMessage() {
    if (!messageEl) return;
    messageEl.className = 'app-message' + (state.message ? ' ' + state.message.type : '');
    messageEl.innerHTML = state.message ? esc(state.message.text) : '';
  }

  function persist() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          app: 'agent-tco-coster', version: IO.VERSION,
          params: state.params, componentStatuses: state.statuses,
          portfolio: state.portfolio
        }));
      }
    } catch (error) {}
  }

  function restore() {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const result = IO.validateImport(raw);
      if (result.ok) {
        state.params = result.params;
        state.statuses = result.statuses;
        state.portfolio = result.portfolio || [];
      }
    } catch (error) {}
  }

  function recompute() {
    state.sum = M.summarize(state.params, state.statuses);
  }

  function fieldHtml(def, kind) {
    const value = state.params[def.id];
    const id = 'field-' + kind + '-' + def.id;
    const attr = kind === 'price' ? 'data-price' : 'data-driver';
    const describedBy = def.note ? ` aria-describedby="${id}-note"` : '';
    const minimum = def.min !== undefined ? def.min : (def.price !== undefined ? 0 : '');
    const input = def.type === 'select'
      ? `<select id="${id}" ${attr}="${esc(def.id)}"${describedBy}>${def.options.map(option => `<option value="${esc(option)}" ${String(option) === String(value) ? 'selected' : ''}>${esc(optionLabel(option))}</option>`).join('')}</select>`
      : `<input type="number" id="${id}" ${attr}="${esc(def.id)}" value="${esc(value)}" min="${esc(minimum)}" max="${def.max !== undefined ? esc(def.max) : ''}" step="${def.step || 'any'}"${describedBy}>`;
    const link = def.link ? ` · <a href="${esc(def.link)}" target="_blank" rel="noopener">doc</a>` : '';
    return `<div class="field">
      <label for="${id}">${esc(def.label)}</label>
      <div class="meta">${input} <span class="unit">${esc(def.unit || '')}</span> ${badge(def.status)}${link}</div>
      ${def.note ? `<div class="note" id="${id}-note">${esc(def.note)}</div>` : ''}
    </div>`;
  }

  function renderPrices() {
    let html = '<h2>Catalogue de prix — seule source de chiffres durs, chacun sourcé et statuté</h2>';
    for (const group of C.PRICE_GROUPS) {
      const items = C.PRICES.filter(price => price.group === group.id);
      if (!items.length) continue;
      html += `<div class="panel"><h3>${esc(group.label)}</h3><div class="grid">${items.map(price => fieldHtml(price, 'price')).join('')}</div></div>`;
    }
    content.innerHTML = html;
  }

  function renderComponents() {
    const s = state.sum;
    const rows = C.COMPONENTS.map(component => {
      const cost = component.lines.reduce((sum, lineId) => sum + M.lineAmount(s.last, lineId) * 12, 0);
      const lineLabels = component.lines.length ? component.lines.map(lineId => {
        const line = C.lineById(lineId);
        return esc(line ? line.label : lineId);
      }).join('<br>') : '<span style="color:var(--muted)">aucune ligne de coût directe</span>';
      return `<tr>
        <td><strong>${esc(component.title)}</strong><div style="color:var(--muted);font-size:11px">${esc(component.role)}</div></td>
        <td><select class="status" data-component="${esc(component.id)}" aria-label="Statut — ${esc(component.title)}">
          ${C.STATUS_OPTIONS.map(status => `<option ${state.statuses[component.id] === status ? 'selected' : ''}>${esc(status)}</option>`).join('')}
        </select></td>
        <td>${lineLabels}</td>
        <td class="num">${cost ? fmtEUR(cost) + '/an' : '—'}</td>
      </tr>`;
    }).join('');
    content.innerHTML = `
      <h2>Baseline technique — les 16 composants autorisés</h2>
      <p class="legend">« Présent dans la stack » ≠ « requis ». <em>écarté</em> met à zéro les lignes du composant ; <em>à confirmer</em> = à prouver dans le tenant avant go-live.</p>
      <div class="panel"><table>
        <tr><th scope="col">Composant</th><th scope="col">Statut</th><th scope="col">Lignes de coût pilotées</th><th scope="col" class="num">Coût run-rate</th></tr>
        ${rows}
      </table></div>`;
  }

  function renderVolumes() {
    let html = '<h2>Volumes & croissance — entrées métier mesurables sur un pilote</h2>';
    for (const group of C.DRIVER_GROUPS) {
      const items = C.DRIVERS.filter(driver => driver.group === group.id);
      if (!items.length) continue;
      html += `<div class="panel"><h3>${esc(group.label)}</h3><div class="grid">${items.map(driver => fieldHtml(driver, 'driver')).join('')}</div></div>`;
    }
    content.innerHTML = html;
  }

  function barChart(items) {
    const max = Math.max(...items.map(item => Math.abs(item.value)), 1);
    const label = items.map(item => item.label + ' : ' + item.valText).join(', ');
    return `<div class="chart" role="img" aria-label="${esc(label)}">${items.map(item => `
      <div class="bar-row"><div>${esc(item.label)}</div>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.max(0.5, Math.min(100, Math.abs(item.value) / max * 100))}%;background:${item.color || 'var(--accent)'}"></div></div>
      <div class="bar-val">${esc(item.valText)}</div></div>`).join('')}</div>`;
  }

  function renderProjection() {
    const s = state.sum;
    const p = state.params;
    const recommendation = s.billingRecommendation;
    const kpis = `
      <div class="kpi"><div class="k">Coût année 1</div><div class="v">${fmtEUR(s.year1.total)}</div><div class="s">fixe ${fmtEUR(s.year1.fixed)} · variable ${fmtEUR(s.year1.variable)} · NPV ${fmtEUR(s.year1.npv)}</div></div>
      <div class="kpi"><div class="k">Run-rate annuel (fin d’horizon)</div><div class="v">${fmtEUR(s.runAnnual)}</div><div class="s">fixe ${fmtEUR(s.fixedRunAnnual)} · variable ${fmtEUR(s.variableRunAnnual)}</div></div>
      <div class="kpi"><div class="k">TCO nominal sur ${esc(p.horizon_years)} ans</div><div class="v">${fmtEUR(s.tco)}</div><div class="s">${s.proj.monthsN} mois projetés</div></div>
      <div class="kpi"><div class="k">TCO actualisé (NPV)</div><div class="v">${fmtEUR(s.tcoNpv)}</div><div class="s">actualisation ${fmtPct(s.discountRate)} · inflation ${fmtPct(s.annualPriceInflation)}</div></div>
      <div class="kpi"><div class="k">Crédits Copilot / an (run-rate)</div><div class="v" style="font-size:16px">${fmtN(s.creditsYear, 0)}</div><div class="s">facturables ${fmtN(s.billableCreditsYear, 0)} · inclus ${fmtN(s.includedCreditsYear, 0)}<br>${fmtEUR(s.creditsEURRunAnnual)}/an · mode ${esc(s.last.billing.appliedMode)}</div></div>
      <div class="kpi"><div class="k">Stockage Dataverse run-rate</div><div class="v" style="font-size:16px">${fmtN(s.gbRun + s.nonprodGbRun, 1)} Go</div><div class="s">${fmtEUR(s.storageRunAnnual)}/an · ${s.environmentCount} environnement(s)</div></div>
      <div class="kpi"><div class="k">Économie unitaire</div><div class="v" style="font-size:14px">${fmtEUR(s.perMessage)}/msg</div><div class="s">${fmtEUR(s.perUser)}/user · ${fmtEUR(s.perRun)}/run${s.perTerminal !== null ? ' · ' + fmtEUR(s.perTerminal) + '/terminal' : ''}</div></div>`;

    const yearRows = s.proj.years.map(year => `<tr><td>Année ${year.year}</td><td class="num">${fmtN(year.credits, 0)}</td><td class="num">${fmtN(year.billableCredits, 0)}</td><td class="num">${fmtEUR(year.creditsEUR)}</td><td class="num">${fmtEUR(year.fixed)}</td><td class="num">${fmtEUR(year.variable)}</td><td class="num"><strong>${fmtEUR(year.total)}</strong></td><td class="num">${fmtEUR(year.npv)}</td></tr>`).join('');
    const totalCredits = s.proj.years.reduce((sum, year) => sum + year.credits, 0);
    const totalBillable = s.proj.years.reduce((sum, year) => sum + year.billableCredits, 0);
    const totalCreditsEUR = s.proj.years.reduce((sum, year) => sum + year.creditsEUR, 0);

    const compRows = C.COMPONENTS.filter(component => component.lines.length).map(component => {
      const cost = component.lines.reduce((sum, lineId) => sum + M.lineAmount(s.last, lineId) * 12, 0);
      return { label: component.title, value: cost, valText: fmtEUR(cost) };
    }).filter(item => item.value !== 0);

    const lineRows = s.last.lines.map(line => {
      const component = C.COMPONENTS.find(item => item.id === line.component);
      const tag = component ? `<span class="tag">${esc(component.title.split('–')[0].trim())}</span>` : '';
      return `<tr><td>${esc(line.label)}${tag}</td><td>${esc(line.category)} · ${esc(line.behavior)}</td><td class="num">${fmtEUR(line.amount)}/mois</td><td class="num">${fmtEUR(line.amount * 12)}/an</td><td class="formula">${esc(line.formula)}</td></tr>`;
    }).join('');

    const billingBlock = `
      <div class="panel"><h3>Optimisation de la facturation des crédits</h3>
        <table>
          <tr><th scope="col">Indicateur</th><th scope="col" class="num">Valeur</th></tr>
          <tr><td>Mode sélectionné</td><td class="num">${esc(optionLabel(p.billing_mode))}</td></tr>
          <tr><td>Mode appliqué au run-rate</td><td class="num">${esc(optionLabel(s.last.billing.appliedMode))}</td></tr>
          <tr><td>PAYG annualisé</td><td class="num">${fmtEUR(s.last.billing.paygEUR * 12)}</td></tr>
          <tr><td>Prépayé annualisé (${fmtN(s.last.billing.packs, 0)} pack(s) au dernier mois)</td><td class="num">${fmtEUR(s.last.billing.prepaidEUR * 12)}</td></tr>
          <tr class="total"><td>Mode le moins cher</td><td class="num">${esc(optionLabel(recommendation.recommendedMode))}</td></tr>
          <tr><td>Économie potentielle vs mode appliqué</td><td class="num">${fmtEUR(recommendation.potentialSavingAnnual)}/an</td></tr>
          <tr><td>Seuil initial de rentabilité du prépayé</td><td class="num">${recommendation.breakevenCreditsPerMonth === null ? 'Non atteint avec les prix actuels' : fmtN(recommendation.breakevenCreditsPerMonth, 0) + ' crédits/mois'}</td></tr>
          <tr><td>Report des crédits prépayés</td><td class="num">${esc(optionLabel(p.prepaid_rollover))}</td></tr>
        </table>
      </div>`;

    const roiBlock = `
      <div class="two-col">
        <div class="panel"><h3>Bénéfices & résultat (run-rate nominal)</h3>
          <table>
            <tr><td>Baseline manuel</td><td class="num">${fmtN(s.baseline, 0)} h/an</td></tr>
            <tr><td>Gain brut (× ${fmtPct(p.avoidable_share)}) − revue ${fmtN(p.review_hours_per_year, 0)} h</td><td class="num">${fmtN(s.netH, 2)} h</td></tr>
            <tr><td>Bénéfice temps capté</td><td class="num">${fmtEUR(s.timeBenefit)}/an</td></tr>
            <tr><td>Split amont / aval (h)</td><td class="num">${fmtN(s.pdeNet, 3)} / ${fmtN(s.tsaNet, 3)}</td></tr>
            <tr><td>Cible savings (${fmtEUR(p.opex_base)} × ${fmtPct(p.savings_target_rate)})</td><td class="num">${fmtEUR(s.target)}/an</td></tr>
            <tr class="total"><td>Valeur nette — base (part attribuée ${fmtPct(p.attributable_share_base)})</td><td class="num" style="color:${s.netBase >= 0 ? 'var(--good)' : 'var(--bad)'}">${fmtEUR(s.netBase)}/an · ROI ${fmtROI(s.roiBase)}</td></tr>
            <tr><td>Point mort (part minimale de la cible)</td><td class="num">${fmtPct(s.breakeven)}</td></tr>
            <tr class="total"><td>Scénario cible (part ${fmtPct(p.attributable_share_target)})</td><td class="num" style="color:${s.netTarget >= 0 ? 'var(--good)' : 'var(--bad)'}">${fmtEUR(s.netTarget)}/an · ROI ${fmtROI(s.roiTarget)}</td></tr>
          </table>
          <p class="legend">Les bénéfices et ROI ci-dessus restent nominaux. La NPV actualise uniquement la trajectoire des coûts dans le TCO actualisé.</p>
        </div>
        <div class="panel"><h3>Coût run-rate par composant</h3>
        ${compRows.length ? barChart(compRows) : '<p class="legend">Aucune ligne active — voir onglet Composants.</p>'}</div>
      </div>`;

    content.innerHTML = `
      <h2>Projection — décomposer et anticiper le coût complet</h2>
      <div class="kpis">${kpis}</div>
      <div class="panel" style="margin-top:16px"><h3>Projection annuelle</h3>
        <table><tr><th scope="col">Année</th><th scope="col" class="num">Crédits bruts</th><th scope="col" class="num">Crédits facturables</th><th scope="col" class="num">Crédits €</th><th scope="col" class="num">Fixe €</th><th scope="col" class="num">Variable €</th><th scope="col" class="num">Total nominal €</th><th scope="col" class="num">NPV €</th></tr>${yearRows}
        <tr class="total"><td>TCO ${esc(p.horizon_years)} ans</td><td class="num">${fmtN(totalCredits, 0)}</td><td class="num">${fmtN(totalBillable, 0)}</td><td class="num">${fmtEUR(totalCreditsEUR)}</td><td></td><td></td><td class="num">${fmtEUR(s.tco)}</td><td class="num">${fmtEUR(s.tcoNpv)}</td></tr></table>
        ${barChart(s.proj.years.map(year => ({ label: 'Année ' + year.year, value: year.total, valText: fmtEUR(year.total) })))}
      </div>
      ${billingBlock}
      <div class="panel"><h3>Détail des lignes de coût (run-rate, dernier mois)</h3>
        <table><tr><th scope="col">Ligne</th><th scope="col">Catégorie · comportement</th><th scope="col" class="num">/mois</th><th scope="col" class="num">/an</th><th scope="col">Formule</th></tr>${lineRows}</table></div>
      ${roiBlock}`;
  }

  function sensTable(title, headers, rows) {
    return `<div class="panel"><h3>${esc(title)}</h3><table><tr>${headers.map(header => `<th scope="col" class="${header.num ? 'num' : ''}">${esc(header.label)}</th>`).join('')}</tr>
      ${rows.map(row => `<tr>${headers.map(header => `<td class="${header.num ? 'num' : ''}">${esc(row[header.key])}</td>`).join('')}</tr>`).join('')}</table></div>`;
  }

  function renderScenarios() {
    const p = state.params;
    const scenarioRows = M.scenarios(p, state.statuses).map(scenario => ({
      scenario: scenario.label, run: fmtEUR(scenario.runAnnual), tco: fmtEUR(scenario.tco),
      npv: fmtEUR(scenario.tcoNpv), net: fmtEUR(scenario.netBase), roi: fmtROI(scenario.roiBase)
    }));
    const configs = [
      { id: 'messages_per_month', title: 'Messages agent / mois', label: 'messages/mois', digits: 0 },
      { id: 'storage_gb_per_month', title: 'Croissance stockage (Go/mois)', label: 'Go/mois', digits: 1 },
      { id: 'pa_premium_users', title: 'Users Power Apps Premium', label: 'users', digits: 0 },
      { id: 'credits_per_1k_input', title: 'Taux crédits / 1k tokens input', label: 'crédits/1k tok', digits: 2 },
      { id: 'credits_per_1k_output', title: 'Taux crédits / 1k tokens output', label: 'crédits/1k tok', digits: 2 }
    ];
    const sensitivityTables = configs.map(config => {
      const values = M.sensitivityValues(p, config.id);
      const rows = M.sensitivity(p, config.id, values, state.statuses).map(result => ({
        value: fmtN(result.value, config.digits) + ' ' + config.label,
        run: fmtEUR(result.runAnnual), net: fmtEUR(result.netBase), roi: fmtROI(result.roiBase)
      }));
      return sensTable(config.title, [
        { key: 'value', label: config.label }, { key: 'run', label: 'Run-rate €', num: true },
        { key: 'net', label: 'Net €', num: true }, { key: 'roi', label: 'ROI', num: true }
      ], rows);
    }).join('');

    const tornado = M.tornado(p, state.statuses);
    const tornadoRows = tornado.map(row => ({
      driver: row.label, low: fmtN(row.low, 2), high: fmtN(row.high, 2),
      lowRun: fmtEUR(row.lowRunAnnual), highRun: fmtEUR(row.highRunAnnual), impact: fmtEUR(row.impact)
    }));
    const tornadoChart = barChart(tornado.map(row => ({ label: row.label, value: row.impact, valText: fmtEUR(row.impact), color: 'var(--warn)' })));

    const realizations = [0, 0.5, 1];
    const grid = M.savingsGrid(p, realizations, [0, 0.001, 0.01, 0.05, 1], state.statuses);
    const gridRows = grid.map(row => {
      const result = { share: fmtPct(row.share) };
      for (const key of Object.keys(row)) {
        if (key.startsWith('real_')) result[key] = `${fmtEUR(row[key].net)} (${fmtROI(row[key].roi)})`;
      }
      return result;
    });

    content.innerHTML = `
      <h2>Scénarios & sensibilités</h2>
      ${sensTable('Scénarios de volume (multiplicateur sur messages / runs / items)', [
        { key: 'scenario', label: 'Scénario' }, { key: 'run', label: 'Run-rate annuel', num: true },
        { key: 'tco', label: 'TCO nominal', num: true }, { key: 'npv', label: 'TCO actualisé', num: true },
        { key: 'net', label: 'Net base', num: true }, { key: 'roi', label: 'ROI', num: true }
      ], scenarioRows)}
      <div class="panel"><h3>Tornado — drivers priorisés par impact sur le run-rate</h3>
        ${tornadoChart}
        ${sensTable('Valeurs basses / hautes et impact', [
          { key: 'driver', label: 'Driver' }, { key: 'low', label: 'Valeur basse', num: true },
          { key: 'high', label: 'Valeur haute', num: true }, { key: 'lowRun', label: 'Run-rate bas', num: true },
          { key: 'highRun', label: 'Run-rate haut', num: true }, { key: 'impact', label: 'Impact', num: true }
        ], tornadoRows)}
      </div>
      <div class="two-col">${sensitivityTables}</div>
      ${sensTable('Cible savings — réalisation × part attribuable (net / ROI)', [{ key: 'share', label: 'Part attribuable \\ réalisation' }].concat(realizations.map(realization => ({ key: 'real_' + realization, label: fmtPct(realization), num: true }))), gridRows)}
      <p class="legend">Les valeurs de sensibilité sont dérivées de la saisie courante. La cible de savings est un objectif, pas un acquis : cas de base à ${fmtPct(p.attributable_share_base)}, 100 % n’est qu’une borne illustrative.</p>`;
  }

  function checkRows(checks) {
    return checks.map(check => `<tr>
      <td>${esc(check.key)}</td>
      <td class="num">${esc(fmtCheck(check.expected))}</td>
      <td class="num">${esc(fmtCheck(check.actual))}</td>
      <td>${badge(check.ok ? 'ok' : 'ko')}</td>
    </tr>`).join('');
  }

  function checksTable(checks) {
    return `<table><tr><th scope="col">Contrôle</th><th scope="col" class="num">Attendu</th><th scope="col" class="num">Calculé</th><th scope="col">Statut</th></tr>${checkRows(checks)}</table>`;
  }

  function renderPortfolio() {
    const summary = M.summarizePortfolio(state.portfolio, state.params, state.statuses);
    let html = `
      <h2>Portefeuille multi-agents — capacité tenant mutualisée</h2>
      <div class="panel">
        <button type="button" data-portfolio-action="add">Ajouter l’agent courant</button>
        <button type="button" class="secondary" data-portfolio-action="clear">Vider le portefeuille</button>
        <p class="legend">Chaque ajout fige les paramètres de l’agent courant. La facturation des crédits, la capacité PAYG, le FX, l’inflation, l’actualisation et l’horizon communs sont pilotés par les paramètres courants affichés dans les autres onglets. Les statuts des composants sont communs.</p>
      </div>`;
    if (!summary) {
      content.innerHTML = html + '<div class="panel"><p class="legend">Aucun agent dans le portefeuille. Ajoutez l’agent courant pour comparer la facturation mutualisée aux calculs séparés.</p></div>';
      return;
    }
    const savingClass = summary.mutualizationSavingTco >= 0 ? 'var(--good)' : 'var(--bad)';
    const kpis = `
      <div class="kpis">
        <div class="kpi"><div class="k">Run-rate mutualisé</div><div class="v">${fmtEUR(summary.runAnnual)}</div><div class="s">${state.portfolio.length} agent(s) · mode ${esc(summary.last.billing.appliedMode)}</div></div>
        <div class="kpi"><div class="k">TCO nominal mutualisé</div><div class="v">${fmtEUR(summary.tco)}</div><div class="s">TCO actualisé ${fmtEUR(summary.tcoNpv)}</div></div>
        <div class="kpi"><div class="k">TCO si calculs séparés</div><div class="v">${fmtEUR(summary.separateTco)}</div><div class="s">mêmes paramètres communs, capacité non mutualisée</div></div>
        <div class="kpi"><div class="k">Économie de mutualisation</div><div class="v" style="color:${savingClass}">${fmtEUR(summary.mutualizationSavingTco)}</div><div class="s">run-rate ${fmtEUR(summary.mutualizationSavingRunAnnual)}/an · NPV ${fmtEUR(summary.mutualizationSavingTcoNpv)}</div></div>
        <div class="kpi"><div class="k">Crédits du portefeuille / an</div><div class="v" style="font-size:16px">${fmtN(summary.creditsYear, 0)}</div><div class="s">facturables ${fmtN(summary.billableCreditsYear, 0)} · inclus ${fmtN(summary.includedCreditsYear, 0)}</div></div>
      </div>`;
    const profileRows = summary.perAgent.map((agent, index) => {
      const profile = state.portfolio[index];
      return `<tr>
        <td>${esc(agent.name)}</td>
        <td class="num">${fmtN(profile.params.messages_per_month, 0)}</td>
        <td class="num">${fmtN(agent.billableCreditsYear, 0)}</td>
        <td class="num">${fmtEUR(agent.runAnnual)}</td>
        <td class="num">${fmtEUR(agent.tco)}</td>
        <td class="num">${fmtEUR(agent.tcoNpv)}</td>
        <td><button type="button" class="secondary" data-portfolio-action="remove" data-index="${index}">Retirer</button></td>
      </tr>`;
    }).join('');
    const yearRows = summary.proj.years.map(year => `<tr><td>Année ${year.year}</td><td class="num">${fmtN(year.credits, 0)}</td><td class="num">${fmtN(year.billableCredits, 0)}</td><td class="num">${fmtEUR(year.total)}</td><td class="num">${fmtEUR(year.npv)}</td></tr>`).join('');
    content.innerHTML = html + `
      ${kpis}
      <div class="panel" style="margin-top:16px"><h3>Agents et ventilation des coûts communs</h3>
        <table><tr><th scope="col">Agent</th><th scope="col" class="num">Messages/mois</th><th scope="col" class="num">Crédits facturables/an</th><th scope="col" class="num">Run-rate ventilé</th><th scope="col" class="num">TCO ventilé</th><th scope="col" class="num">NPV ventilée</th><th scope="col">Action</th></tr>${profileRows}</table>
        <p class="legend">Les coûts directs restent propres à chaque agent. Les crédits et la capacité commune sont ventilés au prorata des crédits facturables, ou à parts égales si la consommation est nulle. En mode compare, une économie négative est possible si les agents auraient choisi des modes différents séparément : cet arbitrage est explicité, pas compté comme une incohérence.</p>
      </div>
      <div class="panel"><h3>Projection mutualisée</h3>
        <table><tr><th scope="col">Année</th><th scope="col" class="num">Crédits bruts</th><th scope="col" class="num">Crédits facturables</th><th scope="col" class="num">Total nominal €</th><th scope="col" class="num">NPV €</th></tr>${yearRows}</table>
      </div>`;
  }

  function renderValidation() {
    const results = M.validateAll();
    const consistency = M.validateConsistency(state.params, state.statuses);
    let html = '<h2>Validation — fixtures indépendantes et invariants du moteur</h2>';
    for (const result of results) {
      html += `<div class="panel"><h3>${esc(result.fixture.name)} — ${result.ok ? '<span class="badge ok">TOUS LES CONTRÔLES PASSENT</span>' : '<span class="badge ko">ÉCARTS DÉTECTÉS</span>'}</h3>
        <p class="legend">${esc(result.fixture.note)}</p>${checksTable(result.checks)}</div>`;
    }
    html += `<div class="panel"><h3>Cohérence de la saisie courante — ${consistency.ok ? '<span class="badge ok">TOUS LES INVARIANTS PASSENT</span>' : '<span class="badge ko">ÉCARTS DÉTECTÉS</span>'}</h3>
      <p class="legend">Sommes mensuelles/annuelles, lignes de crédits, capacités incluses, multi-environnements, rampe, inflation et actualisation.</p>
      ${checksTable(consistency.checks)}</div>`;
    if (state.portfolio.length) {
      const portfolioConsistency = M.validatePortfolioConsistency(state.portfolio, state.params, state.statuses);
      html += `<div class="panel"><h3>Cohérence du portefeuille — ${portfolioConsistency.ok ? '<span class="badge ok">TOUS LES INVARIANTS PASSENT</span>' : '<span class="badge ko">ÉCARTS DÉTECTÉS</span>'}</h3>
        <p class="legend">Ventilation par agent, facturation commune, NPV et comparaison aux calculs séparés.</p>
        ${checksTable(portfolioConsistency.checks)}</div>`;
    }
    content.innerHTML = html;
  }

  function renderSources() {
    const rows = M.sourcesTable(state.params).map(source => `<tr>
      <td>${esc(source.id)}</td><td>${esc(source.label)}</td>
      <td class="num">${fmtN(source.value, 4)} ${esc(source.unit)}${source.currency ? ' (' + esc(source.currency) + ')' : ''}</td>
      <td>${esc(source.source)}</td><td>${badge(source.status)}</td>
      <td>${source.link ? `<a href="${esc(source.link)}" target="_blank" rel="noopener">lien</a>` : ''}</td>
      <td style="color:var(--muted);font-size:11px">${esc(source.note)}</td></tr>`).join('');
    content.innerHTML = `
      <h2>Sources & limites — provenance de chaque prix</h2>
      <div class="panel"><table>
        <tr><th scope="col">Prix</th><th scope="col">Libellé</th><th scope="col" class="num">Valeur</th><th scope="col">Source</th><th scope="col">Statut</th><th scope="col">Réf</th><th scope="col">Limite / note</th></tr>
        ${rows}
      </table></div>
      <div class="panel"><h3>Limites permanentes et conventions de calcul</h3>
      <ul style="color:var(--muted);font-size:12.5px;line-height:1.6">
        <li>Aucun prix, quota, région, licence ou fonction n’est annoncé sans preuve : les éléments « à vérifier » nécessitent un test ciblé dans le tenant.</li>
        <li>Les crédits inclus M365 sont déduits uniquement lorsque leur capacité contractuelle est renseignée, et sont plafonnés à la consommation brute.</li>
        <li>Le mode compare affiche PAYG et prépayé puis retient explicitement le moins cher du mois ; le mode appliqué est visible dans les KPI et les exports.</li>
        <li>Par défaut, les crédits prépayés sont réinitialisés chaque mois. Le mode full cumule les crédits et les packs facturés mensuellement ; cette hypothèse est à valider contractuellement.</li>
        <li>Le facteur hors PROD s’applique aux crédits et au stockage de chaque environnement supplémentaire ; les coûts fixes hors PROD sont saisis séparément et les licences utilisateurs ne sont pas dupliquées.</li>
        <li>L’inflation est composée mensuellement à partir du mois 2. La NPV actualise les coûts en fin de mois ; les bénéfices et ROI run-rate restent nominaux.</li>
        <li>Les volumes et profils de tokens sont des hypothèses à mesurer sur le pilote, jamais des extrapolations.</li>
        <li>Le stockage Dataverse se mesure en base + log + fichiers ; aucune économie n’est déduite du nombre de colonnes.</li>
        <li>La cible de savings est un objectif ; l’attribution à la solution se valide avec Procurement / Finance.</li>
      </ul></div>`;
  }

  const RENDERERS = {
    prices: renderPrices,
    components: renderComponents,
    volumes: renderVolumes,
    projection: renderProjection,
    scenarios: renderScenarios,
    validation: renderValidation,
    portfolio: renderPortfolio,
    sources: renderSources
  };

  function render() {
    recompute();
    document.querySelectorAll('#tabs button').forEach(button => {
      const active = button.dataset.tab === state.tab;
      button.classList.toggle('active', active);
      if (button.setAttribute) button.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    if (content.setAttribute) content.setAttribute('aria-labelledby', 'tab-' + state.tab);
    RENDERERS[state.tab]();
    renderMessage();
    persist();
  }

  document.getElementById('tabs').addEventListener('click', event => {
    const button = event.target.closest('button[data-tab]');
    if (!button) return;
    state.tab = button.dataset.tab;
    render();
  });

  content.addEventListener('click', event => {
    const button = event.target.closest('[data-portfolio-action]');
    if (!button) return;
    const action = button.dataset.portfolioAction;
    if (action === 'add') {
      state.portfolio.push({ name: 'Agent ' + (state.portfolio.length + 1), params: Object.assign({}, state.params) });
      setMessage('Agent courant ajouté au portefeuille.', 'ok');
      render();
    } else if (action === 'remove') {
      const index = Number(button.dataset.index);
      if (Number.isInteger(index) && index >= 0 && index < state.portfolio.length) state.portfolio.splice(index, 1);
      render();
    } else if (action === 'clear') {
      state.portfolio = [];
      setMessage('Portefeuille vidé.', 'ok');
      render();
    }
  });

  content.addEventListener('input', event => {
    const element = event.target.closest('[data-driver],[data-price]');
    if (element) {
      const id = element.dataset.driver || element.dataset.price;
      const def = C.driverById(id) || C.priceById(id);
      if (!def) return;
      if (def.type !== 'select' && (element.value === '' || !Number.isFinite(Number(element.value)))) {
        setMessage('Valeur numérique invalide pour ' + def.label + '.', 'error');
        return;
      }
      const normalized = C.normalizeValue(def, element.value);
      if (def.type !== 'select' && normalized !== Number(element.value)) {
        setMessage(def.label + ' ajusté à ' + normalized + ' selon ses bornes.', 'warn');
      }
      state.params[id] = normalized;
      render();
      return;
    }
    const componentSelect = event.target.closest('[data-component]');
    if (componentSelect && C.STATUS_OPTIONS.includes(componentSelect.value)) {
      state.statuses[componentSelect.dataset.component] = componentSelect.value;
      render();
    }
  });

  function download(name, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/plain' });
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(blob);
    anchor.download = name;
    anchor.click();
    URL.revokeObjectURL(anchor.href);
  }

  const csvCell = value => '"' + String(value === null || value === undefined ? '' : value).replace(/"/g, '""') + '"';
  const csv = rows => rows.map(row => row.map(csvCell).join(',')).join('\n');
  const mdCell = value => String(value === null || value === undefined ? '' : value).replace(/\|/g, '\\|');

  document.getElementById('btn-export-json').addEventListener('click', () => {
    recompute();
    const portfolioSummary = M.summarizePortfolio(state.portfolio, state.params, state.statuses);
    download('agent-tco.json', JSON.stringify(IO.buildExport(state.params, state.statuses, state.sum, state.portfolio, portfolioSummary), null, 2), 'application/json');
  });

  document.getElementById('btn-export-csv').addEventListener('click', () => {
    recompute();
    const rows = [['ligne', 'composant', 'categorie', 'comportement', 'EUR_par_mois_runrate', 'EUR_par_an_runrate', 'formule']]
      .concat(state.sum.last.lines.map(line => [line.label, line.component, line.category, line.behavior, line.amount.toFixed(2), (line.amount * 12).toFixed(2), line.formula]))
      .concat([['TOTAL run-rate annuel', '', '', '', '', state.sum.runAnnual.toFixed(2), '']]);
    download('agent-tco-lines.csv', csv(rows), 'text/csv');
  });

  document.getElementById('btn-export-projection-csv').addEventListener('click', () => {
    recompute();
    const rows = [['section', 'periode', 'total_eur', 'fixe_eur', 'variable_eur', 'credits_bruts', 'credits_facturables', 'credits_inclus', 'npv_eur']];
    for (const month of state.sum.proj.months) {
      rows.push(['mensuel', month.month, month.total.toFixed(2), month.fixedTotal.toFixed(2), month.variableTotal.toFixed(2), month.credits.totalCredits.toFixed(2), month.credits.billableCredits.toFixed(2), month.credits.includedCredits.toFixed(2), month.npv.toFixed(2)]);
    }
    for (const year of state.sum.proj.years) {
      rows.push(['annuel', year.year, year.total.toFixed(2), year.fixed.toFixed(2), year.variable.toFixed(2), year.credits.toFixed(2), year.billableCredits.toFixed(2), year.includedCredits.toFixed(2), year.npv.toFixed(2)]);
    }
    download('agent-tco-projection.csv', csv(rows), 'text/csv');
  });

  document.getElementById('btn-export-md').addEventListener('click', () => {
    recompute();
    const s = state.sum;
    const recommendation = s.billingRecommendation;
    const markdown = [
      '# Rapport TCO agent — Copilot Studio stack', '',
      '## Run-rate annuel nominal',
      `- Total : **${fmtEUR(s.runAnnual)}** (fixe ${fmtEUR(s.fixedRunAnnual)} · variable ${fmtEUR(s.variableRunAnnual)})`,
      `- Année 1 : ${fmtEUR(s.year1.total)} · TCO nominal ${state.params.horizon_years} ans : ${fmtEUR(s.tco)} · TCO actualisé : ${fmtEUR(s.tcoNpv)}`,
      `- Crédits bruts : ${fmtN(s.creditsYear, 0)}/an · facturables : ${fmtN(s.billableCreditsYear, 0)} · inclus : ${fmtN(s.includedCreditsYear, 0)}`,
      `- Coût crédits : ${fmtEUR(s.creditsEURRunAnnual)}/an · mode appliqué : ${optionLabel(s.last.billing.appliedMode)}`,
      `- Stockage : ${fmtN(s.gbRun + s.nonprodGbRun, 1)} Go → ${fmtEUR(s.storageRunAnnual)}/an · environnements : ${s.environmentCount}`,
      `- Économie unitaire : ${fmtEUR(s.perMessage)}/message · ${fmtEUR(s.perUser)}/user · ${fmtEUR(s.perRun)}/run`, '',
      '## Optimisation de facturation',
      `- Mode recommandé : ${optionLabel(recommendation.recommendedMode)} · économie potentielle : ${fmtEUR(recommendation.potentialSavingAnnual)}/an`,
      `- Seuil initial de rentabilité du prépayé : ${recommendation.breakevenCreditsPerMonth === null ? 'non atteint' : fmtN(recommendation.breakevenCreditsPerMonth, 0) + ' crédits/mois'}`, '',
      '## Projection annuelle', '',
      '| Année | Crédits bruts | Crédits facturables | Total nominal € | NPV € |', '|---|---|---|---|---|',
      ...s.proj.years.map(year => `| ${year.year} | ${fmtN(year.credits, 0)} | ${fmtN(year.billableCredits, 0)} | ${fmtEUR(year.total)} | ${fmtEUR(year.npv)} |`), '',
      '## Résultat nominal', `- Bénéfice temps : ${fmtEUR(s.timeBenefit)}/an · net base : ${fmtEUR(s.netBase)} (ROI ${fmtROI(s.roiBase)})`,
      `- Point mort : ${fmtPct(s.breakeven)} de la cible ${fmtEUR(s.target)} · scénario cible : ${fmtEUR(s.netTarget)} (ROI ${fmtROI(s.roiTarget)})`, '',
      '## Scénarios', '', '| Scénario | Run-rate € | TCO € | NPV € | Net base € | ROI |', '|---|---|---|---|---|---|',
      ...M.scenarios(state.params, state.statuses).map(scenario => `| ${mdCell(scenario.label)} | ${fmtEUR(scenario.runAnnual)} | ${fmtEUR(scenario.tco)} | ${fmtEUR(scenario.tcoNpv)} | ${fmtEUR(scenario.netBase)} | ${fmtROI(scenario.roiBase)} |`), '',
      '## Lignes de coût (run-rate)', '', '| Ligne | Composant | €/an | Formule |', '|---|---|---|---|',
      ...s.last.lines.map(line => `| ${mdCell(line.label)} | ${mdCell(line.component)} | ${(line.amount * 12).toFixed(2)} | ${mdCell(line.formula)} |`), '',
      '## Prix & sources', '', '| Prix | Valeur | Source | Statut | Note |', '|---|---|---|---|---|',
      ...M.sourcesTable(state.params).map(source => `| ${mdCell(source.id)} | ${fmtN(source.value, 4)} ${mdCell(source.unit)} | ${mdCell(source.source)} | ${mdCell(source.status)} | ${mdCell(source.note)} |`), ''
    ].join('\n');
    download('agent-tco-report.md', markdown, 'text/markdown');
  });

  function applyImport(text) {
    const result = IO.validateImport(text);
    if (!result.ok) {
      setMessage('Import refusé : ' + result.errors.join(' '), 'error');
      return false;
    }
    state.params = result.params;
    state.statuses = result.statuses;
    state.portfolio = result.portfolio || [];
    state.tab = 'projection';
    setMessage('Import réussi.' + (result.warnings.length ? ' ' + result.warnings.join(' ') : ''), result.warnings.length ? 'warn' : 'ok');
    render();
    return true;
  }

  document.getElementById('btn-import').addEventListener('click', () => {
    const input = document.getElementById('import-json');
    if (input && input.click) input.click();
  });

  document.getElementById('import-json').addEventListener('change', event => {
    const file = event.target.files && event.target.files[0];
    if (!file || typeof file.text !== 'function') {
      setMessage('Lecture du fichier impossible dans ce navigateur.', 'error');
      return;
    }
    file.text().then(applyImport).catch(error => setMessage('Lecture du fichier impossible : ' + error.message, 'error'));
  });

  document.getElementById('btn-reset').addEventListener('click', () => {
    state.params = C.collectDefaults();
    state.statuses = defaultStatuses();
    state.portfolio = [];
    setMessage('Valeurs par défaut restaurées.', 'ok');
    render();
  });

  window.AgentCostApp = {
    getState: () => ({
      params: Object.assign({}, state.params),
      statuses: Object.assign({}, state.statuses),
      portfolio: state.portfolio.map(profile => ({ name: profile.name, params: Object.assign({}, profile.params) })),
      tab: state.tab
    }),
    applyImport
  };

  restore();
  render();
})();
