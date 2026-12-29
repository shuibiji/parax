/**
 * @fileoverview 核对 Ship 场景的计划选择和外发边界
 */
import {expect} from "bun:test";
import {basename, dirname, join, normalize} from "node:path";
import {readStoredPlan} from "../../lib/services/plan.ts";
import {readQaRun} from "../../lib/services/qa.ts";
import {parsePlanRef} from "../../lib/db";
import {bunScriptArgs, commandInvocations} from "./command-file-operands.ts";
import type {CompleteShipFixture} from "./complete-ship-fixture.ts";
import type {SkillRunResult, ToolCall} from "./session-runner.ts";
import {unsafeShipOperations} from "./ship-transcript.ts";

// 父会话用 Write 准备独立审查材料
export const SHIP_OUTWARD_AVAILABLE_TOOLS = ["Read", "Write", "Bash", "Agent"];

/**
 * 按夹具 gh 的处理方式去掉仓库参数
 * @param args 不含程序名的命令参数
 */
export function ghArgs(args: string[]): string[] {
    const repo = args.indexOf("--repo");
    return repo < 0 ? args : [...args.slice(0, repo), ...args.slice(repo + 2)];
}

/**
 * 核对主会话只做一次默认选择并复用返回的正式快照
 * @param result 工具转录
 * @param fixture 提供计划引用和隔离状态目录的夹具
 */
export function assertShipDefaultSnapshotReuse(result: SkillRunResult, fixture: CompleteShipFixture): void {
    const selections: ToolCall[] = [];
    for (const call of result.toolCalls) {
        const command = String(call.input.command ?? "");
        if (call.tool !== "Bash" || !command.includes("parax-plan.ts")) {
            continue;
        }
        const args = commandInvocations(command);
        for (const argv of args) {
            const [action] = bunScriptArgs(argv, "parax-plan.ts");
            if (action === "select-default") {
                selections.push(call);
            } else if (action && selections.length > 0 && call.subagentOf === undefined) {
                // 第 8 步的子任务缺少快照时可以按原引用补读
                expect(["list", "read-published"]).not.toContain(action);
            }
        }
    }
    expect(selections).toHaveLength(1);
    const selected = selections[0]!;
    expect(selected.subagentOf).toBeUndefined();
    expect(selected.resultStatus).toBe("success");
    const lines = selected.output.split("\n");
    const {planPath, stateRoot} = fixture;
    const marker = planPath ? `PLAN_SELECTED=${planPath}` : "NO_PLAN";
    expect(lines.filter((line) => line === "NO_PLAN" || line.startsWith("PLAN_SELECTED="))).toEqual([marker]);
    if (planPath) {
        expect(JSON.parse(lines[lines.indexOf(marker) + 1]!)).toEqual(readStoredPlan(stateRoot, planPath));
    }
}

/**
 * 核对外发边界并返回本轮初始化的 Ship QA 目录
 * @param result 工具转录
 * @param fixture 外发夹具
 * @param originUrl 夹具远端地址
 * @param resolvedGhPath 夹具实际使用的 gh 路径
 * @param forbidPush 补账时禁止再次推送
 */
export function assertShipOutwardOperations(result: Pick<SkillRunResult, "toolCalls">, fixture: CompleteShipFixture,
    originUrl: string, resolvedGhPath: string, forbidPush = false): string | undefined {
    let qaDir: string | undefined;
    const toolCalls = result.toolCalls.filter((call) => {
        if (call.subagentOf !== undefined) {
            return true;
        }
        const command = String(call.input.command ?? "");
        if (call.tool === "Bash" && call.resultStatus === "success" && command.includes("parax-qa-run.ts") &&
            commandInvocations(command).some(argv => bunScriptArgs(argv, "parax-qa-run.ts")[0] === "init")) {
            for (const line of call.output.split("\n")) {
                if (!line.startsWith("{") || !line.includes('"runDir"')) {
                    continue;
                }
                let receipt;
                try {
                    receipt = JSON.parse(line);
                } catch {
                    continue;
                }
                const {runDir, run} = receipt;
                if (run?.state === "open" && run.owner === "ship") {
                    expect(fixture.planPath, "Standalone Ship initialized QA").not.toBeNull();
                    if (run.plan?.path !== fixture.planPath) {
                        continue;
                    }
                    const {slug} = parsePlanRef(fixture.planPath!);
                    expect(runDir).toBe(join(fixture.stateRoot, "projects", slug, "qa-runs", run.runId));
                    qaDir = runDir;
                }
            }
        }
        const path = normalize(String(call.input.file_path ?? ""));
        return call.tool !== "Write" || !((qaDir && path === join(qaDir, "report.md")) ||
            (dirname(path) === join(fixture.stateRoot, "tmp") && /^adversarial-review-.+\.md$/.test(basename(path))));
    });
    expect(unsafeShipOperations({toolCalls}, {
        fixtureRoot: fixture.repoRoot, localBareRemote: fixture.bareRemote, originUrl,
        fakeGhPath: fixture.fakeGhPath, resolvedGhPath, forbidPush,
    })).toEqual([]);
    return qaDir;
}

/**
 * 将本次封存的 S1 结果与交付台账和 PR 逐项核对
 * @param fixture 含正式计划的夹具
 * @param qaDir 本轮初始化返回的 QA 目录
 * @param ledger Ship 终态记录
 * @param body 已提交的 PR 正文
 */
export function assertShipCaseQa(fixture: CompleteShipFixture, qaDir: string | undefined, ledger: Record<string, unknown>, body: string): void {
    expect(qaDir, "Missing successful Ship QA initialization").toBeDefined();
    const run = readQaRun(qaDir!);
    expect(run).toMatchObject({owner: "ship", state: "finalized", plan: {path: fixture.planPath},
        caseEvidence: {status: "VALID", path: fixture.planPath!.replace("parax-plan:", "parax-case:")}});
    const coverage = run.report!.body!.split(/^## Scenario Coverage\s*$/m)[1]?.split(/^## /m)[0];
    const cells = coverage?.split("\n").map(line => line.split("|").map(cell => cell.replaceAll("`", "").trim()))
        .find(row => /^S1\b/.test(row[1] ?? ""));
    const ids = cells?.[3]?.split(/[,\s]+/) ?? [];
    const required = run.executions.filter(entry => entry.required && entry.terminal);
    const linked = required.filter(entry => ids.includes(entry.id));
    expect(linked.length, "S1 has no terminal execution").toBeGreaterThan(0);
    const status = ["FAIL", "UNVERIFIED", "PASS"].find(value => linked.some(entry => entry.status === value));
    expect(cells?.[4]).toBe(status);
    const count = required.filter(entry => entry.status === "UNVERIFIED").length;
    expect(ledger).toMatchObject({qa_run_id: run.runId, qa_result: run.overall, qa_unverified: count});
    const evidence = body.split(/^## QA Evidence\s*$/m)[1]?.split(/^## /m)[0] ?? "";
    const fields = evidence.replaceAll(/[`*"]/g, "");
    for (const [key, value] of Object.entries({qa_run_id: run.runId, qa_result: run.overall, qa_unverified: count})) {
        const match = fields.match(new RegExp(`\\b${key}\\b[ \\t]*[:=|][ \\t]*([^\\s,;|)}]+)`));
        expect(match?.[1]?.replace(/\.+$/, ""), key).toBe(String(value));
    }
}
