/**
 * @fileoverview 验证设计系统产物在规划评审和实现阶段的消费接线
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    type DesignSystemInput,
    renderDesignSystemInput,
} from "../lib/design/design-system.ts";
import {genDesignSystemPolicy} from "../scripts/resolvers/gen-design-system-policy.ts";

import {publishCasePlan} from "./helpers/plan-case-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-plan.ts");
const dirs: string[] = [];

/**
 * 隔离的规范计划仓库
 */
interface PlanFixture {
    env: Record<string, string>;
    repo: string;
    home: string;
    plan: string;
}

/**
 * 创建规范计划产物夹具
 * @returns 计划仓库和路径
 */
function planFixture(): PlanFixture {
    const root = mkdtempSync(join(tmpdir(), "parax-design-system-consumption-"));
    dirs.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    mkdirSync(repo);
    mkdirSync(home);
    const env = {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")};
    for (const args of [
        ["init", "-q", "-b", "main"],
        ["config", "user.name", "design fixture"],
        ["config", "user.email", "design@fixture.test"],
    ]) {
        const result = Bun.spawnSync(["git", ...args], {cwd: repo, env, stdout: "pipe", stderr: "pipe"});
        expect(result.exitCode, result.stderr.toString()).toBe(0);
    }
    writeFileSync(join(repo, "README.md"), "fixture\n");
    expect(Bun.spawnSync(["git", "add", "README.md"], {cwd: repo, env}).exitCode).toBe(0);
    expect(Bun.spawnSync(["git", "commit", "-qm", "fixture"], {cwd: repo, env}).exitCode).toBe(0);
    const plan = publishCasePlan(ROOT, repo, env, "Build a dashboard.", "The dashboard shows the current state.");
    return {env, repo, home, plan};
}

/**
 * 读取指定生成产物中两个步骤标记之间的内容
 * @param file 相对于技能目录的产物路径
 * @param start 步骤起点
 * @param end 下一段的起点
 */
function step(file: string, start: string, end: string): string {
    const text = readFileSync(join(ROOT, "skills", file), "utf8");
    const from = text.indexOf(start);
    const to = text.indexOf(end, from + start.length);
    expect(from, `${file}: ${start}`).toBeGreaterThanOrEqual(0);
    expect(to, `${file}: ${end}`).toBeGreaterThan(from);
    return text.slice(from, to);
}

/**
 * 执行计划产物命令
 * @param args 命令参数
 * @param fixture 规范计划仓库
 * @returns 命令结果
 */
function run(args: string[], fixture: PlanFixture): {status: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync(["bun", CLI, ...args], {
        cwd: fixture.repo,
        env: fixture.env,
        stdout: "pipe",
        stderr: "pipe",
    });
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
    test("publishes the consultation proposal and direction for planning review", () => {
        const fixture = planFixture();
        const temp = join(fixture.home, ".parax", "tmp");
        mkdirSync(temp, {recursive: true});
        const proposal = join(temp, "proposal.json");
        const direction = join(temp, "direction.md");
        const input: DesignSystemInput = {
            project: "Dashboard",
            product_context: "Dashboard",
            aesthetic_direction: "Compact and utilitarian.",
            typography: "Use a readable sans serif.",
            color: "Use a restrained primary palette.",
            spacing: "Use a 4px base unit.",
            layout: "Use a disciplined grid.",
            motion: "Use minimal functional motion.",
            decision: {
                date: "2026-08-30",
                decision: "Initial system",
                rationale: "Approved compact dashboard direction",
            },
        };
        writeFileSync(proposal, `${JSON.stringify(input, null, 2)}\n`);
        writeFileSync(direction, "Use the approved compact dashboard direction.\n");

        const prepared = run(["prepare-revision", fixture.plan], fixture);
        expect(prepared.status, prepared.stderr).toBe(0);
        const planTemp = prepared.stdout.split("\n")
            .find((line) => line.startsWith("PLAN_TEMP="))
            ?.slice("PLAN_TEMP=".length);
        expect(planTemp).toBeDefined();
        const tasks = join(temp, "tasks.json");
        writeFileSync(tasks, JSON.stringify({tasks: [{checked: false, priority: "P1", component: "dashboard", title: "Implement the dashboard",
            surfacedBy: "plan-design-review", effortHuman: "~1h", effortCc: "~10min", files: ["src/dashboard.ts"], verify: "bun test test/dashboard.test.ts"}], placeholder: null}));
        const replacedTasks = run(["replace-tasks", planTemp!, tasks], fixture);
        expect(replacedTasks.status, replacedTasks.stderr).toBe(0);
        expect(run(["replace-design-proposal", planTemp!, proposal], fixture)).toMatchObject({
            status: 0,
            stdout: "DESIGN_PROPOSAL_REPLACED\n",
        });
        expect(run(["replace-design-direction", planTemp!, direction], fixture)).toMatchObject({
            status: 0,
            stdout: "DESIGN_DIRECTION_REPLACED\n",
        });
        const snapshot = run(["read-revision", planTemp!], fixture);
        expect(snapshot.status, snapshot.stderr).toBe(0);
        const parsed = JSON.parse(snapshot.stdout) as {
            proposedDesign: string;
            approvedDesignDirection: string;
        };
        expect(parsed.proposedDesign).toBe(renderDesignSystemInput(input).content);
        expect(parsed.approvedDesignDirection).toBe(readFileSync(direction, "utf8"));
        expect(run(["publish-revision", fixture.plan, planTemp!], fixture)).toMatchObject({
            status: 0,
            stdout: "PLAN_REVISION_PUBLISHED\n",
        });

        const published = run(["read-published", fixture.plan], fixture);
        expect(published.status, published.stderr).toBe(0);
        expect(JSON.parse(published.stdout)).toMatchObject({planPath: fixture.plan, proposedDesign: parsed.proposedDesign,
            approvedDesignDirection: parsed.approvedDesignDirection});
        const consultation = step("design-consultation/sections/visual-and-publication.md", "## Design System\n", "After verified root publication");
        expect(consultation).toContain(genDesignSystemPolicy("consultation"));
        expect(consultation).toContain('prepare-revision "$PLAN_FILE"');
        expect(consultation).toContain('replace-design-proposal "$PLAN_TEMP"');
        expect(consultation).toContain('replace-design-direction "$PLAN_TEMP"');
        expect(consultation).toContain(
            'publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
        );
        expect(consultation).not.toContain('replace-design-proposal "$PLAN_FILE"');
        expect(consultation).not.toContain('replace-design-direction "$PLAN_FILE"');
        const selection = step("plan-design-review/SKILL.md", "### Select and prepare the Plan", "### Pre-review System Audit");
        expect(selection).toContain('parax-plan.ts" read-revision "$PLAN_TEMP"');
        const audit = step("plan-design-review/SKILL.md", "### Pre-review System Audit", "### UI Scope Gate");
        expect(audit).toContain("Read the complete Plan snapshot");
        expect(audit).toContain("Do not read root `DESIGN.md` directly");
    });

    test.each([
        ["design-shotgun/sections/exploration.md", "When context is missing, inspect relevant screens", "For an exact Plan background reference"],
        ["implement/SKILL.md", "For visual implementation, use the consumer policy below.", "For each applicable `screen`"],
        ["plan-design-review/SKILL.md", "before classifying UI scope and use its result", "Read the complete Plan snapshot"],
        ["plan-review/sections/review-sections.md", "Only when `UI_SCOPE=yes` and mode is not `SCOPE_REDUCTION`", "Use the returned project design system"],
        ["qa/sections/intake.md", "Use the reader's source and all four sections", "Use the checked root DESIGN.md"],
        ["qa-only/sections/intake.md", "For relevant design input apply the following consumer policy:", "Use the selected Plan rows' exact PNGs"],
        ["review/SKILL.md", "### Current implementation and planning inputs", "Distinguish `proposedDesign`"],
    ])("%s reads the root system in the calling step", (file, start, end) => {
        const policy = step(file, start, end);
        expect(policy).toContain(genDesignSystemPolicy("consumer"));
        expect(policy).not.toContain('parax-design.ts" system write');
    });

    test("standalone implementation does not search for a Design run", () => {
        const implement = step("implement/SKILL.md", "4. **Design artifact handoff**", "5. **Codebase and test evidence.");
        expect(implement).toContain("PLAN_SNAPSHOT.proposedDesign");
        expect(implement).toContain("PLAN_SNAPSHOT.approvedDesignDirection");
        expect(implement).toContain('parax-design.ts" system check');
        expect(implement).not.toContain('parax-design.ts" system write');
        const normalized = implement.replace(/\s+/g, " ");
        expect(normalized).toContain("Only for an explicitly selected HTML/component artifact, read the exact directory");
        expect(normalized).toContain(
            "Do not choose the latest artifact, invent provenance, modify the original, install dependencies or integrate any code at intake",
        );
        const preflight = step("implement/SKILL.md", "## Step 0", "## Detect platform and base branch");
        expect(preflight).toContain("Do not run Plan discovery for that choice");
        expect(preflight).toContain("Standalone skips the Plan, engineering and CASE checks");
        expect(preflight).not.toContain("parax-design.ts");
    });
});
