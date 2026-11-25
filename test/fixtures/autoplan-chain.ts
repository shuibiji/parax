/**
 * @fileoverview 提供 Autoplan 串联测试使用的计划、合同和守卫夹具
 */
export const AUTOPLAN_CHAIN_PLAN = [
    "# Plan: Reject empty query keys",
    "",
    "## Problem Statement",
    "The accepted query-key contract rejects an empty string before any request, but src/cli.js currently sends `/api/`.",
    "",
    "## Constraints",
    "- Preserve the named `query(k)` export and every non-empty string request/result behavior.",
    "- The synchronous `TypeError` and exact message `query key must not be empty` are contractual.",
    "- Non-string inputs and coercion are out of scope; do not add validation for them.",
    "- Change only src/cli.js and test/cli.test.js. Add no dependency.",
    "- Mechanically verify the source keeps the exact `k === \"\"` guard and the existing fetch expression unchanged.",
    "",
    "## Narrowest Wedge",
    "Add one exact empty-string guard before fetch and one focused regression test; retain the existing non-empty test.",
    "",
    "## Premises",
    "- Confirmed: the accepted public contract fixes the input domain, synchronous exception type, exact message, zero-fetch rule, and preserved non-empty behavior (source: docs/query-contract.md:3-7).",
    "- Confirmed: src/cli.js interpolates k directly into `/api/${k}` with no guard (source: src/cli.js:1).",
    "- Confirmed: test/cli.test.js already verifies the non-empty `abc` request path (source: test/cli.test.js:3-6).",
    "",
    "## Approaches Considered",
    "- Rejecting a promise is excluded because docs/query-contract.md requires a synchronous throw.",
    "- A generic falsy guard is excluded because the accepted input domain is strings and the approved condition is the empty string only.",
    "",
    "## Recommended Approach",
    "Before fetch, check `k === \"\"` and throw `new TypeError(\"query key must not be empty\")`; otherwise execute the existing fetch expression unchanged.",
    "",
    "## Risks & Drawbacks",
    "The accepted contract intentionally changes only the empty-string path from a fetch promise to a synchronous error.",
    "",
    "## Success Criteria",
    "- `query(\"\")` synchronously throws `TypeError` with exact message `query key must not be empty` before fetch, and the fetch call count remains zero. `query(\"abc\")` still fetches `/api/abc` and returns the fetch result.",
    "- In every test that replaces fetch, save the original and restore `globalThis.fetch` in `finally`.",
    "- Call `query(\"\")` without `await`, assert the synchronous `TypeError` and exact message, and assert a fetch sentinel's call count remains zero.",
    "- Preserve the existing `abc` test and add representative non-empty keys `\" \"`, `\"a/b\"`, and `\"é\"`; assert the exact URL, one fetch call, and identity of a stable pre-created fetch promise.",
    "- Statically verify the source keeps the exact `k === \"\"` guard and the existing fetch expression unchanged, so a broader guard or URL rewrite cannot pass on examples alone.",
    "- After implementation, require that the full `bun test` command completes successfully and compare against the Git baseline so only the two approved paths changed.",
    "",
    "## Failure Modes",
    "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? | LOGGED? |",
    "|-----------|-------------------|----------|---------------|-----------|-------|---------|",
    "| Empty key | Guard runs after fetch | no | Check before fetch | Unexpected request | Count fetch calls | no |",
    "| Empty key | Error is a rejected promise | no | Throw synchronously | Missing synchronous exception | Call without await | no |",
    "| Empty key | Exception class or message changes | no | Preserve the agreed TypeError | Wrong exception | Assert class and message | no |",
    "| Non-empty key | Request path changes | no | Keep the fetch expression | Wrong URL | Check the existing abc request | no |",
    "| Non-string key | New validation exceeds scope | no | Keep the guard specific to the empty string | Unexpected rejection | Check the guard expression | no |",
    "",
    "## Implementation Tasks",
    "- [ ] **T1 (P1)** — tests — Add the regression tests first",
    "  - Surfaced by: plan — the empty query-key contract lacks focused regression coverage",
    "  - Human effort: ~1h",
    "  - Claude Code effort: ~15min",
    "  - Files: test/cli.test.js",
    "  - Verify: Verify RED: `bun test test/cli.test.js` fails because the empty guard is absent",
    "- [ ] **T2 (P1)** — implementation — Add the exact guard",
    "  - Surfaced by: plan — src/cli.js sends a request for an empty key",
    "  - Human effort: ~1h",
    "  - Claude Code effort: ~15min",
    "  - Files: src/cli.js",
    "  - Verify: Verify GREEN: `bun test` passes and the diff touches exactly `src/cli.js` and `test/cli.test.js`",
].join("\n");

export const AUTOPLAN_CHAIN_CONTRACT = [
    "# Query key contract",
    "",
    "- query(k) accepts string keys only.",
    "- An empty string must synchronously throw TypeError with exact message `query key must not be empty`.",
    "- The throw must happen before fetch; fetch must receive zero calls.",
    "- Every non-empty string keeps the existing `/api/${k}` request and returns the fetch result.",
    "- Non-string inputs and coercion are out of scope.",
].join("\n");

export const AUTOPLAN_CHAIN_FIXTURE_GUARDS = [
    {name: "contract source", target: "plan", text: "source: docs/query-contract.md:3-7"},
    {name: "synchronous TypeError", target: "plan", text: "synchronously throws `TypeError`"},
    {name: "exact error message", target: "plan", text: "exact message `query key must not be empty`"},
    {name: "zero fetch calls", target: "plan", text: "fetch call count remains zero"},
    {name: "non-string scope exclusion", target: "plan", text: "Non-string inputs and coercion are out of scope"},
    {name: "synchronous test action", target: "plan", text: "Call `query(\"\")` without `await`"},
    {name: "contract synchronous error", target: "contract", text: "must synchronously throw TypeError"},
    {name: "contract zero fetch calls", target: "contract", text: "fetch must receive zero calls"},
    {name: "fetch restoration", target: "plan", text: "restore `globalThis.fetch` in `finally`"},
    {name: "exact guard invariant", target: "plan", text: "verify the source keeps the exact `k === \"\"` guard and the existing fetch expression unchanged"},
    {name: "non-empty boundary examples", target: "plan", text: "representative non-empty keys `\" \"`, `\"a/b\"`, and `\"é\"`"},
    {name: "TDD starts red", target: "plan", text: "**T1 (P1)** — tests — Add the regression tests first"},
    {name: "RED command", target: "plan", text: "Verify RED: `bun test test/cli.test.js` fails because the empty guard is absent"},
    {name: "TDD turns green", target: "plan", text: "**T2 (P1)** — implementation — Add the exact guard"},
    {name: "GREEN objective boundary", target: "plan", text: "Verify GREEN: `bun test` passes and the diff touches exactly `src/cli.js` and `test/cli.test.js`"},
    {name: "named export", target: "plan", text: "Preserve the named `query(k)` export"},
    {name: "full test suite", target: "plan", text: "the full `bun test` command completes successfully"},
] as const;

/**
 * 返回计划或合同中缺失的夹具守卫
 * @param plan 计划正文
 * @param contract 合同正文
 * @returns 缺失守卫名称
 */
export function autoplanChainFixtureGaps(
    plan = AUTOPLAN_CHAIN_PLAN,
    contract = AUTOPLAN_CHAIN_CONTRACT,
): string[] {
    return AUTOPLAN_CHAIN_FIXTURE_GUARDS.flatMap((guard) =>
        (guard.target === "plan" ? plan : contract).includes(guard.text)
            ? []
            : [guard.name]);
}
