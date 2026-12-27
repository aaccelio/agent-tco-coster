const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert');

global.window = globalThis;

function makeEl(id) {
  const listeners = {};
  const classes = new Set();
  return {
    id,
    innerHTML: '',
    className: '',
    dataset: {},
    value: '',
    files: [],
    listeners,
    attributes: {},
    clicked: false,
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    classList: {
      toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); }
    },
    setAttribute(name, value) { this.attributes[name] = value; },
    querySelectorAll() { return []; },
    closest() { return null; },
    click() { this.clicked = true; }
  };
}

const els = {};
const tabNames = ['prices', 'components', 'volumes', 'projection', 'scenarios', 'validation', 'portfolio', 'sources'];
const tabButtons = tabNames.map(tab => {
  const button = makeEl('tab-' + tab);
  button.dataset.tab = tab;
  return button;
});
const anchors = [];
const blobs = [];
const store = new Map();

global.document = {
  getElementById(id) { return els[id] = els[id] || makeEl(id); },
  querySelectorAll(selector) { return selector === '#tabs button' ? tabButtons : []; },
  createElement() { const anchor = makeEl('dyn'); anchors.push(anchor); return anchor; }
};
global.localStorage = {
  getItem(key) { return store.has(key) ? store.get(key) : null; },
  setItem(key, value) { store.set(key, value); },
  removeItem(key) { store.delete(key); }
};
global.Blob = class { constructor(parts) { this.parts = parts; blobs.push(this); } };
global.URL.createObjectURL = () => 'blob:x';
global.URL.revokeObjectURL = () => {};

const root = path.join(__dirname, '..');
const C = require(path.join(root, 'js', 'catalog.js'));
require(path.join(root, 'js', 'fixtures.js'));
const M = require(path.join(root, 'js', 'model.js'));
const IO = require(path.join(root, 'js', 'io.js'));
require(path.join(root, 'js', 'app.js'));

const content = els.content;
const tabsEl = els.tabs;
const clickHandlers = tabsEl.listeners.click || [];
assert.strictEqual(clickHandlers.length, 1, 'tab handler registered');
assert.strictEqual(window.AgentCostApp.getState().tab, 'projection', 'projection is default tab');
assert.ok(content.innerHTML.includes('TCO actualisé'), 'initial projection renders NPV');

function goTab(tab) {
  clickHandlers[0]({ target: { closest: selector => selector === 'button[data-tab]' ? { dataset: { tab } } : null } });
  assert.ok(content.innerHTML.length > 200, `tab ${tab} renders`);
  assert.strictEqual(window.AgentCostApp.getState().tab, tab, `tab ${tab} selected`);
  const selected = tabButtons.find(button => button.dataset.tab === tab);
  assert.strictEqual(selected.attributes['aria-selected'], 'true', `tab ${tab} ARIA selected`);
  console.log(`tab ${tab}: ${content.innerHTML.length} chars OK`);
}

for (const tab of tabNames) goTab(tab);

goTab('volumes');
assert.ok(content.innerHTML.includes('Rampe des volumes'), 'volume ramp driver renders');
assert.ok(content.innerHTML.includes('Crédits inclus / user M365 / mois'), 'included capacity driver renders');
assert.ok(content.innerHTML.includes('Environnements hors PROD'), 'nonprod driver renders');
assert.ok(content.innerHTML.includes('Report des crédits prépayés'), 'rollover driver renders');

goTab('components');
assert.ok(content.innerHTML.includes('WorkIQ connector'), '16-component matrix renders');
assert.ok(content.innerHTML.includes('Crédits tokens — environnements hors PROD'), 'nonprod cost line renders');

goTab('projection');
assert.ok(content.innerHTML.includes('Run-rate annuel'), 'projection KPIs render');
assert.ok(content.innerHTML.includes('Optimisation de la facturation des crédits'), 'billing optimization renders');
assert.ok(content.innerHTML.includes('Crédits facturables'), 'billable credits render');
assert.ok(content.innerHTML.includes('Mode appliqué au run-rate'), 'applied billing mode renders');

