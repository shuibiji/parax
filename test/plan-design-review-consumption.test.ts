/**
 * @fileoverview 验证设计证据在计划产物及后续工作流中的消费方式
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    APPROVED_MOCKUPS_HEADING,
    checkPlanArtifactShape,
    extractDesignEvidence,
    replaceApprovedMockups,
    upsertApprovedMockups,
} from "../lib/plan-artifact.ts";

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

const fixtures: PlanFixture[] = [];

const MOCKUPS_ONE = [
    "| Screen/Section | Mockup Path | Run ID | Direction | Notes |",
    "|----------------|-------------|--------|-----------|-------|",
    "| Checkout | ~/.parax/projects/owner-repo/designs/checkout-run/variant-A.png | image-run-a | Compact | Keep errors inline |",
    "",
].join("\n");

const BASE_PLAN = [
    "# Plan",
    "",
    "## Problem Statement",
    "Improve checkout.",
    "",
    "## Implementation Tasks",
    "- [ ] **T1 (P1)** — checkout — Build checkout",
    "  - Surfaced by: plan-design-review — Checkout requires implementation",
    "  - Files: src/checkout.ts",
    "  - Verify: bun test test/checkout.test.ts",
    "",
    "## Decision Audit Trail",
    "| # | Phase | Decision | Classification | Principle | Rationale |",
    "|---|-------|----------|----------------|-----------|-----------|",
    "| 1 | plan-design-review | Keep errors inline | Mechanical | P5 | Preserve context |",
    "",
    "## PARAX REVIEW REPORT",
    "NO UNRESOLVED DECISIONS",
    "",
    "## PARAX CASE REPORT",
    "### S1: Checkout",
    "Given a valid cart",
    "When checkout opens",
    "Then the order summary is visible",
    "",
].join("\n");

const REVISION_PLAN = `${BASE_PLAN.slice(
    0,
    BASE_PLAN.indexOf("\n## PARAX REVIEW REPORT"),
).trimEnd()}\n`;

/**
 * 创建规范计划产物夹具
 * @param text 计划正文
 * @returns 计划路径
 */
