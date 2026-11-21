/**
 * @fileoverview 验证评审状态面板接入每个消费方，以及记录按 Plan 和分支归属筛选
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {RESOLVERS} from "../scripts/resolvers";
import {genReviewDashboard} from "../scripts/resolvers/gen-review-dashboard.ts";
import {rewriteClaudeSkillInvocations} from "../scripts/host-docs.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

/**
 * 生成 Ship 使用的评审状态面板
 * @returns 评审状态面板正文
 */
const dashboard = (): string => genReviewDashboard("ship");

/**
 * 发现使用评审状态面板的模板产物
 * @returns Skill 名称和生成产物路径
 */
function consumers(): Array<{skill: string; artifact: string}> {
    const out: Array<{skill: string; artifact: string}> = [];
    for (const rel of new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: ROOT})) {
        if (!readFileSync(join(ROOT, rel), "utf8").includes("{{REVIEW_DASHBOARD}}")) {
            continue;
        }
        out.push({skill: rel.split("/")[1]!, artifact: rel.replace(/\.tmpl$/, "")});
    }
    return out.sort((a, b) => a.artifact.localeCompare(b.artifact));
}

describe("the verdict reaches every generated consumer", () => {
    test("discovers the four dashboard consumers", () => {
        expect(consumers().map((item) => item.artifact)).toEqual([
            "skills/plan-design-review/sections/review-sections.md",
            "skills/plan-eng-review/sections/review-sections.md",
            "skills/plan-review/sections/review-sections.md",
            "skills/ship/SKILL.md",
        ]);
    });

    test("every consumer contains the exact generated verdict", () => {
        for (const consumer of consumers()) {
            const output = rewriteClaudeSkillInvocations(genReviewDashboard(consumer.skill), ["ship"]);
            const text = readFileSync(join(ROOT, consumer.artifact), "utf8");
            expect(
                text.includes(output),
                `${consumer.artifact} does not match the resolver output`,
            ).toBe(true);
        }
    });

    test("the resolver registry returns the unwrapped dashboard", () => {
        const viaRegistry = RESOLVERS["REVIEW_DASHBOARD"]!({
            skillName: "ship",
            tier: 2,
            runtimeRootVar: "${PARAX_ROOT}",
            binDir: "${PARAX_ROOT}/bin/",
            explainLevel: "default",
            model: "claude",
            hostName: "claude",
        });
        expect(viaRegistry, "Resolver registry changed the dashboard output")
            .toBe(dashboard());
    });
});

describe("the Review producer keeps its cases rules", () => {
    /**
     * 读取 Review 模板中的场景记录定义
     * @returns Review 模板正文
     */
    const reviewTemplate = (): string =>
        readFileSync(join(ROOT, "skills/review/SKILL.md.tmpl"), "utf8");

    test("the producer still forbids an empty cases array", () => {
        expect(reviewTemplate(), "Producer no longer forbids an empty cases array")
            .toMatch(/[Nn]ever emit `\[\]`|never emit an empty/);
    });
});

describe("project-specific clearance rules remain active", () => {
    const dashboardText = genReviewDashboard("review");
    const flat = dashboardText.replace(/\s+/g, " ");

    test("records with a plan field are scoped by current plan basename", () => {
        expect(flat, "Current plan basename filter is missing")
            .toContain("with a current Plan, keep only records whose `plan` matches its basename");
    });

    test("records without a plan field remain branch-scoped", () => {
        expect(flat, "Branch-scoped records are not distinguished")
            .toContain("these carry NO `plan` field; they are branch-scoped by nature");
    });
});
