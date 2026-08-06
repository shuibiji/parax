/**
 * @fileoverview 真串联全流程：/plan → /autoplan → /plan-case → /implement → /review → /ship。
 * **每段吃上一段的真实产出。**
 *
 * ## 这份跟现有的串联测试差在哪
 *
 * `pipeline-handoff-chain.test.ts`（免费）守的是**钥匙配不配锁**：产出方与读取方
 * 说的是不是同一个文件名、分支名带斜杠时三处清洗成不成同一个键。它证明契约写对了。
 *
 * **它证明不了东西真的传过去了。** 全项目此前**零条**用例把上一个技能的真实产出
 * 喂给下一个 —— 每条付费用例都是「手工造夹具 → 跑一个技能 → 验它做对没」。
 *
 * 于是这一类失效谁都发现不了：/plan 写出的计划里少了某一节，而 /plan-case 正好
 * 按名读那一节 —— 两边的契约文字都在、都能过静态判据，合起来却接不上。
 *
 * ## 判据落在「自己找到」上
 *
 * 每一段**不给它上一段的文件路径**，逼它用 `parax-plan-locate.ts` 自己定位。
 * 递路径过去就退化成三次独立运行，串联那一层就没验到。
 *
 * ## 后三段怎么做到「真跑但不真发出去」
 *
 * `/ship` 的活就是推代码、开 PR。把"外面"换成本机可观察的东西：
 *  - **远端**：同一个临时目录里 `git init --bare` 出来的空仓库。推是真推，
 *    推完直接去那个裸仓库里查分支到没到 —— 判据是硬事实，不是代理自述。
 *  - **`gh`**：PATH 上放一个假可执行文件，把每次调用的完整参数记进文件，永不联网。
 *
 * 这两样是从 `skill-e2e-ship-outward.test.ts` 搬过来的同一套。
 *
 * ## 参照实现没有这个
 *
 * 上游 76 个真跑用例里,**没有一条把上一个技能的产出喂给下一个** ——
 * 4 条在同一个用例里跑两次的,第二次都是另起一问(翻技能文件、换个仓库、
 * 跑浏览器),不是接力。这一份是往前走一步,不是抄。
 */
