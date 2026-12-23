/**
 * @fileoverview 验证批准设计稿的四列计划结构、受管发布和正式消费接线
 */
import {checkPlanArtifactShape, planProject, planBody, seedPlan, seedCase, projectRows} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    APPROVED_MOCKUPS_HEADING,
    extractApprovedMockups,
    replaceApprovedMockups,
} from "../lib/artifacts/plan-artifact.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-plan.ts");
const roots: string[] = [];
const CHECKOUT = {
    screen: "Checkout",
    path: "/designs/checkout-20260908/variant-A.png",
    direction: "Compact",
    notes: "Keep errors inline",
};
const PROFILE = {
    screen: "Profile",
    path: "/designs/profile-20260908/variant-B.png",
    direction: "Spacious",
    notes: "Keep account navigation",
};
const BASE_PLAN = [
    "# Plan: Checkout",
    "",
    "## Problem Statement",
    "",
    "Improve checkout.",
    "",
    "## Implementation Tasks",
    "",
    "- [ ] **T1 (P1)** — checkout — Build checkout",
    "  - Surfaced by: plan-eng-review — Checkout requires implementation",
    "  - Human effort: ~2h",
    "  - Claude Code effort: ~15min",
    "  - Files: src/checkout.ts",
    "  - Verify: bun test test/checkout.test.ts",
    "",
].join("\n");

/**
 * 隔离的规范计划仓库
 */
interface PlanFixture {
    root: string;
    repo: string;
    plan: string;
    input: string;
    env: Record<string, string>;
}

/**
 * 在现存夹具仓库执行 Git
 * @param repo 隔离仓库路径
 * @param args Git 参数
 */
function git(repo: string, ...args: string[]): void {
    if (!roots.some((root) => repo === join(root, "repo")) || !existsSync(repo)) {
        throw new Error("Git fixture must use an existing isolated repository directory");
    }
    const result = Bun.spawnSync(["git", ...args], {cwd: repo, stdout: "pipe", stderr: "pipe"});
    expect(result.exitCode, result.stderr.toString()).toBe(0);
}

/**
 * 创建规范计划和受管输入夹具
 * @returns 隔离夹具
 */
function fixture(): PlanFixture {
    const root = mkdtempSync(join(tmpdir(), "parax-design-consumption-"));
    roots.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    const state = join(home, ".parax");
    const temp = join(root, "tmp");
    for (const directory of [repo, home, temp, join(state, "tmp")]) {
        mkdirSync(directory, {recursive: true});
    }
    git(repo, "init", "-q", "-b", "main");
    git(repo, "config", "user.name", "design fixture");
    git(repo, "config", "user.email", "design@fixture.test");
    writeFileSync(join(repo, "README.md"), "fixture\n");
    git(repo, "add", "README.md");
    git(repo, "commit", "-qm", "fixture");
    const env = {...process.env, HOME: home, PARAX_STATE_ROOT: state, TMPDIR: temp};
    const slug = Bun.spawnSync([process.execPath, join(ROOT, "bin", "parax-slug.ts")], {
        cwd: repo, env, stdout: "pipe", stderr: "pipe",
    });
    expect(slug.exitCode, slug.stderr.toString()).toBe(0);
    const directory = join(state, "projects", slug.stdout.toString().trim());
    mkdirSync(directory, {recursive: true});
    const plan = seedPlan(directory, "tester--main-plan-20260908-000000.md", BASE_PLAN);
    return {root, repo, plan, input: join(state, "tmp", "approved-mockups.json"), env};
}

/**
 * 执行计划产物命令
 * @param fx 隔离夹具
 * @param args 命令参数
 * @returns 命令结果
 */
function runCli(fx: PlanFixture, ...args: string[]): {status: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync([process.execPath, CLI, ...args], {
        cwd: fx.repo, env: fx.env, stdout: "pipe", stderr: "pipe",
    });
    return {status: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString()};
}

