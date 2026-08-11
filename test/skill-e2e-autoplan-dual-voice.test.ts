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
 * 派发给外部声音子代理的调用下标，按阶段归属。
 *
 * 不用模型自撰的 `description`（实测是 "Outside voice challenge for plan-review
 * phase"，好看但下一轮可能换个说法）—— 追问语由散文规定，稳得多。
 * 阈值取 2 条而非全中，给模型改写措辞留余地。
 */
export function voiceDispatches(calls: readonly ToolCall[], probes: readonly string[]): number[] {
    const hits: number[] = [];
    calls.forEach((call, i) => {
        if (call.tool !== "Agent" && call.tool !== "Task") { return; }
        const prompt = String(call.input["prompt"] ?? "");
        if (probes.filter((p) => prompt.includes(p)).length >= 2) { hits.push(i); }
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

            // 收工判据：Phase 1 的完成标记一出现就停。双声都在 Phase 1 之内派出去，
            // 再往后跑（Phase 2、最终闸、plan-case）拿不到任何额外的双声证据，
            // 却要多花十几分钟 —— gstack 明写了这一点，理由见文件头。
            const markers = phaseMarkerObserver();
            const result = await runSkill({
                stopWhen: (visible) => {
                    markers.see(visible);
                    return markers.seen(1);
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

            const v1 = voiceDispatches(calls, PHASE1_PROBES);
            process.stderr.write(
                `\n  [实测:autoplan-dual-voice] 轮次=${result.turnsUsed} ` +
                `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n` +
                `  [实测] Phase1 外部声音派发下标=${JSON.stringify(v1)} ` +
                `codex 通道被调=${codexTouched(calls)}\n` +
                `  [实测] 转录在 ${fx.logDir}\n`,
            );

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            // 正常路径是拿到 Phase 1 标记就收工；模型自己收尾也算。撞超时说明
            // 十分钟内连第一阶段都没跑完，那是该报的失败。
            expect(["stopped_early", "success"],
                `既没提前收工也没正常收尾:${result.exitReason}`).toContain(result.exitReason);
            expect(v1.length,
                "转录里找不到带 Phase 1 追问语的子代理派发 —— Claude 这一声没派出去")
                .toBeGreaterThan(0);
            expect(codexTouched(calls),
                "codex 通道一次都没被调 —— 双声只剩一声，且不是散文规定的降级路径")
                .toBe(true);
            // 计划文件被改过 = 这一声真的落到了产物上，不只是把子代理叫起来。
            expect(readFileSync(planPath, "utf8"),
                "计划一个字没变 —— Phase 1 的发现没落地").not.toBe(`${PLAN_BODY}\n`);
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

    test("外部声音的阶段归属不会互相串台", () => {
        const agent = (prompt: string): ToolCall =>
            ({tool: "Agent", input: {prompt}, resultStatus: "success", output: ""});
        const calls: ToolCall[] = [
            ({tool: "Read", input: {file_path: "/fx/plan.md"}, resultStatus: "success", output: ""}),
            agent("Read plan.md. premises stated or assumed? Right problem? 6-month regret?"),  // 1
            agent("Read plan.md. Architecture sound? Coupling? Test gaps? Security surface?"),  // 2
        ];
        expect(voiceDispatches(calls, PHASE1_PROBES)).toEqual([1]);
        expect(voiceDispatches(calls, PHASE2_PROBES)).toEqual([2]);
        // 非子代理调用不算 —— 键也用 prompt，否则这条会因为"没有 prompt 键"而通过，
        // 根本验不到工具过滤。
        expect(voiceDispatches([
            ({tool: "Bash", input: {prompt: "Architecture sound? Coupling? Test gaps?"},
              resultStatus: "success", output: ""}),
        ], PHASE2_PROBES), "非 Agent/Task 的调用不该算作外部声音派发").toEqual([]);
        // 只沾一条不算 —— 阈值是 2，挡住顺带提一句的情况
        expect(voiceDispatches([agent("just check: Right problem?")], PHASE1_PROBES)).toEqual([]);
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