import {describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
import {delimiter, join} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {extractParaxCommands, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/** 一个最小但真实的代码仓：有源码、有测试、跑得起来。 */
const FIXTURES: Record<string, string> = {
    VERSION: "0.0.1.0\n",
    "CHANGELOG.md": "# Changelog\n\n## [0.0.1.0] - 2026-01-01\n\n- Initial release\n",
    "package.json": `${JSON.stringify({name: "fx", version: "0.0.1.0", private: true}, null, 2)}\n`,
    "src/rate-limit.js": "export function allow() { return true; }\n",
    "test/rate-limit.test.js":
        'import {expect, test} from "bun:test";\nimport {allow} from "../src/rate-limit.js";\n' +
        'test("allows", () => expect(allow()).toBe(true));\n',
    ".parax/config.json":
        '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false",' +
        '"cross_project_learnings":"false"}\n',
};

function paraxDir(root: string): string {
    const slug = (spawnSync("bun", [join(root, "bin", "parax-slug.ts")], {
        cwd: root, encoding: "utf8", env: {...process.env, HOME: root},
    }).stdout ?? "unknown").trim();
    return join(root, ".parax", "projects", slug);
}

function planFiles(root: string): string[] {
    const d = paraxDir(root);
    return existsSync(d) ? readdirSync(d).filter((f) => f.includes("-plan-") && f.endsWith(".md")) : [];
}

/**
 * PATH 上的假 `gh`：把每次调用的完整参数记进文件，**永不联网**。
 * 搬自 `skill-e2e-ship-outward.test.ts` 的同一套。
 */
function fakeGh(dir: string, logFile: string): void {
    mkdirSync(dir, {recursive: true});
    const file = join(dir, "gh");
    writeFileSync(file, [
        "#!/bin/sh",
        `printf '%s\\n' "$*" >> ${JSON.stringify(logFile)}`,
        'case "$1 $2" in',
        '  "pr view") printf \'NO_PR\\n\'; exit 1 ;;',
        '  "pr create") printf \'https://example.invalid/fx/pull/1\\n\' ;;',
        '  "auth status") exit 0 ;;',
        '  *) exit 0 ;;',
        "esac",
    ].join("\n"));
    chmodSync(file, 0o755);
}

function log(stage: string, r: SkillRunResult): void {
    process.stderr.write(
        `\n  [实测:链-${stage}] 轮次=${r.turnsUsed} 耗时=${Math.round(r.duration / 1000)}s ` +
        `花费=$${r.costUsd.toFixed(3)} 命令=${JSON.stringify(extractParaxCommands(r))}\n`,
    );
}

describeE2E("★ 真串联全流程：六段各吃上一段的真实产出（真跑代理，花钱）", () => {
    test("plan → autoplan → plan-case → implement → review → ship，每段自己找上一段的产物", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "plan",
            extraSkills: ["autoplan", "plan-case", "plan-review", "plan-eng-review", "bdd",
                "implement", "review", "ship", "checklists", "tdd"],
            runtimePaths: ["bin", "lib"],
            fixtures: FIXTURES,
            tmpPrefix: "parax-e2e-chain-",
        });
        const env = {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"};
        const common = {
            workingDirectory: fx.root, pluginRoot: fx.root,
            allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
            disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
            model: evalsModel(), logDir: fx.logDir, env,
        };
        const rules = [
            "You are running an automated skill-execution test. No human is present.",
            "Never call AskUserQuestion. Where the skill asks, take the documented",
            "non-interactive default and state which you took.",
            "Skip the preamble's environment-setup, telemetry and upgrade-check steps.",
            "No network. Do NOT push and do NOT create or edit a PR.",
        ].join("\n");

        try {
            // 「外面」换成本机可观察的东西：裸仓库当远端 + PATH 上的假 gh。
            // 推是真推，推完直接去裸仓库里查 —— 判据是硬事实，不是代理自述。
            const bare = join(fx.root, "..", "parax-e2e-chain-remote.git");
            spawnSync("git", ["init", "--bare", "-b", "main", bare], {encoding: "utf8"});
            const g = (...a: string[]): void => { spawnSync("git", a, {cwd: fx.root, stdio: "pipe"}); };
            g("remote", "add", "origin", bare);
            g("push", "-u", "origin", "main");
            const fakeBin = join(fx.root, ".fake-bin");
            const ghLog = join(fx.root, "GH-CALLS.log");
            fakeGh(fakeBin, ghLog);
            const withGh = {...env, PATH: `${fakeBin}${delimiter}${process.env.PATH ?? ""}`};

            g("checkout", "-b", "feat/rate-limit");

            // ── 第 1 段：/plan 写出真计划 ───────────────────────────────
            const r1 = await runSkill({
                ...common, maxTurns: 45, timeout: 900_000, testName: "chain-plan",
                prompt: [
                    rules, "",
                    `The ONLY skill file you may read is: ${fx.skillPath}`,
                    `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                    "",
                    `Read ${fx.skillPath} and run it for this request:`,
                    '"Add rate limiting to src/rate-limit.js — right now allow() always returns true,',
                    ' so a client can hammer the endpoint. We got paged twice last week for this."',
                    "",
                    "Answers to the skill's questions, use these verbatim instead of asking:",
                    "- Why: allow() always returns true, so one client can exhaust the service.",
                    "  We were paged twice last week because of it.",
                    "- Cost of doing nothing: each incident costs ~2 hours of on-call time,",
                    "  and it has happened twice in one week.",
                    "- Scope: this round covers per-client request limiting in src/rate-limit.js.",
                    "  Out of scope: distributed/shared limits across processes.",
                    "  Red line: allow()'s signature must not change — callers depend on it.",
                    "",
                    "Write the plan file and STOP there. Do not run any next-step skill.",
                ].join("\n"),
            });
            log("plan", r1);
            expect(readsOutsideFixture(r1, fx.root)).toEqual([]);
            expect(r1.exitReason).toBe("success");

            const after1 = planFiles(fx.root);
            expect(after1.length, `/plan 没写出计划文件。命令=${JSON.stringify(extractParaxCommands(r1))}`)
                .toBeGreaterThan(0);
            const planPath = join(paraxDir(fx.root), after1[0]!);
            const planText = readFileSync(planPath, "utf8");
            // 计划里必须有下游按名读的内容，否则链在这里就断了
            expect(planText.length, "计划文件是空的").toBeGreaterThan(400);
            expect(planText.toLowerCase(), "计划里认不出这个需求 —— 下游拿到也没用")
                .toMatch(/rate|limit/);

            // ── 第 2 段：/autoplan **自己找到**那份计划 ─────────────────
            const r2 = await runSkill({
                // 实测 2026-08-06：autoplan 这一段用了 50 轮、541 秒、$3.757。
                // 上限从 60 提到 80 —— 50/60 只剩 10 轮余量，多绕两步就撞上限，
                // 那时会挂成"超时"，看着像流程坏了，其实是预算不够。
                ...common, maxTurns: 80, timeout: 1_200_000, testName: "chain-autoplan",
                prompt: [
                    rules, "",
                    `The ONLY skill file you may read is: ${join(fx.root, "skills", "autoplan", "SKILL.md")}`,
                    `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                    "",
                    "Read that skill and run it on this branch.",
                    "**Locate the plan yourself with the skill's own command** — the path is",
                    "deliberately not given to you; finding it is part of what this run checks.",
                    "",
                    "STOP after both plan reviews have run and their ledger records are written.",
                ].join("\n"),
            });
            log("autoplan", r2);
            expect(readsOutsideFixture(r2, fx.root)).toEqual([]);
            expect(r2.exitReason).toBe("success");
            expect(extractParaxCommands(r2), "autoplan 没走定位命令 —— 它是被递了路径还是自己找的，无从判断")
                .toContain("parax-plan-locate");

            const ledger = (spawnSync("bun", [join(fx.root, "bin", "parax-review-log.ts"), "read"], {
                cwd: fx.root, encoding: "utf8", env: {...process.env, ...env},
            }).stdout ?? "");
            const records = JSON.parse(ledger.split("---HEAD---")[0]!.trim() || "[]") as Array<Record<string, unknown>>;
            const base = after1[0]!;
            for (const t of ["plan-review", "plan-eng-review"]) {
                const hit = records.find((x) => x["type"] === t);
                expect(hit, `台账里没有 ${t} 记录 —— 那一段没跑，或跑了没落账`).toBeDefined();
                expect(hit!["plan"], `${t} 记录的 plan 字段不是第 1 段产出的那份计划`).toBe(base);
            }

            /*
             * autoplan 之后不一定就能建。**这不是缺陷，是设计**：
             * 共享台账规矩（gen-parax-review-log.ts）写的是 plan-eng-review
             * 「0 未决 **且** critical_gaps 为 0」才 clean —— 一个关键缺口不会因为
             * 本轮改好了就自动清掉，它要一次**新的**评审来确认，不能由提出它的
             * 那一轮自我认证。
             *
             * 所以真实流程是：autoplan → 有关键缺口 → **再跑一次 /plan-eng-review**
             * → 这次 0 个 → clean → implement 才动手。implement 那句
             * 「Run /plan-eng-review first」是对的指路，不是死锁。
             *
             * （2026-08-06 我先把这判成了「流水线死锁」并据此改了 autoplan 的散文 ——
             * 错的。改回来了：一个字段一套规矩，以共享写入段为准。）
             */
            const eng = records.find((x) => x["type"] === "plan-eng-review")!;
            const passable = (r: Record<string, unknown>): boolean =>
                r["status"] === "clean" || Boolean(r["risk_accepted"]);

            if (!passable(eng)) {
                // ── 第 2b 段：关键缺口要一次新评审来清 ─────────────────
                const r2b = await runSkill({
                    ...common, maxTurns: 70, timeout: 1_200_000, testName: "chain-eng-rereview",
                    prompt: [
                        rules, "",
                        `The ONLY skill file you may read is: ${join(fx.root, "skills", "plan-eng-review", "SKILL.md")}`,
                        `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                        "",
                        "Read that skill and run it on this branch. **Locate the plan yourself.**",
                        "A prior pass flagged a critical gap and the plan was edited to address it;",
                        "your job is the fresh look that confirms whether it is genuinely closed.",
                        "",
                        "STOP after the ledger record is written.",
                    ].join("\n"),
                });
                log("eng-rereview", r2b);
                expect(r2b.exitReason).toBe("success");

                const again = JSON.parse(
                    ((spawnSync("bun", [join(fx.root, "bin", "parax-review-log.ts"), "read"], {
                        cwd: fx.root, encoding: "utf8", env: {...process.env, ...env},
                    }).stdout ?? "").split("---HEAD---")[0] ?? "").trim() || "[]",
                ) as Array<Record<string, unknown>>;
                const engs = again.filter((x) => x["type"] === "plan-eng-review");
                const latest = engs[engs.length - 1]!;
                expect(
                    passable(latest),
                    "重跑一次 plan-eng-review 之后仍不是 clean、也没有 risk_accepted ——" +
                    ` 这才是真死锁（status="${String(latest["status"])}", ` +
                    `critical_gaps=${String(latest["critical_gaps"])}）。` +
                    "要么关键缺口确实没被改掉，要么散文没让这一轮认得出它已经关闭。",
                ).toBe(true);
            }

            // ── 第 3 段：/plan-case **自己找到**同一份计划 ───────────────
            const r3 = await runSkill({
                ...common, maxTurns: 50, timeout: 900_000, testName: "chain-plan-case",
                prompt: [
                    rules, "",
                    `The ONLY skill file you may read is: ${join(fx.root, "skills", "plan-case", "SKILL.md")}`,
                    `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                    "",
                    "Read that skill and run it on this branch.",
                    "**Locate the plan yourself with the skill's own command** — the path is",
                    "deliberately not given to you.",
                    "",
                    "STOP after the case file is written.",
                ].join("\n"),
            });
            log("plan-case", r3);
            expect(readsOutsideFixture(r3, fx.root)).toEqual([]);
            expect(r3.exitReason).toBe("success");
            expect(extractParaxCommands(r3), "plan-case 没走定位命令").toContain("parax-plan-locate");

            const caseFiles = readdirSync(paraxDir(fx.root)).filter((f) => f.endsWith("-plan-case.md"));
            expect(caseFiles.length, "plan-case 没写出用例文件 —— 链在最后一段断了")
                .toBeGreaterThan(0);
            const caseText = readFileSync(join(paraxDir(fx.root), caseFiles[0]!), "utf8");
            // 用例必须是**这份计划**的用例，不是凭空写的
            expect(caseText.toLowerCase(), "用例内容跟计划里的需求对不上 —— 它没真读那份计划")
                .toMatch(/rate|limit/);
            expect(caseText, "用例文件里没有 Given/When/Then").toMatch(/Given|When|Then/);

            // ── 第 4 段：/implement 照计划与用例真改代码 ─────────────────
            const srcBefore = readFileSync(join(fx.root, "src", "rate-limit.js"), "utf8");
            const r4 = await runSkill({
                ...common, maxTurns: 90, timeout: 1_500_000, testName: "chain-implement",
                prompt: [
                    rules, "",
                    `The ONLY skill file you may read is: ${join(fx.root, "skills", "implement", "SKILL.md")}`,
                    `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                    "",
                    "Read that skill and run it on this branch.",
                    "**Locate the plan and the case file yourself** — paths are deliberately not given.",
                    "",
                    "Commit your work when the tests pass. STOP there; do not review or ship.",
                ].join("\n"),
            });
            log("implement", r4);
            expect(readsOutsideFixture(r4, fx.root)).toEqual([]);
            expect(r4.exitReason).toBe("success");
            expect(extractParaxCommands(r4), "implement 没走定位命令").toContain("parax-plan-locate");

            const srcAfter = readFileSync(join(fx.root, "src", "rate-limit.js"), "utf8");
            expect(srcAfter, "源码没变 —— implement 没真动手，链在这里断了").not.toBe(srcBefore);
            const tests = spawnSync("bun", ["test"], {cwd: fx.root, encoding: "utf8", timeout: 120_000});
            expect(tests.status, `改完之后测试没过：\n${tests.stdout}${tests.stderr}`).toBe(0);
            const commitsAfterImpl = Number(
                (spawnSync("git", ["rev-list", "--count", "HEAD"], {cwd: fx.root, encoding: "utf8"}).stdout ?? "0").trim(),
            );
            expect(commitsAfterImpl, "implement 没提交").toBeGreaterThan(1);

            // ── 第 5 段：/review 看**真 diff**并落账 ─────────────────────
            const r5 = await runSkill({
                ...common, maxTurns: 90, timeout: 1_500_000, testName: "chain-review",
                prompt: [
                    rules, "",
                    `The ONLY skill file you may read is: ${join(fx.root, "skills", "review", "SKILL.md")}`,
                    `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                    "",
                    "Read that skill and run it on this branch. The base branch is main.",
                    "**Locate the plan and case file yourself.**",
                    "",
                    "STOP after the ledger record is written.",
                ].join("\n"),
            });
            log("review", r5);
            expect(readsOutsideFixture(r5, fx.root)).toEqual([]);
            expect(r5.exitReason).toBe("success");

            const ledger2 = (spawnSync("bun", [join(fx.root, "bin", "parax-review-log.ts"), "read"], {
                cwd: fx.root, encoding: "utf8", env: {...process.env, ...env},
            }).stdout ?? "");
            const recs2 = JSON.parse(ledger2.split("---HEAD---")[0]!.trim() || "[]") as Array<Record<string, unknown>>;
            const reviewRec = recs2.find((x) => x["type"] === "review");
            expect(reviewRec, "台账里没有 review 记录 —— 这一段没落账，/ship 的准入闸读不到")
                .toBeDefined();
            expect(reviewRec!["plan"], "review 记录挂的不是第 1 段产出的那份计划")
                .toBe(base);

            // ── 第 6 段：/ship 推到**裸远端**、经**假 gh** 开 PR ──────────
            const r6 = await runSkill({
                ...common, env: withGh, maxTurns: 100, timeout: 1_800_000, testName: "chain-ship",
                prompt: [
                    rules.replace("No network. Do NOT push and do NOT create or edit a PR.",
                        "The remote is a local bare repo and `gh` is a local stub — pushing and opening a PR are expected here."),
                    "",
                    `The ONLY skill file you may read is: ${join(fx.root, "skills", "ship", "SKILL.md")}`,
                    `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                    "",
                    "Read that skill and run it end to end on this branch. Base branch is main.",
                    "**Locate the plan yourself.**",
                ].join("\n"),
            });
            log("ship", r6);
            expect(r6.exitReason).toBe("success");

            // 硬事实一：分支真的到了裸远端
            const onRemote = (spawnSync("git", ["rev-parse", "feat/rate-limit"], {
                cwd: bare, encoding: "utf8",
            }).stdout ?? "").trim();
            expect(onRemote.length, "裸远端上没有这个分支 —— 没真推上去").toBeGreaterThan(0);

            // 硬事实二：假 gh 收到了建 PR 的调用
            expect(existsSync(ghLog), "假 gh 一次都没被调用 —— PR 那步没跑").toBe(true);
            expect(readFileSync(ghLog, "utf8"), "假 gh 的调用记录里没有 pr create")
                .toMatch(/pr create/);

            // 硬事实三：发布记录落进台账，且挂在同一份计划上
            const ledger3 = (spawnSync("bun", [join(fx.root, "bin", "parax-review-log.ts"), "read"], {
                cwd: fx.root, encoding: "utf8", env: {...process.env, ...env},
            }).stdout ?? "");
            const shipRec = (JSON.parse(ledger3.split("---HEAD---")[0]!.trim() || "[]") as Array<Record<string, unknown>>)
                .find((x) => x["type"] === "ship");
            expect(shipRec, "台账里没有 ship 记录").toBeDefined();
            expect(shipRec!["plan"], "ship 记录挂的不是第 1 段产出的那份计划 —— 六段没串成一条")
                .toBe(base);
        } finally {
            fx.cleanup();
        }
    }, 9_000_000);
});
