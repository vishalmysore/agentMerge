// The small repository every sprint starts from: a tiny shop library with its own tests.
// The tests are real: after every merge the page runs them (in a Web Worker) on the merged tree.
export const SEED_FILES = {
  "README.md": `# Tiny Shop

A small pricing library. Prices are in cents.

Run the tests after every change.
`,
  "CHANGELOG.md": `# Changelog

## Unreleased

## 1.0.0
- First release
`,
  "config.json": `{
  "store": "Tiny Shop",
  "currency": "USD"
}
`,
  "src/pricing.js": `// Prices are in cents.
const TAX_RATE = 0.08;
const FREE_SHIPPING_OVER = 5000;
const SHIPPING_FEE = 499;

function subtotal(items) {
  return items.reduce((sum, it) => sum + it.price * it.qty, 0);
}

function tax(amount) {
  return Math.round(amount * TAX_RATE);
}

function shipping(amount) {
  return amount >= FREE_SHIPPING_OVER ? 0 : SHIPPING_FEE;
}

function total(items) {
  const s = subtotal(items);
  return s + tax(s) + shipping(s);
}

module.exports = {
  subtotal,
  tax,
  shipping,
  total,
  TAX_RATE,
};
`,
  "src/format.js": `function formatCents(cents) {
  const dollars = (cents / 100).toFixed(2);
  return "$" + dollars;
}

module.exports = { formatCents };
`,
  "src/cart.js": `const pricing = require("./pricing");
const { formatCents } = require("./format");

function receipt(items) {
  const s = pricing.subtotal(items);
  const lines = items.map((it) => \`\${it.name} x\${it.qty}  \${formatCents(it.price * it.qty)}\`);
  lines.push(\`Subtotal  \${formatCents(s)}\`);
  lines.push(\`Total  \${formatCents(pricing.total(items))}\`);
  return lines.join("\\n");
}

module.exports = { receipt };
`,
  "test/pricing.test.js": `const pricing = require("../src/pricing");
const items = [{ name: "Pen", price: 250, qty: 2 }, { name: "Book", price: 1200, qty: 1 }];

test("subtotal adds price times quantity", () => {
  assert.equal(pricing.subtotal(items), 1700);
});

test("tax is the rate applied and rounded to cents", () => {
  assert.equal(pricing.tax(1700), Math.round(1700 * pricing.TAX_RATE));
});

test("shipping is free from $50", () => {
  assert.equal(pricing.shipping(5000), 0);
  assert.equal(pricing.shipping(4999), 499);
});
`,
  "test/cart.test.js": `const { receipt } = require("../src/cart");

test("receipt lists the items and a total", () => {
  const r = receipt([{ name: "Pen", price: 250, qty: 2 }]);
  assert.ok(r.includes("Pen x2"));
  assert.ok(r.includes("Total"));
});
`,
  "test/config.test.js": `test("config.json is valid JSON with a store name", () => {
  const c = JSON.parse(readFile("config.json"));
  assert.ok(c.store);
});
`,
};
