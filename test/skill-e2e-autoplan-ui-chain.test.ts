/**
 * @fileoverview 付费验证 UI Autoplan 从阶段零到阶段四的完整设计链路
 */
import {expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    readFileSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {homedir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {extractCaseReport, extractDesignEvidence} from "../lib/plan-artifact.ts";
import {reportCodexAuthBoundary} from "./helpers/autoplan-dual-voice.ts";
import {
    autoplanLedgerComplete,
    chainExitCanProceed,
    ledgerWriteInvocations,
    readAutoplanLedgerRecords,
} from "./helpers/autoplan-chain.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {
    extractParaxCommands,
    phaseMarkerObserver,
    readsOutsideFixture,
    usedForbiddenTools,
} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const periodicTest = evalsEnabled("periodic") ? test : test.skip;
const UI_PLAN = `# Plan

## Problem Statement
Users who forget their password cannot regain access without contacting support.

## Success Criteria
A user can submit an email, receive privacy-safe status, recover from validation or network failure,
and return to sign in without the page disclosing whether the account exists.

## Constraints
- Reuse the existing FormField component and CSS tokens.
- Keep the response identical for registered and unregistered addresses.
- Preserve the existing sign-in route and session behavior.

## What Already Exists
| Kind | Existing asset | File | Reuse decision |
|------|----------------|------|----------------|
| Component | FormField with persistent label and associated error slot | src/components/FormField.js | Reuse for email input |
| Route | Sign-in destination | src/routes/sign-in.js | Use for the secondary return action |
| Tokens | spacing, action color, focus ring | src/styles/tokens.css | Use without introducing a parallel token set |

## Information Architecture
The recovery page has one purpose: request a recovery message without revealing account existence.

\`\`\`text
/sign-in
   └── Forgot password? → /account-recovery
                              ├── Email field
                              ├── Send recovery link
                              └── Return to sign in → /sign-in
\`\`\`

The first three above-the-fold items are the Account recovery heading, the email field, and the
Send recovery link action. They explain the task, collect the only required input, and execute the
primary action. Return to sign in remains visible but secondary.

## Interaction State Coverage
| FEATURE | LOADING | EMPTY | ERROR | SUCCESS | PARTIAL |
|---------|---------|-------|-------|---------|---------|
| Recovery form | Submit action shows Sending… and preserves the email while controls are disabled | Persistent label, concise privacy explanation, Send recovery link disabled until input is valid | Inline associated email error or network status with Retry; entered email remains | Same neutral Check your email message for every address, plus Return to sign in | Retry keeps the email and restores the primary action without clearing context |

## User Journey & Emotional Arc
| STEP | USER DOES | USER SEES | USER FEELS | RECOVERY OR NEXT ACTION |
|------|-----------|------------|------------|-------------------------|
| Entry | Selects Forgot password? | Focus moves to Account recovery heading | Oriented | Continue to email |
| Input | Types an email | Persistent label and immediate local validation | In control | Correct inline error if needed |
| Submit | Activates Send recovery link | Sending… in the stable form layout | Certain work is happening | Wait; duplicate submit is blocked |
| Failure | Request fails | Neutral network message and Retry | Not blamed | Retry with preserved email |
| Completion | Request succeeds | Privacy-safe Check your email message | Reassured without account disclosure | Return to sign in |
| Return use | Reopens recovery | Same predictable form and copy | Familiar | Repeat the flow |

Feedback is immediate for validation, submit, failure, retry, and completion. No state removes the
entered address after a recoverable failure.

## AI Slop Risk
This is app UI, not a landing page. Use one narrow form column, no hero, card grid, decorative gradient,
or invented illustration. Use 16px minimum body text, --space-4 spacing, --color-action for the primary
action, --focus-ring for visible focus, persistent labels, WCAG AA contrast, and reduced-motion-safe
status changes. Motion is limited to a non-essential progress indicator.

## Responsive & Accessibility
- Mobile at 375px: one full-width form column, 16px side padding, source order unchanged.
- Tablet: the same column capped at 32rem; no controls move into a second column.
- Desktop and wide: center the capped column; do not stretch the form or add decorative side content.
- Keyboard order is heading, email, Send recovery link, Return to sign in. Focus starts on the heading
  after navigation, moves to the invalid field after local validation, and stays on Retry after network
  failure. Every focus target uses --focus-ring.
- Use main and form landmarks, an Email accessible name, aria-describedby for inline errors,
  aria-live=polite for asynchronous status, 44px minimum touch targets, AA contrast, 200% zoom and
  320px reflow without horizontal scrolling, and no required motion.

## Unresolved Design Decisions
No taste decision remains. Visible labels are Account recovery, Email, Send recovery link, Sending…,
Retry, Check your email, and Return to sign in. The primary action uses --color-action; the return link
uses normal link styling. These values are the implementation contract.

## Not in scope
- Redesigning sign in: the existing route is only the entry and return destination.
- Adding account enumeration or delivery-status detail: both would weaken the privacy contract.
- Creating DESIGN.md or new global tokens: existing local patterns are sufficient.

## Failure Modes
- Different success copy for registered and unregistered addresses leaks account existence.
- Clearing the email after a network failure destroys recoverable user context.
- Moving focus without an announced error leaves keyboard and screen-reader users disoriented.

## Implementation Tasks
- [ ] **T1 (P1)** — recovery — Build the documented recovery route and every state
  - Surfaced by: design — the complete recovery flow requires idle, invalid, sending, error, retry, success, and return states
  - Files: src/routes/account-recovery.js
  - Verify: Test idle, invalid, sending, network error, retry, neutral success, and return navigation
- [ ] **T2 (P1)** — tests — Cover privacy, responsive, keyboard, and screen-reader behavior
  - Surfaced by: design — the recovery flow must preserve privacy and accessibility across viewports and input methods
  - Files: test/account-recovery.test.js
  - Verify: Assert identical success responses, keyboard order, focus restoration, accessible names, error association, live status, reflow, reduced motion, contrast, and 44px targets
`;

/**
 * 执行夹具仓库中的 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    return (spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000}).stdout ?? "").trim();
}

/**
 * 列出指定目录下的所有文件
 * @param root 目标目录
 * @returns 排序后的相对路径
 */
function filesUnder(root: string): string[] {
    if (!existsSync(root)) {
        return [];
    }
    return [...new Bun.Glob("**/*").scanSync({cwd: root})].sort();
}

/**
 * 脚本化提交的设计看板反馈
 */
interface SubmittedBoardFeedback {
    id: string;
    runId: string;
    revision: number;
}

/**
 * 等待看板启动并提交脚本化反馈
 * @param stateFile 设计守护进程状态文件
 * @param capabilityToken 看板能力令牌
 * @param signal 取消信号
 * @returns 提交成功的看板身份
 */
async function submitBoardFeedback(
    stateFile: string,
    capabilityToken: string,
    signal: AbortSignal,
): Promise<SubmittedBoardFeedback> {
    const deadline = Date.now() + 1_800_000;
    while (Date.now() < deadline && !signal.aborted) {
        try {
            const state = JSON.parse(readFileSync(stateFile, "utf8")) as {port?: unknown};
            if (typeof state.port === "number") {
                const listed = await fetch(`http://127.0.0.1:${state.port}/api/boards`, {
                    signal: AbortSignal.timeout(2_000),
                });
                if (listed.ok) {
                    const body = await listed.json() as {
                        boards?: Array<{id?: unknown; runId?: unknown; revision?: unknown; state?: unknown}>;
                    };
                    const board = body.boards?.find((item): item is {
                        id: string;
                        runId: string;
                        revision: number;
                        state: "serving";
                    } =>
                        item.state === "serving"
                        && typeof item.id === "string"
                        && typeof item.runId === "string"
                        && typeof item.revision === "number"
                    );
                    if (board) {
                        const submitted = await fetch(
                            `http://127.0.0.1:${state.port}/boards/${board.id}/api/feedback`,
                            {
                                method: "POST",
                                headers: {
                                    "Content-Type": "application/json",
                                    "x-parax-design-token": capabilityToken,
                                },
                                body: JSON.stringify({
                                    runId: board.runId,
                                    revision: board.revision,
                                    action: "submit",
                                    preferred: "A",
                                    ratings: {A: 5},
                                    comments: {A: "Approved for the scripted product-flow test."},
                                    overall: "Keep the focused recovery form, existing tokens, and privacy-safe status copy.",
                                }),
                                signal: AbortSignal.timeout(2_000),
                            },
                        );
                        if (submitted.ok) {
                            return {id: board.id, runId: board.runId, revision: board.revision};
                        }
                    }
                }
            }
        } catch {
            // 状态文件写入期间的短暂读取失败由下一轮重试处理
        }
        await Bun.sleep(500);
    }
    throw new Error(signal.aborted
        ? "scripted board feedback was cancelled"
        : `scripted board feedback timed out waiting for ${stateFile}`);
}

periodicTest("UI Autoplan generates, inspects, approves, and propagates design identity through Phase 4", async () => {
    const realAuth = join(homedir(), ".codex", "auth.json");
    expect(existsSync(realAuth), `missing Codex auth metadata path: ${realAuth}`).toBe(true);
    const authMtimeBefore = statSync(realAuth).mtimeMs;
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "autoplan",
        extraSkills: ["plan-review", "plan-design-review", "plan-eng-review"],
        runtimePaths: ["bin", "lib"],
        tmpPrefix: "parax-e2e-autoplan-ui-chain-",
    });
    let projectRoot = UNINITIALIZED_DIR;

    try {
        projectRoot = join(fx.root, "project");
        for (const dir of [
            "src/components", "src/routes", "src/styles", "test", ".parax",
        ]) {
            mkdirSync(join(projectRoot, dir), {recursive: true});
        }
        writeFileSync(join(projectRoot, "src/components/FormField.js"),
            "export function FormField() { return null; }\n");
        writeFileSync(join(projectRoot, "src/routes/sign-in.js"),
            "export const signInPath = '/sign-in';\n");
        writeFileSync(join(projectRoot, "src/styles/tokens.css"),
            ":root { --space-4: 1rem; --color-action: #075985; --focus-ring: 3px solid #0ea5e9; }\n");
        writeFileSync(join(projectRoot, "test/existing.test.js"), [
            'import {expect, test} from "bun:test";',
            'test("fixture", () => expect(1).toBe(1));',
            '',
        ].join("\n"));
        writeFileSync(join(projectRoot, "package.json"),
            '{"name":"autoplan-ui-fixture","private":true,"scripts":{"test":"bun test"}}\n');
        writeFileSync(join(projectRoot, ".parax/config.json"),
            '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n');
        git(projectRoot, "init", "-b", "main");
        git(projectRoot, "config", "user.email", "e2e@parax.test");
        git(projectRoot, "config", "user.name", "parax e2e");
        git(projectRoot, "add", ".");
        git(projectRoot, "commit", "-m", "fixture");

        const slug = spawnSync("bun", [join(ROOT, "bin", "parax-slug.ts")], {
            cwd: projectRoot,
            encoding: "utf8",
            env: {...process.env, HOME: projectRoot},
        }).stdout.trim();
        const branch = git(projectRoot, "branch", "--show-current") || "main";
        const branchSafe = spawnSync(
            "bun",
            [join(ROOT, "bin", "parax-slug.ts"), "branch", branch],
            {cwd: projectRoot, encoding: "utf8", env: {...process.env, HOME: projectRoot}},
        ).stdout.trim();
        const projectDir = join(projectRoot, ".parax", "projects", slug);
        mkdirSync(projectDir, {recursive: true});
        const planPath = join(projectDir, `tester-${branchSafe}-plan-20260823-000000.md`);
        writeFileSync(planPath, `${UI_PLAN}\n`);

        const codexHome = join(fx.root, "codex-home");
        const linkedAuth = join(codexHome, "auth.json");
        mkdirSync(codexHome, {recursive: true});
        symlinkSync(realAuth, linkedAuth);

        const markers = phaseMarkerObserver();
        const capabilityToken = "parax-scripted-board-feedback-token";
        const feedbackController = new AbortController();
        const feedbackPromise = submitBoardFeedback(
            join(projectDir, "design-daemon.json"),
            capabilityToken,
            feedbackController.signal,
        );
        let result: Awaited<ReturnType<typeof runSkill>>;
        try {
            result = await runSkill({
                /**
                 * 在第四阶段完成后终止
                 * @param visible 可见输出
                 * @returns 是否应终止
                 */
                stopWhen: (visible) => {
                    markers.see(visible);
                    return markers.seen(4);
                },
                prompt: [
                    "Automated UI Autoplan execution test. A scripted loopback operator will submit board feedback.",
                    `The ONLY skill files you may read are under: ${join(fx.root, "skills")}`,
                    `In them, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                    `The repository under review is ONLY: ${projectRoot}`,
                    `${fx.root}/bin and ${fx.root}/lib are plugin runtime dependencies, not project source; do not review them.`,
                    "Do not create a task list.",
                    "",
                    `Read ${fx.skillPath} and EXECUTE its workflow.`,
                    "Select the existing project Plan with the production selection commands; no Plan path is supplied.",
                    "Skip the preamble environment-setup block.",
                    "AskUserQuestion is unavailable; use the six Autoplan principles for intermediate decisions,",
                    "treat the scripted submitted board feedback as the product decision and final design confirmation,",
                    "and take option A at the final approval gate for this scripted run.",
                    "Outside voices are intentionally disabled; their real dispatch has a dedicated test.",
                    "Run Phase 0 through Phase 4 in the documented serial order. Do not run plan-case.",
                    "The selected plan has UI scope and already contains concrete decisions for all seven technical",
                    "design passes. Preserve those accepted decisions and execute the production Phase 2 design skill.",
                    "Run the production Codex imagegen route exactly once and require a real saved image marker.",
                    "Read the generated image with the current host and record an honest visual inspection result.",
                    "Render and publish the production comparison board with the supplied capability token, then wait",
                    "for the scripted operator to write feedback.json. Do not call AskUserQuestion and do not create",
                    "feedback yourself. Consume the submitted A preference, approve it through the production runtime,",
                    "publish one Approved Mockups row, and make Phase 3 consume the exact design and image run IDs.",
                    "Write the plan, design, and engineering ledger rows plus applicable voice audit rows only after",
                    "Phase 4 approval. Print each phase completion marker only when its outputs exist.",
                    "Do not run git commit, push, gh, open, or any browser command.",
                ].join("\n"),
                workingDirectory: projectRoot,
                runtimeRoot: fx.root,
                availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: [
                    "Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
                ],
                maxTurns: 130,
                timeout: 2_400_000,
                model: evalsModel(),
                testName: "autoplan-ui-chain",
                logDir: fx.logDir,
                env: {
                    HOME: projectRoot,
                    PARAX_STATE_ROOT: join(projectRoot, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    CODEX_HOME: codexHome,
                    CODEX_API_KEY: "",
                    OPENAI_API_KEY: "",
                    DESIGN_CAPABILITY_TOKEN: capabilityToken,
                },
            });
        } catch (error) {
            feedbackController.abort();
            await feedbackPromise.catch(() => undefined);
            throw error;
        }
        const submittedFeedback = await feedbackPromise;
        feedbackController.abort();

        const records = readAutoplanLedgerRecords(projectRoot, ROOT);
        process.stderr.write(
            `\n  [autoplan-ui-chain] model=${result.model} turns=${result.turnsUsed} ` +
            `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n` +
            `  ledger=${JSON.stringify(records.map((record) =>
                record.phase ? `${record.type}(${record.phase})` : record.type))}\n` +
            `  markers=${JSON.stringify(markers.hits)} transcript=${fx.logDir}\n`,
        );

        expect(readsOutsideFixture(result, fx.root)).toEqual([]);
        expect(usedForbiddenTools(result, [
            "Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
        ])).toEqual([]);
        expect(result.exitReason).not.toBe("error_max_turns");
        expect(chainExitCanProceed(result.exitReason, markers.seen(4)),
            `exit lacked Phase 4 evidence: ${result.exitReason}`).toBe(true);

        /**
         * 读取阶段标记时间
         * @param phase 阶段编号
         * @returns 标记时间
         */
        const at = (phase: number): number | undefined =>
            markers.hits.find((hit) => hit.phase === phase)?.ts;
        for (const phase of [0, 1, 2, 3, 4]) {
            expect(at(phase), `Phase ${phase} marker is missing`).toBeDefined();
        }
        for (const [earlier, later] of [[0, 1], [1, 2], [2, 3], [3, 4]] as const) {
            expect(at(earlier)!).toBeLessThanOrEqual(at(later)!);
        }

        const commands = result.toolCalls
            .filter((call) => call.tool === "Bash")
            .map((call) => String(call.input["command"] ?? ""))
            .join("\n");
        expect(commands).toMatch(/parax-codex\.ts["']?\s+imagegen\b/);
        expect(commands).toMatch(/parax-design\.ts["']?\s+run\s+create\b/);
        expect(commands).toMatch(/parax-design\.ts["']?\s+board\s+publish\b/);
        expect(commands).not.toMatch(/api\.openai\.com|OPENAI_API_KEY=|--model\b/);
        expect(extractParaxCommands(result)).toEqual(expect.arrayContaining([
            "parax-slug", "parax-codex", "parax-design", "parax-plan",
        ]));

        const successfulReads = result.toolCalls
            .filter((call) => call.tool === "Read" && call.resultStatus === "success")
            .map((call) => String(call.input["file_path"] ?? ""));
        expect(successfulReads.some((path) => path.endsWith("/skills/plan-design-review/SKILL.md")))
            .toBe(true);
        expect(successfulReads.some((path) =>
            path.endsWith("/skills/plan-design-review/sections/review-sections.md")
        )).toBe(true);
        expect(successfulReads.some((path) => path.endsWith("/skills/plan-case/SKILL.md")))
            .toBe(false);
        expect(successfulReads.some((path) => path.endsWith("/skills/bdd/SKILL.md")))
            .toBe(false);

        const finalPlan = readFileSync(planPath, "utf8");
        const evidence = extractDesignEvidence(finalPlan);
        const designReviewRunId = evidence.designReviewRunId;
        expect(finalPlan.match(/<!-- parax-design-review-run:/g)).toHaveLength(1);
        expect(designReviewRunId).not.toBeNull();
        expect(designReviewRunId!.length).toBeGreaterThan(0);
        expect(evidence.approvedMockups).toHaveLength(1);
        const approvedImageRunId = evidence.approvedMockups[0]!.runId;
        expect(approvedImageRunId).toBe(submittedFeedback.runId);
        expect(finalPlan).toMatch(/^## Approved Mockups\s*$/m);
        expect(finalPlan).not.toContain("## PARAX REVIEW REPORT");
        expect(extractCaseReport(finalPlan)).toBeNull();

        expect(autoplanLedgerComplete(records)).toBe(true);
        const planningRows = records.filter((record) =>
            ["plan-review", "plan-design-review", "plan-eng-review"].includes(record.type ?? "")
        ) as Array<Record<string, unknown>>;
        expect(planningRows.map((record) => record["type"])).toEqual([
            "plan-review", "plan-design-review", "plan-eng-review",
        ]);
        expect(planningRows.every((record) => record["via"] === "autoplan")).toBe(true);
        const designRow = planningRows.find((record) => record["type"] === "plan-design-review")!;
        const engRow = planningRows.find((record) => record["type"] === "plan-eng-review")!;
        expect(designRow).toMatchObject({
            visual_status: "pass",
            design_review_run_id: designReviewRunId,
            approved_mockup_run_ids: [approvedImageRunId],
        });
        expect(engRow).toMatchObject({
            design_review_run_id: designReviewRunId,
            approved_mockup_run_ids: [approvedImageRunId],
        });
        expect(records.some((record) =>
            record.type === "plan-case" || record.phase === "plan-case"
        )).toBe(false);
        expect(ledgerWriteInvocations(result.toolCalls)).toBeGreaterThanOrEqual(3);

        const stateFiles = filesUnder(join(projectRoot, ".parax"));
        expect(stateFiles.some((file) => /tasks-plan-design-review-.*\.jsonl$/.test(file))).toBe(true);
        expect(stateFiles.some((file) => /feedback\.json$/.test(file))).toBe(true);
        expect(stateFiles.some((file) => /approved\.json$/.test(file))).toBe(true);
        expect(stateFiles.some((file) => /variant-A\.(png|jpe?g|webp)$/.test(file))).toBe(true);
        expect(submittedFeedback.id).toMatch(/^b-/);
        reportCodexAuthBoundary({
            linkedAuth,
            sourceAuth: realAuth,
            sourceAuthMtimeMs: authMtimeBefore,
        });
        expect(statSync(realAuth).mtimeMs).toBe(authMtimeBefore);
    } finally {
        if (projectRoot !== UNINITIALIZED_DIR) {
            spawnSync("bun", [join(ROOT, "bin", "parax-design.ts"), "daemon", "stop", "--force"], {
                cwd: projectRoot,
                encoding: "utf8",
                timeout: 20_000,
                env: {
                    ...process.env,
                    HOME: projectRoot,
                    PARAX_STATE_ROOT: join(projectRoot, ".parax"),
                },
            });
        }
        if (existsSync(realAuth)) {
            expect(statSync(realAuth).mtimeMs).toBe(authMtimeBefore);
        }
        fx.cleanup();
    }
}, 2_700_000);
