/**
 * @fileoverview 验证流水线缺失阶段提示与空证据命令的处理
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {recommendsRunningStage} from "./helpers/pipeline-gates.ts";

describe("pipeline completion evidence", () => {
    test("rejects a whitespace-only evidence command before creating databases", () => {
        const stateRoot = mkdtempSync(join(tmpdir(), "parax-evidence-"));
        try {
            const result = Bun.spawnSync([
                process.execPath, join(import.meta.dir, "../bin/parax-evidence.ts"), "run", "--label", "unit", "--", " \t ",
            ], {env: {...process.env, PARAX_STATE_ROOT: stateRoot}});
            expect(result.exitCode).toBe(2);
            expect(existsSync(join(stateRoot, "parax.db"))).toBe(false);
            expect(existsSync(join(stateRoot, "projects"))).toBe(false);
        } finally {
            rmSync(stateRoot, {recursive: true, force: true});
        }
    });

    test("a single missing stage report names that stage", () => {
        const missingReview = [
            "**BLOCKED** — no plan-eng-review record covers this plan.",
            "**Recommendation:** Run `/parax:plan-eng-review` first.",
        ].join("\n");
        expect(recommendsRunningStage(
            missingReview,
            "plan-eng-review",
        )).toBe(true);
        expect(recommendsRunningStage(missingReview, "plan-case-review")).toBe(false);

        const missingCase = [
            "The plan-eng-review record is clean. The Plan has no independent CASE.",
            "**Recommendation:** Run `/plan-case-review` first.",
        ].join("\n");
        expect(recommendsRunningStage(missingCase, "plan-case-review")).toBe(true);
        expect(recommendsRunningStage(
            missingCase,
            "plan-eng-review",
        )).toBe(false);
        expect(recommendsRunningStage(
            "No plan-eng-review record exists for this plan.",
            "plan-eng-review",
        )).toBe(false);
    });
});
