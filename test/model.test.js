const assert = require('node:assert');
const path = require('node:path');
const C = require(path.join(__dirname, '..', 'js', 'catalog.js'));
const M = require(path.join(__dirname, '..', 'js', 'model.js'));

function close(actual, expected, tol = 1e-9, label = '') {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    `${label}: expected ${expected}, got ${actual}`);
}

const p = C.collectDefaults();

let m1 = M.computeMonth(p, 1);
assert.ok(m1.total > 0, 'month 1 has a positive cost');
assert.strictEqual(m1.lines.length, C.LINES.length, 'all cost lines emitted');
close(M.lineAmount(m1, 'license_pa_premium'), 5 * 17.3, 1e-12, 'PA premium 5 users');
close(M.lineAmount(m1, 'build'), 0, 1e-12, 'no build by default');

const p2 = Object.assign({}, p, { build_cost: 10000, other_monthly_cost: 100 });
close(M.lineAmount(M.computeMonth(p2, 1), 'build'), 10000, 1e-12, 'build in month 1 only');
close(M.lineAmount(M.computeMonth(p2, 2), 'build'), 0, 1e-12, 'build not in month 2');
close(M.lineAmount(M.computeMonth(p2, 2), 'run_other'), 100, 1e-12, 'other run cost monthly');

const p3 = Object.assign({}, p, { messages_per_month: 1200, meta_prompt_tokens: 500, rag_context_tokens: 500, history_tokens: 0, user_input_tokens: 0, output_tokens_per_message: 1000, credits_per_1k_input: 2, credits_per_1k_output: 4 });
const m3 = M.computeMonth(p3, 1);
close(m3.credits.tokensIn, 1200 * 1000, 1e-12, 'input tokens');
close(m3.credits.tokensOut, 1200 * 1000, 1e-12, 'output tokens');
close(m3.credits.totalCredits, 1200 * 1000 / 1000 * 2 + 1200 * 1000 / 1000 * 4, 1e-12, 'credits in+out');
close(m3.billing.paygEUR, m3.credits.totalCredits * 0.01 * 0.92, 1e-12, 'payg EUR');

const pPre = Object.assign({}, p3, { billing_mode: 'prepaid' });
const mPre = M.computeMonth(pPre, 1);
assert.strictEqual(mPre.billing.packs, Math.ceil(mPre.credits.totalCredits / 25000), 'prepaid packs rounded up');
close(mPre.billing.prepaidEUR, mPre.billing.packs * 200 * 0.92, 1e-12, 'prepaid EUR');

const p4 = Object.assign({}, p, { pa_premium_users: 10, ramp_months: 6 });
close(M.computeMonth(p4, 1).lines.find(l => l.id === 'license_pa_premium').users, 10 / 6, 1e-12, 'ramp month 1');
close(M.computeMonth(p4, 6).lines.find(l => l.id === 'license_pa_premium').users, 10, 1e-12, 'ramp full at month 6');
close(M.computeMonth(p4, 12).lines.find(l => l.id === 'license_pa_premium').users, 10, 1e-12, 'ramp capped');

const p5 = Object.assign({}, p, { storage_initial_gb: 10, storage_gb_per_month: 2 });
close(M.computeMonth(p5, 1).gb, 12, 1e-12, 'gb month 1 = initial + growth×m');
close(M.computeMonth(p5, 12).gb, 34, 1e-12, 'gb month 12');

const p6 = Object.assign({}, p, { horizon_years: 3 });
const proj = M.project(p6);
assert.strictEqual(proj.months.length, 36, '36 months');
assert.strictEqual(proj.years.length, 3, '3 years');
close(proj.total, proj.months.reduce((s, x) => s + x.total, 0), 1e-12, 'TCO = sum of months');
close(proj.years.reduce((s, y) => s + y.total, 0), proj.total, 1e-12, 'years sum = TCO');

const s = M.summarize(p6);
close(s.runAnnual, proj.months[35].total * 12, 1e-12, 'runAnnual = last month × 12');
assert.strictEqual(s.breakeven, null, 'breakeven null without savings target');

