const assert = require('node:assert');
const path = require('node:path');
const C = require(path.join(__dirname, '..', 'js', 'catalog.js'));
const M = require(path.join(__dirname, '..', 'js', 'model.js'));
const IO = require(path.join(__dirname, '..', 'js', 'io.js'));

const params = C.collectDefaults();
const statuses = Object.fromEntries(C.COMPONENTS.map(component => [component.id, component.status]));
const summary = M.summarize(params, statuses);
const exported = IO.buildExport(params, statuses, summary);

assert.strictEqual(exported.version, IO.VERSION, 'export version');
assert.strictEqual(exported.projection.months.length, params.horizon_years * 12, 'full monthly projection exported');
assert.strictEqual(exported.projection.years.length, params.horizon_years, 'full annual projection exported');
assert.strictEqual(exported.runRateLines.length, C.LINES.length, 'all run-rate lines exported');

const roundTrip = IO.validateImport(JSON.stringify(exported));
assert.strictEqual(roundTrip.ok, true, roundTrip.errors.join('; '));
assert.strictEqual(roundTrip.params.messages_per_month, params.messages_per_month, 'params round-trip');
assert.deepStrictEqual(roundTrip.statuses, statuses, 'statuses round-trip');

assert.strictEqual(IO.escapeHtml('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;', 'HTML escaped');
assert.strictEqual(IO.validateImport('{bad json').ok, false, 'malformed JSON rejected');
assert.strictEqual(IO.validateImport({ params: { unknown_driver: 1 } }).ok, false, 'unknown param rejected');
assert.strictEqual(IO.validateImport({ params: { billing_mode: 'invalid' } }).ok, false, 'invalid select rejected');
assert.strictEqual(IO.validateImport({ params: {}, componentStatuses: { env: 'invalid' } }).ok, false, 'invalid status rejected');

const adjusted = IO.validateImport({ params: { horizon_years: 99, payg_price_per_credit: -2 } });
assert.strictEqual(adjusted.ok, true, adjusted.errors.join('; '));
assert.strictEqual(adjusted.params.horizon_years, 10, 'import maximum enforced');
assert.strictEqual(adjusted.params.payg_price_per_credit, 0, 'negative price clamped');
assert.strictEqual(adjusted.warnings.length, 2, 'adjustments reported');

const portfolio = [{ name: 'Agent <img>', params }];
const portfolioSummary = M.summarizePortfolio(portfolio, params, statuses);
const portfolioExport = IO.buildExport(params, statuses, summary, portfolio, portfolioSummary);
assert.strictEqual(portfolioExport.portfolio.length, 1, 'portfolio exported');
assert.strictEqual(portfolioExport.portfolioSummary.perAgent.length, 1, 'portfolio summary exported');
const portfolioRoundTrip = IO.validateImport(JSON.stringify(portfolioExport));
assert.strictEqual(portfolioRoundTrip.ok, true, portfolioRoundTrip.errors.join('; '));
assert.strictEqual(portfolioRoundTrip.portfolio[0].name, 'Agent <img>', 'portfolio name round-trip');
assert.strictEqual(portfolioRoundTrip.portfolio[0].params.messages_per_month, params.messages_per_month, 'portfolio params round-trip');
assert.strictEqual(IO.validateImport({ params: {}, portfolio: [{ name: 'Bad', params: { unknown: 1 } }] }).ok, false, 'invalid portfolio param rejected');
assert.strictEqual(IO.validateImport({ params: {}, portfolio: {} }).ok, false, 'invalid portfolio shape rejected');

console.log('All import/export tests passed.');
