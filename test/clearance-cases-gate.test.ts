/**
 * @fileoverview 验证评审放行同时检查场景完成度和测试覆盖
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {RESOLVERS} from "../scripts/resolvers";
import {genReviewDashboard} from "../scripts/resolvers/gen-review-dashboard.ts";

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

/**
 * 截取评审状态面板中的放行判定正文
 * @returns 放行判定正文
 */
function verdictBlock(): string {
    const text = dashboard();
    const start = text.indexOf("**Verdict (two states)");
    if (start < 0) {
        throw new Error("Cannot find the review verdict section");
    }
    const end = text.indexOf("**Staleness detection:**", start);
    const body = end < 0 ? text.slice(start) : text.slice(start, end);
    if (body.trim().length < 600) {
        throw new Error(`Review verdict section is unexpectedly short: ${body.length}`);
    }
    return body;
}

describe("review clearance includes CASE coverage", () => {
    test("embedded CASE requires a complete non-empty cases array", () => {
        expect(verdictBlock())
            .toMatch(/when CASE is present — its non-empty `cases` array has one entry per scenario with\s+both `implemented: true` and `asserted: true`/);
    });

    test("unimplemented scenarios are named and cannot be hidden by clean status", () => {
        const verdict = verdictBlock();
        expect(verdict, "implemented:false does not block clearance")
            .toMatch(/some `cases` entry has `implemented: false`[\s\S]{0,120}never built/);
        expect(verdict, "unimplemented scenarios are not named by id")
            .toMatch(/implemented: false`\*\*[\s\S]{0,200}Name each one by its `id`/);
        // clean 只描述已存在代码中的发现，无法代表缺失场景
        expect(verdict, "clean status is not distinguished from missing implementation")
            .toMatch(/that\s+field reports whether the code that EXISTS has findings, so a scenario nobody wrote\s+produces no finding at all/);
    });

    test("implemented scenarios without regression assertions are not cleared", () => {
        const verdict = verdictBlock();
        expect(verdict, "asserted:false does not block clearance")
            .toMatch(/some `cases` entry has `asserted: false`[\s\S]{0,140}no test\s+fails when its Then is broken/);
        expect(verdict, "the unguarded regression consequence is missing")
            .toMatch(/the\s+behaviour is unguarded from the next commit onward/);
    });

    test("absent CASE differs from missing or empty evidence for a present CASE", () => {
        const verdict = verdictBlock();
        expect(verdict).toMatch(/A record with no `cases` field is allowed only when the selected plan has no embedded CASE/);
        expect(verdict).toMatch(/When CASE exists, a missing or empty `cases` array is NOT CLEARED/);
        expect(verdict).toMatch(/required scenario walk\s+did not happen/);
        expect(verdict).toMatch(/CASE absence never waives the full-plan review/);
    });

    test("the CASE condition belongs to the CLEARED rule", () => {
        const verdict = verdictBlock();
        const cleared = verdict.indexOf("- **CLEARED**");
        const notCleared = verdict.indexOf("- **NOT CLEARED**");
        const casesInCleared = verdict.indexOf("`cases` array");
        expect(cleared, "CLEARED rule is missing").toBeGreaterThanOrEqual(0);
        expect(notCleared, "NOT CLEARED rule is missing").toBeGreaterThan(cleared);
        expect(casesInCleared, "cases condition is outside the CLEARED rule").toBeGreaterThan(cleared);
        expect(casesInCleared, "cases condition appears after NOT CLEARED").toBeLessThan(notCleared);
    });
});

describe("the verdict reaches every generated consumer", () => {
    test("at least three consumers are discovered", () => {
        expect(consumers().length, "No Skill uses {{REVIEW_DASHBOARD}}")
            .toBeGreaterThanOrEqual(3);
    });

    test("every consumer contains the exact generated verdict", () => {
        for (const consumer of consumers()) {
            const output = genReviewDashboard(consumer.skill);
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
            model: "claude",
            hostName: "claude",
        });
        expect(viaRegistry, "Resolver registry changed the dashboard output")
            .toBe(dashboard());
    });
});

describe("CASE producers and the clearance consumer use the same fields", () => {
    /**
     * 读取 Review 模板中的场景记录定义
     * @returns Review 模板正文
     */
    const reviewTemplate = (): string =>
        readFileSync(join(ROOT, "skills/review/SKILL.md.tmpl"), "utf8");

    test("producer field names match the verdict", () => {
        const template = reviewTemplate();
        expect(template, "Producer no longer defines implemented").toMatch(/`implemented`/);
        expect(template, "Producer no longer defines asserted").toMatch(/`asserted`/);
        expect(verdictBlock(), "Verdict does not use the producer field names")
            .toMatch(/`implemented: false`/);
        expect(verdictBlock(), "Verdict does not use the producer field names")
            .toMatch(/`asserted: false`/);
    });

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
            .toContain("keep only records whose `plan` matches the current plan's basename");
    });

    test("records without a plan field remain branch-scoped", () => {
        expect(flat, "Branch-scoped records are not distinguished")
            .toContain("these carry NO `plan` field; they are branch-scoped by nature");
    });

    test("standalone review does not grant plan-scoped clearance", () => {
        expect(flat, "Standalone review clearance restriction is missing")
            .toContain("Standalone reviews grant no plan-scoped clearance");
        expect(flat, "Missing plan-scoped review verdict is absent")
            .toContain("NOT CLEARED — no plan-scoped review on this branch");
    });
});
