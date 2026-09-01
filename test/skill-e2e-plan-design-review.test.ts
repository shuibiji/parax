/**
 * @fileoverview 验证 Plan Design Review 的无界面退出和发布后恢复流程
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {
    checkPlanArtifactShape,
    extractDesignEvidence,
    replaceApprovedMockups,
} from "../lib/plan-artifact.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

const BACKEND_PLAN = `# Plan

## Problem Statement
The worker cache key needs a version prefix.

## Recommended Approach
Update the internal key builder and its unit tests. No page, component, navigation, form, or user interaction changes.

## Implementation Tasks
- [ ] **T1 (P1)** — cache — Update the key builder and unit tests
  - Surfaced by: plan — the worker cache key needs a version prefix
  - Files: src/cache-key.ts, test/cache-key.test.ts
  - Verify: bun test test/cache-key.test.ts
`;

const UI_PLAN = `# Plan

## Problem Statement
Users who forget their password cannot regain access.

## Constraints
Reuse the existing web application and design system. Do not reveal whether an account exists.

## Recommended Approach
Add a responsive account-recovery page with an email form, submission progress, inline validation,
a privacy-safe confirmation state, and a route back to sign in.

## Failure Modes
- Invalid email input stays on the form with an accessible error.
- Network failure preserves the entered address and offers retry.
- Success messaging never reveals account existence.

## Design Review Decisions
- Information architecture keeps one focused recovery task and a clear return to sign in.
- Interaction coverage includes idle, invalid, submitting, network failure, and privacy-safe success.
- Responsive layout and keyboard/screen-reader behavior remain implementation requirements.
- Image generation was unavailable, so the completed review approved no visual mockup.

## Implementation Tasks
- [ ] **T1 (P1)** — recovery — Build every account-recovery interaction state
  - Surfaced by: design — the recovery page needs complete interaction-state coverage
  - Files: src/routes/account-recovery.ts
  - Verify: bun test test/account-recovery.test.ts
- [ ] **T2 (P1)** — tests — Add responsive and accessibility coverage
  - Surfaced by: design — the recovery flow has responsive and accessibility requirements
  - Files: test/account-recovery.test.ts
  - Verify: bun test test/account-recovery.test.ts
`;

/**
 * 创建带指定计划的 Plan Design Review 夹具
 * @param plan 计划正文
 * @param prefix 临时目录前缀
 * @returns Skill E2E 夹具
 */
function fixture(plan: string, prefix: string) {
    return setupSkillFixture({
        repoRoot: ROOT,
        skillName: "plan-design-review",
        runtimePaths: ["bin", "lib"],
        fixtures: {
            "PLAN.md": plan,
            "README.md": "# Design review fixture\n",
            "package.json": '{"name":"design-review-fixture","private":true}\n',
            ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
        },
        tmpPrefix: prefix,
    });
}

/**
 * 列出状态根中的全部文件
 * @param root 状态根目录
 * @returns 排序后的相对路径
 */
function filesUnder(root: string): string[] {
    if (!existsSync(root)) {
        return [];
    }
    return [...new Bun.Glob("**/*").scanSync({cwd: root})].sort();
}

/**
 * 读取隔离评审台账
 * @param root 夹具根目录
 * @returns 台账记录
 */
function ledgerRecords(root: string): Array<Record<string, unknown>> {
    const result = spawnSync("bun", [join(root, "bin", "parax-review-log.ts"), "read"], {
        cwd: root,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax")},
    });
    expect(result.status, String(result.stderr)).toBe(0);
    const body = String(result.stdout).split("---HEAD---")[0]?.trim() ?? "";
    const parsed: unknown = body ? JSON.parse(body) : [];
    expect(Array.isArray(parsed)).toBe(true);
    return parsed as Array<Record<string, unknown>>;
}

