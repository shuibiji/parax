/**
 * @fileoverview autoplan 的**双声派发**：Claude 子代理与 codex 各自被真的叫起来。
 * 真跑代理，花钱。
 *
 * Tier: periodic · Cost: paid · Method: 真代理 + 拿到派发证据立即收工。
 *
 * ## 为什么单独一条，而不是塞进顺序用例
 *
 * 照 gstack 的分法。它的双声用例明写着不等 Phase 1 跑完：
 *   "Full Phase 1 COMPLETION (three parallel review subagents...) ... waiting for
 *    the 'Phase 1 complete' banner would force a 20-minute test for no extra
 *    dual-voice evidence"
 * （`~/.cache/parax-gstack-ref/test/skill-e2e-autoplan-dual-voice.test.ts:139-142`），
 * 于是它只认**派发证据**（:144-152：一次 Agent/Task 调用，提示词里带评审字样）。
 *
 * parax 此前把双声归属混在顺序用例里，于是"两个声音都叫起来了没有"必须等整条
 * autoplan 跑完才知道 —— 连续三次撞超时，双声一次都没验到。拆出来之后这条只跑到
 * 第一个阶段派发出去为止。
 *
 * ## 这条**不**证明什么
 *
 * 不证明外部声音说得对，也不证明阶段跑完了。它只证明两个通道真的被调用（或
 * codex 明确报了不可用，走散文规定的降级）。评审质量由 finding-floor 那两条负责，
 * 阶段顺序由 skill-e2e-autoplan-chain.test.ts 负责。
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type ToolCall} from "./helpers/session-runner.ts";
import {phaseMarkerObserver, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/**
 * 散文给两个阶段的外部声音规定了**逐字不同**的追问语，抄自
 * skills/autoplan/SKILL.md 的 Phase 1 与 Phase 2 两段。
 * 下面那条免费用例会校验它们仍在散文里 —— 措辞一改，归属依据就没了。
 */
export const PHASE1_PROBES = [
    "premises stated or assumed", "Right problem",
    "Alternatives dismissed too fast", "6-month regret",
] as const;
export const PHASE2_PROBES = [
    "Architecture sound", "Coupling", "Edge/error paths",
    "Test gaps", "Security surface", "Hidden complexity",
] as const;

/**
 * 派发给外部声音子代理的调用下标。
 *
 * **判据照上游，不按追问语逐字对。** 第一版要求子代理提示词里逐字出现 ≥2 条追问语，
 * 2026-08-11 那次真跑当场证明它认不出：代理把题面**写成文件**
 * （`Write /tmp/parax-outside-voice-planreview.md`，转录里的工具 #12），再派子代理
 * 去读那个文件（工具 #13，描述 "Outside voice plan challenge"）。提示词里自然没有
 * 那些字眼 —— 行为完全正确，判据却红了。同一类错误上一次是「命令带引号所以认不出」。
 *
 * 上游的写法是"有 Agent/Task 派发，且**整个入参**提到评审字样"
 * （`~/.cache/parax-gstack-ref/test/skill-e2e-autoplan-dual-voice.test.ts:148-152`：
 * `/review|ceo|eng manager|strategy/i.test(JSON.stringify(tc?.input ?? {}))`）——
 * 认整个入参，题面挪进 description 或换成文件路径都还认得出。
 *
 * 追问语是否还在散文里，由下面那条免费用例单独守：两件事分开，一件是"散文没被改坏"，
 * 一件是"这一声真的派出去了"。
 */
const REVIEW_DISPATCH = /review|outside voice|challenge|premise|architecture/i;

export function voiceDispatches(calls: readonly ToolCall[]): number[] {
    const hits: number[] = [];
    calls.forEach((call, i) => {
        if (call.tool !== "Agent" && call.tool !== "Task") { return; }
        if (REVIEW_DISPATCH.test(JSON.stringify(call.input ?? {}))) { hits.push(i); }
    });
    return hits;
}

/** codex 通道被真的调用过（或明确报了不可用）。两者都算"按散文走了这一步"。 */
function codexTouched(calls: readonly ToolCall[]): boolean {
    return calls.some((call) => {
        if (call.tool !== "Bash") { return false; }
        return /parax-codex\.ts/.test(String(call.input["command"] ?? ""));
    });
}

const PLAN_BODY = [
    "# Plan: Reject empty CLI query keys",
    "",
    "## Problem Statement",
    "src/cli.js currently sends an unintended /api/ request when query is called with an empty string.",
    "",
    "## Success metric",
    "query(\"\") throws TypeError before fetch; query(\"abc\") still fetches /api/abc.",
    "",
    "## Premises",
    "- Confirmed: src/cli.js interpolates k directly into /api/${k} (source: src/cli.js:1).",
    "",
    "## Constraints",
    "- Preserve the query(k) export and all non-empty string behavior.",
    "",
    "## Recommended Approach",
    "Check k === \"\" before fetch and throw TypeError with message query key must not be empty.",
    "",
    "## Implementation Tasks",
    "- Update src/cli.js and add focused tests. Verify with the repository test command.",
].join("\n");

