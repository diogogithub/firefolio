const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../assets/app.js');

const settings = {
  ...Engine.DEFAULT_SETTINGS,
  base_currency: 'EUR',
  annual_spending: '12000',
  safe_withdrawal_rate: '0.04',
  monthly_contribution: '500',
};

const transactions = [
  { import_hash: 'deposit', broker: 'Demo', account: 'Main', date: '2025-01-01', action: 'DEPOSIT', currency: 'EUR', cash_delta: 10000 },
  { import_hash: 'buy-vwce', broker: 'Demo', account: 'Main', date: '2025-01-02', action: 'BUY', ticker: 'VWCE.DE', name: 'Global equity ETF', currency: 'EUR', quantity: 20, price: 100, gross_amount: 2000, cash_delta: -2000 },
];

const prices = [{ key: 'VWCE.DE|EUR', ticker: 'VWCE.DE', currency: 'EUR', price: 110, as_of: '2025-02-01', source: 'test' }];
const aliases = [{ ticker: 'VWCE.DE', asset_class: 'Core global equity ETF', role: 'core', price_symbol: 'VWCE.DE', target_weight: 0.7 }];

const portfolio = Engine.computePortfolio(transactions, prices, aliases, [], settings);

test('portfolio engine reconstructs holdings and cash', () => {
  assert.equal(portfolio.holdings.length, 1);
  assert.equal(portfolio.holdings[0].quantity, 20);
  assert.equal(portfolio.holdings[0].market_value_base, 2200);
  assert.equal(portfolio.base_cash, 8000);
  assert.equal(portfolio.net_worth_base, 10200);
});

test('target policy export contains no transaction history', () => {
  const payload = Engine.makeTargetPolicyExport(portfolio, aliases, { core_ratio: 1 });
  assert.equal(payload.source, 'Firefolio');
  assert.ok(Array.isArray(payload.target_plan));
  assert.equal(Object.hasOwn(payload, 'transactions'), false);
});