const excl = M.summarize(p6, { power_apps: 'écarté', dataverse: 'écarté' });
close(M.lineAmount(excl.last, 'license_pa_premium'), 0, 1e-12, 'excluded component zeroed');
close(M.lineAmount(excl.last, 'storage_dataverse'), 0, 1e-12, 'excluded storage zeroed');
assert.ok(excl.runAnnual < s.runAnnual, 'exclusion lowers cost');

const sc = M.scenarios(p6);
assert.strictEqual(sc.length, 3, '3 scenarios');
assert.ok(sc[0].runAnnual <= sc[1].runAnnual && sc[1].runAnnual <= sc[2].runAnnual, 'scenario ordering low≤base≤high');

const sens = M.sensitivity(p6, 'messages_per_month', [1000, 10000]);
assert.ok(sens[1].runAnnual > sens[0].runAnnual, 'more messages → higher cost');

const grid = M.savingsGrid(Object.assign({}, p6, { opex_base: 1000000, savings_target_rate: 0.05 }), [0, 1], [0, 1]);
close(grid[1]['real_1'].savings, 50000, 1e-9, 'grid savings 100%×100%');

const compare = M.computeMonth(Object.assign({}, p, { billing_mode: 'compare' }), 1);
close(compare.billing.modeEUR, Math.min(compare.billing.paygEUR, compare.billing.prepaidEUR), 1e-12, 'compare uses cheapest billing');
assert.ok(['payg', 'prepaid'].includes(compare.billing.appliedMode), 'compare exposes applied mode');
const compareHigh = M.computeMonth(Object.assign({}, p, { billing_mode: 'compare', messages_per_month: 50000 }), 1);
assert.strictEqual(compareHigh.billing.appliedMode, 'prepaid', 'compare selects prepaid at high volume');

assert.strictEqual(C.normalizeValue(C.driverById('pa_premium_users'), -4), 0, 'driver minimum enforced');
assert.strictEqual(C.normalizeValue(C.driverById('horizon_years'), 99), 10, 'driver maximum enforced');
assert.strictEqual(C.normalizeValue(C.driverById('pa_premium_users'), 3.6), 4, 'integer driver rounded');
assert.strictEqual(C.normalizeValue(C.driverById('billing_mode'), 'invalid'), 'payg', 'invalid select falls back');

const includedBase = Object.assign({}, p, {
  messages_per_month: 1000, runs_per_month: 0, ai_builder_items_per_month: 0,
  nonprod_environments: 0, m365_copilot_users: 2, m365_included_credits_per_user_month: 0
});
const grossMonth = M.computeMonth(includedBase, 1);
const includedMonth = M.computeMonth(Object.assign({}, includedBase, { m365_included_credits_per_user_month: 100 }), 1);
close(includedMonth.credits.includedCredits, Math.min(grossMonth.credits.totalCredits, 200), 1e-12, 'included credits capped by usage');
close(includedMonth.credits.billableCredits, grossMonth.credits.totalCredits - includedMonth.credits.includedCredits, 1e-12, 'billable credits net of included capacity');
close(includedMonth.billing.paygEUR, includedMonth.credits.billableCredits * 0.01 * 0.92, 1e-12, 'PAYG applies to billable credits only');

const nonprodBase = M.computeMonth(Object.assign({}, p, {
  nonprod_environments: 0, nonprod_volume_factor: 0, nonprod_fixed_monthly_cost: 10,
  m365_included_credits_per_user_month: 0
}), 1);
const nonprodScaled = M.computeMonth(Object.assign({}, p, {
  nonprod_environments: 2, nonprod_volume_factor: 0.5, nonprod_fixed_monthly_cost: 10,
  m365_included_credits_per_user_month: 0
}), 1);
close(nonprodScaled.credits.totalCredits, nonprodBase.credits.totalCredits * 2, 1e-12, 'nonprod credit scaling');
close(M.lineAmount(nonprodScaled, 'storage_dataverse_nonprod'), M.lineAmount(nonprodBase, 'storage_dataverse'), 1e-12, 'nonprod storage scaling');
close(M.lineAmount(nonprodScaled, 'run_nonprod'), 20, 1e-12, 'nonprod fixed cost');

