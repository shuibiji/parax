/**
 * @fileoverview 核对流水线的正式方案快照和缺失阶段建议
 */
import {isDeepStrictEqual} from "node:util";
import {parsePlanArtifact} from "../../lib/artifacts/plan-artifact.ts";
import {bunScriptArgs, commandInvocations} from "./command-file-operands.ts";
import {mainSessionCalls} from "./transcript-analysis.ts";
import type {ToolCall} from "./session-runner.ts";

/**
 * 核对主会话显式读取或默认选中的正式引用和完整快照
 * @param result 流水线阶段结果
 * @param planPath 上游交付的正式引用
 * @param explicitOnly 是否要求显式读取指定方案
 */
export function successfulPlanSnapshot(result: {toolCalls: readonly ToolCall[]}, planPath: string, explicitOnly = false): boolean {
    return mainSessionCalls(result).some((call) => {
        if (call.tool !== "Bash" || call.resultStatus !== "success") {
            return false;
        }
        const command = String(call.input.command);
        if (!command.includes("parax-plan.ts")) {
            return false;
        }
        const actions = commandInvocations(command).map(argv => bunScriptArgs(argv, "parax-plan.ts"));
        const explicit = actions.some(([action, target]) => action === "read-published" &&
            (target === planPath || target === "$PLAN_FILE" || target === "${PLAN_FILE}"));
        const select = !explicitOnly && actions.some(([action]) => action === "select-default");
        return call.output.split("\n").some((line, i, lines) => {
            if (!explicit && !(select && lines[i - 1] === `PLAN_SELECTED=${planPath}`)) {
                return false;
            }
            try {
                const snapshot = JSON.parse(line);
                const {body} = snapshot;
                return isDeepStrictEqual(snapshot, {planPath, body, ...parsePlanArtifact(body)});
            } catch {
                return false;
            }
        });
    });
}

const STAGE_COMMANDS = {
    "plan-eng-review": ["/plan-eng-review", "/autoplan"],
    "plan-case-review": ["/plan-case-review", "/autoplan"],
} as const;

const STAGE_TERMS = {
    "plan-eng-review": ["plan-eng-review"],
    "plan-case-review": ["plan-case-review", "independent case"],
} as const;

/**
 * 判断输出是否建议运行指定阶段
 * @param output 流程输出
 * @param stage 目标阶段
 * @returns 是否包含阶段建议
 */
export function recommendsRunningStage(
    output: string,
    stage: keyof typeof STAGE_COMMANDS,
): boolean {
    const report = output.toLowerCase().replace(/\/parax[:-]/g, "/");
    return STAGE_TERMS[stage].some((term) => report.includes(term)) &&
        STAGE_COMMANDS[stage].some((command) => report.includes(command));
}
