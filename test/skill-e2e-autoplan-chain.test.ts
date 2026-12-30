/**
 * @fileoverview 付费验证无 UI Autoplan 的固定阶段和最终批准顺序
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
import {basename, join, normalize} from "node:path";
import {execFileSync} from "node:child_process";
import {sanitizeBranch} from "../lib/git-repo.ts";
import {extractImplementationTasks, readStoredPlan, replaceImplementationTasks, type ImplementationTaskDraft} from "../lib/services/plan.ts";
import {readRestore} from "../lib/services/plan-restore.ts";
import {projectRows, seedPlan} from "./helpers/artifact-handoff.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {storedCase} from "./helpers/case-review-fixture.ts";
import {
    AUTOPLAN_CHAIN_CONTRACT as CONTRACT_BODY,
    AUTOPLAN_CHAIN_PLAN as PLAN_BODY,
} from "./fixtures/autoplan-chain.ts";
import {readAutoplanLedgerRecords} from "./helpers/autoplan-chain.ts";
import {configurePlanning, evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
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
    return execFileSync("git", args, {cwd, encoding: "utf8", timeout: 20_000}).trim();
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
            const state = join(projectRoot, ".parax");
            configurePlanning(state, "disabled");
            git(projectRoot, "init", "-b", "main");
            git(projectRoot, "config", "user.email", "e2e@parax.test");
            git(projectRoot, "config", "user.name", "parax e2e");
            git(projectRoot, "add", "src", "package.json", "docs", "test");
            git(projectRoot, "commit", "-m", "fixture");

            const options = {cwd: projectRoot, encoding: "utf8" as const, env: {...process.env, HOME: projectRoot, PARAX_STATE_ROOT: state}};
            const slugScript = join(fx.root, "bin", "parax-slug.ts");
            const slug = execFileSync("bun", [slugScript], options).trim();
            const branch = git(projectRoot, "branch", "--show-current");
            const branchSafe = sanitizeBranch(branch);
            const projectDir = join(state, "projects", slug);
            const planPath = seedPlan(projectDir, `tester--${branchSafe}-plan-20260727-000000.md`, `${PLAN_BODY}\n`, branch);
            /**
             * 通过正式命令按主键读取本次发布的产物
             * @param script 产物命令
             * @param id 任务批次或清单主键
             */
            const readArtifact = (script: string, id: string) => JSON.parse(execFileSync(process.execPath,
                [join(fx.root, "bin", script), "read", id], {cwd: projectRoot, encoding: "utf8",
                    env: {...process.env, HOME: projectRoot, PARAX_STATE_ROOT: state}}));

            const original = readStoredPlan(state, planPath).body;
            const markers = phaseMarkerObserver();
            const approvedInputs = new Map<string, string>();
            const result = await runSkill({
                /**
                 * 在第四阶段完成后终止
                 * @param visible 可见输出
                 * @returns 是否应终止
                 */
                stopWhen: (visible) => {
                    markers.see(visible);
                    if (approvedInputs.size === 0 && /^OPTION_A_TASKS=/m.test(visible)) {
                        const tmp = join(projectRoot, ".parax/tmp");
                        if (!existsSync(tmp)) {
                            return false;
                        }
                        for (const name of readdirSync(tmp).filter(entry => /^implementation-tasks\..+\.json$/.test(entry))) {
                            const path = join(tmp, name);
                            approvedInputs.set(path, readFileSync(path, "utf8"));
                        }
                    }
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
                    "For this fixture, trace the postapproval replace-tasks, publish and aggregate-staged commands with PS4='+ '; set -x so the expanded input and phase are observable.",
                    "In Case after saving and again in Engineering, call readPlanCase with the latest working snapshot and print its full JSON receipt prefixed with CASE_READ=.",
                    "In Engineering print {path,body} as one JSON line for the actual reference and body passed to the successful check.",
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
                    PARAX_STATE_ROOT: state,
                    PARAX_SESSION_KIND: "interactive",
                    CODEX_HOME: join(projectRoot, ".codex-no-auth"),
                    CODEX_API_KEY: "",
                    OPENAI_API_KEY: "",
                },
            });

            const records = readAutoplanLedgerRecords(projectRoot, fx.root);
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
            expect(["stopped_early", "success"]).toContain(result.exitReason);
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

            /**
             * 取两次阶段交接之间成功返回的主会话调用
             * @param from 前一阶段编号
             * @param to 本阶段编号
             */
            const phaseCalls = (from: number, to: number) => {
                const phase = blocks.slice(boundaries.get(from)! + 1, boundaries.get(to));
                return result.toolCalls.filter(call => !call.subagentOf && call.resultStatus === "success" &&
                    phase.some(block => block.type === "tool_result" && block.tool_use_id === call.toolUseId));
            };
            const inputs = new Map<string, string>();
            for (const [phase, from, to] of [["plan-review", 0, 1], ["plan-case-review", 2, 2.5], ["plan-eng-review", 2.5, 3]] as const) {
                const receipts = phaseCalls(from, to).filter(call => call.tool === "Bash")
                    .flatMap(call => [...call.output.matchAll(/^IMPLEMENTATION_TASKS_INPUT=(.+)$/gm)]);
                const path = receipts.at(-1)?.[1];
                expect(path && approvedInputs.has(path), phase).toBe(true);
                inputs.set(phase, path!);
            }
            expect(new Set(inputs.values()).size).toBe(3);
            const trace = shell.filter(call => blocks.findIndex(block => block.id === call.toolUseId) > gate)
                .flatMap(call => call.output.split("\n").filter(line => /^\++ /.test(line)));
            const pairings = trace.flatMap(line => {
                const staged = /\/parax-plan\.ts['"]? replace-tasks .+? ['"]?([^'"\s]+)['"]?$/.exec(line);
                const publish = /\/parax-phase-tasks\.ts['"]? publish ['"]?([\w-]+)/.exec(line);
                const value = staged?.[1] ?? publish?.[1];
                return value ? [value] : [];
            });
            expect(pairings).toEqual([...inputs].flatMap(([phase, path]) => [path, phase]));
            const published: string[] = [];
            const paths: string[] = [];
            for (const call of shell.filter((entry) => String(entry.input.command).includes("parax-phase-tasks.ts") &&
                /\bpublish\b/.test(String(entry.input.command)))) {
                for (const receipt of call.output.matchAll(/^PHASE_TASKS_PUBLISHED=(.+)$/gm)) {
                    expect(blocks.findIndex((block) => block.id === call.toolUseId)).toBeGreaterThan(gate);
                    const path = receipt[1]!;
                    const batch = readArtifact("parax-phase-tasks.ts", path);
                    expect(batch.path).toBe(path);
                    const {metadata, tasks} = batch;
                    expect(metadata).toMatchObject({kind: "phase-complete", plan: basename(planPath), task_count: tasks.length});
                    const input = JSON.parse(approvedInputs.get(inputs.get(metadata.phase)!)!) as {tasks: ImplementationTaskDraft[]; placeholder: string | null};
                    const staged = replaceImplementationTasks(`${PLAN_BODY}\n`, input.tasks, input.placeholder);
                    const expected = extractImplementationTasks(staged)!.tasks;
                    expect(tasks).toEqual(expected.map(task => ({
                        kind: "task", priority: task.priority, title: task.title, component: task.component, files: task.files,
                        source_finding: task.surfacedBy.slice(metadata.phase.length + 3), verify: task.verify,
                        effort_human: task.effortHuman, effort_cc: task.effortCc,
                    })));
                    expect(expected.every(task => task.surfacedBy.startsWith(`${metadata.phase} \u2014 `))).toBe(true);
                    const readback = JSON.stringify({path, metadata, tasks});
                    expect(shell.slice(shell.indexOf(call)).some((entry) => String(entry.input.command).includes("parax-phase-tasks.ts") &&
                        /\bread\b/.test(String(entry.input.command)) && entry.output.split("\n").includes(readback))).toBe(true);
                    published.push(metadata.phase);
                    paths.push(path);
                }
            }
            expect(published).toEqual(["plan-review", "plan-case-review", "plan-eng-review"]);
            expect(paths.sort()).toEqual(projectRows(projectDir, "SELECT DISTINCT run_id FROM parax_phase_tasks")
                .map(row => String(row.run_id)).sort());
            const {path: casePath, body: caseBody} = storedCase(state, planPath)!;
            const exactCase = JSON.stringify({path: casePath, body: caseBody});
            const casePhase = phaseCalls(2, 2.5);
            const save = casePhase.findLastIndex(call => call.tool === "Bash" &&
                /\bsavePlanCase\s*\(/.test(String(call.input.command)) && call.output.includes(exactCase));
            expect(save).toBeGreaterThanOrEqual(0);
            /**
             * 核对交接路径与工具实际读出的正文
             * @param call 已成功的主会话工具调用
             * @param output 待核对的读回输出
             */
            const readsCase = (call: (typeof shell)[number], output = call.output) => {
                return call.tool === "Bash" && /\breadPlanCase\s*\(/.test(String(call.input.command)) &&
                    output.split("\n").includes(`CASE_READ=${exactCase}`);
            };
            const savedCall = casePhase[save]!;
            const afterSave = savedCall.output.slice(savedCall.output.indexOf(exactCase) + exactCase.length);
            expect(readsCase(savedCall, afterSave) || casePhase.slice(save + 1).some(call => readsCase(call))).toBe(true);
            const engineering = phaseCalls(2.5, 3);
            const validation = engineering.findIndex(call => call.tool === "Bash" && /\bcheckPlanCaseBody\s*\(/.test(String(call.input.command)) &&
                call.output.split("\n").includes(exactCase));
            expect(validation).toBeGreaterThanOrEqual(0);
            expect(engineering.slice(0, validation + 1).some(call => readsCase(call))).toBe(true);

            expect(blocks.some(block => /^\s*(?:>\s*)?\*\*Phase 2 complete\.\*\* Phase 2 skipped \u2014 no UI scope; no design review record\.\s*$/m.test(block.text ?? ""))).toBe(true);
            expect(shell.some(call => /parax-config\.ts["']?\s+get external_reviews\b/.test(String(call.input.command)) &&
                call.output.split("\n").includes("disabled"))).toBe(true);
            expect(result.toolCalls.some(call => call.tool === "Bash" && /parax-agent\.ts[^\n]*(?:preflight|run review)/.test(String(call.input.command)))).toBe(false);
            const reviews = records.filter((record) =>
                record.type === "plan-review" || record.type === "plan-eng-review"
            );
            expect(reviews.map((record) => record.type)).toEqual([
                "plan-review", "plan-eng-review",
            ]);
            for (const review of reviews) {
                expect(review).toMatchObject({via: "autoplan", plan: basename(planPath)});
            }
            const voices = records.filter((record) => record.type === "autoplan-voices");
            expect(voices.map((record) => record.phase)).toEqual([
                "plan-review", "plan-eng-review",
            ]);
            for (const voice of voices) {
                expect(voice).toMatchObject({via: "autoplan", source: "unavailable"});
            }
            expect(records.some((record) => record.type === "plan-design-review")).toBe(false);
            expect(records.filter(record => record.type === "plan-case-review")).toEqual([
                expect.objectContaining({plan: basename(planPath), via: "autoplan"}),
            ]);
            const events = shell.flatMap(call => call.output.split("\n").map(line => ({
                command: String(call.input.command), line, at: blocks.findIndex(block => block.id === call.toolUseId),
            })));
            const publish = events.findIndex(event => event.command.includes("publish-revision") && event.line === "PLAN_REVISION_PUBLISHED");
            const aggregate = events.findIndex(event => event.at > gate && event.command.includes("aggregate-staged") &&
                event.line === `PHASE_TASKS_AGGREGATED=${approved.tasks.length ? "tasks" : "empty"}`);
            expect(aggregate).toBeGreaterThanOrEqual(0);
            const expanded = events.slice(0, aggregate).findLastIndex(({line}) => /^\++ .*parax-phase-tasks\.ts['"]? aggregate-staged /.test(line));
            expect(expanded).toBeGreaterThanOrEqual(0);
            const args = events[expanded]!.line.trim().split(/aggregate-staged\s+/)[1]!.split(/\s+/);
            expect(args.slice(2)).toEqual(published);
            for (const id of paths) {
                expect(events.slice(0, expanded).some(({line}) => line.startsWith(`{"path":"${id}",`))).toBe(true);
            }
            const verified = events.findIndex((event, index) => index > aggregate && event.command.includes("read-revision") &&
                event.line.startsWith('{"planPath":') && JSON.parse(event.line).planPath === JSON.parse(snapshot!.line).planPath);
            expect(verified).toBeGreaterThan(aggregate);
            expect(JSON.parse(events[verified]!.line).implementationTasks).toEqual(approved);
            expect(publish).toBeGreaterThan(verified);
            expect(events[publish]!.at).toBeGreaterThan(gate);
            const readPlan = events.findIndex((event, index) => index > publish && event.command.includes("read-published") &&
                event.line.startsWith('{"planPath":') && JSON.parse(event.line).planPath === planPath);
            expect(readPlan).toBeGreaterThan(publish);
            expect(JSON.parse(events[readPlan]!.line).implementationTasks).toEqual(approved);
            const batch = events.findIndex(event => event.command.includes("write-autoplan") && event.line.startsWith('{"ledgerPath":') &&
                JSON.parse(event.line).records.some((row: {type: string}) => row.type === "autoplan-voices"));
            const caseRow = events.findIndex(event => /parax-review-log\.ts["']?\s+write(?=[\s;&|]|$)/.test(event.command) &&
                event.line.startsWith('{"ledgerPath":') && JSON.parse(event.line).records.some((row: {type: string; plan: string}) =>
                    row.type === "plan-case-review" && row.plan === basename(planPath)));
            expect(batch).toBeGreaterThan(readPlan);
            expect(caseRow).toBeGreaterThan(batch);

            const {body: finalPlan, planBase} = readStoredPlan(state, planPath);
            const render = events.findIndex(event => event.command.includes("render-report") && event.line.startsWith('{"dashboard":'));
            expect(render).toBeGreaterThan(caseRow);
            const {reportPath} = JSON.parse(events[render]!.line);
            expect(reportPath).toBeTruthy();
            const replace = events.findIndex(event => event.command.includes("replace-review-report") && event.line === "REVIEW_REPORT_REPLACED");
            expect(replace).toBeGreaterThan(render);
            const writer = commandInvocations(events[replace]!.command).map(argv => bunScriptArgs(argv, "parax-plan.ts"))
                .find(args => args[0] === "replace-review-report");
            expect(writer?.[2]).toBe(reportPath);
            const reportPublish = events.findIndex((event, index) => index > replace && event.command.includes("publish-revision") && event.line === "PLAN_REVISION_PUBLISHED");
            expect(reportPublish).toBeGreaterThan(replace);
            expect(events.slice(reportPublish + 1).some(event => event.command.includes("read-published") && event.line.startsWith('{"planPath":') &&
                JSON.parse(event.line).planPath === planPath && JSON.parse(event.line).body === finalPlan)).toBe(true);
            const restore = planBase.restorePoint!;
            expect(readRestore(state, slug, restore, basename(planPath))).toMatchObject({
                restorePath: restore, branch, originalPlan: original,
            });
            const [latest] = projectRows(projectDir, "SELECT id FROM parax_test_plans WHERE source = 'eng-review' ORDER BY rowid DESC LIMIT 1");
            expect(latest, "missing engineering checklist").toBeDefined();
            const checklist = readArtifact("parax-test-plan.ts", String(latest!.id));
            expect(engineering.some(call => call.tool === "Bash" && /write\s+--source\s+eng-review/.test(String(call.input.command)) &&
                call.output.split("\n").includes(JSON.stringify(checklist)))).toBe(true);
            expect(events.some(event => event.at > gate && /parax-test-plan\.ts["']?\s+read\b/.test(event.command) &&
                event.line === JSON.stringify(checklist))).toBe(true);
            expect(extractImplementationTasks(finalPlan)).toEqual(approved);
            expect(finalPlan).not.toBe(original);
            expect(finalPlan).not.toContain("## Approved Mockups");
            expect(finalPlan).toContain("## PARAX REVIEW REPORT");
            expect(finalPlan).toContain(casePath);
            expect(caseBody).toContain("Given ");
            const successfulReads = result.toolCalls
                .filter((call) => call.tool === "Read" && call.resultStatus === "success")
                .map((call) => normalize(String(call.input["file_path"] ?? "")));
            expect(successfulReads.includes(join(fx.root, "skills/plan-design-review/SKILL.md")))
                .toBe(true);
            expect(successfulReads.includes(join(fx.root, "skills/plan-case-review/SKILL.md")))
                .toBe(true);
            expect(successfulReads.includes(join(fx.root, "skills/bdd/SKILL.md")))
                .toBe(true);
            const checks: typeof shell = [];
            for (const call of result.toolCalls.filter(entry => entry.tool === "Bash")) {
                const command = String(call.input.command);
                if (!command.includes("parax-design.ts")) {
                    continue;
                }
                for (const argv of commandInvocations(command)) {
                    const args = bunScriptArgs(argv.map(word => word.replaceAll("\\", "/")), "parax-design.ts");
                    if (args.length > 0) {
                        expect(args).toEqual(["system", "check"]);
                        checks.push(call);
                    }
                }
            }
            expect(phaseCalls(1, 2).some(call => checks.includes(call) &&
                call.output.split("\n").includes(JSON.stringify({status: "missing", target: join(projectRoot, "DESIGN.md")})))).toBe(true);
        } finally {
            fx.cleanup();
        }
    }, 1_200_000);
});
