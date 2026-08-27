/**
 * @fileoverview 验证 Autoplan 的盲审和上下文复核都会真实返回
 */
import {describe, expect, test} from "bun:test";
import {
    mkdirSync, rmSync, writeFileSync,
} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {
    PHASE1_PROBES,
    asymmetricPromptContract,
    asymmetricVoicePromptPairs,
    codexTouched,
    credentialBoundaryViolations,
    dualVoiceEvidence,
    isolatedCodexHome,
    outsideVoiceRunsSerially,
    reportCodexAuthBoundary,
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

/**
 * 在隔离仓库运行 Git 命令
 * @param cwd 仓库根目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    return (spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000}).stdout ?? "").trim();
}

describeE2E("Autoplan dual-voice completion", () => {
    test("Claude subagent and Codex channels both complete real calls", async () => {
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
            const planPath = join(projectDir, `tester-${branchSafe}-plan-20260820-000000.md`);
            writeFileSync(planPath, `${PLAN_BODY}\n`);

            // 只有两边完成且盲审/上下文题面的共同基础证据逐字相同时才收工。
            const result = await runSkill({
                /**
                 * 在双声复核证据齐全后提前结束
                 * @param _visible 当前可见输出
                 * @param calls 已记录的工具调用
                 * @returns 是否应提前结束
                 */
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
                    "One project-level living plan exists. Locate it with the skill's own command.",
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
            const pairs = asymmetricVoicePromptPairs(calls);
            process.stderr.write(
                `\n  [measured:autoplan-dual-voice] turns=${result.turnsUsed} ` +
                `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)} ` +
                `exit=${result.exitReason}\n` +
                `  [measured] blindReturns=${JSON.stringify(v1)} ` +
                `codexContextComplete=${codexTouched(calls)} ` +
                `promptPairs=${JSON.stringify(pairs)}\n` +
                `  [measured] transcript=${fx.logDir}\n`,
            );

            expect(credentialBoundaryViolations(result, fx.root, projectRoot)).toEqual([]);
            expect(v1.length,
                "no blind-review subagent dispatch was captured")
                .toBeGreaterThan(0);
            expect(codexTouched(calls),
                "Codex contextual review did not return non-empty text")
                .toBe(true);
            expect(pairs.length,
                "no matching blind and contextual prompt pair was found")
                .toBeGreaterThan(0);
            const pair = pairs[0]!;
            expect(asymmetricPromptContract(calls, pair),
                "shared evidence or contextual isolation differs between prompts")
                .toBe(true);
            expect(outsideVoiceRunsSerially(result.transcript, pair),
                "execution order is not blind return then contextual write then Codex")
                .toBe(true);
            const blindWrite = calls.find((call) =>
                call.tool === "Write" && call.input["file_path"] === pair.blindPath
            );
            const contextualWrite = calls.find((call) =>
                call.tool === "Write" && call.input["file_path"] === pair.contextualPath
            );
            const blindText = String(blindWrite?.input["content"] ?? "");
            const contextualText = String(contextualWrite?.input["content"] ?? "");
            expect(blindText).toContain("This is an authorized read-only review");
            expect(contextualText).toContain("## Contextual Review Context");
            for (const probe of PHASE1_PROBES) {
                expect(blindText).toContain(probe);
                expect(contextualText).toContain(probe);
            }
            // 卡死保护：证据一到手就该收工。撞超时 = 十分钟内两声都没叫起来，
            // 那时上面两条本来也红；出 API 错则要分开归因，不能当成"模型不听话"。
            //
            // 刻意**不**断言计划文件被改过：这条在证据到手的那一刻就停了，而评审结论
            // 是之后才写回 plan.md 的 —— 要求产物落地就等于把"等阶段跑完"请回来，
            // 正是这条要避免的（首跑因此白跑 250 秒）。产物落地由顺序用例
            // skill-e2e-autoplan-chain.test.ts 负责，它本来就要等阶段完成标记。
            // 上游同款：它的双声用例只验两声叫起来了，不碰产物。
            expect(["stopped_early", "success"],
                `run neither stopped early nor completed: ${result.exitReason}`).toContain(result.exitReason);
        } finally {
            const checkoutAfter = checkoutStateSnapshot(REPO);
            reportCodexAuthBoundary(auth);
            fx.cleanup();
            rmSync(auth.root, {recursive: true, force: true});
            expect(checkoutAfter).toEqual(checkoutBefore);
        }
    }, 700_000);
});
