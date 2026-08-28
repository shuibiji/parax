/**
 * @fileoverview 验证设计系统产物在规划评审和实现阶段的消费接线
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {genDesignSystemPolicy} from "../scripts/resolvers/gen-design-system-policy.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-plan-artifact.ts");
const dirs: string[] = [];

/**
 * 读取指定 Skill 的全部生成产物
 * @param skill Skill 名称
 * @returns 合并后的产物正文
 */
function product(skill: string): string {
    const root = join(ROOT, "skills", skill);
    const files: string[] = [];
    /**
     * 递归收集 Skill 生成产物
     * @param directory 当前目录
     */
    const walk = (directory: string): void => {
        for (const name of readdirSync(directory)) {
            const path = join(directory, name);
            if (statSync(path).isDirectory()) {
                walk(path);
            } else if (path.endsWith(".md") && !path.endsWith(".tmpl")) {
                files.push(path);
            }
        }
    };
    walk(root);
    return files.sort().map((path) => readFileSync(path, "utf8")).join("\n");
}

/**
 * 执行计划产物命令
 * @param args 命令参数
 * @returns 命令结果
 */
function run(args: string[]): {status: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync(["bun", CLI, ...args], {stdout: "pipe", stderr: "pipe"});
    return {
        status: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

afterEach(() => {
    for (const directory of dirs.splice(0)) {
        rmSync(directory, {recursive: true, force: true});
    }
});

describe("Design System workflow consumption", () => {
    test("consultation Plan output is read by planning review and implementation", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-design-system-consumption-"));
        dirs.push(root);
        const plan = join(root, "fixture-main-plan.md");
        const proposal = join(root, "proposal.md");
        const direction = join(root, "direction.md");
        writeFileSync(plan, [
            "# Plan",
            "",
            "## Problem Statement",
            "Build a dashboard.",
            "",
            "## Implementation Tasks",
            "- Implement the dashboard.",
            "",
        ].join("\n"));
        writeFileSync(proposal, "# Design System — Dashboard\n\n## Product Context\nDashboard\n");
        writeFileSync(direction, "Use the approved compact dashboard direction.\n");

        expect(run(["design-proposal-replace", plan, proposal])).toMatchObject({
            status: 0,
            stdout: "DESIGN_PROPOSAL_REPLACED\n",
        });
        expect(run(["design-direction-replace", plan, direction])).toMatchObject({
            status: 0,
            stdout: "DESIGN_DIRECTION_REPLACED\n",
        });
        expect(run(["design-proposal-read", plan]).stdout)
            .toBe(readFileSync(proposal, "utf8"));
        expect(run(["design-direction-read", plan]).stdout)
            .toBe(readFileSync(direction, "utf8"));

        const consultation = product("design-consultation");
        expect(consultation).toContain(genDesignSystemPolicy("consultation"));
        expect(product("plan-design-review")).toContain(genDesignSystemPolicy("plan-review"));
        expect(product("review")).toContain(genDesignSystemPolicy("consumer"));
        expect(consultation).toContain("design-proposal-replace");
        expect(consultation).toContain("design-direction-replace");
        for (const skill of ["plan-design-review", "implement"]) {
            const text = product(skill);
            expect(text, skill).toContain('design-proposal-read "$PLAN_FILE"');
            expect(text, skill).toContain('design-direction-read "$PLAN_FILE"');
        }
        expect(product("implement")).toContain("parax-design.ts system write");
    });

    /**
     * 验证设计系统更新保留现有决策并追加变更记录
     */
    test("requires canonical DESIGN updates to append decision history", () => {
        const policy = genDesignSystemPolicy("consultation").replace(/\s+/g, " ");
        expect(policy).toContain("start from the complete current canonical DESIGN.md");
        expect(policy).toContain("Preserve every existing Decisions Log row in order");
        expect(policy).toContain("append a new decision row for the approved change");
    });

    test("standalone implementation does not search for a Design run", () => {
        const implement = product("implement");
        const normalized = implement.replace(/\s+/g, " ");
        expect(normalized).toContain("Standalone mode does not search Design runs");
        expect(normalized).toContain(
            "Ordinary standalone implementation continues without DESIGN, mockup, or finalized artifacts",
        );
        expect(implement).not.toMatch(
            /NO_PLAN[\s\S]{0,300}(?:STOP|BLOCKED)[\s\S]{0,300}Design/,
        );
    });
});
