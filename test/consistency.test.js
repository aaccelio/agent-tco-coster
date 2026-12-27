const assert = require('node:assert');
const path = require('node:path');
const C = require(path.join(__dirname, '..', 'js', 'catalog.js'));
const M = require(path.join(__dirname, '..', 'js', 'model.js'));

const base = Object.assign(C.collectDefaults(), {
  messages_per_month: 5000,
  runs_per_month: 100,
  agent_actions_per_run: 2,
  ai_builder_items_per_month: 50,
  pa_premium_users: 3,
  paf_premium_users: 2,
  m365_copilot_users: 10,
  cs_maker_users: 2,
  ramp_months: 6,
  volume_ramp_months: 6,
  storage_initial_gb: 5,
  storage_gb_per_month: 2,
  sharepoint_extra_gb: 10,
  nonprod_environments: 2,
  nonprod_volume_factor: 0.3,
  nonprod_fixed_monthly_cost: 5,
  m365_included_credits_per_user_month: 500,
  discount_rate: 0.08,
  annual_price_inflation: 0.05,
  horizon_years: 2,
  payg_capacity_units: 2
});
const statusVariants = [
  {},
  { copilot_credits: 'écarté' },
  { cs_agent: 'écarté' },
  { dataverse: 'écarté' },
  { power_automate: 'écarté' },
  Object.fromEntries(C.COMPONENTS.map(component => [component.id, 'écarté']))
];
let count = 0;

for (const billingMode of ['payg', 'prepaid', 'compare']) {
  for (const rollover of ['none', 'full']) {
    for (const statuses of statusVariants) {
      const params = Object.assign({}, base, { billing_mode: billingMode, prepaid_rollover: rollover });
      const label = billingMode + '/' + rollover + '/' + JSON.stringify(statuses);
      const single = M.validateConsistency(params, statuses);
      assert.ok(single.ok, label + ' — ' + JSON.stringify(single.checks.filter(check => !check.ok)));
      const profiles = [
        { name: 'A', params },
        { name: 'B', params: Object.assign({}, params, { messages_per_month: 9000, m365_included_credits_per_user_month: 100 }) }
      ];
      const portfolio = M.summarizePortfolio(profiles, params, statuses);
      const portfolioCheck = M.validatePortfolioConsistency(profiles, params, statuses);
      assert.ok(portfolioCheck.ok, label + ' — ' + JSON.stringify(portfolioCheck.checks.filter(check => !check.ok)));
      const ids = portfolio.last.lines.map(line => line.id);
      assert.strictEqual(new Set(ids).size, ids.length, label + ' — unique line IDs');
      assert.strictEqual(ids.length, C.LINES.length, label + ' — all lines emitted');
      assert.ok(Number.isFinite(portfolio.tco) && Number.isFinite(portfolio.tcoNpv), label + ' — finite totals');
      assert.ok(portfolio.last.agents.every(agent => Number.isFinite(agent.total)), label + ' — finite agent totals');
      if (billingMode !== 'compare') assert.ok(portfolio.tco <= portfolio.separateTco + 1e-7, label + ' — fixed-mode mutualization does not increase TCO');
      count++;
    }
  }
}

assert.strictEqual(count, 36, 'full stress matrix executed');
console.log('All ' + count + ' consistency scenarios passed.');
