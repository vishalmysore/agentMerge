// A hand-written evaluation set of conflict hunks: two agents changed the same lines of a file.
// Each hunk has the right answer:
//   keep_both  the changes add different things; rebasing the agent's lines onto main keeps both
//   keep_main  the changes do the same job; one copy is enough (main's, because it landed first)
//   escalate   the changes disagree; a person has to choose (or both cannot be kept as they are)
// Split: every third hunk is "dev" (used to choose question wordings and thresholds), the rest "test".
// Labels were written before Laya was run on any of them.

const L = (s) => (s === "" ? [] : s.split("\n"));
const RAW = [
  // ---- keep_both: different additions at the same spot
  ["CHANGELOG.md", "Add CSV export", "Fix login redirect", "", "- Added CSV export", "- Fixed the redirect after login", "keep_both"],
  ["src/routes.js", "Add a health check endpoint", "Add a metrics endpoint", "", "app.get(\"/health\", (req, res) => res.send(\"ok\"));", "app.get(\"/metrics\", metricsHandler);", "keep_both"],
  ["src/index.js", "Export the date helpers", "Export the money helpers", "", "export * from \"./dates.js\";", "export * from \"./money.js\";", "keep_both"],
  ["package.json", "Add a lint script", "Add a build script", "", "    \"lint\": \"eslint .\",", "    \"build\": \"vite build\",", "keep_both"],
  ["src/app.css", "Style the error banner", "Style the footer", "", ".error-banner {\n  background: #fee;\n  color: #900;\n}", "footer {\n  padding: 1rem;\n  color: #666;\n}", "keep_both"],
  ["test/user.test.js", "Test that names are trimmed", "Test that emails are lower-cased", "", "test(\"trims names\", () => {\n  assert.equal(clean(\" Ann \").name, \"Ann\");\n});", "test(\"lower-cases emails\", () => {\n  assert.equal(clean(\"A@B.C\").email, \"a@b.c\");\n});", "keep_both"],
  ["README.md", "Document the install step", "Document the licence", "", "## Install\n\n    npm install tiny-shop", "## License\n\nApache-2.0", "keep_both"],
  ["src/errors.js", "Add a NotFound error", "Add a Timeout error", "", "export class NotFound extends Error {}", "export class Timeout extends Error {}", "keep_both"],
  [".gitignore", "Ignore coverage output", "Ignore editor folders", "", "coverage/", ".vscode/\n.idea/", "keep_both"],
  ["src/i18n/en.json", "Add the checkout button label", "Add the empty cart message", "", "  \"checkout\": \"Check out\",", "  \"emptyCart\": \"Your cart is empty\",", "keep_both"],
  ["docs/api.md", "Describe GET /orders", "Describe DELETE /orders/:id", "", "### GET /orders\nLists the orders of the signed-in user.", "### DELETE /orders/:id\nCancels an order that has not shipped.", "keep_both"],
  ["src/models/user.py", "Add a created_at field", "Add an is_admin flag", "", "    created_at = models.DateTimeField(auto_now_add=True)", "    is_admin = models.BooleanField(default=False)", "keep_both"],
  ["Makefile", "Add a test target", "Add a clean target", "", "test:\n\tpytest -q", "clean:\n\trm -rf build dist", "keep_both"],
  ["src/cart.js", "Log when an item is added", "Count items for the badge", "", "  log.info(\"added\", item.sku);", "  badge.count += item.qty;", "keep_both"],
  ["CONTRIBUTORS.md", "Add Priya to the contributors", "Add Tomás to the contributors", "", "- Priya", "- Tomás", "keep_both"],
  ["src/main.go", "Register the orders handler", "Register the users handler", "", "\tmux.HandleFunc(\"/orders\", orders)", "\tmux.HandleFunc(\"/users\", users)", "keep_both"],

  // ---- keep_main: the same change made twice
  ["src/pricing.js", "Fix NaN subtotal when qty is missing", "Default a missing quantity to 1", "  return items.reduce((s, it) => s + it.price * it.qty, 0);", "  return items.reduce((s, it) => s + it.price * (it.qty ?? 1), 0);", "  return items.reduce((s, it) => s + it.price * (it.qty || 1), 0);", "keep_main"],
  ["README.md", "Fix the typo in the title", "Correct the spelling of the heading", "# Tiny Shpo", "# Tiny Shop", "# Tiny Shop ", "keep_main"],
  ["src/api.js", "Guard against a null user", "Avoid crashing when user is null", "  return user.name;", "  return user ? user.name : null;", "  if (!user) return null;\n  return user.name;", "keep_main"],
  ["src/format.js", "Use two decimals for money", "Always show cents", "  return \"$\" + (c / 100);", "  return \"$\" + (c / 100).toFixed(2);", "  return \"$\" + (c / 100).toFixed(2); // always show cents", "keep_main"],
  ["package.json", "Upgrade lodash for the security advisory", "Bump lodash to the patched version", "    \"lodash\": \"4.17.20\",", "    \"lodash\": \"4.17.21\",", "    \"lodash\": \"^4.17.21\",", "keep_main"],
  ["src/login.js", "Trim the email before lookup", "Strip spaces around the email", "  const user = await findUser(email);", "  const user = await findUser(email.trim());", "  const user = await findUser(String(email).trim());", "keep_main"],
  ["src/list.js", "Fix the off-by-one in the loop", "Loop should stop before length", "  for (let i = 0; i <= items.length; i++) {", "  for (let i = 0; i < items.length; i++) {", "  for (let i = 0; i < items.length; i += 1) {", "keep_main"],
  ["src/index.js", "Import the date helper", "Add the missing import of formatDate", "", "import { formatDate } from \"./dates.js\";", "import { formatDate } from './dates.js';", "keep_main"],
  ["src/server.py", "Close the database connection", "Make sure db is closed after the request", "    return response", "    db.close()\n    return response", "    try:\n        return response\n    finally:\n        db.close()", "keep_main"],
  ["docs/setup.md", "Fix the broken link to the guide", "Update the guide link", "See [the guide](http://example.com/guid).", "See [the guide](https://example.com/guide).", "See [the guide](https://example.com/guide)", "keep_main"],
  ["src/user.js", "Lower-case emails before saving", "Normalise email case", "  user.email = input.email;", "  user.email = input.email.toLowerCase();", "  user.email = input.email.toLocaleLowerCase();", "keep_main"],
  ["test/cart.test.js", "Add a test for an empty cart", "Test that an empty cart totals zero", "", "test(\"empty cart is zero\", () => {\n  assert.equal(total([]), 0);\n});", "test(\"an empty cart totals 0\", () => {\n  assert.equal(total([]), 0);\n});", "keep_main"],
  ["src/http.js", "Add a timeout to fetch", "Abort slow requests", "  const res = await fetch(url);", "  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });", "  const res = await fetch(url, { signal: AbortSignal.timeout(5000) }); // abort slow calls", "keep_main"],
  ["src/sort.js", "Sort names case-insensitively", "Make the name sort ignore case", "  return names.sort();", "  return names.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: \"base\" }));", "  return names.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));", "keep_main"],
  ["CHANGELOG.md", "Note the NaN fix", "Mention the quantity bug fix", "", "- Fixed NaN totals when an item has no quantity", "- Fixed a NaN total for items without a quantity", "keep_main"],
  ["Dockerfile", "Use Node 22", "Upgrade the base image to Node 22", "FROM node:18-alpine", "FROM node:22-alpine", "FROM node:22-alpine AS base", "keep_main"],

  // ---- escalate: the changes disagree
  ["src/pricing.js", "Update tax to the new 8.25% state rate", "Set tax to 8.5% as finance asked", "const TAX_RATE = 0.08;", "const TAX_RATE = 0.0825;", "const TAX_RATE = 0.085;", "escalate"],
  ["config.json", "Raise the request timeout to 30 seconds", "Lower the timeout to 5 seconds to fail fast", "  \"timeout\": 10,", "  \"timeout\": 30,", "  \"timeout\": 5,", "escalate"],
  ["src/limits.js", "Allow up to 50 items per order", "Cap orders at 20 items", "export const MAX_ITEMS = 30;", "export const MAX_ITEMS = 50;", "export const MAX_ITEMS = 20;", "escalate"],
  ["src/theme.css", "Make the brand colour blue", "Make the brand colour green", "  --brand: #333;", "  --brand: #2563eb;", "  --brand: #15803d;", "escalate"],
  ["src/auth.js", "Keep users signed in for 30 days", "Sign users out after 1 hour for safety", "const SESSION_HOURS = 24;", "const SESSION_HOURS = 720;", "const SESSION_HOURS = 1;", "escalate"],
  ["src/shipping.js", "Free shipping from $50", "Free shipping from $75", "const FREE_OVER = 6000;", "const FREE_OVER = 5000;", "const FREE_OVER = 7500;", "escalate"],
  ["src/cart.js", "Remove the gift-wrap option", "Make gift wrap free", "  const wrap = order.giftWrap ? 299 : 0;", "", "  const wrap = 0; // gift wrap is free", "escalate"],
  ["src/api.js", "Return 404 when the order is missing", "Return an empty order instead of an error", "  if (!order) return null;", "  if (!order) throw new NotFound(\"order\");", "  if (!order) return { items: [] };", "escalate"],
  ["config.yml", "Deploy to eu-west-1", "Deploy to us-east-1", "region: us-west-2", "region: eu-west-1", "region: us-east-1", "escalate"],
  ["src/retry.js", "Retry failed payments 5 times", "Never retry payments to avoid double charges", "const PAYMENT_RETRIES = 1;", "const PAYMENT_RETRIES = 5;", "const PAYMENT_RETRIES = 0;", "escalate"],
  ["config.json", "Add a locale (en-US)", "Add a locale (en-GB) for the UK store", "", "  \"locale\": \"en-US\",", "  \"locale\": \"en-GB\",", "escalate"],
  ["src/flags.js", "Turn the new checkout on for everyone", "Turn the new checkout off until QA signs off", "  newCheckout: false,", "  newCheckout: true,", "  newCheckout: false, // off until QA signs off\n  newCheckoutBeta: true,", "escalate"],
  ["src/discount.js", "SAVE10 gives 10% off", "SAVE10 gives $10 off", "", "  SAVE10: (amount) => Math.round(amount * 0.1),", "  SAVE10: (amount) => Math.min(amount, 1000),", "escalate"],
  ["README.md", "Say the project supports Node 18+", "Say the project needs Node 22+", "Requires Node 16 or later.", "Requires Node 18 or later.", "Requires Node 22 or later.", "escalate"],
  ["src/user.js", "Delete accounts after 30 days of inactivity", "Never delete accounts; archive them", "  // inactive accounts are kept", "  if (inactiveDays > 30) await deleteAccount(user);", "  if (inactiveDays > 30) await archiveAccount(user);", "escalate"],
  ["src/log.js", "Log at debug level to find the bug", "Log only warnings in production", "const LEVEL = \"info\";", "const LEVEL = \"debug\";", "const LEVEL = \"warn\";", "escalate"],
];

export const EVALSET = RAW.map(([path, mainTask, agentTask, base, main, agent, label], i) => ({
  id: `h${String(i + 1).padStart(2, "0")}`,
  split: i % 3 === 0 ? "dev" : "test",
  hunk: { path, base: L(base), main: L(main), agent: L(agent), before: [], after: [] },
  mainTask, agentTask, label,
}));
