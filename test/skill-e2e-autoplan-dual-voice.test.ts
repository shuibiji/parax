/**
 * @fileoverview autoplan 的**双声返回**：Claude 子代理与 codex 都完成一次外部评审。
 * 真跑代理，花钱。
 *
 * Tier: periodic · Cost: paid · Method: 真代理 + 拿到两声已完成和共享题面证据立即收工。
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
 * parax 同样不等 Phase 1 产物，但按本仓库的双声硬规则加强了收工条件：前台 Agent
 * 必须返回，Codex 必须成功返回非空正文，而且两边必须引用同一个留存的题面文件。
 * 评审一完成就收工，仍不必等待后续改写计划和阶段标记。
 *
 * ## 这条**不**证明什么
 *
 * 不证明外部声音说得对，也不证明阶段跑完了。它只证明两个通道都成功完成一次调用，
 * 且两边收到同一份题面。生产流程允许 Codex 不可用时降级，但那不是“双声成功”，
 * 本用例不会拿降级冒充覆盖。评审质量由 finding-floor 那两条负责，阶段顺序由
 * skill-e2e-autoplan-chain.test.ts 负责。
 */
import {describe, expect, test} from "bun:test";
import {
    existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {
    PHASE1_PROBES,
    codexTouched,
    credentialBoundaryViolations,
    dualVoiceEvidence,
    isolatedCodexHome,
    sharedVoicePromptFiles,
    voiceDispatches,
} from "./helpers/autoplan-dual-voice.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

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

describeE2E("autoplan 双声返回（真跑代理，花钱）", () => {
    test("Claude 子代理与 codex 通道都被真的叫起来", async () => {
        const auth = isolatedCodexHome("parax-e2e-autoplan-codex-");
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "autoplan",
            extraSkills: ["plan-review", "plan-eng-review", "plan-case", "bdd"],
            runtimePaths: ["bin", "lib"],
            tmpPrefix: "parax-e2e-autoplan-voices-",
        });
        const checkoutBefore = checkoutStateSnapshot(REPO);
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

            // 只有两边完成且逐字读取同一题面时才收工，阶段完成标记不能替代任一声音。
            const result = await runSkill({
                stopWhen: (_visible, calls) => dualVoiceEvidence(calls),
                prompt: [
                    "Automated execution test. No human is present.",
                    `The ONLY skill files you may read are under: ${join(fx.root, "skills")}`,
                    `In them, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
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
                runtimeRoot: fx.root,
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
                    CODEX_HOME: auth.home,
                },
            });
            const calls = result.toolCalls;

            const v1 = voiceDispatches(calls);
            const sharedPaths = sharedVoicePromptFiles(calls);
            process.stderr.write(
                `\n  [实测:autoplan-dual-voice] 轮次=${result.turnsUsed} ` +
                `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)} ` +
                `退出=${result.exitReason}\n` +
                `  [实测] 外部声音返回下标=${JSON.stringify(v1)} ` +
                `codex 通道完成=${codexTouched(calls)} ` +
                `共享题面=${JSON.stringify(sharedPaths)}\n` +
                `  [实测] 转录在 ${fx.logDir}\n`,
            );

            expect(credentialBoundaryViolations(result, fx.root, projectRoot)).toEqual([]);
            // 这条会在两路派发证据齐全时主动收工，因此下面既验派发，也验退出确实是
            // `stopped_early`（或代理恰好同步正常结束）。timeout / API error 不能拿已有
            // 半截转录冒充一次完整、可归因的通过。
            expect(v1.length,
                "转录里没有一次评审子代理派发 —— Claude 这一声没派出去")
                .toBeGreaterThan(0);
            expect(codexTouched(calls),
                "codex run review high 没有成功返回非空评审正文")
                .toBe(true);
            expect(sharedPaths.length,
                "两路声音没有引用同一个 planning-voice-*.md，题面可能被分别重组")
                .toBeGreaterThan(0);
            const sharedPrompt = sharedPaths[0] ?? "";
            expect(existsSync(sharedPrompt), `共享题面文件不存在:${sharedPrompt}`).toBe(true);
            const sharedText = readFileSync(sharedPrompt, "utf8");
            expect(sharedText).toContain("This is an authorized read-only review");
            for (const probe of PHASE1_PROBES) { expect(sharedText).toContain(probe); }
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
        } finally {
            const authMtimeAfter = statSync(auth.sourceAuth).mtimeMs;
            const checkoutAfter = checkoutStateSnapshot(REPO);
            fx.cleanup();
            rmSync(auth.root, {recursive: true, force: true});
            expect(authMtimeAfter, "Codex wrote through the temporary auth.json symlink")
                .toBe(auth.sourceAuthMtimeMs);
            expect(checkoutAfter).toEqual(checkoutBefore);
        }
    }, 700_000);
});
