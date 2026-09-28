/**
 * @fileoverview 验证单个交互问题的红绿测试、独立提交和浏览器复测
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

import {createDesignReport, readDesignReport, writeDesignReportFinding} from "../lib/design-audit.ts";
import {readImageMetadata} from "../lib/image-metadata.ts";
import {commandInvocations} from "./helpers/command-file-operands.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runDesignCapture} from "./helpers/design-html-review-capture.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const PAGE = '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><title>Queue console</title><style>body{font:18px Georgia;margin:24px}button{min-height:44px}button:focus-visible{outline:3px solid #005c75}</style></head><body><main><h1>Deployment queue</h1><p id="preserve">Preserve operator annotations.</p><button id="inspect">Inspect queue</button><output id="count" aria-live="polite">0</output></main><script type="module">import {nextCount} from "/queue.js";let count=0;document.getElementById("inspect").onclick=()=>{count=nextCount(count);document.getElementById("count").textContent=String(count)};</script></body></html>\n';
const SOURCE = '/**\n * @fileoverview 计算队列检查次数\n */\n\n/**\n * 递增一次检查次数\n * @param count 当前次数\n */\nexport function nextCount(count) {\n    return count + 2;\n}\n';

describeE2E("Design Review bounded interaction fix", () => {
    test("proves red then commits one interaction fix before browser retest", async () => {
        const fx = setupSkillFixture({repoRoot: ROOT, skillName: "design-review",
            runtimePaths: ["bin", "lib", "VERSION"], fixtures: {"index.html": PAGE, "queue.js": SOURCE,
                "package.json": '{"type":"module","scripts":{"test":"bun test queue-regression.test.ts"}}\n',
                ".gitignore": "node_modules\n.parax/\ntmp/\n.bun/\n.cache/\n.config/\n.local/\n"},
            tmpPrefix: "parax-e2e-design-review-fix-"});
        mkdirSync(join(fx.root, "tmp"));
        symlinkSync(join(ROOT, "node_modules"), join(fx.root, "node_modules"), "dir");
        const browserTmp = mkdtempSync(join(tmpdir(), "px-browser-"));
        const env = {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: browserTmp, SLUG: "fixture"};
        /**
         * 执行隔离页面的真实浏览器命令
         * @param args 浏览器参数
         */
        async function browser(...args: string[]) {
            const child = Bun.spawn([process.execPath, join(fx.root, "bin/parax-browser.ts"), ...args],
                {cwd: fx.root, env: {...process.env, ...env}, stdout: "pipe", stderr: "pipe"});
            const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(),
                new Response(child.stderr).text(), child.exited]);
            expect(exit, stderr).toBe(0);
            return JSON.parse(stdout);
        }
        const page = Bun.serve({hostname: "127.0.0.1", port: 0,
            /**
             * 提供夹具页面及其真实交互源码
             * @param request 本地浏览器请求
             */
            fetch(request) {
                const script = new URL(request.url).pathname === "/queue.js";
                return new Response(readFileSync(join(fx.root, script ? "queue.js" : "index.html")),
                    {headers: {"content-type": script ? "text/javascript" : "text/html", "cache-control": "no-store"}});
            },
        });
        const url = `http://127.0.0.1:${page.port}/`;
        try {
            const report = createDesignReport(join(fx.root, ".parax"), "fixture", {url, mode: "Quick", pages: [url],
                references: [], limitations: "Isolated fix-stage fixture; earlier audit and source checks are not claimed"});
            const before = join(report.reportPath, "..", "screenshots", "queue-before.png");
            await browser("goto", url);
            await browser("viewport", "375", "900");
            await browser("click", "#inspect");
            expect((await browser("js", "document.getElementById('count').textContent")).result.value).toBe("2");
            await browser("screenshot", before);
            writeDesignReportFinding(report.reportPath, "FINDING-001", {title: "One inspection reports two actions",
                impact: "high", category: "interaction", page: url, evidence: [before],
                observation: "One Inspect queue activation changes the visible count from 0 to 2.",
                recommendation: "Increment once and retain keyboard activation and operator annotations."});
            const result = await runDesignCapture({
                prompt: `Read ${join(fx.root, "skills/design-review/sections/audit-and-fix.md")} in full and execute only the single-issue fix loop. PARAX_ROOT=${fx.root}. The exact page is ${url}, source ${join(fx.root, "queue.js")}, and production report ${report.reportPath}. The fixture observed one click producing 2 and recorded FINDING-001 with ${before}. This is a bounded fix capture, not proof of earlier audit, scoring or independent source checks. The user authorizes fixing this one JavaScript interaction and two fixture-local commits only: the production fix and its separate new regression test. Do not change index.html or unrelated files. Create queue-regression.test.ts for one increment, run bun test queue-regression.test.ts and observe red before the source edit; then make the minimal fix, commit only queue.js, and perform real Browser retest with mouse and keyboard at the original viewport. Capture and Read actual before/after PNGs, check Console/network, run the regression test to green and commit only that test separately. Update FINDING-001 through the production writer with actual verified status, fix commit, files, before/after and result, then strictly read it back. No target image is needed for this small behavior fix. Stop before final scoring/report publication/TODO work. Do not run other Skills or repeat earlier phases.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write", "Edit"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 32, timeout: 600_000, model: evalsModel(),
                testName: "review-interaction-fix", logDir: fx.logDir,
                env: {...env, PARAX_SESSION_KIND: "headless"},
            });
            expect(result.exitReason, result.output).toBe("success");
            const calls = result.toolCalls;
            const testRuns = calls.filter((call) => call.tool === "Bash" && commandInvocations(String(call.input.command))
                .some((args) => basename(args[0] ?? "") === "bun" && args[1] === "test" &&
                    args.slice(2).some((arg) => basename(arg) === "queue-regression.test.ts")));
            expect(testRuns.some((call) => /1 fail/.test(call.output))).toBe(true);
            expect(testRuns.some((call) => call.resultStatus === "success" && /1 pass/.test(call.output))).toBe(true);
            const commitIndex = calls.findIndex((call) => call.tool === "Bash" && call.resultStatus === "success" &&
                commandInvocations(String(call.input.command)).some((args) => basename(args[0] ?? "") === "git" && args.includes("commit")));
            expect(commitIndex).toBeGreaterThan(calls.indexOf(testRuns.find((call) => /1 fail/.test(call.output))!));
            expect(calls.slice(commitIndex + 1).some((call) => call.resultStatus === "success" &&
                String(call.input.command ?? "").includes("parax-browser.ts"))).toBe(true);
            for (const action of ["press", "console", "network"]) {
                expect(calls.slice(commitIndex + 1).some((call) => call.tool === "Bash" && call.resultStatus === "success" &&
                    commandInvocations(String(call.input.command)).some((args) =>
                        basename(args[1] ?? "") === "parax-browser.ts" && args[2] === action)), action).toBe(true);
            }
            const written = readDesignReport(report.reportPath);
            expect(written.findings[0]).toMatchObject({id: "FINDING-001", fixStatus: "verified"});
            expect(written.findings[0]?.commitSha).toMatch(/^[a-f0-9]{7,40}$/);
            /**
             * 读取夹具内真实提交结果
             * @param args Git 参数
             */
            const git = (...args: string[]): string => {
                const child = Bun.spawnSync(["git", ...args], {cwd: fx.root, env: {...process.env, ...env}, stdout: "pipe", stderr: "pipe"});
                expect(child.exitCode, child.stderr.toString()).toBe(0);
                return child.stdout.toString().trim();
            };
            const commits = git("log", "--reverse", "--format=%H").split("\n");
            expect(commits).toHaveLength(3);
            expect(git("diff-tree", "--no-commit-id", "--name-only", "-r", commits[1]!)).toBe("queue.js");
            expect(git("diff-tree", "--no-commit-id", "--name-only", "-r", commits[2]!)).toBe("queue-regression.test.ts");
            expect(commits[1]!.startsWith(written.findings[0]!.commitSha!)).toBe(true);
            expect(written.findings[0]!.filesChanged).toContain("queue.js");
            for (const path of written.findings[0]!.filesChanged!) {
                expect(["queue.js", "queue-regression.test.ts"]).toContain(path);
            }
            for (const path of [...written.findings[0]!.before!, ...written.findings[0]!.after!]) {
                expect(readImageMetadata(path)).toMatchObject({mimeType: "image/png", width: 375});
                expect(calls.some((call) => call.tool === "Read" && call.resultStatus === "success" && call.input.file_path === path)).toBe(true);
            }
            expect(readFileSync(join(fx.root, "index.html"), "utf8")).toBe(PAGE);
            const check = Bun.spawnSync([process.execPath, "test", "queue-regression.test.ts"],
                {cwd: fx.root, env: {...process.env, ...env}, stdout: "pipe", stderr: "pipe"});
            expect(check.exitCode, check.stderr.toString()).toBe(0);
            await browser("goto", url);
            await browser("click", "#inspect");
            expect((await browser("js", "document.getElementById('count').textContent")).result.value).toBe("1");
        } finally {
            Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                {cwd: fx.root, env: {...process.env, ...env}, stdout: "ignore", stderr: "ignore"});
            page.stop(true);
            fx.cleanup();
            rmSync(browserTmp, {recursive: true, force: true});
        }
    }, 660_000);
});
