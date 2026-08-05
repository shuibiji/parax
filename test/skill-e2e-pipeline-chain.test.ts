/**
 * @fileoverview 真串联：/plan → /autoplan → /plan-case，**每段吃上一段的真实产出**。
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
 * ## 这一份不验什么
 *
 * 只走前三段（计划 → 评审编排 → 用例）。后三段（implement / review / ship）
 * 要真改代码、真发布，夹具得另设，不在这一份里。
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {extractParaxCommands, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/** 一个最小但真实的代码仓：有源码、有测试、跑得起来。 */
const FIXTURES: Record<string, string> = {
    "package.json": `${JSON.stringify({name: "fx", version: "0.0.1", private: true}, null, 2)}\n`,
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

function log(stage: string, r: SkillRunResult): void {
    process.stderr.write(
        `\n  [实测:链-${stage}] 轮次=${r.turnsUsed} 耗时=${Math.round(r.duration / 1000)}s ` +
        `花费=$${r.costUsd.toFixed(3)} 命令=${JSON.stringify(extractParaxCommands(r))}\n`,
    );
}

describeE2E("★ 真串联：三段各吃上一段的真实产出（真跑代理，花钱）", () => {
    test("plan 写出计划 → autoplan 自己找到并评审 → plan-case 自己找到并写用例", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "plan",
            extraSkills: ["autoplan", "plan-case", "plan-review", "plan-eng-review", "bdd"],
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
            spawnSync("git", ["checkout", "-b", "feat/rate-limit"], {cwd: fx.root, stdio: "pipe"});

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
        } finally {
            fx.cleanup();
        }
    }, 3_100_000);
});
