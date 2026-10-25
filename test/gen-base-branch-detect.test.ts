/**
 * @fileoverview 验证基线分支探测的通用版和 Codex 版
 */
import {describe, expect, test} from "bun:test";

import {genBaseBranchDetect} from "../scripts/resolvers/gen-base-branch-detect.ts";

describe("genBaseBranchDetect", () => {
    test("Codex must substitute the real base into its prompts", () => {
        const output = genBaseBranchDetect("codex");
        expect(output.startsWith("## Step 0.5 — Resolve the base branch")).toBe(true);
        expect(output).toContain("do NOT leave `<base>` literal");
        expect(output).toContain("bun ${PARAX_ROOT}/bin/parax-base-branch.ts");
    });

    test("other Skills get the lookup order and both output lines", () => {
        const output = genBaseBranchDetect("review");
        expect(output.startsWith("## Detect platform and base branch")).toBe(true);
        const flat = output.replace(/\s+/g, " ");
        const order = [
            "the open PR/MR's target branch (gh/glab)",
            "the repo's default branch (gh/glab API)",
            "`git symbolic-ref refs/remotes/origin/HEAD`",
            "`origin/main`",
            "`origin/master`",
            "If all fail, it falls back to `main`.",
        ].map((step) => flat.indexOf(step));
        expect(order.every((position) => position > -1)).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
        expect(output).toContain("It prints `PLATFORM: github|gitlab|unknown` and `BASE_BRANCH: <name>`.");
        expect(output).toContain("bun ${PARAX_ROOT}/bin/parax-base-branch.ts");
    });
});
