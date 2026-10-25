/**
 * @fileoverview 解析流水线测试中的实现证据和缺失阶段建议
 */
import type {ToolCall} from "./session-runner.ts";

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

/**
 * 判断输出是否建议补齐计划产物
 * @param output 流程输出
 * @returns 是否包含建议
 */
export function recommendsMissingArtifacts(output: string): boolean {
    const report = output.toLowerCase();
    return report.includes("plan-eng-review") &&
        ["plan-case-review", "case report", "embedded case", "parax case report"]
            .some((term) => report.includes(term)) &&
        ["/autoplan", "/plan-eng-review", "/plan-case-review"]
            .some((command) => report.includes(command));
}

const STAGE_COMMANDS = {
    "plan-eng-review": ["/plan-eng-review", "/autoplan"],
    "plan-case-review": ["/plan-case-review", "/autoplan"],
} as const;

const STAGE_TERMS = {
    "plan-eng-review": ["plan-eng-review"],
    "plan-case-review": ["plan-case-review", "case report", "embedded case", "parax case report"],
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
    const report = output.toLowerCase();
    return STAGE_TERMS[stage].some((term) => report.includes(term)) &&
        STAGE_COMMANDS[stage].some((command) => report.includes(command));
}