const volumeRampParams = Object.assign({}, p, { messages_per_month: 1000, volume_ramp_months: 2, ramp_months: 0 });
close(M.computeMonth(volumeRampParams, 1).messages, 500, 1e-12, 'volume ramp month 1');
close(M.computeMonth(volumeRampParams, 2).messages, 1000, 1e-12, 'volume ramp month 2');

const inflationParams = Object.assign({}, p, { annual_price_inflation: 0.12, pa_premium_users: 5 });
const inflationMonth1 = M.computeMonth(inflationParams, 1);
const inflationMonth12 = M.computeMonth(inflationParams, 12);
close(M.lineAmount(inflationMonth12, 'license_pa_premium'), M.lineAmount(inflationMonth1, 'license_pa_premium') * Math.pow(1.12, 11 / 12), 1e-12, 'monthly compounded inflation');

const npvProj = M.project(Object.assign({}, p, { horizon_years: 1, discount_rate: 0.12, annual_price_inflation: 0 }));
assert.ok(npvProj.npv < npvProj.total, 'positive discount lowers NPV');
close(npvProj.months[0].npv, npvProj.months[0].total / Math.pow(1.12, 1 / 12), 1e-12, 'end-of-month discounting');
const zeroDiscount = M.project(Object.assign({}, p, { horizon_years: 1, discount_rate: 0 }));
close(zeroDiscount.npv, zeroDiscount.total, 1e-12, 'zero discount preserves TCO');

const rolloverParams = Object.assign({}, p, {
  messages_per_month: 1000, meta_prompt_tokens: 1000, rag_context_tokens: 0,
  history_tokens: 0, user_input_tokens: 0, output_tokens_per_message: 0,
  credits_per_1k_input: 10, credits_per_1k_output: 0, fixed_credits_per_message: 0,
  runs_per_month: 0, ai_builder_items_per_month: 0, pa_premium_users: 0,
  m365_copilot_users: 0, m365_included_credits_per_user_month: 0,
  nonprod_environments: 0, fx_eur_per_usd: 1, prepaid_pack_credits: 25000,
  prepaid_pack_price: 200, billing_mode: 'prepaid', prepaid_rollover: 'full'
});
assert.strictEqual(M.computeMonth(rolloverParams, 1).billing.packs, 1, 'rollover packs month 1');
assert.strictEqual(M.computeMonth(rolloverParams, 2).billing.packs, 1, 'rollover packs month 2');
assert.strictEqual(M.computeMonth(rolloverParams, 3).billing.packs, 2, 'rollover packs month 3');
close(M.computeMonth(rolloverParams, 3).billing.prepaidEUR, 400, 1e-12, 'rollover cumulative cost');
const noRollover = M.computeMonth(Object.assign({}, rolloverParams, { prepaid_rollover: 'none' }), 3);
assert.strictEqual(noRollover.billing.packs, 1, 'monthly reset packs');
close(noRollover.billing.prepaidEUR, 200, 1e-12, 'monthly reset cost');

close(M.summarize(p).billingRecommendation.breakevenCreditsPerMonth, 20000, 1e-12, 'PAYG/prepaid breakeven');
const dynamicValues = M.sensitivityValues(p, 'messages_per_month');
assert.strictEqual(dynamicValues.length, 4, 'dynamic sensitivity values');
assert.ok(dynamicValues.includes(p.messages_per_month), 'sensitivity includes current value');
const tornado = M.tornado(p);
assert.ok(tornado.length >= 2, 'tornado ranks drivers');
for (let i = 1; i < tornado.length; i++) assert.ok(tornado[i - 1].impact >= tornado[i].impact, 'tornado sorted');

