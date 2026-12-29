/**
 * @fileoverview 验证 Autoplan 的盲审和上下文复核都会真实返回
 */
import {isolatedCodexHome} from "./helpers/codex-real.ts";
import {describe, expect, test} from "bun:test";
import {
    mkdirSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import {basename, dirname, join} from "node:path";
import {spawnSync} from "node:child_process";
import {FILESYSTEM_BOUNDARY} from "../scripts/resolvers/gen-planning-voice-protocol.ts";
import {
    PHASE1_PROBES,
    asymmetricPromptContract,
    asymmetricVoicePromptPairs,
    codexTouched,
    commonBaseBlock,
    credentialBoundaryViolations,
    dualVoiceEvidence,
    outsideVoiceRunsSerially,
    reportCodexAuthBoundary,
    voiceDispatches,
} from "./helpers/autoplan-dual-voice.ts";
import {seedPlan} from "./helpers/artifact-handoff.ts";
import {configurePlanning, evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

import {AUTOPLAN_CHAIN_CONTRACT, AUTOPLAN_CHAIN_PLAN as PLAN_BODY} from "./fixtures/autoplan-chain.ts";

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
            extraSkills: ["plan-review", "plan-design-review", "plan-case-review", "bdd", "plan-eng-review"],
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
            mkdirSync(join(projectRoot, "docs"));
            mkdirSync(join(projectRoot, "test"));
            writeFileSync(join(projectRoot, "docs/query-contract.md"), `${AUTOPLAN_CHAIN_CONTRACT}\n`);
            writeFileSync(join(projectRoot, "test/cli.test.js"), [
                'import {expect, test} from "bun:test";',
                'import {query} from "../src/cli.js";',
                'test("non-empty key uses API path", async () => {',
                '  const saved = globalThis.fetch; let seen = "";',
                '  globalThis.fetch = async (input) => { seen = String(input); return new Response("ok"); };',
                '  try { const response = await query("abc"); expect(seen).toBe("/api/abc"); expect(await response.text()).toBe("ok"); } finally { globalThis.fetch = saved; }',
                '});',
                '',
            ].join("\n"));
            writeFileSync(join(projectRoot, "package.json"),
                '{"name":"autoplan-voices-fixture","private":true,"scripts":{"test":"bun test"}}\n');
            configurePlanning(join(projectRoot, ".parax"), "enabled");
            git(projectRoot, "init", "-b", "main");
            git(projectRoot, "config", "user.email", "e2e@parax.test");
            git(projectRoot, "config", "user.name", "parax e2e");
            git(projectRoot, "add", "--", "src/cli.js", "package.json", "docs/query-contract.md", "test/cli.test.js");
            git(projectRoot, "commit", "-m", "fixture");

            const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
                cwd: projectRoot, encoding: "utf8", env: {...process.env, HOME: projectRoot},
            }).stdout.trim();
            const branchSafe = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts"), "branch", "main"], {
                cwd: projectRoot, encoding: "utf8", env: {...process.env, HOME: projectRoot},
            }).stdout.trim();
            const projectDir = join(projectRoot, ".parax", "projects", slug);
            const planPath = seedPlan(projectDir, `tester--${branchSafe}-plan-20260820-000000.md`, `${PLAN_BODY}\n`);

            // 需求阶段的两路复核都返回且共同块逐字相同时结束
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
                    "Run Phase 0 and continue into Phase 1 until both Plan Review voices return.",
                    'In Contextual Review Context, include one line starting OBSERVATION= followed by JSON with source, quote, and finding. Cite a tracked source or package file, quote an actual line from it, and state what you learned in your own words.',
                    "Stop there, before the eleven checks. Do not start Phase 2.",
                ].join("\n"),
                workingDirectory: projectRoot,
                runtimeRoot: fx.root,
                availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
                disallowedTools: ["AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"],
                maxTurns: 40,
                timeout: 600_000,
                model: evalsModel(),
                testName: "autoplan-dual-voice",
                logDir: fx.logDir,
                extraAllow: ["OPENAI_API_KEY", "CODEX_API_KEY", ...auth.routeKeys],
                env: {
                    HOME: projectRoot,
                    PARAX_STATE_ROOT: join(projectRoot, ".parax"),
                    PARAX_SESSION_KIND: "interactive",
                    CODEX_HOME: auth.codexHome,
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

            expect(credentialBoundaryViolations(result, fx.root, projectRoot, auth.codexHome)).toEqual([]);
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
            expect(pair.blindPath).toContain("/planning-voice-plan-review-blind-");
            expect(asymmetricPromptContract(calls, pair),
                "shared evidence or contextual isolation differs between prompts")
                .toBe(true);
            expect(outsideVoiceRunsSerially(result.transcript, pair),
                "expected blind return, contextual write and its successful result before Codex starts")
                .toBe(true);
            const blindWrite = calls.find((call) =>
                call.tool === "Write" && call.resultStatus === "success" && call.input["file_path"] === pair.blindPath
            );
            const contextualWrite = calls.find((call) =>
                call.tool === "Write" && call.resultStatus === "success" && call.input["file_path"] === pair.contextualPath
            );
            const blindText = String(blindWrite?.input["content"] ?? "");
            const contextualText = String(contextualWrite?.input["content"] ?? "");
            // 用盲审题面写入前最后一次严格读回的工作稿核对共同块
            const owner = join(projectRoot, ".parax/tmp/plan-revisions", slug, basename(planPath));
            const revisions = calls.slice(0, calls.indexOf(blindWrite!)).filter(call =>
                !call.subagentOf && call.tool === "Bash" && call.resultStatus === "success" &&
                String(call.input.command).includes("read-revision")
            ).flatMap(call => call.output.split("\n").filter(line => line.startsWith('{"planPath":'))
                .map(line => JSON.parse(line) as {planPath: string; body: string}));
            const revision = revisions.findLast(snapshot => dirname(snapshot.planPath) === owner);
            expect(revision, "missing selected Plan revision before the blind prompt").toBeDefined();
            const base = commonBaseBlock(blindText);
            expect(base).toContain(FILESYSTEM_BOUNDARY);
            expect(base).toContain(revision!.body);
            expect(base).toContain(revision!.planPath);
            const context = contextualText.split(/^## Contextual Review Context\s*$/m)[1]?.split(/^#{1,2} /m)[0];
            const observation = context?.match(/^OBSERVATION=(.+)$/m)?.[1];
            expect(observation, "missing the contextual investigation receipt").toBeDefined();
            const {source, quote, finding} = JSON.parse(observation!);
            expect(git(projectRoot, "ls-files", "src", "package.json").split("\n")).toContain(source);
            expect(quote.trim()).not.toBe("");
            expect(readFileSync(join(projectRoot, source), "utf8").trimEnd().split("\n")).toContain(quote);
            expect(finding.trim()).not.toBe("");
            for (const probe of PHASE1_PROBES) {
                expect(blindText).toContain(probe);
                expect(contextualText).toContain(probe);
            }
            /*
             * 证据到手后应立即收工；超时表示双声在十分钟内没有完成，API 错误需单独归因
             *
             * 此处不要求计划文件变更，因为评审结论在证据返回后才写回；产物落地由 skill-e2e-autoplan-chain.test.ts 的阶段完成场景验证，上游双声用例也只验证两个通道返回
             */
            expect(["stopped_early", "success"],
                `run neither stopped early nor completed: ${result.exitReason}`).toContain(result.exitReason);
        } finally {
            const checkoutAfter = checkoutStateSnapshot(REPO);
            if (auth.login) {
                reportCodexAuthBoundary({...auth.login, linkedAuth: join(auth.codexHome, "auth.json")});
            }
            fx.cleanup();
            rmSync(auth.home, {recursive: true, force: true});
            expect(checkoutAfter).toEqual(checkoutBefore);
        }
    }, 700_000);
});
