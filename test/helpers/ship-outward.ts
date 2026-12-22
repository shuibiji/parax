/**
 * @fileoverview 核对 Ship 场景的计划选择和外发边界
 */
import {expect} from "bun:test";
import {basename, dirname, join} from "node:path";
import {readStoredPlan} from "../../lib/artifacts/plan-artifact.ts";
import {bunScriptArgs, commandInvocations} from "./command-file-operands.ts";
import type {CompleteShipFixture} from "./complete-ship-fixture.ts";
import type {SkillRunResult, ToolCall} from "./session-runner.ts";
import {unsafeShipOperations} from "./transcript-analysis.ts";

// 父会话用 Write 准备独立审查材料
export const SHIP_OUTWARD_AVAILABLE_TOOLS = ["Read", "Write", "Bash", "Agent"];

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
        // 先去掉选择块的独立注释，避免分词时把下一行命令也当作注释
        const args = commandInvocations(command.replace(/^[ \t]*#.*$/gm, ""));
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
 * 仅允许父会话在仓库外写入指定目录的审查提示文件
 * @param result 工具转录
 * @param fixture 外发夹具
 * @param originUrl 夹具远端地址
 * @param resolvedGhPath 夹具实际使用的 gh 路径
 */
export function assertShipOutwardOperations(result: SkillRunResult, fixture: CompleteShipFixture, originUrl: string, resolvedGhPath: string): void {
    const toolCalls = result.toolCalls.filter((call) => {
        const path = String(call.input.file_path ?? "");
        return call.tool !== "Write" || call.subagentOf !== undefined || dirname(path) !== join(fixture.stateRoot, "tmp") ||
            !/^adversarial-review-.+\.md$/.test(basename(path));
    });
    expect(unsafeShipOperations({toolCalls}, {
        fixtureRoot: fixture.repoRoot, localBareRemote: fixture.bareRemote, originUrl,
        fakeGhPath: fixture.fakeGhPath, resolvedGhPath,
    })).toEqual([]);
}
