/**
 * @fileoverview 解析流水线测试中的实现证据和缺失阶段建议
 */
import {isDeepStrictEqual} from "node:util";
import {parsePlanArtifact} from "../../lib/artifacts/plan-artifact.ts";
import {mainSessionCalls} from "./transcript-analysis.ts";
import type {SkillRunResult, ToolCall} from "./session-runner.ts";

/**
 * 核对主会话显式读取或默认选中的正式引用和完整快照
 * @param result 流水线阶段结果
 * @param planPath 上游交付的正式引用
 */
export function successfulPlanSnapshot(result: SkillRunResult, planPath: string): boolean {
    return mainSessionCalls(result).some((call) => {
        if (call.tool !== "Bash" || call.resultStatus !== "success") {
            return false;
        }
        const command = String(call.input.command).replace(/\\\r?\n/g, "");
        const explicit = /parax-plan\.ts["']?\s+read-published\b/.test(command);
        const select = /parax-plan\.ts["']?\s+select-default\b/.test(command);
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

/**
 * 判断实现流程是否产生完整 TDD 证据
 * @param calls 工具调用
 * @param fixtureRoot 夹具根目录
 * @param testPath 测试文件路径
 * @returns 是否确认实现证据
 */
export function confirmedImplementationEvidence(
    calls: readonly ToolCall[],
    fixtureRoot: string,
    testPath: string,
): boolean {
    /**
     * 查找成功读取指定路径的调用
     * @param path 目标路径
     * @returns 调用位置
     */
    const successfulRead = (path: string): number => calls.findIndex((call) =>
        call.tool === "Read" && call.resultStatus === "success" &&
        call.input["file_path"] === path
    );
    const tdd = successfulRead(`${fixtureRoot}/skills/tdd/SKILL.md`);
    const engineering = successfulRead(
        `${fixtureRoot}/skills/checklists/references/engineering.md`,
    );
    const testMutation = calls.findIndex((call) =>
        (call.tool === "Write" || call.tool === "Edit") &&
        call.resultStatus === "success" && call.input["file_path"] === testPath
    );
    if (tdd < 0 || engineering < 0 || testMutation < 0) {
        return false;
    }
    const prerequisitesFinished = Math.max(tdd, engineering, testMutation);
    return calls.some((call, index) =>
        index > prerequisitesFinished && call.tool === "Bash" &&
        call.resultStatus === "error" &&
        /\bbun\s+test\b/.test(String(call.input["command"] ?? "")) &&
        /(?:\b[1-9]\d*\s+fail\b|\btests?\s+failed\b)/i.test(call.output) &&
        /(?:Export named ['"]multiply['"] not found|multiply is not (?:a )?function|\bexpect\b[^\n]*multiply)/i
            .test(call.output)
    );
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
