/**
 * @fileoverview 验证设计系统产物在规划评审和实现阶段的消费接线
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    type DesignSystemInput,
    renderDesignSystemInput,
} from "../lib/design-system-artifact.ts";
import {genDesignSystemPolicy} from "../scripts/resolvers/gen-design-system-policy.ts";

import {publishCasePlan} from "./helpers/plan-case-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-plan.ts");
const dirs: string[] = [];

/**
 * 隔离的规范计划仓库
 */
interface PlanFixture {
    root: string;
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
    for (const args of [
        ["init", "-q", "-b", "main"],
        ["config", "user.name", "design fixture"],
        ["config", "user.email", "design@fixture.test"],
    ]) {
        const result = Bun.spawnSync(["git", ...args], {cwd: repo, stdout: "pipe", stderr: "pipe"});
        expect(result.exitCode, result.stderr.toString()).toBe(0);
    }
    writeFileSync(join(repo, "README.md"), "fixture\n");
    expect(Bun.spawnSync(["git", "add", "README.md"], {cwd: repo}).exitCode).toBe(0);
    expect(Bun.spawnSync(["git", "commit", "-qm", "fixture"], {cwd: repo}).exitCode).toBe(0);
    const env = {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")};
    const plan = publishCasePlan(ROOT, repo, env, "Build a dashboard.", "The dashboard shows the current state.");
    return {root, repo, home, plan};
}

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
 * @param fixture 可选的规范计划仓库
 * @returns 命令结果
 */
function run(args: string[], fixture?: PlanFixture): {status: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync(["bun", CLI, ...args], {
        cwd: fixture?.repo ?? ROOT,
        env: fixture
            ? {...process.env, HOME: fixture.home, PARAX_STATE_ROOT: join(fixture.home, ".parax")}
            : process.env,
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
    test("consultation Plan output is read by planning review and implementation", () => {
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
        const consultation = product("design-consultation");
        expect(consultation).toContain(genDesignSystemPolicy("consultation"));
        const designReview = product("plan-design-review");
        expect(designReview).toContain('parax-plan.ts" read-revision');
        expect(designReview).toContain("Read the complete Plan snapshot");
        expect(designReview).toContain("Do not read root `DESIGN.md` directly");
        expect(product("review")).toContain(genDesignSystemPolicy("consumer"));
        expect(consultation).toContain("replace-design-proposal");
        expect(consultation).toContain("replace-design-direction");
        expect(consultation).toContain('prepare-revision "$PLAN_FILE"');
        expect(consultation).toContain('replace-design-proposal "$PLAN_TEMP"');
        expect(consultation).toContain('replace-design-direction "$PLAN_TEMP"');
        expect(consultation).toContain(
            'publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
        );
        expect(consultation).not.toContain('replace-design-proposal "$PLAN_FILE"');
        expect(consultation).not.toContain('replace-design-direction "$PLAN_FILE"');
        const implement = product("implement");
        expect(implement).toContain("PLAN_SNAPSHOT.proposedDesign");
        expect(implement).toContain("PLAN_SNAPSHOT.approvedDesignDirection");
        expect(implement).toContain('parax-design.ts" system check');
        expect(implement).not.toContain('parax-design.ts" system write');
    });

    /**
     * 验证设计系统更新保留现有决策并追加变更记录
     */
    test("requires canonical DESIGN updates to append decision history", () => {
        const policy = genDesignSystemPolicy("consultation").replace(/\s+/g, " ");
        expect(policy).toContain("start from the validated `system check` result");
        expect(policy).toContain("Stage one temporary JSON object with exactly these fields in order");
        expect(policy).toContain("TypeScript renders the fixed Markdown structure");
        expect(policy).toContain("preserves every existing Decisions Log row in order");
        expect(policy).toContain("appends the approved decision");
        expect(policy).not.toContain("<staged-design-system.md>");
        expect(policy).not.toContain("local or shared");
    });

    test("standalone implementation does not search for a Design run", () => {
        const implement = product("implement");
        const normalized = implement.replace(/\s+/g, " ");
        expect(normalized).toContain("Only for an explicitly selected HTML/component artifact, read the exact directory");
        expect(normalized).toContain(
            "Do not choose the latest artifact, invent provenance, modify the original, install dependencies or integrate any code at intake",
        );
        expect(implement).not.toMatch(
            /NO_PLAN[\s\S]{0,300}(?:STOP|BLOCKED)[\s\S]{0,300}Design/,
        );
    });
});