goTab('scenarios');
assert.ok(content.innerHTML.includes('Scénarios de volume'), 'scenario table renders');
assert.ok(content.innerHTML.includes('Tornado'), 'tornado renders');
assert.ok(content.innerHTML.includes('Taux crédits / 1k tokens output'), 'output sensitivity renders');

goTab('validation');
assert.ok(content.innerHTML.includes('Exemple PDE→TSA'), 'reference fixture renders');
assert.ok(content.innerHTML.includes('Fixture PAYG simple'), 'simple fixture renders');
assert.ok(content.innerHTML.includes('Fixture capacités incluses + hors PROD + NPV'), 'extended fixture renders');
assert.ok(content.innerHTML.includes('TOUS LES INVARIANTS PASSENT'), 'consistency controls pass');

goTab('portfolio');
assert.ok(content.innerHTML.includes('Aucun agent dans le portefeuille'), 'empty portfolio renders');

goTab('sources');
assert.ok(content.innerHTML.includes('crédits inclus M365'), 'included capacity rule renders');
assert.ok(content.innerHTML.includes('mode full cumule'), 'rollover rule renders');

const inputHandlers = content.listeners.input || [];
assert.strictEqual(inputHandlers.length, 1, 'input handler registered');
goTab('volumes');
const before = content.innerHTML;
inputHandlers[0]({ target: { closest: selector => String(selector).includes('data-driver') ? { dataset: { driver: 'messages_per_month' }, value: '50000' } : null } });
assert.ok(content.innerHTML !== before, 'editing a driver re-renders');
assert.strictEqual(window.AgentCostApp.getState().params.messages_per_month, 50000, 'driver updated');
assert.strictEqual(JSON.parse(store.get('agent-tco-coster-v2')).params.messages_per_month, 50000, 'driver persisted');

inputHandlers[0]({ target: { closest: selector => String(selector).includes('data-driver') ? { dataset: { driver: 'pa_premium_users' }, value: '-4' } : null } });
assert.strictEqual(window.AgentCostApp.getState().params.pa_premium_users, 0, 'minimum clamped');
assert.ok(els['app-message'].className.includes('warn'), 'clamping warning shown');

inputHandlers[0]({ target: { closest: selector => String(selector).includes('data-driver') ? { dataset: { driver: 'messages_per_month' }, value: 'abc' } : null } });
assert.strictEqual(window.AgentCostApp.getState().params.messages_per_month, 50000, 'invalid number rejected');
assert.ok(els['app-message'].className.includes('error'), 'invalid number error shown');

inputHandlers[0]({ target: { closest: selector => String(selector).includes('data-component') ? { dataset: { component: 'power_apps' }, value: 'écarté' } : null } });
assert.strictEqual(window.AgentCostApp.getState().statuses.power_apps, 'écarté', 'component status updated');

const importParams = Object.assign(C.collectDefaults(), { messages_per_month: 12345 });
const importStatuses = Object.fromEntries(C.COMPONENTS.map(component => [component.id, component.status]));
const importPayload = JSON.stringify({ app: 'agent-tco-coster', version: IO.VERSION, params: importParams, componentStatuses: importStatuses, portfolio: [{ name: 'Agent importé', params: importParams }] });
assert.strictEqual(window.AgentCostApp.applyImport(importPayload), true, 'valid import accepted');
assert.strictEqual(window.AgentCostApp.getState().params.messages_per_month, 12345, 'import applied');
assert.strictEqual(window.AgentCostApp.getState().tab, 'projection', 'import opens projection');
assert.strictEqual(window.AgentCostApp.getState().portfolio.length, 1, 'portfolio import applied');
assert.strictEqual(window.AgentCostApp.applyImport('{"params":{"unknown":1}}'), false, 'unknown import rejected');
assert.ok(els['app-message'].innerHTML.includes('Import refusé'), 'import error escaped and shown');