/**
 * 创建完整的受管计划修订
 * @param fx 隔离夹具
 * @returns 命令返回的准确修订路径
 */
function stagePlan(fx: PlanFixture): string {
    const result = runCli(fx, "prepare-revision", fx.plan);
    expect(result.status, result.stderr).toBe(0);
    const path = result.stdout.split("\n").find((line) => line.startsWith("PLAN_TEMP="))?.slice(10);
    expect(path).toBeDefined();
    return path!;
}

/**
 * 读取 Skill 产物
 * @param skill Skill 名称
 * @param relative Skill 内相对路径
 * @returns 文件内容
 */
function product(skill: string, relative = "SKILL.md.tmpl"): string {
    return readFileSync(join(ROOT, "skills", skill, relative), "utf8");
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Approved Mockups plan artifact", () => {
    test("writes one four-column section before tasks and preserves the report tail", () => {
        const tail = "\n## PARAX REVIEW REPORT\n\nNO UNRESOLVED DECISIONS\n";
        const revised = replaceApprovedMockups(BASE_PLAN + tail, {mockups: [CHECKOUT]});
        expect(checkPlanArtifactShape(revised)).toEqual([]);
        expect(revised.match(/^## Approved Mockups$/gm)).toHaveLength(1);
        expect(revised).toContain("| Screen/Section | Mockup Path | Direction | Notes |");
        expect(revised.indexOf(APPROVED_MOCKUPS_HEADING)).toBeLessThan(revised.indexOf("## Implementation Tasks"));
        expect(revised.endsWith(tail)).toBe(true);
        expect(extractApprovedMockups(revised)).toEqual([CHECKOUT]);
    });

    test("keeps a text-only Plan unchanged when the final list is empty", () => {
        expect(replaceApprovedMockups(BASE_PLAN, {mockups: []})).toBe(BASE_PLAN);
        expect(extractApprovedMockups(BASE_PLAN)).toEqual([]);
    });

    test("publishes the complete final list while preserving untouched screens", () => {
        const first = replaceApprovedMockups(BASE_PLAN, {mockups: [CHECKOUT, PROFILE]});
        const approved = {...CHECKOUT, path: CHECKOUT.path.replace("variant-A", "variant-C"), direction: "Balanced"};
        const revised = replaceApprovedMockups(first, {mockups: [approved, PROFILE]});
        expect(extractApprovedMockups(revised)).toEqual([approved, PROFILE]);
        expect(revised.match(/^## Approved Mockups$/gm)).toHaveLength(1);
        expect(replaceApprovedMockups(revised, {mockups: [approved, PROFILE]})).toBe(revised);
    });

    test("changes only Notes when the confirmed input keeps the current image", () => {
        const first = replaceApprovedMockups(BASE_PLAN, {mockups: [CHECKOUT, PROFILE]});
        const kept = {...CHECKOUT, notes: `${CHECKOUT.notes}; keep the primary action visible on mobile`};
        const revised = replaceApprovedMockups(first, {mockups: [kept, PROFILE]});
        expect(extractApprovedMockups(revised)).toEqual([kept, PROFILE]);
        expect(revised).toBe(first.replace(CHECKOUT.notes, kept.notes));
    });

    test("removes confirmed records through the complete final list", () => {
        const first = replaceApprovedMockups(BASE_PLAN, {mockups: [CHECKOUT, PROFILE]});
        const remaining = replaceApprovedMockups(first, {mockups: [PROFILE]});
        expect(extractApprovedMockups(remaining)).toEqual([PROFILE]);
        expect(replaceApprovedMockups(remaining, {mockups: []})).toBe(BASE_PLAN);
    });

    test("round-trips escaped pipes and backslashes without changing semantic fields", () => {
        const row = {
            screen: "Checkout | payment",
            path: "/designs/checkout-20260908/name\\part|image.png",
            direction: "Compact | calm",
            notes: "Keep \\ and | literal",
        };
        const revised = replaceApprovedMockups(BASE_PLAN, {mockups: [row]});
        expect(checkPlanArtifactShape(revised)).toEqual([]);
        expect(revised).toContain("Checkout \\| payment");
        expect(extractApprovedMockups(revised)).toEqual([row]);
    });

    test("rejects closed-field violations relative paths empty values and duplicate screens", () => {
        const missing = {...CHECKOUT} as Record<string, unknown>;
        delete missing["notes"];
        const inputs = [
            {}, {mockups: null}, {mockups: [CHECKOUT], extra: true},
            {mockups: [missing]}, {mockups: [{...CHECKOUT, extra: true}]},
            {mockups: [CHECKOUT, {...CHECKOUT, screen: "checkout"}]},
            ...[{path: "../relative.png"}, {screen: ""}, {path: ""}, {direction: ""}, {notes: ""}]
                .map((change) => ({mockups: [{...CHECKOUT, ...change}]})),
        ];
        for (const input of inputs) {
            expect(() => replaceApprovedMockups(BASE_PLAN, input), JSON.stringify(input)).toThrow(/Mockups|mockups/);
        }
    });

    test("rejects duplicate sections and malformed persisted rows", () => {
        const valid = replaceApprovedMockups(BASE_PLAN, {mockups: [CHECKOUT]});
        expect(checkPlanArtifactShape(`${valid}\n${APPROVED_MOCKUPS_HEADING}\n`)).toContain("Approved Mockups appears 2 times");
        expect(() => extractApprovedMockups(valid.replace("| Checkout |", "| broken | row |"))).toThrow();
        expect(() => extractApprovedMockups(valid.replace(CHECKOUT.path, "../relative.png"))).toThrow();
        expect(() => extractApprovedMockups(valid.replace("Keep errors inline", ""))).toThrow();
    });

    test("publishes managed JSON through a revision and returns exact approved fields", () => {
        const fx = fixture();
        const staged = stagePlan(fx);
        writeFileSync(fx.input, JSON.stringify({mockups: [CHECKOUT, PROFILE]}));
        const result = runCli(fx, "replace-mockups", staged, fx.input);
        expect(result).toEqual({status: 0, stdout: "APPROVED_MOCKUPS_REPLACED\n", stderr: ""});
        expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(BASE_PLAN);
        const revision = runCli(fx, "read-revision", staged);
        expect(revision.status, revision.stderr).toBe(0);
        expect(JSON.parse(revision.stdout).approvedMockups).toEqual([CHECKOUT, PROFILE]);
        const published = runCli(fx, "publish-revision", fx.plan, staged);
        expect(published.status, published.stderr).toBe(0);
        const read = runCli(fx, "read-published", fx.plan);
        expect(read.status, read.stderr).toBe(0);
        const snapshot = JSON.parse(read.stdout);
        expect(snapshot.approvedMockups).toEqual([CHECKOUT, PROFILE]);
        expect(snapshot.body).toBe(JSON.parse(revision.stdout).body);
        expect(Object.keys(snapshot.approvedMockups[0])).toEqual(["screen", "path", "direction", "notes"]);
        expect(snapshot.implementationTasks.tasks[0]).toMatchObject({effortHuman: "~2h", effortCc: "~15min"});
    });

    test("publishes design changes without rewriting or requiring downstream CASE coverage", () => {
        const fx = fixture();
        const project = planProject(fx.env, fx.plan);
        const scenario = "### S1: Checkout ready\nGiven the user opens checkout\nWhen the form loads\nThen the payment fields are visible\n";
        seedCase(project, fx.plan, scenario);
        const staged = stagePlan(fx);
        writeFileSync(fx.input, JSON.stringify({mockups: [CHECKOUT, PROFILE]}));
        const replaced = runCli(fx, "replace-mockups", staged, fx.input);
        expect(replaced.status, replaced.stderr).toBe(0);
        const revision = runCli(fx, "read-revision", staged);
        expect(revision.status, revision.stderr).toBe(0);
        const published = runCli(fx, "publish-revision", fx.plan, staged);
        expect(published.status, published.stderr).toBe(0);
        const read = runCli(fx, "read-published", fx.plan);
        expect(read.status, read.stderr).toBe(0);
        expect(JSON.parse(read.stdout).approvedMockups).toEqual([CHECKOUT, PROFILE]);
        expect(projectRows(project, "SELECT content FROM parax_cases")[0]!.content).toBe(scenario);
        expect(JSON.parse(read.stdout).body).toBe(JSON.parse(revision.stdout).body);
        const validation = Bun.spawnSync([process.execPath, join(ROOT, "bin", "parax-case-validate.ts"), fx.plan], {
            cwd: fx.repo, env: fx.env, stdout: "pipe", stderr: "pipe",
        });
        expect(validation.exitCode).toBe(2);
        expect(validation.stderr.toString()).toContain(`Approved visual target has no CASE scenario: ${PROFILE.path}`);
    });

    test.each(["{", JSON.stringify({mockups: [{...CHECKOUT, path: "../relative.png"}]})])(
        "rejects linked or invalid input %s and preserves the staged and formal Plan", (content) => {
            const fx = fixture();
            const staged = stagePlan(fx);
            const before = readFileSync(staged, "utf8");
            const outside = join(fx.root, "mockups.json");
            writeFileSync(outside, JSON.stringify({mockups: [CHECKOUT]}));
            symlinkSync(outside, fx.input);
            expect(runCli(fx, "replace-mockups", staged, fx.input).status).not.toBe(0);
            rmSync(fx.input);
            writeFileSync(fx.input, content);
            expect(runCli(fx, "replace-mockups", staged, fx.input).status).not.toBe(0);
            expect(readFileSync(staged, "utf8")).toBe(before);
            expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(BASE_PLAN);
            expect(existsSync(fx.input)).toBe(true);
        });
});

describe("Approved Mockups publication wiring", () => {
    test("plan-design-review stages and publishes mockups through the shared writer", () => {
        const text = product("plan-design-review") + product("plan-design-review", "sections/review-sections.md.tmpl");
        expect(text).toContain('parax-plan.ts" prepare-revision "$PLAN_FILE"');
        expect(text).toMatch(/replace-mockups\s*\\\s*"\$PLAN_TEMP" "\$APPROVED_MOCKUPS_INPUT"/);
        expect(text).toContain("PLAN_SNAPSHOT.approvedMockups");
        expect(text).toMatch(/publish-revision\s*\\?\s*"\$PLAN_FILE" "\$PLAN_TEMP"/);
    });

    test("review and ship keep design evidence informational rather than granting clearance", () => {
        const review = product("review");
        expect(review).toContain("Keep each approved row's original `path` as its CASE key.");
        expect(review).toContain("To view images, use `mockupPaths` from `${PARAX_ROOT}/lib/artifacts/plan-artifact.ts` with the current `paraxStateRoot()`, the selected Plan's slug and `PLAN_SNAPSHOT.approvedMockups.map(row => row.path)`.");
        expect(review).toContain("For each applicable screen open the resolved PNG at its final row's index and compare the implementation with its `direction` and `notes`.");
        expect(review).toContain("No optional material: skip");
        expect(review).toContain("Ship reads the current review row and decides its own clearance");
        const ship = product("ship");
        expect(ship).toContain("With the selected Plan's slug and `approvedMockups` from the frozen snapshot, call `mockupPaths(paraxStateRoot(), slug, approvedMockups.map(row => row.path))` from `${PARAX_ROOT}/lib/artifacts/plan-artifact.ts`.");
        expect(ship).toContain("For each relevant screen use its final approved row's `direction` and `notes` and open the resolved PNG at the same row index.");
        expect(ship).toContain("Optional omissions do not gate release");
        expect(ship).toContain("prior clearance never replaces the current pre-landing review");
    });
});
