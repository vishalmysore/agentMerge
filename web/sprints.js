// Sprints: a few agents, each given a task, each working on its own branch cut from main at the start.
// The agents' edits are scripted (find -> replace on the files), so every run is the same and can be checked.
// Everything after the edit is live: the commits, the three-way merges, the conflict hunks, the decisions,
// the tests and the rollbacks all happen in the page on a real git repository (isomorphic-git).
//
// finishAt: when the agent finishes (seconds into the sprint). Branches land on main in that order, so a
// later agent is merged against a main that already holds the earlier agents' work.

const ins = (file, anchor, text) => ({ file, find: anchor, replace: anchor + text });
const rep = (file, find, replace) => ({ file, find, replace });
const changelog = (line) => ins("CHANGELOG.md", "## Unreleased\n", `- ${line}\n`);

export const AGENTS = {
  Ada: { color: "#2563eb" },
  Bo: { color: "#c2410c" },
  Cy: { color: "#15803d" },
  Dee: { color: "#7c3aed" },
};

export const SPRINTS = [
  {
    id: "features",
    title: "Three features at once",
    blurb: "Three agents add different features. Two of them insert code at the same spot, and all three write to the changelog. Git calls these conflicts; they are not real disagreements.",
    expect: "Every conflict should be resolved by keeping both sides (rebasing the later agent's lines onto main). Tests pass.",
    judge: () => ({ label: "keep_both", pick: "keep_both" }),
    agents: [
      {
        name: "Ada", finishAt: 2.0,
        task: "Add a discount(amount, code) function that takes 10% off for the code SAVE10.",
        edits: [
          ins("src/pricing.js", "  return amount >= FREE_SHIPPING_OVER ? 0 : SHIPPING_FEE;\n}\n",
            "\nfunction discount(amount, code) {\n  return code === \"SAVE10\" ? Math.round(amount * 0.1) : 0;\n}\n"),
          ins("src/pricing.js", "  TAX_RATE,\n", "  discount,\n"),
          ins("test/pricing.test.js", "  assert.equal(pricing.shipping(4999), 499);\n});\n",
            "\ntest(\"SAVE10 takes 10% off\", () => {\n  assert.equal(pricing.discount(2000, \"SAVE10\"), 200);\n  assert.equal(pricing.discount(2000, \"NOPE\"), 0);\n});\n"),
          changelog("Added discount codes (SAVE10)"),
        ],
      },
      {
        name: "Bo", finishAt: 3.2,
        task: "Show negative amounts as -$1.23 instead of $-1.23 in formatCents.",
        edits: [
          rep("src/format.js", "  const dollars = (cents / 100).toFixed(2);\n  return \"$\" + dollars;\n",
            "  const dollars = (Math.abs(cents) / 100).toFixed(2);\n  return (cents < 0 ? \"-$\" : \"$\") + dollars;\n"),
          changelog("formatCents shows negative amounts as -$1.23"),
        ],
      },
      {
        name: "Cy", finishAt: 4.1,
        task: "Add amountToFreeShipping(amount): how many cents are left before shipping becomes free.",
        edits: [
          ins("src/pricing.js", "  return amount >= FREE_SHIPPING_OVER ? 0 : SHIPPING_FEE;\n}\n",
            "\nfunction amountToFreeShipping(amount) {\n  return Math.max(0, FREE_SHIPPING_OVER - amount);\n}\n"),
          ins("src/pricing.js", "  TAX_RATE,\n", "  amountToFreeShipping,\n"),
          ins("test/pricing.test.js", "  assert.equal(pricing.shipping(4999), 499);\n});\n",
            "\ntest(\"amountToFreeShipping counts down to zero\", () => {\n  assert.equal(pricing.amountToFreeShipping(4000), 1000);\n  assert.equal(pricing.amountToFreeShipping(6000), 0);\n});\n"),
          changelog("Added amountToFreeShipping"),
        ],
      },
    ],
  },
  {
    id: "taxrate",
    title: "Two agents, one tax rate",
    blurb: "Two agents were told different things about the tax rate. Each changes the same line to a different number.",
    expect: "Both hunks should go to a person: the rate itself, and the two changelog lines that announce different rates.",
    judge: () => ({ label: "escalate", pick: "keep_main" }),
    agents: [
      {
        name: "Ada", finishAt: 1.8,
        task: "Update the sales tax to the new 8.25% state rate.",
        edits: [rep("src/pricing.js", "const TAX_RATE = 0.08;", "const TAX_RATE = 0.0825;"), changelog("Tax rate is now 8.25%")],
      },
      {
        name: "Bo", finishAt: 2.6,
        task: "Set the tax rate to 8.5%, as finance asked for the new store.",
        edits: [rep("src/pricing.js", "const TAX_RATE = 0.08;", "const TAX_RATE = 0.085;"), changelog("Tax rate set to 8.5% for the new store")],
      },
    ],
  },
  {
    id: "dupe",
    title: "Same bug, fixed twice",
    blurb: "A customer reported a NaN total when an item has no quantity. Two agents picked up the same ticket and fixed it in slightly different ways.",
    expect: "The two fixes do the same job: keep the one already on main. The two new tests can both stay.",
    judge: (h) => (h.path === "src/pricing.js" ? { label: "keep_main", pick: "keep_main" } : { label: "keep_both", pick: "keep_both" }),
    agents: [
      {
        name: "Ada", finishAt: 1.5,
        task: "Fix: subtotal returns NaN when an item has no qty. Treat a missing qty as 1.",
        edits: [
          rep("src/pricing.js", "sum + it.price * it.qty, 0", "sum + it.price * (it.qty ?? 1), 0"),
          ins("test/pricing.test.js", "  assert.equal(pricing.shipping(4999), 499);\n});\n",
            "\ntest(\"a missing qty counts as one\", () => {\n  assert.equal(pricing.subtotal([{ price: 300 }]), 300);\n});\n"),
        ],
      },
      {
        name: "Bo", finishAt: 2.4,
        task: "Bug: total is NaN for items without a quantity. Default the quantity to 1.",
        edits: [
          rep("src/pricing.js", "sum + it.price * it.qty, 0", "sum + it.price * (it.qty || 1), 0"),
          ins("test/pricing.test.js", "  assert.equal(pricing.shipping(4999), 499);\n});\n",
            "\ntest(\"items without qty are not NaN\", () => {\n  assert.ok(!Number.isNaN(pricing.subtotal([{ price: 300 }])));\n});\n"),
        ],
      },
    ],
  },
  {
    id: "broken",
    title: "Clean merge, broken build",
    blurb: "One agent renames tax() to salesTax(). Another adds a tax line to the receipt, calling tax(). The edits touch different lines, so git merges them without a single conflict.",
    expect: "No conflict to decide, but the tests fail on the merged code. The merge must be rolled back and handed to a person.",
    judge: () => ({ label: "escalate", pick: "keep_main" }),
    agents: [
      {
        name: "Ada", finishAt: 1.6,
        task: "Rename tax() to salesTax() so it is clear which tax it is.",
        edits: [
          rep("src/pricing.js", "function tax(amount) {", "function salesTax(amount) {"),
          rep("src/pricing.js", "return s + tax(s) + shipping(s);", "return s + salesTax(s) + shipping(s);"),
          rep("src/pricing.js", "  tax,\n", "  salesTax,\n"),
          rep("test/pricing.test.js", "assert.equal(pricing.tax(1700)", "assert.equal(pricing.salesTax(1700)"),
        ],
      },
      {
        name: "Bo", finishAt: 2.5,
        task: "Show the tax on its own line in the receipt.",
        edits: [
          ins("src/cart.js", "  lines.push(`Subtotal  ${formatCents(s)}`);\n", "  lines.push(`Tax  ${formatCents(pricing.tax(s))}`);\n"),
          ins("test/cart.test.js", "  assert.ok(r.includes(\"Total\"));\n", "  assert.ok(r.includes(\"Tax  $0.40\"));\n"),
        ],
      },
    ],
  },
  {
    id: "config",
    title: "Four agents, one config file",
    blurb: "Four agents finish close together. Two of them add a setting to config.json at the same place. Keeping both lines looks right, but JSON needs a comma between them.",
    expect: "Keeping both config lines is not enough on its own: JSON needs a comma. Either the gate sends it to a person, or the config test fails and the merge is rolled back. Changelog lines can both stay.",
    judge: (h) => (h.path === "config.json" ? { label: "escalate", pick: "fix_json" } : { label: "keep_both", pick: "keep_both" }),
    agents: [
      {
        name: "Ada", finishAt: 1.4,
        task: "Add a locale setting (en-US) to config.json.",
        edits: [rep("config.json", "  \"currency\": \"USD\"\n", "  \"currency\": \"USD\",\n  \"locale\": \"en-US\"\n"), changelog("Config: locale")],
      },
      {
        name: "Bo", finishAt: 2.0,
        task: "Document how to run the tests in the README.",
        edits: [rep("README.md", "Run the tests after every change.\n", "Run the tests after every change:\n\n    npm test\n")],
      },
      {
        name: "Cy", finishAt: 2.7,
        task: "Add a taxIncluded setting (false) to config.json so prices can later include tax.",
        edits: [rep("config.json", "  \"currency\": \"USD\"\n", "  \"currency\": \"USD\",\n  \"taxIncluded\": false\n"), changelog("Config: taxIncluded")],
      },
      {
        name: "Dee", finishAt: 3.3,
        task: "Note in the changelog that the README now explains the tests.",
        edits: [changelog("README explains how to run the tests")],
      },
    ],
  },
];

/** Apply an agent's scripted edits to a { path: text } map. Throws if an anchor is missing (a broken scenario). */
export function applyEdits(files, edits) {
  const out = { ...files };
  for (const e of edits) {
    if (e.create) { out[e.file] = e.text; continue; }
    const text = out[e.file];
    if (text == null) throw new Error(`${e.file}: no such file`);
    const i = text.indexOf(e.find);
    if (i < 0) throw new Error(`${e.file}: anchor not found: ${JSON.stringify(e.find.slice(0, 40))}`);
    out[e.file] = text.slice(0, i) + e.replace + text.slice(i + e.find.length);
  }
  return out;
}
