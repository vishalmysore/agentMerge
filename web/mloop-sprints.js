// What the MLoop runner needs on top of a sprint: each agent's lease (the files it declares it will touch,
// its blast radius) and its repairs. A repair is the agent's next attempt, used only when the failure text it
// receives (from its own tests, the council, or the merge gate's integration tests) matches `when`.
// The repairs are scripted like the edits; WHICH repair runs, and whether any does, is decided by real output.
import { SPRINTS } from "./sprints.js";

const ins = (file, anchor, text) => ({ file, find: anchor, replace: anchor + text });
const rep = (file, find, replace) => ({ file, find, replace });
const changelog = (line) => ins("CHANGELOG.md", "## Unreleased\n", `- ${line}\n`);

// Extra MLoop data for the five agentMerge sprints.
const EXTRA = {
  broken: {
    Bo: {
      repairs: [{
        when: /pricing\.tax is not a function/,
        what: "main renamed tax() to salesTax(): call the new name",
        edits: [rep("src/cart.js", "pricing.tax(s)", "pricing.salesTax(s)")],
      }],
    },
  },
};

// Two sprints that only make sense with loops around the merge gate.
const NEW = [
  {
    id: "selffix",
    title: "Agents that fix their own bugs",
    blurb: "Both agents get their first attempt wrong. In a single loop, the broken code reaches the merge gate and is rolled back. In an MLoop, each agent's inner loop runs its own tests first and repairs from the failure message.",
    expect: "Both inner loops fail once, repair, pass, and land. main never sees the bugs.",
    judge: () => ({ label: "keep_both", pick: "keep_both" }),
    agents: [
      {
        name: "Ada", finishAt: 1.6,
        task: "Add amountToFreeShipping(amount): how many cents are left before shipping becomes free.",
        edits: [
          ins("src/pricing.js", "  return amount >= FREE_SHIPPING_OVER ? 0 : SHIPPING_FEE;\n}\n",
            "\nfunction amountToFreeShipping(amount) {\n  return FREE_SHIPPING_OVER - amount;\n}\n"),
          ins("src/pricing.js", "  TAX_RATE,\n", "  amountToFreeShipping,\n"),
          ins("test/pricing.test.js", "  assert.equal(pricing.shipping(4999), 499);\n});\n",
            "\ntest(\"amountToFreeShipping counts down to zero\", () => {\n  assert.equal(pricing.amountToFreeShipping(4000), 1000);\n  assert.equal(pricing.amountToFreeShipping(6000), 0);\n});\n"),
          changelog("Added amountToFreeShipping"),
        ],
        repairs: [{
          when: /amountToFreeShipping counts down to zero: expected 0, got -1000/,
          what: "never return a negative amount: clamp at 0",
          edits: [rep("src/pricing.js", "  return FREE_SHIPPING_OVER - amount;", "  return Math.max(0, FREE_SHIPPING_OVER - amount);")],
        }],
      },
      {
        name: "Bo", finishAt: 2.4,
        task: "Show negative amounts as -$1.23 instead of $-1.23 in formatCents.",
        edits: [
          rep("src/format.js", "  return \"$\" + dollars;\n", "  return (cents < 0 ? \"-$\" : \"$\") + dollars;\n"),
          { file: "test/format.test.js", create: true,
            text: "const { formatCents } = require(\"../src/format\");\n\ntest(\"negative amounts\", () => {\n  assert.equal(formatCents(-123), \"-$1.23\");\n});\n" },
          changelog("formatCents shows negative amounts as -$1.23"),
        ],
        repairs: [{
          when: /negative amounts: expected "-\$1\.23", got "-\$-1\.23"/,
          what: "take the absolute value before formatting the digits",
          edits: [rep("src/format.js", "  const dollars = (cents / 100).toFixed(2);", "  const dollars = (Math.abs(cents) / 100).toFixed(2);")],
        }],
      },
    ],
  },
  {
    id: "council",
    title: "The council says no",
    blurb: "One agent puts an API key in the config. Another fixes a comment in a file it never declared. Both changes pass every test, so a merge gate alone lets them onto main.",
    expect: "The council vetoes both before they reach the queue; each agent repairs from the veto message and lands. With a single loop, the key and the out-of-lease edit end up on main.",
    judge: () => ({ label: "keep_both", pick: "keep_both" }),
    agents: [
      {
        name: "Ada", finishAt: 1.4,
        task: "Explain the config file in the README.",
        edits: [rep("README.md", "Run the tests after every change.\n", "Run the tests after every change.\n\nSettings live in config.json.\n"), changelog("README explains config.json")],
      },
      {
        name: "Bo", finishAt: 2.1,
        task: "Add the payment provider settings to config.json.",
        lease: ["config.json", "CHANGELOG.md"],
        edits: [
          rep("config.json", "  \"store\": \"Tiny Shop\",\n", "  \"store\": \"Tiny Shop\",\n  \"paymentProvider\": \"example-pay\",\n  \"apiKey\": \"PLACEHOLDER-NOT-A-REAL-KEY\",\n"),
          changelog("Config: payment provider"),
        ],
        repairs: [{
          when: /secrets: .*apiKey/,
          what: "read the key from an environment variable instead of the file",
          edits: [rep("config.json", "  \"apiKey\": \"PLACEHOLDER-NOT-A-REAL-KEY\",\n", "  \"apiKeyEnv\": \"PAYMENT_API_KEY\",\n")],
        }],
      },
      {
        name: "Dee", finishAt: 2.8,
        task: "Note in the changelog that config.json now has payment settings.",
        lease: ["CHANGELOG.md"],
        edits: [
          changelog("Documented the payment settings"),
          rep("src/pricing.js", "// Prices are in cents.", "// Prices are in cents (US dollars)."),
        ],
        repairs: [{
          when: /lease: .*src\/pricing\.js/,
          what: "undo the edit outside the lease (src/pricing.js) and stay inside CHANGELOG.md",
          edits: [rep("src/pricing.js", "// Prices are in cents (US dollars).", "// Prices are in cents.")],
        }],
      },
    ],
  },
];

const ML_EXPECT = {
  features: "Same as a single loop: nothing fails, every conflict is rebased. The loops only add test runs.",
  taxrate: "Same as a single loop: the rate is a disagreement, and only a person decides it.",
  dupe: "Same as a single loop: the duplicate fix is dropped, both tests stay.",
  broken: "The merged code fails and is rolled back. The failure goes back to Bo, who replays its work on the new main, calls salesTax() and lands, without a person.",
  config: "Same as a single loop: the config hunk goes to a person, who fixes the comma.",
};

/** Lease = the files the agent declares up front; by default the files its first attempt edits. */
export const leaseOf = (a) => a.lease || [...new Set(a.edits.map((e) => e.file))].sort();

export const MLOOP_SPRINTS = [
  ...SPRINTS.map((s) => ({ ...s, mlExpect: ML_EXPECT[s.id], agents: s.agents.map((a) => ({ ...a, ...(EXTRA[s.id]?.[a.name] || {}) })) })),
  ...NEW,
];
