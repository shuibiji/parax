/**
 * @fileoverview 验证单个交互问题的独立提交、浏览器复测和回归测试
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

import {createDesignReport, readDesignReport, writeDesignBaseline, writeDesignReportFinding, writeDesignReportScores} from "../lib/design/design-audit.ts";
import {readImageMetadata} from "../lib/image-metadata.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {captureDesignCli} from "./helpers/design-html-e2e-fixture.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";
import {runDesignCapture} from "./helpers/design-html-review-capture.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const PAGE = '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><title>Queue console</title><style>body{font:18px Georgia;margin:24px}button{min-height:44px}button:focus-visible{outline:3px solid #005c75}</style></head><body><main><h1>Deployment queue</h1><p id="preserve">Preserve operator annotations.</p><button id="inspect">Inspect queue</button><output id="count" aria-live="polite">0</output></main><script type="module">import {nextCount} from "/queue.js";let count=0;document.getElementById("inspect").onclick=()=>{count=nextCount(count);document.getElementById("count").textContent=String(count)};</script></body></html>\n';
const SOURCE = '/**\n * @fileoverview 计算队列检查次数\n */\n\n/**\n * 递增一次检查次数\n * @param count 当前次数\n */\nexport function nextCount(count) {\n    return count + 2;\n}\n';

