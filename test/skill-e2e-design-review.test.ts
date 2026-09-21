/**
 * @fileoverview 验证设计评审的聚焦修复阶段
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, symlinkSync, writeFileSync} from "node:fs";
import {join} from "node:path";

import {createDesignAudit, listFinalizedDesignAudits, readDesignAudit} from "../lib/design-audit.ts";
import {addTodo, inspectTodos} from "../lib/todos-artifact.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";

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