const consistency = M.validateConsistency(p);
assert.ok(consistency.ok, JSON.stringify(consistency.checks.filter(c => !c.ok)));
const stressConsistency = M.validateConsistency(Object.assign({}, p, {
  billing_mode: 'compare', nonprod_environments: 2, nonprod_volume_factor: 0.4,
  m365_copilot_users: 10, m365_included_credits_per_user_month: 1000,
  volume_ramp_months: 6, discount_rate: 0.08, annual_price_inflation: 0.03,
  prepaid_rollover: 'full'
}));
assert.ok(stressConsistency.ok, JSON.stringify(stressConsistency.checks.filter(c => !c.ok)));

const portfolioParams = Object.assign({}, p, {
  messages_per_month: 1000, meta_prompt_tokens: 1000, rag_context_tokens: 0,
  history_tokens: 0, user_input_tokens: 0, output_tokens_per_message: 0,
  credits_per_1k_input: 10, credits_per_1k_output: 0, runs_per_month: 0,
  ai_builder_items_per_month: 0, pa_premium_users: 0, m365_copilot_users: 0,
  storage_initial_gb: 0, storage_gb_per_month: 0, sharepoint_extra_gb: 0,
  nonprod_environments: 0, horizon_years: 1, billing_mode: 'prepaid',
  prepaid_pack_credits: 25000, prepaid_pack_price: 200, payg_price_per_credit: 0.01,
  fx_eur_per_usd: 1, prepaid_rollover: 'none', annual_price_inflation: 0, discount_rate: 0
});
const portfolioProfiles = [{ name: 'Agent A', params: portfolioParams }, { name: 'Agent B', params: portfolioParams }];
const portfolio = M.summarizePortfolio(portfolioProfiles, portfolioParams, {});
close(portfolio.tco, 2400, 1e-12, 'portfolio pools prepaid capacity');
close(portfolio.separateTco, 4800, 1e-12, 'separate portfolio baseline');
close(portfolio.mutualizationSavingTco, 2400, 1e-12, 'mutualization saving');
close(portfolio.perAgent.reduce((sum, agent) => sum + agent.tco, 0), portfolio.tco, 1e-12, 'agent TCO sums to portfolio');
assert.strictEqual(M.summarizePortfolio([], portfolioParams, {}), null, 'empty portfolio');
const portfolioConsistency = M.validatePortfolioConsistency(portfolioProfiles, portfolioParams, {});
assert.ok(portfolioConsistency.ok, JSON.stringify(portfolioConsistency.checks.filter(c => !c.ok)));

const comparePortfolioParams = Object.assign({}, portfolioParams, { billing_mode: 'compare' });
const heterogeneousProfiles = [
  { name: 'Faible', params: Object.assign({}, portfolioParams, { messages_per_month: 1000 }) },
  { name: 'Fort', params: Object.assign({}, portfolioParams, { messages_per_month: 5000 }) }
];
const heterogeneous = M.summarizePortfolio(heterogeneousProfiles, comparePortfolioParams, {});
close(heterogeneous.tco, 7200, 1e-12, 'common compare mode portfolio cost');
close(heterogeneous.separateTco, 6000, 1e-12, 'individual compare modes baseline');
close(heterogeneous.mutualizationSavingTco, -1200, 1e-12, 'negative mutualization is explicit');
assert.ok(M.validatePortfolioConsistency(heterogeneousProfiles, comparePortfolioParams, {}).ok, 'compare arbitration is not an inconsistency');

const capacityParams = Object.assign({}, portfolioParams, { payg_capacity_units: 2, payg_capacity_price: 200 });
const capacityExcluded = M.summarizePortfolio(portfolioProfiles, capacityParams, { copilot_credits: 'écarté' });
close(capacityExcluded.last.billing.capacityEUR, 0, 1e-12, 'excluded common capacity cost');
close(capacityExcluded.last.agents.reduce((sum, agent) => sum + agent.capacityCost, 0), 0, 1e-12, 'excluded capacity not allocated to agents');
assert.ok(M.validatePortfolioConsistency(portfolioProfiles, capacityParams, { copilot_credits: 'écarté' }).ok, 'excluded capacity consistency');

console.log('All generic model tests passed.');
