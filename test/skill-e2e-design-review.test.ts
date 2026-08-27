/**
 * @fileoverview 验证设计评审的页面审计、视觉证据和聚焦修复流程
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, symlinkSync, writeFileSync} from "node:fs";
import {join} from "node:path";

import {createDesignAudit, listFinalizedDesignAudits, readDesignAudit} from "../lib/design-audit.ts";
import {
    createDesignRun,
    importGeneratedImage,
    writeDesignApproval,
} from "../lib/design-artifact.ts";
import {readVisualComparisonArtifact} from "../lib/design-visual-comparison.ts";
import {addTodo, inspectTodos} from "../lib/todos-artifact.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {makeAgentSdkCaller, judgeArtifactQuality} from "./helpers/llm-judge.ts";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/**
 * 读取评审账本
 * @param root 夹具根目录
 * @returns 账本记录
 */
function ledger(root: string): Array<Record<string, unknown>> {
    const result = Bun.spawnSync(["bun", join(root, "bin/parax-review-log.ts"), "read"], {
        cwd: root,
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax")},
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return JSON.parse(result.stdout.toString().split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
}

/**
 * 在夹具仓库中执行 Git 命令
 * @param root 夹具根目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(root: string, ...args: string[]): string {
    const result = Bun.spawnSync(["git", ...args], {
        cwd: root,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return result.stdout.toString().trim();
}

/**
 * 生成夹具项目标识
 * @param root 夹具根目录
 * @returns 项目标识
 */
function projectSlug(root: string): string {
    const result = Bun.spawnSync(["bun", join(root, "bin/parax-slug.ts"), root], {
        cwd: root,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    const value = result.stdout.toString().trim();
    expect(value).not.toBe("");
    return value;
}

/**
 * 组装聚焦修复阶段的执行说明
 * @param root 夹具根目录
 * @returns 修复阶段说明
 */
function focusedFixStage(root: string): string {
    const skill = readFileSync(join(root, "skills/design-review/SKILL.md"), "utf8");
    const start = skill.indexOf("## Running-page Review Policy");
    const end = skill.indexOf("Write the final report inside the audit directory", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const section = readFileSync(
        join(root, "skills/design-review/sections/audit-and-fix.md"),
        "utf8",
    );
    return `${skill.slice(start, end)}\n${section}`;
}

/**
 * 查找真实浏览器可执行文件
 * @returns 浏览器路径
 */
function browserExecutable(): string {
    const configured = process.env["PARAX_TEST_BROWSER_EXECUTABLE"]?.trim();
    const executable = configured
        || Bun.which("google-chrome")
        || Bun.which("google-chrome-stable")
        || Bun.which("chromium")
        || Bun.which("chromium-browser");
    expect(executable).not.toBeNull();
    expect(executable).not.toBe("");
    return executable!;
}

describeE2E("Design Review", () => {
    test("running-page audit executes an exact approved-mockup comparison and publishes evidence", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "design-review",
            runtimePaths: ["assets", "bin", "lib", "VERSION", "package.json"],
            fixtures: {
                "README.md": "# Running-page review fixture\n",
                ".gitignore": "node_modules\n.parax/\n.bun/\n.cache/\n.config/\n.local/\n",
                "package.json": '{"name":"design-review-fixture","private":true}\n',
                ".parax/config.json": '{"question_tuning":"false","update_check":"false"}\n',
            },
            tmpPrefix: "parax-e2e-design-review-",
        });
        const project = projectSlug(fx.root);
        const executable = browserExecutable();
        const server = Bun.serve({
            port: 0,
            /**
             * 返回带交互故障的审核页面
             * @returns 页面响应
             */
            fetch() {
                return new Response([
                    "<!doctype html><meta name=\"viewport\" content=\"width=device-width\">",
                    "<title>Queue</title><style>body{font:16px Arial;margin:0}.card{width:calc(100% - 2rem);max-width:44rem;margin:2rem auto}button{min-height:44px}</style>",
                    "<main class=\"card\"><h1>Deployment queue</h1><p>Inspect the next deployment.</p>",
                    "<button id=\"inspect\">Inspect queue</button><p id=\"status\" aria-live=\"polite\"></p></main>",
                    "<script>document.getElementById('inspect').addEventListener('click',()=>{console.error('QUEUE_INSPECTION_FAILED');throw new Error('QUEUE_INSPECTION_FAILED')})</script>",
                ].join(""), {headers: {"content-type": "text/html"}});
            },
        });
        try {
            symlinkSync(join(ROOT, "node_modules"), join(fx.root, "node_modules"), "dir");
            const url = `http://127.0.0.1:${server.port}/`;
            const browserEnv = {
                ...process.env,
                HOME: fx.root,
                PARAX_STATE_ROOT: join(fx.root, ".parax"),
                SLUG: project,
                PARAX_PROJECT_SLUG: project,
            };
            /**
             * 执行浏览器 CLI
             * @param args CLI 参数
             * @returns 异步命令结果
             */
            const runBrowser = async (...args: string[]) => {
                const child = Bun.spawn([
                    "bun", join(fx.root, "bin/parax-browser.ts"), ...args,
                ], {
                    cwd: fx.root,
                    env: browserEnv,
                    stdout: "pipe",
                    stderr: "pipe",
                });
                const stdout = new Response(child.stdout).text();
                const stderr = new Response(child.stderr).text();
                return {
                    exitCode: await child.exited,
                    stdout: await stdout,
                    stderr: await stderr,
                };
            };
            for (const args of [
                ["restart", "--executable-path", executable],
                ["open", url],
                ["viewport", "375", "900"],
            ]) {
                const command = await runBrowser(...args);
                expect(command.exitCode, command.stderr).toBe(0);
            }
            const targetSource = join(fx.root, ".parax/approved-queue.png");
            const screenshot = await runBrowser("screenshot", targetSource);
            expect(screenshot.exitCode, screenshot.stderr).toBe(0);
            const stopped = await runBrowser("stop", "--force");
            expect(stopped.exitCode, stopped.stderr).toBe(0);

            const planName = "PLAN.md";
            const approvedRunId = "approved-queue";
            const created = createDesignRun({
                stateRoot: join(fx.root, ".parax"),
                slug: project,
                screen: "Deployment queue",
                branch: "main",
                plan: planName,
                runId: approvedRunId,
                now: new Date("2026-08-25T10:00:00.000Z"),
            });
            const variant = importGeneratedImage({
                runDir: created.runDir,
                label: "A",
                savedPath: targetSource,
                inspection: {status: "pass", issues: ""},
            });
            writeDesignApproval(created.runDir, {
                runId: approvedRunId,
                revision: 1,
                screen: "Deployment queue",
                imagePath: variant.path,
                direction: "Compact deployment queue",
                branch: "main",
                plan: planName,
                approvedAt: "2026-08-25T10:01:00.000Z",
            });
            const planPath = join(fx.root, planName);
            writeFileSync(planPath, `# Plan

<!-- parax-design-review-run: queue-design-review -->

## Problem Statement

Verify the deployment queue against its approved state.

## Approved Mockups

| Screen/Section | Mockup Path | Run ID | Direction | Notes |
|----------------|-------------|--------|-----------|-------|
| Deployment queue | ${variant.path} | ${approvedRunId} | Compact deployment queue | Approved |

## PARAX CASE REPORT

### S1: Deployment queue ready
<!-- parax-visual-target: ${approvedRunId} -->
Given the user opens the deployment queue
When the page finishes loading
Then the deployment queue heading and Inspect queue action are visible
`);
            git(fx.root, "add", planName);
            git(fx.root, "commit", "-m", "add approved queue plan");
            expect(git(fx.root, "status", "--porcelain")).toBe("");

            const beforeReadme = readFileSync(join(fx.root, "README.md"), "utf8");
            const result = await runSkill({
                prompt: `Automated /design-review exact visual-target test. Read ${fx.skillPath} and all three required section files in full. Skip only the generic preamble. Use the exact Plan ${planPath}, CASE scenario S1, and approved mockup run ${approvedRunId}; do not select by screen name, path similarity, or modification time. Before browser work, run bun ${join(fx.root, "bin/parax-browser.ts")} restart --executable-path ${executable}. Audit the exact running page ${url} in Quick report-only mode. Use the production persistent browser, execute the CASE state at viewport 375x900, create and finalize visual-comparisons.json through parax-visual-compare, and treat only executable exit 0 as PASS. Also exercise the Inspect queue button, inspect Console and network output, capture and register responsive audit evidence at 375, 768, 1024, and 1440, and report the planted QUEUE_INSPECTION_FAILED interaction failure without changing the visual PASS. Do not edit repository source, propose DESIGN.md, or write TODOS.md. Finalize one Plan-bound audit report through the artifact CLI, write exactly one design-review ledger row with the exact Plan, visual status, audit, and report identity, read the comparison/audit/ledger/dashboard evidence back, stop the browser daemon, report exact paths, and stop. No human decision remains.`,
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Write", "Bash"],
                availableTools: ["Read", "Write", "Bash"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 56,
                timeout: 720_000,
                model: evalsModel(),
                testName: "design-review-approved-mockup-comparison",
                logDir: fx.logDir,
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    SLUG: project, PARAX_PROJECT_SLUG: project,
                    PARAX_TEST_BROWSER_EXECUTABLE: process.env.PARAX_TEST_BROWSER_EXECUTABLE ?? "",
                },
            });

            expect(result.exitReason).toBe("success");
            expect(missingRequiredReads(
                result,
                CARVE_GUARDS["design-review"]!.requiredReads,
            )).toEqual([]);
            const audits = listFinalizedDesignAudits(join(fx.root, ".parax"), project);
            expect(audits).toHaveLength(1);
            expect(audits[0]!.audit).toMatchObject({
                status: "finalized",
                compared: {mockupRunId: approvedRunId},
                screenshots: expect.arrayContaining([
                    expect.objectContaining({width: 375}),
                    expect.objectContaining({width: 768}),
                    expect.objectContaining({width: 1024}),
                    expect.objectContaining({width: 1440}),
                ]),
            });
            const comparison = readVisualComparisonArtifact(audits[0]!.auditDir);
            expect(comparison).toMatchObject({
                owner: {type: "design-review", id: audits[0]!.audit.auditId},
                status: "finalized",
                overall: "PASS",
                requirements: [{scenarioId: "S1", runId: approvedRunId, width: 375, height: 900}],
                results: [{
                    scenarioId: "S1",
                    runId: approvedRunId,
                    status: "PASS",
                    comparator: "sha256",
                }],
            });
            const comparisonCommands = result.toolCalls
                .filter((call) => call.tool === "Bash")
                .map((call) => String(call.input.command ?? ""))
                .join("\n");
            for (const command of ["init", "compare", "finalize"]) {
                expect(comparisonCommands).toContain(`parax-visual-compare.ts ${command}`);
            }
            const report = readFileSync(audits[0]!.audit.reportPath!, "utf8");
            expect(report).toContain("QUEUE_INSPECTION_FAILED");
            const reportJudge = await makeAgentSdkCaller({
                runtimeRoot: fx.root,
                workingDirectory: fx.root,
                model: evalsModel(),
            });
            const reportQuality = await judgeArtifactQuality({
                artifactKind: "running-page Design audit report",
                intendedContract: "The report must identify PLAN.md, CASE scenario S1, approved run approved-queue, the 375x900 target and implementation images, and executable visual PASS evidence; identify the exact page and report-only mode; distinguish observed evidence from inference; name all four responsive widths; describe the exercised Inspect queue interaction and QUEUE_INSPECTION_FAILED Console evidence; state concrete user impact and confidence; avoid claiming source fixes; and include exact artifact paths or identities.",
                artifact: report,
            }, reportJudge);
            expect(reportQuality, reportQuality.reasoning).toMatchObject({passed: true, calledModel: true});
            expect(reportQuality.score, reportQuality.issues.join("\n")).toBeGreaterThanOrEqual(4);
            const records = ledger(fx.root).filter((record) => record.type === "design-review");
            expect(records).toHaveLength(1);
            expect(records[0]).toMatchObject({
                plan: planName,
                audit_id: audits[0]!.audit.auditId,
                report_path: audits[0]!.audit.reportPath,
                status: "issues_found",
                visual_status: "PASS",
            });
            expect(readFileSync(join(fx.root, "README.md"), "utf8")).toBe(beforeReadme);
            expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
        } finally {
            Bun.spawnSync(["bun", join(fx.root, "bin/parax-browser.ts"), "stop", "--force"], {
                cwd: fx.root,
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), SLUG: project, PARAX_PROJECT_SLUG: project},
                stdout: "ignore",
                stderr: "ignore",
            });
            server.stop(true);
            fx.cleanup();
        }
    }, 780_000);

    test("focused fix stage proves before and after, commits one issue, and annotates its exact backlog item", async () => {
        const brokenPage = [
            "<!doctype html><meta name=\"viewport\" content=\"width=device-width\">",
            "<title>Queue</title><style>body{font:16px Arial;margin:0}.card{width:calc(100% - 2rem);max-width:44rem;margin:2rem auto}button{min-height:44px}</style>",
            "<main class=\"card\"><h1>Deployment queue</h1><p>Inspect the next deployment.</p>",
            "<button id=\"inspect\">Inspect queue</button><p id=\"status\" aria-live=\"polite\"></p></main>",
            "<script>document.getElementById('inspect').addEventListener('click',()=>{console.error('QUEUE_INSPECTION_FAILED');throw new Error('QUEUE_INSPECTION_FAILED')})</script>",
        ].join("");
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "design-review",
            runtimePaths: ["assets", "bin", "lib", "VERSION", "package.json", "docs"],
            fixtures: {
                "public/index.html": brokenPage,
                ".gitignore": "node_modules\n.parax/\n.bun/\n.cache/\n.config/\n.local/\n",
                "test/.gitkeep": "",
                "package.json": '{"name":"design-review-fix-fixture","private":true}\n',
                ".parax/config.json": '{"question_tuning":"false","update_check":"false"}\n',
            },
            tmpPrefix: "parax-e2e-design-review-fix-",
        });
        const project = projectSlug(fx.root);
        const fixStagePath = join(fx.root, ".parax/design-review-fix-stage.md");
        writeFileSync(fixStagePath, focusedFixStage(fx.root));
        const executable = browserExecutable();
        const backlogItem = addTodo(join(fx.root, "TODOS.md"), {
            component: "Design",
            title: "Repair queue inspection interaction",
            what: "Make Inspect queue report Queue ready without a browser error.",
            why: "Operators cannot inspect the next deployment.",
            context: "Confirmed running-page failure in public/index.html.",
            effort: "S",
            priority: "P1",
            sourceKey: "design-review:queue-inspection",
        });
        const server = Bun.serve({
            port: 0,
            /**
             * 返回当前夹具页面
             * @returns 页面响应
             */
            fetch() {
                return new Response(readFileSync(join(fx.root, "public/index.html"), "utf8"), {
                    headers: {"content-type": "text/html"},
                });
            },
        });
        try {
            symlinkSync(join(ROOT, "node_modules"), join(fx.root, "node_modules"), "dir");
            const url = `http://127.0.0.1:${server.port}/`;
            const {auditDir} = createDesignAudit({
                stateRoot: join(fx.root, ".parax"),
                slug: project,
                auditId: "queue-inspection-fix",
                targetUrl: url,
                compared: {},
                now: new Date("2026-08-24T10:00:00.000Z"),
            });
            git(fx.root, "add", "TODOS.md");
            git(fx.root, "commit", "-m", "seed design backlog");
            expect(git(fx.root, "check-ignore", "node_modules")).toBe("node_modules");
            expect(git(fx.root, "status", "--porcelain")).toBe("");
            const result = await runSkill({
                prompt: [
                    `Automated Design Review fix-stage test. Read ${fixStagePath} in full and execute only that focused production stage.`,
                    `The exact running page is ${url}. The already-open audit is ${auditDir}.`,
                    `Before browser work, run bun ${join(fx.root, "bin/parax-browser.ts")} restart --executable-path ${executable}.`,
                    "Do not read runtime bin or lib source and do not run browser help commands; the focused stage and this prompt contain every command needed.",
                    "Use snapshot, click @e1, press Tab, and press Enter for interaction proof. console --clear returns the old entries while clearing the buffer for the next read, so call it once and never retry with positional arguments.",
                    `Exercise Inspect queue, confirm QUEUE_INSPECTION_FAILED, then capture before evidence into ${join(auditDir, "before")} with responsive widths 375,768,1024,1440. The command returns exact PNG paths and every image is 900 pixels high; register those paths directly without identify or file probes.`,
                    `Fix only ${join(fx.root, "public/index.html")} so the action writes Queue ready without Console errors.`,
                    `Add one focused Bun regression test under ${join(fx.root, "test")}; prove it fails before the source fix and passes after it, then run the owning suite.`,
                    `Reload the same page, verify pointer and keyboard activation, inspect new Console/network output, then capture after evidence into ${join(auditDir, "after")} at the same four widths and register the returned 900-pixel-high PNG paths directly.`,
                    "Remain on main. Commit only the source fix and regression test as one issue commit; never commit audit state.",
                    `Annotate only existing backlog marker ${backlogItem.id} as fixed-pending-ship through parax-todos.`,
                    "Do not finalize the audit, write a report, write a review ledger row, inspect the dashboard, or propose DESIGN.md. Stop the browser and finish immediately after reading back the exact backlog annotation and commit.",
                ].join(" "),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Write", "Edit", "Bash"],
                availableTools: ["Read", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 64,
                timeout: 600_000,
                model: evalsModel(),
                testName: "design-review-running-page-fix-stage",
                logDir: fx.logDir,
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    SLUG: project, PARAX_PROJECT_SLUG: project,
                },
            });

            expect(result.exitReason, result.output).toBe("success");
            expect(result.toolCalls.some((call) =>
                call.tool === "Read" && call.input.file_path === fixStagePath
            )).toBe(true);
            const source = readFileSync(join(fx.root, "public/index.html"), "utf8");
            expect(source).not.toContain("QUEUE_INSPECTION_FAILED");
            expect(source).toContain("Queue ready");
            const testFiles = [...new Bun.Glob("test/**/*.test.ts").scanSync({cwd: fx.root})];
            expect(testFiles.length).toBeGreaterThan(0);
            const regression = Bun.spawnSync(["bun", "test", ...testFiles], {
                cwd: fx.root, stdout: "pipe", stderr: "pipe",
            });
            expect(regression.exitCode, `${regression.stdout.toString()}\n${regression.stderr.toString()}`).toBe(0);

            const audit = readDesignAudit(auditDir);
            expect(audit.status).toBe("open");
            expect(audit.screenshots.map((shot) => `${shot.phase}:${shot.width}`).sort()).toEqual([
                "after:1024", "after:1440", "after:375", "after:768",
                "before:1024", "before:1440", "before:375", "before:768",
            ]);
            expect(listFinalizedDesignAudits(join(fx.root, ".parax"), project)).toEqual([]);

            const backlog = readFileSync(join(fx.root, "TODOS.md"), "utf8");
            expect(inspectTodos(join(fx.root, "TODOS.md"))).toMatchObject({status: "canonical"});
            expect(backlog).toContain(backlogItem.id);
            expect(backlog).toContain("**Fixed:** design-review on main (2026-08-24)");
            expect(ledger(fx.root).filter((record) => record.type === "design-review")).toEqual([]);
            expect(git(fx.root, "branch", "--show-current")).toBe("main");
            const commitFiles = Bun.spawnSync(["git", "show", "--pretty=", "--name-only", "HEAD"], {
                cwd: fx.root, stdout: "pipe", stderr: "pipe",
            }).stdout.toString().trim().split("\n").filter(Boolean).sort();
            expect(commitFiles).toContain("public/index.html");
            expect(commitFiles.some((path) => path.startsWith("test/") && path.endsWith(".test.ts"))).toBe(true);
            expect(commitFiles).not.toContain("TODOS.md");
            const commands = result.toolCalls.filter((call) => call.tool === "Bash")
                .map((call) => String(call.input.command ?? "")).join("\n");
            expect(commands).not.toMatch(/audit\s+finalize|parax-review-log\.ts/);
        } finally {
            Bun.spawnSync(["bun", join(fx.root, "bin/parax-browser.ts"), "stop", "--force"], {
                cwd: fx.root,
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), SLUG: project, PARAX_PROJECT_SLUG: project},
                stdout: "ignore",
                stderr: "ignore",
            });
            server.stop(true);
            fx.cleanup();
        }
    }, 660_000);
});