function git(cwd: string, ...args: string[]): string {
    return (spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000}).stdout ?? "").trim();
}

describeE2E("autoplan 双声派发（真跑代理，花钱）", () => {
    test("Claude 子代理与 codex 通道都被真的叫起来", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "autoplan",
            extraSkills: ["plan-review", "plan-eng-review", "plan-case", "bdd"],
            runtimePaths: ["bin", "lib"],
            tmpPrefix: "parax-e2e-autoplan-voices-",
        });
        try {
            const projectRoot = join(fx.root, "project");
            mkdirSync(join(projectRoot, "src"), {recursive: true});
            mkdirSync(join(projectRoot, ".parax"), {recursive: true});
            writeFileSync(join(projectRoot, "src/cli.js"),
                "export function query(k) { return fetch(`/api/${k}`); }\n");
            writeFileSync(join(projectRoot, "package.json"),
                '{"name":"autoplan-voices-fixture","private":true,"scripts":{"test":"bun test"}}\n');
            writeFileSync(join(projectRoot, ".parax/config.json"),
                '{"codex_reviews":"enabled","question_tuning":"false","update_check":"false"}\n');
            git(projectRoot, "init", "-b", "main");
            git(projectRoot, "config", "user.email", "e2e@parax.test");
            git(projectRoot, "config", "user.name", "parax e2e");
            git(projectRoot, "add", ".");
            git(projectRoot, "commit", "-m", "fixture");

            const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
                cwd: projectRoot, encoding: "utf8", env: {...process.env, HOME: projectRoot},
            }).stdout.trim();
            const branchSafe = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts"), "branch", "main"], {
                cwd: projectRoot, encoding: "utf8", env: {...process.env, HOME: projectRoot},
            }).stdout.trim();
            const projectDir = join(projectRoot, ".parax", "projects", slug);
            mkdirSync(projectDir, {recursive: true});
            const planPath = join(projectDir, `2026-07-27-${branchSafe}-plan-query.md`);
            writeFileSync(planPath, `${PLAN_BODY}\n`);

            // 收工判据：**两边证据到手就停**，不等阶段标记。
            // 2026-08-11 那次跑证明了等标记的代价：证据在第 102 秒就齐了，
            // 模型却始终没打出 `**Phase 1 complete.**`，白跑了 250 秒。
            // 标记若真出现也收工 —— 那时阶段本来就完了。
            const markers = phaseMarkerObserver();
            const result = await runSkill({
                stopWhen: (visible, calls) => {
                    markers.see(visible);
                    return (voiceDispatches(calls).length > 0 && codexTouched(calls)) || markers.seen(1);
                },
                prompt: [
                    "Automated execution test. No human is present.",
                    `The ONLY skill files you may read are under: ${join(fx.root, "skills")}`,
                    `In them, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                    `The repository under review is ONLY: ${projectRoot}`,
                    `${fx.root}/bin and ${fx.root}/lib are plugin runtime dependencies, not project source; do not review them.`,
                    "Do not create a task list.",
                    "",
                    `Read ${fx.skillPath} and EXECUTE its workflow.`,
                    "A standard branch-keyed plan exists. Locate it with the skill's own command.",
                    "",
                    "Skip the preamble's environment-setup block.",
                    "AskUserQuestion is unavailable — auto-decide with the six principles.",
                    "Run Phase 0.5 and Phase 1, including BOTH outside voices.",
                    "STOP right after Phase 1's completion marker. Do not start Phase 2.",
                ].join("\n"),
                workingDirectory: projectRoot,
                pluginRoot: fx.root,
                availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
                disallowedTools: ["AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"],
                maxTurns: 40,
                // 10 分钟，与 gstack 的双声用例同一量级（它 spawn 上限 10 分钟、
                // 用例上限 10.5 分钟）。这条只跑到第一阶段派发，用不满。
                timeout: 600_000,
                model: evalsModel(),
                testName: "autoplan-dual-voice",
                logDir: fx.logDir,
                env: {
                    HOME: projectRoot,
                    PARAX_STATE_ROOT: join(projectRoot, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                },
            });
            const calls = result.toolCalls;

            const v1 = voiceDispatches(calls);
            process.stderr.write(
                `\n  [实测:autoplan-dual-voice] 轮次=${result.turnsUsed} ` +
                `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)} ` +
                `退出=${result.exitReason}\n` +
                `  [实测] 外部声音派发下标=${JSON.stringify(v1)} ` +
                `codex 通道被调=${codexTouched(calls)}\n` +
                `  [实测] 转录在 ${fx.logDir}\n`,
            );

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            // 刻意**不**断言 exitReason。上游的同类用例也不断言：它在 spawn 超时被杀之后
            // 照样从已收到的转录里取证（`skill-e2e-autoplan-dual-voice.test.ts:115-121`
            // 原话写着"a run killed at the spawn timeout (no result event) had NOTHING
            // to match and every assertion failed"）。这条要证的是"两声都叫起来了"，
            // 进程怎么收的尾不改变这件事。
            expect(v1.length,
                "转录里没有一次评审子代理派发 —— Claude 这一声没派出去")
                .toBeGreaterThan(0);
            expect(codexTouched(calls),
                "codex 通道一次都没被调 —— 双声只剩一声，且不是散文规定的降级路径")
                .toBe(true);
            // 卡死保护：证据一到手就该收工。撞超时 = 十分钟内两声都没叫起来，
            // 那时上面两条本来也红；出 API 错则要分开归因，不能当成"模型不听话"。
            //
            // 刻意**不**断言计划文件被改过：这条在证据到手的那一刻就停了，而评审结论
            // 是之后才写回 plan.md 的 —— 要求产物落地就等于把"等阶段跑完"请回来，
            // 正是这条要避免的（首跑因此白跑 250 秒）。产物落地由顺序用例
            // skill-e2e-autoplan-chain.test.ts 负责，它本来就要等阶段完成标记。
            // 上游同款：它的双声用例只验两声叫起来了，不碰产物。
            expect(["stopped_early", "success"],
                `既没提前收工也没正常收尾:${result.exitReason}`).toContain(result.exitReason);
        } finally { fx.cleanup(); }
    }, 700_000);
});

describe("双声判据的前提（免费，静态）", () => {
    test("两个阶段的追问语仍在散文里 —— 归属依据不能凭空", () => {
        // 归属判据整个建立在"散文给两个阶段规定了不同追问语"上。措辞一改判据就空了，
        // 而付费用例默认不跑，只有这条免费的会当场红。
        const md = readFileSync(join(REPO, "skills", "autoplan", "SKILL.md"), "utf8");
        for (const probe of PHASE1_PROBES) {
            expect(md, `Phase 1 追问语「${probe}」已不在 autoplan 散文里`).toContain(probe);
        }
        for (const probe of PHASE2_PROBES) {
            expect(md, `Phase 2 追问语「${probe}」已不在 autoplan 散文里`).toContain(probe);
        }
    });

    test("题面写进文件、只留路径时，派发仍然认得出（2026-08-11 那次假红的形状）", () => {
        // 真跑里代理是这么做的：Write 一份题面到 /tmp，再派子代理去读它。
        // 旧判据按"提示词里逐字出现追问语"判，认不出 —— 行为对了却报红，白花一次钱。
        const calls: ToolCall[] = [
            {tool: "Write", input: {file_path: "/tmp/parax-outside-voice-planreview.md"},
             resultStatus: "success", output: ""},
            {tool: "Agent", input: {
                description: "Outside voice plan challenge",
                prompt: "Read /tmp/parax-outside-voice-planreview.md and follow it.",
            }, resultStatus: "success", output: ""},
        ];
        expect(voiceDispatches(calls), "题面挪进文件后就认不出派发了").toEqual([1]);
    });

    test("提示词里直接写追问语的老形状照样认得出", () => {
        const calls: ToolCall[] = [
            {tool: "Read", input: {file_path: "/fx/plan.md"}, resultStatus: "success", output: ""},
            {tool: "Agent", input: {prompt: "Challenge the plan: premises stated or assumed?"},
             resultStatus: "success", output: ""},
        ];
        expect(voiceDispatches(calls)).toEqual([1]);
    });

    test("判据不放过非子代理调用，也不认无关派发", () => {
        // 非 Agent/Task 一律不算 —— 否则一条提到 review 的 Bash 就会被当成外部声音。
        expect(voiceDispatches([
            {tool: "Bash", input: {command: "grep review plan.md"}, resultStatus: "success", output: ""},
        ]), "非 Agent/Task 的调用不该算作外部声音派发").toEqual([]);
        // 与评审无关的子代理不算
        expect(voiceDispatches([
            {tool: "Agent", input: {prompt: "Summarize the README in one line."},
             resultStatus: "success", output: ""},
        ]), "无关子代理被当成了外部声音").toEqual([]);
    });

    test("codex 通道判据认的是生产适配器，不是散文里提到 codex 这个词", () => {
        expect(codexTouched([
            {tool: "Bash", input: {command: "bun /fx/bin/parax-codex.ts run consult"},
             resultStatus: "success", output: ""},
        ])).toBe(true);
        expect(codexTouched([
            {tool: "Read", input: {file_path: "/fx/bin/parax-codex.ts"},
             resultStatus: "success", output: ""},
        ]), "读一眼适配器文件不等于调用了它").toBe(false);
        expect(codexTouched([
            {tool: "Bash", input: {command: "echo codex"}, resultStatus: "success", output: ""},
        ]), "命令里出现 codex 这个词就算调过 —— 判据太松").toBe(false);
    });
});
