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
    test("reuses the effective review target and resolves a missing base once", () => {
        expect(flat).toContain("Reuse Review Step 1's tracked patch and the untracked files it read");
        expect(flat).toContain("including an empty value");
        expect(output.match(/DIFF_BASE=\$\(git merge-base/g)).toHaveLength(1);
    });

    test("forbids substituting worktree diff for branch diff", () => {
        expect(flat, "git diff HEAD fallback is not prohibited")
            .toContain("never substitute `git diff HEAD` (that is the worktree, not the branch)");
    });

    test("forbids git log with an empty base", () => {
        expect(flat, "git log with an empty base is not prohibited")
            .toMatch(/never run `git log \.\.HEAD` with an empty base/i);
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
    test("keeps them inside the Scope Check block", () => {
        expect(flat, "Informational finding destination is missing")
            .toContain("stay in the Scope Check block above");
    });
});

describe("Scope Check output shape", () => {
    test("includes both intent and delivered lines", () => {
        expect(flat).toContain("Intent:");
        expect(flat).toContain("Delivered:");
        expect(flat).toContain("Use CLEAN only after comparing known intent with the full target.");
        expect(flat).toContain("leave the status blank and give the reason on the Intent or Delivered line");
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