const portfolioClickHandlers = content.listeners.click || [];
assert.strictEqual(portfolioClickHandlers.length, 1, 'portfolio click handler registered');
const portfolioAction = (action, index) => portfolioClickHandlers[0]({
  target: { closest: selector => String(selector).includes('data-portfolio-action') ? { dataset: { portfolioAction: action, index: String(index) } } : null }
});
goTab('portfolio');
portfolioAction('add');
assert.strictEqual(window.AgentCostApp.getState().portfolio.length, 2, 'portfolio agent added');
assert.ok(content.innerHTML.includes('Économie de mutualisation'), 'mutualization KPI renders');
portfolioAction('remove', 1);
assert.strictEqual(window.AgentCostApp.getState().portfolio.length, 1, 'portfolio agent removed');
portfolioAction('add');
assert.strictEqual(window.AgentCostApp.getState().portfolio.length, 2, 'portfolio agent re-added');
goTab('validation');
assert.ok(content.innerHTML.includes('Cohérence du portefeuille'), 'portfolio consistency renders');
assert.ok(content.innerHTML.includes('mutualisation ≤ calculs séparés'), 'mutualization invariant renders');

const changeHandlers = els['import-json'].listeners.change || [];
assert.strictEqual(changeHandlers.length, 1, 'file import handler registered');
changeHandlers[0]({ target: { files: [{ text: () => Promise.resolve(importPayload) }] } });

for (const button of ['btn-export-json', 'btn-export-csv', 'btn-export-projection-csv', 'btn-export-md', 'btn-reset', 'btn-import']) {
  const handlers = els[button].listeners.click || [];
  assert.strictEqual(handlers.length, 1, button + ' handler registered');
}

els['btn-export-json'].listeners.click[0]();
const jsonExport = JSON.parse(blobs[blobs.length - 1].parts[0]);
assert.strictEqual(jsonExport.projection.months.length, jsonExport.params.horizon_years * 12, 'JSON export contains monthly projection');
assert.strictEqual(jsonExport.runRateLines.length, C.LINES.length, 'JSON export contains all lines');
assert.strictEqual(jsonExport.portfolio.length, 2, 'JSON export contains portfolio');
assert.strictEqual(jsonExport.portfolioSummary.perAgent.length, 2, 'JSON export contains portfolio summary');

els['btn-export-projection-csv'].listeners.click[0]();
const projectionCsv = blobs[blobs.length - 1].parts[0];
assert.ok(projectionCsv.includes('"mensuel"'), 'CSV export contains monthly rows');
assert.ok(projectionCsv.includes('"annuel"'), 'CSV export contains annual rows');

els['btn-export-csv'].listeners.click[0]();
assert.ok(blobs[blobs.length - 1].parts[0].includes('TOTAL run-rate annuel'), 'run-rate CSV export works');
els['btn-export-md'].listeners.click[0]();
assert.ok(blobs[blobs.length - 1].parts[0].includes('## Projection annuelle'), 'Markdown export works');

els['btn-import'].listeners.click[0]();
assert.strictEqual(els['import-json'].clicked, true, 'import button opens file picker');
els['btn-reset'].listeners.click[0]();
assert.strictEqual(window.AgentCostApp.getState().params.messages_per_month, C.collectDefaults().messages_per_month, 'reset restores defaults');
assert.strictEqual(window.AgentCostApp.getState().portfolio.length, 0, 'reset clears portfolio');

const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
assert.ok(html.includes('<html lang="fr">'), 'French document language');
assert.ok(html.includes('role="tablist"'), 'ARIA tablist present');
assert.ok(html.includes('id="btn-export-projection-csv"'), 'projection export button present');
assert.ok(html.includes('js/io.js'), 'IO module loaded');
assert.ok(html.includes('id="tab-portfolio"'), 'portfolio tab present');
assert.ok(!html.includes('js/defaults.js'), 'deprecated module removed');
assert.strictEqual(fs.existsSync(path.join(root, 'js', 'defaults.js')), false, 'deprecated file deleted');

setImmediate(() => {
  assert.strictEqual(window.AgentCostApp.getState().params.messages_per_month, 12345, 'async file import applied');
  assert.strictEqual(window.AgentCostApp.getState().portfolio.length, 1, 'async portfolio import applied');
  const summary = M.summarize(C.collectDefaults(), Object.fromEntries(C.COMPONENTS.map(component => [component.id, component.status])));
  assert.ok(summary.tcoNpv > 0, 'model remains usable after UI interactions');
  console.log('exports + import + persistence + reset OK');
  console.log('UI smoke test passed.');
});
