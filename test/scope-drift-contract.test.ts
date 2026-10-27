/**
 * @fileoverview 验证范围漂移检测的差异基准、结果映射和输出合同
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {rewriteClaudeSkillInvocations} from "../scripts/host-docs.ts";
import {genReviewScopeDrift} from "../scripts/resolvers/gen-review-scope-drift.ts";

// 仓库最上层目录与动态生成的范围漂移规则
const ROOT = join(import.meta.dir, "..");
const output = genReviewScopeDrift();
// 有主模板的 Skill 名称，用于按构建的做法改写 Claude 调用名
const SKILL_NAMES = readdirSync(join(ROOT, "skills"))
    .filter((name) => existsSync(join(ROOT, "skills", name, "SKILL.md.tmpl")));
// 折叠散文换行以稳定匹配机制含义
const flat = output.replace(/\s+/g, " ");

describe("unresolved diff base handling", () => {
    test("both merge-base calls include fallback and empty-value handling", () => {
        const calls = output.match(/git merge-base [^\n]*/g) ?? [];
        expect(calls.length, "Fewer than two merge-base calls were found")
            .toBeGreaterThanOrEqual(2);
        for (const call of calls) {
            expect(call, `merge-base call has no local-base fallback: ${call}`)
                .toContain("|| git merge-base <base> HEAD");
            expect(call, `merge-base call has no empty-string fallback: ${call}`)
                .toContain('|| echo ""');
        }
    });

    test("forbids substituting worktree diff for branch diff", () => {
        expect(flat, "git diff HEAD fallback is not prohibited")
            .toContain("never substitute `git diff HEAD` (that is the worktree, not the branch)");
    });

    test("reports an unresolved diff as unavailable rather than empty", () => {
        expect(flat, "Unavailable and empty diffs are not distinguished")
            .toContain("UNAVAILABLE — not empty");
    });

    test("forbids git log with an empty base", () => {
        expect(flat, "git log with an empty base is not prohibited")
            .toMatch(/never run `git log \.\.HEAD` with an empty base/);
    });
});

describe("completion-audit result mapping", () => {
    test("maps NOT DONE items to missing requirements", () => {
        expect(flat, "NOT DONE result mapping is missing")
            .toContain("NOT DONE items become MISSING REQUIREMENTS");
    });

    test("maps unmatched diff work to scope creep", () => {
        expect(flat, "Unmatched diff result mapping is missing")
            .toContain("don't match any plan item become SCOPE CREEP");
    });
});

describe("informational scope findings", () => {
    test("excludes them from the findings table and Verdict Gate count", () => {
        expect(flat, "Informational findings can still affect verdict counts")
            .toContain("do NOT carry them into the findings table or the Verdict Gate count");
    });

    test("keeps them inside the Scope Check block", () => {
        expect(flat, "Informational finding destination is missing")
            .toContain("stay in the Scope Check block above");
    });
});

describe("unavailable intent sources", () => {
    test("continues with an explicit unresolved-intent status", () => {
        expect(flat, "No fallback exists when every intent source is unavailable")
            .toContain('state "intent unresolvable" and proceed');
    });

    test("treats a missing pull request as normal", () => {
        expect(flat, "A missing pull request can still be reported as a problem")
            .toContain("No PR is the normal case, not a problem to report.");
        expect(flat, "Review-before-Ship ordering rationale is missing")
            .toContain("/parax-review is the gate that runs BEFORE /parax-ship");
    });
});

describe("Scope Check output shape", () => {
    test("includes all three Scope Check states", () => {
        expect(flat, "Scope Check states are incomplete")
            .toContain("Scope Check: [CLEAN / DRIFT DETECTED / REQUIREMENTS MISSING]");
    });

    test("includes both intent and delivered lines", () => {
        expect(flat).toContain("Intent:");
        expect(flat).toContain("Delivered:");
    });
});

describe("generated scope-drift text stays synchronized", () => {
    const sites = ["skills/review/SKILL.md", "skills/ship/sections/plan-completion.md"];

    test("embeds the exact generator output in both products", () => {
        for (const relativePath of sites) {
            expect(
                readFileSync(join(ROOT, relativePath), "utf8"),
                `${relativePath} differs from the generator output`,
            ).toContain(rewriteClaudeSkillInvocations(output, SKILL_NAMES));
        }
    });
});