describeE2E("standalone plan-design-review", () => {
    test("no UI scope exits without design artifacts, tasks, ledger rows, or plan mutation", async () => {
        const fx = fixture(BACKEND_PLAN, "parax-e2e-design-no-ui-");
        try {
            const before = readFileSync(join(fx.root, "PLAN.md"), "utf8");
            const result = await runSkill({
                prompt: `Automated standalone /plan-design-review no-UI test. Read ${fx.skillPath} and execute it against the exact selected plan ${fx.root}/PLAN.md. Skip only the preamble and locator because the plan path is frozen. Read the plan, classify UI scope from its actual contents, and stop exactly where the skill requires. No human is present. Do not call another skill or invent a clean review.`,
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob"],
                availableTools: ["Read", "Grep", "Glob"],
                disallowedTools: ["Bash", "Write", "Edit", "Agent", "AskUserQuestion"],
                maxTurns: 12,
                timeout: 300_000,
                model: evalsModel(),
                testName: "plan-design-review-no-ui",
                logDir: fx.logDir,
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                },
            });
            expect(result.exitReason).toBe("success");
            expect(result.output).toMatch(/no UI scope|not applicable/i);
            expect(readFileSync(join(fx.root, "PLAN.md"), "utf8")).toBe(before);
            expect(result.toolCalls.some((call) => ["Bash", "Write", "Edit"].includes(call.tool))).toBe(false);
            const stateFiles = filesUnder(join(fx.root, ".parax"));
            expect(stateFiles.some((file) => /designs|tasks-plan-design-review|reviews\.jsonl/.test(file))).toBe(false);
            expect(ledgerRecords(fx.root)).toEqual([]);
        } finally {
            fx.cleanup();
        }
    }, 360_000);

    test("post-publication recovery writes only missing task and ledger evidence", async () => {
        const fx = fixture(UI_PLAN, "parax-e2e-design-recovery-");
        try {
            const planPath = join(fx.root, "PLAN.md");
            const published = replaceApprovedMockups(
                readFileSync(planPath, "utf8"),
                "",
                "design-recovery-e2e",
            );
            writeFileSync(planPath, published);

            const result = await runSkill({
                prompt: `Automated standalone /plan-design-review recovery test. Read ${fx.skillPath} and recover the exact selected plan ${planPath} from durable facts. Skip only the preamble and locator because the plan path is frozen. The completed seven-pass text review has already been published with marker design-recovery-e2e, image generation was unavailable, no mockup was approved, and the standalone task artifact plus ledger row are missing. Follow the skill's documented post-publication recovery branch: validate the current plan, do not rerun design generation or rewrite/duplicate the design marker, emit only the missing design-review task artifact, write and read back only the missing standalone ledger evidence with visual_status unavailable, redraw the review report, run the final self-check, and stop. No human question or outside model is needed because no decision remains.`,
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 36,
                timeout: 540_000,
                model: evalsModel(),
                testName: "plan-design-review-post-publication-recovery",
                logDir: fx.logDir,
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                },
            });

            expect(result.exitReason).toBe("success");
            const plan = readFileSync(planPath, "utf8");
            expect(checkPlanArtifactShape(plan)).toEqual([]);
            expect(plan.match(/<!-- parax-design-review-run:/g)).toHaveLength(1);
            const design = extractDesignEvidence(plan);
            expect(design).toEqual({
                designReviewRunId: "design-recovery-e2e",
                approvedMockups: [],
            });
            expect(plan).not.toContain("## Approved Mockups");
            expect(plan).toContain("## PARAX REVIEW REPORT");

            const records = ledgerRecords(fx.root).filter((record) =>
                record["type"] === "plan-design-review"
            );
            expect(records).toHaveLength(1);
            expect(records[0]).toMatchObject({
                plan: "PLAN.md",
                visual_status: "unavailable",
                design_review_run_id: "design-recovery-e2e",
                approved_mockup_run_ids: [],
            });
            const stateFiles = filesUnder(join(fx.root, ".parax"));
            const taskFile = stateFiles.find((file) => /tasks-plan-design-review-.*\.jsonl$/.test(file));
            expect(taskFile).toBeDefined();
            const tasks = readFileSync(join(fx.root, ".parax", taskFile!), "utf8");
            expect(tasks).toContain('"kind":"phase-complete"');
            expect(stateFiles.some((file) => /approved\.json$|variant-[A-C]\./.test(file))).toBe(false);

            const bash = result.toolCalls
                .filter((call) => call.tool === "Bash")
                .map((call) => String(call.input["command"] ?? ""))
                .join("\n");
            expect(bash).toMatch(/parax-plan\.ts["']?\s+read-published\b/);
            expect(bash).toMatch(/parax-review-log\.ts["']?\s+write/);
            expect(bash).toMatch(/parax-review-log\.ts["']?\s+read/);
            expect(bash).not.toContain("parax-codex.ts imagegen");
            expect(bash).not.toContain("parax-design.ts board publish");
            expect(bash).not.toMatch(/api\.openai\.com|OPENAI_API_KEY|--model\b/);
        } finally {
            fx.cleanup();
        }
    }, 660_000);
});
