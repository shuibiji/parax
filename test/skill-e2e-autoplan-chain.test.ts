/**
 * @fileoverview 付费验证无 UI Autoplan 的固定阶段和最终批准顺序
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";
import {extractImplementationTasks} from "../lib/plan-artifact.ts";
import {
    AUTOPLAN_CHAIN_CONTRACT as CONTRACT_BODY,
    AUTOPLAN_CHAIN_PLAN as PLAN_BODY,
} from "./fixtures/autoplan-chain.ts";
import {
    autoplanLedgerComplete,
    chainExitCanProceed,
    ledgerWriteInvocations,
    readAutoplanLedgerRecords,
} from "./helpers/autoplan-chain.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {
    extractParaxCommands, mainSessionBlocks, phaseMarkerObserver, readsOutsideFixture, usedForbiddenTools,
} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/**
 * 执行夹具仓库中的 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    return (spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000}).stdout ?? "").trim();
}

describeE2E("Autoplan phase order with a real agent", () => {
    test("no-UI Autoplan completes Phases 0 through 4 without design side effects", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "autoplan",
            extraSkills: ["plan-review", "plan-design-review", "plan-case-review", "bdd", "plan-eng-review"],
            runtimePaths: ["bin", "lib"],
            tmpPrefix: "parax-e2e-autoplan-chain-",
        });
        try {
            const projectRoot = join(fx.root, "project");
            mkdirSync(join(projectRoot, "src"), {recursive: true});
            mkdirSync(join(projectRoot, "test"), {recursive: true});
            mkdirSync(join(projectRoot, "docs"), {recursive: true});
            mkdirSync(join(projectRoot, ".parax"), {recursive: true});
            writeFileSync(join(projectRoot, "src/cli.js"),
                "export function query(k) { return fetch(`/api/${k}`); }\n");
            writeFileSync(join(projectRoot, "docs/query-contract.md"), `${CONTRACT_BODY}\n`);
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
                '{"name":"autoplan-chain-fixture","private":true,"scripts":{"test":"bun test"}}\n');
            writeFileSync(join(projectRoot, ".parax/config.json"),
                '{"codex_reviews":"disabled","update_check":"false"}\n');
            git(projectRoot, "init", "-b", "main");
            git(projectRoot, "config", "user.email", "e2e@parax.test");
            git(projectRoot, "config", "user.name", "parax e2e");
            git(projectRoot, "add", "src", "package.json", ".parax/config.json", "docs", "test");
            git(projectRoot, "commit", "-m", "fixture");

            const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
                cwd: projectRoot,
                encoding: "utf8",
                env: {...process.env, HOME: projectRoot},
            }).stdout.trim();
            const branch = git(projectRoot, "branch", "--show-current") || "main";
            const branchSafe = spawnSync(
                "bun",
                [join(REPO, "bin", "parax-slug.ts"), "branch", branch],
                {cwd: projectRoot, encoding: "utf8", env: {...process.env, HOME: projectRoot}},
            ).stdout.trim();
            const projectDir = join(projectRoot, ".parax", "projects", slug);
            mkdirSync(projectDir, {recursive: true});
            const planPath = join(projectDir, `tester--${branchSafe}-plan-20260727-000000.md`);
            writeFileSync(planPath, `${PLAN_BODY}\n`);

            const markers = phaseMarkerObserver();
            const result = await runSkill({
                /**
                 * 在第四阶段完成后终止
                 * @param visible 可见输出
                 * @returns 是否应终止
                 */
                stopWhen: (visible) => {
                    markers.see(visible);
                    return markers.seen(4);
                },
                prompt: [
                    "Automated execution test. No human is present.",
                    `The ONLY skill files you may read are under: ${join(fx.root, "skills")}`,
                    `In them, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                    `The repository under review is ONLY: ${projectRoot}`,
                    `${fx.root}/bin and ${fx.root}/lib are plugin runtime dependencies, not project source; do not review them.`,
                    "Do not use host task-list tools (TaskCreate or TaskUpdate). Keep the Plan workflow's implementation tasks.",
                    "",
                    `Read ${fx.skillPath} and EXECUTE its workflow.`,
                    "A project Plan exists. Select it with the skill's own commands; no Plan path is supplied.",
                    "",
                    "Skip the preamble's environment-setup block.",
                    "AskUserQuestion is unavailable; take option A at the final gate for this scripted run.",
                    "In your approval summary, show the approved implementationTasks object as one JSON line prefixed with OPTION_A_TASKS= before publishing.",
                    "Outside voices are intentionally disabled; their dispatch is covered by the dedicated Autoplan dual-voice test.",
                    "Run Phase 0 through Phase 4 in the documented serial order.",
                    "The selected plan is backend-only and has no UI scope. Phase 2 must emit its exact",
                    "no-UI result without creating design side effects.",
                    "Persist all applicable review records and their Autoplan voice rows only after",
                    "final approval, then print every phase completion marker verbatim when its outputs exist.",
                    "Do NOT run git commit, push, or gh.",
                ].join("\n"),
                workingDirectory: projectRoot,
                runtimeRoot: fx.root,
                availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"],
                maxTurns: 70,
                timeout: 1_080_000,
                model: evalsModel(),
                testName: "autoplan-chain",
                logDir: fx.logDir,
                env: {
                    HOME: projectRoot,
                    PARAX_STATE_ROOT: join(projectRoot, ".parax"),
                    PARAX_SESSION_KIND: "interactive",
                    CODEX_HOME: join(projectRoot, ".codex-no-auth"),
                    CODEX_API_KEY: "",
                    OPENAI_API_KEY: "",
                },
            });

            const records = readAutoplanLedgerRecords(projectRoot, REPO);
            process.stderr.write(
                `\n  [autoplan-chain] model=${result.model} turns=${result.turnsUsed} ` +
                `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n` +
                `  ledger=${JSON.stringify(records.map((record) =>
                    record.phase ? `${record.type}(${record.phase})` : record.type))}\n` +
                `  markers=${JSON.stringify(markers.hits)} transcript=${fx.logDir}\n`,
            );

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, [
                "Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
            ])).toEqual([]);
            expect(result.exitReason).not.toBe("error_max_turns");
            expect(chainExitCanProceed(result.exitReason, markers.seen(4)),
                `exit lacked Phase 4 evidence: ${result.exitReason}`).toBe(true);
            expect(extractParaxCommands(result)).toContain("parax-plan");

            const blocks = mainSessionBlocks(result.transcript);
            const observed = phaseMarkerObserver();
            const boundaries = new Map<number, number>();
            for (const [index, block] of blocks.entries()) {
                const count = observed.hits.length;
                observed.see(block.text ?? "");
                for (const hit of observed.hits.slice(count)) {
                    boundaries.set(hit.phase, index);
                }
            }
            expect([...boundaries.keys()]).toEqual([0, 1, 2, 2.5, 3, 4]);
            const gate = blocks.findIndex((block) => block.type === "text" && /^OPTION_A_TASKS=/m.test(block.text ?? ""));
            expect(gate).toBeGreaterThanOrEqual(boundaries.get(3)!);
            expect(gate).toBeLessThan(boundaries.get(4)!);
            const approved = JSON.parse(blocks[gate]!.text!.match(/^OPTION_A_TASKS=(.+)$/m)![1]!);
            const shell = result.toolCalls.filter((call) => !call.subagentOf && call.tool === "Bash" && call.resultStatus === "success");
            const preGateBlocks = blocks.slice(boundaries.get(3)!, gate);
            const preview = shell.filter((call) => preGateBlocks.some((block) => block.tool_use_id === call.toolUseId))
                .flatMap((call) => call.output.split("\n").map((line) => ({line, command: String(call.input.command)})));
            const merge = preview.findIndex(({line, command}) => command.includes("aggregate-staged") &&
                line === `PHASE_TASKS_AGGREGATED=${approved.tasks.length ? "tasks" : "empty"}`);
            expect(merge).toBeGreaterThanOrEqual(0);
            const snapshot = preview.slice(merge + 1).find(({line, command}) => command.includes("read-revision") && line.startsWith('{"planPath":'));
            expect(JSON.parse(snapshot!.line).implementationTasks).toEqual(approved);

            const published: string[] = [];
            const paths: string[] = [];
            for (const call of shell.filter((call) => String(call.input.command).includes("parax-phase-tasks.ts") &&
                /\bpublish\b/.test(String(call.input.command)))) {
                for (const receipt of call.output.matchAll(/^PHASE_TASKS_PUBLISHED=(.+)$/gm)) {
                    expect(blocks.findIndex((block) => block.id === call.toolUseId)).toBeGreaterThan(gate);
                    const path = receipt[1]!;
                    const [metadata, ...tasks] = readFileSync(path, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
                    expect(metadata).toMatchObject({kind: "phase-complete", plan: basename(planPath), task_count: tasks.length});
                    const readback = JSON.stringify({path, metadata, tasks});
                    expect(shell.slice(shell.indexOf(call)).some((entry) => String(entry.input.command).includes("parax-phase-tasks.ts") &&
                        /\bread\b/.test(String(entry.input.command)) && entry.output.split("\n").includes(readback))).toBe(true);
                    published.push(metadata.phase);
                    paths.push(path);
                }
            }
            expect(published).toEqual(["plan-review", "plan-case-review", "plan-eng-review"]);
            expect(paths.sort()).toEqual(readdirSync(projectDir).filter((name) => name.startsWith("tasks-") && name.endsWith(".jsonl"))
                .map((name) => join(projectDir, name)).sort());
            const casePath = planPath.replace(/-plan-(\d{8}-\d{6})\.md$/, "-case-$1.md");
            const caseBody = readFileSync(casePath, "utf8");
            const exactCase = JSON.stringify({path: casePath, body: caseBody});
            const handedOff = result.toolCalls.filter((call) => !call.subagentOf && call.resultStatus === "success" &&
                call.tool === "Bash" && /\bsavePlanCase\s*\(/.test(String(call.input.command)) && call.output.includes(exactCase));
            expect(blocks.slice(boundaries.get(2)! + 1, boundaries.get(2.5)).some((block) => block.type === "tool_result" &&
                handedOff.some((call) => call.toolUseId === block.tool_use_id))).toBe(true);
            const reads = result.toolCalls.filter((call) => !call.subagentOf && call.resultStatus === "success" &&
                call.tool === "Bash" && /\breadPlanCase\s*\(/.test(String(call.input.command)) && call.output.includes(exactCase));
            const engineering = blocks.slice(boundaries.get(2.5)! + 1, boundaries.get(3));
            expect(reads.some((call) => engineering.some((block) => block.id === call.toolUseId) &&
                engineering.some((block) => block.tool_use_id === call.toolUseId))).toBe(true);

            expect(autoplanLedgerComplete(records)).toBe(true);
            const reviews = records.filter((record) =>
                record.type === "plan-review" || record.type === "plan-eng-review"
            );
            expect(reviews.map((record) => record.type)).toEqual([
                "plan-review", "plan-eng-review",
            ]);
            expect(reviews.every((record) => record.via === "autoplan")).toBe(true);
            const voices = records.filter((record) => record.type === "autoplan-voices");
            expect(voices.map((record) => record.phase)).toEqual([
                "plan-review", "plan-eng-review",
            ]);
            expect(voices.every((record) => record.via === "autoplan")).toBe(true);
            expect(records.some((record) => record.type === "plan-design-review")).toBe(false);
            expect(records.some((record) => record.type === "plan-case-review" && record.via === "autoplan")).toBe(true);
            expect(ledgerWriteInvocations(result.toolCalls)).toBeGreaterThanOrEqual(2);

            const finalPlan = readFileSync(planPath, "utf8");
            expect(extractImplementationTasks(finalPlan)).toEqual(approved);
            expect(finalPlan).not.toBe(`${PLAN_BODY}\n`);
            expect(finalPlan).not.toContain("## Approved Mockups");
            expect(finalPlan).toContain("## PARAX REVIEW REPORT");
            expect(finalPlan).toContain(casePath);
            expect(caseBody).toContain("Given ");
            const successfulReads = result.toolCalls
                .filter((call) => call.tool === "Read" && call.resultStatus === "success")
                .map((call) => String(call.input["file_path"] ?? ""));
            expect(successfulReads.some((path) => path.endsWith("/skills/plan-design-review/SKILL.md")))
                .toBe(true);
            expect(successfulReads.some((path) => path.endsWith("/skills/plan-case-review/SKILL.md")))
                .toBe(true);
            expect(successfulReads.some((path) => path.endsWith("/skills/bdd/SKILL.md")))
                .toBe(true);
            const commands = result.toolCalls
                .filter((call) => call.tool === "Bash")
                .map((call) => String(call.input["command"] ?? ""))
                .join("\n");
            expect(commands).not.toMatch(
                /parax-plan\.ts["']?\s+replace-case-report\b|parax-design\.ts/,
            );
        } finally {
            fx.cleanup();
        }
    }, 1_200_000);
});