function tempPlan(text = REVISION_PLAN): string {
    const root = mkdtempSync(join(tmpdir(), "parax-design-consumption-"));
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
    const slugResult = Bun.spawnSync([process.execPath, join(ROOT, "bin", "parax-slug.ts")], {
        cwd: repo,
        env,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(slugResult.exitCode, slugResult.stderr.toString()).toBe(0);
    const dir = join(home, ".parax", "projects", slugResult.stdout.toString().trim());
    mkdirSync(dir, {recursive: true});
    const plan = join(dir, "tester-main-plan-20260822-000000.md");
    writeFileSync(plan, text);
    fixtures.push({root, repo, home, plan});
    return plan;
}

/**
 * 运行计划产物命令
 * @param args 命令参数
 * @returns 命令结果
 */
function runCli(...args: string[]): {status: number; stdout: string; stderr: string} {
    const fixture = fixtures.find((candidate) =>
        args.some((argument) => argument.startsWith(`${candidate.root}/`))
    );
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
    fixtures.splice(0);
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("Approved Mockups plan artifact", () => {
    test("writes one run marker and one section before Implementation Tasks", () => {
        const revised = replaceApprovedMockups(BASE_PLAN, MOCKUPS_ONE, "design-run-1");
        expect(checkPlanArtifactShape(revised)).toEqual([]);
        expect(revised.match(/^## Approved Mockups$/gm)).toHaveLength(1);
        expect(revised.match(/<!-- parax-design-review-run: design-run-1 -->/g)).toHaveLength(1);
        expect(revised.indexOf(APPROVED_MOCKUPS_HEADING)).toBeLessThan(revised.indexOf("## Implementation Tasks"));
        expect(revised).toContain("## PARAX CASE REPORT");
        expect(extractDesignEvidence(revised)).toEqual({
            designReviewRunId: "design-run-1",
            approvedMockups: [{
                screen: "Checkout",
                path: "~/.parax/projects/owner-repo/designs/checkout-run/variant-A.png",
                runId: "image-run-a",
                direction: "Compact",
                notes: "Keep errors inline",
            }],
        });
    });

    test("keeps a text-review run marker without fabricating an Approved Mockups section", () => {
        const revised = replaceApprovedMockups(BASE_PLAN, "", "design-run-text-only");
        expect(checkPlanArtifactShape(revised)).toEqual([]);
        expect(revised).not.toContain(APPROVED_MOCKUPS_HEADING);
        expect(revised).toContain("<!-- parax-design-review-run: design-run-text-only -->");
        expect(revised.indexOf("parax-design-review-run")).toBeLessThan(revised.indexOf("## Implementation Tasks"));
        expect(extractDesignEvidence(revised)).toEqual({
            designReviewRunId: "design-run-text-only",
            approvedMockups: [],
        });
    });

    test("rerun replaces its owned section and marker without duplicating the tail", () => {
        const first = replaceApprovedMockups(BASE_PLAN, MOCKUPS_ONE, "design-run-1");
        const secondBody = MOCKUPS_ONE.replace("Checkout", "Account").replace("image-run-a", "image-run-b");
        const second = replaceApprovedMockups(first, secondBody, "design-run-2");
        expect(checkPlanArtifactShape(second)).toEqual([]);
        expect(second.match(/^## Approved Mockups$/gm)).toHaveLength(1);
        expect(second.match(/<!-- parax-design-review-run:/g)).toHaveLength(1);
        expect(second).not.toContain("design-run-1");
        expect(second).toContain("design-run-2");
        expect(second.match(/^## PARAX CASE REPORT$/gm)).toHaveLength(1);
    });

    test("upserts a reviewed screen while preserving other approved screens", () => {
        const twoRows = `${MOCKUPS_ONE.trimEnd()}\n` +
            "| Profile | ~/.parax/projects/owner-repo/designs/profile-run/variant-B.png | image-run-profile | Spacious | Keep account navigation |\n";
        const first = replaceApprovedMockups(BASE_PLAN, twoRows, "design-run-1");
        const checkoutRerun = MOCKUPS_ONE
            .replace("image-run-a", "image-run-checkout-2")
            .replace("variant-A.png", "variant-C.png")
            .replace("Compact", "Balanced");
        const revised = upsertApprovedMockups(first, checkoutRerun, "design-run-2");
        expect(checkPlanArtifactShape(revised)).toEqual([]);
        const evidence = extractDesignEvidence(revised);
        expect(evidence.designReviewRunId).toBe("design-run-2");
        expect(evidence.approvedMockups).toEqual([
            {
                screen: "Checkout",
                path: "~/.parax/projects/owner-repo/designs/checkout-run/variant-C.png",
                runId: "image-run-checkout-2",
                direction: "Balanced",
                notes: "Keep errors inline",
            },
            {
                screen: "Profile",
                path: "~/.parax/projects/owner-repo/designs/profile-run/variant-B.png",
                runId: "image-run-profile",
                direction: "Spacious",
                notes: "Keep account navigation",
            },
        ]);
        expect(revised).not.toContain("image-run-a");
    });

    test("replace-mockups updates a revision without changing the published plan", () => {
        const plan = tempPlan();
        const before = readFileSync(plan, "utf8");
        const body = join(dirs.at(-1)!, "mockups.md");
        writeFileSync(body, MOCKUPS_ONE);
        const prepared = runCli("prepare-revision", plan);
        expect(prepared.status, prepared.stderr).toBe(0);
        const planTemp = prepared.stdout.split("\n")
            .find((line) => line.startsWith("PLAN_TEMP="))
            ?.slice("PLAN_TEMP=".length);
        expect(planTemp).toBeDefined();
        const rendered = runCli("replace-mockups", planTemp!, body, "design-run-staged");
        expect(rendered.status, rendered.stderr).toBe(0);
        expect(readFileSync(plan, "utf8")).toBe(before);
        const snapshot = runCli("read-revision", planTemp!);
        expect(snapshot.status, snapshot.stderr).toBe(0);
        expect((JSON.parse(snapshot.stdout) as {designEvidence: unknown})["designEvidence"])
            .toMatchObject({designReviewRunId: "design-run-staged"});
    });

    test("rejects duplicate sections, duplicate markers, and malformed rows", () => {
        const valid = replaceApprovedMockups(BASE_PLAN, MOCKUPS_ONE, "design-run-1");
        expect(checkPlanArtifactShape(`${valid}\n${APPROVED_MOCKUPS_HEADING}\n`)).toContain(
            "Approved Mockups appears 2 times",
        );
        expect(checkPlanArtifactShape(valid.replace(
            "<!-- parax-design-review-run: design-run-1 -->",
            "<!-- parax-design-review-run: design-run-1 -->\n<!-- parax-design-review-run: design-run-2 -->",
        ))).toContain("design review run marker appears 2 times");
        expect(() => extractDesignEvidence(valid.replace("| Checkout |", "| broken | row |"))).toThrow(/mockup|row|column/i);
    });

    test("CLI reads current revision design evidence after replacing mockups", () => {
        const plan = tempPlan();
        const body = join(dirs.at(-1)!, "mockups.md");
        writeFileSync(body, MOCKUPS_ONE);
        const prepared = runCli("prepare-revision", plan);
        expect(prepared.status, prepared.stderr).toBe(0);
        const planTemp = prepared.stdout.split("\n")
            .find((line) => line.startsWith("PLAN_TEMP="))
            ?.slice("PLAN_TEMP=".length);
        expect(planTemp).toBeDefined();
        expect(runCli("replace-mockups", planTemp!, body, "design-run-cli")).toEqual({
            status: 0,
            stdout: "APPROVED_MOCKUPS_REPLACED\n",
            stderr: "",
        });
        const read = runCli("read-revision", planTemp!);
        expect(read.status, read.stderr).toBe(0);
        expect((JSON.parse(read.stdout) as {designEvidence: unknown}).designEvidence).toEqual({
            designReviewRunId: "design-run-cli",
            approvedMockups: [{
                screen: "Checkout",
                path: "~/.parax/projects/owner-repo/designs/checkout-run/variant-A.png",
                runId: "image-run-a",
                direction: "Compact",
                notes: "Keep errors inline",
            }],
        });
    });
});

describe("design evidence downstream consumers", () => {
    test("plan-design-review stages Approved Mockups through the shared helper", () => {
        const text = product("plan-design-review");
        expect(text).toContain(
            'parax-plan.ts prepare-revision "$PLAN_FILE"',
        );
        expect(text).toContain('parax-plan.ts replace-mockups "$PLAN_TEMP"');
        expect(text).toContain(
            'parax-plan.ts publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
        );
        expect(text).not.toContain('> "$PLAN_TEMP"');
    });

    test("plan-design-review resumes from durable facts without fabricating final rows", () => {
        const design = product("plan-design-review");
        const autoplan = product("autoplan");
        expect(design).toMatch(/validated approval[\s\S]{0,500}no matching plan marker[\s\S]{0,500}publish/i);
        expect(design).toMatch(/plan marker[\s\S]{0,400}no standalone ledger row[\s\S]{0,400}missing ledger/i);
        expect(design).toMatch(/do not regenerate[\s\S]{0,300}(image|mockup)/i);
        expect(autoplan).toMatch(/Phase 4[\s\S]{0,500}not[\s\S]{0,100}write[\s\S]{0,100}final ledger/i);
    });

    test("Autoplan records the design identity covered by its engineering phase", () => {
        const text = product("autoplan");
        expect(text).toContain('"designReviewRunId": "none"');
        expect(text).toContain('"approvedMockupRunIds": []');
        expect(text).toMatch(/Phase 3[\s\S]{0,700}design_review_run_id/i);
    });

    test("plan-eng-review records the exact design run it reviewed", () => {
        const text = [
            product("plan-eng-review", "SKILL.md"),
            product("plan-eng-review", "sections/review-sections.md"),
        ].join("\n");
        expect(text).toContain('parax-plan.ts read-revision "$PLAN_TEMP"');
        expect(text).toContain("designEvidence.designReviewRunId");
        expect(text).toContain('"design_review_run_id":"<run-id-or-none>"');
        expect(text).toContain('"approved_mockup_run_ids":[]');
        expect(text).toMatch(/design review run[\s\S]{0,500}engineering review/i);
    });

    test("plan-case carries the current design identity into its completion row", () => {
        const text = product("plan-case");
        expect(text).toContain("PLAN_SNAPSHOT.designEvidence");
        expect(text).toContain("plan_sha256");
        expect(text).toContain("design_review_run_id");
        expect(text).toContain("approved_mockup_run_ids");
        expect(text).toMatch(/design evidence[\s\S]{0,500}case/i);
    });

    test("implement blocks stale downstream evidence and handles present or missing mockups honestly", () => {
        const text = product("implement");
        expect(text).toContain("PLAN_SNAPSHOT.designEvidence");
        expect(text).toContain("design_review_run_id");
        expect(text).toContain("approved_mockup_run_ids");
        expect(text).toMatch(/does not match[\s\S]{0,500}plan-eng-review/i);
        expect(text).toMatch(/does not match[\s\S]{0,700}plan-case/i);
        expect(text).toContain("MISSING_MOCKUP");
        expect(text).toMatch(/Read\s+tool[\s\S]{0,300}mockup/i);
        expect(text).toMatch(/MISSING_MOCKUP[\s\S]{0,500}semantic constraints/i);
        expect(text).toContain(
            "never claim the absent image was inspected, passed, or approved for image quality",
        );
    });

    test("review and ship keep design evidence informational rather than granting clearance", () => {
        const review = product("review");
        const ship = product("ship");
        for (const [name, text] of [["review", review], ["ship", ship]] as const) {
            expect(text, `${name} omits design evidence`).toContain("plan-design-review");
            expect(text, `${name} lets design evidence replace code review`).toMatch(
                /does\s+not replace[\s\S]{0,200}(code review|review clearance|ship clearance)/i,
            );
        }
    });
});