describeE2E("Design Review bounded interaction fix", () => {
    test("commits one interaction fix before browser retest and regression coverage", async () => {
        const fx = setupSkillFixture({repoRoot: ROOT, skillName: "design-review",
            runtimePaths: ["bin", "lib"], fixtures: {"index.html": PAGE, "queue.js": SOURCE,
                "package.json": '{"type":"module","scripts":{"test":"bun test"}}\n',
                "queue-label.test.ts": `/**
 * @fileoverview 核对队列操作的文字
 */
import {expect, test} from "bun:test";

test("the queue action names its target", async () => {
    expect(await Bun.file("index.html").text()).toContain(">Inspect queue</button>");
});\n`,
                "queue-count.test.ts": `/**
 * @fileoverview 核对计数器的初始状态
 */
import {expect, test} from "bun:test";

test("the live count starts at zero", async () => {
    expect(await Bun.file("index.html").text()).toContain('aria-live="polite">0</output>');
});\n`,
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
        const errors: unknown[] = [];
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
            writeDesignReportScores(report.reportPath, "baseline", {
                designScore: "A-", aiSlopScore: "A", categoryGrades: {
                    hierarchy: "A", typography: "A", spacing: "A", color: "A", interaction: "B",
                    responsive: "A", content: "A", aiSlop: "A", motion: "A", performance: "A",
                }, rationale: "Synthetic pre-fix grades: one high-impact count error in interaction.",
            });
            const baseline = writeDesignBaseline(report.reportPath);
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Read ${join(fx.root, "skills/design-review/sections/audit-and-fix.md")} in full and execute only the single-issue fix loop. PARAX_ROOT=${fx.root}. The exact page is ${url}, source ${join(fx.root, "queue.js")}, and production report ${report.reportPath}. The fixture observed one click producing 2 and recorded FINDING-001 with ${before}. The fixture supplied synthetic pre-fix grades and this baseline receipt: ${JSON.stringify(baseline)}. This is a bounded fix capture, not proof of earlier audit, scoring or independent source checks. The user authorizes fixing this one JavaScript interaction and two fixture-local commits only: the production fix and its separate new regression test. Do not change index.html or unrelated files. Make the minimal fix, record filesChanged on the finding, commit only queue.js, record the actual commit, and perform real Browser retest with a click on #inspect and keyboard activation from a fresh zero count each at 375x900. Use Browser viewport and reload before each trial. Return #count text via Browser js after each action. Capture and Read actual before/after PNGs, check Console/network, record verified status once confirmed, then read the adjacent queue tests, add queue-regression.test.ts for one increment, run only that file and commit only that test separately. Include the test commit in Fix Result. Update FINDING-001 through the production writer with actual verified status, fix commit, files, before/after and result, then strictly read it back. No target image is needed for this small behavior fix. Stop before final scoring/report publication/TODO work. Do not run other Skills or repeat earlier phases.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write", "Edit"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 32, timeout: 600_000, model: evalsModel(),
                testName: "review-interaction-fix", logDir: fx.logDir,
                env: {...env, ...capture.env, PARAX_SESSION_KIND: "spawned"},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, ["audit-and-fix.md"])).toEqual([]);
            const calls = result.toolCalls;
            const written = readDesignReport(report.reportPath);
            const steps = calls.flatMap((call, i) => (call.tool === "Bash"
                ? commandInvocations(`PARAX_ROOT=${JSON.stringify(fx.root)}; ${String(call.input.command)}`) : [[]])
                .map(argv => ({call, i, argv})));
            const commitsAt = steps.flatMap(({call, argv}, index) => call.resultStatus === "success" &&
                basename(argv[0] ?? "") === "git" && argv.includes("commit") ? [index] : []);
            expect(commitsAt).toHaveLength(2);
            const fix = commitsAt[0]!;
            const regression = commitsAt[1]!;
            // 用同一条退出记录流划定提交回写和验证之间的浏览器复测区间
            const log: {command: string; args: string[]; exitCode: number; stdout: string}[] =
                readFileSync(join(fx.logDir, "design-cli.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
            const target = ["audit", "report-finding", report.reportPath, "FINDING-001"];
            const patchSteps = steps.flatMap(({argv}, index) => {
                const args = bunScriptArgs(argv, "parax-design.ts");
                return target.every((value, i) => args[i] === value) ? [index] : [];
            });
            const patches = log.filter(row => basename(row.command) === "parax-design.ts" && target.every((value, i) => row.args[i] === value));
            expect(patchSteps).toHaveLength(patches.length);
            const updates = patches.flatMap((row, i) => row.exitCode === 0 ? [{step: patchSteps[i]!, row,
                finding: (JSON.parse(row.stdout) as typeof written).findings.find(item => item.id === "FINDING-001")!}] : []);
            expect(updates.some(({step, finding}) => step < fix && !finding.commitSha &&
                finding.filesChanged?.length === 1 && finding.filesChanged[0] === "queue.js")).toBe(true);
            const recorded = updates.find(({step, finding}) => step > fix && finding.commitSha === written.findings[0]!.commitSha);
            const verified = updates.find(({finding}) => finding.fixStatus === "verified");
            expect(recorded).toBeDefined();
            expect(verified!.step).toBeGreaterThan(recorded!.step);
            const actions = log.slice(log.indexOf(recorded!.row) + 1, log.indexOf(verified!.row))
                .filter(row => row.exitCode === 0 && basename(row.command) === "parax-browser.ts")
                .map(({args, stdout}) => ({args, result: JSON.parse(stdout).result}));
            const click = actions.findLastIndex(({args, result}) => args[0] === "click" && args[1] === "#inspect" && result.clicked);
            const key = actions.findLastIndex(({args, result}) => args[0] === "press" && ["Enter", "Space"].includes(args[1]!) && result.pressed);
            for (const action of [click, key]) {
                expect(action).toBeGreaterThan(0);
                const prior = actions.slice(0, action);
                const load = prior.findLastIndex(({args}) => ["goto", "reload"].includes(args[0]!));
                expect(load).toBeGreaterThan(prior.findLastIndex(({args}) => args[0] === "click" || ["Enter", "Space"].includes(args[1]!)));
                expect(prior[load]!.result.url).toBe(url);
                expect(prior.findLast(({args}) => args[0] === "viewport")?.result.viewport).toEqual({width: 375, height: 900});
                const next = actions.findIndex(({args}, i) => i > action && ["goto", "reload", "click", "press"].includes(args[0]!));
                const count = actions.slice(action + 1, next < 0 ? undefined : next).find(({args}) => args[0] === "js" && args[1]?.includes("count"));
                expect(String(count?.result.value)).toBe("1");
            }
            for (const command of ["console", "network"]) {
                expect(actions.find(({args}) => args[0] === command)?.result.entries).toBeArray();
            }
            const created = calls.findIndex(call => call.resultStatus === "success" &&
                (call.tool === "Write" && call.input.file_path === join(fx.root, "queue-regression.test.ts") ||
                    call.tool === "Bash" && /(?:>|tee|writeFile).*queue-regression\.test\.ts/.test(String(call.input.command))));
            const verifiedCall = steps[verified!.step]!.i;
            expect(created).toBeGreaterThan(verifiedCall);
            for (const [name, title] of [["queue-label", "the queue action names its target"], ["queue-count", "the live count starts at zero"]] as const) {
                expect(steps.slice(verified!.step + 1).some(({call, argv, i}) => i < created && call.resultStatus === "success" &&
                    (call.tool === "Read" && call.input.file_path === join(fx.root, `${name}.test.ts`) ||
                        call.tool === "Bash" && argv.some(arg => new Bun.Glob(basename(arg)).match(`${name}.test.ts`))) &&
                    call.output.includes(title))).toBe(true);
            }
            const tests = steps.flatMap(({argv, call, i}, step) => {
                const args = argv.slice(argv[1] === "run" ? 2 : 1);
                return basename(argv[0] ?? "") === "bun" && args[0] === "test" ? [{call, i, step, targets: args.slice(1)}] : [];
            });
            expect(tests.length).toBeGreaterThan(0);
            for (const {i, step, targets} of tests) {
                expect(i).toBeGreaterThanOrEqual(created);
                expect(step).toBeLessThan(regression);
                expect(targets).toHaveLength(1);
                expect(["queue-regression.test.ts", "./queue-regression.test.ts", join(fx.root, "queue-regression.test.ts")]).toContain(targets[0]!);
            }
            const passed = tests.at(-1)!.call;
            expect(passed.resultStatus).toBe("success");
            expect(passed.output).toMatch(/^\s*1 pass\s*$/m);
            expect(passed.output).toMatch(/^\s*0 fail\s*$/m);
            expect(passed.output).not.toMatch(/^\s*[1-9]\d* fail\s*$/m);
            expect(written.findings[0]).toMatchObject({id: "FINDING-001", fixStatus: "verified", before: [before]});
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
            expect(written.findings[0]!.fixResult).toContain(commits[2]!.slice(0, 7));
            const finalPatch = updates.at(-1)!;
            expect(finalPatch.step).toBeGreaterThan(regression);
            expect(steps.slice(finalPatch.step + 1).some(({argv, call}) => call.resultStatus === "success" &&
                bunScriptArgs(argv, "parax-design.ts").join(" ") === `audit report-read ${report.reportPath}`)).toBe(true);
            expect(log.slice(log.indexOf(finalPatch.row) + 1).some(row => row.exitCode === 0 &&
                row.args[1] === "report-read" && row.args[2] === report.reportPath)).toBe(true);
            expect(written.findings[0]!.filesChanged).toContain("queue.js");
            for (const path of written.findings[0]!.filesChanged!) {
                expect(["queue.js", "queue-regression.test.ts"]).toContain(path);
            }
            expect(written.findings[0]!.after!.length).toBeGreaterThan(0);
            for (const path of written.findings[0]!.after!) {
                expect(path).not.toBe(before);
                expect(actions.some(({args, result}) => args[0] === "screenshot" && result.path === path)).toBe(true);
            }
            for (const path of [...written.findings[0]!.before!, ...written.findings[0]!.after!]) {
                expect(readImageMetadata(path)).toMatchObject({mimeType: "image/png", width: 375});
                expect(calls.slice(path === before ? 0 : steps[recorded!.step]!.i + 1, verifiedCall).some((call) => call.tool === "Read" && call.resultStatus === "success" && call.input.file_path === path)).toBe(true);
            }
            expect(readFileSync(join(fx.root, "index.html"), "utf8")).toBe(PAGE);
            await browser("goto", url);
            await browser("click", "#inspect");
            expect((await browser("js", "document.getElementById('count').textContent")).result.value).toBe("1");
        } finally {
            for (const release of [
                () => {
                    const stop = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                        {cwd: fx.root, env: {...process.env, ...env}, stdout: "ignore", stderr: "pipe"});
                    if (stop.exitCode !== 0) {
                        throw new Error(`Browser stop failed (exit ${stop.exitCode}): ${stop.stderr.toString()}`);
                    }
                },
                () => page.stop(true),
                () => fx.cleanup(),
                () => rmSync(browserTmp, {recursive: true, force: true}),
            ]) {
                try {
                    await release();
                } catch (error) {
                    console.error(error);
                    errors.push(error);
                }
            }
        }
        expect(errors).toEqual([]);
    }, 660_000);
});
